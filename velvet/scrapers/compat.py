"""Small Python 3.10 host for the attributed Amane source adapters."""
import asyncio
import re
import json
import socket
import ssl
import datetime
from .block import classify_block
from dataclasses import dataclass
from urllib.error import HTTPError, URLError
from urllib.request import Request, build_opener, ProxyHandler, HTTPRedirectHandler, proxy_bypass
from urllib.parse import urlparse


class SiteName:
    AVBASE = 'avbase'
    AVSOX = 'avsox'
    DAHLIA = 'dahlia'
    DMM = 'dmm'
    FALENO = 'faleno'
    GETCHU = 'getchu'
    GIGA = 'giga'
    IQQTV = 'iqqtv'
    KIN8 = 'kin8'
    MGSTAGE = 'mgstage'
    OFFICIAL = 'official'
    PRESTIGE = 'prestige'
    R18DEV = 'r18dev'
    THEPORNDB = 'theporndb'
    JAV321 = 'jav321'
    JAVBUS = 'javbus'
    FC2 = 'fc2'
    FC2CLUB = 'fc2club'
    FC2PPVDB = 'fc2ppvdb'
    FREEJAVBT = 'freejavbt'
    AIRAV = 'airav'
    XCITY = 'xcity'
    JAVDB = 'javdb'
    JAVLIBRARY = 'javlibrary'


class ActorGender:
    UNKNOWN = 'unknown'
    FEMALE = 'female'
    MALE = 'male'


@dataclass
class FilmActor:
    name: str
    gender: str = 'unknown'


@dataclass
class WesternNumber:
    alternate: str
    studio: str
    date: str


def parse_western_number(number):
    match=re.fullmatch(r'(.+?)([._-])(\d{2}|\d{4})([._-])(\d{2})([._-])(\d{2})',number)
    if not match:return None
    studio,sep,year,sep2,month,sep3,day=match.groups()
    try:date=datetime.date(int(year) if len(year)==4 else 2000+int(year),int(month),int(day))
    except ValueError:return None
    return WesternNumber(studio+sep+(year[2:] if len(year)==4 else '20'+year)+sep2+month+sep3+day, re.sub(r"[^a-z0-9]", "",studio.casefold()),date.isoformat())


class FailureReason:
    PARSE_ERROR = 'parse_error'
    AGE_VERIFICATION = 'age_verification'
    API_ERROR = 'api_error'
    LOGIN_REQUIRED = 'login_required'


class SourceError(ValueError):
    def __init__(self,reason,*args,**kwargs):
        self.reason=reason
        super().__init__(reason)


@dataclass
class CrawlerProfile:
    name: str
    base_url: str
    cookies: dict = None
    headers: dict = None
    same_origin_referer: bool = False
    urls: list | None = None
    traits: frozenset = frozenset()


@dataclass
class SearchQuery:
    number: str
    content_type: str | None = None
    file_hash: str | None = None
    partial_result: object = None


class FetchOptions:
    language=None


class MediaMetadata:
    def __init__(self, **values):
        if 'actors' in values:values['actors']=[actor.name if isinstance(actor,FilmActor) else actor for actor in values['actors']]
        self.values = values


def film_actors(names, gender=None):
    return list(dict.fromkeys(names))


def extract_text(html, *xpaths):
    return next((value for xpath in xpaths if (value := (html.xpath(xpath).get() or '').strip())), '')


def extract_all_texts(html, *xpaths):
    for xpath in xpaths:
        values = list(dict.fromkeys(v.strip() for v in html.xpath(xpath).getall() if v.strip()))
        if values:
            return values
    return []


def fold_number(value):
    value=re.sub(r'^(\d{6})_(\d{2,4})$',r'\1-\2',value)
    kin=re.fullmatch(r'kin8(?:tengoku)?[-_ ]?(\d{1,4})',value,re.I)
    if kin:return 'kin8'+kin[1].zfill(4)
    folded = re.sub(r'[-\s]', '', value).casefold()
    return re.sub(r'^fc2(?:ppv)?(?=\d+$)', 'fc2', folded)


def number_variants(number):
    # Deliberately conservative: never drop a numeric prefix without identity review.
    article_id = fc2_article_id(number)
    return tuple(dict.fromkeys((number.strip(), 'FC2-'+article_id, 'FC2-PPV-'+article_id))) if article_id else (number.strip(),)


def fc2_article_id(number):
    match = re.fullmatch(r'FC2[-_ ]?(?:PPV[-_ ]?)?(\d+)', number, re.I)
    return match[1] if match else None


def fc2_number(article_id, ppv=False):
    return ('FC2-PPV-' if ppv else 'FC2-') + article_id


def is_same_number(left, right):
    return bool(left and right) and fold_number(left) == fold_number(right)


def leading_token(text):
    return text.strip().split()[0] if text.strip() else ''


def select_number_index(found, query):
    alternate=parse_western_number(query)
    keys={fold_number(query)}|({fold_number(alternate.alternate)} if alternate else set())
    matches = [i for i, value in enumerate(found) if fold_number(value) in keys]
    return matches[0] if len(matches) == 1 else None


class RequestError(ValueError):
    def __init__(self, message, http_status=None, reason=None):
        super().__init__(message)
        self.http_status = http_status
        self.reason = reason or ('not_found' if http_status == 404 else 'rate_limited' if http_status == 429 else 'server_error' if http_status and http_status >= 500 else 'http_error' if http_status else 'network')


class SourceRedirect(HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        if urlparse(newurl).scheme!='https':raise RequestError('拒绝不安全的来源重定向')
        redirected=super().redirect_request(req,fp,code,msg,headers,newurl)
        if redirected and urlparse(newurl).netloc!=urlparse(req.full_url).netloc:
            redirected.remove_header('Cookie');redirected.remove_header('Authorization')
        return redirected


def fetch_bytes(url, proxy='', headers=None, limit=8_000_000, with_status=False,timeout=20,body=None,jar=None):
    parsed = urlparse(url)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.username:
        raise RequestError('来源资源必须使用 HTTPS')
    from urllib.request import HTTPCookieProcessor
    opener = build_opener(*([HTTPCookieProcessor(jar)] if jar is not None else []),ProxyHandler({'http': proxy, 'https': proxy} if proxy else {}),SourceRedirect())
    try:
        with opener.open(Request(url, data=body,headers=headers or {}), timeout=timeout) as response:
            payload = response.read(limit + 1)
            if len(payload) > limit:
                raise RequestError('来源响应超过大小限制')
            result = (payload, response.headers.get('Content-Type', ''))
            return (*result, response.status) if with_status else result
    except HTTPError as exc:
        reason = classify_block(exc.read(100_000).decode('utf-8', errors='replace'))
        raise RequestError('来源 HTTP ' + str(exc.code), exc.code, reason if reason != 'empty_response' else None) from None
    except (TimeoutError, socket.timeout):
        raise RequestError('来源请求超时', reason='timeout') from None
    except (URLError, OSError) as exc:
        underlying = exc.reason if isinstance(exc, URLError) else exc
        reason = 'timeout' if isinstance(underlying, (TimeoutError, socket.timeout)) else 'dns' if isinstance(underlying, socket.gaierror) else 'tls' if isinstance(underlying, ssl.SSLError) else 'network'
        if (isinstance(underlying, ConnectionRefusedError)
                and urlparse(proxy).hostname in ('127.0.0.1', 'localhost', '::1')
                and not proxy_bypass(parsed.netloc)):
            raise RequestError('本机刮削代理拒绝连接', reason='proxy_unreachable') from None
        raise RequestError('来源网络连接失败', reason=reason) from None


class HttpClient:
    def __init__(self, proxy='', options=None,source_url=''):
        self.proxy = proxy
        self.options=options or {};self.host=urlparse(source_url).hostname
        from http.cookiejar import CookieJar
        self.jar=CookieJar() if self.host=='avsox.click' else None

    async def get_html(self, url, cookies=None, headers=None):
        request_headers = {'User-Agent': 'Mozilla/5.0', **(headers or {})}
        if cookies:
            request_headers['Cookie'] = '; '.join(k + '=' + v for k, v in cookies.items())
        if self.options.get('cookie') and urlparse(url).hostname==self.host:request_headers['Cookie']=self.options['cookie']
        for attempt in range(int(self.options.get('retries',1))+1):
            try:
                body, _ = await asyncio.to_thread(fetch_bytes, url, self.proxy, request_headers,timeout=int(self.options.get('timeout',20)),**({'jar':self.jar} if self.jar is not None else {}))
                break
            except RequestError as exc:
                if attempt>=int(self.options.get('retries',1)) or exc.reason not in ('network','timeout','dns','rate_limited','server_error'):raise
                await asyncio.sleep(min(2**attempt,4))
        text = body.decode('utf-8', errors='replace')
        reason = classify_block(text)
        if reason:
            raise RequestError('来源页面无法用于刮削', reason=reason)
        return text


    async def get_json(self,url,headers=None,**kwargs):
        return json.loads(await self.get_html(url,headers=headers,**kwargs))

    async def post_json(self,url,*,json,headers=None,**kwargs):
        import json as codec
        fields={'Content-Type':'application/json','User-Agent':'Mozilla/5.0',**(headers or {})}
        if self.options.get('cookie') and urlparse(url).hostname==self.host:
            fields['Cookie']=self.options['cookie']
        payload,_=await asyncio.to_thread(fetch_bytes,url,self.proxy,fields,body=codec.dumps(json).encode(),
                                           timeout=int(self.options.get('timeout',20)),jar=self.jar)
        reason=classify_block(payload.decode('utf8','replace'))
        if reason:raise RequestError('来源限制访问',reason=reason)
        return codec.loads(payload)

class Crawler:
    @staticmethod
    def _parse_runtime(text):
        match = re.search(r'\d+', text or '')
        return int(match[0]) if match else None

    def __init__(self, client):
        profile = self.profile()
        self.client = client
        self.base_url = profile.base_url
        self.cookies = profile.cookies or {}
        self.headers = profile.headers or {}

    async def fetch(self, query):
        url = await self._search(query)
        return await self._scrape(url) if url else None
