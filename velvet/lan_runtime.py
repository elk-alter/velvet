"""An explicitly enabled HTTPS listener and its independent browser sessions."""

import errno
import hashlib
from http.cookies import CookieError, SimpleCookie
from http.server import ThreadingHTTPServer
from importlib.util import find_spec
from ipaddress import IPv4Address, IPv4Network
import json
import os
import secrets
import socket
import subprocess
from threading import BoundedSemaphore, Event, Lock, Thread
import time
from .lan_certificates import address_qr, issue, server_context


COOKIE_NAME = '__Host-velvet-lan'
SESSION_SECONDS = 12 * 60 * 60
PRIVATE_NETWORKS = tuple(IPv4Network(network) for network in ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'))
WINDOWS_NETWORK = """
$ErrorActionPreference = 'Stop'
$entry = Get-NetIPAddress -AddressFamily IPv4 -IPAddress $env:VELVET_LAN_PROBE_IP -ErrorAction Stop
$profile = Get-NetConnectionProfile -InterfaceIndex $entry.InterfaceIndex -ErrorAction Stop
@{prefix=$entry.PrefixLength;interface=$entry.InterfaceIndex;category=$profile.NetworkCategory.ToString()} | ConvertTo-Json -Compress
"""
WINDOWS_INTERFACES = """
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$entries = foreach ($profile in Get-NetConnectionProfile) {
  foreach ($entry in Get-NetIPAddress -InterfaceIndex $profile.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue) {
    @{address=$entry.IPAddress;name=$profile.InterfaceAlias;category=$profile.NetworkCategory.ToString()}
  }
}
ConvertTo-Json -InputObject @($entries) -Compress
"""


def interface_options():
    if os.name != 'nt':
        return []
    try:
        response = subprocess.run(
            ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_INTERFACES],
            capture_output=True, check=True, timeout=10,
        )
        profiles = json.loads(response.stdout)
        return [entry for entry in profiles
                if any(IPv4Address(entry['address']) in network for network in PRIVATE_NETWORKS)]
    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as error:
        raise ValueError('无法读取 Windows 网卡，请检查网络后重试') from error


def interface_scope(address):
    ip = IPv4Address(address)
    if ip.is_loopback:
        return IPv4Network(f'{ip}/32'), None
    if os.name != 'nt' or not any(ip in network for network in PRIVATE_NETWORKS):
        raise ValueError('请选择 Windows 专用网络上的局域网 IPv4 地址')
    try:
        response = subprocess.run(
            ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_NETWORK],
            env=dict(os.environ, VELVET_LAN_PROBE_IP=str(ip)), capture_output=True, check=True, timeout=10,
        )
        profile = json.loads(response.stdout)
        network = IPv4Network((ip, profile['prefix']), strict=False)
        interface = int(profile['interface'])
    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as error:
        raise ValueError('无法核对所选网卡地址') from error
    if profile['category'] != 'Private' or not any(network.subnet_of(private) for private in PRIVATE_NETWORKS):
        raise ValueError('所选网卡必须连接到 Windows 专用局域网')
    return network, interface


class OwnerSessions:
    def __init__(self, username, password):
        if not isinstance(username, str) or not 1 <= len(username.strip()) <= 64:
            raise ValueError('请输入 1–64 字符的管理员账号')
        if not isinstance(password, str) or not 12 <= len(password) <= 128:
            raise ValueError('管理员密码长度须为 12–128 字符')
        self.username = username.strip()
        self.salt = secrets.token_bytes(16)
        self.digest = self._hash(password)
        self.lock = Lock()
        self.workers = BoundedSemaphore(2)
        self.attempts = {}
        self.sessions = {}

    def _hash(self, password):
        return hashlib.scrypt(password.encode('utf-8'), salt=self.salt, n=2**14, r=8, p=1)

    def sign_in(self, peer, username, password):
        if len(username) > 64 or len(password) > 128 or not self.workers.acquire(blocking=False):
            return None
        try:
            now = time.monotonic()
            with self.lock:
                self.attempts = {ip: attempts for ip, attempts in self.attempts.items() if now - attempts[-1] < 60}
                if peer not in self.attempts and len(self.attempts) >= 256:
                    return None
                attempts = self.attempts.setdefault(peer, [])
                attempts[:] = [attempt for attempt in attempts if now - attempt < 60]
                if len(attempts) >= 8:
                    return None
                attempts.append(now)
            if not secrets.compare_digest(self._hash(password), self.digest):
                return None
            if not secrets.compare_digest(username.encode('utf-8'), self.username.encode('utf-8')):
                return None
            token = secrets.token_urlsafe(32)
            with self.lock:
                self.attempts.pop(peer, None)
                self.sessions = {key: expires for key, expires in self.sessions.items() if now < expires}
                if len(self.sessions) >= 64:
                    del self.sessions[next(iter(self.sessions))]
                self.sessions[token] = now + SESSION_SECONDS
            return token
        finally:
            self.workers.release()

    def token(self, header):
        # Reject oversized or ambiguous cookie headers before allocating session state.
        if not header or len(header) > 8192 or header.count(COOKIE_NAME + '=') != 1:
            return None
        try:
            cookie = SimpleCookie(header).get(COOKIE_NAME)
        except CookieError:
            return None
        if not cookie or len(cookie.value) != 43:
            return None
        return cookie.value

    def authenticated(self, header):
        token = self.token(header)
        with self.lock:
            return bool(token and time.monotonic() < self.sessions.get(token, 0))

    def revoke(self, header):
        token = self.token(header)
        with self.lock:
            self.sessions.pop(token, None)

    @staticmethod
    def cookie(token=''):
        return f'{COOKIE_NAME}={token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age={SESSION_SECONDS if token else 0}'


class OwnerServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != 'nt'
    request_queue_size = 16

    def __init__(self, address, handler, context, scope, sessions):
        self.tls = context
        self.scope = scope
        self.stopped = Event()
        self.lan_sessions = sessions
        self.peers = set()
        self.peers_lock = Lock()
        self.establishing = BoundedSemaphore(32)
        self.accepting = True
        super().__init__(address, handler)
        host, port = self.server_address
        self.host = host if port == 443 else f'{host}:{port}'
        self.origin = 'https://' + self.host

    def server_bind(self):
        if os.name == 'nt':
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def verify_request(self, request, client_address):
        return self.accepting and IPv4Address(client_address[0]) in self.scope[0]

    def process_request(self, request, client_address):
        if not self.establishing.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.establishing.release()
            raise

    def process_request_thread(self, request, client_address):
        peer = request
        try:
            with self.peers_lock:
                if not self.accepting:
                    return
                request.settimeout(8)
                peer = self.tls.wrap_socket(request, server_side=True, do_handshake_on_connect=False)
                self.peers.add(peer)
            peer.do_handshake()
            self.finish_request(peer, client_address)
        except OSError:
            pass
        finally:
            with self.peers_lock:
                self.peers.discard(peer)
            self.shutdown_request(peer)
            self.establishing.release()

    def disconnect(self):
        self.stopped.set()
        with self.peers_lock:
            self.accepting = False
            for peer in self.peers:
                try:
                    peer.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass


class LanRuntime:
    def __init__(self):
        self.server = None
        self.lock = Lock()
        self.reason = ''

    def status(self):
        with self.lock:
            server = self.server
            return {'running': server is not None, 'address': server.origin if server else '', 'reason': self.reason}

    def setup(self):
        state = self.status()
        ca = self.certificate()
        try:
            interfaces, network_error = interface_options(), ''
        except ValueError as error:
            interfaces, network_error = [], str(error)
        state.update(interfaces=interfaces, network_error=network_error,
                     dependencies=all(find_spec(name) for name in ('cryptography','qrcode')),
                     fingerprint=hashlib.sha256(ca).hexdigest() if ca else '')
        return state

    def certificate(self):
        with self.lock:
            return self.server.certificate if self.server else None

    def qr_image(self):
        address = self.status()['address']
        return address_qr(address) if address and find_spec('qrcode') else None

    def start(self, handler, *, primary, address, port, certificate, private_key, username, password):
        if not all(isinstance(value, str) and value for value in (address, certificate, private_key)):
            raise ValueError('请选择地址和 HTTPS 证书')
        scope = interface_scope(address)
        context = server_context()
        try:
            context.load_cert_chain(certificate, private_key, password=lambda: '')
        except OSError as error:
            raise ValueError('无法加载 HTTPS 证书和私钥') from error
        self._listen(handler, primary, address, port, scope, context, OwnerSessions(username, password))

    def start_managed(self, handler, *, primary, address, port, username, password):
        if not isinstance(address, str):
            raise ValueError('请选择局域网地址')
        scope = interface_scope(address)
        if not find_spec('qrcode'):
            raise ValueError('请先安装局域网依赖 requirements-lan.txt')
        sessions = OwnerSessions(username, password)
        context, certificate, expires = issue(address)
        self._listen(handler, primary, address, port, scope, context, sessions, certificate, expires)

    def _listen(self, handler, primary, address, port, scope, context, sessions, certificate=None, expires=None):
        if type(port) is not int or not 1 <= port <= 65535:
            raise ValueError('请输入有效的局域网端口')
        with self.lock:
            if self.server is not None:
                raise ValueError('请先停止当前局域网入口')
            try:
                server = OwnerServer((address, port), handler, context, scope, sessions)
            except OSError as error:
                if error.errno in (errno.EADDRINUSE, 10048):
                    raise ValueError('局域网端口已被使用，请选择其他端口') from error
                raise ValueError('无法监听所选网卡，请核对地址和端口权限') from error
            server.certificate = certificate
            server.expires = expires
            server.primary = primary
            try:
                Thread(target=server.serve_forever, name='velvet-lan', daemon=True).start()
            except BaseException:
                server.server_close()
                raise
            self.reason = ''
            self.server = server
            if scope[1] is not None or expires is not None:
                try:
                    Thread(target=self.watch_interface, args=(server,), name='velvet-lan-network', daemon=True).start()
                except BaseException:
                    self._close_server(server)
                    raise

    def watch_interface(self, server):
        while not server.stopped.wait(10):
            if not self.check_interface(server):
                return

    def check_interface(self, server):
        if server.expires is not None and time.time() >= server.expires:
            self.stop(expected=server, reason='HTTPS 证书已过期，请重新启用并在客户端信任新证书。')
            return False
        try:
            if interface_scope(server.server_address[0]) == server.scope:
                return True
        except ValueError:
            pass
        self.stop(expected=server, reason='所选网卡、子网或网络类型已变化。核对后可重新启用局域网访问。')
        return False

    def stop(self, *, expected=None, reason=''):
        with self.lock:
            if self.server is None or expected is not None and self.server is not expected:
                return
            self._close_server(self.server)
            self.reason = reason

    def _close_server(self, server):
        server.disconnect()
        server.shutdown()
        server.server_close()
        self.server = None
