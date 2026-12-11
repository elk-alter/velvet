"""Serve an explicitly staged frontend through the host's existing identity checks."""
import hashlib
import re

ASSET_PATH = re.compile(r'/assets/[A-Za-z0-9_-]+\.(?:js|css|txt)')
CONTENT_TYPES = {'.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain'}


def serve_frontend(handler, path, root):
    """Return True only for a handled shell, static asset or LAN session check.

    The caller validates Host before dispatch. Protected data, media and POSTs
    always go through the host's existing authorization and scope checks.
    """
    shared = handler.lan_sessions() is not None
    asset = path.startswith('/assets/')
    page = path == '/' or path.startswith('/app/') or (shared and path == '/lan-login')
    whoami = shared and path == '/api/lan/whoami'
    if not (page or asset or whoami):
        return False
    index = root / 'index.html'
    if not index.is_file():
        return False
    if asset:
        # The login page also needs the application bundle before authentication.
        file = root / path[1:]
        if not ASSET_PATH.fullmatch(path) or not file.is_file():
            handler.send({}, status=404)
        else:
            handler.send(file.read_bytes(), CONTENT_TYPES[file.suffix] + '; charset=utf-8')
        return True
    if not shared:
        handler.send(index.read_bytes(), 'text/html; charset=utf-8')
        return True

    server = handler.server
    cookie = handler.headers.get('Cookie')
    role = server.role(cookie)
    key = ''
    if role:
        sessions = server.viewer_sessions if role == 'viewer' else server.lan_sessions
        token = sessions.token(cookie)
        if not token:
            handler.send({}, status=401)
            return True
        key = hashlib.sha256(token.encode()).hexdigest()[:24]
    if whoami:
        handler.send({'role': role, 'session': key}, status=200 if role else 401)
        return True

    viewer_page = path == '/app/shared' or path.startswith('/app/shared/')
    login_page = path in ('/app/login', '/lan-login')
    if role and path != '/app/headset' and (login_page or (role == 'viewer') != viewer_page):
        handler.lan_redirect('/app/shared' if role == 'viewer' else '/app/library')
        return True
    # Keep deep links intact across sign-in. Only server-derived values enter HTML.
    html = index.read_text(encoding='utf-8')
    attrs = f'<html data-access="{role or "login"}" data-session="{key}" '
    handler.send(html.replace('<html ', attrs, 1).encode(), 'text/html; charset=utf-8')
    return True
