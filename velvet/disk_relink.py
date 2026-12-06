"""Associate verified inventory files with existing library IDs without moving media."""
import re
import time
import uuid
from pathlib import Path

from .resource_leases import path_resource
from .media_locations import fingerprint
from .organization_preflight import no_links


class DiskRelink:
    def __init__(self, inventory, locations, libraries, leases):
        self.leases = leases
        self.inventory, self.locations, self.libraries = inventory, locations, libraries
        self.db = inventory.db
        with self.db() as c:
            c.execute("CREATE INDEX IF NOT EXISTS inventory_relink_digest ON inventory_files(digest,size) WHERE digest!=''")
            c.execute("CREATE INDEX IF NOT EXISTS video_relink_hash ON videos(size,file_hash) WHERE file_hash!=''")

    @staticmethod
    def remember(c, path, stat, digest):
        """Reuse the bytes read by a full inventory scan for a matching indexed revision."""
        c.execute("""UPDATE videos SET file_hash=?,hash_stamp=? WHERE path=? AND size=? AND mtime=?
            AND (file_hash IS NOT ? OR hash_stamp IS NOT ?)""",
            (digest, f'{stat.st_size}:{stat.st_mtime_ns}', str(path), stat.st_size, stat.st_mtime,
             digest, f'{stat.st_size}:{stat.st_mtime_ns}'))

    @staticmethod
    def trusted(row):
        try:
            size, ns = (int(value) for value in row['hash_stamp'].split(':'))
            return (size == row['size'] and abs(ns/1e9-row['mtime']) <= 0.000001
                    and re.fullmatch('[0-9a-f]{64}', row['file_hash']) is not None)
        except (AttributeError, TypeError, ValueError):
            return False

    def source(self, c, video):
        row = c.execute('SELECT id,path,size,mtime,file_hash,hash_stamp FROM videos WHERE id=?', (video,)).fetchone()
        if not row or not self.libraries.filter_rows([dict(row)]):
            raise ValueError('原条目已移出片库或被排除')
        source = dict(row)
        if not self.trusted(source):
            # Older versions kept inventory and duplicate-check hashes separately.
            path = Path(source['path'])
            for device in c.execute('SELECT id,root FROM storage_devices'):
                if not path.is_relative_to(device['root']):
                    continue
                history = c.execute("""SELECT f.digest,f.mtime_ns FROM inventory_files f
                    WHERE device_id=? AND relative_path=? AND size=? AND digest!='' AND snapshot=(
                    SELECT id FROM inventory_snapshots WHERE device_id=? AND state IN ('done','partial')
                    ORDER BY created DESC,id DESC LIMIT 1)""",
                    (device['id'],path.relative_to(device['root']).as_posix(),source['size'],device['id'])).fetchone()
                if history and abs(history['mtime_ns']/1e9-(source['mtime'] or 0))<=0.000001:
                    source.update(file_hash=history['digest'],hash_stamp=f"{source['size']}:{history['mtime_ns']}")
                    break
        return source

    def candidates(self, c, source):
        if not self.trusted(source):
            return []
        rows = c.execute("""SELECT f.snapshot,f.relative_path AS relative,f.mtime_ns,
            d.id AS device,d.alias,d.root,d.identity FROM inventory_files f
            JOIN storage_devices d ON f.device_id=d.id
            WHERE f.digest!='' AND f.digest=? AND f.size=? AND f.snapshot=(
                SELECT s.id FROM inventory_snapshots s WHERE s.device_id=d.id AND s.state IN ('done','partial')
                ORDER BY s.created DESC,s.id DESC LIMIT 1) ORDER BY d.alias,f.relative_path""",
            (source['file_hash'],source['size']))
        results = {}
        for raw in rows:
            item = dict(raw)
            root = Path(item['root'])
            relative = Path(item['relative'])
            if relative.is_absolute() or relative.drive or '..' in relative.parts:
                continue
            path = root / relative
            if path == Path(source['path']) or path in results:
                continue
            try:
                self.inventory.verify_root(self.inventory.device(item['device']))
                stamp = no_links(path).stat()
            except (OSError, ValueError):
                continue
            if (stamp.st_size,stamp.st_mtime_ns) != (source['size'],item['mtime_ns']):
                continue
            if not self.libraries.filter_rows([{'path':str(path),'size':stamp.st_size}]):
                continue
            if c.execute('SELECT 1 FROM videos WHERE path=? AND id!=?',(str(path),source['id'])).fetchone():
                continue
            owner=c.execute("""SELECT a.video_id,l.verified FROM media_locations l JOIN media_assets a ON a.id=l.asset_id
                WHERE l.path=? AND l.device_token IN (?,'legacy-unknown')""",(str(path),item['identity'])).fetchall()
            if any(row['video_id'] != source['id'] for row in owner):
                continue
            results[path]=dict(item,path=str(path),linked=any(row['verified'] for row in owner))
        return list(results.values())

    def options(self, video):
        with self.db() as c:
            source = self.source(c,video)
            return {'primary_online':Path(source['path']).is_file(),'verified_source':self.trusted(source),'items':self.candidates(c,source)}

    def apply(self, video, snapshot, relative, *, automatic=False, cancel=None):
        self.locations.migrate([video])
        with self.db() as c:
            source = self.source(c,video)
            choices = self.candidates(c,source)
        chosen = next((x for x in choices if (x['snapshot'],x['relative'])==(snapshot,relative)),None)
        if not chosen:
            raise ValueError('候选文件已变化或不在片库范围，请重新核对位置')
        resources = ['video:'+str(video),path_resource(source['path']),path_resource(chosen['path'])]
        with self.leases.hold('location-choice',resources=resources):
            return self._bind(source, chosen, automatic, cancel)

    def _bind(self,source,chosen,automatic,cancel):
        video=source['id']
        path = no_links(chosen['path'])
        before = path.stat()
        stamp = fingerprint(path,cancel)
        if stamp != {'size':source['size'],'mtime_ns':chosen['mtime_ns'],'sha256':source['file_hash']}:
            raise ValueError('文件完整哈希或属性已变化，请重新盘点')
        old_path = no_links(source['path'])
        try:
            original = old_path.stat()
        except FileNotFoundError:
            original = None
        if original and (fingerprint(old_path,cancel)['sha256'] != stamp['sha256']):
            raise ValueError('原位置内容已变化，请核对原片')
        with self.db() as c:
            c.execute('BEGIN IMMEDIATE')
            if self.source(c,video) != source:
                raise ValueError('原条目已变化，请刷新')
            choices = self.candidates(c,source)
            if chosen not in choices:
                raise ValueError('目标盘或盘点快照已变化')
            if automatic and (len(choices)!=1 or len(self.identities(c,source['size'],source['file_hash']))!=1):
                return 'ambiguous'
            asset = c.execute('SELECT * FROM media_assets WHERE video_id=?',(video,)).fetchone()
            if not asset or asset['sha256'] not in ('',stamp['sha256']):
                raise ValueError('已有文件身份发生冲突，请核对历史位置')
            current = path.stat()
            if (current.st_dev,current.st_ino,current.st_size,current.st_mtime_ns)!=(before.st_dev,before.st_ino,stamp['size'],stamp['mtime_ns']):
                raise ValueError('文件在关联期间变化')
            if original is None and old_path.exists():
                raise ValueError('原位置重新上线，请刷新')
            if original is not None:
                now=old_path.stat()
                if (now.st_dev,now.st_ino,now.st_size,now.st_mtime_ns)!=(original.st_dev,original.st_ino,original.st_size,original.st_mtime_ns):
                    raise ValueError('原文件在关联期间变化')
            location = c.execute("SELECT id FROM media_locations WHERE path=? AND device_token IN (?,'legacy-unknown') AND asset_id=? ORDER BY verified DESC LIMIT 1",
                                 (str(path),chosen['identity'],asset['id'])).fetchone()
            location_id = location['id'] if location else uuid.uuid4().hex
            if location and chosen['linked'] and original is not None:
                return 'linked'
            c.execute('UPDATE media_assets SET sha256=? WHERE id=?',(stamp['sha256'],asset['id']))
            if original is None:
                c.execute('UPDATE media_locations SET preferred=0 WHERE asset_id=?',(asset['id'],))
                self.locations.update_video_location(c,video,path,stamp)
                c.execute('UPDATE videos SET file_hash=?,hash_stamp=? WHERE id=?',(stamp['sha256'],f"{stamp['size']}:{stamp['mtime_ns']}",video))
            c.execute("""INSERT INTO media_locations VALUES(?,?,?,?,?,?,?,?,?)
                ON CONFLICT(id) DO UPDATE SET device_token=excluded.device_token,verified=excluded.verified,mtime_ns=excluded.mtime_ns,
                size=excluded.size,preferred=excluded.preferred""",
                (location_id,asset['id'],chosen['identity'],str(path),stamp['size'],stamp['mtime_ns'],
                 time.time(),int(original is None),'disk-relink'))
            action='restored' if original is None else 'linked'
            c.execute('INSERT INTO media_location_events(asset_id,location_id,kind,task_id,created) VALUES(?,?,?,?,?)',
                      (asset['id'],location_id,action,'disk-relink',time.time()))
            return action

    def identities(self,c,size,digest):
        rows=c.execute("SELECT * FROM videos WHERE size=? AND file_hash=? AND file_hash!=''",(size,digest))
        sources={row['id']:dict(row) for row in rows if self.trusted(row)}
        history=c.execute("""SELECT d.root,f.relative_path FROM inventory_files f JOIN storage_devices d
            ON f.device_id=d.id WHERE f.size=? AND f.digest=? AND f.digest!='' AND f.snapshot=(
            SELECT id FROM inventory_snapshots WHERE device_id=d.id AND state IN ('done','partial')
            ORDER BY created DESC,id DESC LIMIT 1)""",(size,digest))
        for item in history:
            path=Path(item['root'])/item['relative_path']
            video=c.execute('SELECT id FROM videos WHERE path=? AND size=?',(str(path),size)).fetchone()
            if video and video['id'] not in sources:
                try:
                    source=self.source(c,video['id'])
                except ValueError:
                    continue
                if self.trusted(source) and source['file_hash']==digest:
                    sources[source['id']]=source
        return self.libraries.filter_rows(list(sources.values()))

    def on_scan(self,path,stat,cancel=None):
        """Read only inventory records for this path before considering source identities."""
        path = path.resolve()
        with self.db() as c:
            for device in c.execute('SELECT id,root FROM storage_devices'):
                try:
                    relative = path.relative_to(device['root']).as_posix()
                except ValueError:
                    continue
                evidence = c.execute("""SELECT digest FROM inventory_files WHERE device_id=? AND relative_path=?
                    AND size=? AND mtime_ns=? AND digest!='' AND snapshot=(SELECT id FROM inventory_snapshots
                    WHERE device_id=? AND state IN ('done','partial') ORDER BY created DESC,id DESC LIMIT 1)""",
                    (device['id'],relative,stat.st_size,stat.st_mtime_ns,device['id'])).fetchone()
                if not evidence:
                    continue
                identities = self.identities(c,stat.st_size,evidence['digest'])
                for source in identities:
                    choices = self.candidates(c,source)
                    chosen = next((x for x in choices if Path(x['path'])==path),None)
                    if chosen:
                        if len(choices)!=1 or len(identities)!=1:
                            return 'ambiguous'
                        break
                else:
                    continue
                break
            else:
                return None
        return self.apply(source['id'],chosen['snapshot'],chosen['relative'],automatic=True,cancel=cancel)
