"""Read the recent works on a named actor or series page of an enabled source."""
import asyncio
import re
import unicodedata
from urllib.parse import urljoin, urlsplit

from .builtin_scraper import validate_code
from .scrapers.compat import HttpClient, RequestError, SourceError, SearchQuery, fold_number

BASES={'javbus':'https://www.javbus.com','javdb':'https://javdb.com'}
PREFIX={'javbus':{'actor':'star','series':'series'},'javdb':{'actor':'actors','series':'series'}}


def name_key(name):
    return ' '.join(unicodedata.normalize('NFKC',name).casefold().split())


def same_site(url,base):
    parts=urlsplit(url)
    return (parts.scheme=='https' and parts.netloc.casefold()==urlsplit(base).netloc.casefold()
            and not parts.username and not parts.password and not parts.fragment)


def profile_url(site,kind,url,base):
    if not same_site(url,base) or not re.fullmatch('/(?:[a-z]{2}/)?'+PREFIX[site][kind]+'/[a-zA-Z0-9_-]+/?',urlsplit(url).path) or urlsplit(url).query:
        raise ValueError('请填写该来源的演员或系列主页地址')
    return url.rstrip('/')


def detail_url(site,url,base):
    pattern=r'/v/[a-zA-Z0-9]+' if site=='javdb' else r'/(?:[a-z]{2}/)?[A-Za-z0-9][A-Za-z0-9_.-]+'
    return same_site(url,base) and re.fullmatch(pattern,urlsplit(url).path)


def parse_listing(site,text,base):
    from parsel import Selector
    html=Selector(text=text)
    nodes=html.css('a.movie-box' if site=='javbus' else 'a.box')
    results=[]
    for node in nodes:
        url=urljoin(base+'/',node.attrib.get('href',''))
        if not detail_url(site,url,base):continue
        if site=='javbus':
            dates=node.css('.photo-info date::text').getall()
            code=dates[0] if dates else ''
            title=node.css('img::attr(title), img::attr(alt)').get() or ''
            date=' '.join(dates[1:])
        else:
            code=node.css('.video-title strong::text').get() or ''
            title=' '.join(node.css('.video-title').xpath('./text()').getall()).strip()
            date=' '.join(node.css('.meta').xpath('string(.)').getall())
        try:code=validate_code(code.strip())
        except ValueError:continue
        released=re.search(r'\b(\d{4}-\d{2}-\d{2})\b',date)
        results.append(dict(code=code,title=(title.strip() or code)[:300],url=url,release=released[1] if released else ''))
        if len(results)>=60:break
    if not results and not html.xpath('//*[contains(@class,"empty-message") or contains(@class,"no-result")]'):
        raise ValueError('来源未返回可识别的作品列表，请核对主页或稍后重试')
    return results


class SourceReader:
    def __init__(self,config,sessions=None):
        self.sessions=sessions
        self.config=config

    def __call__(self,site,follow,anchors,link):
        try:return asyncio.run(self.read(site,follow,anchors,link))
        except RequestError as error:
            reasons={'rate_limited':'限流','network':'网络不可达','not_found':'主页不存在','server_error':'来源服务异常',
                     'login_required':'需登录','timeout':'连接超时','dns':'域名解析失败',
                     'geo_restricted':'地区限制','cloudflare_challenge':'访问验证','age_verification':'年龄验证',
                     'cloudflare_blocked':'访问受限','ip_banned':'来源拒绝访问','empty_response':'来源返回空页面'}
            raise ValueError('来源请求失败（'+reasons.get(error.reason,'HTTP 请求异常')+'）') from None
        except SourceError as error:
            if error.reason=='login_required':raise ValueError('此主页需要登录，请检查来源的站点凭据') from None
            raise ValueError('来源暂不可读，请检查站点设置') from None

    async def read(self,site,follow,anchors,link):
        cfg=self.config()
        options=cfg.get('scrape_site_config',{}).get(site,{})
        base=(options.get('base_url') or BASES[site]).rstrip('/')
        if self.sessions:
            async with self.sessions.client(site,cfg.get('scrape_proxy',''),options,base) as client:
                return await self.collect(site,follow,anchors,link,base,client)
        return await self.collect(site,follow,anchors,link,base,HttpClient(cfg.get('scrape_proxy',''),options,base))

    async def collect(self,site,follow,anchors,link,base,client):
        from parsel import Selector
        from .scrapers.javbus import JavBusCrawler
        from .scrapers.javdb import JavDBCrawler,reject_login_page
        crawler=(JavBusCrawler if site=='javbus' else JavDBCrawler)(client)
        crawler.base_url=base
        async def fetch(url):
            return await client.get_html(url,cookies=crawler.cookies,headers=crawler.headers)
        if link:
            url=profile_url(site,follow['kind'],link,base)
        else:
            candidates=set()
            for anchor in anchors[:2]:
                movie=anchor['urls'].get(site)
                if not movie or not detail_url(site,movie,base):
                    movie=await crawler._search(SearchQuery(anchor['code']))
                if not movie or not detail_url(site,movie,base):continue
                page=Selector(text=await fetch(movie))
                if site=='javdb':
                    reject_login_page(page,url=movie)
                    code=page.css('[data-clipboard-text]::attr(data-clipboard-text)').get()
                else:
                    code=page.xpath('//span[contains(text(),"識別碼")]/following-sibling::span[1]/text()').get()
                if not code or fold_number(code)!=fold_number(anchor['code']):continue
                names={name_key(n) for n in [follow['name'],*anchor.get('names',[])]}
                for node in page.css('a[href]'):
                    if name_key(node.xpath('string(.)').get() or '') not in names:continue
                    try:candidates.add(profile_url(site,follow['kind'],urljoin(movie,node.attrib['href']),base))
                    except ValueError:continue
                if len(candidates)>1:raise ValueError('来源存在同名条目，请指定准确的来源主页')
            if not candidates:raise ValueError('未找到对应主页，请在此关注项指定来源主页')
            url=candidates.pop()
        listing=await fetch(url)
        if site=='javdb':reject_login_page(Selector(text=listing),url=url)
        return url,parse_listing(site,listing,base)
