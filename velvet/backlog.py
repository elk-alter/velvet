"""Review and undo catalogue-only organization suggestions for a pinned file selection."""
import hashlib
import json
import re
import time
import uuid
from pathlib import PurePosixPath

from .media_naming import STRUCTURAL, generic_name


def natural_order(name):
    return [int(part) if i % 2 else part.casefold()
            for i, part in enumerate(re.split(r'(\d+)', name))]


class Backlog:
    def __init__(self, query):
        self.query, self.db = query, query.db
        with self.db() as c:
            c.execute("""CREATE TABLE IF NOT EXISTS inventory_annotation_batches(
                id TEXT PRIMARY KEY, created REAL, state TEXT, label TEXT, total INTEGER, changes TEXT)""")

    @staticmethod
    def check_revision(c, device, relative, revision):
        current = c.execute("""SELECT size,mtime_ns,digest FROM inventory_files WHERE device_id=? AND relative_path=?
            AND snapshot=(SELECT id FROM inventory_snapshots WHERE device_id=? AND state IN ('done','partial')
                          ORDER BY created DESC,id DESC LIMIT 1)""",(device,relative,device)).fetchone()
        if (not current or tuple(current[:2])!=tuple(revision[:2])
                or (current[2] and revision[2] and current[2]!=revision[2])):
            raise ValueError('最新盘点中文件已变化，请重新选择并预览')

    def build(self, c, snapshot, selected, kind, collection, start):
        if kind not in ('movie','part','episode','collection'):
            raise ValueError('请选择独立影片、分段、分集或合集')
        if not isinstance(collection, str) or len(collection.strip()) > 200:
            raise ValueError('名称应在 200 字以内')
        collection = collection.strip()
        numbered = kind in ('episode','part')
        if start is not None and (not numbered or type(start) is not int or not 1 <= start <= 999):
            raise ValueError('起始序号应为 1–999')
        members = self.query.members(snapshot, selected)['items']
        if not 1 <= len(members) <= 200:
            raise ValueError('一次可审阅 1–200 个文件，请缩小范围')
        parents = {(m['device_id'], PurePosixPath(m['relative_path']).parent) for m in members}
        if kind != 'movie' and len(parents) != 1:
            raise ValueError('请选中同一盘点位置、同一目录内属于同一作品的文件')
        if kind != 'movie' and not collection:
            parent = next(iter(parents))[1].name
            if not parent or parent.casefold() in STRUCTURAL or generic_name(parent):
                raise ValueError('目录名称缺少辨识度，请填写作品或合集名称')
            collection = parent
        changes, numbers = [], set()
        for index, item in enumerate(sorted(members, key=lambda m: natural_order(m['relative_path']))):
            relative, device = item['relative_path'], item['device_id']
            row = c.execute("""SELECT a.payload,f.metadata,f.size,f.mtime_ns,f.digest FROM inventory_files f LEFT JOIN inventory_annotations a
                ON a.device_id=f.device_id AND a.relative_path=f.relative_path
                WHERE f.device_id=? AND f.relative_path=? AND f.snapshot=?""",
                (device, relative, item['file_snapshot'])).fetchone()
            if row is None:
                raise ValueError('快照已失效，请重新选择')
            revision = list(row[2:])
            self.check_revision(c,device,relative,revision)
            before = json.loads(row[0]) if row[0] is not None else None
            after = dict(before or {})
            meta = json.loads(row[1])
            path = PurePosixPath(relative)
            number = None
            if numbered:
                number = start + index if start is not None else after.get('number') or (meta.get('relationship') or {}).get('number')
                if number is None and generic_name(path.stem):
                    match = re.search(r'(?<!\d)(\d{1,3})$', path.stem)
                    number = int(match[1]) if match else None
                if type(number) is not int or not 1 <= number <= 999 or number in numbers:
                    raise ValueError('存在缺失、重复或越界的分集序号，请检查范围或填写起始序号')
                numbers.add(number)
            after.update(kind=kind, collection='' if kind=='movie' else collection, number=number)
            changes.append(dict(device=device, relative=relative, revision=revision, before=before, after=after, alias=item['alias'],
                                title=(before or {}).get('title') or meta.get('title') or path.stem))
        digest = hashlib.sha256(json.dumps([snapshot, changes], sort_keys=True).encode()).hexdigest()
        return changes, digest

    def review(self, snapshot, selected, kind, collection, start=None):
        with self.db() as c:
            changes, digest = self.build(c, snapshot, selected, kind, collection, start)
        return dict(items=changes, digest=digest)

    def apply(self, snapshot, selected, kind, collection, start, digest):
        with self.db() as c:
            c.execute('BEGIN IMMEDIATE')
            changes, current = self.build(c, snapshot, selected, kind, collection, start)
            if digest != current:
                raise ValueError('范围或修正内容已变化，请重新预览')
            changed = [item for item in changes if item['before'] != item['after']]
            if not changed:
                raise ValueError('所选文件已采用这些建议')
            for item in changed:
                c.execute('INSERT OR REPLACE INTO inventory_annotations VALUES(?,?,?)',
                          (item['device'],item['relative'],json.dumps(item['after'])))
            ident = uuid.uuid4().hex
            c.execute('INSERT INTO inventory_annotation_batches VALUES(?,?,?,?,?,?)',
                      (ident,time.time(),'applied',changed[0]['after']['collection'] or '独立影片',len(changed),json.dumps(changed)))
        return dict(id=ident, total=len(changed))

    def history(self, offset=0):
        with self.db() as c:
            return [dict(row) for row in c.execute("""SELECT id,created,state,label,total
                FROM inventory_annotation_batches ORDER BY created DESC,id DESC LIMIT 20 OFFSET ?""",
                (max(0,int(offset)),))]

    def undo(self, ident):
        with self.db() as c:
            c.execute('BEGIN IMMEDIATE')
            batch = c.execute('SELECT state,changes FROM inventory_annotation_batches WHERE id=?',(ident,)).fetchone()
            if not batch or batch['state'] != 'applied':
                raise ValueError('该批次已撤销或不存在')
            for item in json.loads(batch['changes']):
                key = (item['device'],item['relative'])
                self.check_revision(c,*key,item['revision'])
                row = c.execute('SELECT payload FROM inventory_annotations WHERE device_id=? AND relative_path=?', key).fetchone()
                if not row or json.loads(row[0]) != item['after']:
                    raise ValueError('文件的整理建议已被再次编辑，本次撤销已取消')
                if item['before'] is None:
                    c.execute('DELETE FROM inventory_annotations WHERE device_id=? AND relative_path=?', key)
                else:
                    c.execute('UPDATE inventory_annotations SET payload=? WHERE device_id=? AND relative_path=?',
                              (json.dumps(item['before']), *key))
            c.execute("UPDATE inventory_annotation_batches SET state='undone' WHERE id=?",(ident,))
        return dict(id=ident, state='undone')
