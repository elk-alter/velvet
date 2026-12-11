"""Version-one archive path templates. Only named fields are evaluated."""
import json
import re
from pathlib import Path, PurePosixPath, PureWindowsPath

from .archive_naming import archive_destination, film_fields
from .media_naming import generic_name
from .organization_preflight import valid_component

PRESETS = {
    'jp-actor-film': ('{actor}/{code}', '{code}[ - {part}][ - {edition}][ - {resolution}]'),
    'jp-film': ('{code}', '{code}[ - {title}][ - {part}][ - {edition}][ - {resolution}]'),
    'film-version': ('{title}[ ({year})]', '{title}[ ({year})][ - {edition}][ - {resolution}][ - {codec}][ - {part}]'),
    'series-episode': ('{series}/Season {season}', '{series} - S{season}E{episode}'),
    'series-number': ('{series}', '{series} - EP{episode}'),
}
LAYOUTS = {'code','actor-code','original','custom','jp-flex',*PRESETS}
FIELDS = {'code','title','year','actor','studio','series','season','episode','part','edition','resolution','codec','original'}
TOKEN = re.compile(r'\{([a-z]+)\}')
OPTIONAL = re.compile(r'\[([^\[\]]+)\]')


def options_for(layout, value):
    if layout not in LAYOUTS or not isinstance(value,dict) or set(value)-{'folder','filename','directory','reserve','padding','fit','deferred','only'}:
        raise ValueError('命名方式或规则选项无效')
    directory=value.get('directory','')
    if not isinstance(directory,str) or len(directory)>500 or PureWindowsPath(directory).anchor or '..' in PureWindowsPath(directory).parts:
        raise ValueError('请选择来源范围内的相对目录')
    reserve=value.get('reserve',0)
    padding=value.get('padding',2)
    if type(reserve) is not int or not 0<=reserve<=2**53 or padding not in (1,2,3) or type(padding) is not int:
        raise ValueError('预留字节或补零位数无效')
    result={'directory':PurePosixPath(directory.replace(chr(92),'/')).as_posix().strip('/') if directory else '',
            'reserve':reserve,'padding':padding}
    for key in ('deferred','only'):
        if key not in value:continue
        paths=value[key]
        if (not isinstance(paths,list) or len(paths)>5000 or any(not isinstance(p,str) or not p or len(p)>1024
                or PureWindowsPath(p).anchor or '..' in PureWindowsPath(p).parts for p in paths)):
            raise ValueError('暂缓清单无效')
        result[key]=sorted(set(paths))
    if 'fit' in value:
        if type(value['fit']) is not bool:raise ValueError('分批开关无效')
        result['fit']=value['fit']
    if result['directory']=='.':result['directory']=''
    if layout=='custom':
        for key in ('folder','filename'):
            pattern=value.get(key)
            if not isinstance(pattern,str) or not pattern or len(pattern)>240 or chr(92) in pattern:
                raise ValueError('请填写有效的目录与文件名模板')
            parts=pattern.split('/')
            if (key=='filename' and len(parts)!=1) or len(parts)>8:
                raise ValueError('模板层级无效')
            for part in parts:
                fields=TOKEN.findall(part)
                literal=TOKEN.sub('X',part)
                if any(c in literal for c in '{}') or any(c in OPTIONAL.sub('X',literal) for c in '[]') or set(fields)-FIELDS or not valid_component(literal.replace('[','').replace(']','')):
                    raise ValueError('模板含未知字段、非法字符或越界路径')
                if any(not TOKEN.search(match[1]) for match in OPTIONAL.finditer(part)):
                    raise ValueError('可选段应包含字段')
            result[key]=pattern
    return result


def rendered_path(target, source, relative, metadata, layout, options, sanitize):
    if layout=='jp-flex':
        candidate=dict(metadata,actors=metadata.get('actors') or '待补演员')
        path,issue=rendered_path(target,source,relative,candidate,'jp-actor-film',options,sanitize)
        if issue in ('请补充作品番号，或确认日文原题和上映年份','无番号电影需要确认上映年份'):
            return target/'待补资料'/relative,''
        return path,issue
    if layout in ('code','actor-code'):
        return archive_destination(target,source,metadata,layout,sanitize)
    if layout=='original':
        return target/relative,''
    annotation=metadata.get('organization_annotation') or {}
    relation=metadata.get('relationship') or {}
    title=annotation.get('title') or metadata.get('title') or ''
    if layout in ('jp-film','jp-actor-film') and not annotation.get('title') and 'title' not in (metadata.get('locked_fields') or []):
        title=metadata.get('original_title') or title
    if generic_name(title):title=''
    numbered=annotation if annotation.get('kind') else relation
    film=layout in ('jp-film','jp-actor-film')
    # The legacy resolver already reconciles numbering evidence and locked catalogue codes.
    number_metadata=metadata
    if film:
        # Only the catalogue number comes from the legacy resolver. A film chapter is not a disc.
        number_metadata=dict(metadata,organization_annotation=dict(annotation,kind='movie'))
    canonical,issue=archive_destination(target,source,number_metadata,'code',sanitize)
    code=canonical.parent.name if canonical else ''
    if issue and ('冲突' in issue or '分段' in issue):
        return None,issue
    part=numbered.get('number') if numbered.get('kind')=='part' else None
    if film:
        part,part_issue=film_fields(source,numbered)
        if part_issue:return None,part_issue
    elif not part and numbered.get('kind') not in ('episode','movie'):
        match=re.search(r'-CD(\d+)$',canonical.stem) if canonical else None
        part=int(match[1]) if match else None
    def number(value):
        return str(int(value)).zfill(options['padding']) if str(value).isdigit() else ''
    series=numbered.get('collection') or metadata.get('series') or ''
    actor=annotation.get('actor') or re.split('[,，、;/]',metadata.get('actors') or '')[0].strip()
    year=re.match(r'^(\d{4})(?:$|[-/.年])',str(annotation.get('year') or metadata.get('date') or ''))
    values={'code':code,'title':title,'year':year[1] if year else '','actor':actor,
            'studio':metadata.get('studio'),'series':series,'season':number(annotation.get('season',metadata.get('season'))),
            'episode':number(numbered.get('number')) if numbered.get('kind')=='episode' else '',
            'part':'CD'+number(part) if part else '', 'edition':annotation.get('edition') or metadata.get('edition'),
            'resolution':str(metadata['height'])+'p' if metadata.get('height') else '',
            'codec':metadata.get('codec'),'original':relative.stem}
    if film and numbered.get('kind')=='episode':
        return None,'已确认剧集，请使用分集预设'
    if film and title.casefold()==code.casefold():values['title']=''
    folder,filename=PRESETS.get(layout,(options.get('folder'),options.get('filename')))
    if film and not code:
        locks=metadata.get('locked_fields') or []
        if isinstance(locks,str):
            try:locks=json.loads(locks)
            except ValueError:return None,'需要核对资料锁'
        authoritative=metadata.get('source') in ('nfo','online','amane')
        if not (title and (annotation.get('title') or authoritative or 'title' in locks)):
            return None,'请补充作品番号，或确认日文原题和上映年份'
        if not (values['year'] and (annotation.get('year') or authoritative or 'date' in locks)):
            return None,'无番号电影需要确认上映年份'
        name='{title} ({year})'
        folder=('{actor}/' if layout=='jp-actor-film' else '')+name
        filename=name+'[ - {part}][ - {edition}][ - {resolution}]'
    if layout=='jp-actor-film' and not actor:return None,'请补充归档演员，或选择按番号归档'
    result=target
    try:
        for component in [*folder.split('/'),filename]:
            def expand(match):
                value=values[match[1]]
                if not value:raise ValueError('缺少命名字段 '+match[1])
                return sanitize(str(value))
            def optional(match):
                if not all(values[key] for key in TOKEN.findall(match[1])):return ''
                return TOKEN.sub(expand,match[1])
            # Expand fields once; metadata values are always treated as literal text.
            rendered=re.sub(r'\[[^\[\]]+\]|\{[a-z]+\}',lambda m: optional(OPTIONAL.fullmatch(m[0])) if m[0][0]=='[' else expand(TOKEN.fullmatch(m[0])),component)
            if not valid_component(rendered):raise ValueError('生成的路径组件无效，请调整模板')
            result/=rendered
        return result.with_name(result.name+source.suffix.lower()),''
    except ValueError as exc:
        return None,str(exc)
