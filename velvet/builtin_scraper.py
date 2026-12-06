"""Persistent, single-worker metadata engine. Never receives a media file path."""
import asyncio
import datetime
import json
import re
import sqlite3
import threading
import time
import hashlib
from contextlib import contextmanager
from urllib.parse import parse_qs, urlparse
from pathlib import Path
from .source_catalog import transport_defaults
from .scrapers.compat import HttpClient, SearchQuery, fold_number, fetch_bytes


def source_types():
    try:
        from .scrapers.avbase import AvbaseCrawler
        from .scrapers.avsox import AvsoxCrawler
        from .scrapers.dahlia import DahliaCrawler
        from .scrapers.dmm import DmmCrawler
        from .scrapers.faleno import FalenoCrawler
        from .scrapers.getchu import GetchuCrawler
        from .scrapers.giga import GigaCrawler
        from .scrapers.iqqtv import IqqtvCrawler
        from .scrapers.kin8 import Kin8Crawler
        from .scrapers.mgstage import MGStageCrawler
        from .scrapers.official import OfficialCrawler
        from .scrapers.prestige import PrestigeCrawler
        from .scrapers.r18dev import R18DevCrawler
        from .scrapers.theporndb import ThePornDBCrawler
        from .scrapers.jav321 import Jav321Crawler
        from .scrapers.javbus import JavBusCrawler
        from .scrapers.fc2 import FC2Crawler
        from .scrapers.fc2club import FC2ClubCrawler
        from .scrapers.fc2ppvdb import FC2PPVDBCrawler
        from .scrapers.freejavbt import FreejavbtCrawler
        from .scrapers.airav import AiravCrawler
        from .scrapers.xcity import XCityCrawler
        from .scrapers.javdb import JavDBCrawler
        from .scrapers.javlibrary import JavLibraryCrawler
    except ImportError:
        raise ValueError('内置刮削需要安装依赖：python -m pip install -r requirements.txt') from None
    return {'avbase': AvbaseCrawler,
            'avsox': AvsoxCrawler,
            'dahlia': DahliaCrawler,
            'dmm': DmmCrawler,
            'faleno': FalenoCrawler,
            'getchu': GetchuCrawler,
            'giga': GigaCrawler,
            'iqqtv': IqqtvCrawler,
            'kin8': Kin8Crawler,
            'mgstage': MGStageCrawler,
            'official': OfficialCrawler,
            'prestige': PrestigeCrawler,
            'r18dev': R18DevCrawler,
            'theporndb': ThePornDBCrawler,
            'javbus': JavBusCrawler, 'jav321': Jav321Crawler, 'fc2': FC2Crawler, 'fc2club': FC2ClubCrawler, 'fc2ppvdb': FC2PPVDBCrawler, 'freejavbt': FreejavbtCrawler, 'airav': AiravCrawler, 'xcity': XCityCrawler,'javdb':JavDBCrawler,'javlibrary':JavLibraryCrawler}


def validate_code(code):
    if not isinstance(code, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{1,79}', code):
        raise ValueError('编号格式无效，请先核对编号')
    return code.upper()


def merge_results(code, snapshots, priority, field_priority=None):
    result = {'number': code, 'field_sources': {}, 'raw': snapshots}
    keys = {key for values in snapshots.values() for key in values} - {'number'}
    for key in keys:
        chain = list(dict.fromkeys((field_priority or {}).get(key, []) + priority))
        for source in chain:
            value = snapshots.get(source, {}).get(key)
            if source in priority and value:
                result[key] = value
                result['field_sources'][key] = source
                break
    result['poster_url'] = next(iter(result.get('poster_urls') or []), '')
    result['thumb_url'] = next(iter(result.get('thumb_urls') or []), '')
    return result


class Engine:
    def __init__(self, data_dir, config, fetcher=None):
        from .site_session import SiteSession
        self.sessions=SiteSession(data_dir)
        self.root = Path(data_dir)
        self.root.mkdir(parents=True, exist_ok=True)
        self.path = self.root / 'builtin-scraper.db'
        self.config = config
        self.fetcher = fetcher or self.fetch
        self.lock = threading.Lock()
        self.worker_lock = threading.Lock()
        self.pacing_lock = threading.Lock()
        self.next_lookup = {}
        self.finished = None
        self.paused = threading.Event()
        self.current_task_id=None
        with self.connect() as db:
            db.executescript('CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY,code TEXT,status TEXT,error TEXT,result TEXT,created REAL); CREATE TABLE IF NOT EXISTS metadata(id INTEGER PRIMARY KEY,code TEXT UNIQUE,data TEXT);')
            db.execute("UPDATE tasks SET status='queued' WHERE status='running'")
            if 'use_cache' not in {row[1] for row in db.execute('PRAGMA table_info(tasks)')}:db.execute('ALTER TABLE tasks ADD COLUMN use_cache INTEGER DEFAULT 1')
            db.execute('CREATE TABLE IF NOT EXISTS source_cooldowns(source TEXT PRIMARY KEY,until REAL,reason TEXT)')
            db.execute('CREATE TABLE IF NOT EXISTS source_performance(family TEXT,source TEXT,quality REAL,latency REAL,updated REAL,PRIMARY KEY(family,source))')
            db.execute('CREATE TABLE IF NOT EXISTS source_cache(code TEXT,source TEXT,signature TEXT,data TEXT,updated REAL,PRIMARY KEY(code,source))')

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=30)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def task(self, row):
        return {'id': row['id'], 'title': row['code'], 'status': row['status'], 'error': row['error'],
                'result': json.loads(row['result'] or '{}'),
                'created_at': datetime.datetime.fromtimestamp(row['created'], datetime.timezone.utc).isoformat()}

    def request(self, path, data=None):
        parsed = urlparse(path)
        query = parse_qs(parsed.query)
        with self.lock, self.connect() as db:
            if parsed.path == 'tasks' and data is not None:
                code = validate_code(data.get('number'))
                if data.get('type') != 'scrape':
                    raise ValueError('内置引擎仅接受元数据刮削任务')
                row = db.execute("SELECT * FROM tasks WHERE code=? AND status IN ('queued','running')", (code,)).fetchone()
                if not row:
                    task_id = db.execute("INSERT INTO tasks(code,status,error,result,created,use_cache) VALUES(?,'queued','','{}',?,?)", (code, time.time(),int('metadata' in data.get('use_cache',['metadata'])))).lastrowid
                    row = db.execute('SELECT * FROM tasks WHERE id=?', (task_id,)).fetchone()
                result = self.task(row)
            elif parsed.path == 'tasks/batch':
                if data.get('action') != 'cancel':
                    raise ValueError('未知任务操作')
                for task_id in data.get('task_ids', []):
                    db.execute("UPDATE tasks SET status='cancelled' WHERE id=? AND status IN ('queued','running')", (int(task_id),))
                result = {'ok': True}
            elif parsed.path.startswith('tasks/'):
                row = db.execute('SELECT * FROM tasks WHERE id=?', (int(parsed.path.split('/')[1]),)).fetchone()
                if not row:
                    raise ValueError('内置任务不存在 HTTP 404')
                result = self.task(row)
            elif parsed.path == 'tasks':
                result = {'items': [self.task(row) for row in db.execute('SELECT * FROM tasks ORDER BY id DESC LIMIT 200')]}
            elif parsed.path == 'metadata':
                offset = max(0, int(query.get('offset', ['0'])[0]))
                limit = min(200, max(1, int(query.get('limit', ['200'])[0])))
                items = []
                for row in db.execute('SELECT * FROM metadata ORDER BY id LIMIT ? OFFSET ?', (limit, offset)):
                    items.append(dict(json.loads(row['data']), id=row['id']))
                result = {'items': items, 'total': db.execute('SELECT COUNT(*) FROM metadata').fetchone()[0]}
            else:
                raise ValueError('内置引擎不支持此接口')
            pending = db.execute("SELECT 1 FROM tasks WHERE status='queued'").fetchone()
        if pending:
            self.start()
        return result

    def resource_summary(self):
        with self.connect() as db:
            queued=db.execute("SELECT COUNT(*) FROM tasks WHERE status='queued'").fetchone()[0]
            cooldowns=[{'source':r['source'],'retry_after':max(0,int(r['until']-time.time())),'reason':r['reason']} for r in db.execute('SELECT * FROM source_cooldowns WHERE until>?',(time.time(),))]
        return {'queued':queued,'running':self.worker_lock.locked(),'paused':self.paused.is_set(),'cooldowns':cooldowns}

    def start(self):
        if not self.paused.is_set() and self.worker_lock.acquire(False):
            leases=getattr(self,'leases',None)
            self.resource_owner=leases.try_acquire('scrape',resources=['cache:'+str(self.path.absolute())]) if leases else None
            if leases and self.resource_owner is None:self.worker_lock.release();return
            try:threading.Thread(target=self.work, daemon=True).start()
            except BaseException:
                if leases:leases.release(self.resource_owner)
                self.worker_lock.release();raise

    def work(self):
        try:
            while not self.paused.is_set():
                with self.lock, self.connect() as db:
                    row = db.execute("SELECT * FROM tasks WHERE status='queued' ORDER BY id LIMIT 1").fetchone()
                    if row is None:
                        return
                    db.execute("UPDATE tasks SET status='running' WHERE id=?", (row['id'],))
                try:
                    self.current_task_id=row['id']
                    self.current_use_cache=bool(row['use_cache'])
                    metadata, outcomes = self.fetcher(row['code'])
                    if metadata.get('title'):
                        error = ''
                    elif any(x.get('reason') == 'proxy_unreachable' for x in outcomes):
                        error = '本机刮削代理拒绝连接，请启动代理或核对刮削连接中的端口，再运行网络检测'
                    elif outcomes and all(x.get('outcome') == 'not_found' for x in outcomes):
                        error = '来源未匹配到可信资料，请核对编号'
                    else:
                        error = '未能取得可信资料，请查看各来源结果'
                    with self.lock, self.connect() as db:
                        if db.execute('SELECT status FROM tasks WHERE id=?', (row['id'],)).fetchone()[0] != 'running':
                            continue
                        if not error:
                            db.execute('INSERT INTO metadata(code,data) VALUES(?,?) ON CONFLICT(code) DO UPDATE SET data=excluded.data', (row['code'], json.dumps(metadata, ensure_ascii=False)))
                        db.execute('UPDATE tasks SET status=?,error=?,result=? WHERE id=?', ('failed' if error else 'done', error, json.dumps({'outcomes': outcomes}), row['id']))
                except Exception:
                    with self.lock, self.connect() as db:
                        db.execute("UPDATE tasks SET status='failed',error='内置引擎执行失败，请检查依赖与配置' WHERE id=? AND status='running'", (row['id'],))
                finally:
                    if self.finished is not None:
                        self.finished.set()
        finally:
            self.current_task_id=None
            # Serialize releasing the worker lease with queue submission: no lost wakeup.
            with self.lock:
                leases=getattr(self,'leases',None)
                pending = False
                try:
                    if not self.paused.is_set():
                        with self.connect() as db:
                            pending = db.execute("SELECT 1 FROM tasks WHERE status='queued'").fetchone()
                finally:
                    try:
                        if leases:leases.release(self.resource_owner)
                    finally:
                        self.worker_lock.release()
                if pending:
                    self.start()

    def fetch(self, code):
        return asyncio.run(self.fetch_async(code))

    def ranked_sources(self, code, priority, config, use_cache):
        # Keep measurements local to a catalog family: an FC2 lookup says little about a studio series.
        family = code.upper().split('-')[0]
        if family.isdigit():
            family = 'numeric'
        elif re.fullmatch(r'N[0-9]{4,5}', family):
            family = 'tokyo-hot'
        now = time.time()
        with self.connect() as db:
            stats = {row['source']:row for row in db.execute(
                'SELECT * FROM source_performance WHERE family=? AND updated>?', (family, now - 7*86400))}
            cached = set()
            if use_cache:
                for row in db.execute('SELECT source,signature FROM source_cache WHERE code=? AND updated>?',
                                      (code, now - 7*86400)):
                    options = config.get('scrape_site_config', {}).get(row['source'], {})
                    if row['signature'] == self.cache_signature(options):
                        cached.add(row['source'])

        def rank(source):
            row = stats.get(source)
            if source in cached:
                return (0, 0)
            if row and row['quality'] >= 0.55:
                return (1, row['latency'] / row['quality'])
            return (2, 0) if row is None else (3, -row['quality'])
        ordered = sorted(priority, key=rank)
        trusted = bool(ordered and rank(ordered[0])[0] < 2)
        return family, ordered, trusted, len(cached.intersection(ordered))

    @staticmethod
    def cache_signature(options):
        return hashlib.sha256(json.dumps(options, sort_keys=True).encode()).hexdigest()

    @staticmethod
    def sufficient(fields):
        return bool(fields.get('title') and fields.get('release') and (fields.get('studio') or fields.get('actors'))
                    and fields.get('tags') and (fields.get('poster_urls') or fields.get('thumb_urls')))

    def record_performance(self, family, results):
        observations = [(source, fields, status) for source, (fields, status) in results if 'elapsed_ms' in status]
        if not observations:
            return
        now = time.time()
        with self.connect() as db:
            for source, fields, status in observations:
                quality = 1 if self.sufficient(fields or {}) else 0.4 if fields and fields.get('title') else 0
                db.execute('''INSERT INTO source_performance VALUES(?,?,?,?,?)
                    ON CONFLICT(family,source) DO UPDATE SET
                    quality=CASE WHEN updated<? THEN excluded.quality ELSE 0.5*quality+0.5*excluded.quality END,
                    latency=CASE WHEN updated<? THEN excluded.latency ELSE 0.5*latency+0.5*excluded.latency END,
                    updated=excluded.updated''', (family, source, quality, max(1,status['elapsed_ms']), now,
                                                   now-7*86400, now-7*86400))

    async def fetch_async(self, code, *, independent=False):
        from .source_catalog import route_for
        types = source_types()
        cfg = self.config()
        smart = cfg.get('scrape_strategy') == 'auto'
        enabled = cfg.get('scrape_sources', ['javbus', 'jav321', 'fc2'])
        priority = route_for(code, enabled, smart, cfg.get('scrape_site_config'))
        snapshots, outcomes = {}, []
        use_cache = independent or getattr(self, 'current_use_cache', True)

        adaptive = smart and not cfg.get('scrape_field_priority')
        family, trusted, cached_count = '', False, 0
        if adaptive:
            family, priority, trusted, cached_count = self.ranked_sources(code, priority, cfg, use_cache)
        start = 0
        while start < len(priority):
            if not independent and self.current_task_id is not None:
                with self.connect() as db:
                    task = db.execute('SELECT status FROM tasks WHERE id=?', (self.current_task_id,)).fetchone()
                if task and task['status'] == 'cancelled':
                    break
            width = 1 if not smart or (trusted and start == 0) else 2
            if start < cached_count:
                width = min(2, cached_count - start)
            batch = priority[start:start + width]
            start += len(batch)
            results = await asyncio.gather(*(self.fetch_source(code, site, types[site], cfg, use_cache) for site in batch))
            if adaptive:
                self.record_performance(family, zip(batch, results))
            for site, (data, status) in zip(batch, results):
                if data is not None:
                    snapshots[site] = data
                outcomes.append(dict(site=site, **status))

            if adaptive and start >= cached_count and self.sufficient(merge_results(code, snapshots, priority)):
                break
        if not priority:
            outcomes.append({'site': 'configuration', 'outcome': 'failed', 'reason': 'no_enabled_source'})
        return merge_results(code, snapshots, priority, cfg.get('scrape_field_priority')), outcomes

    async def fetch_source(self, code, source, adapter, cfg, use_cache):
        options = cfg.get('scrape_site_config', {}).get(source, {})
        signature = self.cache_signature(options)
        with self.connect() as db:
            cached = db.execute('SELECT * FROM source_cache WHERE code=? AND source=?', (code, source)).fetchone()
            if use_cache and cached and cached['signature'] == signature and time.time() - cached['updated'] < 7 * 86400:
                return json.loads(cached['data']), {'outcome':'success', 'cached':True}
            cooldown = db.execute('SELECT until FROM source_cooldowns WHERE source=?', (source,)).fetchone()
            if cooldown and cooldown[0] > time.time():
                return None, {'outcome':'waiting', 'reason':'site_cooldown', 'retry_after':int(cooldown[0] - time.time())}

        # Space successive lookups against one provider. Other providers and local cache reads need no delay.
        with self.pacing_lock:
            now = time.monotonic()
            start = max(now, self.next_lookup.get(source, now))
            self.next_lookup[source] = start + 1
        if start > now:
            await asyncio.sleep(start - now)

        started = time.perf_counter()
        def measured(outcome, **detail):
            return dict(outcome=outcome, elapsed_ms=round(1000*(time.perf_counter()-started)), **detail)
        try:
            base = options.get('base_url') or adapter.profile().base_url
            transport = transport_defaults(cfg) | options
            async with self.sessions.client(source, cfg.get('scrape_proxy', ''), transport, base) as client:
                crawler = adapter(client)
                crawler.base_url = base.rstrip('/')
                value = await crawler.fetch(SearchQuery(code))
            if value is None:
                return None, measured('not_found')
            values = value.values
            if fold_number(values.get('number') or '') != fold_number(code):
                return None, measured('failed', reason='identity_mismatch')
            with self.connect() as db:
                db.execute('INSERT INTO source_cache VALUES(?,?,?,?,?) ON CONFLICT(code,source) DO UPDATE SET '
                           'signature=excluded.signature,data=excluded.data,updated=excluded.updated',
                           (code, source, signature, json.dumps(values, ensure_ascii=False), time.time()))
            return values, measured('success')
        except Exception as exc:
            reason = getattr(exc, 'reason', 'unexpected')
            if reason == 'not_found':
                return None, measured('not_found')
            if reason in ('rate_limited', 'network', 'dns', 'timeout', 'server_error', 'proxy_unreachable'):
                delay = 300 if reason == 'rate_limited' else 90
                with self.connect() as db:
                    db.execute('INSERT OR REPLACE INTO source_cooldowns VALUES(?,?,?)', (source, time.time() + delay, reason))
            return None, measured('failed', reason=reason)

    def cache_artwork(self, url, target, referer=''):
        try:
            if url.startswith('//'):url='https:'+url
            if url.startswith('http://'):url='https://'+url[len('http://'):]
            host = urlparse(url).netloc
            page = referer if urlparse(referer).scheme == 'https' else 'https://' + host + '/'
            payload, kind = fetch_bytes(url, self.config().get('scrape_proxy', ''), {'Referer': page, 'User-Agent': 'Mozilla/5.0'}, 12_000_000)
            if not kind.startswith('image/') or not (payload.startswith(b'\xff\xd8') or payload.startswith(b'\x89PNG') or payload.startswith(b'RIFF')):
                return False
            temp = target.with_suffix('.part')
            temp.write_bytes(payload)
            temp.replace(target)
            return True
        except (OSError, ValueError):
            return False
