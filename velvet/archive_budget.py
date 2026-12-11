"""Account for bytes still to be written, independently for each target volume."""
import json
import shutil
import time
from pathlib import Path


def free_bytes(path):
    path=Path(path)
    while not path.exists() and path!=path.parent:path=path.parent
    try:return shutil.disk_usage(path).free
    except OSError:return None


def pending(c, token, exclude=''):
    jobs=c.execute("""SELECT id,payload FROM organization_jobs WHERE id!=?
        AND state IN ('queued','running','waiting','interrupted','partial')""",(exclude,))
    total=keep=0
    for ident,payload in jobs:
        entries=json.loads(payload)['entries']
        steps=c.execute("""SELECT ordinal,state,details FROM organization_steps
            WHERE job_id=? AND state NOT IN ('done','skipped')""",(ident,))
        for ordinal,state,details in steps:
            entry=entries[ordinal]
            if entry['operation']!='copy' or entry['target_device']!=token or json.loads(details or '{}').get('skip'):continue
            policy=entry.get('metadata',{}).get('archive_budget') or {}
            total+=policy.get('sidecars',0)
            if state not in ('committed','binding','needs_binding'):
                total+=entry['fingerprint']['size']
            keep=max(keep,policy.get('reserve',0))
    return total,keep


def estimate(free,video,companions,metadata,images,outstanding,reserve):
    required=video+companions+metadata+images
    remaining=None if free is None else free-outstanding-required
    short=None if remaining is None else max(0,reserve-remaining)
    return dict(free=free,video_bytes=video,companions_bytes=companions,metadata_bytes=metadata,image_bytes=images,
                required=required,pending=outstanding,reserve=reserve,remaining=remaining,shortfall=short,
                sufficient=short==0,measured=time.time())


def require_space(budget):
    if budget['shortfall'] is None:raise ValueError('无法读取目标盘空间，请重连或更换目标')
    if budget['shortfall']:raise ValueError(f"目标盘空间不足，还差 {budget['shortfall']:,} 字节")


def admit(c,entries,exclude=''):
    groups={}
    for e in entries:
        if e['operation']!='copy':continue
        group=groups.setdefault(e['target_device'],[e['destination'],0,0,0])
        policy=e.get('metadata',{}).get('archive_budget') or {}
        group[1]+=e['fingerprint']['size']+policy.get('sidecars',0)
        group[2]=max(group[2],policy.get('reserve',0))
        group[3]=max(group[3],e['fingerprint']['size'])
    for token,(dest,size,reserve,largest) in groups.items():
        other,prior_reserve=pending(c,token,exclude)
        require_space(estimate(free_bytes(Path(dest).parent),size,0,0,0,other,
                               max(100*1024**2,largest,size//20,reserve,prior_reserve)))


def fit_batch(entries,items,space,reserve,prior_reserve,limit=8):
    # The copy publisher may need scratch space for the largest member, including subtitles and photos.
    totals=[0,0,0,0]
    largest=count=0
    free,pending_bytes=space['free'],space['pending']
    required_margin=max(100*1024**2,reserve,prior_reserve)
    for entry,item in zip(entries,items):
        if item['state']!='ready' or count>=limit:continue
        sizes=[r.get('size',0) for r in entry['companions'] if not r.get('shared') and r.get('available',True)]
        images=entry['cached_image_bytes']
        parts=[entry['size'],sum(sizes),entry['sidecar_bytes']-images,images]
        proposed=[old+added for old,added in zip(totals,parts)]
        peak=max(largest,entry['size'],*sizes)
        needed=sum(proposed)
        if free is None or needed+max(required_margin,peak,needed//20)>free-pending_bytes:continue
        totals,largest=proposed,peak
        item['in_batch']=True
        count+=1
    budget=estimate(free,*totals,pending_bytes,max(required_margin,largest,sum(totals)//20))
    return dict(count=count,space=budget)


def require_batch(summary):
    batch=summary['batch']
    if batch is None:return require_space(summary['space'])
    if summary['eligible'] and not batch['count']:raise ValueError('当前余量装不下一部完整作品及其附件，请更换目标或释放空间')
    require_space(batch['space'])
