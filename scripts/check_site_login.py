"""Verify the Windows Edge login flow using a loopback-only synthetic origin."""
import asyncio
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
import sys
import tempfile
import threading
from unittest.mock import patch
from playwright.async_api import BrowserType

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from velvet.site_session import SiteSession

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        login=self.path=='/login'
        allowed=login or 'fixture=verified' in self.headers.get('Cookie','')
        self.send_response(200 if allowed else 401)
        if login:self.send_header('Set-Cookie','fixture=verified; HttpOnly; Path=/; Max-Age=300')
        self.end_headers()
        self.wfile.write(b'synthetic film metadata' if allowed else b'login required')
    def log_message(self,*args):pass

async def check_reader(session,origin):
    async with session.client('javdb','',{},origin) as client:
        assert 'synthetic film metadata' in await client.get_html(origin+'/v/fixture')
        try:await client.get_html('https://other.invalid/v/fixture')
        except ValueError:pass
        else:raise AssertionError('cross-site request accepted')

if __name__=='__main__':
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    origin='http://127.0.0.1:'+str(server.server_port)
    launch=BrowserType.launch_persistent_context
    async def hidden(browser,*args,**kwargs):
        return await launch(browser,*args,**{**kwargs,'headless':True})
    try:
        with tempfile.TemporaryDirectory() as temp,patch('velvet.site_session.ORIGIN',origin),patch.object(BrowserType,'launch_persistent_context',hidden):
            session=SiteSession(temp);session.root=Path(temp)/'fixture'
            session.login()
            asyncio.run(check_reader(session,origin))
            session.close_window()
            session.window.join(10)
            asyncio.run(check_reader(session,origin))
            session.disable()
            assert not session.enabled
            print('Edge login, live session reuse, persisted session reuse and disable passed')
    finally:
        server.shutdown();server.server_close();thread.join()
