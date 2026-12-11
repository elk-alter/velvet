"""Owner-selected missing fields, scoped to the current browse snapshot."""
import hashlib
import json
import sqlite3
import threading
import time
from xml.etree.ElementTree import ParseError
from pathlib import Path

from .media_presentation import category_tags, source_metadata


class MetadataRepair:
    fields = ('actors', 'tags', 'cover')

    def __init__(self, db, browse, libraries, read_nfo_metadata, identify, online, cover):
        self.db, self.browse, self.libraries = db, browse, libraries
        self.read_metadata, self.identify = read_nfo_metadata, identify
        self.online, self.cover = online, cover
        self.processing = threading.Lock()

    def ensure(self, conn):
        conn.execute("""CREATE TABLE IF NOT EXISTS repair_batches(
            id TEXT PRIMARY KEY, field TEXT NOT NULL, created REAL NOT NULL)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS repair_items(
            batch TEXT, video INTEGER, identity TEXT, state TEXT, note TEXT,
            PRIMARY KEY(batch,video))""")
        conn.execute("CREATE INDEX IF NOT EXISTS repair_pending ON repair_items(batch,state,video)")

    @staticmethod
    def identity(row):
        return json.dumps([row[k] for k in ('path','code','size','mtime')], ensure_ascii=False)

    @staticmethod
    def locked(row, field):
        locks = json.loads(row['locked_fields'] or '[]')
        return field in locks or (field == 'tags' and 'category_tags' in locks)

    def missing(self, row, field, covers):
        if field == 'actors':
            return not (row['actors'] or '').strip()
        if field == 'tags':
            return not category_tags(row).strip()
        return row['id'] not in covers

    def preview(self, snapshot, field, confirm=None):
        if field not in self.fields:
            raise ValueError('请选择演员、类别或封面')
        self.browse.refresh()
        with self.db() as c:
            c.execute('BEGIN')
            criteria, covers, aliases = self.browse.valid_scope(c, snapshot)
            self.browse._query_functions(c, aliases)
            self.browse._matches(c, criteria, covers)
            if covers is None:
                covers = self.browse.cover_ids()
            movies = {key:set() for key in ('pending', *self.fields)}
            items, works = [], set()
            locked_files = missing_files = 0
            rows = c.execute("""SELECT v.id,v.path,v.code,v.size,v.mtime,v.source,v.missing,v.actors,
                v.tags,v.source_tags,v.locked_fields,m.movie_key
                FROM browse_matches m JOIN media_links l USING(movie_key,version_key)
                JOIN videos v ON v.id=l.video_id JOIN browse_projection p ON p.video_id=v.id
                WHERE p.visible=1 ORDER BY v.id""")
            for record in rows:
                row = dict(record)
                if row['source'] not in ('nfo','online','amane'):
                    movies['pending'].add(row['movie_key'])
                for key in self.fields:
                    if self.missing(row, key, covers):
                        movies[key].add(row['movie_key'])
                        if key != field:
                            continue
                        if self.locked(row, key):
                            locked_files += 1
                        elif row['missing']:
                            missing_files += 1
                        else:
                            items.append((row['id'], self.identity(row)))
                            works.add(row['movie_key'])
            digest = hashlib.sha256(json.dumps([snapshot,field,items]).encode()).hexdigest()
            if confirm is not None:
                if confirm != digest:
                    raise ValueError('预览已变化，请重新核对范围')
                self.ensure(c)
                c.execute('INSERT OR IGNORE INTO repair_batches VALUES(?,?,?)',(digest,field,time.time()))
                c.executemany("INSERT OR IGNORE INTO repair_items VALUES(?,?,?,'pending','')",
                              ((digest,vid,identity) for vid,identity in items))
            return dict(digest=digest, counts={key:len(ids) for key,ids in movies.items()},
                        works=len(works), files=len(items), tasks=len(items),
                        locked_files=locked_files, missing_files=missing_files)

    def status(self, batch=None, offset=0):
        with self.db() as c:
            self.ensure(c)
            if not batch:
                return {'batches':[dict(r) for r in c.execute(
                    'SELECT * FROM repair_batches ORDER BY created DESC LIMIT 30')]}
            rows=c.execute('SELECT state,COUNT(*) FROM repair_items WHERE batch=? GROUP BY state',(batch,))
            counts=dict(rows)
            total=sum(n for state,n in counts.items() if state!='pending')
            offset=min(max(0,int(offset)),((max(total,1)-1)//50)*50)
            details=c.execute("""SELECT video,state,note FROM repair_items WHERE batch=? AND state!='pending'
                ORDER BY video LIMIT 50 OFFSET ?""",(batch,offset))
            return dict(batch=batch,counts=counts,offset=offset,total=total,items=[dict(r) for r in details])

    def step(self, batch):
        if not self.processing.acquire(False):
            raise ValueError('另一项补资料任务正在执行')
        try:
            with self.db() as c:
                self.ensure(c)
                item=c.execute("""SELECT i.*,b.field FROM repair_items i JOIN repair_batches b ON b.id=i.batch
                    WHERE batch=? AND state='pending' ORDER BY video LIMIT 1""",(batch,)).fetchone()
            if item:
                try:
                    state,note=self.apply(dict(item))
                except (ValueError,OSError,sqlite3.Error,ParseError) as exc:
                    state,note='failed',str(exc)[:300]
                with self.db() as c:
                    c.execute("UPDATE repair_items SET state=?,note=? WHERE batch=? AND video=? AND state='pending'",
                              (state,note,batch,item['video']))
            return self.status(batch)
        finally:
            self.processing.release()

    def eligible(self,c,item):
        row=c.execute('SELECT * FROM videos WHERE id=?',(item['video'],)).fetchone()
        if row is None:
            return None
        row=dict(row)
        if (self.identity(row)!=item['identity'] or row['missing'] or self.locked(row,item['field'])
                or not self.libraries.filter_rows([row])):
            return None
        return row

    def apply(self,item):
        field=item['field']
        with self.db() as c:
            row=self.eligible(c,item)
        has_cover=field=='cover' and any((self.browse.core.data/f"{item['video']}-{art}.jpg").is_file()
                                         for art in ('poster','cover'))
        if not row or has_cover or not self.missing(row,field,set()):
            return 'skipped','文件、字段或媒体库范围已变化'
        path=Path(row['path'])
        if not path.is_file():
            return 'skipped','文件离线'
        stat=path.stat()
        if stat.st_size!=row['size'] or abs(stat.st_mtime-row['mtime'])>0.01:
            return 'conflict','文件已变化，请重新扫描'
        metadata=self.read_metadata(path)
        snapshot=source_metadata(row)
        codes={str(code).strip().upper() for code in
               (row['code'],self.identify(path.stem),self.identify(path.parent.name),
                metadata.get('code'),snapshot.get('number')) if code}
        if len(codes)>1:
            return 'conflict','编号不一致，请核对编号'
        if field=='cover':
            if not any((snapshot.get('poster_url'),snapshot.get('thumb_url'),row['poster_origin'],row['cover_origin'])):
                if not codes:
                    return 'conflict','查找封面前请确认编号'
                artwork=self.online(next(iter(codes)))
                row=dict(row,amane_snapshot=json.dumps({key:artwork.get(key) for key in ('poster_url','thumb_url')}))
            result=self.cover(row)
            return ('done','已补封面') if result['fetched'] and not result['failed'] else ('failed','封面未完整取得')
        value=metadata.get(field)
        source='NFO'
        if not value:
            value=snapshot.get(field)
            source='来源快照'
        if not value:
            if not codes:
                return 'conflict','联网补资料前请确认编号'
            online=self.online(next(iter(codes)))
            value=online.get(field)
            source=(online.get('field_sources') or {}).get(field) or '联网来源'
        if isinstance(value,list):
            value=', '.join(dict.fromkeys(x.strip() for x in value if isinstance(x,str) and x.strip()))
        if not isinstance(value,str) or not value.strip():
            return 'failed','来源没有所选字段'
        with self.db() as c:
            stat=path.stat()
            if stat.st_size!=row['size'] or abs(stat.st_mtime-row['mtime'])>0.01:
                return 'conflict','文件已变化，请重新扫描'
            latest=self.eligible(c,item)
            if not latest or not self.missing(latest,field,set()):
                return 'skipped','字段已有资料或受到保护'
            column='actors' if field=='actors' else 'source_tags'
            c.execute('UPDATE videos SET '+column+'=? WHERE id=?',(value.strip(),row['id']))
            c.execute("UPDATE repair_items SET state='done',note=? WHERE batch=? AND video=?",
                      (str(source),item['batch'],item['video']))
        return 'done',str(source)

