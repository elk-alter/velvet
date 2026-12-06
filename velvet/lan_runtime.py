"""An explicitly enabled HTTPS listener and its independent browser sessions."""

import errno
from dataclasses import dataclass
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
from .lan_certificates import address_qr, issue, load_identity, server_context
from .lan_state import LanState


COOKIE_NAME = '__Host-velvet-lan'
REMEMBER_SECONDS = 30 * 24 * 60 * 60
SESSION_SECONDS = 12 * 60 * 60
PLAYER_SECONDS = 2 * 60 * 60
PRIVATE_NETWORKS = tuple(IPv4Network(network) for network in ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'))
WINDOWS_NETWORK = """
$ErrorActionPreference = 'Stop'
$entry = Get-NetIPAddress -AddressFamily IPv4 -IPAddress $env:VELVET_LAN_PROBE_IP -ErrorAction Stop
$profile = Get-NetConnectionProfile -InterfaceIndex $entry.InterfaceIndex -ErrorAction Stop
@{prefix=$entry.PrefixLength;interface=$entry.InterfaceIndex;profile=$profile.InstanceID;category=$profile.NetworkCategory.ToString()} | ConvertTo-Json -Compress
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
        return IPv4Network(f'{ip}/32'), None, None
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
        profile_id = profile['profile']
        if not isinstance(profile_id, str) or not profile_id:
            raise ValueError('Missing network profile')
    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as error:
        raise ValueError('无法核对所选网卡地址') from error
    if profile['category'] != 'Private' or not any(network.subnet_of(private) for private in PRIVATE_NETWORKS):
        raise ValueError('所选网卡必须连接到 Windows 专用局域网')
    return network, interface, profile_id


@dataclass(frozen=True)
class PlayerTicket:
    login: str
    peer: str
    video: int
    source: tuple
    expires: float


class OwnerSessions:
    def __init__(self, username, password=None, *, saved=None, allow_pin=False):
        if not isinstance(username, str) or not 1 <= len(username.strip()) <= 64:
            raise ValueError('请输入 1–64 字符的账号')
        self.username = username.strip()
        if saved is None:
            pin = allow_pin and isinstance(password, str) and len(password) == 6 and password.isascii() and password.isdecimal()
            if not pin and (not isinstance(password, str) or not 12 <= len(password) <= 128):
                if allow_pin:
                    raise ValueError('管理员密码须为 6 位数字或 12–128 个字符')
                raise ValueError('密码长度须为 12–128 字符')
            self.salt = secrets.token_bytes(16)
            self.digest = self._hash(password)
        else:
            self.salt, self.digest = bytes.fromhex(saved['salt']), bytes.fromhex(saved['digest'])
            if len(self.salt) != 16 or len(self.digest) != 64:
                raise ValueError('局域网登录配置无效')
        self.lock = Lock()
        self.workers = BoundedSemaphore(2)
        self.attempts = {}
        self.sessions = {}
        self.player_tickets = {}

    def verifier(self):
        return {'username': self.username, 'salt': self.salt.hex(), 'digest': self.digest.hex()}

    def _hash(self, password):
        return hashlib.scrypt(password.encode('utf-8'), salt=self.salt, n=2**14, r=8, p=1)

    def sign_in(self, peer, username, password, *, remember=False):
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
                self.sessions[token] = now + (REMEMBER_SECONDS if remember else SESSION_SECONDS)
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

    def issue_player_ticket(self, header, peer, video, source):
        login = self.token(header)
        now = time.monotonic()
        with self.lock:
            session_end = self.sessions.get(login, 0)
            if now >= session_end:
                return None
            self.player_tickets = {key: value for key, value in self.player_tickets.items()
                                   if now < min(value.expires, self.sessions.get(value.login, 0))}
            if len(self.player_tickets) >= 128:
                del self.player_tickets[next(iter(self.player_tickets))]
            key = secrets.token_urlsafe(32)
            self.player_tickets[key] = PlayerTicket(login, peer, video, source, min(session_end, now + PLAYER_SECONDS))
            return key

    def player_ticket(self, key, peer, video):
        with self.lock:
            ticket = self.player_tickets.get(key)
            if ticket and ticket.peer == peer and ticket.video == video and time.monotonic() < min(
                    ticket.expires, self.sessions.get(ticket.login, 0)):
                return ticket
        return None

    @staticmethod
    def cookie(token='', *, remember=False):
        lifetime = REMEMBER_SECONDS if remember else SESSION_SECONDS
        return f'{COOKIE_NAME}={token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age={lifetime if token else 0}'


class OwnerServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != 'nt'
    request_queue_size = 16

    def __init__(self, address, handler, context, scope, sessions, viewer_sessions, viewer_roots):
        self.tls = context
        self.scope = scope
        self.stopped = Event()
        self.lan_sessions = sessions
        self.viewer_sessions = viewer_sessions
        self.viewer_roots = viewer_roots
        self.peers = set()
        self.peers_lock = Lock()
        self.establishing = BoundedSemaphore(32)
        self.accepting = True
        super().__init__(address, handler)
        host, port = self.server_address
        self.host = host if port == 443 else f'{host}:{port}'
        self.origin = 'https://' + self.host

    def role(self, cookie):
        if self.lan_sessions.authenticated(cookie):
            return 'owner'
        if self.viewer_sessions and self.viewer_sessions.authenticated(cookie):
            return 'viewer'
        return None

    def revoke(self, cookie):
        self.lan_sessions.revoke(cookie)
        if self.viewer_sessions:
            self.viewer_sessions.revoke(cookie)

    def sign_in(self, peer, username, password, *, remember=False):
        sessions = self.viewer_sessions if self.viewer_sessions and username == self.viewer_sessions.username else self.lan_sessions
        return sessions.sign_in(peer, username, password, remember=remember)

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
    def __init__(self, data=None):
        self.server = None
        self.lock = Lock()
        self.config_lock = Lock()
        self.state = LanState(data) if os.name == 'nt' and data is not None else None
        self.closed = False
        self.reason = ''

    def status(self):
        with self.lock:
            server = self.server
            return {'running': server is not None, 'address': server.origin if server else '', 'reason': self.reason,
                    'viewer_enabled': bool(server and server.viewer_sessions)}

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
        with self.lock:
            state['expires'] = self.server.expires if self.server and self.server.certificate == ca else None
        return state

    def certificate(self):
        with self.lock:
            return self.server.certificate if self.server else None

    def qr_image(self):
        address = self.status()['address']
        return address_qr(address) if address and find_spec('qrcode') else None

    @staticmethod
    def viewer_identity(owner, viewer, *, saved=False):
        if viewer is None:
            return None, ()
        if not isinstance(viewer, dict):
            raise ValueError('观看账号配置无效')
        roots = viewer.get('roots')
        if not isinstance(roots, list) or not 1 <= len(roots) <= 32 or any(
                not isinstance(root, str) or not 1 <= len(root) <= 1024 for root in roots):
            raise ValueError('请为观看账号选择 1–32 个媒体库')
        sessions = OwnerSessions(viewer.get('username'), viewer.get('password'), saved=viewer if saved else None)
        if owner.username == sessions.username:
            raise ValueError('观看账号和管理员账号需要使用不同名称')
        return sessions, tuple(dict.fromkeys(roots))

    def start(self, handler, *, primary, address, port, certificate, private_key, username, password, viewer=None):
        if not all(isinstance(value, str) and value for value in (address, certificate, private_key)):
            raise ValueError('请选择地址和 HTTPS 证书')
        scope = interface_scope(address)
        context = server_context()
        try:
            context.load_cert_chain(certificate, private_key, password=lambda: '')
        except OSError as error:
            raise ValueError('无法加载 HTTPS 证书和私钥') from error
        with self.config_lock:
            sessions = OwnerSessions(username, password, allow_pin=True)
            viewer_sessions, roots = self.viewer_identity(sessions, viewer)
            self._listen(handler, primary, address, port, scope, context, sessions,
                         viewer_sessions=viewer_sessions, roots=roots)

    def start_managed(self, handler, *, primary, address, port, username, password, viewer=None):
        if not isinstance(address, str):
            raise ValueError('请选择局域网地址')
        if not find_spec('qrcode'):
            raise ValueError('请先安装局域网依赖 requirements-lan.txt')
        with self.config_lock:
            scope = interface_scope(address)
            sessions = OwnerSessions(username, password, allow_pin=True)
            viewer_sessions, roots = self.viewer_identity(sessions, viewer)
            identity = issue(address)
            context, certificate, expires = load_identity(identity)
            self._listen(handler, primary, address, port, scope, context, sessions, certificate, expires,
                         viewer_sessions=viewer_sessions, roots=roots)
            if self.state is not None:
                try:
                    self.state.save({'address': address, 'port': port, 'scope': [str(scope[0]), *scope[1:]],
                                     'identity': identity, 'owner': sessions.verifier(),
                                     'viewer': viewer_sessions.verifier() | {'roots': list(roots)} if viewer_sessions else None})
                except (OSError, ValueError) as error:
                    self.stop()
                    raise ValueError('无法保存受保护的局域网配置，HTTPS 入口已关闭') from error

    def restore(self, handler, primary):
        if self.state is None:
            return
        with self.config_lock:
            if self.closed or self.status()['running']:
                return
            try:
                config = self.state.read()
                if config is None:
                    return
                address = config['address']
                scope = interface_scope(address)
                if config['scope'] != [str(scope[0]), *scope[1:]]:
                    raise ValueError('已保存的局域网网卡或网络已变更，请重新启用。')
                context, certificate, expires = load_identity(config['identity'])
                owner = config['owner']
                sessions = OwnerSessions(owner['username'], saved=owner)
                viewer, roots = self.viewer_identity(sessions, config.get('viewer'), saved=True)
                self._listen(handler, primary, address, config['port'], scope, context, sessions, certificate, expires,
                             viewer_sessions=viewer, roots=roots)
            except (OSError, KeyError, TypeError, ValueError):
                with self.lock:
                    self.reason = '无法恢复已保存的局域网入口。请核对网卡、证书有效期和 Windows 账号后重新启用。'

    def disable(self):
        with self.config_lock:
            try:
                if self.state is not None:
                    self.state.clear()
            finally:
                self.stop()

    def close(self):
        with self.config_lock:
            self.closed = True
            self.stop()

    def _listen(self, handler, primary, address, port, scope, context, sessions, certificate=None, expires=None,
                *, viewer_sessions=None, roots=()):
        if type(port) is not int or not 1 <= port <= 65535:
            raise ValueError('请输入有效的局域网端口')
        with self.lock:
            if self.closed:
                raise ValueError('Velvet 服务正在关闭')
            if self.server is not None:
                raise ValueError('请先停止当前局域网入口')
            try:
                server = OwnerServer((address, port), handler, context, scope, sessions, viewer_sessions, roots)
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
