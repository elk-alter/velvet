"""Launch an isolated Windows installation, upgrade Alpha.16 and switch back."""

import argparse
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from service_control import local_instance, stop, LOCAL_HTTP


def port():
    with socket.socket() as probe:
        probe.bind(('127.0.0.1', 0))
        return probe.getsockname()[1]


def run(root, source, wheelhouse):
    alpha = root / 'alpha'
    revision = root / 'alpha.zip'
    subprocess.run(['git', 'archive', '--format=zip', f'--output={revision}', 'v0.1.0-alpha.16'], cwd=ROOT, check=True)
    with zipfile.ZipFile(revision) as archive:
        archive.extractall(alpha)
    original = root / 'alpha-data'
    original.mkdir()
    settings = json.dumps({'auto_scrape': False, 'online': False})
    (original / 'settings.json').write_text(settings, encoding='utf-8')
    media = root / 'fixture.mp4'
    content = b'video-install-upgrade-fixture'
    media.write_bytes(content)
    old_env = dict(os.environ, VELVET_DATA=str(original), VELVET_SERVER='0', VELVET_BIND='127.0.0.1', PYTHONUTF8='1')
    subprocess.run([sys.executable, '-c',
                    'import app,sys; c=app.db(); c.execute("INSERT INTO videos(path,title,favorite) VALUES(?,?,1)",'
                    '(sys.argv[1],"Install fixture")); c.commit(); c.close()', str(media)],
                   cwd=alpha, env=old_env, check=True, timeout=20)
    home = root / 'local programs' / 'Velvet'
    setup = [sys.executable, str(source / 'windows' / 'setup_velvet.py'), '--yes', '--home', str(home)]
    if wheelhouse:
        setup.extend(['--wheelhouse', str(wheelhouse)])
    port_number = port()
    subprocess.run([sys.executable, str(alpha / 'service_control.py'), 'start', '--data', str(original),
                    '--port', str(port_number)], cwd=alpha, env=old_env, check=True, timeout=60)
    snapshots = [original]
    try:
        subprocess.run(setup + ['--data', str(original), '--previous-program', str(alpha), '--port', str(port_number)],
                       check=True, timeout=160)
        state = json.loads((home / 'active.json').read_text('utf-8'))
        candidate = Path(state['current']['data'])
        snapshots.append(candidate)
        assert candidate != original
        assert (candidate / 'settings.json').read_text('utf-8') == settings
        assert (original / 'settings.json').read_text('utf-8') == settings
        with LOCAL_HTTP.open(local_instance(candidate)['url'] + '/api/library', timeout=10) as response:
            videos = json.load(response)['videos']
        assert len(videos) == 1 and videos[0]['favorite']
        control = ['powershell.exe', '-NoProfile', '-File', str(home / 'Control-Velvet.ps1')]
        for action in ('status', 'restart', 'stop', 'start'):
            subprocess.run(control + [action], check=True, timeout=70)
        subprocess.run(setup + ['rollback', '--confirm-rollback'], check=True, timeout=70)
        assert json.loads((home / 'active.json').read_text('utf-8'))['current']['data'] == str(original)
        assert local_instance(original)['url'].endswith(':' + str(port_number))
        assert (candidate / 'library.db').is_file() and media.read_bytes() == content
    finally:
        for data in snapshots:
            if (data / 'runtime-instance.json').is_file():
                stop(data, 30)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path)
    parser.add_argument('--wheelhouse', type=Path)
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
        run(root, source, args.wheelhouse.resolve() if args.wheelhouse else None)
        print('Verified Windows setup, Alpha.16 data upgrade, service lifecycle, and rollback with media unchanged.')
