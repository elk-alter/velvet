"""Serve the frontend review against disposable synthetic media on loopback."""
from dataclasses import replace
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from io import BytesIO
import argparse
import json
import shutil
import subprocess
import sys
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.frontend_share import PreviewShare
from scripts.frontend_bundle import asset_type
from scripts.check_cinema_browser import ArchiveTests, seed
from velvet.local_media_access import local_directory, directory_page


def seed_recovery(fixture):
    """Prepare a paused group and a cancelled byte copy in the disposable sandbox."""
    from velvet.organization_executor import CopyExecutor
    app = fixture.app
    org = app.ORGANIZATION
    for title in ('Paused', 'Fragments', 'Relocated'):
        folder = fixture.root.parent / title
        target = fixture.root.parent / (title + ' output')
        folder.mkdir()
        target.mkdir()
        shutil.copyfile(fixture.root / 'sample.mp4', folder / 'CHECK-101.mp4')
        if title == 'Paused':
            (folder / 'CHECK-101.srt').write_text('synthetic subtitles', encoding='utf-8')
            shutil.copyfile(fixture.root / 'sample.mp4', folder / 'CHECK-102.mp4')
        device = app.INVENTORY.register(str(folder), title)
        app.INVENTORY.scan(device, hashing=True)
        plan = app.INVENTORY.plan(device, str(target), layout='code')
        draft = org.prepare(plan['id'], plan['digest'], list(range(len(plan['entries']))), 'copy')
        job = org.approve(draft['id'], draft['digest'])
        if title in ('Paused', 'Relocated'):
            org.control(job, 'pause')
            if title == 'Relocated':
                moved = folder.rename(folder.with_name('Reconnected'))
                check = app.INVENTORY.remap_preview(device, str(moved))
                app.INVENTORY.remap(device, str(moved), check['previous_identity'], check['digest'], True)
        else:
            def interrupt(stage, ident, *_):
                if stage == 'copying':
                    org.jobs.request_cancel(ident)
            CopyExecutor(org.jobs, org.bind_copy, interrupt).run(job)


def seed_scrape(fixture, art, extended):
    """Use actual retry reservations and repair locks with a local transport only."""
    app = fixture.app
    now = time.time()
    with app.db() as c:
        for i in range(1, 59 if extended else 36):
            code = f'DEMO-{i:03}'
            if i > 36:
                file = fixture.root / (code + '.mp4')
                shutil.copyfile(fixture.root / 'sample.mp4', file)
                c.execute('INSERT INTO videos(path,title,size,mtime,code) VALUES(?,?,?,?,?)',
                          (str(file),code,file.stat().st_size,file.stat().st_mtime,code))
            if i == 36:
                continue
            reason = {1:'not_found',2:'restricted',3:'needs_review',4:'identity_mismatch'}.get(i,'retryable')
            c.execute("""INSERT INTO scrape_jobs(code,status,remote_id,engine,retry_kind,error,created,updated)
                         VALUES(?,'failed',?,'builtin',?,'合成任务',?,?)""",(code, i, reason, now, now))
        c.execute("""INSERT INTO scrape_jobs(code,status,remote_id,engine,created,updated)
                     VALUES('DEMO-005','running',200,'builtin',?,?)""", (now,now))
        c.execute("UPDATE videos SET locked_fields=? WHERE id=2", (json.dumps(['actors']),))
        for ident in (1, 2):
            path = fixture.root / f'DEMO-{ident:03}.mp4'
            c.execute('UPDATE videos SET mtime=? WHERE id=?', (path.stat().st_mtime,ident))

    def local_engine(path, data=None):
        if path != 'tasks' or not data or data.get('type') != 'scrape':
            raise ValueError('隔离候选仅提供合成队列')
        with app.db() as c:
            ident = c.execute('SELECT MAX(id) FROM scrape_jobs').fetchone()[0]
        return {'id':10000 + ident, 'status':'queued'}

    def cover(row):
        shutil.copyfile(art / 'poster2.jpg', app.DATA / f"{row['id']}-cover.jpg")
        return {'fetched':1, 'failed':0}

    from velvet import network_checks

    def synthetic_probe(source, proxy, **options):
        failures = {'javdb':'login_required', 'airav':'timeout'}
        return {'source_id':source, 'status':'failed' if source in failures else 'ok',
                'reason':failures.get(source,''), 'elapsed_ms':20 + len(source)}

    network_checks.probe = synthetic_probe
    app.amane_request = local_engine
    app.REPAIR.online = lambda code: {'actors':['样片演员'], 'tags':['合成标签'],
        'field_sources':{'actors':'合成来源','tags':'合成来源'}}
    app.REPAIR.cover = cover


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=11252)
    parser.add_argument('--maintenance', action='store_true', help='start with idle synthetic jobs for backup checks')
    parser.add_argument('--large-retry', action='store_true', help='seed a second batch of retryable fixture jobs')
    parser.add_argument('--bundles', type=Path, nargs='+', help='offline rehearsal zips, ephemeral test port only')
    args = parser.parse_args()
    if args.bundles and (args.port != 0 or len(args.bundles) > 2):
        parser.error('offline rehearsal needs one or two builds and an ephemeral port')
    if args.port not in (0,11252):
        parser.error('use the review port or an ephemeral test port')
    fixture = ArchiveTests()
    fixture.setUp()
    try:
        seed(fixture)
        app = fixture.app
        import_root = fixture.root.parent / '样片导入'
        import_root.mkdir()
        (import_root / '空目录').mkdir()
        for name in ('FJ-701', 'FJ-702'):
            shutil.copyfile(fixture.root / 'sample.mp4', import_root / (name + '.mp4'))
        batch_root = fixture.root.parent / 'Batch'
        batch_root.mkdir()
        for number in range(701, 713):
            shutil.copyfile(fixture.root / 'sample.mp4', batch_root / f'DEMO-{number}.mp4')
        test_target = fixture.root.parent / 'Test output'
        conflict = test_target / 'DEMO-701' / 'DEMO-701.mp4'
        conflict.parent.mkdir(parents=True)
        conflict.write_bytes(b'occupied')
        sources = [fixture.source, import_root, batch_root]
        targets = [fixture.target, test_target]
        roots = [fixture.root, import_root, batch_root, test_target]
        app.remote_metadata = lambda *_: {}
        app.directory_roots = lambda *_: roots
        art = ROOT / 'frontend' / 'fixtures'
        for index in range(1, 37):
            name = 'hero.jpg' if index in (6, 36) else f'poster{index % 5}.jpg'
            shutil.copyfile(art / name, app.DATA / f'{index}-cover.jpg')
        # These two versions are used for the continuous-playback review.
        # A short moving test pattern repeats inside a seekable synthetic film.
        pattern = fixture.root / 'motion-fixture.mkv'
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
                        'testsrc2=s=192x108:r=5', '-t', '4', '-c:v', 'libx264',
                        '-crf', '36', '-pix_fmt', 'yuv420p', str(pattern)], check=True)
        first = fixture.root / 'DEMO-006.mp4'
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-stream_loop', '-1', '-i', str(pattern),
                        '-t', '5680', '-c', 'copy', '-movflags', '+faststart', str(first)], check=True)
        second = fixture.root / 'DEMO-036.mp4'
        shutil.copyfile(first, second)
        second.with_suffix('.srt').write_text('1\n00:00:00,000 --> 00:00:45,000\n合成字幕\n', encoding='utf-8')
        with app.db() as conn:
            for row_id, file in [(6, first), (36, second)]:
                conn.execute('UPDATE videos SET size=?,mtime=? WHERE id=?',
                             (file.stat().st_size, file.stat().st_mtime, row_id))
            # Distinct scopes for favorite, watched and overlapping tag filters.
            conn.execute("UPDATE videos SET favorite=1 WHERE id IN (3, 4)")
            conn.execute("UPDATE videos SET tags='风景,夜景' WHERE id IN (6, 36)")
            conn.execute("UPDATE videos SET tags='风景,旅途' WHERE id IN (3, 4)")
            conn.execute("UPDATE videos SET amane_snapshot=? WHERE id IN (6,36)",
                         (json.dumps(dict(series='山海之间', directors=['周远'])),))
            conn.execute("UPDATE videos SET auto_tags='超高清' WHERE id=6")
            conn.execute("INSERT OR REPLACE INTO actor_profiles(name,error) VALUES(?,?)",('白川','合成网络错误，可重试'))
            collection = fixture.root / '海岸合集'
            collection.mkdir()
            for video_id in (9, 10):
                old = fixture.root / f'DEMO-{video_id:03}.mp4'
                new = collection / old.name
                old.rename(new)
                conn.execute("UPDATE videos SET path=? WHERE id=?", (str(new), video_id))
                conn.execute("UPDATE media_assets SET relation_path=? WHERE video_id=?", (str(new), video_id))
            conn.execute("UPDATE videos SET source='filename' WHERE id=9")
        # Never contact external portrait or discovery providers during review.
        def review_artwork(url, target, engine, referer):
            shutil.copyfile(art / 'poster2.jpg', target)
            return True
        app.ARTWORK.fetcher = review_artwork
        with app.db() as conn:
            conn.execute("INSERT INTO artwork_jobs(video_id,ordinal,url,engine,status) VALUES(6,1,'fixture://still','local','failed')")
        app.PEOPLE.request = None
        app.PEOPLE.index = lambda: {}
        app.DISCOVERY.config = lambda: {'scrape_sources': ['javbus']}
        def local_releases(site, follow, anchors, link):
            return '', [
                dict(code='DEMO-006', title='月台尽头', release='2024-10-02', url=''),
                dict(code='DEMO-102', title='冬日来信', release='2026-11-11', url=''),
            ]
        app.DISCOVERY.lookup = local_releases
        seed_scrape(fixture, art, args.large_retry)
        if args.maintenance:
            with app.db() as c:
                c.execute("UPDATE scrape_jobs SET status='failed' WHERE status='running'")
        app.REVIEW.mark([6], flag='replace', note='合成审阅样本')
        app.BROWSE.refresh()
        shutil.copyfile(fixture.root / 'sample.mp4', fixture.source / 'DEMO-123.mp4')
        (fixture.source / 'DEMO-123.nfo').write_text('<movie/>', encoding='utf-8')
        fixture.scan()
        if args.port == 0 and not args.maintenance:
            seed_recovery(fixture)
        dist = ROOT / 'frontend' / 'dist'
        if args.bundles:
            from scripts.frontend_bundle import unpack
            versions = [unpack(path, fixture.root.parent) for path in args.bundles]
            dist = versions[0]
        port = args.port
        origin = f'http://127.0.0.1:{port}'

        class ReviewHandler(app.Handler):
            def do_GET(self):
                if self.headers.get('Host') != getattr(self.server, 'host', origin.split('//')[1]):
                    return self.send({}, status=403)
                path = urlsplit(self.path).path
                if path == '/fixture':
                    return self.send(dict(token=app.TOKEN, source=str(fixture.source), target=str(fixture.target)))
                if path == '/api/storage/directories':
                    query = parse_qs(urlsplit(self.path).query)
                    try:
                        page = directory_page(query.get('path', [''])[0], roots, query.get('offset', [0])[0])
                        for item in page['items']:
                            if Path(item['path']) in roots:
                                item['name'] = Path(item['path']).name
                        return self.send(dict(page, native=False))
                    except (OSError, ValueError) as error:
                        return self.send({'error': str(error)}, status=400)
                if path in ('/api/context', '/api/lan/status', '/api/lan/setup', '/api/settings', '/api/backups', '/api/diagnostics', '/api/source-catalog', '/api/scrape-sites', '/api/network', '/api/amane-jobs', '/api/file-review', '/api/duplicates', '/api/libraries', '/api/library-files', '/api/health', '/api/tasks', '/api/library-revision',
                            '/api/library/suggestions', '/api/library/query-progress', '/api/library/random', '/api/library/movie', '/api/library/relationship-options', '/api/playback-info',
                            '/api/playback-subtitle', '/api/actor-sync-status', '/api/discovery', '/api/discovery/settings',
                            '/api/actor-governance', '/api/tag-rules', '/api/playback-history', '/api/library/facets', '/api/library/query', '/api/library/detail', '/api/categories', '/api/actors',
                            '/api/storage', '/api/storage/device', '/api/storage/query', '/api/storage/file',
                            '/api/storage/indexed-file', '/api/storage/video', '/api/storage/locate', '/api/storage/errors',
                            '/api/storage/scan-batch', '/api/storage/comparisons', '/api/storage/relink',
                            '/api/organization/preview', '/api/organization/recovery-options',
                            '/api/organization/jobs', '/api/organization/job', '/api/organization/draft') or path.startswith(('/api/video-artwork/', '/actor-image/', '/thumb/', '/media/')):
                    return super().do_GET()
                if path.startswith('/assets/'):
                    file = dist / 'assets' / Path(path).name
                    if not file.is_file():
                        return self.send({}, status=404)
                    return self.send(file.read_bytes(), asset_type(file))
                if path == '/' or path.startswith('/app/'):
                    return self.send((dist / 'index.html').read_bytes(), 'text/html; charset=utf-8')
                return self.send({}, status=404)

            def do_POST(self):
                if self.headers.get('Host') != getattr(self.server, 'host', origin.split('//')[1]) or self.headers.get('Origin') != getattr(self.server, 'origin', origin):
                    return self.send({}, status=403)
                if self.path in ('/api/backup', '/api/backup-validate', '/api/backup-cleanup-preview',
                                 '/api/backup-cleanup', '/api/restore-preview', '/api/network/check', '/api/auto-scrape', '/api/scraping-options',
                                 '/api/scrape/recommended', '/api/scrape-sites', '/api/amane-retry-filter-preview', '/api/amane-retry-preview',
                                 '/api/scrape-retry-batch', '/api/scrape-retry-stop', '/api/amane-submit',
                                 '/api/metadata-repair/preview', '/api/metadata-repair/confirm',
                                 '/api/metadata-repair/status', '/api/metadata-repair/step',
                                 '/api/file-review/check', '/api/file-review/mark', '/api/file-review/automatic-mark',
                                 '/api/file-review/target', '/api/file-review/cancel', '/api/file-review/resume',
                                 '/api/duplicates-scan', '/api/duplicates-choice', '/api/storage/selection', '/api/storage/scan-batch', '/api/storage/prefer',
                                 '/api/storage/revise', '/api/storage/relink', '/api/organization/prefer',
                                 '/api/organization/selection-review', '/api/organization/prepare', '/api/organization/approve',
                                 '/api/organization/control', '/api/organization/skip-preview', '/api/organization/skip',
                                 '/api/organization/cleanup-preview', '/api/organization/cleanup',
                                 '/api/organization/archive-preview', '/api/organization/archive-approve',
                                 '/api/organization/auto-archive/migration-page',
                                 '/api/library/selection', '/api/library/selection-favorite', '/api/library/collection-cover',
                                 '/api/edit', '/api/artwork-retry', '/api/preferred-version', '/api/relationships',
                                 '/api/relationships-reset', '/api/relationships-undo', '/api/actor-edit', '/api/actor-portrait', '/api/actors-sync', '/api/category-favorite',
                                 '/api/discovery/follow', '/api/discovery/unfollow', '/api/discovery/ignore',
                                 '/api/discovery/schedule', '/api/discovery/refresh', '/api/discovery/link',
                                 '/api/actor-governance/preview', '/api/actor-governance/apply', '/api/actor-governance/undo',
                                 '/api/catalog-tags/preview', '/api/catalog-tags/apply', '/api/catalog-tags/undo-preview',
                                 '/api/catalog-tags/undo', '/api/movie-flag', '/api/playback-history', '/api/progress', '/api/organization/undo-preview', '/api/organization/undo-approve'):
                    return super().do_POST()
                try:
                    size = int(self.headers.get('Content-Length', 0))
                    if not 0 < size <= 2 * 1024 * 1024:
                        return self.send({}, status=400)
                    raw = self.rfile.read(size)
                    data = json.loads(raw)
                    if not isinstance(data, dict):
                        raise ValueError('请求参数无效')
                    if self.path == '/api/lan/control' and data.get('action') in ('start-managed', 'stop'):
                        pass
                    elif self.path == '/api/settings' and set(data) == {'interval'}:
                        pass
                    elif self.path == '/api/restore' and args.maintenance and isinstance(data.get('reconciliation'), dict):
                        pass
                    elif self.path == '/api/amane-settings' and set(data) <= {'proxy', 'engine'}:
                        pass
                    elif self.path == '/api/task-cancel' and data.get('kind') == 'duplicates':
                        pass
                    elif self.path in ('/api/storage/register-preview', '/api/storage/register',
                                     '/api/storage/remap-preview', '/api/storage/remap'):
                        local_directory(data.get('path', ''), sources)
                    elif self.path in ('/api/storage/query-plan', '/api/organization/auto-archive/preview',
                                       '/api/organization/auto-archive/migration-preview'):
                        if self.path != '/api/storage/query-plan' or data.get('operation') != 'keep' or data.get('target'):
                            local_directory(data.get('target', ''), targets)
                    elif self.path in ('/api/organization/recovery-map-preview', '/api/organization/recovery-map'):
                        options = app.ORGANIZATION.recovery_options(data.get('id'))['roots']
                        replacements = data.get('replacements')
                        if not isinstance(replacements, dict) or not replacements or any(
                                value not in [item['path'] for item in options.get(key, [])]
                                for key, value in replacements.items()):
                            raise ValueError('只能选择本任务已核对的合成目录')
                    elif self.path == '/api/organization/auto-archive/migration-approve':
                        # The isolated preview has no background scheduler.
                        pass
                    elif self.path in ('/api/libraries', '/api/library-scan', '/api/remove-folder',
                                       '/api/directory-preview', '/api/collection-rule',
                                       '/api/exclusion-preview', '/api/excluded-directories'):
                        if not isinstance(data.get('path'), str) or 'id' in data:
                            raise ValueError('请选择合成目录')
                        local_directory(data['path'], [fixture.root, import_root])
                    else:
                        return self.send({}, status=404)
                    original = self.rfile
                    try:
                        self.rfile = BytesIO(raw)
                        result = super().do_POST()
                        if self.path == '/api/organization/auto-archive/migration-approve':
                            app.ORGANIZATION.start()
                        return result
                    finally:
                        self.rfile = original
                except (ValueError, OSError, KeyError) as error:
                    return self.send({'error': str(error)}, status=400)

        app.LAN = PreviewShare(app, ReviewHandler, dist)

        class ReviewServer(app.LocalServer):
            # Drain the last HTTP readers before removing the temporary SQLite file.
            daemon_threads = False

        with ReviewServer(('127.0.0.1', port), ReviewHandler) as server:
            origin = f'http://127.0.0.1:{server.server_port}'
            app.RUNTIME = replace(app.RUNTIME, port=server.server_port)
            print(origin, flush=True)
            if args.port == 0:
                def stop_after_tests():
                    nonlocal dist
                    # The controlling test owns stdin. Never expose a build switch via HTTP.
                    for line in sys.stdin.buffer:
                        if args.bundles and line.strip() in (b'0', b'1') and int(line) < len(versions):
                            dist = versions[int(line)]
                            print(dist.name, flush=True)
                    server.shutdown()
                threading.Thread(target=stop_after_tests, daemon=True).start()
            server.serve_forever()
    finally:
        app = fixture.app
        app.LAN.close()
        app.DUP_CANCEL.set()
        app.REVIEW.stop()
        app.ORGANIZATION.stop()
        if app.ORGANIZATION.thread:
            app.ORGANIZATION.thread.join(timeout=10)
        for lock in (app.RETRY_BATCHES.worker, app.DUP_LOCK, app.REVIEW.lock, app.LOCK):
            if not lock.acquire(timeout=15):
                raise RuntimeError('合成任务仍在运行，保留临时目录供核查')
            lock.release()
        fixture.tearDown()


if __name__ == '__main__':
    main()
