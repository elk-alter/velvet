"""Run the follow-to-discovery workflow against a temporary catalog and source HTML."""
from dataclasses import replace
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


async def fixture_html(client, url, **kwargs):
    if url == 'https://www.javbus.com/DEMO-101':
        return ('<p><span>識別碼:</span><span>DEMO-101</span></p>'
                '<a href="/star/person">Sample Actor</a><a href="/series/group">Sample Series</a>')
    if url in ('https://www.javbus.com/star/person', 'https://www.javbus.com/series/group'):
        return ''.join(f'<a class="movie-box" href="/DEMO-{i}"><img title="Work {i}">'
                       f'<div class="photo-info"><date>DEMO-{i}</date><date>2026-11-01</date></div></a>'
                       for i in (101, 102))
    raise AssertionError('Unexpected synthetic provider request')


with tempfile.TemporaryDirectory(prefix='velvet-discovery-') as directory:
    root = Path(directory)
    os.environ.update(VELVET_DATA=str(root / 'data'), VELVET_SERVER='0', VELVET_BIND='127.0.0.1')
    import app
    from velvet.scrapers.compat import HttpClient

    media = root / 'media'
    media.mkdir()
    app.LIBRARIES.save({'path': str(media), 'name': 'Synthetic', 'automation': 'off'})
    path = media / 'DEMO-777' / 'DEMO-101.mp4'
    path.parent.mkdir()
    path.write_bytes(b'synthetic')
    with app.db() as c:
        snapshot = {'series': 'Sample Series', 'raw': {'javbus': {'source_url': 'https://www.javbus.com/DEMO-101'}}}
        c.execute('INSERT INTO videos(path,title,code,actors,source,amane_snapshot,size,mtime) VALUES(?,?,?,?,?,?,?,?)',
                  (str(path), 'Work 101', 'DEMO-101', 'Sample Actor', 'online', json.dumps(snapshot), 9, 1))
    app.PEOPLE.start = lambda *args, **kwargs: False
    server = app.LocalServer(('127.0.0.1', 0), app.Handler)
    app.RUNTIME = replace(app.RUNTIME, port=server.server_port)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with patch.object(HttpClient, 'get_html', fixture_html):
            for width in (1280, 390):
                subprocess.run(['node', str(ROOT / 'scripts' / 'check_discovery.cjs')], check=True, timeout=120,
                               env=dict(os.environ, VELVET_TEST_PORT=str(server.server_port), VELVET_TEST_WIDTH=str(width)))
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
