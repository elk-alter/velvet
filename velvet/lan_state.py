"""User-scoped Windows storage for the managed LAN TLS identity and verifier."""

import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import tempfile


class Blob(ctypes.Structure):
    _fields_ = [('size', wintypes.DWORD), ('data', ctypes.POINTER(ctypes.c_ubyte))]


def windows_protect(value, *, decrypt=False):
    api = ctypes.WinDLL('crypt32', use_last_error=True)
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    method = api.CryptUnprotectData if decrypt else api.CryptProtectData
    method.argtypes = (ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p,
                      ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob))
    method.restype = wintypes.BOOL
    kernel.LocalFree.argtypes = (ctypes.c_void_p,)
    kernel.LocalFree.restype = ctypes.c_void_p
    source = (ctypes.c_ubyte * len(value)).from_buffer_copy(value)
    output = Blob()
    try:
        if not method(ctypes.byref(Blob(len(value), source)), None, None, None, None, 1, ctypes.byref(output)):
            raise OSError('无法使用当前 Windows 账号保护局域网配置')
        return ctypes.string_at(output.data, output.size)
    finally:
        ctypes.memset(source, 0, len(value))
        if output.data:
            ctypes.memset(output.data, 0, output.size)
            kernel.LocalFree(output.data)


class LanState:
    def __init__(self, data):
        self.path = Path(data) / 'lan' / 'listener.dat'

    def read(self):
        try:
            with self.path.open('rb') as file:
                payload = file.read(65537)
        except FileNotFoundError:
            return None
        if not payload or len(payload) > 65536:
            raise ValueError('局域网配置文件无效')
        config = json.loads(windows_protect(payload, decrypt=True))
        if not isinstance(config, dict) or config.get('version') != 1:
            raise ValueError('局域网配置版本无效')
        return config

    def save(self, config):
        protected = windows_protect(json.dumps({'version': 1, **config}).encode('utf-8'))
        if len(protected) > 65536:
            raise ValueError('局域网配置过大')
        self.path.parent.mkdir(exist_ok=True)
        temp = None
        try:
            with tempfile.NamedTemporaryFile(dir=self.path.parent, delete=False) as file:
                temp = Path(file.name)
                file.write(protected)
                file.flush()
                os.fsync(file.fileno())
            temp.replace(self.path)
        finally:
            if temp is not None:
                temp.unlink(missing_ok=True)

    def clear(self):
        self.path.unlink(missing_ok=True)
