"""Opt-in copy rules over registered disk snapshots and immutable organization drafts."""
import hashlib
import json
import os
import tempfile
import threading
import time
import uuid
import xml.etree.ElementTree as ET
from pathlib import Path

from .archive_policy import archive_roots, is_archive_path
from .organization_preflight import LABELS, no_links
from .storage_inventory import root_file_id, volume_identity
from .library_governance import names, display_tags
from .resource_leases import ResourceBusy


def proof(path):
    path = no_links(path)
    identity = root_file_id(path)
    if not identity:
        raise ValueError('无法确认所选目录的身份')
    return [volume_identity(path)[0], identity]


def stamp(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def publish_attachment(path, data):
    """Publish complete files without replacing existing user attachments."""
    no_links(path)
    if path.exists():
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix='.velvet-', delete=False) as tmp:
        temporary = Path(tmp.name)
        try:
            tmp.write(data)
            tmp.flush()
            os.fsync(tmp.fileno())
        except BaseException:
            tmp.close()
            temporary.unlink(missing_ok=True)
            raise
    try:
        if os.name == 'nt':
            temporary.rename(path)  # Windows refuses an existing destination.
        else:
            os.link(temporary, path)
    except FileExistsError:
        pass
    finally:
        temporary.unlink(missing_ok=True)


class AutoArchive:
    def __init__(self, db, inventory, organization, libraries, data):
        self.db, self.inventory, self.organization = db, inventory, organization
        self.libraries, self.data = libraries, Path(data)
        self.lock = threading.RLock()
        self.recent={}
        self.ensure()

    def ensure(self, restored=False):
        with self.db() as c:
            c.execute("""CREATE TABLE IF NOT EXISTS auto_archive_rules(
                device TEXT PRIMARY KEY,target TEXT,layout TEXT,proofs TEXT,enabled INTEGER,
                message TEXT DEFAULT '',summary TEXT DEFAULT '{}')""")
            c.execute("""CREATE TABLE IF NOT EXISTS auto_archive_items(
                device TEXT,relative TEXT,target TEXT,size INTEGER,mtime_ns INTEGER,
                draft TEXT,digest TEXT,job TEXT DEFAULT '',exported INTEGER DEFAULT 0,
                PRIMARY KEY(device,relative,target,size,mtime_ns))""")
            c.execute('CREATE TABLE IF NOT EXISTS auto_archive_checks(draft TEXT PRIMARY KEY, checked REAL)')
            c.execute('CREATE TABLE IF NOT EXISTS archive_generation(id INTEGER PRIMARY KEY CHECK(id=1),n INTEGER)')
            c.execute('INSERT OR IGNORE INTO archive_generation VALUES(1,0)')
            for table,events in [('videos',('INSERT','UPDATE OF code,actors,locked_fields','DELETE')),
                                 ('inventory_annotations',('INSERT','UPDATE','DELETE')),
                                 ('inventory_snapshots',('UPDATE OF finished',)),
                                 ('auto_archive_rules',('UPDATE OF enabled,layout,target','INSERT'))]:
                for i,event in enumerate(events):
                    c.execute(f'CREATE TRIGGER IF NOT EXISTS archive_generation_{table}_{i} AFTER {event} ON {table} BEGIN UPDATE archive_generation SET n=n+1 WHERE id=1; END')
            if restored:
                c.execute("UPDATE auto_archive_rules SET enabled=0,message='恢复后请重新预览并启用'")

    def _plan(self, device, target, layout):
        if layout not in ('code', 'actor-code') or not target or not Path(target).is_absolute():
            raise ValueError('请选择现有目标目录和命名模板')
        target = no_links(target)
        source = no_links(self.inventory.device(device)['root'])
        if target.is_relative_to(source) or source.is_relative_to(target):
            raise ValueError('来源和目标必须是两个独立目录')
        if (is_archive_path(target, archive_roots(self.db)) or target.is_relative_to(self.data)
                or self.data.is_relative_to(target)):
            raise ValueError('请选择独立的归档媒体目录')
        if any(target.is_relative_to(Path(p)) for p in self.libraries.exclusions()):
            raise ValueError('目标位于已排除的目录')
        with self.db() as c:
            for other in c.execute('SELECT r.target,d.root FROM auto_archive_rules r JOIN storage_devices d ON d.id=r.device WHERE r.device!=? AND enabled=1',(device,)):
                for a,b in ((target,Path(other['root'])),(source,Path(other['target']))):
                    if a.is_relative_to(b) or b.is_relative_to(a):
                        raise ValueError('此规则与已启用规则的来源或目标重叠')
        with self.db() as c:
            latest=c.execute('SELECT state FROM inventory_snapshots WHERE device_id=? ORDER BY created DESC LIMIT 1',(device,)).fetchone()
        if not latest or latest[0]!='done':
            raise ValueError('请先在硬盘管理完成一次完整盘点，处理盘点异常后重试')
        self.inventory.verify_root(self.inventory.device(device))
        proofs = [proof(source), proof(target)]
        plan = self.inventory.plan(device,str(target),layout,persist=False)
        policies=self.libraries.policies()
        for entry in plan['entries']:
            for field,label in [('source','来源'),('destination','目标')]:
                owner=self.libraries.owner(entry[field],policies)
                policy=next((p for p in policies if p['path']==owner),None)
                if policy and not self.libraries.included(entry[field],policy,entry['size']):
                    entry['conflicts'].append(label+'不符合媒体库范围')
        return plan, proofs

    def _summary(self, plan, proofs):
        items, evidence = [], []
        eligible = required = review = 0
        with self.db() as c:
            known = {(r['relative'], r['size'], r['mtime_ns']):r['job'] for r in c.execute(
                'SELECT * FROM auto_archive_items WHERE device=? AND target=?',(plan['device_id'],plan['target']))}
        for entry in plan['entries']:
            key = (entry['relative'],entry['size'],entry['mtime_ns'])
            issues = entry['conflicts']
            state = 'tracked' if key in known else 'review' if issues else 'ready'
            if state=='ready':
                eligible += 1
                required += entry['size'] + sum(r.get('size',0) for r in entry['companions'] if not r.get('shared'))
            elif state=='review':
                review += 1
            items.append(dict(relative=key[0], destination=entry['destination'],state=state, job=known.get(key,''),
                              reason='、'.join(LABELS.get(i,i) for i in issues) if state=='review' else ''))
            evidence.append([key,entry['destination'],state,issues if state!='tracked' else [],entry['companions']])
        return dict(eligible=eligible,review=review,bytes=required,total=len(items),
                    items=items,digest=stamp([plan['device_id'],plan['target'],plan['layout'],proofs,evidence]))

    def preview(self, device, target, layout):
        plan,proofs = self._plan(device,target,layout)
        return self._summary(plan,proofs)

    def enable(self, device, target, layout, digest):
        with self.lock:
            plan,proofs = self._plan(device,target,layout)
            summary = self._summary(plan,proofs)
            if digest != summary['digest']:
                raise ValueError('归档范围已变化，请重新预览')
            if not self.libraries.owner(plan['target'],self.libraries.policies()):
                self.libraries.save({'path':plan['target'],'automation':'off'})
            with self.db() as c:
                c.execute('INSERT OR REPLACE INTO auto_archive_rules VALUES(?,?,?,?,1,?,?)',
                          (device,plan['target'],layout,json.dumps(proofs),'',json.dumps(summary)))
        return {'ok':True}

    def correct(self,device,relative,code,part):
        from .organization_preflight import valid_component
        import re
        if not isinstance(code,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,79}',code) or not valid_component(code):
            raise ValueError('请输入有效作品编号')
        if part is not None and (type(part) is not int or not 1<=part<=999):
            raise ValueError('分段序号应为 1–999')
        with self.db() as c:
            row=c.execute('SELECT payload FROM inventory_annotations WHERE device_id=? AND relative_path=?',(device,relative)).fetchone()
        annotation=json.loads(row[0]) if row else {}
        annotation.update(archive_code=code,kind='part' if part else 'movie',number=part)
        self.inventory.annotate(device,relative,annotation)
        return {'ok':True}

    def pause(self, device):
        with self.lock, self.db() as c:
            c.execute("UPDATE auto_archive_rules SET enabled=0,message='已暂停生成新任务' WHERE device=?",(device,))
        return {'ok':True}

    def attention(self):
        with self.db() as c:
            return sum(r[0] for r in c.execute("SELECT COALESCE(json_extract(summary,'$.review'),0) FROM auto_archive_rules WHERE enabled=1"))

    def status(self):
        with self.db() as c:
            rules=[dict(r) for r in c.execute('SELECT device,target,layout,enabled,message,summary FROM auto_archive_rules ORDER BY device')]
            for r in rules:
                summary=json.loads(r.pop('summary'))
                r.update(review=summary.get('review',0),eligible=summary.get('eligible',0),
                         items=[i for i in summary.get('items',[]) if i['state']=='review'])
            jobs=[dict(r) for r in c.execute("""SELECT i.device,i.relative,i.job,j.state,i.exported
                FROM auto_archive_items i LEFT JOIN organization_jobs j ON j.id=i.job ORDER BY i.rowid DESC LIMIT 100""")]
        return dict(rules=rules,jobs=jobs)

    def tick(self, *, rescan=False, cancel=lambda: False):
        with self.db() as c:
            rules=[dict(r) for r in c.execute('SELECT * FROM auto_archive_rules WHERE enabled=1')]
        for rule in rules:
            if cancel():
                return
            try:
                self._process(rule,rescan,cancel)
            except ResourceBusy:
                continue
            except (OSError,ValueError) as exc:
                with self.db() as c:
                    c.execute('UPDATE auto_archive_rules SET message=? WHERE device=? AND enabled=1',(str(exc),rule['device']))

    def _process(self, rule, rescan, cancel):
        device,target,layout=rule['device'],rule['target'],rule['layout']
        source=self.inventory.device(device)['root']
        expected=json.loads(rule['proofs'])
        if not self.libraries.owner(target,self.libraries.policies()) or any(
                Path(target).is_relative_to(Path(path)) for path in self.libraries.exclusions()):
            self.pause(device)
            with self.db() as c:
                c.execute('UPDATE auto_archive_rules SET message=? WHERE device=?',('目标已移除或排除，重新启用前请核对媒体库',device))
            return
        if [proof(source),proof(target)]!=expected:
            raise ValueError('目录身份已变化，请重新预览并启用')
        with self.db() as c:
            last=c.execute("SELECT MAX(finished) FROM inventory_snapshots WHERE device_id=? AND state='done'",(device,)).fetchone()[0]
            pending=[dict(r) for r in c.execute("""SELECT i.* FROM auto_archive_items
                i LEFT JOIN auto_archive_checks x ON x.draft=i.draft
                JOIN organization_jobs j ON j.id=i.job AND j.state='done'
                WHERE device=? AND target=? AND (x.checked IS NULL OR x.checked<?)
                ORDER BY COALESCE(x.checked,0),i.rowid LIMIT 24""" ,(device,target,time.time()-300))]
        if rescan and (not last or time.time()-last>=900):
            with self.organization.jobs.leases.hold('inventory'):
                self.inventory.scan(device,cancel=cancel,reuse_metadata=True)
        if cancel():
            return
        errors=[]
        for item in pending:
            with self.db() as c:c.execute('INSERT OR REPLACE INTO auto_archive_checks VALUES(?,?)',(item['draft'],time.time()))
            try:self._export(item,expected)
            except (OSError,ValueError) as exc:errors.append(item['relative']+' · '+str(exc))
        with self.db() as c:
            generation=c.execute('SELECT n FROM archive_generation WHERE id=1').fetchone()[0]
        previous,checked=self.recent.get(device,(None,0))
        if rescan and previous==generation and time.monotonic()-checked<180:return
        plan,proofs=self._plan(device,target,layout)
        summary=self._summary(plan,proofs)
        with self.db() as c:
            c.execute("UPDATE auto_archive_rules SET message='',summary=? WHERE device=? AND enabled=1",(json.dumps(summary),device))
        submitted=0
        for entry,decision in zip(plan['entries'],summary['items']):
            if cancel():return
            if decision['state']=='review' or decision['job']:continue
            key=(device,entry['relative'],target,entry['size'],entry['mtime_ns'])
            if decision['state']=='ready':existing=None
            else:
                with self.db() as c:existing=c.execute('SELECT * FROM auto_archive_items WHERE device=? AND relative=? AND target=? AND size=? AND mtime_ns=?',key).fetchone()
            if existing and existing['job']:continue
            try:
                if not self._submit(rule,entry,plan,existing,expected,source,key):return
            except ResourceBusy:raise
            except (ValueError,OSError) as exc:
                errors.append(entry['relative']+' · '+str(exc))
                continue
            submitted+=1
            if submitted>=8:break
        if not submitted:self.recent[device]=(generation,time.monotonic())

        if errors:
            with self.db() as c:
                c.execute("UPDATE auto_archive_rules SET message=? WHERE device=?",('；'.join(errors[:3]),device))

    def _submit(self, rule, entry, plan, existing, expected, source, key):
        device, target, layout=rule['device'],rule['target'],rule['layout']
        with self.lock:
            with self.db() as c:
                current=c.execute('SELECT * FROM auto_archive_rules WHERE device=?',(device,)).fetchone()
            if not current or not current['enabled'] or (current['target'],current['layout'],current['proofs'])!=(target,layout,rule['proofs']):return False
            if [proof(source),proof(target)]!=expected:raise ValueError('归档目录身份变化')
            if not existing:
                # Freeze the exact preview that passed collision checks.
                payload={k:v for k,v in plan.items() if k not in ('id','target')}
                plan_id=uuid.uuid4().hex
                payload.update(entries=[entry],bytes=entry['size'])
                payload.pop('digest')
                payload['digest']=stamp(payload)
                with self.db() as c:
                    snap=c.execute("SELECT id FROM inventory_snapshots WHERE device_id=? AND created=?",(device,plan['snapshot_created'])).fetchone()
                    c.execute('INSERT INTO organization_plans VALUES(?,?,?,?,?,?,?)',(plan_id,device,target,snap[0],'preview_only',json.dumps(payload),time.time()))
                try:
                    draft=self.organization.prepare(plan_id,payload['digest'],[0],'copy')
                except (ValueError,OSError):
                    with self.db() as c:c.execute('DELETE FROM organization_plans WHERE id=?',(plan_id,))
                    raise
                draft_id,digest=draft['id'],draft['digest']
                with self.db() as c:c.execute('INSERT INTO auto_archive_items(device,relative,target,size,mtime_ns,draft,digest) VALUES(?,?,?,?,?,?,?)',(*key,draft_id,digest))
            else:
                draft_id,digest=existing['draft'],existing['digest']
            if [proof(source),proof(target)]!=expected:raise ValueError('归档目录身份变化')
            job=self.organization.approve(draft_id,digest)
            with self.db() as c:c.execute('UPDATE auto_archive_items SET job=? WHERE draft=?',(job,draft_id))
        return True

    def _export(self,item,expected):
        with self.db() as c:
            state=c.execute('SELECT state FROM organization_jobs WHERE id=?',(item['job'],)).fetchone()
            if not state or state[0]!='done':return
            row=c.execute("""SELECT v.*,l.path AS archive_path,l.size AS archive_size,l.mtime_ns AS archive_mtime
                FROM media_locations l JOIN media_assets a ON a.id=l.asset_id JOIN videos v ON v.id=a.video_id
                WHERE l.origin_task=?""",(item['job'],)).fetchone()
        if not row:return
        row=dict(row)
        path=no_links(row['archive_path'])
        if not path.is_relative_to(Path(item['target'])) or proof(item['target'])!=expected[1]:
            raise ValueError('归档目录身份变化')
        with self.db() as c:
            step=c.execute('SELECT details FROM organization_steps WHERE job_id=? AND ordinal=0 AND state="done"',(item['job'],)).fetchone()
        identity=json.loads(step[0]).get('file_identity') if step else None
        stat=path.stat()
        if identity!=[stat.st_dev,stat.st_ino]:raise ValueError('归档视频身份已变化')

        if (stat.st_size,stat.st_mtime_ns)!=(row['archive_size'],row['archive_mtime']):
            raise ValueError('归档视频已变化，请核对后补资料')
        root=ET.Element('movie')
        for tag,key in [('title','title'),('num','code'),('studio','studio'),('premiered','date'),('plot','plot')]:
            if row.get(key):ET.SubElement(root,tag).text=str(row[key])
        for name in names(row.get('actors')):ET.SubElement(ET.SubElement(root,'actor'),'name').text=name
        for tag in display_tags(row,{}):ET.SubElement(root,'genre').text=tag
        publish_attachment(path.with_suffix('.nfo'),ET.tostring(root,encoding='utf-8',xml_declaration=True))
        for art in ['poster','cover']+[f'still-{i}' for i in range(1,13)]:
            cache=self.data/f"{row['id']}-{art}.jpg"
            dest=path.with_name(path.stem+'-'+art+'.jpg')
            if cache.is_file() and not dest.exists():publish_attachment(dest,cache.read_bytes())
        with self.db() as c:c.execute('UPDATE auto_archive_items SET exported=1 WHERE draft=?',(item['draft'],))
