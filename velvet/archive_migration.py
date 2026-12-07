"""A migration authorizes only the individual files captured in a fixed draft."""
from contextlib import ExitStack,contextmanager
import hashlib
import json
import os
from pathlib import Path
import shutil
import time
import uuid

from . import archive_budget
from .archive_policy import archive_roots, is_archive_path
from .media_locations import fingerprint
from .organization_cleanup import remove_verified_fragment
from .organization_preflight import no_links
from .organization_jobs import verify_root_proofs


@contextmanager
def retained_copy(path,identity,expected):
    """Hold the checked Windows file against writes and renames until the source is removed."""
    import ctypes
    import msvcrt
    from ctypes import wintypes
    kernel=ctypes.WinDLL('kernel32',use_last_error=True)
    open_file=kernel.CreateFileW
    open_file.argtypes=[wintypes.LPCWSTR,wintypes.DWORD,wintypes.DWORD,wintypes.LPVOID,wintypes.DWORD,wintypes.DWORD,wintypes.HANDLE]
    open_file.restype=wintypes.HANDLE
    handle=open_file(str(no_links(path)),0x80000000,1,None,3,0x00200000,None)
    if handle==wintypes.HANDLE(-1).value:raise ctypes.WinError(ctypes.get_last_error())
    try:fd=msvcrt.open_osfhandle(handle,os.O_RDONLY|os.O_BINARY)
    except BaseException:
        kernel.CloseHandle.argtypes=[wintypes.HANDLE];kernel.CloseHandle(handle);raise
    with os.fdopen(fd,'rb') as file:
        stat=os.fstat(file.fileno())
        if [stat.st_dev,stat.st_ino]!=identity or stat.st_size!=expected['size'] or getattr(stat,'st_file_attributes',0)&1024:
            raise ValueError('归档副本身份已变化')
        digest=hashlib.sha256()
        for block in iter(lambda:file.read(4*1024**2),b''):digest.update(block)
        if digest.hexdigest()!=expected['sha256']:raise ValueError('归档副本内容已变化')
        yield


class ArchiveMigration:
    def __init__(self,archive):
        self.archive=archive
        self.org=archive.organization
        self.db=archive.db
        self.ensure()

    def ensure(self):
        with self.db() as c:
            c.execute("""CREATE TABLE IF NOT EXISTS archive_migrations(
                draft TEXT PRIMARY KEY,digest TEXT,device TEXT,target TEXT,proofs TEXT,operation TEXT,state TEXT,
                job TEXT DEFAULT '',message TEXT DEFAULT '',created REAL,free_before INTEGER,free_after INTEGER)""")
            c.execute("""CREATE TABLE IF NOT EXISTS archive_releases(draft TEXT,ordinal INTEGER,state TEXT,
                PRIMARY KEY(draft,ordinal))""")

    def preview(self,device,target,layout,options,expected):
        from .auto_archive import stamp
        archive=self.archive
        plan,proofs=archive._plan(device,target,layout,options)
        summary=archive._summary(plan,proofs)
        if expected!=summary['digest']:raise ValueError('归档范围已变化，请重新试算')
        operation='move' if proofs[0][0]==proofs[1][0] else 'copy'
        if operation=='copy' and os.name!='nt':raise ValueError('跨卷源清理当前支持 Windows 本机')
        selected=[i for i,item in enumerate(summary['items']) if item['state']=='ready']
        if not selected:raise ValueError('本批没有可迁移文件')
        if operation=='copy':archive_budget.require_space(summary['space'])
        plan_id=uuid.uuid4().hex
        for index in selected:
            entry=plan['entries'][index]
            entry['source_metadata']['archive_migration_batch']=plan_id
            entry['source_metadata']['archive_budget']={'sidecars':entry.get('sidecar_bytes',0),'reserve':plan['options']['reserve']}
        plan['requested_operation']=operation
        payload={k:v for k,v in plan.items() if k not in ('digest','id','target')}
        payload['digest']=stamp(payload)
        with self.db() as c:
            c.execute('INSERT INTO organization_plans VALUES(?,?,?,?,?,?,?)',(plan_id,device,plan['target'],'','preview_only',json.dumps(payload),time.time()))
        try:draft=self.org.prepare(plan_id,payload['digest'],selected,operation)
        except BaseException:
            with self.db() as c:c.execute('DELETE FROM organization_plans WHERE id=?',(plan_id,))
            raise
        entries=draft['payload']['entries']
        with self.db() as c:
            c.execute("""INSERT OR IGNORE INTO archive_migrations(draft,digest,device,target,proofs,operation,state,created)
                VALUES(?,?,?,?,?,?,'preview',?)""",(draft['id'],draft['digest'],device,plan['target'],json.dumps(proofs),operation,time.time()))
        return dict(id=draft['id'],digest=draft['digest'],operation=operation,total=len(entries),
                    source_bytes=sum(e['fingerprint']['size'] for e in entries if Path(e['source']).stat().st_nlink==1) if operation=='copy' else 0,
                    items=[{'source':e['source'],'destination':e['destination']} for e in entries[:50]],retained=draft['payload'].get('retained',[]))

    def approve(self,ident,digest):
        from .auto_archive import proof
        with self.archive.lock,self.db() as c:
            row=c.execute('SELECT * FROM archive_migrations WHERE draft=?',(ident,)).fetchone()
            if not row or row['digest']!=digest:raise ValueError('固定迁移清单已变化')
            if row['state'] in ('restored','review'):raise ValueError('请重新预览并核对迁移')
            if row['job']:return {'job':row['job']}
            if row['state'] not in ('preview','approved'):raise ValueError('请重新预览迁移')
            root=self.archive.inventory.device(row['device'])['root']
            if [proof(root),proof(row['target'])]!=json.loads(row['proofs']):raise ValueError('归档目录已变化')
            payload=c.execute('SELECT payload FROM organization_drafts WHERE id=?',(ident,)).fetchone()
            entries=json.loads(payload[0])['entries']
            excluded=self.archive.libraries.exclusions()
            if any(Path(e[k]).is_relative_to(Path(p)) for e in entries for k in ('source','destination') for p in excluded):
                raise ValueError('迁移范围含已排除目录')
            if not self.archive.libraries.owner(row['target'],self.archive.libraries.policies()):
                self.archive.libraries.save({'path':row['target'],'automation':'off'})
            c.execute("UPDATE archive_migrations SET state='approved',free_before=? WHERE draft=?",(shutil.disk_usage(root).free,ident))
        job=self.org.approve(ident,digest,migration=True)
        with self.db() as c:c.execute("UPDATE archive_migrations SET job=?,state='processing' WHERE draft=? AND state='approved'",(job,ident))
        return {'job':job}

    def page(self,ident,offset=0):
        with self.db() as c:
            row=c.execute('SELECT d.payload FROM archive_migrations m JOIN organization_drafts d ON d.id=m.draft WHERE m.draft=?',(ident,)).fetchone()
        if not row:raise ValueError('固定清单不存在')
        payload=json.loads(row[0])
        entries=payload['entries']
        offset=max(0,int(offset))
        return dict(total=len(entries),offset=offset,items=[{'source':e['source'],'destination':e['destination']} for e in entries[offset:offset+50]])

    def retry(self,ident):
        with self.archive.lock,self.db() as c:
            c.execute('BEGIN IMMEDIATE')
            row=c.execute('SELECT * FROM archive_migrations WHERE draft=?',(ident,)).fetchone()
            if not row or row['state']!='review' or not row['job']:raise ValueError('该清单不能重试')
            if c.execute("SELECT 1 FROM archive_releases WHERE draft=? AND state='removing'",(ident,)).fetchone():
                raise ValueError('源清理中断，请人工核对清单中的实际位置')
            if not c.execute("SELECT 1 FROM organization_jobs WHERE id=? AND state='done'",(row['job'],)).fetchone():
                raise ValueError('请先在任务详情中处理未完成的整理任务')
            c.execute("UPDATE archive_migrations SET state='processing',message='' WHERE draft=?",(ident,))
        return {'ok':True}

    def status(self):
        with self.db() as c:
            return [dict(r) for r in c.execute("""SELECT draft,job,state,operation,message,free_before,free_after FROM archive_migrations
                WHERE state!='preview' ORDER BY created DESC LIMIT 40""")]

    def tick(self,cancel=lambda:False):
        from .resource_leases import ResourceBusy
        with self.db() as c:rows=list(c.execute("SELECT * FROM archive_migrations WHERE state IN ('approved','processing') ORDER BY created"))
        for row in rows:
            if cancel():return
            try:
                if not row['job']:
                    self.approve(row['draft'],row['digest'])
                    continue
                job=self.org.jobs.get(row['job'])
                if job['state'] in ('failed','cancelled','undone'):
                    raise ValueError('整理任务已停止，请在任务详情中核对文件位置')
                if job['state']!='done':continue
                with self.org.jobs.leases.hold('archive-migration-finish','write'):
                    self.finish(dict(row),job,cancel)
            except ResourceBusy:continue
            except (ValueError,OSError) as error:
                with self.db() as c:c.execute("UPDATE archive_migrations SET state='review',message=? WHERE draft=?",(str(error),row['draft']))

    def check_scope(self,entry):
        libraries=self.archive.libraries
        policies=libraries.policies()
        excluded=[Path(p) for p in libraries.exclusions()]
        roots=archive_roots(self.db)
        for field in ('source','destination'):
            path=Path(entry[field])
            if is_archive_path(path,roots) or any(path.is_relative_to(p) for p in excluded):
                raise ValueError('文件所在目录已排除，需复核')
            owner=libraries.owner(str(path),policies)
            if field=='destination' and not owner:raise ValueError('目标已移出片库')
            policy=next((p for p in policies if p['path']==owner),None)
            if policy and entry.get('role')!='companion' and not libraries.included(str(path),policy,entry['fingerprint']['size']):
                raise ValueError('文件已排除或移出片库')

    def finish(self,row,job,cancel):
        from .auto_archive import proof
        root=self.archive.inventory.device(row['device'])['root']
        if [proof(root),proof(row['target'])]!=json.loads(row['proofs']):raise ValueError('卷或目录身份已变化')
        verify_root_proofs(job['payload'].get('root_proofs',{}))
        if not self.archive.libraries.owner(row['target'],self.archive.libraries.policies()):raise ValueError('归档目标已移出片库')
        entries=job['payload']['entries']
        if any(s['state']!='done' or s['details'].get('skip') for s in job['steps']):raise ValueError('清单含未完成或跳过的文件')
        for entry in entries:self.check_scope(entry)
        for entry,step in zip(entries,job['steps']):
            if entry.get('role')=='companion':continue
            path=no_links(entry['destination'])
            with self.db() as c:
                video=c.execute("""SELECT v.* FROM videos v JOIN media_assets a ON a.video_id=v.id
                    JOIN media_locations l ON l.asset_id=a.id WHERE a.id=? AND l.path=? AND l.origin_task=? AND l.verified>0""",
                    (entry['asset_id'],str(path),row['job'])).fetchone()
            if not video:raise ValueError('归档位置未绑定，保留原件')
            actual=path.stat()
            identity=entry['source_identity'] if row['operation']=='move' else step['details'].get('file_identity')
            if [actual.st_dev,actual.st_ino]!=identity or fingerprint(path)['sha256']!=entry['fingerprint']['sha256']:
                raise ValueError('归档文件已变化')
            reserve=entry.get('metadata',{}).get('archive_budget',{}).get('reserve',0)
            if os.name=='nt':
                with retained_copy(path,identity,entry['fingerprint']):self.archive.export_files(path,dict(video),reserve)
            else:self.archive.export_files(path,dict(video),reserve)
        if row['operation']=='copy':
            groups={}
            for i,e in enumerate(entries):
                groups.setdefault(e.get('parent_asset_id') or e['asset_id'],[]).append((i,e,job['steps'][i]))
            for group in groups.values():
                if cancel():return
                self.release_group(row,group)
        with self.db() as c:c.execute("UPDATE archive_migrations SET state='done',free_after=? WHERE draft=?",(shutil.disk_usage(root).free,row['draft']))

    def release_group(self,row,group):
        with ExitStack() as locks,self.db() as c:
            todo=[]
            preferred=None
            for i,e,step in group:
                state=c.execute('SELECT state FROM archive_releases WHERE draft=? AND ordinal=?',(row['draft'],i)).fetchone()
                target=no_links(e['destination'])
                if self.org.jobs.device_identity(target)!=e['target_device']:raise ValueError('目标盘已变化')
                self.check_scope(e)
                locks.enter_context(retained_copy(target,step['details'].get('file_identity'),e['fingerprint']))
                asset=e.get('parent_asset_id') or e['asset_id']
                table='media_resources' if e.get('role')=='companion' else 'media_locations'
                binding=c.execute('SELECT id FROM '+table+' WHERE asset_id=? AND path=? AND origin_task=? AND device_token=?',
                                  (asset,str(target),row['job'],e['target_device'])).fetchone()
                if not binding:raise ValueError('目标文件缺少本次任务的片库绑定')
                if table=='media_locations':
                    video=c.execute('SELECT video_id FROM media_assets WHERE id=?',(asset,)).fetchone()
                    if not video or not video[0]:raise ValueError('影片尚未绑定')
                    preferred=(video[0],binding[0],step['details']['file_identity'])
                if state and state[0]=='removed':continue
                if state and state[0]=='removing':raise ValueError('上次源清理中断，需核对实际位置')
                source=no_links(e['source'])
                if self.org.jobs.device_identity(source)!=e['source_device'] or fingerprint(source)!=e['fingerprint']:
                    raise ValueError('原件已变化或离线，需复核')
                stat=source.stat()
                if [stat.st_dev,stat.st_ino]!=e['source_identity']:raise ValueError('原文件被替换')
                todo.append((i,e,source,asset,table))
            if preferred:self.org.locations.prefer(*preferred)
            for i,e,source,asset,table in todo:
                self.check_scope(e)
                c.execute("INSERT INTO archive_releases VALUES(?,?,'removing')",(row['draft'],i));c.commit()
                remove_verified_fragment(source,{'file_identity':e['source_identity']},e['fingerprint'])
                c.execute('DELETE FROM '+table+' WHERE asset_id=? AND path=? AND device_token=?',(asset,str(source),e['source_device']))
                c.execute("UPDATE archive_releases SET state='removed' WHERE draft=? AND ordinal=?",(row['draft'],i))
                c.commit()
