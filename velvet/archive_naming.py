"""Build conservative destinations from current catalogue and physical part evidence."""
import json
import re
import unicodedata
from pathlib import Path
from .catalog_number import inspect_path
from .organization_preflight import valid_component


def archive_destination(target, source, metadata, layout, sanitize):
    identified = inspect_path(source)
    code = (metadata.get('code') or identified.code or '').strip()
    locks = metadata.get('locked_fields') or []
    if isinstance(locks,str):
        try:locks=json.loads(locks)
        except ValueError:return None, '需要核对资料锁'
    if not isinstance(locks,list):return None, '需要核对资料锁'
    locked = 'code' in locks
    manual=metadata.get('organization_annotation',{}).get('archive_code')
    if manual:
        code=manual
    if not manual and not locked and (identified.conflict or (identified.code and identified.code.casefold() != code.casefold())):
        return None, '编号与文件名或目录冲突'
    if (locked and not metadata.get('code') and not manual) or not code or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,79}', code) or not valid_component(code):
        return None, '需要确认作品编号'
    folder = Path(target)
    if layout == 'actor-code':
        actors = re.split('[,，、;/]', metadata.get('actors') or '')
        if not actors[0].strip():
            return None, '缺少演员资料'
        folder /= sanitize(actors[0].strip())
    correction = metadata.get('organization_annotation', {})
    part = correction.get('number') if correction.get('kind') in ('part','episode') else None
    if not part and correction.get('kind') != 'movie':
        matches = {int(n) for text in (source.stem, source.parent.name)
                   for n in re.findall(r'(?i)(?:part|cd|disc|disk|episode|ep|第)[ ._-]*(\d{1,3})(?!\d)', text)}
        if 0 in matches or len(matches) > 1 or (not matches and re.search(r'(?i)(?:part|disc|episode|分集|分段)(?![a-z])', source.stem)):
            return None, '需要确认分段序号'
        part = next(iter(matches), None)
    stem = code + (f'-CD{part:02d}' if part else '')
    return folder / code / (stem + source.suffix.lower()), ''


def film_fields(source, annotation):
    """Interpret physical disc markers without changing the spelling of a Japanese title."""
    if annotation.get('kind') in ('movie','version','episode','part'):
        return annotation.get('number') if annotation['kind']=='part' else None,''
    parts=set()
    for text in (source.stem,source.parent.name):
        text=unicodedata.normalize('NFKC',text)
        if re.search(r'(?i)(?:\bS\d{1,3}E\d{1,3}\b|(?:episode|\bep)[ ._-]*\d+|第\s*\d+\s*[話集])',text):
            return None,'疑似剧集，请确认作品关系或选择分集预设'
        for m in re.finditer(r'(?i)(?:(?<![a-z])(?:cd|disc|disk|part|ディスク)[ ._-]*(\d{1,3})(?!\d)|(\d{1,3})\s*枚目)',text):
            parts.add(int(m[1] or m[2]))
    if 0 in parts or len(parts)>1:return None,'需要确认分盘序号'
    return next(iter(parts),None),''
