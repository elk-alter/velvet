"""Persistent library relationships and reversible application-data maintenance."""
import hashlib,json,sqlite3,time,zipfile,tempfile,threading
from contextlib import closing
from functools import lru_cache
from os.path import split
from .restore_safety import require_reconciled_files
from .video_ids import ensure_video_ids,high_watermark
from pathlib import Path
from .media_presentation import PART_PATTERN,identity_presentation,file_stem

@lru_cache(maxsize=1024)
def relationship_directory(value):
 directory=Path(value)
 return str(directory),directory.name

class LibraryCore:
 def __init__(self,db,data,presentation,identity_traits=None):
  self.db,self.data,self.present=db,data,presentation
  self.identity_traits=identity_traits
  with db() as c:
   c.execute('CREATE TABLE IF NOT EXISTS media_links(video_id INTEGER PRIMARY KEY,movie_key TEXT,version_key TEXT,part_no INTEGER,manual INTEGER DEFAULT 0)')
   c.execute('CREATE TRIGGER IF NOT EXISTS media_link_forget AFTER DELETE ON videos BEGIN DELETE FROM media_links WHERE video_id=OLD.id; END')
   c.execute('CREATE TABLE IF NOT EXISTS movie_preferences(movie_key TEXT PRIMARY KEY,version_key TEXT)')
   pref_fields={r[1] for r in c.execute('PRAGMA table_info(movie_preferences)')}
   if 'preferred_id' not in pref_fields:c.execute('ALTER TABLE movie_preferences ADD COLUMN preferred_id INTEGER')
   c.execute('CREATE TABLE IF NOT EXISTS duplicate_preference_history(group_key TEXT PRIMARY KEY,payload TEXT)')
   c.execute('CREATE TABLE IF NOT EXISTS relationship_undo(id INTEGER PRIMARY KEY,created REAL,payload TEXT)')
   c.execute('CREATE TABLE IF NOT EXISTS app_state(name TEXT PRIMARY KEY,value TEXT)')
   c.execute('CREATE TABLE IF NOT EXISTS media_relation_revision(id INTEGER PRIMARY KEY,generation INTEGER,reconciled INTEGER)')
   c.execute('INSERT OR IGNORE INTO media_relation_revision(id,generation,reconciled) VALUES(1,1,0)')
   fields={r[1] for r in c.execute('PRAGMA table_info(media_relation_revision)')}
   if 'first_dirty' not in fields:
    c.execute('ALTER TABLE media_relation_revision ADD COLUMN first_dirty INTEGER')
    c.execute('UPDATE media_relation_revision SET first_dirty=NULL,generation=generation+1 WHERE id=1')
    for name in ('insert','delete','update','manual','link_INSERT','link_DELETE','path'):
     c.execute('DROP TRIGGER IF EXISTS media_relation_'+name)
   for name,action,ident in (
    ('insert','AFTER INSERT ON videos','NEW.id'),
    ('delete','AFTER DELETE ON videos','OLD.id'),
    ('update','AFTER UPDATE OF id,path,code,height,codec,censor_override,amane_snapshot ON videos','MIN(OLD.id,NEW.id)'),
    ('manual','AFTER UPDATE OF manual,movie_key,version_key,part_no ON media_links WHEN OLD.manual!=NEW.manual OR NEW.manual=1','NEW.video_id'),
    ('link_INSERT','AFTER INSERT ON media_links','NEW.video_id'),
    ('link_DELETE','AFTER DELETE ON media_links','OLD.video_id'),
    ('replace_path','BEFORE INSERT ON videos WHEN EXISTS(SELECT 1 FROM videos WHERE path=NEW.path AND id!=NEW.id)','(SELECT id FROM videos WHERE path=NEW.path)'),
   ):
    self._relation_trigger(c,name,action,ident)
   if not c.execute("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='media_relation_source_metadata'").fetchone():
    self._relation_trigger(c,'source_metadata',
     'AFTER UPDATE OF source_tags,studio ON videos WHEN OLD.source_tags IS NOT NEW.source_tags OR OLD.studio IS NOT NEW.studio','NEW.id')
    c.execute('UPDATE media_relation_revision SET first_dirty=NULL,generation=generation+1 WHERE id=1')
   c.execute('CREATE INDEX IF NOT EXISTS media_link_movie ON media_links(movie_key,version_key,part_no,video_id)')
   c.execute('CREATE INDEX IF NOT EXISTS duplicate_preferred_id ON duplicate_choices(preferred_id)')
 def _relation_trigger(self,c,name,event,ident):
  c.execute(f'''CREATE TRIGGER IF NOT EXISTS media_relation_{name} {event} BEGIN
   UPDATE media_relation_revision
   SET first_dirty=CASE WHEN generation!=reconciled AND first_dirty IS NULL THEN NULL
                        ELSE MIN(COALESCE(first_dirty,{ident}),{ident}) END,
       generation=generation+1 WHERE id=1;
  END''')
 def infer(self,row):
  directory,name=split(row['path'])
  if self.identity_traits is identity_presentation and name and name!='.':
   parent,parent_name=relationship_directory(directory)
   filename=file_stem(name)
   r=self.identity_traits(row,name_parts=(filename,parent_name))
  else:
   p=Path(row['path']);r=self.identity_traits(row,p) if self.identity_traits else self.present(row)
   parent,filename=str(p.parent),p.stem
  code=row.get('code','').strip().upper()
  stem=PART_PATTERN.sub('',filename)
  movie='code:'+code if code else 'local:'+hashlib.sha256((parent+stem).casefold().encode()).hexdigest()[:20]
  version='v:'+hashlib.sha256((movie+'|'+parent.casefold()+'|'+stem.casefold()+'|'+str(row.get('height',0))+'|'+str(row.get('codec',''))+'|'+r['censorship']+'|'+str(r['vr'])).encode()).hexdigest()[:20]
  return movie,version,r['part_index'] or 1
 def reconcile(self):
  with self.db() as c:
   occupied=set()
   relation_paths={}
   asset_table=c.execute("SELECT 1 FROM sqlite_master WHERE name='media_assets'").fetchone()
   has_paths=asset_table and 'relation_path' in {r[1] for r in c.execute('PRAGMA table_info(media_assets)')}
   if has_paths:
    for action,row in (('INSERT','NEW'),('DELETE','OLD')):
     self._relation_trigger(c,'path_'+action,f"AFTER {action} ON media_assets WHEN {row}.video_id IS NOT NULL AND {row}.relation_path!=''",f'{row}.video_id')
    self._relation_trigger(c,'path','AFTER UPDATE OF relation_path,video_id ON media_assets WHEN (OLD.relation_path IS NOT NEW.relation_path OR OLD.video_id IS NOT NEW.video_id) AND COALESCE(NEW.video_id,OLD.video_id) IS NOT NULL','MIN(COALESCE(OLD.video_id,NEW.video_id),COALESCE(NEW.video_id,OLD.video_id))')
   revision=c.execute('SELECT generation,reconciled,first_dirty FROM media_relation_revision WHERE id=1').fetchone()
   if revision[0]==revision[1]:return
   c.execute('BEGIN IMMEDIATE')
   first=c.execute('SELECT first_dirty FROM media_relation_revision WHERE id=1').fetchone()[0]
   has_prefix=first is not None and c.execute('SELECT 1 FROM media_links WHERE video_id<? LIMIT 1',(first,)).fetchone() is not None
   suffix=' WHERE id>=?' if first is not None else ''
   bounds=(first,) if first is not None else ()
   old_links={r['video_id']:r for r in c.execute('SELECT * FROM media_links'+(' WHERE video_id>=?' if bounds else ''),bounds)}
   if has_paths:
    relation_paths={r['video_id']:r['relation_path'] for r in c.execute("SELECT video_id,relation_path FROM media_assets WHERE video_id IS NOT NULL AND relation_path!=''"+(' AND video_id>=?' if bounds else ''),bounds)}
   changes=[]
   def write_links(rows):
    placeholders=','.join(['(?,?,?,?,0)']*len(rows))
    c.execute('INSERT INTO media_links VALUES '+placeholders+
              ' ON CONFLICT(video_id) DO UPDATE SET movie_key=excluded.movie_key,version_key=excluded.version_key,part_no=excluded.part_no',
              [value for row in rows for value in row])
   cursor=c.execute('SELECT id,path,code,height,codec,censor_override,amane_snapshot,source_tags,studio FROM videos'+suffix+' ORDER BY id',bounds)
   for raw in cursor:
    row=dict(raw);old=old_links.get(row['id'])
    if old and old['manual']:
     occupied.add((old['movie_key'],old['version_key'],old['part_no']));continue
    row['path']=relation_paths.get(row['id'],row['path'])
    movie,version,part=self.infer(row)
    earlier=has_prefix and c.execute(
     'SELECT 1 FROM media_links l JOIN videos v ON v.id=l.video_id WHERE l.movie_key=? AND l.version_key=? AND l.part_no=? AND l.video_id<? LIMIT 1',
     (movie,version,part,first)).fetchone()
    if (movie,version,part) in occupied or earlier:version+=':copy:'+str(row['id'])
    occupied.add((movie,version,part))
    if old and (old['movie_key'],old['version_key'],old['part_no'])==(movie,version,part):continue
    changes.append((row['id'],movie,version,part))
    if len(changes)==225:
     write_links(changes)
     changes.clear()
   if changes:write_links(changes)
   c.execute('UPDATE media_relation_revision SET reconciled=generation,first_dirty=NULL WHERE id=1')
 def hierarchy(self,movie_key=None):
  self.reconcile()
  with self.db() as c:
   links={r['video_id']:dict(r) for r in c.execute('SELECT * FROM media_links'+(' WHERE movie_key=?' if movie_key is not None else ''),(movie_key,) if movie_key is not None else ())}
   pref_rows=[dict(r) for r in c.execute('SELECT * FROM movie_preferences'+(' WHERE movie_key=?' if movie_key is not None else ''),(movie_key,) if movie_key is not None else ())];prefs={r['movie_key']:r['version_key'] for r in pref_rows};preferred_ids={r['movie_key']:r['preferred_id'] for r in pref_rows}
   choices=[r[0] for r in c.execute('SELECT preferred_id FROM duplicate_choices'+(' WHERE preferred_id IN (SELECT video_id FROM media_links WHERE movie_key=?)' if movie_key is not None else ''),(movie_key,) if movie_key is not None else ())]
   rows=[self.present(r) for r in c.execute('SELECT v.* FROM videos v'+(' JOIN media_links l ON l.video_id=v.id WHERE l.movie_key=?' if movie_key is not None else '')+' ORDER BY v.mtime DESC',(movie_key,) if movie_key is not None else ())]
  excluded=getattr(self,'excluded',lambda:[])()
  rows=[r for r in rows if not any(Path(r['path']).is_relative_to(Path(root)) for root in excluded)]
  rows=getattr(self,'filter_rows',lambda rows:rows)(rows)
  movies={}
  for row in rows:
   link=links[row['id']];row.update(movie_key=link['movie_key'],version_key=link['version_key'],part_index=link['part_no'],relation_manual=link['manual'])
   movies.setdefault(link['movie_key'],{}).setdefault(link['version_key'],[]).append(row)
  result=[]
  for movie,versions in movies.items():
   outputs=[]
   for key,parts in versions.items():
    parts.sort(key=lambda p:(p['part_index'],p['id']));first=next((p for p in parts if not p['missing']),parts[0])
    # Resume the first unfinished part with progress, otherwise first unfinished part.
    playable=[p for p in parts if not p['missing']]
    resume=next((p for p in playable if not p['watched'] and p['position']>0),next((p for p in playable if not p['watched']),first))
    content=first['censorship'] if len({p['censorship'] for p in parts})==1 else 'mixed'
    content_label=first['censorship_label'] if content!='mixed' else '分段标记不一致'
    label=' / '.join(dict.fromkeys(p['resolution_label'] for p in parts))+' · '+content_label+' · '+(first['codec'] or '未知编码')
    v=dict(first,resolution_label=' / '.join(dict.fromkeys(p['resolution_label'] for p in parts)),height=min(p['height'] or 0 for p in parts),_parts=parts,version_key=key,version_label=label,resume_id=resume['id'],duration=sum(p['duration'] or 0 for p in parts),size=sum(p['size'] or 0 for p in parts),watched=all(p['watched'] for p in parts),position=max(p['position'] for p in parts),missing=all(p['missing'] for p in parts),preferred=any(p['id'] in choices for p in parts))
    v.update(censorship=content,censorship_label=content_label)
    outputs.append(v)
   outputs.sort(key=lambda v:(v['missing'],not v['preferred'],-v['height'],-v['size']))
   preferred=next((v for v in outputs if any(p['id']==preferred_ids.get(movie) for p in v['_parts']) and not v['missing']),next((v for v in outputs if v['version_key']==prefs.get(movie) and not v['missing']),outputs[0]))
   # Per-file/part metadata stays on versions; never sum alternative-version durations.
   allparts=[p for v in outputs for p in v['_parts']]
   result.append(dict(preferred,movie_key=movie,_versions=outputs,id=preferred['resume_id'],favorite=any(p['favorite'] for p in allparts),mtime=max(p['mtime'] for p in allparts),part_search=' '.join(p['path'] for p in allparts)))
  return result
 def relation(self,changes):
  if not isinstance(changes,list) or not 1<=len(changes)<=100:raise ValueError('请选择 1–100 个文件')
  self.reconcile()
  with self.db() as c:
   before=[]
   for change in changes:
    vid=int(change['id']);old=c.execute('SELECT * FROM media_links WHERE video_id=?',(vid,)).fetchone()
    if not old:raise ValueError('文件不存在')
    part=int(change.get('part_no',1));movie=str(change['movie_key']).strip();version=str(change['version_key']).strip()
    if not movie or not version or not 1<=part<=999:raise ValueError('影片/版本名称或分段序号无效')
    snapshot=dict(old)
    if c.execute("SELECT 1 FROM sqlite_master WHERE name='media_assets'").fetchone():
     asset=c.execute('SELECT id,relation_path FROM media_assets WHERE video_id=?',(vid,)).fetchone()
     if asset:snapshot.update(asset_id=asset['id'],relation_path=asset['relation_path'])
    before.append(snapshot);c.execute('UPDATE media_links SET movie_key=?,version_key=?,part_no=?,manual=1 WHERE video_id=?',(movie,version,part,vid))
   # Reject ambiguous ordering within affected versions.
   for key in {x['version_key'] for x in changes}:
    conflict=c.execute('SELECT part_no,COUNT(*) FROM media_links WHERE version_key=? GROUP BY movie_key,part_no HAVING COUNT(*)>1',(key,)).fetchone()
    if conflict:raise ValueError('同一版本中有重复分段序号，请分为不同版本或重新排序')
   c.execute('INSERT INTO relationship_undo(created,payload) VALUES(?,?)',(time.time(),json.dumps(before)))
 def reset(self,ids):
  with self.db() as c:
   before=[]
   for vid in ids:
    row=c.execute('SELECT * FROM media_links WHERE video_id=?',(int(vid),)).fetchone()
    if row:
     snapshot=dict(row)
     if c.execute("SELECT 1 FROM sqlite_master WHERE name='media_assets'").fetchone():
      asset=c.execute('SELECT id,relation_path FROM media_assets WHERE video_id=?',(int(vid),)).fetchone()
      if asset:
       snapshot['asset_id']=asset['id'];snapshot['relation_path']=asset['relation_path']
       c.execute('UPDATE media_assets SET relation_path=(SELECT path FROM videos WHERE id=?) WHERE id=?',(int(vid),asset['id']))
     before.append(snapshot);c.execute('UPDATE media_links SET manual=0 WHERE video_id=?',(int(vid),))
   c.execute('INSERT INTO relationship_undo(created,payload) VALUES(?,?)',(time.time(),json.dumps(before)))
  self.reconcile()
 def undo(self):
  with self.db() as c:
   last=c.execute('SELECT * FROM relationship_undo ORDER BY id DESC LIMIT 1').fetchone()
   if not last:raise ValueError('没有可撤销的关系修改')
   for row in json.loads(last['payload']):
    if not c.execute('SELECT 1 FROM videos WHERE id=?',(row['video_id'],)).fetchone():continue
    if 'asset_id' in row:
     asset=c.execute('SELECT id FROM media_assets WHERE video_id=?',(row['video_id'],)).fetchone()
     if not asset or asset['id']!=row['asset_id']:continue
     c.execute('UPDATE media_assets SET relation_path=? WHERE id=?',(row['relation_path'],row['asset_id']))
    c.execute('INSERT OR REPLACE INTO media_links VALUES(?,?,?,?,?)',tuple(row[k] for k in ['video_id','movie_key','version_key','part_no','manual']))
   c.execute('DELETE FROM relationship_undo WHERE id=?',(last['id'],))
 def prefer(self,vid):
  self.reconcile()
  with self.db() as c:
   row=c.execute('SELECT * FROM media_links WHERE video_id=?',(int(vid),)).fetchone()
   if not row:raise ValueError('文件不存在')
   c.execute('INSERT INTO movie_preferences(movie_key,version_key,preferred_id) VALUES(?,?,?) ON CONFLICT(movie_key) DO UPDATE SET version_key=excluded.version_key,preferred_id=excluded.preferred_id',(row['movie_key'],row['version_key'],int(vid)))
 def backup(self,prefix='manual'):
  target=self.data/'backups';target.mkdir(exist_ok=True)
  name=prefix+'-'+time.strftime('%Y%m%d-%H%M%S')+'-'+str(time.time_ns()%1000000)+'.zip';out=target/name
  with tempfile.TemporaryDirectory(dir=target,prefix='.backup-') as temp:
   dbpath=Path(temp)/'library.db'
   with self.db() as source:
    with closing(sqlite3.connect(dbpath)) as dest:source.backup(dest)
   staged=Path(temp)/'backup.zip'
   with zipfile.ZipFile(staged,'w',zipfile.ZIP_DEFLATED) as z:
    z.write(dbpath,'library.db');z.writestr('manifest.json',json.dumps({'schema':1,'version':(Path(__file__).resolve().parents[1]/'VERSION').read_text('utf-8-sig').strip(),'created':time.time()}))
    for file in ('settings.json','tag_rules.json'):
     p=self.data/file
     if p.exists():z.write(p,file)
   staged.replace(out)
  return name
 def backups(self):
  target=self.data/'backups';return [{'name':p.name,'size':p.stat().st_size,'created':p.stat().st_mtime} for p in sorted(target.glob('*.zip'),key=lambda p:p.stat().st_mtime,reverse=True)]
 def validate_backup(self,name):
  if Path(name).name!=name or not name.endswith('.zip'):raise ValueError('备份名称无效')
  path=self.data/'backups'/name
  with zipfile.ZipFile(path) as z:
   if z.getinfo('library.db').file_size>512_000_000:raise ValueError('备份数据库过大')
   manifest=json.loads(z.read('manifest.json'))
   if manifest.get('schema')!=1:raise ValueError('不支持的备份版本')
   with tempfile.TemporaryDirectory(dir=self.data) as temp:
    p=Path(temp)/'check.db';p.write_bytes(z.read('library.db'))
    with closing(sqlite3.connect(p)) as c:
     if c.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise ValueError('备份校验失败')
     tables={r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
     if not {'videos','media_links','movie_preferences','actor_preferences'}.issubset(tables):raise ValueError('备份缺少必要资料表')
     required={'videos':{'id','path','code','locked_fields','amane_snapshot','position'},'media_links':{'video_id','movie_key','version_key','part_no','manual'},'movie_preferences':{'movie_key','version_key'},'actor_preferences':{'name','rating','favorite'}}
     for table,columns in required.items():
      if not columns.issubset({r[1] for r in c.execute('PRAGMA table_info('+table+')')}):raise ValueError('备份表结构不兼容：'+table)
   for filename in ('settings.json','tag_rules.json'):
    if filename in z.namelist():
     value=json.loads(z.read(filename))
     if not isinstance(value,dict if filename=='settings.json' else list):raise ValueError('备份配置格式错误')
  return path
 def preview_restore(self,name):
  from .restore_reconciliation import RestoreAudit,settings_signature,file_hash,store_plan
  path=self.validate_backup(name)
  with zipfile.ZipFile(path) as z,tempfile.TemporaryDirectory(dir=self.data) as temp:
   incoming=Path(temp)/'incoming.db';incoming.write_bytes(z.read('library.db'))
   with self.db() as current,closing(sqlite3.connect(incoming)) as source:
    report=RestoreAudit(current,source).inspect(file_hash(path),settings_signature(self.data))
  return store_plan(self.data,report,name)

 def restore(self,name,reconciliation=None):
  from .restore_reconciliation import approve_report,settings_signature,file_hash,save_private_json,load_plan
  import uuid
  path=self.validate_backup(name)
  with zipfile.ZipFile(path) as z,tempfile.TemporaryDirectory(dir=self.data) as temp:
   p=Path(temp)/'restore.db';p.write_bytes(z.read('library.db'))
   permit=None
   if reconciliation is not None:
    previous=load_plan(self.data,reconciliation,name)
    with self.db() as current,closing(sqlite3.connect(p)) as source:
     permit=approve_report(current,source,previous,file_hash(path),settings_signature(self.data))
   with self.db() as c:
    require_reconciled_files(c,permit,'current');watermark=high_watermark(c,self.data)
   with closing(sqlite3.connect(p)) as source:require_reconciled_files(source,permit,'incoming')
   rollback=self.backup('before-restore')
   if permit:
    receipt=dict(permit.report,before_backup=rollback,backup=name,media_modified=False)
    save_private_json(self.data/'restore-audits'/(uuid.uuid4().hex+'.json'),receipt)
   ensure_video_ids(lambda:closing(sqlite3.connect(p)),self.data,minimum=watermark)
   with closing(sqlite3.connect(p)) as source:
    with self.db() as dest:source.backup(dest)
   for filename in ('settings.json','tag_rules.json'):
    if filename in z.namelist():(self.data/filename).write_bytes(z.read(filename))
    else:(self.data/filename).unlink(missing_ok=True)
  self.__init__(self.db,self.data,self.present,identity_traits=self.identity_traits)
  return rollback
