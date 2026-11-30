"""Collect timed health, catalog, details, playback and download probes."""

import argparse
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import time
from contextlib import closing
from urllib.request import Request


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from service_control import LOCAL_HTTP, local_instance, stop
from velvet.windows_delivery import verify_port


def collect(output, port, seconds, period, films):
    verify_port(port)
    output.mkdir(parents=True)
    data = output / 'data'
    media = output / 'media'
    media.mkdir()
    data.mkdir()
    (data / 'settings.json').write_text('{"auto_scrape":false,"online":false}', encoding='utf-8')
    sample = media / 'Synthetic-00001.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=240x136:r=24', '-t', '3',
                    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', str(sample)], check=True, timeout=20)
    env = dict(os.environ, VELVET_DATA=str(data), VELVET_SERVER='0', VELVET_BIND='127.0.0.1', PYTHONUTF8='1')
    subprocess.run([sys.executable, '-c', 'import app'], cwd=ROOT, env=env, check=True, timeout=25)
    with closing(sqlite3.connect(data / 'library.db')) as db, db:
        db.execute('INSERT INTO folders(path) VALUES(?)', (str(media),))
        db.execute("INSERT INTO library_settings(path,name,automation) VALUES(?,'Synthetic','off')", (str(media),))
        db.executemany('INSERT INTO videos(path,title,code,size,duration,width,height) VALUES(?,?,?,?,3,240,136)', (
            (str(media / f'Synthetic-{index:05}.mp4'), f'Synthetic {index:05}', f'FIX-{index:05}', sample.stat().st_size)
            for index in range(1, films + 1)
        ))
    version = (ROOT / 'VERSION').read_text('utf-8-sig').strip()
    commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    paths = {'health': '/api/health', 'catalog': '/api/library/query?collections=off',
             'details': '/api/library/detail?id=1', 'range': '/media/1', 'download': '/media/1?download=1'}
    counts = {name: {'pass': 0, 'fail': 0} for name in paths}
    with (output / 'stdout.log').open('w') as stdout, (output / 'stderr.log').open('w') as stderr:
        process = subprocess.Popen([sys.executable, str(ROOT / 'app.py'), '--no-browser', '--port', str(port)],
                                   cwd=ROOT, env=env, stdout=stdout, stderr=stderr)
        try:
            until = time.monotonic() + 50
            while True:
                try:
                    base = local_instance(data)['url']
                    break
                except (OSError, KeyError, ValueError):
                    if process.poll() is not None or time.monotonic() >= until:
                        raise RuntimeError('Synthetic service could not start') from None
                    time.sleep(.25)
            with LOCAL_HTTP.open(base + paths['catalog'], timeout=45) as response:
                assert json.load(response)['items']
            start = time.monotonic()
            (output / 'started.json').write_text(json.dumps({'version': version, 'commit': commit,
                   'start_epoch': time.time(), 'duration_seconds': seconds, 'count': films}), encoding='utf-8')
            with (output / 'samples.jsonl').open('w', encoding='utf-8', buffering=1) as samples:
                while True:
                    for name, path in paths.items():
                        tick, error = time.monotonic(), ''
                        try:
                            partial = name in ('range', 'download')
                            request = Request(base + path, headers={'Range': 'bytes=0-511'} if partial else {})
                            with LOCAL_HTTP.open(request, timeout=10) as response:
                                if partial:
                                    assert response.status == 206 and len(response.read()) == 512
                                    if name == 'download':
                                        assert response.headers.get('Content-Disposition', '').startswith('attachment;')
                                else:
                                    result = json.load(response)
                                    assert {'health': 'ok', 'catalog': 'items', 'details': 'detail'}[name] in result
                        except (OSError, ValueError, AssertionError) as failure:
                            error = type(failure).__name__
                        counts[name]['fail' if error else 'pass'] += 1
                        samples.write(json.dumps({'elapsed_seconds': round(tick-start, 3), 'probe': name,
                                                  'ms': round((time.monotonic()-tick)*1000, 2), 'error': error}) + '\n')
                    elapsed = time.monotonic() - start
                    if elapsed >= seconds:
                        break
                    time.sleep(min(period, seconds - elapsed))
            (output / 'summary.json').write_text(json.dumps({'version': version, 'commit': commit,
                  'elapsed_seconds': elapsed, 'probes': counts, 'synthetic_files': films}, indent=2), encoding='utf-8')
        finally:
            if process.poll() is None:
                stop(data, 30)
                process.wait(timeout=10)
    if any(probe['fail'] for probe in counts.values()):
        raise ValueError('Synthetic soak reported failed probes; check summary.json and samples.jsonl')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--port', required=True, type=int)
    parser.add_argument('--seconds', type=int, default=86400)
    parser.add_argument('--period', type=int, default=30)
    parser.add_argument('--films', type=int, default=2500)
    args = parser.parse_args()
    if min(args.seconds, args.period, args.films) < 1 or not 1 <= args.port <= 65535:
        parser.error('Specify a positive duration, interval, film count and a valid port')
    collect(args.output.resolve(), args.port, args.seconds, args.period, args.films)
