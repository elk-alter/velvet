"""Validate the Windows LAN owner workflow with a temporary HTTPS instance."""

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
        media = fixture.root / 'Fixture.mp4'
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=240x136:r=24',
                        '-t', '6', '-c:v', 'libx264', str(media)], check=True, timeout=20)
        info = media.stat()
        with fixture.app.db() as connection:
            connection.execute('INSERT INTO videos(path,title,size,mtime,duration) VALUES(?,?,?,?,?)',
                               (str(media), 'Synthetic video', info.st_size, info.st_mtime, 6))
        env = dict(os.environ, VELVET_TEST_ADDRESS=fixture.origin, VELVET_TEST_PORT=str(fixture.port),
                   VELVET_TEST_LOCAL=f'http://127.0.0.1:{fixture.local.server_port}',
                   VELVET_TEST_USER=fixture.credentials['username'],
                   VELVET_TEST_PASSWORD=fixture.credentials['password'])
        interface = {'address': '127.0.0.1', 'name': 'Synthetic interface', 'category': 'Private'}
        with patch('velvet.lan_runtime.interface_options', return_value=[interface]):
            subprocess.run(['node', str(Path(__file__).with_suffix('.cjs'))], env=env, check=True, timeout=55)
    finally:
        fixture.doCleanups()


if __name__ == '__main__':
    main()
