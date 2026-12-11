"""Validate the Windows LAN account workflows with a temporary HTTPS instance."""

import os
from dataclasses import replace
from pathlib import Path
import subprocess
import sys
from unittest.mock import patch


sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tests.test_lan_owner import LanOwnerTests, openssl


def main():
    if not openssl():
        raise SystemExit('OpenSSL is required for the temporary browser test certificate')
    fixture = LanOwnerTests()
    try:
        fixture.setUp()
        fixture.app.LAN.stop()
        fixture.app.RUNTIME = replace(fixture.app.RUNTIME, port=fixture.local.server_port)
        shared = fixture.root / 'shared'
        private = fixture.root / 'private'
        for folder in (shared, private):
            folder.mkdir()
            fixture.app.LIBRARIES.save({'path': str(folder), 'name': folder.name, 'automation': 'off'})
        media = shared / 'Fixture.mp4'
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=240x136:r=24,drawbox=x=0:y=0:w=120:h=136:color=red:t=fill',
                        '-t', '6', '-c:v', 'libx264', str(media)], check=True, timeout=20)
        info = media.stat()
        legacy_folder = shared / 'Legacy'
        legacy_folder.mkdir()
        incompatible = legacy_folder / 'Legacy fixture.wmv'
        subprocess.run(['ffmpeg', '-v', 'error', '-i', str(media), '-c:v', 'wmv2', '-an', str(incompatible)],
                       check=True, timeout=20)
        with fixture.app.db() as connection:
            connection.execute('INSERT INTO videos(path,title,size,mtime,duration,code) VALUES(?,?,?,?,?,?)',
                               (str(media), 'Synthetic video', info.st_size, info.st_mtime, 6, 'SYN-100'))
            legacy = incompatible.stat()
            connection.execute('INSERT INTO videos(path,title,size,mtime,duration,code) VALUES(?,?,?,?,?,?)',
                               (str(incompatible), 'Legacy video', legacy.st_size, legacy.st_mtime, 6, 'SYN-200'))
        (shared / 'Fixture.srt').write_text('1\n00:00:00,000 --> 00:00:05,000\nSynthetic subtitle', encoding='utf-8')
        subprocess.run(['ffmpeg', '-v', 'error', '-i', str(media), '-frames:v', '1',
                        str(fixture.app.DATA / '1.jpg')], check=True, timeout=20)
        env = dict(os.environ, VELVET_TEST_ADDRESS=fixture.origin, VELVET_TEST_PORT=str(fixture.port),
                   VELVET_TEST_LOCAL=f'http://127.0.0.1:{fixture.local.server_port}',
                   VELVET_TEST_USER=fixture.credentials['username'],
                   VELVET_TEST_PASSWORD=fixture.credentials['password'],
                   VELVET_TEST_VIEWER='fixture-viewer', VELVET_TEST_VIEWER_PASSWORD='fixture-viewer-passphrase')
        interface = {'address': '127.0.0.1', 'name': 'Synthetic interface', 'category': 'Private'}
        with patch('velvet.lan_runtime.interface_options', return_value=[interface]):
            subprocess.run(['node', str(Path(__file__).with_suffix('.cjs'))], env=env, check=True, timeout=150)
    finally:
        fixture.doCleanups()


if __name__ == '__main__':
    main()
