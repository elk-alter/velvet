import json
from http.client import HTTPConnection, HTTPSConnection
import shutil
import socket
import ssl
import subprocess
from pathlib import Path
from threading import Thread
import unittest
from urllib.parse import urlencode

from . import test_features as fixtures


def openssl():
    binary = shutil.which('openssl')
    if binary:
        return binary
    git = shutil.which('git')
    if git:
        bundled = Path(git).resolve().parents[1] / 'usr' / 'bin' / 'openssl.exe'
        if bundled.is_file():
            return str(bundled)
    return None


@unittest.skipUnless(openssl(), 'OpenSSL is required to generate the temporary test certificate')
class LanOwnerTests(unittest.TestCase):
    def setUp(self):
        fixtures.FeatureTests.setUp(self)
        self.addCleanup(fixtures.FeatureTests.tearDown, self)
        self.addCleanup(self.app.LAN.stop)
        self.local = self.app.LocalServer(('127.0.0.1', 0), self.app.Handler)
        Thread(target=self.local.serve_forever, daemon=True).start()
        self.addCleanup(self.local.server_close)
        self.addCleanup(self.local.shutdown)
        self.credentials = {'username': 'fixture-owner', 'password': 'fixture-owner-passphrase'}
        certificate = self.root / 'test-cert.pem'
        key = self.root / 'test-key.pem'
        subprocess.run([openssl(), 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                        '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
                        '-keyout', str(key), '-out', str(certificate)],
                       check=True, capture_output=True, timeout=15)
        self.client_tls = ssl.create_default_context(cafile=str(certificate))
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            self.port = probe.getsockname()[1]
        self.origin = f'https://127.0.0.1:{self.port}'
        self.configuration = {'action': 'start', 'address': '127.0.0.1', 'port': self.port,
                              'certificate': str(certificate), 'private_key': str(key), **self.credentials}
        self.assertEqual(self.request('/api/lan/status', remote=False)[2], b'{"running": false, "address": ""}')
        self.assertEqual(self.control(self.configuration)[0], 200)

    def request(self, path, body=None, *, remote=True, headers=None):
        target = (HTTPSConnection('127.0.0.1', self.port, timeout=5, context=self.client_tls) if remote
                  else HTTPConnection('127.0.0.1', self.local.server_port, timeout=5))
        fields = ({'Origin': self.origin} if remote else {'Host': f'127.0.0.1:{self.app.RUNTIME.port}'})
        fields.update(headers or {})
        try:
            target.request('GET' if body is None else 'POST', path, body=body, headers=fields)
            response = target.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            target.close()

    def control(self, payload):
        return self.request('/api/lan/control', json.dumps(payload), remote=False,
                            headers={'X-Velvet-Token': self.app.TOKEN, 'Content-Type': 'application/json'})

    def sign_in(self):
        status, headers, _ = self.request('/api/lan/session', urlencode(self.credentials),
                                          headers={'Content-Type': 'application/x-www-form-urlencoded'})
        self.assertEqual(status, 303)
        self.assertEqual(headers['Location'], '/')
        cookie = headers['Set-Cookie']
        for flag in ('Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/'):
            self.assertIn(flag, cookie)
        return {'Cookie': cookie.split(';', 1)[0]}

    def test_owner_can_browse_existing_library_play_and_manage_from_same_instance(self):
        vid = fixtures.FeatureTests.add(self, 'fixture.mp4', b'0123456789', 'SYN-001')
        self.assertEqual(self.request('/')[1]['Location'], '/lan-login')
        self.assertIn(b'name="password"', self.request('/lan-login')[2])
        for route in ('/api/context', '/workflow.js', f'/media/{vid}', '/api/backups', '/api/library/query'):
            self.assertEqual(self.request(route)[0], 401, route)
        cookie = self.sign_in()
        self.assertEqual(self.request('/', headers=cookie)[0], 200)
        self.assertEqual(self.request('/workflow.js', headers=cookie)[0], 200)
        status, headers, data = self.request(f'/media/{vid}', headers={**cookie, 'Range': 'bytes=2-5'})
        self.assertEqual((status, headers['Cache-Control'], data), (206, 'private, no-store', b'2345'))
        context = json.loads(self.request('/api/context', headers=cookie)[2])
        self.assertEqual(context['token'], self.app.TOKEN)
        query = json.loads(self.request('/api/library/query?collections=off', headers=cookie)[2])
        self.assertEqual(query['items'][0]['id'], vid)
        mutation = {**cookie, 'Content-Type': 'application/json', 'X-Velvet-Token': context['token']}
        body = json.dumps({'id': vid, 'field': 'favorite', 'value': 1})
        self.assertEqual(self.request('/api/movie-flag', body, headers={**cookie, 'Content-Type': 'application/json'})[0], 403)
        self.assertEqual(self.request('/api/movie-flag', body, headers={**mutation, 'Origin': 'https://foreign.example'})[0], 403)
        self.assertEqual(self.request('/api/movie-flag', body, headers=mutation)[0], 200)
        detail = json.loads(self.request(f'/api/library/detail?id={vid}', remote=False)[2])
        self.assertEqual(detail['detail']['selected']['favorite'], 1)
        self.assertEqual(self.request('/api/backup', '{}', headers=mutation)[0], 200)

    def test_logouts_and_listener_restart_revoke_remote_sessions(self):
        bad_origin = {'Origin': 'https://foreign.example', 'Content-Type': 'application/x-www-form-urlencoded'}
        self.assertEqual(self.request('/api/lan/session', urlencode(self.credentials), headers=bad_origin)[0], 403)
        self.assertEqual(self.request('/lan-login', headers={'Host': 'localhost'})[0], 403)
        cookie = self.sign_in()
        self.assertEqual(self.request('/api/lan/logout', '', headers={**cookie, 'Origin': 'https://foreign.example'})[0], 403)
        self.assertEqual(self.request('/api/lan/logout', '', headers=cookie)[0], 303)
        self.assertEqual(self.request('/api/context', headers=cookie)[0], 401)
        cookie = self.sign_in()
        self.assertEqual(self.control({'action': 'stop'})[0], 200)
        self.assertEqual(self.request('/api/health', remote=False)[0], 200)
        self.assertEqual(self.control(self.configuration)[0], 200)
        self.assertEqual(self.request('/api/context', headers=cookie)[0], 401)
