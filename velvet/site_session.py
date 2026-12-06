"""Use an app-owned Edge profile for JavDB. Session material stays with Edge."""
import asyncio
from contextlib import asynccontextmanager
import hashlib
import os
from pathlib import Path
from concurrent.futures import Future, TimeoutError as FutureTimeout
import threading
from urllib.parse import urljoin,urlsplit

from .scrapers.compat import HttpClient,RequestError
from .scrapers.block import classify_block

ORIGIN='https://javdb.com'


def edge_executable():
    if os.name!='nt':return None
    for root in ('ProgramFiles(x86)','ProgramFiles','LOCALAPPDATA'):
        if os.environ.get(root):
            path=Path(os.environ[root])/'Microsoft/Edge/Application/msedge.exe'
            if path.is_file():return path
    return None


class SiteSession:
    def __init__(self,data):
        key=hashlib.sha256(os.path.normcase(str(Path(data).resolve())).encode()).hexdigest()[:24]
        self.root=Path(os.environ.get('LOCALAPPDATA',str(data)))/'Velvet'/'site-sessions'/key
        self.lock=threading.Lock()
        self.profile_lock=threading.Lock()
        self.generation=0
        self.window=None
        self.loop=None
        self.context=None
        self.stop_window=None
        self.launch=None

    @property
    def enabled(self):
        return os.name=='nt' and (self.root/'enabled').is_file()

    def login(self,proxy=''):
        edge=edge_executable()
        if not edge:raise ValueError('请在安装 Microsoft Edge 的 Windows 主机上打开')
        if not self.lock.acquire(timeout=2):raise ValueError('正在读取站点，请稍后再打开登录窗口')
        try:
            if self.loop and self.context:
                async def focus():
                    if self.context and self.context.pages:await self.context.pages[0].bring_to_front()
                asyncio.run_coroutine_threadsafe(focus(),self.loop)
                return
            if not self.window or not self.window.is_alive():
                if not self.profile_lock.acquire(False):raise ValueError('站点会话正在读取，请稍后再登录')
                self.launch=Future()
                self.window=threading.Thread(target=self._window_thread,args=(self.launch,self.generation,proxy),daemon=True,name='javdb-login')
                try:self.window.start()
                except RuntimeError:
                    self.profile_lock.release();raise
            launch=self.launch
        finally:self.lock.release()
        try:launch.result(timeout=25)
        except FutureTimeout:raise ValueError('登录窗口仍在启动，请稍候') from None

    def _window_thread(self,launch,generation,proxy):
        try:asyncio.run(self._show(launch,generation,proxy))
        except Exception:
            if not launch.done():launch.set_exception(ValueError('无法启动登录窗口，请检查系统 Edge'))
        finally:
            with self.lock:self.context=self.loop=self.stop_window=None
            self.profile_lock.release()

    async def _show(self,launch,generation,proxy):
        from playwright.async_api import async_playwright
        self.root.mkdir(parents=True,exist_ok=True)
        async with async_playwright() as driver:
            context=await driver.chromium.launch_persistent_context(str(self.root/'profile'),channel='msedge',headless=False,
                proxy={'server':proxy} if proxy else None)
            stopped=asyncio.Event()
            browser_closed=False
            def on_closed(*args):
                nonlocal browser_closed
                browser_closed=True;stopped.set()
            context.on('close',on_closed)
            try:
                page=context.pages[0] if context.pages else await context.new_page()
                await page.goto(ORIGIN+'/login',wait_until='commit',timeout=20000)
                with self.lock:
                    if generation!=self.generation:raise ValueError('专用会话已停用')
                    self.loop,self.context,self.stop_window=asyncio.get_running_loop(),context,stopped
                    (self.root/'enabled').touch()
                launch.set_result(True)
                await stopped.wait()
            finally:
                if not browser_closed:await context.close()

    def disable(self):
        with self.lock:
            self.generation+=1
            (self.root/'enabled').unlink(missing_ok=True)
        self.close_window()

    def close_window(self):
        with self.lock:
            if self.stop_window and self.loop:self.loop.call_soon_threadsafe(self.stop_window.set)

    @asynccontextmanager
    async def client(self,source,proxy,options,base):
        if source!='javdb' or base.rstrip('/')!=ORIGIN or not self.enabled:
            yield HttpClient(proxy,options,base)
            return
        with self.lock:
            loop,context=self.loop,self.context
            launching=self.window and self.window.is_alive() and not context
        if context and loop:
            yield VisiblePages(loop,context.request,options.get('timeout',20))
            return
        if launching:raise RequestError('登录窗口正在切换，请稍后重试',reason='session_busy')
        from playwright.async_api import async_playwright,Error
        if not self.profile_lock.acquire(False):raise RequestError('站点会话忙',reason='session_busy')
        try:
            async with async_playwright() as driver:
                try:
                    context=await driver.chromium.launch_persistent_context(str(self.root/'profile'),
                        channel='msedge',headless=True,proxy={'server':proxy} if proxy else None)
                except Error:raise RequestError('请关闭专用登录窗口后重试',reason='session_busy') from None
                try:yield SessionPages(context.request,options.get('timeout',20))
                finally:await context.close()
        finally:self.profile_lock.release()


class SessionPages:
    def __init__(self,request,timeout,origin=None):
        self.request=request
        self.origin=origin or ORIGIN
        self.timeout=timeout

    async def get_html(self,url,**kwargs):
        from playwright.async_api import Error
        for _ in range(4):
            parsed=urlsplit(url)
            if parsed.scheme+'://'+parsed.netloc!=self.origin:
                raise RequestError('站点跳转需要人工登录',reason='login_required')
            if parsed.path.startswith(('/login','/auth','/sign_in')):
                raise RequestError('请重新登录 JavDB',reason='login_required')
            try:reply=await self.request.get(url,timeout=self.timeout*1000,max_redirects=0,fail_on_status_code=False)
            except Error:raise RequestError('站点请求失败',reason='network') from None
            try:
                if 300<=reply.status<400 and reply.headers.get('location'):
                    url=urljoin(url,reply.headers['location']);continue
                if not reply.ok:raise RequestError('来源返回 HTTP '+str(reply.status),reply.status)
                if int(reply.headers.get('content-length','0') or 0)>8_000_000:raise RequestError('来源响应过大')
                raw=await reply.body()
                if len(raw)>8_000_000:raise RequestError('来源响应过大')
                value=raw.decode('utf-8','replace')
                reason=classify_block(value)
                if reason:raise RequestError('来源限制访问',reason=reason)
                return value
            finally:await reply.dispose()
        raise RequestError('站点重定向异常')


class VisiblePages:
    """Run requests on the Playwright loop that owns the interactive context."""
    def __init__(self,loop,request,timeout):
        self.loop=loop
        self.pages=SessionPages(request,timeout)

    async def get_html(self,url,**kwargs):
        if self.loop.is_closed():raise RequestError('会话窗口已关闭，请重试',reason='session_busy')
        pending=asyncio.run_coroutine_threadsafe(self.pages.get_html(url),self.loop)
        return await asyncio.wrap_future(pending)
