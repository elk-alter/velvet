"""Conservative per-video ownership and filename mapping for companion files."""
import hashlib
import os
import re
from pathlib import Path, PureWindowsPath

from .archive_naming import film_fields
from .catalog_number import identify
from .organization_preflight import valid_component

SUBTITLE_EXTENSIONS={'.srt','.ass','.ssa','.vtt','.sub','.idx','.sup'}
RESOURCE_EXTENSIONS=SUBTITLE_EXTENSIONS|{'.nfo','.jpg','.jpeg','.png','.webp'}
GENERIC={'movie.nfo','poster.jpg','folder.jpg','fanart.jpg','thumb.jpg','cover.jpg'}


def owners(resource,videos):
    stem=resource.stem.casefold()
    exact=[video for video in videos if video.stem.casefold()==stem]
    if exact:return exact
    result=[]
    for video in videos:
        prefix=video.stem.casefold()
        if not stem.startswith(prefix):continue
        suffix=stem[len(prefix):]
        if resource.suffix.lower() in {'.jpg','.jpeg','.png','.webp'}:
            matched=bool(re.fullmatch(r'[.\-_](?:poster|fanart|thumb|cover|landscape)',suffix))
        else:
            matched=bool(re.fullmatch(r'(?:\.(?:[a-z]{2,3}(?:[-_][a-z0-9]{2,4})?|forced|default|commentary|signs))+',suffix))
        if matched:result.append(video)
    return result


PHOTO_EXTENSIONS={'.jpg','.jpeg','.png','.webp','.avif','.heic','.tif','.tiff'}
ALBUM=re.compile(r'(?i)(?:^|[ ._\-【\[（(])(?:写真(?:集|照)?|寫真(?:集|照)?|フォトブック|スチール|photos?|photobook|photoset|stills|scans|extrafanart)(?:$|[ ._\-】\]）)])')
PHOTO_NAME=re.compile(r'(?i)^(?:(?:photo|scan|写真|寫真|img)[ ._-]*)?\d{2,5}$')


def photo_relative(name):
    parts=Path(name).parts
    if (not parts or PureWindowsPath(name).anchor or any(not valid_component(p) for p in parts)
            or Path(name).suffix.lower() not in PHOTO_EXTENSIONS
            or (len(parts)>1 and not ALBUM.search(parts[0]))):
        raise ValueError('写真相对路径无效')
    return Path(*parts)


def discover(base,names,video_extensions,allowed,hashing=False,cancel=lambda:False,*,directories=()):
    base=Path(base)
    videos=[base/name for name in names if Path(name).suffix.lower() in video_extensions]
    result={video.name:[] for video in videos}
    if not videos:return result
    def record_file(name,recipients,shared,reason,photo=False):
        resource=base/name
        record={'name':name,'shared':shared,'available':False,'reason':reason}
        if photo:record['kind']='photo'
        read_resource(resource,record,allowed,hashing,cancel)
        for video in recipients:result[video.name].append(dict(record))

    codes={video:identify(video.stem) for video in videos}
    def photo_owners(text):
        matched=[v for v in videos if re.match(re.escape(v.stem)+r'(?=$|[ ._\-【\[（(])',text,re.I)]
        code=identify(text) if not PHOTO_NAME.fullmatch(text) else ''
        candidates=matched or [v for v in videos if code and codes[v]==code]
        if code and not candidates:return videos,True
        candidates=candidates or videos
        if len(candidates)>1 and codes[candidates[0]] and len({codes[v] for v in candidates})==1:
            parts=[film_fields(v,{}) for v in candidates]
            numbers=[n for n,error in parts if n and not error]
            if sorted(numbers)==list(range(1,len(candidates)+1)):
                return [candidates[numbers.index(1)]],False
        return candidates,len(candidates)!=1

    for name in sorted(names):
        resource=base/name
        if resource.suffix.lower() in PHOTO_EXTENSIONS:
            stem=resource.stem
            candidates,shared=photo_owners(stem)
            if PHOTO_NAME.fullmatch(stem) or ALBUM.search(stem) or any(
                    stem.casefold().startswith(v.stem.casefold()) and PHOTO_NAME.fullmatch(stem[len(v.stem):].lstrip(' ._-'))
                    for v in candidates):
                record_file(name,candidates,shared,'photo_set',True)
                continue
        if resource.suffix.lower() not in RESOURCE_EXTENSIONS:continue
        candidates=owners(resource,videos)
        if not candidates and resource.name.casefold() not in GENERIC:continue
        shared=len(candidates)!=1
        recipients=candidates if candidates else videos
        record_file(name,recipients,shared,'shared_directory_resource' if shared else 'matching_video_stem')
    for directory in sorted(directories):
        if not ALBUM.search(directory):continue
        candidates,shared=photo_owners(directory)
        for folder,children,files in os.walk(base/directory,followlinks=False):
            if cancel():raise InterruptedError('Inventory cancelled')
            parent=Path(folder)
            if not allowed(parent) or parent.is_symlink() or getattr(parent.lstat(),'st_file_attributes',0)&1024 or any(Path(f).suffix.lower() in video_extensions for f in files):
                children[:]=[]
                continue
            children[:]=sorted(d for d in children if valid_component(d) and not (parent/d).is_symlink() and not getattr((parent/d).lstat(),'st_file_attributes',0)&1024 and allowed(parent/d))
            for filename in sorted(files):
                path=parent/filename
                if path.suffix.lower() not in PHOTO_EXTENSIONS or not allowed(path):continue
                relative=path.relative_to(base).as_posix()
                photo_relative(relative)
                record_file(relative,candidates,shared,'photo_album',True)
    return result


def read_resource(resource,record,allowed,hashing,cancel):
    try:
        if resource.is_symlink() or getattr(resource.lstat(),'st_file_attributes',0)&1024 or not allowed(resource):
            record['reason']='linked_or_excluded_resource'
        else:
            before=resource.stat();sha=hashlib.sha256()
            if hashing:
                with resource.open('rb') as source:
                    for block in iter(lambda:source.read(4*1024*1024),b''):
                        if cancel():raise InterruptedError('Inventory cancelled')
                        sha.update(block)
            after=resource.stat()
            if (before.st_size,before.st_mtime_ns)!=(after.st_size,after.st_mtime_ns):raise ValueError('Resource changed')
            record.update(size=after.st_size,mtime_ns=after.st_mtime_ns,digest=sha.hexdigest() if hashing else '',available=True)
    except (OSError,ValueError) as error:record['error']=type(error).__name__


def destination(video_source,video_target,resource_name,kind=None):
    source=Path(video_source);target=Path(video_target);resource=Path(resource_name)
    if kind=='photo':
        relative=photo_relative(resource_name)
        return target.parent/(relative if len(relative.parts)>1 else Path('写真')/relative)
    if resource.name!=resource_name or not resource.stem.casefold().startswith(source.stem.casefold()):raise ValueError('Companion name does not match its owner')
    return target.parent/(target.stem+resource_name[len(source.stem):])
