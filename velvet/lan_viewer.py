"""Read-only catalog for the LAN viewing identity."""

import json
from pathlib import Path

from .media_libraries import canonical
from .organization_preflight import no_links


PAGE_SIZE = 24
MEDIA_ROWS = """SELECT v.id,v.path,v.size,v.missing,v.duration,v.code,p.title,p.tags,p.actors,
                       p.resolution_label,l.movie_key,l.version_key,l.part_no
                FROM videos v JOIN browse_projection p ON p.video_id=v.id AND p.visible=1
                JOIN media_links l ON l.video_id=v.id"""


class ViewerScope:
    def __init__(self, policies, shared):
        self.shared = set(shared)
        self.short_prefixes = {}
        self.policies = sorted(
            [(canonical(p['path'], self.short_prefixes), p) for p in policies],
            key=lambda entry: len(entry[1]['path']), reverse=True,
        )

    def allowed_root(self, row, libraries):
        path = Path(row['path'])
        if not path.is_absolute() or '..' in path.parts:
            return None
        path = canonical(path, self.short_prefixes)
        for root, policy in self.policies:
            if path.is_relative_to(root):
                if policy['path'] in self.shared and libraries.included(path, policy, row['size'] or 0):
                    return root
                return None
        return None


class ViewerCatalog:
    def __init__(self, db, libraries, browse):
        self.db, self.libraries, self.browse = db, libraries, browse

    def asset(self, roots, ident):
        with self.db() as connection:
            row = connection.execute('SELECT path,size,missing FROM videos WHERE id=?', (ident,)).fetchone()
        if row:
            root = ViewerScope(self.libraries.policies(), roots).allowed_root(row, self.libraries)
            if root:
                return row, root
        return None

    @staticmethod
    def source(asset):
        if not asset or asset[0]['missing']:
            return None
        try:
            row, root = asset
            path = no_links(row['path'])
            return path if path.is_relative_to(root) and path.is_file() else None
        except (OSError, ValueError):
            return None

    @staticmethod
    def item(row):
        return {'id': row['id'], 'title': row['title'] or '未命名作品', 'code': row['code'] or '',
                'tags': json.loads(row['tags'] or '[]'), 'actors': json.loads(row['actors'] or '[]'),
                'resolution': row['resolution_label'] or '', 'duration': row['duration'] or 0,
                'part': row['part_no'], 'missing': bool(row['missing']),
                'poster': f"/thumb/{row['id']}-poster.jpg"}

    def listing(self, roots, query, offset):
        self.browse.refresh()
        scope = ViewerScope(self.libraries.policies(), roots)
        matches = {}
        query = query.strip().casefold()
        with self.db() as connection:
            for row in connection.execute(MEDIA_ROWS + ' ORDER BY COALESCE(v.missing,0),v.id DESC'):
                if row['movie_key'] in matches or not scope.allowed_root(row, self.libraries):
                    continue
                if query and not any(query in (row[field] or '').casefold() for field in ('title', 'code', 'tags', 'actors')):
                    continue
                matches[row['movie_key']] = self.item(row)
        return {'items': list(matches.values())[offset:offset + PAGE_SIZE], 'total': len(matches),
                'offset': offset, 'limit': PAGE_SIZE}

    def detail(self, roots, ident):
        if not self.asset(roots, ident):
            return None
        self.browse.refresh()
        scope = ViewerScope(self.libraries.policies(), roots)
        versions = {}
        selected = None
        with self.db() as connection:
            rows = connection.execute(MEDIA_ROWS + ' WHERE l.movie_key=(SELECT movie_key FROM media_links WHERE video_id=?)'
                                      ' ORDER BY l.part_no,v.id', (ident,))
            for row in rows:
                if not scope.allowed_root(row, self.libraries):
                    continue
                part = self.item(row)
                if row['id'] == ident:
                    selected = part
                versions.setdefault(row['version_key'], []).append(part)
        if selected:
            ordered = sorted(versions.values(), key=lambda parts: all(part['id'] != ident for part in parts))
            return {'selected': selected, 'versions': [{'parts': parts} for parts in ordered]}
