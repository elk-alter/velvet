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
from .storage_inventory import root_file_id, volume_identity, volume_details, destination_key
from .library_governance import names, display_tags
from .resource_leases import ResourceBusy
from . import archive_budget as budget
from .archive_templates import options_for
from .media_companions import destination as companion_destination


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
        from .archive_previews import ArchivePreviews
        self.previews=ArchivePreviews(self)
        self.ensure()
        from .archive_migration import ArchiveMigration
        self.migrations=ArchiveMigration(self)

    def ensure(self, restored=False):
        if restored:
            self.migrations.ensure()
            with self.previews.lock:
                for preview in self.previews.items.values():preview['cancel'].set()
                self.previews.items.clear()
        with self.db() as c:
            c.execute("""CREATE TABLE IF NOT EXISTS auto_archive_rules(
                device TEXT PRIMARY KEY,target TEXT,layout TEXT,proofs TEXT,enabled INTEGER,
                message TEXT DEFAULT '',summary TEXT DEFAULT '{}')""")
            c.execute("""CREATE TABLE IF NOT EXISTS auto_archive_items(
                device TEXT,relative TEXT,target TEXT,size INTEGER,mtime_ns INTEGER,
                draft TEXT,digest TEXT,job TEXT DEFAULT '',exported INTEGER DEFAULT 0,
                PRIMARY KEY(device,relative,target,size,mtime_ns))""")
            if 'options' not in {r[1] for r in c.execute('PRAGMA table_info(auto_archive_rules)')}:
                c.execute("ALTER TABLE auto_archive_rules ADD COLUMN options TEXT DEFAULT '{}'")
            c.execute('CREATE TABLE IF NOT EXISTS auto_archive_checks(draft TEXT PRIMARY KEY, checked REAL)')
            c.execute('CREATE TABLE IF NOT EXISTS archive_generation(id INTEGER PRIMARY KEY CHECK(id=1),n INTEGER)')
            c.execute('INSERT OR IGNORE INTO archive_generation VALUES(1,0)')
            for table,events in [('videos',('INSERT','UPDATE OF code,actors,locked_fields','DELETE')),
                                 ('inventory_annotations',('INSERT','UPDATE','DELETE')),
                                 ('inventory_snapshots',('UPDATE OF finished',)),
                                 ('auto_archive_rules',('UPDATE OF enabled,layout,target','INSERT'))]:
                for i,event in enumerate(events):
                    c.execute(f'CREATE TRIGGER IF NOT EXISTS archive_generation_{table}_{i} AFTER {event} ON {table} BEGIN UPDATE archive_generation SET n=n+1 WHERE id=1; END')
            c.execute("""CREATE TRIGGER IF NOT EXISTS archive_generation_film_metadata AFTER UPDATE OF
                title,studio,date,height,codec,source ON videos BEGIN UPDATE archive_generation SET n=n+1 WHERE id=1; END""")
            if restored:
                if c.execute("SELECT 1 FROM sqlite_master WHERE name='archive_migrations'").fetchone():
                    c.execute("UPDATE archive_migrations SET state='restored',message='恢复后请重新核对迁移清单' WHERE state!='done'")
                c.execute("UPDATE auto_archive_rules SET enabled=0,message='恢复后请重新预览并启用'")

    def _plan(self, device, target, layout, options=None, operation='copy',cancel=None):
        options=options_for(layout,{} if options is None else options)
        if not target or not Path(target).is_absolute():
            raise ValueError('请选择现有目标目录和命名模板')
        target = no_links(target)
        source = no_links(self.inventory.device(device)['root'])
        if source.is_relative_to(target) or (target.is_relative_to(source) and not options.get('fit')):
            raise ValueError('请选择两个并列目录。同盘整理时，请从来源列表选择具体文件夹，再选盘内另一个目录作为目标')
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
        plan = self.inventory.plan(device,str(target),layout,operation,persist=False,archive_options=options,cancel=cancel)
        plan['options']=options
        if target.is_relative_to(source):plan['excluded_target_subtree']=str(target)
        policies=self.libraries.policies()
        for entry in plan['entries']:
            for field,label in [('source','来源'),('destination','目标')]:
                owner=self.libraries.owner(entry[field],policies)
                policy=next((p for p in policies if p['path']==owner),None)
                if policy and not self.libraries.included(entry[field],policy,entry['size']):
                    entry['conflicts'].append(label+'不符合媒体库范围')
        # Include generated companions in the same collision namespace as copied files.
        destinations={}
        for e in plan['entries']:
            dest=Path(e['destination'])
            paths=[dest,dest.with_suffix('.nfo')]
            companions=[companion_destination(e['source'],dest,r['name'],r.get('kind')) for r in e['companions'] if not r.get('shared')]
            owned={destination_key(p) for p in companions}
            paths.extend(companions)
            image_bytes=0
            for suffix,cache in self.artwork(e['source_metadata'].get('id')):
                output=dest.with_name(dest.stem+'-'+suffix+'.jpg')
                if destination_key(output) not in owned and cache.is_file():
                    paths.append(output)
                    image_bytes+=cache.stat().st_size
            e['cached_image_bytes']=image_bytes
            for path in paths:
                key=destination_key(path)
                if key in destinations:
                    for item in (e,destinations[key]):
                        if '附件目标重名' not in item['conflicts']:item['conflicts'].append('附件目标重名')
                destinations[key]=e
            if dest.parent.is_dir() and any(path.exists() for path in paths[1:]):
                e['conflicts'].append('目标附件已存在')
        return plan, proofs

    def source_choices(self):
        """Include existing library roots and immediate indexed folders on whole-volume libraries."""
        policies=self.libraries.policies()
        roots={Path(p['path']) for p in policies}
        volumes={root for root in roots if root==Path(root.anchor)}
        choices=set(roots)
        if volumes:
            excluded=[Path(p) for p in self.libraries.exclusions()]
            with self.db() as c:
                for (value,) in c.execute('SELECT path FROM videos WHERE missing=0'):
                    path=Path(value)
                    if Path(path.anchor) in volumes and len(path.parts)>2:
                        child=Path(path.anchor)/path.parts[1]
                        if not any(child.is_relative_to(p) for p in excluded):choices.add(child)
        return [str(p) for p in sorted(choices,key=lambda p:str(p).casefold())]

    def _summary(self, plan, proofs):
        items, evidence = [], []
        eligible = video = companions = metadata = images = largest = review = 0
        with self.db() as c:
            outstanding,prior_reserve=budget.pending(c,proofs[1][0])
            known = {(r['relative'], r['size'], r['mtime_ns']):(r['job'],r['state']) for r in c.execute(
                'SELECT i.*, j.state FROM auto_archive_items i LEFT JOIN organization_jobs j ON j.id=i.job WHERE i.device=? AND i.target=?',(plan['device_id'],plan['target']))}
        for entry in plan['entries']:
            key = (entry['relative'],entry['size'],entry['mtime_ns'])
            issues = entry['conflicts']
            state = 'tracked' if key in known else 'review' if issues else 'ready'
            if state=='ready':
                eligible += 1
                video+=entry['size']
                resources=[r.get('size',0) for r in entry['companions'] if not r.get('shared') and r.get('available',True)]
                companions+=sum(resources)
                largest=max(largest,entry['size'],*resources)
                row=entry['source_metadata']
                nfo=len(self.nfo(row))
                art=entry['cached_image_bytes']
                metadata+=nfo
                images+=art
                entry['sidecar_bytes']=nfo+art
            elif state=='review':
                review += 1
            items.append(dict(relative=key[0],size=entry['size'],height=entry['source_metadata'].get('height'),
                              group=stamp(destination_key(Path(entry['destination']).with_suffix(''))),
                              destination=entry['destination'],state=state, job=known.get(key,('',None))[0], job_state=known.get(key,('',None))[1],
                              photos=[{'name':r['name'],'destination':str(companion_destination(entry['source'],entry['destination'],r['name'],'photo'))}
                                      for r in entry['companions'] if r.get('kind')=='photo' and not r.get('shared')],
                              retained=[r['name'] for r in entry['companions'] if r.get('shared')],
                              attachments=[r['name'] for r in entry['companions'] if not r.get('shared')],
                              reason='、'.join(LABELS.get(i,i) for i in issues) if state=='review' else ''))
            items[-1]['display_state']=('archived' if items[-1]['job_state']=='done' else 'working') if state=='tracked' else state
            evidence.append([key,entry['destination'],state,issues if state!='tracked' else [],entry['companions']])
        required=video+companions+metadata+images
        reserve=max(100*1024**2,required//20,largest,prior_reserve,plan['options']['reserve'])
        space=budget.estimate(budget.free_bytes(plan['target']),video,companions,metadata,images,outstanding,reserve)
        batch=None
        if plan['options'].get('fit'):
            batch=budget.fit_batch(plan['entries'],items,space,plan['options']['reserve'],prior_reserve)
        same_volume=proofs[0][0]==proofs[1][0]
        moving=same_volume and volume_details(plan['target'])['filesystem'].upper()!='EXFAT'
        count=0
        for item in items:
            selected=item['state']=='ready' and (batch is None or (count<8 if moving else item.get('in_batch')))
            if selected:
                item['in_migration']=True
                count+=1
        migration=dict(count=count,same_volume=same_volume,source_volume=proofs[0][0],target_volume=proofs[1][0],
                       source_root=plan['source_root'],target_root=plan['target'],operation='move' if moving else 'copy')
        totals={k:0 for k in ('ready','review','archived','working')}
        reasons={}
        for item,entry in zip(items,plan['entries']):
            totals[item['display_state']]+=1
            if item['state']=='ready':
                sizes=[r.get('size',0) for r in entry['companions'] if not r.get('shared') and r.get('available',True)]
                write=entry['size']+sum(sizes)+entry['sidecar_bytes']
                margin=max(100*1024**2,plan['options']['reserve'],prior_reserve,write//20,entry['size'],*sizes)
                if space['free'] is not None and write+margin>space['free']-outstanding:
                    item['category']='复制空间不足'
                    reasons['复制空间不足']=reasons.get('复制空间不足',0)+1
            if item['state']=='review':
                reason=item['reason']
                category=next((label for terms,label in ((('空间','容量'),'空间或容量待核对'),(('重名','冲突','多个候选','同名'),'命名冲突'),(('演员',),'缺演员'),(('番号','编号'),'缺编号或片名年份'),(('片名','上映年份'),'作品资料'),(('剧集','分段'),'分集关系')) if any(term in reason for term in terms)),'其他待核对')
                item['category']=category
                reasons[category]=reasons.get(category,0)+1
        return dict(totals=totals,reasons=reasons,eligible=eligible,review=review,bytes=required,space=space,batch=batch,migration=migration,total=len(items),
                    items=items,digest=stamp([plan['device_id'],plan['target'],plan['layout'],plan['options'],proofs,evidence]))

    @staticmethod
    def saved_summary(summary):
        # Full file lists stay in the paged preview. Rule cards only need review examples.
        from itertools import islice
        review=(item for item in summary['items'] if item['state']=='review')
        return json.dumps(dict(summary,items=list(islice(review,50))))

    def preview(self, device, target, layout, options=None):
        plan,proofs = self._plan(device,target,layout,options)
        return self._summary(plan,proofs)

    def enable(self, device, target, layout, digest, options=None):
        if options and (options.get('deferred') or 'only' in options):raise ValueError('本批暂缓仅适用于迁移，请清除选择再创建复制规则')
        with self.lock:
            plan,proofs = self._plan(device,target,layout,options)
            summary = self._summary(plan,proofs)
            if digest != summary['digest']:
                raise ValueError('归档范围已变化，请重新预览')
            budget.require_batch(summary)
            if not self.libraries.owner(plan['target'],self.libraries.policies()):
                self.libraries.save({'path':plan['target'],'automation':'off'})
            with self.db() as c:
                c.execute('INSERT OR REPLACE INTO auto_archive_rules(device,target,layout,proofs,enabled,message,summary,options) VALUES(?,?,?,?,1,?,?,?)',
                          (device,plan['target'],layout,json.dumps(proofs),'',self.saved_summary(summary),json.dumps(plan['options'])))
        return {'ok':True}

    def correct(self,device,relative,code,part,fields=None):
        from .organization_preflight import valid_component
        import re
        if not isinstance(code,str) or (code and (not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,79}',code) or not valid_component(code))):
            raise ValueError('请输入有效作品编号')
        if part is not None and (type(part) is not int or not 1<=part<=999):
            raise ValueError('分段序号应为 1–999')
        with self.db() as c:
            row=c.execute('SELECT payload FROM inventory_annotations WHERE device_id=? AND relative_path=?',(device,relative)).fetchone()
        annotation=json.loads(row[0]) if row else {}
        fields=fields or {}
        if not isinstance(fields,dict) or set(fields)-{'title','edition','season','collection','kind','year','actor'}:raise ValueError('无效的修正字段')
        if not (code or fields or part):raise ValueError('请填写番号、片名、上映年份或分盘信息')
        if code:annotation['archive_code']=code
        if part is not None:annotation.update(kind='part',number=part)
        elif code and not fields:annotation.update(kind='movie',number=None)
        annotation.update(fields)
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
            rules=[dict(r) for r in c.execute('SELECT device,target,layout,enabled,message,summary,options FROM auto_archive_rules ORDER BY device')]
            for r in rules:
                summary=json.loads(r.pop('summary'))
                r['options']=json.loads(r['options'] or '{}');r['space']=summary.get('space')
                r.update(review=summary.get('review',0),eligible=summary.get('eligible',0),
                         items=[i for i in summary.get('items',[]) if i['state']=='review'][:50])
            jobs=[dict(r) for r in c.execute("""SELECT i.device,i.relative,i.job,j.state,i.exported
                FROM auto_archive_items i LEFT JOIN organization_jobs j ON j.id=i.job ORDER BY i.rowid DESC LIMIT 100""")]
        return dict(rules=rules,jobs=jobs,migrations=self.migrations.status())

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
        plan,proofs=self._plan(device,target,layout,json.loads(rule['options'] or '{}'))
        summary=self._summary(plan,proofs)
        with self.db() as c:
            c.execute("UPDATE auto_archive_rules SET message='',summary=? WHERE device=? AND enabled=1",(self.saved_summary(summary),device))
        budget.require_batch(summary)
        submitted=0
        for entry,decision in zip(plan['entries'],summary['items']):
            if cancel():return
            if decision['state']=='review' or decision['job']:continue
            if decision['state']=='ready' and summary['batch'] and not decision.get('in_batch'):continue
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
            if not current or not current['enabled'] or (current['target'],current['layout'],current['proofs'],current['options'])!=(target,layout,rule['proofs'],rule['options']):return False
            if [proof(source),proof(target)]!=expected:raise ValueError('归档目录身份变化')
            if not existing:
                # Freeze the exact preview that passed collision checks.
                payload={k:v for k,v in plan.items() if k not in ('id','target')}
                plan_id=uuid.uuid4().hex
                entry['source_metadata']['archive_budget']={'sidecars':entry.get('sidecar_bytes',0),'reserve':plan['options']['reserve']}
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
        with self.db() as c:
            stored=c.execute('SELECT payload FROM organization_jobs WHERE id=?',(item['job'],)).fetchone()
        entry=json.loads(stored[0])['entries'][0]
        self.export_files(path,row,entry.get('metadata',{}).get('archive_budget',{}).get('reserve',0))
        with self.db() as c:c.execute('UPDATE auto_archive_items SET exported=1 WHERE draft=?',(item['draft'],))

    def export_files(self,path,row,reserve=0):
        token=volume_identity(path.parent)[0]
        def check_space(size):
            with self.db() as c:outstanding,keep=budget.pending(c,token)
            budget.require_space(budget.estimate(budget.free_bytes(path.parent),0,0,size,0,outstanding,max(keep,reserve)))
        nfo=path.with_suffix('.nfo')
        if not nfo.exists():
            data=self.nfo(row)
            check_space(len(data))
            publish_attachment(nfo,data)
        for art,cache in self.artwork(row['id']):
            dest=path.with_name(path.stem+'-'+art+'.jpg')
            if cache.is_file() and not dest.exists():
                data=cache.read_bytes()
                check_space(len(data))
                publish_attachment(dest,data)

    def artwork(self,video_id):
        if video_id:
            for art in ['poster','cover']+[f'still-{i}' for i in range(1,13)]:
                yield art,self.data/f"{video_id}-{art}.jpg"

    @staticmethod
    def nfo(row):
        root=ET.Element('movie')
        for tag,key in [('title','title'),('num','code'),('studio','studio'),('premiered','date'),('plot','plot')]:
            if row.get(key):ET.SubElement(root,tag).text=str(row[key])
        for name in names(row.get('actors')):ET.SubElement(ET.SubElement(root,'actor'),'name').text=name
        for tag in display_tags(row,{}):ET.SubElement(root,'genre').text=tag
        return ET.tostring(root,encoding='utf-8',xml_declaration=True)
