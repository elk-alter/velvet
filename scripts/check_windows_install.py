"""Launch an isolated Windows installation, upgrade Alpha.16 and switch back."""

import argparse
import hashlib
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import zipfile
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from service_control import LOCAL_HTTP, local_instance, stop


def port():
    while True:
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            number = probe.getsockname()[1]
        if number not in (8765, 11250, 11252):
            return number


def check_ui(source, slot):
    manifest = source / 'windows' / 'frontend.json'
    if not manifest.is_file():
        return
    expected = json.loads(manifest.read_bytes())
    assert slot['frontend'] == expected['id']
    origin = local_instance(Path(slot['data']))['url']
    for name, digest in expected['files'].items():
        route = '/app/library' if name == 'index.html' else '/' + name
        with LOCAL_HTTP.open(origin + route, timeout=10) as response:
            assert hashlib.sha256(response.read()).hexdigest() == digest, name
    print(f"Verified {len(expected['files'])} frontend files for {slot['frontend']}", flush=True)


def run(root, source, wheelhouse, baseline='v0.1.0-alpha.16'):
    alpha = root / 'alpha'
    revision = root / 'alpha.zip'
    subprocess.run(['git', 'archive', '--format=zip', f'--output={revision}', baseline], cwd=ROOT, check=True)
    with zipfile.ZipFile(revision) as archive:
        archive.extractall(alpha)
    original = root / ('oldslot-' * 29)  # 232-character component from a long upgrade history
    original.mkdir()
    settings = json.dumps({'auto_scrape': False, 'online': False})
    (original / 'settings.json').write_text(settings, encoding='utf-8')
    media = root / 'fixture.mp4'
    content = b'video-install-upgrade-fixture'
    media.write_bytes(content)
    old_env = dict(os.environ, VELVET_DATA=str(original), VELVET_SERVER='0', VELVET_BIND='127.0.0.1', PYTHONUTF8='1')
    subprocess.run([sys.executable, '-c',
                    ('import app,sys; c=app.db(); c.execute("INSERT INTO videos(path,title,favorite) VALUES(?,?,1)",'
                    '(sys.argv[1],"Install fixture")); c.commit(); c.close()'), str(media)],
                   cwd=alpha, env=old_env, check=True, timeout=20)
    # A paused legacy rule must retain its layout and opt-in state on both slots.
    with closing(sqlite3.connect(original / 'library.db')) as db:
        legacy_rule=db.execute("SELECT 1 FROM sqlite_master WHERE name='auto_archive_rules'").fetchone()
        if legacy_rule:
            db.execute("""INSERT INTO auto_archive_rules(device,target,layout,proofs,enabled)
                          VALUES('synthetic-paused',?,'actor-code','[]',0)""",(str(root / 'fixture-target'),))
            db.commit()
    home = root / 'local programs' / 'Velvet'
    install_env=dict(os.environ)
    install_env.pop('PYTHONPATH',None)
    setup = [sys.executable, str(source / 'windows' / 'setup_velvet.py'), '--yes', '--home', str(home)]
    if wheelhouse:
        setup.extend(['--wheelhouse', str(wheelhouse)])
    port_number = port()
    subprocess.run([sys.executable, str(alpha / 'service_control.py'), 'start', '--data', str(original),
                    '--port', str(port_number)], cwd=alpha, env=old_env, check=True, timeout=60)
    snapshots = [original]
    try:
        subprocess.run(setup + ['--data', str(original), '--previous-program', str(alpha), '--port', str(port_number)],
                       check=True, timeout=160, env=install_env)
        state = json.loads((home / 'active.json').read_text('utf-8'))
        candidate = Path(state['current']['data'])
        snapshots.append(candidate)
        check_ui(source, state['current'])
        assert candidate != original and len(candidate.name) < 64
        assert (candidate / 'settings.json').read_text('utf-8') == settings
        assert (original / 'settings.json').read_text('utf-8') == settings
        if legacy_rule:
            with closing(sqlite3.connect(candidate/'library.db')) as db:
                assert db.execute("SELECT layout,enabled,options FROM auto_archive_rules WHERE device='synthetic-paused'").fetchone()==('actor-code',0,'{}')
        with LOCAL_HTTP.open(local_instance(candidate)['url'] + '/api/library', timeout=10) as response:
            videos = json.load(response)['videos']
        assert len(videos) == 1 and videos[0]['favorite']
        control = ['powershell.exe', '-NoProfile', '-File', str(home / 'Control-Velvet.ps1')]
        for action in ('status', 'restart', 'stop'):
            subprocess.run(control + [action], check=True, timeout=70)
        archive = root / 'full-backup.zip'
        for action in ('backup-full', 'verify-full', 'restore-full'):
            subprocess.run(control + [action, '-Archive', str(archive)], check=True, timeout=45)
        subprocess.run(control + ['start'], check=True, timeout=70)
        check_ui(source, state['current'])
        subprocess.run(setup + ['rollback', '--confirm-rollback'], check=True, timeout=70)
        assert json.loads((home / 'active.json').read_text('utf-8'))['current']['data'] == str(original)
        assert local_instance(original)['url'].endswith(':' + str(port_number))
        assert (candidate / 'library.db').is_file() and media.read_bytes() == content
        if legacy_rule:
            with closing(sqlite3.connect(original/'library.db')) as db:
                assert db.execute("SELECT layout,enabled FROM auto_archive_rules WHERE device='synthetic-paused'").fetchone()==('actor-code',0)
    finally:
        for data in snapshots:
            if (data / 'runtime-instance.json').is_file():
                stop(data, 30)

    new_home = root / 'fresh setup'
    empty = root / 'empty data'
    empty_port = port()
    fresh = [sys.executable, str(source / 'windows' / 'setup_velvet.py'), '--yes', '--home', str(new_home),
             '--data', str(empty), '--port', str(empty_port)]
    if wheelhouse:
        fresh.extend(['--wheelhouse', str(wheelhouse)])
    try:
        subprocess.run(fresh, check=True, timeout=160, env=install_env)
        check_ui(source, json.loads((new_home / 'active.json').read_bytes())['current'])
        with LOCAL_HTTP.open(local_instance(empty)['url'] + '/api/health', timeout=5) as response:
            assert json.load(response)['library']['videos'] == 0
    finally:
        if (empty / 'runtime-instance.json').is_file():
            stop(empty, 30)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path)
    parser.add_argument('--wheelhouse', type=Path)
    parser.add_argument('--baseline', default='v0.1.0-alpha.16')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='velvet-install-') as directory:
        root = Path(directory).resolve()
        source = ROOT
        if args.archive:
            destination = root / 'delivery'
            with zipfile.ZipFile(args.archive) as archive:
                archive.extractall(destination)
            if not (destination / 'Install-Velvet.cmd').is_file():
                raise ValueError('Missing installer launcher in delivery ZIP')
            source = destination / 'payload'
        run(root, source, args.wheelhouse.resolve() if args.wheelhouse else None, args.baseline)
        print(f'Verified Windows clean install, upgrade from {args.baseline}, service lifecycle, backup/restore, and rollback with media unchanged.')
