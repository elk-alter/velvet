import os,json,sqlite3,threading,subprocess,shutil,time,webbrowser,sys,re,mimetypes,secrets
import xml.etree.ElementTree as ET
import base64,hmac,hashlib,socket,datetime
from urllib.error import HTTPError
from pathlib import Path
from urllib.request import Request,urlopen
from urllib.parse import urlparse,quote,parse_qs
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from velvet.media_naming import fallback_title, generic_name
from velvet.local_media_access import (directory_roots,directory_page,local_directory,playback_info,subtitle_files,read_subtitle,
                                server_media_location,server_media_status)
from velvet.runtime_config import diagnostics, interactive_catalog_thread, load_runtime
from velvet.frontend import serve_frontend
from velvet.lan_runtime import LanRuntime
from velvet.lan_viewer import ViewerCatalog
RUNTIME=load_runtime(sys.argv[1:] if __name__=='__main__' else ())
ROOT=Path(__file__).resolve().parent
WEB=ROOT/'web'
APP_VERSION=(ROOT/'VERSION').read_text('utf-8-sig').strip()
UI_ASSETS={
 '/appearance.js':('appearance.js','text/javascript'),
 '/liquid-glass.css':('liquid-glass.css','text/css'),
 '/glass-controls.js':('glass-controls.js','text/javascript'),
 '/glass-controls.css':('glass-controls.css','text/css'),
 '/workflow.js':('workflow.js','text/javascript'),
 '/lan-player.js':('lan-player.js','text/javascript'),
 '/headset.html':('headset.html','text/html'),
 '/headset.js':('headset.js','text/javascript'),
 '/velvet.css':('velvet.css','text/css'),
 '/':('index.html','text/html'),
 '/catalog_tools.js':('catalog_tools.js','text/javascript'),
 '/management.js':('management.js','text/javascript'),
 '/auto_archive.js':('auto_archive.js','text/javascript'),
 '/disk_manager.js':('disk_manager.js','text/javascript'),
 '/backlog.js':('backlog.js','text/javascript'),
 '/disk_selection.js':('disk_selection.js','text/javascript'),
 '/disk_file_view.js':('disk_file_view.js','text/javascript'),
 '/manager_routes.js':('manager_routes.js','text/javascript'),
 '/management.css':('management.css','text/css'),
 '/actor_portrait.js':('actor_portrait.js','text/javascript'),
 '/browse.js':('browse.js','text/javascript'),
 '/atlas.css':('atlas.css','text/css'),
 '/atlas.js':('atlas.js','text/javascript'),
 '/floating-player.css':('floating-player.css','text/css'),
 '/floating-player.js':('floating-player.js','text/javascript'),
 '/server_browse.js':('server_browse.js','text/javascript'),
 '/metadata_repair.js':('metadata_repair.js','text/javascript'),
 '/film_detail.js':('film_detail.js','text/javascript'),
 '/discovery.js':('discovery.js','text/javascript'),
 '/movie_detail_view.js':('movie_detail_view.js','text/javascript'),
 '/browse.css':('browse.css','text/css'),
 '/file_review.js':('file_review.js','text/javascript'),
}
LOGIN_ASSETS={'/login-ui'+route: UI_ASSETS[route] for route in (
 '/appearance.js','/glass-controls.js','/glass-controls.css','/liquid-glass.css')}
VIEWER_ASSETS={
 '/appearance.js':('appearance.js','text/javascript'),
 '/liquid-glass.css':('liquid-glass.css','text/css'),
 '/glass-controls.js':('glass-controls.js','text/javascript'),
 '/glass-controls.css':('glass-controls.css','text/css'),
 '/floating-player.css':('floating-player.css','text/css'),
 '/floating-player.js':('floating-player.js','text/javascript'),
 '/':('lan-viewer.html','text/html'),
 '/lan-player.js':('lan-player.js','text/javascript'),
 '/headset.html':('headset.html','text/html'),
 '/headset.js':('headset.js','text/javascript'),
 '/lan-viewer.js':('lan-viewer.js','text/javascript'),
 '/lan-viewer.css':('lan-viewer.css','text/css'),
}
NAS=os.environ.get('VELVET_SERVER','0')=='1'
USER=os.environ.get('VELVET_USER','admin'); PASSWORD=os.environ.get('VELVET_PASSWORD','')
DATA=Path(os.environ.get('VELVET_DATA',str(ROOT/'data'))).resolve()
MEDIA_ROOT=Path(os.environ.get('VELVET_MEDIA_ROOT','/media'))
if NAS and __name__=='__main__':
 if not USER.strip() or ':' in USER or len(PASSWORD)<12:raise SystemExit('NAS 模式需要有效用户名和至少 12 位 VELVET_PASSWORD')
 if not MEDIA_ROOT.is_absolute() or MEDIA_ROOT==MEDIA_ROOT.parent:raise SystemExit('媒体挂载必须是独立的绝对目录')
 try:MEDIA_ROOT=server_media_location(MEDIA_ROOT,MEDIA_ROOT)
 except ValueError as error:raise SystemExit(str(error)) from None
 if MEDIA_ROOT.is_relative_to(DATA) or DATA.is_relative_to(MEDIA_ROOT):raise SystemExit('媒体挂载与运行数据必须使用独立目录')
DATA.mkdir(parents=True,exist_ok=True)
if __name__=='__main__':
 from velvet.data_guard import DataGuard
 import atexit
 try:DATA_GUARD=DataGuard(DATA)
 except ValueError as error:raise SystemExit(str(error)) from None
 atexit.register(DATA_GUARD.close)
DB_REVISION=0
DB_MUTEX=threading.RLock()
SHUTTING_DOWN=threading.Event()
LAN=LanRuntime(None if NAS else DATA)
POST_LEASE=threading.Lock();ACTIVE_POSTS=0
SCAN_CANCEL=threading.Event();SYNC_CANCEL=threading.Event();DUP_CANCEL=threading.Event();RESTORING=threading.Event()
DB=DATA/'library.db'; LOCK=threading.Lock(); TOKEN=secrets.token_urlsafe(32)
STATUS={'running':False,'message':'准备就绪','processed':0,'added':0,'errors':0,'finished':False}
BIND=RUNTIME.bind
from velvet.source_catalog import RECOMMENDED,transport_defaults
DEFAULT={'interval':300,'online':False,'provider':'','api_key':'','amane_url':'http://127.0.0.1:18000','amane_token':'','tag_aliases':{},'auto_scrape':True,'scrape_engine':'builtin','scrape_proxy':'','scrape_sources':list(RECOMMENDED),'scrape_strategy':'auto','scrape_field_priority':{}}
class Connection(sqlite3.Connection):
 def __enter__(self):
  DB_MUTEX.acquire()
  try:return super().__enter__()
  except BaseException:DB_MUTEX.release();raise
 def __exit__(self,*args):
  global DB_REVISION
  if not args[0] and self.total_changes:DB_REVISION+=1
  try:return super().__exit__(*args)
  finally:self.close();DB_MUTEX.release()
def db():
 c=sqlite3.connect(DB,timeout=30,factory=Connection);c.row_factory=sqlite3.Row;return c
def config():
 try:
  saved=json.loads((DATA/'settings.json').read_text('utf-8'))
  if 'scrape_sources' in saved and 'scrape_strategy' not in saved:
   old_defaults=['javbus','jav321','fc2','fc2club','fc2ppvdb','freejavbt','airav','xcity']
   if saved['scrape_sources']==old_defaults and not saved.get('scrape_field_priority'):
    saved.update(scrape_strategy='auto',scrape_sources=list(RECOMMENDED))
   else:saved['scrape_strategy']='custom'
  return DEFAULT|saved|{'scrape_engine':'builtin'}
 except (OSError,ValueError):return DEFAULT.copy()
def library_config():
 cfg=config()
 cfg['tag_aliases']=GOVERNANCE.tag_config()['aliases']
 return cfg
with db() as c:
 c.execute('PRAGMA journal_mode=WAL')
 c.execute('CREATE TABLE IF NOT EXISTS videos(id INTEGER PRIMARY KEY AUTOINCREMENT,path TEXT UNIQUE,title TEXT,size INTEGER,mtime REAL,duration REAL DEFAULT 0,favorite INTEGER DEFAULT 0,tags TEXT DEFAULT "",error TEXT DEFAULT "")')
 c.execute('CREATE TABLE IF NOT EXISTS folders(path TEXT PRIMARY KEY)')
 c.execute('CREATE TABLE IF NOT EXISTS actor_preferences(name TEXT PRIMARY KEY,rating INTEGER DEFAULT 0,favorite INTEGER DEFAULT 0)')
 c.execute('CREATE TABLE IF NOT EXISTS duplicate_choices(group_key TEXT PRIMARY KEY,preferred_id INTEGER)')
 c.execute('CREATE TABLE IF NOT EXISTS scrape_jobs(id INTEGER PRIMARY KEY,code TEXT,remote_id INTEGER,status TEXT,error TEXT DEFAULT "",details TEXT DEFAULT "",created REAL,updated REAL)')
 fields={r[1] for r in c.execute('PRAGMA table_info(videos)')}
 for name,definition in {'code':'TEXT DEFAULT ""','actors':'TEXT DEFAULT ""','studio':'TEXT DEFAULT ""','date':'TEXT DEFAULT ""','plot':'TEXT DEFAULT ""','width':'INTEGER DEFAULT 0','height':'INTEGER DEFAULT 0','codec':'TEXT DEFAULT ""','missing':'INTEGER DEFAULT 0','watched':'INTEGER DEFAULT 0','rating':'INTEGER DEFAULT 0','source':'TEXT DEFAULT "filename"','scraped':'REAL DEFAULT 0','manual':'INTEGER DEFAULT 0','censor_override':'TEXT DEFAULT "auto"','file_hash':'TEXT DEFAULT ""','hash_stamp':'TEXT DEFAULT ""','locked_fields':'TEXT DEFAULT "[]"','amane_snapshot':'TEXT DEFAULT "{}"','cover_origin':'TEXT DEFAULT ""','poster_origin':'TEXT DEFAULT ""','source_tags':'TEXT DEFAULT ""','amane_id':'INTEGER DEFAULT 0','auto_tags':'TEXT DEFAULT ""','tag_reasons':'TEXT DEFAULT "{}"','metadata_stamp':'TEXT DEFAULT ""','position':'REAL DEFAULT 0','last_played_at':'REAL NOT NULL DEFAULT 0','history_hidden':'INTEGER NOT NULL DEFAULT 0'}.items():
  if name not in fields:c.execute(f'ALTER TABLE videos ADD COLUMN {name} {definition}')
with db() as c:
 job_fields={r[1] for r in c.execute('PRAGMA table_info(scrape_jobs)')}
 if 'retry_kind' not in job_fields:c.execute("ALTER TABLE scrape_jobs ADD COLUMN retry_kind TEXT DEFAULT ''")
 if 'engine' not in job_fields:c.execute("ALTER TABLE scrape_jobs ADD COLUMN engine TEXT DEFAULT ''")
 if 'video_id' not in job_fields:c.execute('ALTER TABLE scrape_jobs ADD COLUMN video_id INTEGER')

def ensure_scrape_job_indexes():
 with db() as c:
  c.execute('CREATE INDEX IF NOT EXISTS scrape_jobs_code_id ON scrape_jobs(code,id DESC)')
  c.execute('CREATE INDEX IF NOT EXISTS scrape_jobs_status_id ON scrape_jobs(status,id DESC)')
  c.execute('CREATE INDEX IF NOT EXISTS videos_scrape_code ON videos(UPPER(TRIM(code)),id) WHERE missing=0')

ensure_scrape_job_indexes()

def ensure_manual_card_flags():
 with db() as c:
  columns={r[1] for r in c.execute('PRAGMA table_info(videos)')}
  for flag in ('domestic','amateur'):
   if flag not in columns:c.execute(f'ALTER TABLE videos ADD COLUMN {flag} INTEGER NOT NULL DEFAULT 0')

ensure_manual_card_flags()
from velvet.video_ids import ensure_video_ids
ensure_video_ids(db,DATA)

from velvet.media_libraries import MediaLibraries,canonical
from velvet.network_checks import NetworkChecks
from velvet.source_catalog import SourceCatalog,NATIVE_SOURCES
from velvet.people_catalog import PeopleCache,FacetCatalog,PortraitOverrides,actor_key
from velvet.library_governance import CatalogGovernance,actor_state,actor_names,display_tags,record as catalog_record,save_record
from velvet.artwork_store import ArtworkStore
LIBRARIES=MediaLibraries(db)
from velvet.directory_policy import DirectoryPolicy
DIRECTORY_POLICY=DirectoryPolicy(db,LIBRARIES)
SOURCES=SourceCatalog(config)
NETWORK=NetworkChecks(config)
PEOPLE=PeopleCache(db,DATA,config,None,None)

PORTRAITS=PortraitOverrides(db)
CATEGORIES=FacetCatalog(db,library_config)
CATEGORIES.filter_rows=LIBRARIES.filter_rows
ARTWORK=ArtworkStore(db,DATA,lambda url,target,engine,referer:download_still(url,target,engine,referer))
ARTWORK.allowed=lambda vid:video_included(vid)

def binary(name):
 found=shutil.which(name)
 if found:return found
 filename=name+('.exe' if os.name=='nt' else '')
 roots=[ROOT/'tools']
 if os.name=='nt':
  local=Path(os.environ.get('LOCALAPPDATA',''))
  alias=local/'Microsoft'/'WinGet'/'Links'/filename
  if alias.is_file():return str(alias)
  packages=local/'Microsoft'/'WinGet'/'Packages'
  if packages.exists():roots.extend(packages.glob('Gyan.FFmpeg*'))
 for root in roots:
  found=next((str(p) for p in root.glob('**/'+filename) if p.is_file()),None)
  if found:return found
 return None

def run(args,timeout=90):
 return subprocess.run(args,capture_output=True,timeout=timeout,creationflags=0x08000000 if os.name=='nt' else 0)
from velvet.catalog_number import candidates as number_candidates, identify, identify_path, inspect_path, work_directory
from velvet.media_presentation import censorship,presentation,identity_presentation,projection_presentation,category_tags,source_metadata

from velvet.resource_leases import ResourceLeases,ResourceBusy,path_resource,video_resources
LEASES=ResourceLeases(db)
ARTWORK.leases=LEASES
if __name__=='__main__':LEASES.recover()
from velvet.library_core import LibraryCore
CORE=LibraryCore(db,DATA,presentation,identity_traits=identity_presentation)
from velvet.backup_maintenance import BackupMaintenance
BACKUP_MAINTENANCE=BackupMaintenance(CORE)
CORE.excluded=LIBRARIES.exclusions
CORE.filter_rows=LIBRARIES.filter_rows
from velvet.file_review import FileReview
REVIEW=FileReview(db,binary,DATA)
REVIEW.leases=LEASES
REVIEW.excluded=LIBRARIES.exclusions
REVIEW.allowed=lambda row:bool(LIBRARIES.filter_rows([row]))
from velvet.task_journal import TaskJournal
JOURNAL=TaskJournal(db)
ARTWORK.observe=lambda vid,ordinal,state:JOURNAL.observe('images',str(vid)+':'+str(ordinal),state)
REVIEW.observe=lambda vid,state,result='':JOURNAL.observe('review',str(vid)+':',('failed' if state=='done' and result not in ('passed','') else state),{'reason':result or 'executor_state'})
from velvet.storage_inventory import StorageInventory, apple_double
from velvet.disk_relink import DiskRelink
INVENTORY=StorageInventory(db,lambda path:inventory_metadata(path),LIBRARIES.exclusions,DiskRelink.remember)
from velvet.organization_service import OrganizationService
ORGANIZATION=OrganizationService(db,INVENTORY)
from velvet.auto_archive import AutoArchive
AUTO_ARCHIVE=AutoArchive(db,INVENTORY,ORGANIZATION,LIBRARIES,DATA)
RELINK=DiskRelink(INVENTORY,ORGANIZATION.locations,LIBRARIES,LEASES)
from velvet.inventory_query import InventoryQuery,InventoryQueryChanged
INVENTORY_QUERY=InventoryQuery(INVENTORY)
from velvet.storage_file_details import StorageFileDetails
STORAGE_FILES=StorageFileDetails(INVENTORY,INVENTORY_QUERY,LEASES)
from velvet.library_query import LibraryQuery,LibraryQueryChanged
with db() as c:c.execute("UPDATE videos SET locked_fields=?,manual=0 WHERE manual=1 AND locked_fields='[]'",(json.dumps(['title','code','actors','studio','date','plot']),))
WORK_STATUS={'sync':{'running':False,'phase':'idle'},'images':{'running':False,'failed':0},'scan':STATUS}

def read_nfo(nfo):
 if NAS:nfo=server_media_location(nfo,MEDIA_ROOT)
 if not nfo.is_file():return None
 if nfo.is_symlink() or getattr(nfo.lstat(),'st_file_attributes',0)&1024:raise ValueError('NFO链接需要人工核对')
 if nfo.stat().st_size>2_000_000:raise ValueError('NFO 过大')
 return ET.fromstring(nfo.read_bytes())

def identification_evidence(row):
 path=Path(row['path'])
 directory=work_directory(path)
 candidates={'filename':identify(path.stem),'directory':identify(directory.name),'nfo':None}
 warning=''
 try:
  tree=read_nfo(path.with_suffix('.nfo'))
  if tree is not None:candidates['nfo']=tree.findtext('num') or tree.findtext('id')
 except (OSError,ValueError,ET.ParseError):
  warning='NFO 无法读取，请检查文件格式或权限'
 return {'code':row['code'],'locked':'code' in json.loads(row['locked_fields'] or '[]'),
         'source':row['source'],'candidates':candidates,'warning':warning,
         'conflict':inspect_path(path).conflict,'alternatives':list(dict.fromkeys(number_candidates(path.stem)+number_candidates(directory.name)))}

def read_metadata(p,nfo_path=None,*,archive=False):
 result={'code':identify_path(p),'title':fallback_title(p),'source':'filename'}
 tree=read_nfo(nfo_path or p.with_suffix('.nfo'))
 if tree is not None:
  for target,tag in [('title','title'),('studio','studio'),('date','premiered'),('plot','plot'),('code','id')]:
   value=tree.findtext(tag)
   if value:result[target]=value
  result['code']=tree.findtext('num') or tree.findtext('id') or result['code']
  result['actors']=', '.join(x.text for x in tree.findall('actor/name') if x.text)
  result['tags']=', '.join(dict.fromkeys(x.text for x in tree.findall('tag')+tree.findall('genre') if x.text))
  if archive:
   result['original_title']=tree.findtext('originaltitle') or ''
   result['date']=result.get('date') or tree.findtext('year') or ''
  result['source']='nfo'
 return result
def remote_metadata(code):
 cfg=config()
 if not cfg['online'] or not cfg['provider'] or not code:return {}
 url=cfg['provider'].replace('{code}',quote(code,safe=''))
 if urlparse(url).scheme!='https':raise ValueError('资料接口必须使用 HTTPS')
 headers={'Accept':'application/json','User-Agent':'Velvet/2'}
 if cfg['api_key']:headers['Authorization']='Bearer '+cfg['api_key']
 with urlopen(Request(url,headers=headers),timeout=15) as response:
  payload=response.read(2_000_001)
 if len(payload)>2_000_000:raise ValueError('接口响应过大')
 result=json.loads(payload)
 if not isinstance(result,dict) or str(result.get('code','')).upper()!=code.upper():raise ValueError('接口编号不一致，未自动采用')
 clean={k:str(result[k])[:10000] for k in ['code','title','studio','date','plot'] if result.get(k)}
 for k in ['actors','tags']:
  if k in result:clean[k]=', '.join(map(str,result[k])) if isinstance(result[k],list) else str(result[k])
 clean['source']='online';return clean

def legacy_tag_configuration():
 try:rules=json.loads((DATA/'tag_rules.json').read_text('utf-8'))
 except (OSError,ValueError):rules=[]
 return {'aliases':config().get('tag_aliases',{}),'rules':rules}

def classify(row,configuration=None):
 configuration=GOVERNANCE.tag_config() if configuration is None else configuration
 reasons={};aliases=configuration['aliases']
 def add(tag,why):
  tag=str(tag).strip()[:80]
  if tag:reasons.setdefault(tag,why)
 for tag in display_tags(row,aliases):
  add('题材/'+tag,'影片类别标签')
 status,why=censorship(row)
 add('制式/'+{'censored':'有码','uncensored':'无码','unknown':'未知'}[status],why)
 p=Path(row['path']);height=int(row.get('height') or 0);duration=float(row.get('duration') or 0)
 if height:add('画质/'+('4K' if height>=2160 else '1080p' if height>=1080 else '720p' if height>=720 else '标清'),'媒体分辨率')
 if duration:add('时长/'+('短片' if duration<1200 else '中片' if duration<3600 else '长片'),'媒体时长')
 if row.get('codec'):add('编码/'+row['codec'].upper(),'视频编码')
 if row.get('code'):add('资料/有编号','文件编号')
 if row.get('source') in ('nfo','online','amane'):add('资料/已匹配','NFO 或联网匹配')
 else:add('资料/待刮削','尚无 NFO 或联网匹配')
 # Only explicit folder names and bracketed labels, never infer intimate traits from images.
 if p.parent.name and p.parent.name.lower() not in {'videos','video','movies','media','downloads'}:add('目录/'+p.parent.name,'直接父目录')
 for label in re.findall(r'\[([^\[\]]{1,40})\]|【([^【】]{1,40})】',p.stem):
  value=label[0] or label[1]
  if not re.search(r'(?i)\d{3,4}[xp]|fps|\d{3,4}p',value):add('文件标签/'+value,'文件名括号标签')
 text=' '.join(str(row.get(k,'') or '') for k in ['title','path','tags','actors','studio']).casefold()
 for rule in configuration['rules']:
  if isinstance(rule,dict) and rule.get('tag') and any(str(word).casefold() in text for word in rule.get('keywords',[]) if str(word).strip()):add(rule['tag'],'自定义关键词规则')
 return ', '.join(reasons),json.dumps(reasons,ensure_ascii=False)

def cached_portrait(name, overrides=None):
 key=actor_key(name)
 overrides=PORTRAITS.revisions() if overrides is None else overrides
 if key in overrides:return '/actor-image/'+key+'?local='+overrides[key]
 return '/actor-image/'+key if (DATA/'actors'/(key+'.jpg')).is_file() else ''

GOVERNANCE=CatalogGovernance(db,legacy_tag_configuration,LIBRARIES.filter_rows,classify,cached_portrait)
BROWSE=LibraryQuery(db,CORE,LIBRARIES,DIRECTORY_POLICY,library_config,project=projection_presentation,write_guard=DB_MUTEX)
VIEWER=ViewerCatalog(db,LIBRARIES,BROWSE)
from velvet.movie_details import MovieDetails
from velvet.discovery import Discovery
MOVIE_DETAILS=MovieDetails(BROWSE,REVIEW)
from velvet.site_session import SiteSession,edge_executable
from velvet.discovery_sources import SourceReader
SITE_SESSION=SiteSession(DATA)
DISCOVERY=Discovery(db,BROWSE,config,lookup=SourceReader(config,SITE_SESSION),halted=lambda:RESTORING.is_set() or SHUTTING_DOWN.is_set())

def retag_all():
 with db() as c:
  configuration=GOVERNANCE.tag_config(c)
  rows=LIBRARIES.filter_rows([dict(r) for r in c.execute('SELECT * FROM videos').fetchall()])
  for row in rows:
   tags,reasons=classify(dict(row),configuration);c.execute('UPDATE videos SET auto_tags=?,tag_reasons=? WHERE id=?',(tags,reasons,row['id']))
 return len(rows)

def check_scan_relink():
 if SCAN_CANCEL.is_set() or SHUTTING_DOWN.is_set():raise InterruptedError('扫描已取消')

def scan(force=False,folder_path=None,automatic=False):
 if RESTORING.is_set() or SHUTTING_DOWN.is_set():return
 policies=[policy for policy in LIBRARIES.policies() if (not folder_path or policy['path']==folder_path) and (not automatic or policy['automation']!='off')]
 lease=LEASES.try_acquire('scan',resources=[path_resource(policy['path'],tree=True) for policy in policies] or ['metadata'])
 if lease is None:
  if not STATUS['running']:STATUS['message']='等待相关媒体任务释放扫描目录'
  return
 try:
  if RESTORING.is_set() or SHUTTING_DOWN.is_set() or not LOCK.acquire(False):return
  try:task_key=JOURNAL.start('scan')
  except BaseException:LOCK.release();raise
  SCAN_CANCEL.clear()
  STATUS.update(running=True,message='扫描目录…',relink_pending=0,processed=0,added=0,errors=0,finished=False)
  try:
   probe=binary('ffprobe');ff=binary('ffmpeg')
   short_prefixes={}
   with db() as c:
    legacy_paths={str(canonical(row[0],short_prefixes)):row[0] for row in c.execute("SELECT path FROM videos WHERE instr(path,'~')>0")}
   for policy in policies:
    folder=policy['path']
    if folder_path and folder!=folder_path:continue
    if automatic and policy['automation']=='off':continue
    try:
     if NAS:server_media_location(folder,MEDIA_ROOT)
    except ValueError:
     STATUS['errors']+=1;LIBRARIES.finish(folder,'需恢复原媒体挂载，保留现有记录');continue
    if not Path(folder).is_dir():STATUS['errors']+=1;LIBRARIES.finish(folder,'目录离线或不可访问，保留现有记录');continue
    seen=set()
    walk_errors=[]
    for base,dirs,files in os.walk(folder,onerror=lambda error:walk_errors.append('目录读取失败')):
     dirs[:]=[d for d in dirs if not any((Path(base)/d).is_relative_to(Path(root)) for root in policy.get('excluded_directories',[]))]
     for name in files:
      if SCAN_CANCEL.is_set():STATUS['message']='扫描已取消（已完成项目保留）';return
      p=Path(base)/name
      if p.suffix.lower() not in {'.mp4','.mkv','.avi','.mov','.webm','.wmv','.m4v','.ts','.flv','.mpeg','.mpg'}:continue
      seen.add(str(canonical(p,short_prefixes)))
      try:
       if NAS:server_media_location(p,MEDIA_ROOT)
       stat=p.stat()
       if (stat.st_size<=1024**2 or name.startswith('._')) and apple_double(p):continue
       if LIBRARIES.owner(p,policies)!=folder:continue
       if not LIBRARIES.included(p,policy,stat.st_size) or (policy['settle_seconds'] and time.time()-stat.st_mtime<policy['settle_seconds']):continue
       if not LIBRARIES.filter_rows([{'path':str(p),'size':stat.st_size}]):continue
       alias=ORGANIZATION.locations.scan_alias(p,stat)
       if alias and alias['status']!='materialized':
        if alias['status']=='changed':STATUS['errors']+=1
        elif alias['status']=='alias' and not Path(alias['preferred_path']).is_file():
         RELINK.on_scan(p,stat,cancel=check_scan_relink)
        continue
       indexed_path=legacy_paths.get(str(canonical(p,short_prefixes)),str(p))
       with db() as c:
        old=c.execute('SELECT * FROM videos WHERE path=?',(indexed_path,)).fetchone()
        if old:
         vid=old['id']
         c.execute('UPDATE videos SET size=?,mtime=?,missing=0 WHERE id=? AND (size IS NOT ? OR mtime IS NOT ? OR missing IS NOT 0)',(stat.st_size,stat.st_mtime,vid,stat.st_size,stat.st_mtime))
       if not old:
        linked=RELINK.on_scan(p,stat,cancel=check_scan_relink)
        if linked:
         STATUS['processed']+=1
         if linked=='ambiguous':
          STATUS['relink_pending']+=1
         continue
        with db() as c:
         inserted=c.execute('INSERT INTO videos(path,title,size,mtime) VALUES(?,?,?,?) ON CONFLICT(path) DO NOTHING',(str(p),p.stem,stat.st_size,stat.st_mtime))
         if not inserted.rowcount:continue
         vid=inserted.lastrowid
       if not old:STATUS['added']+=1
       unchanged=old and old['mtime']==stat.st_mtime and old['size']==stat.st_size
       sidecar=p.with_suffix('.nfo');stamp=str(sidecar.stat().st_mtime_ns) if sidecar.exists() else ''
       if unchanged and old['metadata_stamp']==stamp and not force and old['scraped'] and time.time()-old['scraped']<86400 and (not ff or (DATA/f'{vid}-5.jpg').exists()):continue
       STATUS['message']='正在整理：'+p.name
       err=[]
       try:meta=read_metadata(p)
       except Exception as e:
        meta={'code':identify_path(p),'title':fallback_title(p),'source':'filename'};err.append('NFO 读取失败：'+str(e))
       if meta['source']!='nfo':
        try:meta.update(remote_metadata(meta['code']))
        except Exception as e:err.append('联网匹配失败：'+str(e))
       duration=old['duration'] if old else 0
       technical={}
       if probe and (force or not unchanged or not duration):
        r=run([probe,'-v','error','-show_format','-show_streams','-of','json',str(p)],45)
        if r.returncode:raise ValueError('无法解析视频')
        info=json.loads(r.stdout);duration=float(info.get('format',{}).get('duration',0));technical['duration']=duration
        stream=next((s for s in info.get('streams',[]) if s.get('codec_type')=='video'),{})
        technical.update(width=stream.get('width',0),height=stream.get('height',0),codec=stream.get('codec_name',''))
       if ff:
        for i in range(6):
         target=DATA/(f'{vid}.jpg' if i==0 else f'{vid}-{i}.jpg')
         if unchanged and not force and target.exists():continue
         r=run([ff,'-y','-loglevel','error','-filter_threads','1','-threads','2','-ss',str(duration*(i+1)/8),'-i',str(p),'-frames:v','1','-vf','scale=640:-2',str(target)])
         if r.returncode:err.append('截图失败');break
       else:err.append('缺少 FFmpeg：截图与媒体信息不可用')
       # 本地同名海报和 Kodi 风格海报优先。
       cover=next((x for x in [p.with_suffix('.jpg'),p.with_name(p.stem+'-poster.jpg'),p.parent/'poster.jpg'] if x.is_file()),None)
       if cover and not (old and old['poster_origin']):shutil.copyfile(cover,DATA/f'{vid}-poster.jpg')
       if old and (old['manual'] or old['source']=='amane'):meta={}
       elif old:
        protected=set(json.loads(old['locked_fields'] or '[]'));meta={k:v for k,v in meta.items() if k not in protected}
       updates=meta|technical|{'scraped':time.time(),'metadata_stamp':stamp,'error':'; '.join(err)}
       if not LIBRARIES.filter_rows([{'path':str(p),'size':stat.st_size}]):continue
       merged=(dict(old) if old else {'path':str(p)})|updates
       tags,reasons=classify(merged);updates.update(auto_tags=tags,tag_reasons=reasons)
       with db() as c:c.execute('UPDATE videos SET '+','.join(k+'=?' for k in updates)+' WHERE id=?',[*updates.values(),vid])
       STATUS['processed']+=1
       if err:STATUS['errors']+=1
      except Exception as e:
       STATUS['errors']+=1
       with db() as c:c.execute('UPDATE videos SET error=? WHERE path=?',(str(e)[:500],str(p)))
    if not walk_errors and Path(folder).is_dir():
     with db() as c:
      candidates=[dict(r) for r in c.execute('SELECT id,path,size,mtime FROM videos WHERE COALESCE(missing,0)=0')]
     missing=[]
     for row in LIBRARIES.filter_rows(candidates):
      if SCAN_CANCEL.is_set():STATUS['message']='扫描已取消（已完成项目保留）';return
      path=row['path']
      normalized=canonical(path,short_prefixes)
      if str(normalized) not in seen and normalized.is_relative_to(canonical(folder,short_prefixes)) and LIBRARIES.owner(path,policies)==folder:
       missing.append((row['id'],path,row['size'],row['mtime']))
     if missing and Path(folder).is_dir():
      with db() as c:
       c.executemany('UPDATE videos SET missing=1 WHERE id=? AND path=? AND size IS ? AND mtime IS ? AND COALESCE(missing,0)=0',missing)
    if walk_errors:STATUS['errors']+=len(walk_errors)
    LIBRARIES.finish(folder,'部分目录读取失败，未更新缺失标记' if walk_errors else '')
   summary='扫描完成（部分项目有问题）' if STATUS['errors'] else '扫描完成'
   if STATUS['relink_pending']:summary+=f" · {STATUS['relink_pending']} 个文件待在原影片的物理位置页选择"
   STATUS.update(message=summary,finished=True)
  finally:
   try:JOURNAL.observe('scan',task_key,'cancelled' if SCAN_CANCEL.is_set() else 'failed' if sys.exc_info()[0] else 'partial' if STATUS['errors'] else 'done',{'processed':STATUS['processed'],'failed':STATUS['errors']})
   finally:STATUS['running']=False;LOCK.release()
 finally:LEASES.release(lease)

AMANE_STATUS={'connected':False,'synced':0,'message':'等待连接','last_sync':0}
AMANE_LOCK=threading.Lock()
SUBMIT_LOCK=threading.Lock()
POLL_LOCK=threading.Lock()
POLL_OWNER=secrets.token_hex(16)
BUILTIN_LOCK=threading.Lock()
BUILTIN_ENGINES={}
SCRAPE_FINISHED=threading.Event()

def builtin_engine():
 from velvet.builtin_scraper import Engine
 with BUILTIN_LOCK:
  key=str(DATA)
  if key not in BUILTIN_ENGINES:
   BUILTIN_ENGINES[key]=Engine(DATA,config);BUILTIN_ENGINES[key].leases=LEASES;BUILTIN_ENGINES[key].sessions=SITE_SESSION;BUILTIN_ENGINES[key].finished=SCRAPE_FINISHED
  return BUILTIN_ENGINES[key]
def amane_request(path,data=None):
 return builtin_engine().request(path,data)

def cache_artwork(url,vid,art='poster',*,engine=None):
 if art not in ('poster','cover'):raise ValueError('图片类型无效')
 if not video_included(vid):return False
 if not url:return False
 target=DATA/f'{vid}-{art}.jpg'
 with db() as c:old=c.execute('SELECT '+art+'_origin FROM videos WHERE id=?',(vid,)).fetchone()
 if old and old[0]==url and target.exists():return True
 with db() as c:snapshot=c.execute('SELECT amane_snapshot FROM videos WHERE id=?',(vid,)).fetchone()
 referer=json.loads(snapshot[0] or '{}').get('source_url','') if snapshot else ''
 ok=builtin_engine().cache_artwork(url,target,referer)
 if ok:
  with db() as c:c.execute('UPDATE videos SET '+art+'_origin=? WHERE id=?',(url,vid))
 return ok

def cache_poster(url,vid):return cache_artwork(url,vid,'poster')

def replenish_cover(row):
 snapshot=source_metadata(row)
 origin=snapshot.get('_velvet_engine')
 engine=origin if origin in ('builtin','external') else config().get('scrape_engine')
 poster=snapshot.get('poster_url') or row.get('poster_origin')
 candidates={'poster':poster,'cover':snapshot.get('thumb_url') or row.get('cover_origin') or poster}
 if not AMANE_LOCK.acquire(False):raise ResourceBusy('正在同步资料或图片，稍后可再次补图')
 try:
  missing=[art for art in candidates if not (DATA/f"{row['id']}-{art}.jpg").is_file()]
  urls={art:candidates[art] for art in missing if isinstance(candidates[art],str) and candidates[art]}
  if len(missing)==len(candidates) and not urls:raise ValueError('现有资料无图片地址，可先核对编号，再补充来源资料')
  fetched=[]
  for art,url in urls.items():
   try:
    if cache_artwork(url,row['id'],art,engine=engine):fetched.append(art)
   except (OSError,ValueError):pass
  return {'fetched':fetched,'failed':[art for art in urls if art not in fetched]}
 finally:AMANE_LOCK.release()

def repair_source_metadata(code):
 import asyncio
 data,outcomes=asyncio.run(builtin_engine().fetch_async(code,independent=True))
 if not data.get('field_sources') and outcomes:
  raise ValueError('来源未能补全资料：'+', '.join(str(item.get('reason') or item['outcome']) for item in outcomes))
 return data

from velvet.metadata_repair import MetadataRepair
REPAIR=MetadataRepair(db,BROWSE,LIBRARIES,read_metadata,identify,repair_source_metadata,replenish_cover)

def download_still(url,target,engine,referer):
 return builtin_engine().cache_artwork(url,target,referer)

def sync_amane():
 lease=LEASES.try_acquire('sync')
 if lease is None:return AMANE_STATUS['synced']
 try:
  if RESTORING.is_set() or SHUTTING_DOWN.is_set() or not AMANE_LOCK.acquire(False):return AMANE_STATUS['synced']
  try:task_key=JOURNAL.start('sync')
  except BaseException:AMANE_LOCK.release();raise
  SYNC_CANCEL.clear();WORK_STATUS['sync'].update(running=True,phase='metadata');WORK_STATUS['images'].update(running=False,failed=0)
  synced=0;offset=0;posters=[];covers=[];stills=[]
  try:
   while True:
    if SYNC_CANCEL.is_set():AMANE_STATUS['message']='同步已取消';return synced
    page=amane_request('metadata?limit=200&offset='+str(offset));items=page.get('items',[])
    with db() as c:
     for item in items:
      if not item.get('title') or not item.get('field_sources'):continue
      rows=c.execute('SELECT * FROM videos WHERE UPPER(code)=?',(str(item['number']).upper(),)).fetchall()
      for old in LIBRARIES.filter_rows([dict(r) for r in rows]):
       updates={'source_tags':', '.join(dict.fromkeys(item.get('tags') or [])),'amane_id':item['id'],'amane_snapshot':json.dumps(dict(item,_velvet_engine=config().get('scrape_engine','external')),ensure_ascii=False),'source':'amane'}
       locked=set(json.loads(old['locked_fields'] or '[]'))
       if old['manual'] and not locked:locked.update(['title','code','actors','studio','date','plot'])
       values={'code':item['number'],'title':item['title'],'actors':', '.join(item.get('actors') or []),'studio':item.get('studio') or '', 'date':item.get('release') or '', 'plot':item.get('plot') or ''}
       updates.update({k:v for k,v in values.items() if k not in locked and v})
       tags,reasons=classify(dict(old)|updates);updates.update(auto_tags=tags,tag_reasons=reasons)
       c.execute('UPDATE videos SET '+','.join(k+'=?' for k in updates)+' WHERE id=?',[*updates.values(),old['id']]);synced+=1
       if item.get('poster_url'):posters.append((item['poster_url'],old['id']))
       if item.get('thumb_url') or item.get('poster_url'):covers.append((item.get('thumb_url') or item['poster_url'],old['id']))
       stills.append((old['id'],item))
    offset+=len(items)
    if not items or offset>=page.get('total',0):break
   WORK_STATUS['sync']['phase']='images';WORK_STATUS['images']['running']=True
   for vid,item in stills:ARTWORK.queue(vid,item,config().get('scrape_engine','external'))
   cached=covered=0
   for art,images in [('poster',posters),('cover',covers)]:
    for url,vid in images:
     if SYNC_CANCEL.is_set():AMANE_STATUS['message']='图片同步已取消';return synced
     ok=cache_artwork(url,vid,art)
     if art=='poster':cached+=bool(ok)
     else:covered+=bool(ok)
     if not ok:WORK_STATUS['images']['failed']+=1
   ARTWORK.process(SYNC_CANCEL)
   AMANE_STATUS.update(connected=True,synced=synced,message=f'封面 {covered}/{len(covers)} · 海报 {cached}/{len(posters)} · 本批剧照 {ARTWORK.status["processed"]-ARTWORK.status["failed"]}/{ARTWORK.status["processed"]}',last_sync=time.time())
   return synced
  finally:
   try:JOURNAL.observe('sync',task_key,'cancelled' if SYNC_CANCEL.is_set() else 'failed' if sys.exc_info()[0] else 'partial' if WORK_STATUS['images']['failed'] else 'done',{'failed':WORK_STATUS['images']['failed']})
   finally:WORK_STATUS['sync'].update(running=False,phase='idle');WORK_STATUS['images']['running']=False;AMANE_LOCK.release()
 finally:LEASES.release(lease)

def submit_scrapes(ids,use_cache=False):
 if not SUBMIT_LOCK.acquire(False):raise ValueError('另一批提交进行中，请稍后重试')
 try:return _submit_scrapes(ids,use_cache)
 finally:SUBMIT_LOCK.release()

def _submit_scrapes(ids,use_cache=False):
 if not isinstance(ids,list) or not 1<=len(ids)<=50:raise ValueError('每次请选择 1–50 部视频')
 with db() as c:
  rows=[c.execute('SELECT * FROM videos WHERE id=?',(int(vid),)).fetchone() for vid in dict.fromkeys(ids)]
 if any(not r or not r['code'].strip() for r in rows):raise ValueError('有视频缺少编号，请先在详情中填写并保存编号')
 rows=LIBRARIES.filter_rows([dict(r) for r in rows])
 codes=list(dict.fromkeys(r['code'].strip().upper() for r in rows))
 return submit_scrape_codes(codes,use_cache)

def validated_retry_ids(job_ids):
 if not isinstance(job_ids,list) or not 1<=len(job_ids)<=50 or any(type(ident) is not int or ident<1 for ident in job_ids):
  raise ValueError('请选择 1–50 条失败任务')
 return list(dict.fromkeys(job_ids))

def available_scrape_codes(c,codes):
 if not codes:return set()
 candidates=[dict(row) for row in c.execute(
  "SELECT id,path,size,UPPER(TRIM(code)) AS code FROM videos WHERE missing=0 AND UPPER(TRIM(code)) IN ("+
  ','.join('?' for _ in codes)+')',tuple(codes))]
 return {row['code'] for row in LIBRARIES.filter_rows(candidates)}

def review_scrape_retry(job_ids,explain=False):
 requested=validated_retry_ids(job_ids)
 engine=config().get('scrape_engine','external')
 with db() as c:
  jobs={j['id']:dict(j) for j in c.execute("""SELECT job.*, (
   SELECT later.status FROM scrape_jobs later WHERE later.code=job.code ORDER BY later.id DESC LIMIT 1) AS latest_status, (
   SELECT MAX(later.id) FROM scrape_jobs later WHERE later.code=job.code) AS latest_id
   FROM scrape_jobs job WHERE job.id IN ("""+','.join('?' for _ in requested)+')',requested)}
  codes=list({job['code'] for job in jobs.values() if job.get('code')})
  available=available_scrape_codes(c,codes)
 ready=[];active=manual=0;details={}
 for ident in requested:
  job=jobs.get(ident)
  if job and job['code'] in available and job['latest_status'] in ('queued','running','submitting','cancelling'):active+=1
  elif job and job['code'] in available and job['status']=='failed' and job['latest_id']==ident and job['engine'] in ('builtin','external') and ((job['remote_id'] and job['remote_id']>0 and scrape_failure(job)['kind']=='retryable') or job['retry_kind']=='not_submitted'):ready.append(ident)
  else:
   manual+=1
   reason=('记录已移除' if not job else '文件已离库' if job['code'] not in available else '已有更新任务' if job['latest_id']!=ident
           else '无引擎回执，须对账' if not job['remote_id'] else scrape_failure(job)['action'])
   if explain:details.setdefault(reason,[]).append(ident)
 return dict(ready=ready,active=active,manual=manual,**({'reasons':details} if explain else {}))

def retry_scrape_jobs(job_ids,reviewed=False):
 requested=validated_retry_ids(job_ids)
 if not SUBMIT_LOCK.acquire(False):raise ValueError('另一批提交进行中，请稍后重试')
 try:
  engine=config().get('scrape_engine','external')
  if reviewed and review_scrape_retry(requested)['ready']!=requested:
   raise ValueError('任务状态或可重试范围已变化，请重新预览')
  with db() as c:
   jobs=c.execute("SELECT j.code FROM scrape_jobs j WHERE j.id IN ("+','.join('?' for _ in requested)+") AND j.status='failed' AND (j.remote_id>0 OR j.retry_kind='not_submitted') AND j.engine IN ('builtin','external') AND j.id=(SELECT MAX(later.id) FROM scrape_jobs later WHERE later.code=j.code)",tuple(requested)).fetchall()
   codes=[job['code'] for job in jobs]
   candidates=[dict(row) for row in c.execute("SELECT id,path,size,UPPER(TRIM(code)) AS code FROM videos WHERE missing=0 AND UPPER(TRIM(code)) IN ("+','.join('?' for _ in codes)+")",codes)] if codes else []
  available={row['code'] for row in LIBRARIES.filter_rows(candidates)}
  result=submit_scrape_codes([code for code in codes if code in available])
  result['skipped']+=len(requested)-sum(code in available for code in codes)
  return result
 finally:SUBMIT_LOCK.release()

def submit_scrape_codes(codes,use_cache=False):
 submitted=[];skipped=0;failures=[]
 for code in codes:
  with db() as c:
   active=c.execute("""SELECT id FROM scrape_jobs WHERE code=? AND (status IN ('queued','running','submitting','cancelling') OR
          (status='failed' AND remote_id IS NULL AND retry_kind='needs_review' AND id=(SELECT MAX(id) FROM scrape_jobs WHERE code=?)))""",(code,code)).fetchone()
  if active:skipped+=1;continue
  with db() as c:job_id=c.execute('INSERT INTO scrape_jobs(code,status,created,updated,engine) VALUES(?,?,?,?,?)',(code,'submitting',time.time(),time.time(),config().get('scrape_engine','external'))).lastrowid
  try:
   JOURNAL.observe('scrape',job_id,'waiting',{'reason':'submitting'})
   remote=amane_request('tasks',{'type':'scrape','number':code,'use_cache':['metadata','trans'] if use_cache else []})
   with db() as c:c.execute('UPDATE scrape_jobs SET remote_id=?,status=?,updated=? WHERE id=?',(remote['id'],remote['status'],time.time(),job_id))
   submitted.append(remote['id'])
  except Exception as e:
   refused=isinstance(getattr(e,'reason',e),ConnectionRefusedError)
   with db() as c:
    if refused:c.execute("UPDATE scrape_jobs SET status='failed',retry_kind='not_submitted',error='执行引擎拒绝连接，未提交' WHERE id=?",(job_id,))
    else:c.execute('UPDATE scrape_jobs SET error=? WHERE id=?',('提交结果待核对：'+str(e)[:150],job_id))
   failures.append({'code':code,'error':str(e)[:200],'delivery':'not_submitted' if refused else 'uncertain'})
 return {'submitted':len(submitted),'skipped':skipped,'failures':failures}

from velvet.scrape_retry_batches import RetryBatches
RETRY_BATCHES=RetryBatches(db,review_scrape_retry,lambda *a,**k:retry_scrape_jobs(*a,**k),lambda:RESTORING.is_set() or SHUTTING_DOWN.is_set())

def poll_scrapes(reconcile=False):
 if RESTORING.is_set() or SHUTTING_DOWN.is_set() or not POLL_LOCK.acquire(False):return
 try:
  if RESTORING.is_set() or SHUTTING_DOWN.is_set():return
  if not reconcile:return _poll_scrapes()
  # This lock covers acquisition, polling, journal reconciliation and release.
  # Retry any interrupted release before entering the normal admission queue.
  LEASES.release(POLL_OWNER)
  try:
   if LEASES.try_acquire('scrape-poll',owner=POLL_OWNER) is None:raise ResourceBusy()
   _poll_scrapes()
   JOURNAL.reconcile_sources()
  finally:LEASES.release(POLL_OWNER)
 finally:POLL_LOCK.release()

def _poll_scrapes():
 with db() as c:jobs=c.execute("SELECT * FROM scrape_jobs WHERE status IN ('queued','running','submitting','cancelling')").fetchall()
 for job in jobs:
  if job['engine']!=config().get('scrape_engine','external'):
   with db() as c:c.execute("UPDATE scrape_jobs SET status='failed',retry_kind='needs_review',error='任务来源未确认或已切换，请核对原引擎后重试' WHERE id=?",(job['id'],))
   continue
  remote_id=job['remote_id']
  if remote_id is None:
   entries=amane_request('tasks?limit=200').get('items',[])
   def recent(task):
    try:return -5<=datetime.datetime.fromisoformat(task.get('created_at','').replace('Z','+00:00')).timestamp()-job['created']<=120
    except ValueError:return False
   matches=[t for t in entries if str(t.get('title','')).upper()==job['code'].upper() and recent(t)]
   found=matches[0] if len(matches)==1 else None
   if found:
    with db() as c:
     if c.execute("SELECT 1 FROM scrape_jobs WHERE engine=? AND remote_id=? AND id!=?",(job['engine'],found['id'],job['id'])).fetchone():found=None
   if not found:
    with db() as c:c.execute("UPDATE scrape_jobs SET status='failed',retry_kind='needs_review',error=? WHERE id=?",('提交结果未确认，请核对任务记录后重试',job['id']))
    continue
   remote_id=found['id']
   with db() as c:c.execute('UPDATE scrape_jobs SET remote_id=? WHERE id=?',(remote_id,job['id']))
  try:remote=amane_request('tasks/'+str(remote_id))
  except ValueError as e:
   if '404' not in str(e):raise
   with db() as c:c.execute("UPDATE scrape_jobs SET status='failed',retry_kind='needs_review',error=? WHERE id=?",('远程任务不存在，请核对后重试',job['id']))
   continue
  result=remote.get('result') or {};details=[]
  for out in result.get('outcomes',[]):
   if out.get('outcome') in ('failed','waiting'):
    reason=str(out.get('reason','unknown'))
    hint={'login_required':'请在站点凭据中登录或配置凭据','site_cooldown':'来源暂时退避，请稍后重试','session_busy':'站点登录窗口正在启动，请稍后重试','mirror_required':'需要配置本地 R18 镜像','mirror_unavailable':'请核对镜像连接与表结构'}.get(reason)
    if reason in ('site_cooldown','rate_limited') and type(out.get('retry_after')) in (float,int):reason+=' wait_until='+str(int(time.time()+max(0,out['retry_after'])))
    if hint:reason+='（'+hint+'）'
    details.append(str(out.get('site',''))+': '+reason)
   elif out.get('outcome')=='success':details.append(str(out.get('site',''))+': '+('缓存命中' if out.get('cached') else '获取成功'))
   elif out.get('outcome')=='not_found':details.append(str(out.get('site',''))+': '+('identity_mismatch' if out.get('reason')=='identity_mismatch' else '未匹配'))
  reasons=[x.get('reason') for x in result.get('outcomes',[]) if x.get('outcome') in ('failed','waiting')]
  outcomes=result.get('outcomes',[])
  retry=''
  if remote['status']=='failed':
   if any(x in ('network','timeout','dns','rate_limited','server_error','proxy_unreachable','session_busy','site_cooldown') for x in reasons):retry='retryable'
   elif outcomes and all(x.get('outcome')=='not_found' for x in outcomes):retry='not_found'
   else:retry='needs_review'
  with db() as c:c.execute('UPDATE scrape_jobs SET status=?,error=?,details=?,updated=?,retry_kind=? WHERE id=?',(remote['status'],remote.get('error') or '', '; '.join(details),time.time(),retry,job['id']))

AUTO_STATUS={'enabled':True,'message':'等待自动刮削','submitted':0}
def start_metadata_refill():
 # Refresh identification only for visible filename records. Snapshot/NFO and manual edits own their fields.
 BROWSE.refresh()
 updated=ambiguous=0
 from velvet.catalog_number import NOISE
 with db() as c:
  c.execute('BEGIN IMMEDIATE')
  existing=catalog_record(c,'metadata_refill',0)
  if existing:return {'started':False,'updated':0,'ambiguous':0}
  rows=c.execute("""SELECT v.id,v.path,v.code,v.locked_fields FROM videos v
   JOIN browse_projection p ON p.video_id=v.id AND p.visible=1
   WHERE v.source='filename' AND v.missing=0 AND v.amane_id=0 AND v.manual=0""").fetchall()
  for row in rows:
   if 'code' in json.loads(row['locked_fields'] or '[]'):continue
   decision=inspect_path(Path(row['path']))
   code=decision.code;conflict=decision.conflict
   if conflict:ambiguous+=1
   stale_noise=not code and (row['code'] or '').partition('-')[0].casefold() in NOISE
   if (code or conflict or stale_noise) and (row['code'] or '').upper()!=code.upper():
    c.execute('UPDATE videos SET code=? WHERE id=?',(code,row['id']));updated+=1
  save_record(c,'metadata_refill',time.time())
 auto_scrape_tick()
 return {'started':True,'updated':updated,'ambiguous':ambiguous}

AUTO_SCRAPE_TICK_LOCK=threading.Lock()

def auto_scrape_tick():
 if not AUTO_SCRAPE_TICK_LOCK.acquire(False):return
 try:_run_auto_scrape_tick()
 finally:AUTO_SCRAPE_TICK_LOCK.release()

def _run_auto_scrape_tick():
 enabled=bool(config().get('auto_scrape'));AUTO_STATUS['enabled']=enabled
 with db() as c:
  refill=catalog_record(c,'metadata_refill',0)
  if not enabled and not refill:AUTO_STATUS['message']='自动刮削已暂停';return
  active=c.execute("SELECT COUNT(*) FROM scrape_jobs WHERE status IN ('queued','running','submitting','cancelling')").fetchone()[0]
  if active>=3:AUTO_STATUS['message']='等待当前刮削任务完成';return
  rows=c.execute("SELECT id,path,size,mtime,UPPER(code) AS code FROM videos WHERE missing=0 AND amane_id=0 AND source NOT IN ('online','nfo') AND code!='' ORDER BY id").fetchall()
  policies=LIBRARIES.policies()
  candidates=[];seen=set()
  for row in rows:
   owner=LIBRARIES.owner(row['path'],policies)
   policy=next((p for p in policies if p['path']==owner),None)
   if policy and ((not refill and policy['automation']!='scrape') or not Path(policy['path']).is_dir() or not LIBRARIES.included(row['path'],policy,row['size'] or 0) or (policy['settle_seconds'] and time.time()-(row['mtime'] or 0)<policy['settle_seconds'])):continue
   if not policy:continue
   code=row['code']
   if code in seen:continue
   seen.add(code)
   jobs=c.execute('SELECT status,created,retry_kind FROM scrape_jobs WHERE code=? ORDER BY id DESC',(code,)).fetchall()
   if refill and jobs:
    if jobs[0]['status'] in ('queued','running','submitting','cancelling','done') or jobs[0]['created']>=refill:continue
    jobs=[]
   if jobs and (jobs[0]['retry_kind'] in ('needs_review','not_found') or jobs[0]['status'] in ('queued','running','submitting','cancelling','done','cancelled','canceled') or time.time()-jobs[0]['created']<86400 or len(jobs)>=3):continue
   candidates.append(row['id'])
   if len(candidates)>=min(2,3-active):break
 batch=candidates
 if not batch:
  if refill and active:
   AUTO_STATUS['message']='正在等待已提交任务结束';return
  if refill:
   with db() as c:save_record(c,'metadata_refill',0)
  AUTO_STATUS['message']='本次补全已完成' if refill else '暂无可提交的编号'
  return
 result=submit_scrapes(batch,use_cache=True);AUTO_STATUS['submitted']+=result['submitted'];AUTO_STATUS['message']='已自动提交 '+str(result['submitted'])+' 个编号'

DUP_STATUS={'running':False,'processed':0,'total':0,'errors':0,'message':'尚未检测'}
DUP_LOCK=threading.Lock()
def detect_duplicates():
 lease=LEASES.try_acquire('duplicates')
 if lease is None:return
 try:
  if RESTORING.is_set() or not DUP_LOCK.acquire(False):return
  try:task_key=JOURNAL.start('duplicates')
  except BaseException:DUP_LOCK.release();raise
  DUP_CANCEL.clear()
  DUP_STATUS.update(running=True,processed=0,total=0,errors=0,message='查找大小相同的文件…')
  try:
   with db() as c:
    rows=c.execute('SELECT * FROM videos WHERE missing=0 AND size IN (SELECT size FROM videos WHERE missing=0 GROUP BY size HAVING COUNT(*)>1)').fetchall()
   rows=LIBRARIES.filter_rows([dict(r) for r in rows])
   DUP_STATUS['total']=len(rows)
   for row in rows:
    if not LIBRARIES.filter_rows([dict(row)]):continue
    if DUP_CANCEL.is_set():DUP_STATUS['message']='重复校验已取消';return
    try:
     p=Path(row['path']);before=p.stat();stamp=f'{before.st_size}:{before.st_mtime_ns}'
     if row['hash_stamp']!=stamp or not row['file_hash']:
      h=hashlib.sha256()
      with p.open('rb') as f:
       for block in iter(lambda:f.read(4194304),b''):
        if DUP_CANCEL.is_set():DUP_STATUS['message']='重复校验已取消';return
        h.update(block)
      after=p.stat()
      if before.st_size!=after.st_size or before.st_mtime_ns!=after.st_mtime_ns:raise ValueError('文件读取期间发生变化')
      if not LIBRARIES.filter_rows([dict(row)]):continue
      with db() as c:c.execute('UPDATE videos SET file_hash=?,hash_stamp=? WHERE id=?',(h.hexdigest(),stamp,row['id']))
     DUP_STATUS['processed']+=1;DUP_STATUS['message']='正在校验重复候选 '+str(DUP_STATUS['processed'])+'/'+str(len(rows))
    except (OSError,ValueError):DUP_STATUS['errors']+=1
   DUP_STATUS['message']='检测完成；同编号组仅为疑似重复，分集与多版本请人工核对'
  finally:
   try:JOURNAL.observe('duplicates',task_key,'cancelled' if DUP_CANCEL.is_set() else 'failed' if sys.exc_info()[0] else 'partial' if DUP_STATUS['errors'] else 'done',{'processed':DUP_STATUS['processed'],'total':DUP_STATUS['total'],'failed':DUP_STATUS['errors']})
   finally:DUP_STATUS['running']=False;DUP_LOCK.release()
 finally:LEASES.release(lease)

def actor_library():
 BROWSE.refresh()
 with db() as c:
  identities=actor_state(c)
  prefs={r['name']:dict(r) for r in c.execute('SELECT * FROM actor_preferences')}
  people={}
  for row in c.execute("""SELECT actor.value AS name,COUNT(DISTINCT l.movie_key) AS movie_count,
    COUNT(*) AS file_count FROM browse_projection p JOIN media_links l ON l.video_id=p.video_id
    JOIN videos v ON v.id=p.video_id JOIN json_each(p.actors) actor
    WHERE p.visible=1 AND v.missing=0 GROUP BY actor.value"""):
   name=row['name']
   people[name]=dict(row,rating=prefs.get(name,{}).get('rating',0),favorite=prefs.get(name,{}).get('favorite',0))
 for name,pref in prefs.items():
  if name not in identities['aliases'] and name not in people and (pref['favorite'] or pref['rating']):
   people[name]=dict(pref,movie_count=0,file_count=0)
 result=[];profiles=PEOPLE.profiles();overrides=PORTRAITS.revisions()
 for person in people.values():
  profile=profiles.get(person['name'],{})
  try:person.update(json.loads(profile.get('profile') or '{}'))
  except ValueError:pass
  name=person['name']
  person['identity_aliases']=[alias for alias,target in identities['aliases'].items() if target==name]
  person['portrait_revision']=overrides.get(actor_key(name),'')
  person['portrait']=''
  person['portrait_source']=''
  for candidate in (name,*person['identity_aliases']):
   url=cached_portrait(candidate,overrides)
   if url:
    cached=profiles.get(candidate,{})
    if actor_key(candidate) in overrides:
     person['portrait'],person['portrait_source']=url,'本地选图'
    else:
     person['portrait']=url+'?v='+str(int(cached.get('updated',0)))
     person['portrait_source']=cached.get('origin','')
    break
  person['portrait_error']=profile.get('error','')
  evidence=json.loads(profile.get('profile') or '{}')
  person['portrait_state']='available' if person['portrait'] else evidence.get('portrait_state') or ('network' if '重试' in person['portrait_error'] else 'unmatched' if profile.get('updated') else 'untried')
  person['portrait_attempt_sources']=evidence.get('portrait_attempt_sources',[])
  result.append(person)
 return sorted(result,key=lambda p:(-p['favorite'],-p['rating'],-p['movie_count'],p['name']))

def duplicate_groups():
 CORE.reconcile()
 with db() as c:
  links={r['video_id']:dict(r) for r in c.execute('SELECT * FROM media_links')}
  rows=[dict(r) for r in c.execute('SELECT * FROM videos WHERE missing=0')];choices={r[0]:r[1] for r in c.execute('SELECT * FROM duplicate_choices')}
 hashes={};codes={}
 for row in LIBRARIES.filter_rows(rows):
  if row['file_hash']:
   try:
    st=Path(row['path']).stat()
    if row['hash_stamp']==f'{st.st_size}:{st.st_mtime_ns}':hashes.setdefault(row['file_hash'],[]).append(row)
    else:row['file_hash']=''
   except OSError:row['file_hash']=''
  if row['code']:codes.setdefault(row['code'].strip().upper(),[]).append(row)
 result=[]
 for kind,buckets in [('exact',hashes),('candidate',codes)]:
  for key,items in buckets.items():
   if len(items)<2:continue
   segments=[presentation(x) for x in items]
   if kind=='candidate' and len({links[x['id']]['version_key'] for x in items})==1 and len({links[x['id']]['part_no'] for x in items})==len(items):continue
   if kind=='candidate' and all(x['part_index'] for x in segments) and len({x['part_key'] for x in segments})==1 and len({x['part_index'] for x in segments})==len(segments):continue
   if kind=='candidate' and len({x['file_hash'] for x in items})==1 and items[0]['file_hash']:continue
   group=kind+':'+key
   safe=[dict({k:x[k] for k in ['id','title','path','size','duration','width','height','codec','code','file_hash']},part_index=links[x['id']]['part_no'],version_key=links[x['id']]['version_key']) for x in items]
   result.append({'key':group,'kind':kind,'classification':'exact' if kind=='exact' else 'versions' if len({links[x['id']]['movie_key'] for x in items})==1 else 'candidate','videos':safe,'preferred_id':choices.get(group)})
 return result

def background_sync():
 try:sync_amane()
 except Exception as e:AMANE_STATUS.update(connected=False,message=str(e)[:200])

def amane_watcher():
 last=0;auto_last=0;completed=False
 while True:
  if RESTORING.is_set() or SHUTTING_DOWN.is_set():time.sleep(1);continue
  try:
   poll_scrapes(reconcile=True)
  except Exception as e:AMANE_STATUS.update(connected=False,message=str(e)[:200])
  # A blocked metadata poll must not stall independent file-review/cache queues.
  try:
   if not REVIEW.cancel.is_set():REVIEW.resume()
  except sqlite3.OperationalError:
   STATUS['message']='文件检查暂时无法访问数据库，将稍后重试'
  for engine in BUILTIN_ENGINES.values():engine.start()
  if time.time()-last>=60 and not AMANE_LOCK.locked():
   threading.Thread(target=background_sync,daemon=True).start();last=time.time()
  due=time.time()-auto_last>=60
  if completed or due:
   try:auto_scrape_tick()
   except Exception as e:AUTO_STATUS['message']='自动刮削等待连接：'+str(e)[:150]
  if due:
   try:DISCOVERY.tick()
   except sqlite3.OperationalError:pass
   try:
    if not LOCK.locked():
     with LEASES.hold('automatic-review',resources=['metadata']):REVIEW.auto_tick()
   except Exception:pass
   auto_last=time.time()
  completed=SCRAPE_FINISHED.wait(15)
  if completed:SCRAPE_FINISHED.clear()

def watcher():
 while True:
  try:
   if not RESTORING.is_set() and not SHUTTING_DOWN.is_set():
    scan(automatic=True)
  except Exception as e:STATUS['message']='扫描失败：'+str(e)
  time.sleep(max(30,int(config()['interval'])))

def auto_archive_watcher():
 while True:
  halted=lambda:RESTORING.is_set() or SHUTTING_DOWN.is_set()
  if not halted():
   try:
    with LEASES.hold('archive-rules'):
     AUTO_ARCHIVE.tick(rescan=True,cancel=halted)
    if not halted():AUTO_ARCHIVE.migrations.tick(cancel=halted)
   except ResourceBusy:pass
   except Exception as error:STATUS['message']='自动归档检查失败：'+type(error).__name__
  time.sleep(15)

def scheduled_backups():
 while True:
  if not RESTORING.is_set() and not SHUTTING_DOWN.is_set():
   try:
    if BACKUP_MAINTENANCE.due():
     with LEASES.hold('backup','write'):BACKUP_MAINTENANCE.automatic()
   except ResourceBusy:pass
   except Exception:BACKUP_MAINTENANCE.schedule_error=True
  time.sleep(60)
PICKER_LOCK=threading.Lock()
def choose_folder():
 if NAS:raise ValueError('NAS 模式请使用服务器目录路径')
 if not PICKER_LOCK.acquire(False):raise ValueError('文件夹选择器已打开，请切换到系统窗口')
 try:
  if sys.platform=='win32':
   script="""[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = '选择要导入 Velvet 的视频文件夹'
$dialog.ShowNewFolderButton = $false
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.Opacity = 0
$owner.Show()
try { if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Write($dialog.SelectedPath) } }
finally { $dialog.Dispose(); $owner.Close(); $owner.Dispose() }
"""
   args=['powershell.exe','-NoProfile','-STA','-Command',script]
  else:
   script="from tkinter import Tk,filedialog; r=Tk(); r.withdraw(); r.attributes('-topmost',True); p=filedialog.askdirectory(title='选择媒体文件夹'); print(p,end=''); r.destroy()"
   args=[sys.executable,'-c',script]
  result=run(args,600)
  if result.returncode:raise ValueError('无法打开系统选择器，请使用备用路径输入')
  return result.stdout.decode('utf-8-sig').strip()
 finally:PICKER_LOCK.release()

def launch(path):
 if sys.platform=='win32':os.startfile(path)
 else:subprocess.Popen(['open' if sys.platform=='darwin' else 'xdg-open',path],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)

RESTRICTED_SOURCE_REASONS=('login_required','cloudflare_challenge','cloudflare_blocked','access_denied','captcha','age_verification','geo_restricted','ip_banned')

FAILURE_ACTIONS={
 'restricted':'打开对应站点凭据，登录或完成人工验证',
 'identity_mismatch':'检查候选编号、来源与当前作品资料',
 'rate_limited':'来源限流，请等待后核对来源状态',
 'not_found':'核对片名、编号与来源后重新匹配',
 'not_submitted':'执行引擎明确拒绝连接，检测网络后可重新提交',
 'retryable':'检查网络、代理及来源状态后重试',
 'needs_review':'先核对执行引擎收单记录'}
def scrape_failure(job):
 details=job.get('details') or ''
 kind=job.get('retry_kind') or 'needs_review'
 for reasons,label in [(RESTRICTED_SOURCE_REASONS,'restricted'),(('identity_mismatch',),'identity_mismatch'),(('rate_limited','site_cooldown'),'rate_limited')]:
  if any(': '+key in details for key in reasons):
   kind=label;break
 action=FAILURE_ACTIONS.get(kind,FAILURE_ACTIONS['needs_review'])
 if kind=='rate_limited':
  times=re.findall(r'wait_until=(\d+)',details)
  action+=(' · 剩余 '+str(max(0,int(max(map(int,times))-time.time())))+' 秒') if times else ' · 来源未提供等待时长'
 if kind=='retryable' and not job.get('remote_id'):action='检查网络并核对执行引擎是否已收单'
 sites=[]
 if kind=='restricted':
  sites=[part.split(': ',1)[0].strip() for part in details.split(';') if any(': '+r in part for r in RESTRICTED_SOURCE_REASONS)]
 return {'kind':kind,'action':action,'sites':list(dict.fromkeys(sites))}

def scrape_job_filter(status,reason):
 if status not in ('all','queued','running','done','failed','images'):raise ValueError('任务状态筛选无效')
 if not isinstance(reason,str) or (reason and (status!='failed' or reason not in FAILURE_ACTIONS)):
  raise ValueError('失败原因筛选无效')
 latest='NOT EXISTS(SELECT 1 FROM scrape_jobs newer WHERE newer.code=j.code AND newer.id>j.id)'
 conditions=[];parameters=[]
 if status=='images':
  conditions.extend(("j.status='done'",latest,
   "EXISTS(SELECT 1 FROM videos v JOIN browse_projection p ON p.video_id=v.id AND p.visible=1 "
   "JOIN artwork_jobs a ON a.video_id=v.id WHERE a.active=1 AND a.status='failed' AND v.missing=0 AND UPPER(TRIM(v.code))=UPPER(j.code) AND instr('/'||LOWER(REPLACE(v.path,CHAR(92),'/'))||'/','/.velvet-archive/')=0)"))
 elif status!='all':
  conditions.append('j.status=?');parameters.append(status)
 if reason:
  restriction=' OR '.join("instr(COALESCE(j.details,''),?)>0" for _ in RESTRICTED_SOURCE_REASONS)
  conditions.append("(CASE WHEN ("+restriction+") THEN 'restricted' WHEN instr(j.details,': identity_mismatch')>0 THEN 'identity_mismatch' WHEN instr(j.details,': site_cooldown')>0 OR instr(j.details,': rate_limited')>0 THEN 'rate_limited' ELSE COALESCE(NULLIF(j.retry_kind,''),'needs_review') END)=?")
  parameters.extend(': '+item for item in RESTRICTED_SOURCE_REASONS);parameters.append(reason)
 return (' WHERE '+' AND '.join(conditions) if conditions else ''),parameters,latest

def review_filtered_scrape_retry(reason,explain=False):
 where,parameters,_=scrape_job_filter('failed',reason)
 with DB_MUTEX:
  with db() as c:
   ids=[row[0] for row in c.execute('SELECT j.id FROM scrape_jobs j'+where+' ORDER BY j.id DESC LIMIT 5001',parameters)]
  if len(ids)>5000:raise ValueError('失败任务超过 5000 条，请缩小失败原因筛选后重新预览')
  scope={'ready':[],'active':0,'manual':0}
  for offset in range(0,len(ids),50):
   group=review_scrape_retry(ids[offset:offset+50],explain)
   if explain:
    for label,items in group['reasons'].items():scope.setdefault('reasons',{}).setdefault(label,[]).extend(items)
   scope['ready'].extend(group['ready'])
   for key in ('active','manual'):scope[key]+=group[key]
 return scope

def scrape_job_page(query):
 status=query.get('status',['all'])[0];reason=query.get('reason',[''])[0]
 offset=max(0,int(query.get('offset',['0'])[0]));limit=min(100,max(1,int(query.get('limit',['100'])[0])))
 where,parameters,latest=scrape_job_filter(status,reason)
 with DB_MUTEX:
  if status=='images':BROWSE.refresh()
  with db() as c:
   total=c.execute('SELECT COUNT(*) FROM scrape_jobs j'+where,parameters).fetchone()[0]
   jobs=[dict(row) for row in c.execute('SELECT j.*,'+latest+' AS latest FROM scrape_jobs j'+where+' ORDER BY j.id DESC LIMIT ? OFFSET ?',
                                      (*parameters,limit,offset))]
   engine=config().get('scrape_engine','external')
   eligible_ids=set();eligible_codes=set()
   for job in jobs:
    job['failure']=scrape_failure(job) if job['status']=='failed' else None
    if (job['failure'] and (job['failure']['kind']=='not_submitted' or (job['failure']['kind']=='retryable' and (job['remote_id'] or 0)>0)) and job['engine'] in ('builtin','external') and job['latest']):
     eligible_ids.add(job['id']);eligible_codes.add(job['code'])
   available=available_scrape_codes(c,eligible_codes)
   for job in jobs:
    is_latest=job.pop('latest')
    job['can_retry']=job['id'] in eligible_ids and job['code'] in available
    job['completeness']='';job['image_failures']=0;job['artwork_status']='';job['text_synced']=False
    if job['status']!='done' or not is_latest:continue
    code=job['code'].upper()
    row=c.execute('SELECT amane_id,actors,studio,source_tags FROM videos WHERE missing=0 AND UPPER(TRIM(code))=? ORDER BY id LIMIT 1',(code,)).fetchone()
    if not row:continue
    job['completeness']='awaiting_sync' if not row['amane_id'] else 'partial' if not row['actors'] or not row['studio'] or not row['source_tags'] else ''
    job['text_synced']=bool(row['amane_id'])
    artwork=[dict(item) for item in c.execute(
     "SELECT v.id,v.path,v.size,COUNT(*) AS total,SUM(a.status='failed') AS count,SUM(a.status='done') AS done "
     "FROM artwork_jobs a JOIN videos v ON v.id=a.video_id WHERE a.active=1 AND v.missing=0 AND UPPER(TRIM(v.code))=? GROUP BY v.id ORDER BY v.id",(code,))]
    visible=LIBRARIES.filter_rows(artwork) if artwork else []
    job['artwork_failures']=[{'id':item['id'],'count':item['count']} for item in visible if item['count']]
    job['artwork_status']='图片暂无记录' if not visible else '图片已完成' if all(i['done']==i['total'] for i in visible) else '图片待处理'
    job['image_failures']=sum(item['count'] for item in job['artwork_failures'])
 return {'batches':RETRY_BATCHES.history(),'jobs':jobs,'total':total,'offset':offset,'limit':limit,'status':AMANE_STATUS,'auto':AUTO_STATUS,
         'work':WORK_STATUS,'duplicates':DUP_STATUS,'file_review':{'running':REVIEW.lock.locked()}}

def browser_context():
 cfg=library_config();cfg['has_key']=bool(cfg.get('api_key'));cfg['api_key']='';cfg['has_amane_token']=bool(cfg.get('amane_token'));cfg['amane_token']='';cfg.pop('scrape_site_config',None)
 with db() as c:folders=[row[0] for row in c.execute('SELECT path FROM folders ORDER BY path')]
 return {'settings':cfg,'folders':folders,'collection_rules':DIRECTORY_POLICY.rules(),'excluded_directories':LIBRARIES.exclusions(),
         'status':dict(STATUS),'ffmpeg':bool(binary('ffmpeg')),'ffprobe':bool(binary('ffprobe')),'platform':sys.platform,'server_mode':NAS,'amane':dict(AMANE_STATUS),'token':TOKEN,'transport':'context-v1'}

class Handler(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def lan_sessions(self):
  return getattr(self.server,'lan_sessions',None)
 def end_headers(self):
  if self.lan_sessions() is not None:
   self.send_header('Cache-Control','private, no-store')
   # Same-origin forms retain their Origin header while outside sites get no referrer.
   self.send_header('Referrer-Policy','same-origin')
   self.send_header('X-Frame-Options','DENY')
  elif self.path.startswith('/api/lan/'):
   self.send_header('Cache-Control','no-store')
  super().end_headers()
 def lan_redirect(self,path,cookie=None):
  self.send_response(303);self.send_header('Location',path);self.send_header('Content-Length','0')
  if cookie is not None:self.send_header('Set-Cookie',cookie)
  self.end_headers()
 def lan_login(self,failed=False):
  feedback='<p role="alert">账号或密码不正确，尝试过多时请稍后重试。</p>' if failed else ''
  page=(WEB/'lan-login.html').read_text('utf-8').replace('{{feedback}}',feedback)
  self.send(page.encode('utf-8'),'text/html; charset=utf-8',401 if failed else 200)
 def lan_post(self,path,sessions):
  if self.headers.get('Host')!=self.server.host or self.headers.get('Origin')!=self.server.origin:
   self.send({},status=403);self.finish_rejected_post();return False
  if path=='/api/lan/session':
   try:
    length=int(self.headers.get('Content-Length','0'))
    if not 1<=length<=4096 or self.headers.get_content_type()!='application/x-www-form-urlencoded':
     raise ValueError('Invalid login form')
    fields=parse_qs(self.rfile.read(length).decode('utf-8'),strict_parsing=True,max_num_fields=3)
    remember=fields.get('remember')==['1']
    if set(fields)!=({'username','password','remember'} if remember else {'username','password'}) or any(len(values)!=1 for values in fields.values()):
     raise ValueError('Invalid credentials')
    token=self.server.sign_in(self.client_address[0],fields['username'][0],fields['password'][0],remember=remember)
   except (ValueError,UnicodeError):
    token=None
   if token:
    self.server.revoke(self.headers.get('Cookie'))
    self.lan_redirect('/',sessions.cookie(token,remember=remember))
   else:self.lan_login(failed=True)
   return False
  if path=='/api/lan/logout':
   self.server.revoke(self.headers.get('Cookie'));self.lan_redirect('/lan-login',sessions.cookie())
   return False
  if path=='/api/lan/player':
   if self.authorize():self.lan_player_link()
   else:self.finish_rejected_post()
   return False
  return True
 def player_source(self,ident,role):
  if role=='viewer':return VIEWER.source(VIEWER.asset(self.server.viewer_roots,ident))
  with db() as c:row=c.execute('SELECT * FROM videos WHERE id=?',(ident,)).fetchone()
  if row and not row['missing'] and LIBRARIES.filter_rows([dict(row)]):
   return Path(row['path'])
 def player_stamp(self,path,details):
  return (str(path),details.st_dev,details.st_ino,details.st_size,details.st_mtime_ns)
 def lan_player_link(self):
  try:
   length=int(self.headers.get('Content-Length','0'))
   if not 1<=length<=1024 or self.headers.get_content_type()!='application/json':raise ValueError()
   body=json.loads(self.rfile.read(length))
   ident=body.get('id') if isinstance(body,dict) else None
   if type(ident) is not int or not 0<ident<2**63:raise ValueError()
  except (UnicodeError,ValueError):
   self.send({'error':'播放请求无效'},status=400);self.finish_rejected_post();return
  if SHUTTING_DOWN.is_set():return self.send({'error':'服务正在停止，请稍后再试'},status=409)
  try:
   source=self.player_source(ident,self.lan_role)
   if not source or not source.is_file():return self.send({'error':'此文件已离线或不在访问范围内'},status=404)
   stamp=self.player_stamp(source,source.stat())
  except OSError:return self.send({'error':'暂时无法读取视频'},status=404)
  sessions=self.server.viewer_sessions if self.lan_role=='viewer' else self.lan_sessions()
  key=sessions.issue_player_ticket(self.headers.get('Cookie'),self.client_address[0],ident,stamp)
  if not key:return self.send({'error':'登录已过期'},status=401)
  extension=source.suffix.lower() if re.fullmatch(r'\.[a-zA-Z0-9]{1,12}',source.suffix) else '.bin'
  self.send({'url':f'{self.server.origin}/stream/{ident}{extension}?key={key}'})
 def lan_player_stream(self,parsed):
  if self.lan_sessions() is None:return self.send({},status=404)
  if self.headers.get('Host')!=self.server.host:return self.send({},status=403)
  match=re.fullmatch(r'/stream/([1-9][0-9]{0,18})\.[a-z0-9]{1,12}',parsed.path)
  key_match=re.fullmatch(r'key=([A-Za-z0-9_-]{43})',parsed.query)
  if not match or not key_match or int(match[1])>=2**63:return self.send({},status=404)
  ident=int(match[1]);key=key_match[1];peer=self.client_address[0]
  for role,sessions in (('owner',self.lan_sessions()),('viewer',self.server.viewer_sessions)):
   ticket=sessions.player_ticket(key,peer,ident) if sessions else None
   if ticket:break
  else:return self.send({},status=401)
  try:
   with LEASES.hold('playback',resources=video_resources(db,[ident])):
    source=self.player_source(ident,role)
    if not source or not source.is_file():return self.send({},status=404)
    with source.open('rb') as stream:
     details=os.fstat(stream.fileno())
     if self.player_stamp(source,details)!=ticket.source:return self.send({},status=404)
     active=lambda: bool(sessions.player_ticket(key,peer,ident))
     if not active():return self.send({},status=401)
     return self.send_video(source,stream,details.st_size,active)
  except (BrokenPipeError,ConnectionResetError):return
  except ResourceBusy:return self.send({},status=409)
  except (OSError,ValueError):return self.send({},status=404)
 def do_HEAD(self):
  parsed=urlparse(self.path)
  if parsed.path.startswith('/stream/'):return self.lan_player_stream(parsed)
  self.send_error(501)
 def send_video(self,path,stream,size,active=lambda:True):
  start,end=0,size-1;header=self.headers.get('Range')
  if header:
   m=re.fullmatch(r'bytes=(\d*)-(\d*)',header)
   if not m or not any(m.groups()):return self.send({},status=416)
   if not m[1]:start=max(0,size-int(m[2]))
   else:start=int(m[1]);end=min(end,int(m[2])) if m[2] else end
   if start>end or start>=size:
    self.send_response(416);self.send_header('Content-Range',f'bytes */{size}');self.end_headers();return
  self.send_response(206 if header else 200)
  self.send_header('Content-Type',mimetypes.guess_type(path.name)[0] or 'application/octet-stream')
  self.send_header('Accept-Ranges','bytes');self.send_header('Content-Length',str(end-start+1))
  if NAS:self.send_header('Cache-Control','private, no-store')
  if header:self.send_header('Content-Range',f'bytes {start}-{end}/{size}')
  self.end_headers()
  if self.command=='HEAD':return
  stream.seek(start);remaining=end-start+1
  while remaining and active():
   chunk=stream.read(min(262144,remaining))
   if not chunk:break
   self.wfile.write(chunk);remaining-=len(chunk)
 def send(self,data,kind='application/json',status=200):
  if not isinstance(data,bytes):data=json.dumps(data,ensure_ascii=False).encode()
  try:
   self.send_response(status);self.send_header('Content-Type',kind);self.send_header('Content-Length',str(len(data)));self.send_header('X-Content-Type-Options','nosniff')
   if NAS:self.send_header('Cache-Control','private, no-store')
   self.end_headers()
   if self.command!='HEAD':self.wfile.write(data)
  except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):self.close_connection=True
 def video(self,vid):
  with db() as c:r=c.execute('SELECT * FROM videos WHERE id=?',(int(vid),)).fetchone()
  if not r:raise ValueError('视频记录不存在')
  return dict(r)
 def authorize(self):
  self.lan_role=None
  sessions=self.lan_sessions()
  if sessions is not None:
   if self.headers.get('Host')!=self.server.host:self.send({},status=403);return False
   self.lan_role=self.server.role(self.headers.get('Cookie'))
   if self.lan_role:return True
   if self.command=='GET' and urlparse(self.path).path=='/':self.lan_redirect('/lan-login')
   else:self.send({},status=401)
   return False
  if not NAS:return True
  expected=b'Basic '+base64.b64encode((USER+':'+PASSWORD).encode())
  if hmac.compare_digest(self.headers.get('Authorization','').encode('latin-1'),expected):return True
  self.send_response(401);self.send_header('WWW-Authenticate','Basic realm="Velvet", charset="UTF-8"');self.send_header('Content-Length','0');self.end_headers();return False
 def viewer_get(self,path):
  # Only these asset requests may proceed to the shared byte handlers below.
  roots=self.server.viewer_roots
  if path in VIEWER_ASSETS:
   filename,kind=VIEWER_ASSETS[path]
   self.send((WEB/filename).read_bytes(),kind+'; charset=utf-8');return False
  query=parse_qs(urlparse(self.path).query,max_num_fields=12)
  if path=='/api/viewer/catalog':
   offset=int(query.get('offset',['0'])[0])
   search=query.get('q',[''])[0]
   if not 0<=offset<=10000000 or len(search)>200:raise ValueError('筛选或分页范围无效')
   self.send(VIEWER.listing(roots,search,offset));return False
  match=re.fullmatch(r'/api/viewer/detail/([1-9][0-9]{0,18})',path)
  if match:
   detail=VIEWER.detail(roots,int(match[1])) if int(match[1])<2**63 else None
   self.send(detail or {},status=200 if detail else 404);return False
  asset=re.fullmatch(r'/(?:media|api/video-artwork)/([1-9][0-9]{0,18})',path)
  image=re.fullmatch(r'/thumb/([1-9][0-9]{0,18})(?:-(?:[1-5]|poster|cover|still-(?:[1-9]|1[0-2])))?\.jpg',path)
  ids=query.get('id',[]) if path in ('/api/playback-info','/api/playback-subtitle') else []
  ident=asset[1] if asset else image[1] if image else ids[0] if len(ids)==1 else ''
  if re.fullmatch(r'[1-9][0-9]{0,18}',ident) and int(ident)<2**63 and VIEWER.asset(roots,int(ident)):
   return True
  self.send({},status=404);return False
 def do_GET(self):
  parsed=urlparse(self.path);path=parsed.path
  if path.startswith('/stream/'):return self.lan_player_stream(parsed)
  if not NAS:
   sessions=self.lan_sessions()
   host=self.headers.get('Host')
   if not (host==self.server.host if sessions is not None else RUNTIME.accepts_host(host)):
    return self.send({},status=403)
   if serve_frontend(self,path,WEB/'candidate'):return
  if self.lan_sessions() is not None and path in LOGIN_ASSETS:
   if self.headers.get('Host')!=self.server.host:return self.send({},status=403)
   filename,kind=LOGIN_ASSETS[path]
   return self.send((WEB/filename).read_bytes(),kind)
  if self.lan_sessions() is not None and path=='/lan-login':
   if self.headers.get('Host')!=self.server.host:return self.send({},status=403)
   return self.lan_login()
  if not self.authorize():return
  try:
   viewer=self.lan_role=='viewer'
   if viewer and not self.viewer_get(path):return
   if path in UI_ASSETS:
    filename,kind=UI_ASSETS[path]
    return self.send((WEB/filename).read_bytes(),kind+'; charset=utf-8')
   if path.startswith('/api/review-evidence/'):
    match=re.fullmatch(r'/api/review-evidence/(\d+)/(\d+)',path)
    if not match or not 0<=int(match[2])<32:return self.send({},status=404)
    row=self.video(match[1])
    with db() as c:record=c.execute('SELECT size,mtime,auto_generation,result,auto_status FROM file_reviews WHERE video_id=?',(row['id'],)).fetchone()
    if not record or tuple(record)[:2]!=(row['size'],row['mtime']) or not re.fullmatch(r'[a-f0-9]{32}',record[2] or '') or record[3]=='changed' or record[4]=='stale':return self.send({},status=404)
    try:
     stamp=Path(row['path']).stat()
     if stamp.st_size!=row['size'] or abs(stamp.st_mtime-row['mtime'])>.01:return self.send({},status=404)
    except OSError:return self.send({},status=404)
    image=DATA/'analysis'/str(row['id'])/record[2]/(match[2]+'.jpg')
    if not image.is_file():return self.send({},status=404)
    return self.send(image.read_bytes(),'image/jpeg')
   if path=='/api/file-review':
    query={key:values[0] for key,values in parse_qs(urlparse(self.path).query).items()}
    with db() as c:rows=LIBRARIES.filter_rows([dict(r) for r in c.execute('SELECT id,title,code,path,size,mtime,duration,width,height,codec,missing FROM videos')])
    movies=CORE.hierarchy()
    return self.send(REVIEW.page(rows,movies,query) if 'view' in query else REVIEW.snapshot(rows,movies))
   if path=='/api/network':return self.send(NETWORK.status())
   if path=='/api/scrape-sites':
    cfg=config();options=cfg.get('scrape_site_config',{});defaults=transport_defaults(cfg)
    return self.send({'items':[{'id':source,'base_url':options.get(source,{}).get('base_url',''),'timeout':options.get(source,{}).get('timeout',defaults['timeout']),'retries':options.get(source,{}).get('retries',defaults['retries']),'browser_login':source=='javdb' and not NAS and self.lan_sessions() is None and bool(edge_executable()),'session_enabled':source=='javdb' and SITE_SESSION.enabled,'token_configured':bool(options.get(source,{}).get('api_token')),'cookie_configured':bool(options.get(source,{}).get('cookie'))} for source in NATIVE_SOURCES]})
   if path.startswith('/api/video-artwork/'):
    row=self.video(path.rsplit('/',1)[-1]);return self.send(ARTWORK.manifest(row['id']))
   if path=='/api/source-catalog':return self.send(SOURCES.snapshot(refresh=parse_qs(urlparse(self.path).query).get('refresh')==['1']))
   if path=='/api/libraries':return self.send({'items':LIBRARIES.list(),'rules':DIRECTORY_POLICY.rules(),'excluded':LIBRARIES.exclusions()})
   if path=='/api/library-files':
    query=parse_qs(urlparse(self.path).query)
    return self.send(LIBRARIES.files(query.get('path',[''])[0],query.get('status',['all'])[0],query.get('search',[''])[0],int(query.get('offset',['0'])[0]),int(query.get('limit',['30'])[0])))
   if path=='/api/hierarchy':return self.send({'movies':CORE.hierarchy()})
   if path=='/api/settings':return self.send({'interval':config()['interval']})
   if path=='/api/backups':return self.send(BACKUP_MAINTENANCE.snapshot())
   if path.startswith('/api/identification/'):
    row=self.video(path.rsplit('/',1)[-1])
    if not LIBRARIES.filter_rows([row]):raise ValueError('作品不存在或已排除')
    return self.send(identification_evidence(row))
   if path.startswith('/api/field-diff/'):
    row=self.video(path.rsplit('/',1)[-1]);snapshot=json.loads(row.get('amane_snapshot') or '{}');values={'title':snapshot.get('title'),'actors':', '.join(snapshot.get('actors') or []),'studio':snapshot.get('studio'),'date':snapshot.get('release'),'plot':snapshot.get('plot'),'code':snapshot.get('number')}
    return self.send({'fields':[{'field':k,'current':row.get(k),'incoming':v,'locked':k in json.loads(row['locked_fields'] or '[]'),'source':(snapshot.get('field_sources') or {}).get(k,'Amane')} for k,v in values.items()]})
   if path=='/api/discovery/settings':return self.send(DISCOVERY.settings())
   if path=='/api/discovery':return self.send(DISCOVERY.page({k:v[0] for k,v in parse_qs(urlparse(self.path).query).items()}))
   if path=='/api/actors':
    with db() as c:aliases=actor_state(c)['aliases']
    return self.send({'actors':actor_library(),'aliases':aliases})
   if path=='/api/actor-sync-status':return self.send(dict(PEOPLE.state))
   if path=='/api/categories':return self.send({'items':CATEGORIES.list()})
   if path.startswith('/actor-image/'):
    key=path.rsplit('/',1)[-1]
    if not re.fullmatch(r'[a-f0-9]{64}',key):raise ValueError('头像标识无效')
    local_image=PORTRAITS.image(key)
    if local_image is not None:return self.send(local_image,'image/png')
    image_path=DATA/'actors'/(key+'.jpg')
    if not image_path.is_file():return self.send({},status=404)
    payload=image_path.read_bytes();kind='image/png' if payload.startswith(b'\x89PNG') else 'image/webp' if payload.startswith(b'RIFF') else 'image/jpeg'
    return self.send(payload,kind)
   if path=='/api/duplicates':return self.send({'groups':duplicate_groups(),'status':DUP_STATUS})
   if path=='/api/amane-jobs':return self.send(scrape_job_page(parse_qs(urlparse(self.path).query)))
   if path=='/api/tag-rules':
    with db() as c:return self.send(GOVERNANCE.tag_config(c)|{'can_undo':bool(catalog_record(c,'tag_governance_undo',None))})
   if path=='/api/actor-governance':
    with db() as c:return self.send({'aliases':actor_state(c)['aliases'],'can_undo':bool(catalog_record(c,'actor_identity_undo',None))})
   if path=='/api/context':
    context=browser_context()
    if self.lan_sessions() is not None:context['lan_owner']=True
    return self.send(context)
   if path=='/api/lan/status' and not NAS and self.lan_sessions() is None:return self.send(LAN.status())
   if path.startswith('/api/lan/') and not NAS and self.lan_sessions() is None:
    if path=='/api/lan/setup':return self.send(LAN.setup()|{'default_port':RUNTIME.port,'libraries':[{'path':p['path'],'name':p['name'] or Path(p['path']).name or p['path']} for p in LIBRARIES.policies()]})
    if path=='/api/lan/certificate':
     certificate=LAN.certificate()
     if certificate:return self.send(certificate,'application/x-x509-ca-cert')
    if path=='/api/lan/qr':
     image=LAN.qr_image()
     if image:return self.send(image,'image/svg+xml')
    return self.send({},status=404)
   if path=='/api/library/lookup':return self.send(BROWSE.lookup(parse_qs(urlparse(self.path).query).get('code',[''])[0]))
   if path=='/api/library/relationship-options':return self.send(BROWSE.relationship_options(parse_qs(urlparse(self.path).query).get('q',[''])[0]))
   if path=='/api/playback-history':
    BROWSE.refresh()
    with db() as c:
     rows=c.execute("""SELECT v.id,p.title,p.resolution_label,v.duration,v.position,v.last_played_at,v.watched,l.part_no
       FROM videos v JOIN browse_projection p ON p.video_id=v.id AND p.visible=1
       LEFT JOIN media_links l ON l.video_id=v.id
       WHERE COALESCE(v.missing,0)=0 AND v.history_hidden=0 AND (v.last_played_at>0 OR v.position>0)
       ORDER BY v.last_played_at DESC,v.id DESC LIMIT 50""").fetchall()
    return self.send({'items':[dict(row) for row in rows]})
   if path=='/api/library/suggestions':
    term=parse_qs(parsed.query).get('q',[''])[0]
    try:return self.send(BROWSE.suggestions(term))
    except LibraryQueryChanged as error:return self.send({'error':str(error)},status=409)
   if path=='/api/library/query-progress':return self.send(BROWSE.progress())
   if path=='/api/library/query-revision':return self.send(BROWSE.revision(parse_qs(urlparse(self.path).query).get('quality',[''])[0]))
   if path=='/api/library/facets':
    query=parse_qs(urlparse(self.path).query);return self.send(BROWSE.facets(query.get('kind',['tags'])[0],query.get('q',[''])[0]))
   if path=='/api/library/random':return self.send(BROWSE.random(parse_qs(urlparse(self.path).query).get('snapshot',[''])[0]))
   if path in ('/api/library/query','/api/library/detail'):
    query=BROWSE.query if path=='/api/library/query' else MOVIE_DETAILS.query
    with interactive_catalog_thread():
     result=query({key:values[0] for key,values in parse_qs(parsed.query).items()})
    return self.send(result)
   if path=='/api/library/movie':
    query=parse_qs(urlparse(self.path).query);ident=query.get('id',['0'])[0]
    movie=MOVIE_DETAILS.for_edit(ident,query['max_files'][0]) if 'max_files' in query else BROWSE.movie(ident);videos=[part for version in movie['_versions'] for part in version['_parts']]
    return self.send({'movie':movie,'review':REVIEW.snapshot(videos,[movie])})
   if path=='/api/library-revision':return self.send({'instance':hashlib.sha256(TOKEN.encode()).hexdigest(),'revision':DB_REVISION,'scan':dict(STATUS),'review_running':REVIEW.lock.locked()})
   if path=='/api/organization/auto-archive':return self.send(dict(AUTO_ARCHIVE.status(),available=not NAS,sources=AUTO_ARCHIVE.source_choices() if not NAS else []))
   if path.startswith('/api/organization/'):
    query=parse_qs(urlparse(self.path).query);value=lambda key,default='':query.get(key,[default])[0]
    if path=='/api/organization/preview':return self.send(ORGANIZATION.preview(value('id'),value('offset',0),value('limit',50),value('status','')))
    if path=='/api/organization/draft':return self.send(ORGANIZATION.draft(value('id'),value('offset',0),value('limit',50),value('retained_offset',0)))
    if path=='/api/organization/jobs':return self.send(ORGANIZATION.listing(value('offset',0),value('limit',25),value('scope','all'),value('operation'),value('source')))
    if path=='/api/organization/recovery-options':return self.send(ORGANIZATION.recovery_options(value('id')))
    if path=='/api/organization/job':
     item=ORGANIZATION.detail(value('id'),value('offset',0),value('limit',50))
     with db() as c:
      migration=c.execute('SELECT operation,state FROM archive_migrations WHERE job=?',(value('id'),)).fetchone()
     if migration:item['archive_migration']=dict(migration)
     return self.send(item)
    if path=='/api/organization/locations':
     video_id=int(value('id'));ORGANIZATION.locations.migrate([video_id])
     return self.send({'items':ORGANIZATION.locations.locations(video_id)})
   if path in ('/api/storage/relink','/api/storage/file','/api/storage/indexed-file','/api/storage/video','/api/storage/locate'):
    query=parse_qs(urlparse(self.path).query);value=lambda key,default='':query.get(key,[default])[0]
    if path=='/api/storage/relink':return self.send(RELINK.options(int(value('id'))))
    if path=='/api/storage/file':return self.send(STORAGE_FILES.file(value('snapshot'),value('ordinal'),value('resource_offset',0)))
    if path=='/api/storage/indexed-file':return self.send(STORAGE_FILES.indexed_file(value('id'),value('location'),value('resource_offset',0)))
    if path=='/api/storage/video':return self.send(STORAGE_FILES.locations(value('id'),value('offset',0),value('limit',20)))
    return self.send(STORAGE_FILES.locate(value('id'),value('location')))
   if path=='/api/storage':return self.send({'devices':INVENTORY.devices(),'archive_review':AUTO_ARCHIVE.attention()})
   if path=='/api/storage/scan-batch':
    ident=parse_qs(urlparse(self.path).query).get('id',[''])[0]
    return self.send({'batch':INVENTORY.scan_batch(ident)})
   if path=='/api/server-media':
    if not NAS:return self.send({},status=404)
    return self.send(server_media_status(MEDIA_ROOT))
   if path=='/api/storage/directories':
    query=parse_qs(urlparse(self.path).query)
    chosen=query.get('path',[''])[0]
    result=directory_page(chosen,[MEDIA_ROOT] if NAS else directory_roots(False),query.get('offset',['0'])[0])
    result['native']=not NAS and sys.platform=='win32' and self.lan_sessions() is None
    if NAS and not chosen:result['server_media']=server_media_status(MEDIA_ROOT)
    return self.send(result)
   if path=='/api/storage/device':return self.send({'device':INVENTORY.devices(parse_qs(urlparse(self.path).query).get('id',[''])[0])[0]})
   if path=='/api/storage/query':return self.send(INVENTORY_QUERY.query({key:values[0] for key,values in parse_qs(urlparse(self.path).query).items()}))
   if path=='/api/storage/files':
    query=parse_qs(urlparse(self.path).query);return self.send({'files':INVENTORY.files(query.get('id',[''])[0],query.get('offset',[0])[0],status=query.get('status',['all'])[0])})
   if path=='/api/storage/errors':
    query=parse_qs(urlparse(self.path).query);return self.send({'errors':INVENTORY.errors(query.get('id',[''])[0])})
   if path=='/api/storage/batch-history':return self.send({'items':ORGANIZATION.backlog.history(parse_qs(urlparse(self.path).query).get('offset',['0'])[0])})
   if path=='/api/storage/comparisons':return self.send(INVENTORY.comparison_page(parse_qs(urlparse(self.path).query).get('offset',['0'])[0]))
   if path=='/api/storage/plans':
    query=parse_qs(urlparse(self.path).query);return self.send({'plans':INVENTORY.plans(query.get('id',[''])[0])})
   if path=='/api/tasks':
    JOURNAL.reconcile_sources();return self.send({'tasks':JOURNAL.list(),'resources':task_resources()})
   if path=='/api/diagnostics':
    result=diagnostics(APP_VERSION,RUNTIME,binary,{**WORK_STATUS,'duplicates':DUP_STATUS,'file_review':{'running':REVIEW.lock.locked()}})
    result['task_ids']=[{k:row[k] for k in ('id','kind','state')} for row in JOURNAL.list(20)]
    result['resources']=task_resources();return self.send(result)
   if path=='/api/health':
    with db() as c:
     counts=dict(c.execute("SELECT COUNT(*) AS videos,SUM(missing) AS missing,SUM(CASE WHEN error!='' THEN 1 ELSE 0 END) AS errors FROM videos").fetchone())
    return self.send({'ok':True,'application':'velvet','instance_id':hashlib.sha256(TOKEN.encode()).hexdigest(),'draining':SHUTTING_DOWN.is_set(),'port':RUNTIME.port,'version':APP_VERSION,'platform':sys.platform,'server_mode':NAS,'ffmpeg':bool(binary('ffmpeg')),'ffprobe':bool(binary('ffprobe')),'scan':STATUS,'library':counts})
   if path=='/api/library':
    cfg=config();cfg['has_key']=bool(cfg['api_key']);cfg['api_key']='';cfg['has_amane_token']=bool(cfg['amane_token']);cfg['amane_token']='';cfg.pop('scrape_site_config',None)
    excluded=LIBRARIES.exclusions()
    movies=CORE.hierarchy()
    with db() as c:
     videos=LIBRARIES.filter_rows([dict(r) for r in c.execute('SELECT * FROM videos ORDER BY mtime DESC')]);folders=[r[0] for r in c.execute('SELECT path FROM folders')]
    payload={'movies':movies,'videos':[presentation(r) for r in videos],'collection_rules':DIRECTORY_POLICY.rules(),'excluded_directories':excluded,'folders':folders,'status':STATUS,'ffmpeg':bool(binary('ffmpeg')),'ffprobe':bool(binary('ffprobe')),'settings':cfg,'platform':sys.platform,'server_mode':NAS,'amane':AMANE_STATUS,'token':TOKEN,'review':REVIEW.snapshot(videos,movies)}
    query=parse_qs(urlparse(self.path).query)
    if query.get('review')==['1']:
     codes={row['code'].strip().upper() for row in videos if row['code']}
     with db() as c:
      latest_jobs=[dict(row) for row in c.execute("""SELECT j.* FROM scrape_jobs j
       JOIN (SELECT MAX(id) AS id FROM scrape_jobs GROUP BY UPPER(TRIM(code))) latest ON latest.id=j.id
       WHERE j.status IN ('failed','queued','running','submitting','cancelling')""") if (row['code'] or '').strip().upper() in codes]
     payload['scrape_work']={job['code'].strip().upper():{'id':job['id'],'status':job['status']} for job in latest_jobs}
     payload['scrape_failures']={job['code'].strip().upper():scrape_failure(job)|{'message':job['error'] or job['details']} for job in latest_jobs if job['status']=='failed'}
    if query.get('compact')==['1']:
     from velvet.library_transport import pack_library
     payload=pack_library(payload)
    return self.send(payload)
   if path.startswith('/thumb/'):
    name=path.split('/')[-1]
    if not re.fullmatch(r'\d+(?:-(?:[1-5]|poster|cover|still-(?:[1-9]|1[0-2])))?\.jpg',name):return self.send({},status=404)
    file=DATA/name
    if not file.exists() and '-cover' in name:file=DATA/(name.split('-')[0]+'-poster.jpg')
    if not file.exists() and ('-poster' in name or '-cover' in name):file=DATA/(name.split('-')[0]+'.jpg')
    if not file.exists():return self.send({},status=404)
    payload=file.read_bytes();kind='image/png' if payload.startswith(b'\x89PNG') else 'image/webp' if payload.startswith(b'RIFF') else 'image/jpeg'
    return self.send(payload,kind)
   if path in ('/api/playback-info','/api/playback-subtitle'):
    query=parse_qs(urlparse(self.path).query);ident=int(query.get('id',['0'])[0])
    with LEASES.hold('playback',resources=video_resources(db,[ident])):
     if viewer:
      source=VIEWER.source(VIEWER.asset(self.server.viewer_roots,ident))
     else:
      row=self.video(ident)
      if not LIBRARIES.filter_rows([row]):return self.send({},status=404)
      source=row['path']
      if NAS:
       try:source=server_media_location(source,MEDIA_ROOT)
       except ValueError:source=None
     if not source:return self.send({'state':'offline','tracks':[],'external':False} if path=='/api/playback-info' else {},status=200 if path=='/api/playback-info' else 404)
     if path=='/api/playback-info':return self.send(playback_info(source)|{'external':not (NAS or viewer)})
     track_id=query.get('track',[''])[0]
     track=subtitle_files(source,include_tagged=track_id not in ('srt','vtt')).get(track_id)
     if not track:return self.send({},status=404)
     return self.send(read_subtitle(track,track.suffix.lower()[1:]),'text/vtt; charset=utf-8')
   if path.startswith('/media/'):
    ident=path.rsplit('/',1)[-1]
    with LEASES.hold('playback',resources=video_resources(db,[ident])):
     if viewer:
      p=VIEWER.source(VIEWER.asset(self.server.viewer_roots,int(ident)))
      if not p:return self.send({},status=404)
     else:
      row=self.video(ident);p=Path(row['path'])
      if NAS:
       try:p=server_media_location(p,MEDIA_ROOT)
       except ValueError:return self.send({},status=404)
       if not p.is_file() or not LIBRARIES.filter_rows([row]):return self.send({},status=404)
     with p.open('rb') as f:
      cookie=self.headers.get('Cookie')
      active=lambda: not viewer or self.server.viewer_sessions.authenticated(cookie)
      return self.send_video(p,f,os.fstat(f.fileno()).st_size,active)
     return
   return self.send({},status=404)
  except (BrokenPipeError,ConnectionResetError):pass
  except (ResourceBusy,InventoryQueryChanged,LibraryQueryChanged) as error:self.send({'error':'片库暂时忙，请重试' if viewer else str(error)},status=409)
  except Exception as e:self.send({'error':'无法完成观看请求' if viewer else str(e)},status=400)
 def do_POST(self):
  global ACTIVE_POSTS
  sessions=self.lan_sessions()
  if sessions is not None and not self.lan_post(urlparse(self.path).path,sessions):return
  if not self.authorize():
   self.finish_rejected_post()
   return
  if self.lan_role=='viewer' or self.headers.get('X-Velvet-Token')!=TOKEN:
   self.send({},status=403)
   self.finish_rejected_post()
   return
  path=urlparse(self.path).path
  restore=path in ('/api/restore','/api/restore-preview')
  with POST_LEASE:ACTIVE_POSTS+=1
  try:
   if path.startswith('/api/organization/') or path in ('/api/runtime/stop','/api/runtime/resume','/api/task-cancel'):
    return self._post()
   dispatch=path in ('/api/scan','/api/library-scan','/api/storage/scan','/api/storage/scan-batch','/api/file-review/check','/api/file-review/resume','/api/artwork-retry')
   backup_write=path in ('/api/backup','/api/backup-cleanup')
   with LEASES.hold('restore' if restore else 'backup' if backup_write else 'http-change','write' if restore or backup_write else 'read',resources=['metadata'] if dispatch else None):
    if not restore:return self._post()
    # The client may post the next restore step as soon as it reads this response.
    response=self._post(respond=lambda data,status=200:(data,status))
  except ResourceBusy as error:
   if restore:self.finish_rejected_post()
   return self.send({'error':str(error)},status=409)
  finally:
   with POST_LEASE:ACTIVE_POSTS-=1
  if response is not None:
   data,status=response
   return self.send(data,status=status)
 def finish_rejected_post(self):
  # On Windows, closing with unread body bytes can reset the rejection response.
  try:
   length=int(self.headers.get('Content-Length',0))
   if 0<length<=65536:
    self.connection.settimeout(.25)
    self.rfile.read(length)
  except (OSError,ValueError):pass
 def _post(self,respond=None):
  global DB_REVISION
  if respond is None:respond=self.send
  if not self.authorize():return
  if self.headers.get('X-Velvet-Token')!=TOKEN:return self.send({},status=403)
  try:
   length=int(self.headers.get('Content-Length',0))
   selection_request=urlparse(self.path).path in ('/api/storage/selection','/api/storage/query-plan','/api/organization/prepare','/api/organization/selection-review','/api/storage/revise')
   body_limit=2000000 if selection_request else 250000 if urlparse(self.path).path=='/api/actor-portrait' else 100000
   if not 0<=length<=body_limit:raise ValueError('请求过大')
   a=json.loads(self.rfile.read(length) or '{}');path=urlparse(self.path).path
   if path!='/api/organization/selection-review':DB_REVISION+=1
   if RESTORING.is_set():raise ValueError('恢复中，请稍后操作')
   if path.startswith('/api/discovery/'):
    action=path.rsplit('/',1)[-1]
    if action=='follow':return self.send(DISCOVERY.follow(a.get('kind'),a.get('name')))
    if action=='unfollow':DISCOVERY.unfollow(int(a['id']))
    elif action=='link':DISCOVERY.set_link(int(a['id']),a.get('site'),a.get('url'))
    elif action=='ignore':DISCOVERY.ignore(a.get('key'),a.get('enabled'))
    elif action=='schedule':DISCOVERY.schedule(a.get('enabled'))
    elif action=='refresh':return self.send({'started':DISCOVERY.refresh(int(a.get('id',0)))})
    else:return self.send({},status=404)
    return self.send({'ok':True})
   if path=='/api/runtime/resume':
    SHUTTING_DOWN.clear()
    if not NAS:ORGANIZATION.start()
    REVIEW.cancel.clear();REVIEW.resume()
    for engine in BUILTIN_ENGINES.values():engine.paused.clear();engine.start()
    return self.send({'ok':True})
   if path=='/api/runtime/stop':
    quiesce()
    blockers=stopping_blockers(own_posts=1)
    if blockers:return self.send({'ok':False,'waiting':True,'blockers':blockers})
    primary=getattr(self.server,'primary',self.server)
    self.send({'ok':True,'waiting':False});threading.Thread(target=primary.shutdown,daemon=True).start();return
   if SHUTTING_DOWN.is_set() and path!='/api/task-cancel':raise ValueError('服务正在安全停止，请稍后操作')
   if path.startswith('/api/metadata-repair/'):
    action=path.rsplit('/',1)[-1]
    if action=='preview':return self.send(REPAIR.preview(a.get('snapshot'),a.get('field')))
    if action=='confirm':
     if not isinstance(a.get('digest'),str):raise ValueError('请先预览本批任务')
     return self.send(REPAIR.preview(a.get('snapshot'),a.get('field'),a['digest']))
    if action=='status':return self.send(REPAIR.status(a.get('batch'),a.get('offset',0)))
    if action=='step':return self.send(REPAIR.step(a.get('batch')))
    raise ValueError('无效补资料操作')
   if path=='/api/lan/control':
    if NAS or self.lan_sessions() is not None or not RUNTIME.accepts_host(self.headers.get('Host')):
     return self.send({},status=403)
    viewer=a.get('viewer')
    if viewer is not None:
     roots=viewer.get('roots') if isinstance(viewer,dict) else None
     known={policy['path'] for policy in LIBRARIES.policies()}
     if not isinstance(roots,list) or any(not isinstance(root,str) or root not in known for root in roots):
      raise ValueError('请选择已登记的媒体库')
     if viewer.get('password')==a.get('password'):raise ValueError('请为观看账号设置独立密码')
    if a.get('action')=='stop':LAN.disable()
    elif a.get('action')=='start-managed':
     LAN.start_managed(Handler,primary=self.server,address=a.get('address'),port=a.get('port'),
                       username=a.get('username'),password=a.get('password'),viewer=viewer)
    elif a.get('action')=='start':
     LAN.start(Handler,primary=self.server,address=a.get('address'),port=a.get('port'),certificate=a.get('certificate'),
               private_key=a.get('private_key'),username=a.get('username'),password=a.get('password'),viewer=viewer)
    else:raise ValueError('局域网操作无效')
    return self.send(LAN.status())
   if path.startswith('/api/storage/') and RESTORING.is_set():raise ValueError('恢复中，请稍后操作')
   if NAS:
    if path.startswith('/api/organization/') and path not in ('/api/organization/selection-review','/api/organization/prefer'):
     return self.send({'error':'服务端媒体以只读方式管理，请在写入源文件的本机实例执行整理。'},status=409)
    if path in ('/api/libraries','/api/folder','/api/storage/register','/api/storage/remap-preview','/api/storage/remap'):
     a['path']=str(local_directory(a.get('path',''),[MEDIA_ROOT]))
   if path.startswith('/api/catalog-tags/'):
    action=path.rsplit('/',1)[-1]
    if action not in ('preview','apply','undo-preview','undo'):raise ValueError('未知标签操作')
    return self.send(GOVERNANCE.tags(a,action))
   if path.startswith('/api/actor-governance/'):
    action=path.rsplit('/',1)[-1]
    if action not in ('preview','apply','undo'):raise ValueError('未知演员操作')
    return self.send(GOVERNANCE.actors(a,action))
   if path=='/api/library/collection-cover':
    return self.send(BROWSE.set_collection_cover(a.get('collection'),a.get('video_id')))
   if path.startswith('/api/organization/auto-archive/'):
    action=path.rsplit('/',1)[1]
    with LEASES.hold('archive-rule'):
     args=(a.get('device'),a.get('target'),a.get('layout'))
     if action=='migration-retry' and a.get('confirmed') is True:return self.send(AUTO_ARCHIVE.migrations.retry(a.get('id')))
     if action=='migration-recheck':return self.send(AUTO_ARCHIVE.migrations.recheck(a.get('id')))
     if action=='migration-revise':return self.send(AUTO_ARCHIVE.migrations.revise(a.get('id'),a.get('digest')))
     if action=='migration-dismiss' and a.get('confirmed') is True:return self.send(AUTO_ARCHIVE.migrations.dismiss(a.get('id')))
     if action=='migration-page':return self.send(AUTO_ARCHIVE.migrations.page(a.get('id'),a.get('offset',0)))
     if action=='migration-preview':return self.send(AUTO_ARCHIVE.migrations.preview(*args,a.get('options'),a.get('digest')))
     if action=='migration-approve' and a.get('confirmed') is True:return self.send(AUTO_ARCHIVE.migrations.approve(a.get('id'),a.get('digest')))
     if action=='inspect':return self.send(AUTO_ARCHIVE.previews.start(*args,a.get('options')))
     if action in ('page','cancel'):return self.send(AUTO_ARCHIVE.previews.page(a.get('id'),a.get('state','all'),a.get('offset',0),action=='cancel',a.get('group'),a.get('category')))
     if action=='preview':return self.send(AUTO_ARCHIVE.preview(*args,a.get('options')))
     if action=='enable' and a.get('confirmed') is True:return self.send(AUTO_ARCHIVE.enable(*args,a.get('digest'),a.get('options')))
     if action=='pause':return self.send(AUTO_ARCHIVE.pause(a.get('device')))
     if action=='correct':return self.send(AUTO_ARCHIVE.correct(a.get('device'),a.get('relative'),a.get('code'),a.get('part'),a.get('fields')))
     raise ValueError('请先预览并确认自动复制规则')
   if path=='/api/organization/selection-review':
    return self.send(ORGANIZATION.selection_review(a.get('id'),a.get('digest'),a.get('selected')))
   if path=='/api/organization/prepare':
    selected=ORGANIZATION.selected(a.get('id'),a.get('selected'))
    draft=ORGANIZATION.prepare(a.get('id'),a.get('digest'),selected,a.get('operation','copy'))
    return self.send({'ok':True,'id':draft['id']})
   elif path=='/api/organization/approve':
    if a.get('confirmed') is not True:raise ValueError('请核对并确认本次固定执行计划')
    job=ORGANIZATION.approve(a.get('id'),a.get('digest'));ORGANIZATION.start()
    return self.send({'ok':True,'id':job})
   elif path=='/api/organization/control':
    job=ORGANIZATION.control(a.get('id'),a.get('action'));ORGANIZATION.start()
    return self.send({'ok':True,'state':job['state']})
   elif path=='/api/organization/recovery-roots':
    return self.send({'roots':ORGANIZATION.jobs.verify_recovery_roots(a.get('id'),a.get('replacements'))})
   elif path=='/api/organization/recovery-map-preview':
    return self.send(ORGANIZATION.jobs.recovery_map_preview(a.get('id'),a.get('replacements')))
   elif path=='/api/organization/recovery-map':
    if a.get('confirmed') is not True:raise ValueError('请先核对并确认新的整理根目录')
    return self.send(ORGANIZATION.jobs.confirm_recovery_map(a.get('id'),a.get('replacements'),a.get('digest')))
   elif path=='/api/organization/skip-preview':return self.send(ORGANIZATION.jobs.skip_preview(a.get('id'),a.get('ordinal')))
   elif path=='/api/organization/skip':
    if a.get('confirmed') is not True:raise ValueError('请核对并确认本次跳过范围')
    return self.send({'ok':True,**ORGANIZATION.jobs.skip(a.get('id'),a.get('ordinal'),a.get('digest'))})
   elif path=='/api/organization/archive-preview':
    return self.send({'ok':True,'id':ORGANIZATION.archive.prepare(a.get('id'))['id']})
   elif path=='/api/organization/archive-approve':
    if a.get('confirmed') is not True:raise ValueError('请核对并单独确认源文件归档计划，目标副本将保留')
    job=ORGANIZATION.archive.approve(a.get('id'),a.get('draft'),a.get('digest'));ORGANIZATION.start()
    return self.send({'ok':True,'id':job})
   elif path=='/api/organization/undo-preview':
    return self.send({'ok':True,'id':ORGANIZATION.prepare_inverse(a.get('id'))['id']})
   elif path=='/api/organization/undo-approve':
    if a.get('confirmed') is not True:raise ValueError('请核对并确认本次撤销计划')
    job=ORGANIZATION.approve_inverse(a.get('id'),a.get('digest'));ORGANIZATION.start()
    return self.send({'ok':True,'id':job})
   elif path=='/api/organization/cleanup-preview':return self.send(ORGANIZATION.cleanup.preview(a.get('id')))
   elif path=='/api/organization/cleanup':
    if a.get('confirmed') is not True:raise ValueError('请确认本任务暂存清理范围')
    return self.send(ORGANIZATION.cleanup.clean(a.get('id'),a.get('digest')))
   elif path=='/api/organization/prefer':
    with LEASES.hold('location-choice'):ORGANIZATION.locations.prefer(a.get('id'),a.get('location'))
    return self.send({'ok':True})
   elif path=='/api/library/selection-favorite':
    if a.get('confirmed') is not True:raise ValueError('请先核对所选作品')
    return self.send(BROWSE.favorite_selection(a.get('snapshot'),a.get('keys'),a.get('value')))
   elif path=='/api/library/selection':return self.send(BROWSE.selection(a.get('snapshot',''),a.get('keys'),a.get('offset',0),a.get('limit',100)))
   elif path=='/api/storage/register-preview':
    directory=local_directory(a.get('path',''),[MEDIA_ROOT] if NAS else directory_roots(False))
    return self.send(INVENTORY.registration_preview(str(directory)))
   elif path=='/api/storage/relink':
    return self.send({'state':RELINK.apply(int(a['id']),a['snapshot'],a['relative'])})
   elif path=='/api/storage/register':return self.send({'ok':True,'id':INVENTORY.register(a.get('path'),a.get('alias'),a.get('new_location',False))})
   elif path in ('/api/storage/batch-review','/api/storage/batch-apply'):
    args=(a.get('snapshot'),a.get('selected'),a.get('kind'),a.get('collection',''),a.get('start'))
    if path.endswith('review'):return self.send(ORGANIZATION.backlog.review(*args))
    if a.get('confirmed') is not True:raise ValueError('请先确认批量修正预览')
    return self.send(ORGANIZATION.backlog.apply(*args,a.get('digest')))
   elif path=='/api/storage/batch-undo':
    if a.get('confirmed') is not True:raise ValueError('请确认撤销该批次')
    return self.send(ORGANIZATION.backlog.undo(a.get('id')))
   elif path=='/api/storage/annotate':
    INVENTORY.annotate(a.get('id'),a.get('relative'),a.get('annotation'));return self.send({'ok':True})
   elif path=='/api/storage/remap-preview':return self.send(INVENTORY.remap_preview(a.get('id'),a.get('path')))
   elif path=='/api/storage/remap':
    if a.get('confirmed') is not True or not isinstance(a.get('digest'),str) or not a['digest']:raise ValueError('请先审阅并确认重连范围')
    return self.send({'ok':True,'device':INVENTORY.remap(a.get('id'),a.get('path'),a.get('identity'),a['digest'],a.get('manual_confirmed',False))})
   elif path=='/api/storage/scan':
    device=INVENTORY.device(a.get('id'))
    if NAS:server_media_location(device['root'],MEDIA_ROOT)
    if type(a.get('hashing',False)) is not bool:raise ValueError('哈希开关无效')
    if not LOCK.acquire(False):raise ValueError('扫描资源占用，请等待当前扫描结束')
    try:
     task_key=JOURNAL.start('inventory');SCAN_CANCEL.clear()
     threading.Thread(target=run_inventory,args=(task_key,a.get('id'),a.get('hashing',False)),daemon=True).start()
    except BaseException:LOCK.release();raise
    return self.send({'ok':True,'task_id':task_key})
   elif path=='/api/storage/scan-batch':
    hashing=a.get('hashing',True)
    if type(hashing) is not bool:raise ValueError('哈希开关无效')
    if not LOCK.acquire(False):raise ValueError('已有盘点或扫描正在进行')
    batch=None
    try:
     batch=INVENTORY.new_scan_batch(a.get('ids'))
     SCAN_CANCEL.clear()
     threading.Thread(target=run_inventory_batch,args=(batch,hashing),daemon=True).start()
    except BaseException:
     try:
      if batch:
       batch['state']='interrupted'
       for item in batch['items']:item['state']='interrupted'
       INVENTORY.record_scan_batch(batch)
     finally:LOCK.release()
     raise
    return self.send({'ok':True,'id':batch['id']})
   elif path=='/api/storage/prefer':
    INVENTORY.prefer(a.get('id'),a.get('relative'),a.get('preferred'),a.get('note',''));return self.send({'ok':True})
   elif path=='/api/storage/revise':
    selected=ORGANIZATION.selected(a.get('id'),a.get('selected'))
    revised=INVENTORY.revise_plan(a.get('id'),a.get('digest'),selected,a.get('edits'))
    if a.get('summary') is True:revised={key:revised[key] for key in ('id','digest')}
    return self.send({'ok':True,'plan':revised})
   elif path=='/api/storage/selection':
    return self.send(ORGANIZATION.planner.selection(a.get('snapshot'),a.get('selected')))
   elif path=='/api/storage/query-plan':
    plan=ORGANIZATION.planner.plan(a.get('snapshot'),a.get('selected'),a.get('target',''),a.get('layout','title'),a.get('operation','copy'))
    return self.send({'ok':True,'plan':{key:plan[key] for key in ('id','digest','bytes','source_roots','selection','space')}|{'total':len(plan['entries'])}})
   elif path=='/api/storage/plan':
    plan=INVENTORY.plan(a.get('id'),a.get('target'),a.get('layout','title'),a.get('operation','copy'))
    JOURNAL.observe('plan',plan['id'],'done',{'processed':len(plan['entries']),'total':len(plan['entries']),'phase':'preview_only'})
    return self.send({'ok':True,'plan':plan})
   elif path=='/api/directory-preview':return self.send(DIRECTORY_POLICY.preview(a.get('path')))
   elif path=='/api/collection-rule':
    if RESTORING.is_set():raise ValueError('恢复中，请稍后操作')
    with DB_MUTEX:preview=DIRECTORY_POLICY.set_rule(a.get('path'),a.get('mode'),a.get('digest'))
    return self.send({'ok':True,'preview':preview})
   elif path=='/api/exclusion-preview':
    target=Path(self.video(a['id'])['path']).parent if 'id' in a else a.get('path')
    return self.send(LIBRARIES.exclusion_preview(str(target) if target else ''))
   elif path=='/api/excluded-directories':
    target=Path(self.video(a['id'])['path']).parent if 'id' in a else a.get('path')
    with DB_MUTEX:
     if a.get('enabled',True) and LIBRARIES.exclusion_preview(str(target) if target else '')['digest']!=a.get('digest'):raise ValueError('排除范围已变化，请重新预览确认')
     LIBRARIES.exclude(str(target) if target else '',a.get('enabled',True))
    return self.send({'ok':True,'message':'已更新可见性；恢复后的新增文件需要重扫'})
   elif path=='/api/file-review/automatic':
    REVIEW.set_auto(a.get('enabled'));return self.send({'ok':True})
   elif path=='/api/file-review/automatic-mark':
    REVIEW.review_automatic(a.get('ids'),a.get('code'),a.get('decision'),finding=a.get('finding'),generation=a.get('generation'));return self.send({'ok':True})
   elif path=='/api/file-review/mark':
    REVIEW.mark(a.get('ids'),a.get('flag'),a.get('enabled',True),a.get('decision'),a.get('note'));return self.send({'ok':True})
   elif path=='/api/file-review/check':
    if RESTORING.is_set():raise ValueError('恢复中，请稍后检查')
    REVIEW.enqueue(a.get('ids'),a.get('mode','quick'));return self.send({'ok':True})
   elif path=='/api/file-review/target':
    REVIEW.target(a.get('height'));return self.send({'ok':True})
   elif path=='/api/file-review/cancel':
    REVIEW.set_auto(False);REVIEW.stop();return self.send({'ok':True})
   elif path=='/api/file-review/resume':
    REVIEW.resume();return self.send({'ok':True})
   elif path=='/api/scrape/recommended':
    cfg=config();cfg.update(scrape_sources=list(RECOMMENDED),scrape_strategy='auto')
    (DATA/'settings.json').write_text(json.dumps(cfg,ensure_ascii=False,indent=2),'utf-8')
    return self.send({'ok':True})
   elif path=='/api/scrape/refill':return self.send(start_metadata_refill())
   elif path=='/api/scrape-sites/login':
    if NAS or self.lan_sessions() is not None or self.client_address[0] not in ('127.0.0.1','::1'):return self.send({},status=403)
    if a.get('source')!='javdb':raise ValueError('此站点不支持浏览器登录')
    if a.get('disable') is True:SITE_SESSION.disable()
    else:
     if config().get('scrape_site_config',{}).get('javdb',{}).get('base_url','').rstrip('/') not in ('','https://javdb.com'):raise ValueError('请先恢复 JavDB 默认站点地址')
     SITE_SESSION.login(config().get('scrape_proxy',''))
    return self.send({'ok':True})
   elif path=='/api/scrape-sites':
    source=a.get('source')
    if source not in NATIVE_SOURCES:raise ValueError('未知内置来源')
    cfg=config();defaults=transport_defaults(cfg)
    timeout=a.get('timeout',defaults['timeout']);retries=a.get('retries',defaults['retries']);base=str(a.get('base_url','')).strip().rstrip('/');cookie=a.get('cookie','')
    if type(timeout) is not int or not 5<=timeout<=60 or type(retries) is not int or not 0<=retries<=2:raise ValueError('超时应为 5–60 秒，重试为 0–2 次')
    if base:
     parsed=urlparse(base)
     if parsed.scheme!='https' or not parsed.hostname or parsed.username or parsed.query or parsed.fragment:raise ValueError('来源地址必须为无凭据的 HTTPS 地址')
    if not isinstance(cookie,str) or len(cookie)>16000 or '\n' in cookie or '\r' in cookie or not cookie.isascii():raise ValueError('Cookie 格式无效')
    options=cfg.setdefault('scrape_site_config',{}).setdefault(source,{})
    if source=='theporndb':
     if base and base.rstrip('/')!='https://theporndb.net/graphql':raise ValueError('ThePornDB 使用官方 API 地址')
     api_token=a.get('api_token','')
     if not isinstance(api_token,str) or len(api_token)>4096 or not api_token.isascii() or any(ch.isspace() for ch in api_token):raise ValueError('API Token 格式无效')
     if api_token:options['api_token']=api_token
     if a.get('clear_api_token'):options.pop('api_token',None)
    options.update(base_url=base,timeout=timeout,retries=retries)
    if cookie:options['cookie']=cookie
    if a.get('clear_cookie'):options.pop('cookie',None)
    (DATA/'settings.json').write_text(json.dumps(cfg,ensure_ascii=False,indent=2),'utf-8');return self.send({'ok':True})
   elif path=='/api/cover-retry':
    row=self.video(a['id'])
    if row['missing'] or not LIBRARIES.filter_rows([row]):raise ValueError('作品不在当前媒体库，或文件离线')
    return self.send(replenish_cover(row))
   elif path=='/api/artwork-retry':
    row=self.video(a['id'])
    if not LIBRARIES.filter_rows([row]):raise ValueError('作品不存在或已排除')
    if a.get('failed_only') is not True:
     try:snapshot=json.loads(row['amane_snapshot'] or '{}')
     except ValueError:snapshot={}
     ARTWORK.queue(row['id'],snapshot,snapshot.get('_velvet_engine',config().get('scrape_engine','external')))
    ARTWORK.retry(row['id'])
    if not AMANE_LOCK.locked():SYNC_CANCEL.clear()
    threading.Thread(target=ARTWORK.process,args=(SYNC_CANCEL,),kwargs={'video_id':row['id']},daemon=True).start();return self.send({'ok':True})
   elif path=='/api/actor-portrait':
    name=a.get('name')
    if not isinstance(name,str) or not any(p['name']==name for p in actor_library()):
     raise ValueError('请选择当前演员库中的演员')
    if 'pixels' not in a:raise ValueError('缺少裁剪图像')
    return self.send({'revision':PORTRAITS.save(name,a['pixels'],a.get('expected'))})
   elif path=='/api/actors-sync':
    names=a.get('names');known={p['name']:p for p in actor_library()}
    if not isinstance(names,list) or any(not isinstance(n,str) or n not in known for n in names):raise ValueError('只能同步当前演员库中的演员')
    if a.get('retry_network') is True:names=[n for n in names if known[n]['portrait_state']=='network' and not known[n]['portrait']]
    return self.send({'ok':True,'started':bool(names) and PEOPLE.start(names,bool(a.get('force')))})
   elif path=='/api/category-favorite':
    CATEGORIES.favorite(a.get('kind'),a.get('name'),a.get('favorite'));return self.send({'ok':True})
   elif path=='/api/network/check':return self.send({'ok':True,'started':NETWORK.start(a.get('source_ids'))})
   elif path=='/api/libraries':
    library_path=LIBRARIES.save(a)
    if a.get('scan'):threading.Thread(target=scan,kwargs={'folder_path':library_path},daemon=True).start()
    return self.send({'ok':True})
   elif path=='/api/library-scan':
    library_path=str(Path(a['path']).resolve())
    if library_path not in [p['path'] for p in LIBRARIES.policies()]:raise ValueError('媒体库不存在')
    if LOCK.locked():return self.send({'ok':True,'busy':True})
    threading.Thread(target=scan,kwargs={'folder_path':library_path},daemon=True).start()
    return self.send({'ok':True})
   elif path=='/api/scraping-options':
    sources=a.get('sources');priority=a.get('field_priority',{})
    if not isinstance(sources,list) or not sources or len(sources)>len(NATIVE_SOURCES) or any(not isinstance(s,str) or s not in NATIVE_SOURCES for s in sources) or len(set(sources))!=len(sources):raise ValueError('请选择至少一个有效内置来源')
    allowed={'title','actors','tags','studio','release','plot','poster_urls','thumb_urls','runtime','series','directors','publisher'}
    if not isinstance(priority,dict) or any(k not in allowed or not isinstance(v,list) or len(v)>len(NATIVE_SOURCES) or any(s not in sources for s in v) for k,v in priority.items()):raise ValueError('字段优先级应为字段到已启用来源列表的对象')
    cfg=config();cfg.update(scrape_sources=sources,scrape_field_priority=priority,scrape_strategy='custom')
    (DATA/'settings.json').write_text(json.dumps(cfg,ensure_ascii=False,indent=2),'utf-8')
    return self.send({'ok':True})
   elif path=='/api/pick-folder':
    return self.send({'path':choose_folder()})
   elif path=='/api/folder':
    raw=a.get('path')
    if not isinstance(raw,str) or not raw.strip():raise ValueError('请输入目录完整路径')
    p=Path(raw).expanduser().resolve()
    if not p.is_dir():raise ValueError('目录不存在')
    if any(p==Path(policy['path']) for policy in LIBRARIES.policies()):
     return self.send({'error':'该目录已经导入。如有新增文件，请使用「扫描」。'},status=409)
    if LOCK.locked():return self.send({'error':'有扫描正在进行，请稍后重试导入。'},status=409)
    with os.scandir(p) as contents:next(contents,None)
    if a.get('preview') is True:return self.send({'path':str(p),'operation':'scan'})
    LIBRARIES.save({'path':str(p)})
    threading.Thread(target=scan,daemon=True).start()
   elif path=='/api/remove-folder':
    LIBRARIES.remove(a['path'])
   elif path=='/api/scan':
    if LOCK.locked():return self.send({'ok':True,'busy':True})
    threading.Thread(target=scan,args=(bool(a.get('force')),),daemon=True).start()
   elif path=='/api/settings':
    cfg=config();cfg.update({k:a[k] for k in DEFAULT if k in a and k in {'interval','online','provider'}})
    if a.get('api_key'):cfg['api_key']=a['api_key']
    cfg['interval']=max(30,min(86400,int(cfg['interval'])))
    if cfg['provider'] and (not cfg['provider'].startswith('https://') or '{code}' not in cfg['provider']):raise ValueError('接口需为包含 {code} 的 HTTPS 地址')
    (DATA/'settings.json').write_text(json.dumps(cfg,ensure_ascii=False,indent=2),'utf-8')
   elif path=='/api/movie-flag':
    field=a.get('field');value=a.get('value')
    if field not in ('favorite','watched') or value not in (0,1):raise ValueError('状态参数无效')
    movie=next((m for m in CORE.hierarchy() if any(p['id']==int(a['id']) for v in m['_versions'] for p in v['_parts'])),None)
    if not movie:raise ValueError('影片不存在')
    versions=movie['_versions'] if field=='favorite' else [v for v in movie['_versions'] if any(p['id']==int(a['id']) for p in v['_parts'])]
    ids=[p['id'] for v in versions for p in v['_parts']]
    with db() as c:
     for vid in ids:
      c.execute('UPDATE videos SET '+field+'=?'+(',position=0' if field=='watched' and value==0 else '')+' WHERE id=?',(int(value),vid))
   elif path=='/api/relationships':
    CORE.relation(a.get('changes'));return self.send({'ok':True})
   elif path=='/api/relationships-reset':CORE.reset(a['ids'])
   elif path=='/api/relationships-undo':CORE.undo()
   elif path=='/api/preferred-version':CORE.prefer(a['id'])
   elif path=='/api/task-cancel':
    kind=a.get('kind')
    if kind=='scan':SCAN_CANCEL.set()
    elif kind in ('sync','images'):SYNC_CANCEL.set()
    elif kind=='duplicates':DUP_CANCEL.set()
    elif kind=='scrape':
     with db() as c:job=c.execute('SELECT * FROM scrape_jobs WHERE id=?',(int(a['id']),)).fetchone()
     if not job:raise ValueError('任务不存在')
     if job['engine']!=config().get('scrape_engine','external'):raise ValueError('任务来源未确认或已切换，不能向当前引擎发送取消')
     if job['remote_id'] is None:raise ValueError('正在提交，尚未获得远程任务编号，请稍后取消')
     amane_request('tasks/batch',{'action':'cancel','task_ids':[job['remote_id']]})
     with db() as c:c.execute("UPDATE scrape_jobs SET status='cancelling' WHERE id=?",(job['id'],))
     poll_scrapes()
    else:raise ValueError('未知任务类型')
   elif path=='/api/backup':return self.send({'ok':True,'name':CORE.backup()})
   elif path=='/api/backup-validate':
    BACKUP_MAINTENANCE.verify(a['name']);return self.send({'ok':True})
   elif path=='/api/backup-cleanup-preview':
    return self.send(BACKUP_MAINTENANCE.cleanup_preview(a.get('keep'),a.get('limit_mb')))
   elif path=='/api/backup-cleanup':
    return self.send(BACKUP_MAINTENANCE.cleanup(a.get('keep'),a.get('limit_mb'),a.get('digest')))
   elif path in ('/api/restore','/api/restore-preview'):
    preview=path=='/api/restore-preview'
    if ARTWORK.status['running']:raise ValueError('请等待剧照下载完成后再恢复备份')
    if PEOPLE.state['running']:raise ValueError('请等待演员资料与头像同步完成后再恢复备份')
    if any(engine.worker_lock.locked() for engine in BUILTIN_ENGINES.values()):raise ValueError('请等待内置刮削任务停止后再恢复备份')
    if not preview and a.get('confirm')!=a.get('name'):raise ValueError('请明确确认恢复的备份名称')
    locks=[LOCK,AMANE_LOCK,DUP_LOCK,RETRY_BATCHES.worker,SUBMIT_LOCK,POLL_LOCK,ARTWORK.lock,REVIEW.lock,DISCOVERY.lock];acquired=[]
    organization_was_running=bool(ORGANIZATION.thread and ORGANIZATION.thread.is_alive())
    with POST_LEASE:
     if ACTIVE_POSTS>1:raise ValueError('其它修改请求运行中，请稍后恢复')
     RESTORING.set()
    try:
     ORGANIZATION.stop()
     if ORGANIZATION.thread:ORGANIZATION.thread.join(3)
     if ORGANIZATION.thread and ORGANIZATION.thread.is_alive():raise ValueError('整理服务正在停止，请稍后重试')
     for lock in locks:
      if not lock.acquire(False):raise ValueError('后台任务运行中，请先暂停自动刮削并取消扫描/同步后重试')
      acquired.append(lock)
     with db() as c:
      if c.execute("SELECT COUNT(*) FROM scrape_jobs WHERE status IN ('queued','running','submitting','cancelling')").fetchone()[0]:raise ValueError('仍有刮削任务，请先在任务中心取消并等待结束后恢复')
     with DB_MUTEX:
      if preview:
       report=CORE.preview_restore(a['name'])
       result={key:report[key] for key in ('id','digest','ready','backup')}
       result.update(problems=report['problems'][:50],problem_count=len(report['problems']),verified_count=len(report['files']),retained_count=len(report['retained_files']),retained_files=[{'path':item['path']} for item in report['retained_files'][:50]])
      else:
       rollback=CORE.restore(a['name'],a.get('reconciliation'));ensure_manual_card_flags();ensure_scrape_job_indexes();REVIEW.ensure(recover=True);ARTWORK.ensure(recover=True);DIRECTORY_POLICY.ensure();JOURNAL.ensure();JOURNAL.recover();INVENTORY.ensure();LEASES.ensure();LEASES.recover();ORGANIZATION.__init__(db,INVENTORY);AUTO_ARCHIVE.ensure(restored=True);INVENTORY_QUERY.__init__(INVENTORY);BROWSE.__init__(db,CORE,LIBRARIES,DIRECTORY_POLICY,library_config,project=projection_presentation,write_guard=DB_MUTEX);MOVIE_DETAILS.__init__(BROWSE,REVIEW);DISCOVERY.ensure();ORGANIZATION.locations.migrate();ORGANIZATION.jobs.recover()
       RETRY_BATCHES.ensure()
       with db() as c:
        c.execute("UPDATE scrape_retry_batches SET state='review',uncertain=uncertain+inflight,cursor=cursor+inflight,inflight=0,stop=1 WHERE state IN ('queued','sending')")
        if 'engine' not in {r[1] for r in c.execute('PRAGMA table_info(scrape_jobs)')}:c.execute("ALTER TABLE scrape_jobs ADD COLUMN engine TEXT DEFAULT ''")
    finally:
     for lock in reversed(acquired):lock.release()
     RESTORING.clear()
     if organization_was_running and not SHUTTING_DOWN.is_set():ORGANIZATION.start()
    return respond(dict(ok=True,**result) if preview else {'ok':True,'rollback':rollback})
   elif path=='/api/field-apply':
    row=self.video(a['id']);snapshot=json.loads(row['amane_snapshot'] or '{}');field=a['field'];values={'title':snapshot.get('title'),'code':snapshot.get('number'),'actors':', '.join(snapshot.get('actors') or []),'studio':snapshot.get('studio'),'date':snapshot.get('release'),'plot':snapshot.get('plot')}
    if field not in values or not values[field]:raise ValueError('来源未返回此字段')
    locks=set(json.loads(row['locked_fields'] or '[]'));locks.discard(field)
    with db() as c:c.execute('UPDATE videos SET '+field+'=?,locked_fields=?,manual=0 WHERE id=?',(values[field],json.dumps(sorted(locks)),row['id']))
   elif path=='/api/field-lock':
    row=self.video(a['id']);field=a['field']
    if field not in ('title','code','actors','studio','date','plot'):raise ValueError('字段无效')
    locks=set(json.loads(row['locked_fields'] or '[]'))
    if a.get('locked'):locks.add(field)
    else:locks.discard(field)
    with db() as c:c.execute('UPDATE videos SET locked_fields=?,manual=0 WHERE id=?',(json.dumps(sorted(locks)),row['id']))
   elif path=='/api/actor-edit':
    name=str(a.get('name','')).strip()
    if not name or len(name)>200:raise ValueError('演员名称无效')
    with db() as c:
     name=actor_state(c)['aliases'].get(name,name)
     old=c.execute('SELECT * FROM actor_preferences WHERE name=?',(name,)).fetchone()
     rating=a.get('rating',old['rating'] if old else 0);favorite=a.get('favorite',old['favorite'] if old else 0)
     if type(rating) is not int or not 0<=rating<=5:raise ValueError('评分范围为 0–5 星')
     if favorite not in (0,1,False,True):raise ValueError('收藏状态无效')
     c.execute('INSERT INTO actor_preferences VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET rating=excluded.rating,favorite=excluded.favorite',(name,rating,int(favorite)))
   elif path=='/api/auto-scrape':
    cfg=config();cfg['auto_scrape']=bool(a['enabled']);(DATA/'settings.json').write_text(json.dumps(cfg,ensure_ascii=False,indent=2),'utf-8');AUTO_STATUS['enabled']=cfg['auto_scrape']
   elif path=='/api/duplicates-scan':
    threading.Thread(target=detect_duplicates,daemon=True).start()
   elif path=='/api/duplicates-choice':
    group=next((g for g in duplicate_groups() if g['key']==a['key']),None)
    if not group:raise ValueError('重复分组已变化，请刷新')
    preferred=a.get('preferred_id')
    if preferred is not None and preferred not in [v['id'] for v in group['videos']]:raise ValueError('保留项必须属于该组')
    with db() as c:
     if preferred is None:c.execute('DELETE FROM duplicate_choices WHERE group_key=?',(a['key'],))
     else:
      before={}
      for video in group['videos']:
       link=c.execute('SELECT movie_key FROM media_links WHERE video_id=?',(video['id'],)).fetchone()
       if link:
        pref=c.execute('SELECT * FROM movie_preferences WHERE movie_key=?',(link[0],)).fetchone();before[link[0]]=dict(pref) if pref else None
      c.execute('INSERT OR IGNORE INTO duplicate_preference_history VALUES(?,?)',(a['key'],json.dumps(before)))
      c.execute('INSERT INTO duplicate_choices VALUES(?,?) ON CONFLICT(group_key) DO UPDATE SET preferred_id=excluded.preferred_id',(a['key'],preferred))
    if preferred is not None:CORE.prefer(preferred)
    else:
     with db() as c:
      saved=c.execute('SELECT payload FROM duplicate_preference_history WHERE group_key=?',(a['key'],)).fetchone()
      if saved:
       for movie_key,pref in json.loads(saved[0]).items():
        c.execute('DELETE FROM movie_preferences WHERE movie_key=?',(movie_key,))
        if pref:c.execute('INSERT INTO movie_preferences(movie_key,version_key,preferred_id) VALUES(?,?,?)',(pref['movie_key'],pref['version_key'],pref.get('preferred_id')))
       c.execute('DELETE FROM duplicate_preference_history WHERE group_key=?',(a['key'],))
      else:
       for video in group['videos']:
        link=c.execute('SELECT movie_key FROM media_links WHERE video_id=?',(video['id'],)).fetchone()
        if link:c.execute('DELETE FROM movie_preferences WHERE movie_key=?',(link[0],))
   elif path=='/api/amane-submit':
    return self.send(submit_scrapes(a.get('ids')))
   elif path=='/api/scrape-retry-batch' and a.get('confirmed') is True:
    return self.send(RETRY_BATCHES.create(a.get('job_ids')))
   elif path=='/api/scrape-retry-stop':
    return self.send(RETRY_BATCHES.stop(a.get('id')))
   elif path=='/api/amane-retry-filter-preview':
    return self.send(review_filtered_scrape_retry(a.get('reason',''),a.get('explain') is True))
   elif path=='/api/amane-retry-preview':
    return self.send(review_scrape_retry(a.get('job_ids'),a.get('explain') is True))
   elif path=='/api/amane-retry':
    return self.send(retry_scrape_jobs(a.get('job_ids'),a.get('reviewed') is True))
   elif path=='/api/scrape-reconcile':
    with db() as c:
     cursor=c.execute("""UPDATE scrape_jobs SET status='submitting' WHERE id=? AND status='failed' AND remote_id IS NULL AND retry_kind!='not_submitted'
        AND engine=? AND id=(SELECT MAX(s.id) FROM scrape_jobs s WHERE s.code=scrape_jobs.code)""",(int(a['id']),config().get('scrape_engine','external')))
     if not cursor.rowcount:raise ValueError('当前任务不能对账，请刷新')
    poll_scrapes();return self.send({'ok':True})
   elif path=='/api/amane-poll':
    poll_scrapes();return self.send({'ok':True})
   elif path=='/api/unlock':
    with db() as c:c.execute('UPDATE videos SET locked_fields=?,manual=0 WHERE id=?',('[]',int(a['id'])))
   elif path=='/api/amane-settings':
    cfg=config()
    if a.get('engine','builtin')!='builtin':raise ValueError('当前版本使用 Velvet 内置刮削')
    proxy=str(a.get('proxy',cfg.get('scrape_proxy',''))).strip()
    if proxy:
     proxy_url=urlparse(proxy)
     if proxy_url.scheme not in ('http','https') or not proxy_url.hostname or proxy_url.username:raise ValueError('请填写无用户名密码的 HTTP 代理地址')
    cfg['scrape_proxy']=proxy
    aliases=a.get('aliases',GOVERNANCE.tag_config()['aliases'])
    if not isinstance(aliases,dict) or not all(isinstance(k,str) and isinstance(v,str) for k,v in aliases.items()):raise ValueError('别名应为 JSON 对象')
    cfg['tag_aliases']=aliases
    with db() as c:
     saved=catalog_record(c,'tag_governance',None)
     if saved is not None and saved['aliases']!=aliases:
      save_record(c,'tag_governance',saved|{'aliases':aliases})
      save_record(c,'tag_governance_undo',None)
    (DATA/'settings.json').write_text(json.dumps(cfg,ensure_ascii=False,indent=2),'utf-8');retag_all()
   elif path=='/api/amane-sync':
    if AMANE_LOCK.locked():return self.send({'ok':True,'busy':True,'count':AMANE_STATUS['synced']})
    return self.send({'ok':True,'count':sync_amane()})
   elif path=='/api/retag':
    return self.send({'ok':True,'count':retag_all()})
   elif path=='/api/tag-rules':
    rules=a.get('rules',[])
    if not isinstance(rules,list) or len(rules)>100:raise ValueError('最多 100 条规则')
    for rule in rules:
     if not isinstance(rule,dict) or not isinstance(rule.get('tag'),str) or not isinstance(rule.get('keywords'),list) or not all(isinstance(k,str) for k in rule['keywords']):raise ValueError('规则格式应为 tag 与 keywords 数组')
    (DATA/'tag_rules.json').write_text(json.dumps(rules,ensure_ascii=False,indent=2),'utf-8')
    with db() as c:
     saved=catalog_record(c,'tag_governance',None)
     if saved is not None and saved['rules']!=rules:
      save_record(c,'tag_governance',saved|{'rules':rules})
      save_record(c,'tag_governance_undo',None)
    return self.send({'ok':True,'count':retag_all()})
   elif path=='/api/edit':
    allowed={'title','tags','category_tags','actors','studio','code','plot','date','favorite','watched','rating','censor_override','domestic','amateur'};updates={k:v for k,v in a.items() if k in allowed}
    for flag in ('domestic','amateur'):
     if flag in updates and (type(updates[flag]) is not int or updates[flag] not in (-1,0,1)):raise ValueError('标记必须为自动、显示或隐藏')
    if 'censor_override' in updates and updates['censor_override'] not in ('auto','censored','uncensored','unknown'):raise ValueError('有码/无码标记无效')
    if 'category_tags' in updates and (not isinstance(updates['category_tags'],str) or len(updates['category_tags'])>10000 or 'tags' in updates):raise ValueError('类别标签无效')
    expected=a.get('expected')
    if 'expected' in a and (not isinstance(expected,dict) or set(expected)!=set(updates) or any(not isinstance(value,str) for value in expected.values())):
     raise ValueError('编辑基线无效，请重新打开详情')
    with db() as c:
     c.execute('BEGIN IMMEDIATE')
     old=c.execute('SELECT * FROM videos WHERE id=?',(int(a['id']),)).fetchone()
     if not old:raise ValueError('视频不存在')
     if expected is not None:
      defaults={'rating':0,'domestic':0,'amateur':0,'censor_override':'auto'}
      for field,value in expected.items():
       current=category_tags(dict(old)) if field=='category_tags' else old[field]
       if current is None:current=defaults.get(field,'')
       if field=='censor_override' and not current:current='auto'
       if str(current)!=value:
        raise LibraryQueryChanged('正在编辑的字段已在后台或其他页面更新，当前草稿保留。请核对最新资料后再保存。')
     locked=set(json.loads(old['locked_fields'] or '[]'))
     if old['manual'] and not locked:locked.update(['title','code','actors','studio','date','plot'])
     locked.update(k for k,v in updates.items() if k in {'title','code','actors','studio','date','plot','tags'} and str(v)!=str(old[k]))
     if 'category_tags' in updates:
      updates['tags']=category_tags({'tags':updates.pop('category_tags')})
      locked.update(('tags','category_tags'))
     updates['locked_fields']=json.dumps(sorted(locked));updates['manual']=0
     if 'code' in updates and updates['code']!=old['code']:
      updates.update(amane_id=0,source_tags='',amane_snapshot='{}',source='filename',poster_origin='',cover_origin='')
      (DATA/f"{old['id']}-poster.jpg").unlink(missing_ok=True)
      (DATA/f"{old['id']}-cover.jpg").unlink(missing_ok=True)
     tags,reasons=classify(dict(old)|updates);updates.update(auto_tags=tags,tag_reasons=reasons)
     c.execute('UPDATE videos SET '+','.join(k+'=?' for k in updates)+' WHERE id=?',[*updates.values(),int(a['id'])])
   elif path=='/api/playback-history':
    ident=a.get('id');action=a.get('action')
    if type(ident) is not int or not 0<ident<2**63 or action not in ('hide','reset'):
     raise ValueError('观看记录操作无效')
    BROWSE.refresh()
    with db() as c:
     field='history_hidden=1' if action=='hide' else 'position=0'
     changed=c.execute('UPDATE videos SET '+field+' WHERE id=? AND missing=0 AND EXISTS(SELECT 1 FROM browse_projection WHERE video_id=? AND visible=1)',(ident,ident)).rowcount
     if not changed:raise ValueError('该分段已不在当前片库')
   elif path=='/api/progress':
    position=max(0,float(a['position']));ended=bool(a.get('ended'))
    played=position>0 or ended
    with db() as c:
     c.execute('UPDATE videos SET position=?,watched=CASE WHEN ? THEN 1 ELSE watched END,last_played_at=CASE WHEN ? THEN MAX(last_played_at,?) ELSE last_played_at END,history_hidden=CASE WHEN ? THEN 0 ELSE history_hidden END WHERE id=?',
               (position,ended,played,time.time(),played,int(a['id'])))
   elif path=='/api/play':
    if NAS:raise ValueError('NAS 模式请使用浏览器播放，或通过 SMB 在电脑播放器打开原文件')
    row=self.video(a['id'])
    if not Path(row['path']).is_file():raise ValueError('文件不存在或磁盘未连接')
    launch(row['path'])
   elif path=='/api/reveal':
    if NAS:raise ValueError('NAS 模式下请通过 SMB 访问媒体目录')
    launch(str(Path(self.video(a['id'])['path']).parent))
   elif path=='/api/forget':
    with db() as c:c.execute('DELETE FROM videos WHERE id=?',(int(a['id']),))
   else:return self.send({},status=404)
   self.send({'ok':True})
  except (ResourceBusy,InventoryQueryChanged,LibraryQueryChanged) as e:return respond({'error':str(e)},status=409)
  except Exception as e:return respond({'error':str(e)},status=400)
def task_resources():
 cfg=config()
 with db() as c:
  queued_images=c.execute("SELECT COUNT(*) FROM artwork_jobs WHERE active=1 AND status='queued'").fetchone()[0]
  queued_reviews=c.execute("SELECT COUNT(*) FROM file_reviews WHERE status='queued'").fetchone()[0]
 reasons=[]
 if SHUTTING_DOWN.is_set():reasons.append('service_draining')
 if LOCK.locked():reasons.append('scan_resource_busy')
 if any(row['mode']=='write' for row in LEASES.active()):reasons.append('media_resource_busy')
 if any(not Path(policy['path']).is_dir() for policy in LIBRARIES.policies()):reasons.append('library_offline')
 if not cfg.get('auto_scrape'):reasons.append('automatic_scrape_paused')
 if not binary('ffprobe'):reasons.append('ffprobe_missing')
 if not REVIEW.auto_settings().get('available'):reasons.append('ocr_dependency_missing')
 return {'reasons':reasons,'images_queued':queued_images,'reviews_queued':queued_reviews,
         'limits':{'metadata_workers':1,'image_batch':24,'image_batch_seconds':45,'review_workers':1,'automatic_review_queue':1},
         'engines':[engine.resource_summary() for engine in BUILTIN_ENGINES.values()]}


def video_included(vid):
 with db() as c:row=c.execute('SELECT * FROM videos WHERE id=?',(vid,)).fetchone()
 return bool(row and LIBRARIES.filter_rows([dict(row)]))

def inventory_metadata(path):
 try:
  shared=path.parent/'movie.nfo'
  use_shared=shared.is_file() and not path.with_suffix('.nfo').is_file() and sum(p.suffix.lower() in {'.mp4','.mkv','.avi','.mov','.wmv','.m4v','.ts','.webm','.mpeg','.mpg','.flv'} for p in path.parent.iterdir())==1
  local=read_metadata(path,shared if use_shared else None,archive=True)
 except Exception as error:local={'title':fallback_title(path),'code':identify_path(path),'source':'filename','metadata_warning':type(error).__name__}
 candidates={'filename':path.stem,'directory':path.parent.name,'nfo':local.get('title') if local.get('source')=='nfo' else None}
 with db() as c:row=c.execute('SELECT * FROM videos WHERE path=?',(str(path),)).fetchone()
 if row:
  metadata={key:row[key] for key in ('title','code','width','height','duration','codec','source','locked_fields')}
  if local.get('original_title'):metadata['original_title']=local['original_title']
  candidates['existing_metadata']=row['title'];metadata['candidates']=candidates
  metadata['issues']=REVIEW.snapshot([dict(row)])['files'].get(row['id'],{}).get('issues',[])
  return metadata
 metadata=dict(local,candidates=candidates);probe=binary('ffprobe')
 if probe:
  result=run([probe,'-v','error','-show_format','-show_streams','-of','json',str(path)],45)
  if result.returncode:metadata['issues']=[{'code':'probe_error','label':'无法解析，需复核'}]
  else:
   info=json.loads(result.stdout);stream=next((s for s in info.get('streams',[]) if s.get('codec_type')=='video'),{})
   metadata.update(width=stream.get('width',0),height=stream.get('height',0),codec=stream.get('codec_name',''),duration=float(info.get('format',{}).get('duration') or 0))
 return metadata

def run_inventory(task_key,device_id,hashing):
 try:
  with LEASES.hold('inventory'):
   return run_inventory_leased(task_key,device_id,hashing)
 except ResourceBusy:JOURNAL.observe('inventory',task_key,'waiting',{'reason':'media_resource_busy'})
 finally:LOCK.release()

def run_inventory_leased(task_key,device_id,hashing):
 try:
  progress=lambda **counts:JOURNAL.observe('inventory',task_key,'running',{**counts,'phase':'hashing' if hashing else 'metadata','cancellable':True})
  result=INVENTORY.scan(device_id,SCAN_CANCEL.is_set,progress,hashing)
  JOURNAL.observe('inventory',task_key,result['state'],{'processed':result['processed'],'failed':result['failed'],'bytes_processed':result['bytes_processed']})
 except Exception as error:JOURNAL.observe('inventory',task_key,'failed',{'reason':type(error).__name__})

def run_inventory_batch(batch,hashing=True):
 items=batch['items'];total=len(items)
 def save():
  INVENTORY.record_scan_batch(batch)
  JOURNAL.observe('inventory',batch['id'],batch['state'],{
   'phase':'batch','total':total,'processed':sum(item['state'] in ('done','partial') for item in items),
   'failed':sum(item['state'] in ('failed','offline') for item in items),'cancellable':batch['state']=='running'})
 def progress(item,**counts):
  item.update(counts);INVENTORY.record_scan_batch(batch)
 try:
  with LEASES.hold('inventory'):
   save()
   for item in items:
    if SCAN_CANCEL.is_set():break
    device=INVENTORY.devices(item['device'])[0]
    if not device['online']:
     item.update(state='offline',reason=device['status']);save();continue
    try:
     if NAS:server_media_location(device['root'],MEDIA_ROOT)
     item['state']='running';save()
     result=INVENTORY.scan(item['device'],SCAN_CANCEL.is_set,lambda **counts:progress(item,**counts),hashing=hashing)
     item.update(result)
    except (OSError,ValueError) as error:
     item.update(state='failed',reason=type(error).__name__)
    save()
   if SCAN_CANCEL.is_set():
    batch['state']='cancelled'
    for item in items:
     if item['state']=='queued':item['state']='cancelled'
   else:
    batch['state']='done' if all(item['state']=='done' for item in items) else 'partial'
 except ResourceBusy:
  batch['state']='failed'
  for item in items:item.update(state='failed',reason='media_resource_busy')
 except BaseException:
  batch['state']='interrupted'
  for item in items:
   if item['state'] in ('queued','running'):item['state']='interrupted'
  raise
 finally:
  try:save()
  finally:LOCK.release()

def quiesce():
 SHUTTING_DOWN.set();ORGANIZATION.stop();SCAN_CANCEL.set();SYNC_CANCEL.set();DUP_CANCEL.set();REVIEW.cancel.set()
 for engine in BUILTIN_ENGINES.values():engine.paused.set()

def stopping_blockers(own_posts=0):
 blockers=[]
 if ACTIVE_POSTS>own_posts:blockers.append('request')
 if ORGANIZATION.thread and ORGANIZATION.thread.is_alive():blockers.append('organization')
 if RESTORING.is_set():blockers.append('restore')
 for kind,lock in (('artwork',ARTWORK.lock),('scan',LOCK),('scrape',AMANE_LOCK),
                   ('submit',RETRY_BATCHES.worker),('duplicates',DUP_LOCK),('submit',SUBMIT_LOCK),('quality',REVIEW.lock),('discovery',DISCOVERY.lock)):
  if lock.locked():blockers.append(kind)
 if PEOPLE.state.get('running'):blockers.append('people')
 if any(engine.worker_lock.locked() for engine in BUILTIN_ENGINES.values()):blockers.append('metadata')
 if blockers:return blockers
 if not POLL_LOCK.acquire(False):return ['scrape']
 try:
  if not SHUTTING_DOWN.is_set():return ['not_draining']
  # The poll worker cannot hold this process-owned lease while the lock is ours.
  LEASES.release(POLL_OWNER)
  REVIEW.retry_idle_releases()
  kinds={row['kind'] for row in LEASES.active()}-{'organize-reconcile'}
  supported={'playback','scan','backup','restore','review','inventory','scrape-poll','organize'}
  return sorted((kinds & supported)|({'resource'} if kinds-supported else set()))
 except sqlite3.OperationalError:
  return ['database_busy']
 finally:POLL_LOCK.release()

def stopping_busy(own_posts=0):
 return bool(stopping_blockers(own_posts))

def stop_on_signal(server):
 quiesce()
 while stopping_busy():time.sleep(.25)
 server.shutdown()

class LocalServer(ThreadingHTTPServer):
 allow_reuse_address=os.name!='nt'
 # Keep the browser's parallel asset requests queued while the service starts.
 request_queue_size=32
 def server_bind(self):
  if os.name=='nt':self.socket.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
  super().server_bind()

if __name__=='__main__':
 try:server=LocalServer((BIND,RUNTIME.port),Handler)
 except OSError as error:raise SystemExit('服务端口不可用，请检查已有实例或使用 --port；系统错误码 '+str(error.errno)) from None
 ORGANIZATION.locations.migrate();ORGANIZATION.jobs.recover()
 JOURNAL.recover()
 JOURNAL.reconcile_sources(uncertain_remote=True)
 RETRY_BATCHES.recover()
 REVIEW.resume()
 if not NAS:ORGANIZATION.start()
 if not NAS:threading.Thread(target=auto_archive_watcher,daemon=True).start()
 threading.Thread(target=watcher,daemon=True).start()
 threading.Thread(target=scheduled_backups,daemon=True).start()
 threading.Thread(target=amane_watcher,daemon=True).start()
 (DATA/'runtime-instance.json').write_text(json.dumps({'url':RUNTIME.local_url,'token':TOKEN,'pid':os.getpid(),'startup_id':os.environ.get('VELVET_STARTUP_ID','')}),'utf-8')
 print('Velvet: '+RUNTIME.local_url+'  Ctrl+C 退出',flush=True)
 if not NAS:threading.Thread(target=LAN.restore,args=(Handler,server),daemon=True).start()
 if os.name!='nt':
  import signal
  pending_stop=threading.Event()
  def stop_signal(signum,frame):
   if not pending_stop.is_set():
    pending_stop.set();threading.Thread(target=stop_on_signal,args=(server,),daemon=True).start()
  signal.signal(signal.SIGTERM,stop_signal)
 if not NAS and not RUNTIME.no_browser:webbrowser.open(RUNTIME.local_url)
 try:server.serve_forever()
 except KeyboardInterrupt:pass
 finally:
  LAN.close()
  ORGANIZATION.stop()
  if ORGANIZATION.thread:ORGANIZATION.thread.join(10)
  server.server_close()
  try:
   descriptor=DATA/'runtime-instance.json'
   if json.loads(descriptor.read_text('utf-8')).get('token')==TOKEN:descriptor.unlink()
  except (OSError,ValueError):pass
