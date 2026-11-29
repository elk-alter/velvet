"""Exercise the persisted configuration through real Windows process restarts."""

import http.client
from importlib.util import find_spec
import os
from pathlib import Path
import json
import socket
import ssl
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.parse import urlencode

from . import ROOT


@unittest.skipUnless(
    os.name == 'nt' and find_spec('cryptography') and find_spec('qrcode'),
    'Windows and managed LAN dependencies are required',
)
class LanRestartTests(unittest.TestCase):
    def test_managed_listener_survives_process_restart_and_can_be_disabled(self):
        with tempfile.TemporaryDirectory(prefix='velvet-lan-restart-') as directory:
            data = Path(directory)
            (data / 'settings.json').write_text(json.dumps({'auto_scrape': False, 'online': False}), encoding='utf-8')
            with socket.socket() as first, socket.socket() as second:
                first.bind(('127.0.0.1', 0))
                second.bind(('127.0.0.1', 0))
                port, lan = first.getsockname()[1], second.getsockname()[1]
            environment = dict(os.environ, VELVET_DATA=str(data), VELVET_SERVER='0', VELVET_BIND='127.0.0.1')
            origin = f'https://127.0.0.1:{lan}'
            state_file = data / 'lan' / 'listener.dat'
            credentials = {'username': 'fixture-owner', 'password': 'synthetic-restart-passphrase'}
            viewer = {'username': 'fixture-viewer', 'password': 'synthetic-viewer-restart-passphrase'}

            def request(path, body=None, *, headers=None, tls=None):
                method = 'GET' if body is None else 'POST'
                if tls is None:
                    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=4)
                else:
                    conn = http.client.HTTPSConnection('127.0.0.1', lan, timeout=4, context=tls)
                try:
                    conn.request(method, path, body, headers or {})
                    reply = conn.getresponse()
                    return reply.status, dict(reply.getheaders()), reply.read()
                finally:
                    conn.close()

            def wait_for(test, process):
                deadline = time.monotonic() + 15
                while time.monotonic() < deadline:
                    if process.poll() is not None:
                        self.fail(f'Velvet stopped early with code {process.returncode}')
                    try:
                        if test():
                            return
                    except ConnectionError:
                        pass
                    time.sleep(.15)
                self.fail('Velvet did not reach the expected state')

            def admin(path, payload=None):
                token = json.loads(request('/api/context')[2])['token']
                body = json.dumps(payload) if payload is not None else None
                return request(path, body, headers={'X-Velvet-Token': token, 'Content-Type': 'application/json'})

            def boot():
                process = subprocess.Popen(
                    [sys.executable, str(ROOT / 'app.py'), '--no-browser', '--port', str(port)],
                    cwd=ROOT, env=environment, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                )
                processes.append(process)
                wait_for(lambda: request('/api/health')[0] == 200, process)
                return process

            def stop(process):
                def shutdown_requested():
                    status, _, body = admin('/api/runtime/stop', {})
                    self.assertEqual(status, 200)
                    return json.loads(body)['ok']
                wait_for(shutdown_requested, process)
                self.assertEqual(process.wait(timeout=15), 0)

            def login(context, account=credentials):
                status, headers, _ = request('/api/lan/session', urlencode(account), tls=context,
                                             headers={'Content-Type': 'application/x-www-form-urlencoded', 'Origin': origin})
                self.assertEqual(status, 303)
                return {'Cookie': headers['Set-Cookie'].split(';', 1)[0]}

            processes = []
            try:
                service = boot()
                media = data / 'sample-library'
                media.mkdir()
                response = admin('/api/libraries', {'path': str(media.resolve()), 'automation': 'off'})
                self.assertEqual(response[0], 200, response[2])
                self.assertEqual(admin('/api/lan/control', {'action': 'start-managed', 'address': '127.0.0.1',
                                                            'port': lan, **credentials,
                                                            'viewer': {**viewer, 'roots': [str(media.resolve())]}})[0], 200)
                authority = request('/api/lan/certificate')[2]
                tls = ssl.create_default_context(cadata=authority)
                original_cookie = login(tls)
                original_viewer_cookie = login(tls, viewer)
                stop(service)
                self.assertTrue(state_file.is_file())

                service = boot()
                wait_for(lambda: json.loads(request('/api/lan/status')[2])['running'], service)
                self.assertEqual(request('/api/lan/certificate')[2], authority)
                self.assertEqual(request('/api/context', tls=tls, headers=original_cookie)[0], 401)
                self.assertEqual(request('/api/context', tls=tls, headers=login(tls))[0], 200)
                self.assertEqual(request('/api/viewer/catalog', tls=tls, headers=original_viewer_cookie)[0], 401)
                new_viewer_cookie = login(tls, viewer)
                self.assertEqual(request('/api/viewer/catalog', tls=tls, headers=new_viewer_cookie)[0], 200)
                self.assertEqual(request('/api/context', tls=tls, headers=new_viewer_cookie)[0], 404)
                self.assertEqual(admin('/api/lan/control', {'action': 'stop'})[0], 200)
                self.assertFalse(state_file.exists())
                stop(service)

                service = boot()
                self.assertFalse(json.loads(request('/api/lan/status')[2])['running'])
                with self.assertRaises(ConnectionError):
                    request('/', tls=tls)
                stop(service)
            finally:
                for process in processes:
                    if process.poll() is None:
                        process.terminate()
                        process.wait(timeout=8)
