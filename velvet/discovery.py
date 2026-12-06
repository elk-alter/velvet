"""Persist explicit subscriptions, source evidence and reversible discovery decisions."""
import json
import threading
import time

from .builtin_scraper import validate_code
from .discovery_sources import BASES,SourceReader,name_key,profile_url
from .library_governance import actor_names,actor_state,credited_names
from .scrapers.compat import fold_number


class Discovery:
    def __init__(self,db,browse,config,lookup=None,halted=lambda:False):
        self.db,self.browse,self.config=db,browse,config
        self.lookup=lookup or SourceReader(config)
        self.halted=halted
        self.lock=threading.Lock()
        self.last_error=''
        self.worker=None
        self.progress=''
        self.ensure()

    def ensure(self):
        with self.db() as c:
            c.executescript("""
              CREATE TABLE IF NOT EXISTS discovery_follows(
                id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL, key TEXT NOT NULL,
                generation INTEGER NOT NULL DEFAULT 0, UNIQUE(kind,key));
              CREATE TABLE IF NOT EXISTS discovery_sources(
                follow_id INTEGER,site TEXT,url TEXT DEFAULT '',resolved TEXT DEFAULT '',attempt REAL DEFAULT 0,success REAL DEFAULT 0,
                error TEXT DEFAULT '',PRIMARY KEY(follow_id,site));
              CREATE TABLE IF NOT EXISTS discovery_matches(
                follow_id INTEGER,site TEXT,key TEXT,code TEXT,title TEXT,released TEXT,url TEXT,
                PRIMARY KEY(follow_id,site,key));
              CREATE INDEX IF NOT EXISTS discovery_match_key ON discovery_matches(key);
              CREATE TABLE IF NOT EXISTS discovery_ignored(key TEXT PRIMARY KEY);
              CREATE TABLE IF NOT EXISTS discovery_schedule(id INTEGER PRIMARY KEY,enabled INTEGER,last_run REAL);
              INSERT OR IGNORE INTO discovery_schedule VALUES(1,0,0);
            """)

            if 'resolved' not in {r[1] for r in c.execute('PRAGMA table_info(discovery_sources)')}:
                c.execute("ALTER TABLE discovery_sources ADD COLUMN resolved TEXT DEFAULT ''")

    def enabled_sites(self):
        return list(dict.fromkeys(s for s in self.config().get('scrape_sources',['javbus','jav321','fc2']) if s in BASES))

    def follow(self,kind,name):
        if kind not in ('actor','series') or not isinstance(name,str) or not 0<len(name.strip())<=150:
            raise ValueError('请填写演员或系列名称（最多 150 字）')
        name=name.strip()
        with self.db() as c:
            c.execute('INSERT OR IGNORE INTO discovery_follows(kind,name,key) VALUES(?,?,?)',(kind,name,name_key(name)))
            return dict(c.execute('SELECT * FROM discovery_follows WHERE kind=? AND key=?',(kind,name_key(name))).fetchone())

    def unfollow(self,ident):
        with self.db() as c:
            c.execute('DELETE FROM discovery_follows WHERE id=?',(ident,))
            c.execute('DELETE FROM discovery_matches WHERE follow_id=?',(ident,))
            c.execute('DELETE FROM discovery_sources WHERE follow_id=?',(ident,))

    def set_link(self,ident,site,url):
        if site not in BASES or not isinstance(url,str) or len(url)>2048:raise ValueError('来源主页无效')
        with self.db() as c:
            row=c.execute('SELECT kind FROM discovery_follows WHERE id=?',(ident,)).fetchone()
            if not row:raise ValueError('关注项不存在')
            base=self.config().get('scrape_site_config',{}).get(site,{}).get('base_url') or BASES[site]
            url=profile_url(site,row['kind'],url.strip(),base) if url.strip() else ''
            old=c.execute('SELECT url,resolved FROM discovery_sources WHERE follow_id=? AND site=?',(ident,site)).fetchone()
            if url==(old['url'] if old else '') and (url or not old or not old['resolved']):return
            c.execute('UPDATE discovery_follows SET generation=generation+1 WHERE id=?',(ident,))
            c.execute('DELETE FROM discovery_matches WHERE follow_id=? AND site=?',(ident,site))
            c.execute('INSERT OR REPLACE INTO discovery_sources(follow_id,site,url) VALUES(?,?,?)',(ident,site,url))

    def schedule(self,enabled):
        if type(enabled) is not bool:raise ValueError('定时更新开关无效')
        with self.db() as c:c.execute('UPDATE discovery_schedule SET enabled=? WHERE id=1',(enabled,))

    def settings(self):
        with self.db() as c:
            follows=[dict(r) for r in c.execute('SELECT id,kind,name,key FROM discovery_follows ORDER BY kind,name')]
            sites=self.enabled_sites()
            by_follow={}
            for record in c.execute('SELECT * FROM discovery_sources ORDER BY follow_id,site'):
                source=dict(record)
                by_follow.setdefault(source.pop('follow_id'),[]).append(source)
            for follow in follows:
                evidence=by_follow.get(follow['id'],[])
                follow['sources']=evidence
                follow['last_success']=max((e['success'] for e in evidence),default=0)
                follow['error']='；'.join(e['site']+' · '+e['error'] for e in evidence if e['error'] and e['site'] in sites)
            scheduled=c.execute('SELECT enabled FROM discovery_schedule WHERE id=1').fetchone()[0]
        return dict(follows=follows,sites=sites,scheduled=bool(scheduled),running=self.lock.locked(),progress=self.progress,error=self.last_error)

    def ignore(self,key,enabled):
        if type(enabled) is not bool or not isinstance(key,str):raise ValueError('忽略状态无效')
        with self.db() as c:
            if enabled:
                if not c.execute('SELECT 1 FROM discovery_matches WHERE key=? LIMIT 1',(key,)).fetchone():raise ValueError('发现条目不存在')
                c.execute('INSERT OR IGNORE INTO discovery_ignored VALUES(?)',(key,))
            else:c.execute('DELETE FROM discovery_ignored WHERE key=?',(key,))

    def page(self,params):
        state=params.get('state','all')
        if state not in ('all','pending','owned','ignored'):raise ValueError('发现筛选无效')
        ident=int(params.get('follow',0))
        offset=max(0,int(params.get('offset',0)))
        self.browse.refresh()
        with self.db() as c:
            c.create_function('discovery_key',1,lambda code:fold_number(code or ''))
            scope="""WITH works AS (
                SELECT key,MIN(code) AS code, COALESCE(MAX(NULLIF(title,code)),MIN(code)) AS title,MAX(released) AS released
                FROM discovery_matches WHERE (?=0 OR follow_id=?) GROUP BY key),
                owned AS (SELECT discovery_key(v.code) AS key,COALESCE(MIN(CASE WHEN COALESCE(v.missing,0)=0 THEN v.id END),MIN(v.id)) AS vid FROM videos v
                    JOIN browse_projection p ON p.video_id=v.id AND p.visible=1 WHERE v.code!='' GROUP BY discovery_key(v.code)),
                rows AS (SELECT w.*,o.vid AS video_id,CASE WHEN o.vid IS NOT NULL THEN 'owned'
                    WHEN i.key IS NOT NULL THEN 'ignored' ELSE 'pending' END AS state
                    FROM works w LEFT JOIN owned o ON o.key=w.key LEFT JOIN discovery_ignored i ON i.key=w.key) """
            counts=dict(pending=0,owned=0,ignored=0)
            counts.update(dict(c.execute(scope+'SELECT state,count(*) FROM rows GROUP BY state',(ident,ident))))
            total=sum(counts.values()) if state=='all' else counts[state]
            offset=min(offset,max(0,(total-1)//40*40))
            items=[dict(r) for r in c.execute(scope+"""SELECT * FROM rows WHERE (?='all' OR state=?)
                ORDER BY released DESC,key LIMIT 40 OFFSET ?""",(ident,ident,state,state,offset))]
            if items:
                records={item['key']:item for item in items}
                for item in items:item.update(matches=[],sources=[])
                placeholders=','.join('?' for _ in items)
                for r in c.execute(f"""SELECT m.key,m.site,m.url,f.id,f.kind,f.name FROM discovery_matches m
                    JOIN discovery_follows f ON f.id=m.follow_id WHERE m.key IN ({placeholders})
                    ORDER BY f.id,m.site""",list(records)):
                    item=records[r['key']]
                    match=dict(id=r['id'],kind=r['kind'],name=r['name'])
                    source=dict(site=r['site'],url=r['url'])
                    if match not in item['matches']:item['matches'].append(match)
                    if source not in item['sources']:item['sources'].append(source)
        return dict(items=items,counts=counts,total=total,offset=offset,limit=40)

    def anchors(self,follows):
        result={f['id']:[] for f in follows}
        wanted={(f['kind'],f['key']):f['id'] for f in follows}
        self.browse.refresh()
        with self.db() as c:
            actors=actor_state(c)
            for row in c.execute("""SELECT v.id,v.code,v.actors,v.amane_snapshot FROM videos v
                    JOIN browse_projection p ON p.video_id=v.id AND p.visible=1 WHERE v.code!='' ORDER BY v.id DESC"""):
                try:code=validate_code(row['code'])
                except ValueError:continue
                try:snapshot=json.loads(row['amane_snapshot'] or '{}')
                except (TypeError,ValueError):snapshot={}
                if not isinstance(snapshot,dict):snapshot={}
                credits=[('actor',n) for n in actor_names(actors,row['id'],row['actors'] or '')]
                if isinstance(snapshot.get('series'),str):credits.append(('series',snapshot['series']))
                for kind,name in credits:
                    ident=wanted.get((kind,name_key(name)))
                    if ident is None or len(result[ident])>=2 or any(a['code']==code for a in result[ident]):continue
                    raw=snapshot.get('raw',{})
                    urls={s:value['source_url'] for s,value in raw.items() if s in BASES and isinstance(value,dict)
                          and isinstance(value.get('source_url'),str)} if isinstance(raw,dict) else {}
                    names=credited_names(actors,row['id'],row['actors'] or '',name) if kind=='actor' else []
                    result[ident].append(dict(code=code,urls=urls,names=names))
        return result

    def tick(self):
        with self.db() as c:
            schedule=c.execute('SELECT enabled,last_run FROM discovery_schedule WHERE id=1').fetchone()
        if not schedule['enabled'] or time.time()-schedule['last_run']<86400:return False
        return self.refresh(automatic=True)

    def refresh(self,ident=0,automatic=False):
        if self.halted() or not self.lock.acquire(False):return False
        try:
            with self.db() as c:
                follows=[dict(r) for r in c.execute('SELECT * FROM discovery_follows WHERE (?=0 OR id=?) ORDER BY id',(ident,ident))]
                if not follows:raise ValueError('请先关注演员或系列')
                sites=self.enabled_sites()
                if not sites:raise ValueError('请在刮削来源中启用 JavBus 或 JavDB')
                if automatic:
                    updated=c.execute('UPDATE discovery_schedule SET last_run=? WHERE id=1 AND enabled=1 AND last_run<=?',
                                      (time.time(),time.time()-86400)).rowcount
                    if not updated:
                        self.lock.release();return False
            self.last_error=''
            self.worker=threading.Thread(target=self._work,args=(follows,sites),daemon=True,name='discovery')
            self.worker.start()
        except Exception:
            self.lock.release()
            if automatic:return False
            raise
        return True

    def _work(self,follows,sites):
        try:
            with self.db() as c:
                linked={(r[0],r[1]) for r in c.execute("SELECT follow_id,site FROM discovery_sources WHERE url!='' OR resolved!=''")}
            unresolved=[f for f in follows if any((f['id'],site) not in linked for site in sites)]
            anchors=self.anchors(unresolved) if unresolved else {}
            for follow in follows:
                for site in sites:
                    if self.halted():return
                    ident=follow['id']
                    with self.db() as c:
                        if not self.current(c,follow):break
                        link=c.execute("SELECT COALESCE(NULLIF(url,''),resolved) AS url FROM discovery_sources WHERE follow_id=? AND site=?",(ident,site)).fetchone()
                    self.progress=follow['name']+' · '+site
                    try:
                        resolved,works=self.lookup(site,follow,anchors.get(ident,[]),link['url'] if link else '')
                        error=''
                    except Exception as exc:
                        resolved,works='',[]
                        error=str(exc)[:160] if isinstance(exc,ValueError) else '来源暂不可读，请稍后重试'
                    with self.db() as c:
                        if not self.current(c,follow):break
                        now=time.time()
                        c.execute("""INSERT INTO discovery_sources(follow_id,site,attempt,success,error,resolved) VALUES(?,?,?,?,?,?)
                            ON CONFLICT(follow_id,site) DO UPDATE SET attempt=excluded.attempt,error=excluded.error,
                            resolved=CASE WHEN excluded.error='' THEN excluded.resolved ELSE resolved END,
                            success=CASE WHEN excluded.error='' THEN excluded.success ELSE success END""",
                            (ident,site,now,0 if error else now,error,resolved))
                        if not error:
                            c.executemany('INSERT OR REPLACE INTO discovery_matches VALUES(?,?,?,?,?,?,?)',
                                [(ident,site,fold_number(w['code']),w['code'],w['title'],w['release'],w['url']) for w in works])
        except Exception:
            self.last_error='发现任务中断，请重新刷新'
        finally:
            self.progress=''
            self.lock.release()

    @staticmethod
    def current(c,follow):
        return c.execute('SELECT 1 FROM discovery_follows WHERE id=? AND generation=?',(follow['id'],follow['generation'])).fetchone()
