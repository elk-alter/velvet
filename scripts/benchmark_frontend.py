"""Read-only Edge benchmark fixture. Only the controller owns its temporary directory."""
from dataclasses import replace
import json
from frontend_bundle import asset_type
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import threading
import time
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'frontend' / 'dist'


def serve(root, phase):
    sys.path.insert(0, str(ROOT))
    os.environ.update(VELVET_SERVER='0', VELVET_DATA=str(root / 'data'), VELVET_BIND='127.0.0.1', VELVET_PORT='11252')
    import app
    from velvet.data_guard import DataGuard
    from benchmark_library import peak_memory
    with DataGuard(app.DATA):
        if phase == 'seed':
            with app.db() as c:
                c.executemany('INSERT INTO videos(path,title,size,mtime,height,duration,code) VALUES(?,?,?,?,?,?,?)',
                              ((str(root / 'Synthetic-Media' / f'{i}.mp4'), f'Example {i}', 1048576, 1,
                                1080, 1200, f'DEMO-{i}') for i in range(50000)))
            return
        state = {}
        original = app.BROWSE.refresh

        def measure_refresh():
            start = time.perf_counter()
            try:
                return original()
            finally:
                state.setdefault('firstRefreshMs', round(1000 * (time.perf_counter() - start), 1))

        app.BROWSE.refresh = measure_refresh

        class Fixture(app.Handler):
            def do_POST(self):
                self.send({}, status=403)
                self.finish_rejected_post()

            def do_GET(self):
                if self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}':
                    return self.send({}, status=403)
                path = urlsplit(self.path).path
                if path.startswith('/thumb/'):
                    return self.send(b'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><rect width="400" height="600" fill="#506674"/></svg>', 'image/svg+xml')
                if path.startswith('/app/') or path.startswith('/assets/'):
                    target = DIST / 'index.html' if path.startswith('/app/') else DIST / 'assets' / Path(path).name
                    if not target.is_file():
                        return self.send({}, status=404)
                    return self.send(target.read_bytes(), asset_type(target))
                if path == '/metrics':
                    return self.send(dict(state, peakBytes=peak_memory()))
                if path in ('/api/library/query-progress', '/api/library/query', '/api/library/detail', '/api/library/facets'):
                    return super().do_GET()
                self.send({}, status=404)

        class Server(app.LocalServer):
            daemon_threads = False

        with Server(('127.0.0.1', 0), Fixture) as server:
            app.RUNTIME = replace(app.RUNTIME, port=server.server_port)
            print(f'http://127.0.0.1:{server.server_port}', flush=True)
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            try:
                sys.stdin.readline()
            finally:
                server.shutdown()
                worker.join()


def benchmark():
    # Build the input rows out of band. Both actual browser runs start a fresh process.
    with TemporaryDirectory(prefix='velvet-edge-bench-') as directory:
        root = Path(directory).resolve()
        args = [sys.executable, '-X', 'utf8', __file__, str(root)]
        subprocess.run([*args, 'seed'], check=True)
        for stage in ('cold', 'retained'):
            import sqlite3
            from contextlib import closing
            with closing(sqlite3.connect(root / 'data' / 'library.db')) as c:
                assert c.execute('SELECT count(*) FROM videos').fetchone()[0] == 50000
                for table in ('media_links', 'browse_projection'):
                    assert c.execute('SELECT count(*) FROM ' + table).fetchone()[0] == (0 if stage == 'cold' else 50000)
            print(json.dumps({'ready': stage}), flush=True)
            if sys.stdin.readline().strip() != 'start':
                return
            started = time.perf_counter()
            with subprocess.Popen([*args, stage], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as child:
                try:
                    url = child.stdout.readline().strip()
                    if not url.startswith('http://127.0.0.1:'):
                        raise RuntimeError('benchmark did not start')
                    print(json.dumps({'origin': url, 'startup': round(1000 * (time.perf_counter()-started), 1)}), flush=True)
                    if not sys.stdin.readline():
                        return
                finally:
                    child.communicate('stop\n')
            if child.returncode:
                raise RuntimeError('benchmark exited abnormally')


if __name__ == '__main__':
    if len(sys.argv) == 1:
        benchmark()
    elif len(sys.argv) == 3 and sys.argv[2] in ('seed', 'cold', 'retained'):
        root = Path(sys.argv[1]).resolve()
        if not root.name.startswith('velvet-edge-bench-'):
            raise ValueError('invalid fixture')
        serve(root, sys.argv[2])
