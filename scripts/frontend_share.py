"""Isolated HTTPS preview. No LAN interfaces, saved identities or firewall rules."""
import hashlib
from importlib.util import find_spec
from ipaddress import IPv4Network
from threading import Thread
from urllib.parse import urlsplit

from velvet.frontend import serve_frontend
from velvet.lan_certificates import issue, load_identity
from velvet.lan_runtime import LanRuntime, OwnerServer, OwnerSessions

LOOPBACK = '127.0.0.2'


class PreviewShare(LanRuntime):
    def __init__(self, app, review, dist):
        super().__init__()
        self.app = app
        self.review = review
        self.dist = dist

    def setup(self):
        state = self.status()
        cert = self.certificate()
        return dict(state, isolated=True, interfaces=[dict(address=LOOPBACK, name='本机 HTTPS 演练')],
                    network_error='', dependencies=find_spec('cryptography') is not None,
                    fingerprint=hashlib.sha256(cert).hexdigest() if cert else '')

    def start_managed(self, handler, *, primary, address, port, username, password, viewer=None):
        if address != LOOPBACK or port != 0:
            raise ValueError('演练只允许独立回环地址和自动端口')
        owner = OwnerSessions(username, password, allow_pin=True)
        guest, roots = self.viewer_identity(owner, viewer)
        context, cert, expires = load_identity(issue(LOOPBACK))
        app, dist = self.app, self.dist

        class Secure(self.review):
            def do_GET(self):
                if self.headers.get('Host') != self.server.host:
                    return self.send({}, status=403)
                path = urlsplit(self.path).path
                if serve_frontend(self, path, dist):
                    return
                if path.startswith('/stream/'):
                    return app.Handler.do_GET(self)
                role = self.server.role(self.headers.get('Cookie'))
                if not role:
                    return self.send({}, status=401)
                if path == '/fixture':
                    return self.send({}, status=404)
                if role == 'viewer':
                    return app.Handler.do_GET(self)
                return super().do_GET()

            def do_POST(self):
                if self.path in ('/api/lan/session', '/api/lan/logout', '/api/lan/player'):
                    return app.Handler.do_POST(self)
                if self.server.role(self.headers.get('Cookie')) != 'owner' or self.path.startswith('/api/lan/'):
                    self.send({}, status=403)
                    return self.finish_rejected_post()
                return super().do_POST()

        class DrainingServer(OwnerServer):
            daemon_threads = False

        with self.lock:
            if self.closed or self.server:
                raise ValueError('请先关闭上一次演练')
            server = DrainingServer((LOOPBACK, 0), Secure, context, (IPv4Network('127.0.0.0/8'), None),
                                    owner, guest, roots)
            server.primary, server.certificate, server.expires = primary, cert, expires
            self.server = server
            Thread(target=server.serve_forever, daemon=True).start()
