"""Source checks follow the scraper's transport and block-page classifier.

Design follows Amane's crawlers/connectivity.py: isolate failures, check configured
sources, retain explicit skipped states. No metadata or media is changed.
"""
import concurrent.futures
import threading
import time
from .scrapers.compat import fetch_bytes, RequestError
from .scrapers.block import classify_block

from .source_catalog import CATALOG as SOURCES
CATALOG = {s['id']:s['url'] for s in SOURCES}


def probe(source, proxy, transport=fetch_bytes,site_options=None):
    if source not in CATALOG:
        return {'source_id': source, 'status': 'skipped', 'reason': 'unknown_source', 'elapsed_ms': None}
    if source=='r18dev':
        return {'source_id':source,'status':'skipped','reason':'local_mirror','elapsed_ms':None}
    if source=='official':
        return {'source_id':source,'status':'skipped','reason':'depends_on_studio','elapsed_ms':None}
    if source=='theporndb':
        if not (site_options or {}).get('api_token'):
            return {'source_id':source,'status':'skipped','reason':'login_required','elapsed_ms':None}
        from .scrapers.compat import HttpClient
        import asyncio
        start=time.monotonic()
        try:
            payload=asyncio.run(HttpClient(proxy,site_options,CATALOG[source]).post_json(CATALOG[source],
                json={'query':'query { findScene(id: "0") { id } }'},
                headers={'Authorization':'Bearer '+site_options['api_token']}))
            ok=isinstance(payload,dict) and 'data' in payload and not payload.get('errors')
            return {'source_id':source,'status':'ok' if ok else 'failed','reason':'' if ok else 'api_error',
                    'elapsed_ms':round((time.monotonic()-start)*1000)}
        except (ValueError,OSError) as error:
            return {'source_id':source,'status':'failed','reason':getattr(error,'reason','api_error'),
                    'elapsed_ms':round((time.monotonic()-start)*1000)}
    start = time.monotonic()
    options=site_options or {};url=options.get('base_url') or CATALOG[source]
    result = {'source_id': source, 'url': url, 'status': 'ok', 'reason': '', 'http_status': None}
    try:
        headers = {'User-Agent': 'Mozilla/5.0'}
        if source == 'javbus':
            headers.update({'Cookie': 'dv=1', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6'})
        if options.get('cookie'):headers['Cookie']=options['cookie']
        body, kind, status = transport(url, proxy, headers, with_status=True,**({'timeout':options['timeout']} if options.get('timeout') else {}))
        result['http_status'] = status
        reason = classify_block(body.decode('utf-8', errors='replace'))
        if reason:
            result.update(status='failed', reason=reason)
        elif 'html' not in kind.lower():
            result.update(status='failed', reason='unexpected_response')
    except RequestError as exc:
        result.update(status='failed', reason=exc.reason, http_status=exc.http_status)
    except Exception:
        result.update(status='failed', reason='unexpected')
    result['elapsed_ms'] = round((time.monotonic() - start) * 1000)
    return result


class NetworkChecks:
    def __init__(self,config):
        self.config=config
        self.lock = threading.Lock()
        self.state = {'running': False, 'checked_at': None, 'items': [], 'engine': None, 'proxy_enabled': False}

    def status(self):
        with self.lock:
            return {**self.state, 'items': [dict(item) for item in self.state['items']]}

    def start(self, sources=None):
        if sources is not None and (not isinstance(sources, list) or len(sources) > 64 or not all(isinstance(s, str) and len(s) < 100 for s in sources)):
            raise ValueError('来源列表格式无效')
        cfg = self.config()
        engine='builtin'
        enabled=cfg.get('scrape_sources',list(CATALOG))
        ids=list(dict.fromkeys(sources if sources is not None else enabled))
        with self.lock:
            if self.state['running']:
                return False
            self.state.update(running=True, checked_at=None, engine=engine, proxy_enabled=bool(cfg.get('scrape_proxy')) if engine == 'builtin' else False,
                              items=[{'source_id': s, 'status': 'pending', 'reason': '', 'elapsed_ms': None} for s in ids])
        threading.Thread(target=self.run, args=(ids, enabled, cfg), daemon=True).start()
        return True

    def run(self, ids, enabled, cfg):
        def check(source):
            if source in CATALOG and source not in enabled:
                return {'source_id': source, 'status': 'skipped', 'reason': 'disabled', 'elapsed_ms': None}
            if source not in CATALOG:
                return {'source_id': source, 'status': 'skipped', 'reason': 'unknown_source', 'elapsed_ms': None}
            options=cfg.get('scrape_site_config',{}).get(source)
            return probe(source,cfg.get('scrape_proxy',''),site_options=options) if options else probe(source, cfg.get('scrape_proxy', ''))
        try:
            with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
                futures = {pool.submit(check, s): s for s in ids}
                for future in concurrent.futures.as_completed(futures):
                    item = future.result()
                    with self.lock:
                        self.state['items'] = [item if row['source_id'] == item['source_id'] else row for row in self.state['items']]
        finally:
            with self.lock:
                self.state.update(running=False, checked_at=time.time())
