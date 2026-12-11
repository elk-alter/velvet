import json
from http.client import HTTPConnection, HTTPSConnection, IncompleteRead
from importlib.util import find_spec
import os
import shutil
import socket
import ssl
import subprocess
from pathlib import Path
from threading import Thread
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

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
        # Local POST handlers release their database lease after sending the response.
        self.local.daemon_threads = False
        self.local_thread = Thread(target=self.local.serve_forever, daemon=True)
        self.local_thread.start()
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
        self.assertFalse(json.loads(self.request('/api/lan/status', remote=False)[2])['running'])
        self.assertEqual(self.control(self.configuration)[0], 200)

    def request(self, path, body=None, *, remote=True, headers=None, method=None):
        target = (HTTPSConnection('127.0.0.1', self.port, timeout=5, context=self.client_tls) if remote
                  else HTTPConnection('127.0.0.1', self.local.server_port, timeout=5))
        fields = ({'Origin': self.origin} if remote else {'Host': f'127.0.0.1:{self.app.RUNTIME.port}'})
        fields.update(headers or {})
        try:
            target.request(method or ('GET' if body is None else 'POST'), path, body=body, headers=fields)
            response = target.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            target.close()

    def control(self, payload):
        return self.request('/api/lan/control', json.dumps(payload), remote=False,
                            headers={'X-Velvet-Token': self.app.TOKEN, 'Content-Type': 'application/json'})

    def sign_in(self, credentials=None):
        status, headers, _ = self.request('/api/lan/session', urlencode(credentials or self.credentials),
                                          headers={'Content-Type': 'application/x-www-form-urlencoded'})
        self.assertEqual(status, 303)
        self.assertEqual(headers['Location'], '/')
        cookie = headers['Set-Cookie']
        for flag in ('Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/'):
            self.assertIn(flag, cookie)
        return {'Cookie': cookie.split(';', 1)[0]}

    def test_staged_frontend_session_routes_and_scope(self):
        folder = self.root / 'shared'
        folder.mkdir()
        root = self.app.LIBRARIES.save({'path': str(folder), 'automation': 'off'})
        guest = {'username': 'guest', 'password': 'view-only-test'}
        self.assertEqual(self.control({'action': 'stop'})[0], 200)
        self.assertEqual(self.control({**self.configuration, 'viewer': {**guest, 'roots': [root]}})[0], 200)
        web = self.root / 'web'
        bundle = web / 'candidate'
        (bundle / 'assets').mkdir(parents=True)
        html = b'<html lang="zh-CN"><body>app</body></html>'
        (bundle / 'index.html').write_bytes(html)
        (bundle / 'assets/main.js').write_bytes(b'// bundle')
        (bundle / 'assets/secret.json').write_bytes(b'{}')
        with patch.object(self.app, 'WEB', web):
            self.assertEqual(self.request('/', remote=False)[2], html)
            self.assertEqual(self.request('/app/library', remote=False)[2], html)
            self.assertEqual(self.request('/app/login', headers={'Host': 'wrong'})[0], 403)
            self.assertIn(b'data-access="login"', self.request('/app/film/1')[2])
            self.assertEqual(self.request('/assets/main.js')[2], b'// bundle')
            for path in ('/assets/secret.json', '/assets/../index.html', '/assets/%2e%2e/main.js'):
                self.assertEqual(self.request(path)[0], 404)
            self.assertEqual(self.request('/api/lan/whoami')[0], 401)
            self.assertEqual(self.request('/api/library/suggestions?q=a')[0], 401)
            user = self.sign_in()
            viewer = self.sign_in(guest)
            for cookie, role, path in [(user, 'owner', '/app/library'), (viewer, 'viewer', '/app/shared')]:
                status, headers, page = self.request(path, headers=cookie)
                self.assertEqual(status, 200)
                self.assertIn('no-store', headers['Cache-Control'])
                identity = json.loads(self.request('/api/lan/whoami', headers=cookie)[2])
                self.assertEqual(identity['role'], role)
                self.assertIn(f'data-access="{role}" data-session="{identity["session"]}"'.encode(), page)
                self.assertNotIn(cookie['Cookie'].split('=', 1)[1].encode(), page)
            self.assertEqual(self.request('/app/manage', headers=viewer)[1]['Location'], '/app/shared')
            self.assertEqual(self.request('/app/shared', headers=user)[1]['Location'], '/app/library')
            for path in ('/api/context', '/api/library/suggestions?q=a', '/api/settings'):
                self.assertEqual(self.request(path, headers=viewer)[0], 404)
            self.assertEqual(self.request('/api/library/suggestions?q=a', headers=user)[0], 200)
            self.assertEqual(self.request('/api/lan/logout', '', headers=viewer)[0], 303)
            self.assertEqual(self.request('/api/lan/whoami', headers=viewer)[0], 401)
            self.assertEqual(self.request('/api/lan/whoami', headers=user)[0], 200)

    def test_remembered_owner_pin_and_revocation(self):
        from velvet.lan_runtime import OwnerSessions, REMEMBER_SECONDS, SESSION_SECONDS
        from unittest.mock import patch
        synthetic_pin = '012345'
        self.assertEqual(self.control({'action': 'stop'})[0], 200)
        self.credentials['password'] = synthetic_pin
        self.assertEqual(self.control({**self.configuration, **self.credentials})[0], 200)
        with self.assertRaises(ValueError):
            OwnerSessions('viewer', synthetic_pin)
        for invalid in ('12345', '12345a', '１２３４５６'):
            with self.assertRaises(ValueError):
                OwnerSessions('owner', invalid, allow_pin=True)
        with patch('velvet.lan_runtime.time.monotonic') as clock:
            clock.return_value = 100
            short = self.sign_in()
            long = self.sign_in({**self.credentials, 'remember': '1'})
            clock.return_value += SESSION_SECONDS + 1
            self.assertEqual(self.request('/api/context', headers=short)[0], 401)
            self.assertEqual(self.request('/api/context', headers=long)[0], 200)
            self.assertEqual(self.request('/api/lan/logout', '', headers=long)[0], 303)
            self.assertEqual(self.request('/api/context', headers=long)[0], 401)
            long = self.sign_in({**self.credentials, 'remember': '1'})
            clock.return_value += REMEMBER_SECONDS
            self.assertEqual(self.request('/api/context', headers=long)[0], 401)
        old = self.sign_in({**self.credentials, 'remember': '1'})
        self.assertEqual(self.control({'action': 'stop'})[0], 200)
        self.assertEqual(self.control(self.configuration)[0], 200)
        self.assertEqual(self.request('/api/context', headers=old)[0], 401)

    def player_link(self, video, cookie):
        status, _, body = self.request('/api/lan/player', json.dumps({'id': video}),
                                       headers={**cookie, 'Content-Type': 'application/json'})
        self.assertEqual(status, 200, body)
        result = urlsplit(json.loads(body)['url'])
        self.assertEqual(result.scheme + '://' + result.netloc, self.origin)
        return result.path + '?' + result.query

    def test_owner_can_save_and_restore_a_local_portrait_over_https(self):
        import base64
        from velvet.people_catalog import actor_key
        ident = fixtures.FeatureTests.add(self, 'Portrait.mp4', b'synthetic', 'DEM-120')
        with self.app.db() as c:
            c.execute("UPDATE videos SET actors='Fixture Actor' WHERE id=?", (ident,))
        cookie = self.sign_in()
        headers = {**cookie, 'Content-Type': 'application/json', 'X-Velvet-Token': self.app.TOKEN}
        pixels = base64.b64encode(bytes([33, 44, 55, 255]) * (192 * 240)).decode()
        body = {'name': 'Fixture Actor', 'expected': '', 'pixels': pixels}
        status, _, data = self.request('/api/actor-portrait', json.dumps(body), headers=headers)
        self.assertEqual(status, 200, data)
        revision = json.loads(data)['revision']
        path = '/actor-image/' + actor_key('Fixture Actor')
        status, info, image = self.request(path, headers=cookie)
        self.assertEqual((status, info['Content-Type']), (200, 'image/png'))
        self.assertTrue(image.startswith(bytes.fromhex('89504e470d0a1a0a')))
        body.update(expected=revision, pixels=None)
        self.assertEqual(self.request('/api/actor-portrait', json.dumps(body), headers=headers)[0], 200)
        self.assertEqual(self.request(path, headers=cookie)[0], 404)

    def test_viewer_only_reads_shared_media_even_with_owner_token(self):
        folders = [self.root / name for name in ('shared', 'shared-private', 'shared/hidden')]
        for folder in folders:
            folder.mkdir()
        roots = [self.app.LIBRARIES.save({'path': str(folder), 'automation': 'off'}) for folder in folders[:2]]
        shared, private, excluded = [fixtures.FeatureTests.add(self, name, payload, 'SYN-001') for name, payload in (
            ('shared/open.mp4', b'0123456789'), ('shared-private/secret.mp4', b'secret'),
            ('shared/hidden/hidden.mp4', b'hidden'))]
        self.app.LIBRARIES.exclude(str(folders[2]))
        for ident, filename in zip((shared, private, excluded), ('open', 'secret', 'hidden')):
            (self.app.DATA / f'{ident}.jpg').write_bytes(filename.encode())
        (folders[0] / 'open.srt').write_text('1\n00:00:00,000 --> 00:00:01,000\nFixture subtitle', encoding='utf-8')
        (folders[0] / 'open.zh-CN.srt').write_text('1\n00:00:00,000 --> 00:00:01,000\nFixture language subtitle', encoding='utf-8')
        credentials = {'username': 'fixture-viewer', 'password': 'fixture-viewer-passphrase'}
        config = {**self.configuration, 'viewer': {**credentials, 'roots': [roots[0]]}}
        self.assertEqual(self.control({'action': 'stop'})[0], 200)
        status, _, payload = self.control(config)
        self.assertEqual(status, 200, payload)
        cookie = self.sign_in(credentials)
        self.assertIn('共享片库', self.request('/', headers=cookie)[2].decode())
        self.assertEqual(self.request('/api/metadata-repair/status', b'{}',
                                      headers={**cookie,'Content-Type':'application/json',
                                               'X-Velvet-Token':self.app.TOKEN})[0],403)
        listing = json.loads(self.request('/api/viewer/catalog', headers=cookie)[2])
        self.assertEqual((listing['total'], [row['id'] for row in listing['items']]), (1, [shared]))
        detail = json.loads(self.request(f'/api/viewer/detail/{shared}', headers=cookie)[2])
        self.assertEqual([part['id'] for version in detail['versions'] for part in version['parts']], [shared])
        self.assertNotIn(str(self.root), str(detail))
        self.assertEqual(self.request(f'/media/{shared}', headers={**cookie, 'Range': 'bytes=2-5'})[2], b'2345')
        stream = self.player_link(shared, cookie)
        self.assertEqual(self.request(stream, headers={'Range': 'bytes=2-5'})[2], b'2345')
        self.assertEqual(self.request(f'/thumb/{shared}-poster.jpg', headers=cookie)[2], b'open')
        self.assertIn(b'Fixture subtitle', self.request(f'/api/playback-subtitle?id={shared}&track=srt', headers=cookie)[2])
        tracks = json.loads(self.request(f'/api/playback-info?id={shared}', headers=cookie)[2])['tracks']
        language = next(track['id'] for track in tracks if track['label'] == 'open.zh-CN.srt')
        self.assertIn(b'Fixture language subtitle', self.request(f'/api/playback-subtitle?id={shared}&track={language}', headers=cookie)[2])
        self.assertEqual(self.request(f'/api/playback-subtitle?id={private}&track={language}', headers=cookie)[0], 404)
        for ident in (private, excluded):
            self.assertEqual(self.request('/api/lan/player', json.dumps({'id': ident}),
                                         headers={**cookie, 'Content-Type': 'application/json'})[0], 404)
            for route in (f'/media/{ident}', f'/thumb/{ident}.jpg', f'/api/video-artwork/{ident}',
                          f'/api/viewer/detail/{ident}', f'/api/playback-info?id={ident}', f'/api/playback-subtitle?id={ident}&track=srt'):
                self.assertEqual(self.request(route, headers={**cookie, 'Range': 'bytes=0-1'})[0], 404, route)
        for route in ('/api/context', '/api/actors', '/api/library/query', '/api/backups', '/api/discovery', '/api/discovery/settings', '/workflow.js'):
            self.assertEqual(self.request(route, headers=cookie)[0], 404, route)
        self.assertEqual(self.request('/api/actor-portrait', '{}', headers={**cookie, 'X-Velvet-Token': self.app.TOKEN})[0], 403)
        self.assertEqual(self.request('/api/discovery/follow', '{}', headers={**cookie, 'X-Velvet-Token': self.app.TOKEN})[0], 403)
        self.assertEqual(self.request('/api/backup', '{}', headers={**cookie, 'X-Velvet-Token': self.app.TOKEN})[0], 403)
        owner = self.sign_in()
        self.assertEqual(self.request(f'/media/{private}', headers=owner)[2], b'secret')
        self.assertEqual(self.request('/api/context', headers=owner)[0], 200)
        self.app.LIBRARIES.exclude(str(folders[0]))
        self.assertEqual(self.request(stream)[0], 404)
        self.assertEqual(self.request(f'/thumb/{shared}-poster.jpg', headers=cookie)[0], 404)
        self.assertEqual(json.loads(self.request('/api/viewer/catalog', headers=cookie)[2])['total'], 0)
        self.app.LIBRARIES.exclude(str(folders[0]), enabled=False)
        self.assertEqual(self.request(f'/media/{shared}', headers=cookie)[0], 200)
        self.assertEqual(self.request('/api/lan/logout', '', headers=cookie)[0], 303)
        self.assertEqual(self.request(f'/media/{shared}', headers=cookie)[0], 401)
        self.assertEqual(self.request(stream)[0], 401)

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

    def test_player_handoff_ranges_are_bound_to_session_device_and_file(self):
        video = fixtures.FeatureTests.add(self, 'fixture.wmv', b'0123456789', 'SYN-123')
        another = fixtures.FeatureTests.add(self, 'other.wmv', b'private', 'SYN-124')
        self.assertEqual(self.request('/api/lan/player', '{}', headers={'Content-Type': 'application/json'})[0], 401)
        cookie = self.sign_in()
        self.assertEqual(self.request('/api/lan/player', json.dumps({'id': video}), headers={
            **cookie, 'Content-Type': 'application/json', 'Origin': 'https://foreign.example'})[0], 403)
        route = self.player_link(video, cookie)
        key = parse_qs(urlsplit(route).query)['key'][0]
        self.assertNotIn(cookie['Cookie'].split('=', 1)[1], route)
        status, headers, data = self.request(route, method='HEAD')
        self.assertEqual((status, headers['Content-Length'], headers['Accept-Ranges'], data), (200, '10', 'bytes', b''))
        status, headers, data = self.request(route, headers={'Range': 'bytes=2-5'})
        self.assertEqual((status, headers['Content-Range'], headers['Cache-Control'], data),
                         (206, 'bytes 2-5/10', 'private, no-store', b'2345'))
        self.assertEqual(self.request(route.replace(f'/stream/{video}.', f'/stream/{another}.'))[0], 401)
        self.assertEqual(self.request('/api/context?key=' + key)[0], 401)
        self.assertEqual(self.request(route, remote=False)[0], 404)
        sessions = self.app.LAN.server.lan_sessions
        self.assertIsNone(sessions.player_ticket(key, '127.0.0.2', video))
        ticket = sessions.player_ticket(key, '127.0.0.1', video)
        with patch('velvet.lan_runtime.time.monotonic', return_value=ticket.expires):
            self.assertIsNone(sessions.player_ticket(key, '127.0.0.1', video))
        (self.root / 'fixture.wmv').write_bytes(b'changed source')
        self.assertEqual(self.request(route)[0], 404)
        self.assertEqual(self.request('/api/lan/logout', '', headers=cookie)[0], 303)
        self.assertEqual(self.request(route)[0], 401)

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

    def test_remote_owner_stops_the_primary_service(self):
        cookie = self.sign_in()
        status, _, payload = self.request('/api/runtime/stop', '{}', headers={
            **cookie, 'Content-Type': 'application/json', 'X-Velvet-Token': self.app.TOKEN})
        self.assertEqual(status, 200)
        self.assertTrue(json.loads(payload)['ok'])
        self.local_thread.join(5)
        self.assertFalse(self.local_thread.is_alive())

    def test_network_change_stops_the_remote_listener_and_keeps_local_access(self):
        self.sign_in()
        server = self.app.LAN.server
        with patch('velvet.lan_runtime.interface_scope', side_effect=ValueError('network profile changed')):
            self.assertFalse(self.app.LAN.check_interface(server))
        status = json.loads(self.request('/api/lan/status', remote=False)[2])
        self.assertFalse(status['running'])
        self.assertTrue(status['reason'])
        with self.assertRaises(ConnectionError):
            self.request('/')
        self.assertEqual(self.request('/api/health', remote=False)[0], 200)

    def test_disabling_remote_access_interrupts_an_open_media_stream(self):
        vid = fixtures.FeatureTests.add(self, 'stream.mp4', b'0000', 'SYN-002')
        with (self.root / 'stream.mp4').open('r+b') as file:
            file.truncate(32 * 1024 * 1024)
        stream = HTTPSConnection('127.0.0.1', self.port, timeout=5, context=self.client_tls)
        self.addCleanup(stream.close)
        stream.request('GET', f'/media/{vid}', headers=self.sign_in())
        response = stream.getresponse()
        self.assertEqual(response.status, 200)
        self.assertEqual(response.read(4), b'0000')
        self.assertEqual(self.control({'action': 'stop'})[0], 200)
        with self.assertRaises((IncompleteRead, ConnectionError, ssl.SSLError)):
            response.read()
        self.assertEqual(self.request('/api/health', remote=False)[0], 200)

    @unittest.skipUnless(find_spec('cryptography') and find_spec('qrcode'), 'Managed HTTPS dependencies are required')
    def test_managed_https_requires_new_trust_and_exports_only_public_certificate(self):
        self.assertEqual(self.control({'action': 'stop'})[0], 200)
        start = {'action': 'start-managed', 'address': '127.0.0.1', 'port': self.port, **self.credentials}
        self.assertEqual(self.control(start)[0], 200)
        with self.assertRaises(ssl.SSLCertVerificationError):
            self.request('/')
        status, headers, public_certificate = self.request('/api/lan/certificate', remote=False)
        self.assertEqual(status, 200)
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.client_tls = ssl.create_default_context(cadata=public_certificate)
        cookie = self.sign_in()
        self.assertEqual(self.request('/api/context', headers=cookie)[0], 200)
        self.assertEqual(self.request('/api/lan/certificate', headers=cookie)[0], 404)
        self.assertIn(b'<svg', self.request('/api/lan/qr', remote=False)[2])
        self.assertEqual(self.control({'action': 'stop'})[0], 200)
        self.assertEqual(self.request('/api/lan/certificate', remote=False)[0], 404)

    @unittest.skipUnless(os.name == 'nt' and find_spec('cryptography') and find_spec('qrcode'),
                         'Windows DPAPI and managed HTTPS dependencies are required')
    def test_managed_https_restores_trust_with_new_sessions_after_restart(self):
        from velvet.lan_runtime import LanRuntime
        self.assertEqual(self.control({'action': 'stop'})[0], 200)
        start = {'action': 'start-managed', 'address': '127.0.0.1', 'port': self.port, **self.credentials}
        self.assertEqual(self.control(start)[0], 200)
        ca = self.request('/api/lan/certificate', remote=False)[2]
        self.client_tls = ssl.create_default_context(cadata=ca)
        old_cookie = self.sign_in()
        protected = self.app.LAN.state.path.read_bytes()
        self.assertNotIn(b'PRIVATE KEY', protected)
        self.assertNotIn(self.credentials['password'].encode(), protected)

        self.app.LAN.close()
        restored = self.app.LAN = LanRuntime(self.app.DATA)
        self.addCleanup(restored.close)
        restored.restore(self.app.Handler, self.local)
        self.assertTrue(restored.status()['running'])
        self.assertEqual(restored.certificate(), ca)
        self.assertEqual(self.request('/api/context', headers=old_cookie)[0], 401)
        self.assertEqual(self.request('/api/context', headers=self.sign_in())[0], 200)

        self.assertEqual(self.control({'action': 'stop'})[0], 200)
        self.assertFalse(restored.state.path.exists())
        restored.restore(self.app.Handler, self.local)
        self.assertFalse(restored.status()['running'])

    @unittest.skipUnless(os.name == 'nt' and find_spec('cryptography') and find_spec('qrcode'),
                         'Windows DPAPI and managed HTTPS dependencies are required')
    def test_managed_https_fails_closed_after_network_change(self):
        from velvet.lan_runtime import LanRuntime, interface_scope
        self.assertEqual(self.control({'action': 'stop'})[0], 200)
        start = {'action': 'start-managed', 'address': '127.0.0.1', 'port': self.port, **self.credentials}
        self.assertEqual(self.control(start)[0], 200)
        self.app.LAN.close()
        restored = self.app.LAN = LanRuntime(self.app.DATA)
        self.addCleanup(restored.close)
        subnet, index, _ = interface_scope('127.0.0.1')
        with patch('velvet.lan_runtime.interface_scope', return_value=(subnet, index, 'changed-profile')):
            restored.restore(self.app.Handler, self.local)
        self.assertFalse(restored.status()['running'])
        self.assertTrue(restored.status()['reason'])
        self.assertEqual(self.request('/api/health', remote=False)[0], 200)
