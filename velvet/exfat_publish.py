"""Publish an exFAT copy while the journaled file remains locked across its rename."""
import ctypes
import os
from pathlib import Path


def publish_exfat(temporary, target, expected, record):
    import msvcrt
    from ctypes import wintypes

    class RenameInfo(ctypes.Structure):
        _fields_ = [('flags', wintypes.DWORD), ('root', wintypes.HANDLE),
                    ('length', wintypes.DWORD), ('name', wintypes.WCHAR * 1)]

    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    create = kernel.CreateFileW
    create.argtypes = [wintypes.LPCWSTR,wintypes.DWORD,wintypes.DWORD,wintypes.LPVOID,
                       wintypes.DWORD,wintypes.DWORD,wintypes.HANDLE]
    create.restype = wintypes.HANDLE
    # GENERIC_READ | DELETE, OPEN_EXISTING, OPEN_REPARSE_POINT; deny other writers and deleters.
    handle = create(str(temporary),0x80010000,1,None,3,0x00200000,None)
    if handle == wintypes.HANDLE(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        descriptor = msvcrt.open_osfhandle(handle,os.O_RDONLY | os.O_BINARY)
    except BaseException:
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel.CloseHandle(handle)
        raise
    with os.fdopen(descriptor,'rb') as locked:
        def identity():
            info = os.fstat(locked.fileno())
            if not info.st_ino or getattr(info,'st_file_attributes',0) & 1024:
                raise ValueError('无法核对暂存文件的句柄身份')
            return [info.st_dev,info.st_ino]
        if identity() != expected:
            raise ValueError('暂存文件已被替换，请重新核对')
        name = str(Path(target).absolute()).encode('utf-16-le')
        buf = ctypes.create_string_buffer(max(ctypes.sizeof(RenameInfo),RenameInfo.name.offset+len(name)+2))
        info = RenameInfo.from_buffer(buf)
        info.length = len(name)
        ctypes.memmove(ctypes.addressof(buf)+RenameInfo.name.offset,name,len(name))
        rename = kernel.SetFileInformationByHandle
        rename.argtypes = [wintypes.HANDLE,ctypes.c_int,wintypes.LPVOID,wintypes.DWORD]
        rename.restype = wintypes.BOOL
        # FileRenameInfo, ReplaceIfExists=false. The driver's new entry id belongs to the same open file.
        if not rename(handle,3,buf,len(buf)):
            raise ctypes.WinError(ctypes.get_last_error())
        current = identity()
        target_info = target.stat()
        if [target_info.st_dev,target_info.st_ino] != current:
            raise ValueError('发布后的路径与持有句柄不符，请核对目标位置')
        record(current)
