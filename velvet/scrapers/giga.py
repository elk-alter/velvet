# SPDX-License-Identifier: GPL-3.0-only
# Adapted from Amane @ 99369d2 for Velvet. See NOTICE.
from __future__ import annotations
import asyncio
import re
from typing import TYPE_CHECKING
from urllib.parse import urljoin

from parsel import Selector

from .adapter_support import SiteName
from .adapter_support import FailureReason, SourceError
from .adapter_support import Crawler, CrawlerProfile
from .adapter_support import FetchOptions, MediaMetadata, SearchQuery, film_actors
from .adapter_support import extract_all_texts, extract_text

# 站点把搜索结果放在 ``div.thumBox`` 内, 条目的商品链接固定指向商品页; 锚点顺序不固定, 按前缀过滤.
_PRODUCT_PATH = "/product/index.php"
class GigaCrawler(Crawler):
    @classmethod
    def profile(cls) -> CrawlerProfile:
        return CrawlerProfile(name=SiteName.GIGA, base_url="https://www.giga-web.jp")

    async def _search(self, query: SearchQuery, options: FetchOptions | None = None) -> str | None:
        text = await self._get_html(f"{self.base_url}/search/?keyword={query.number}")
        if not text:
            return None

        html = Selector(text=text)
        results = html.xpath('//div[contains(@class,"thumBox")]//a/@href').getall()
        urls = [urljoin(self.base_url, r) for r in results if _PRODUCT_PATH in r]
        return urls[0] if urls else None

    async def _scrape(self, url: str, options: FetchOptions | None = None) -> MediaMetadata | None:
        text = await self._get_html(url)
        if not text:
            return None

        html = Selector(text=text)

        title = extract_text(html, '//div[@id="works_pic"]//h5/text()')
        if not title:
            return None

        actors = extract_all_texts(html, '//div[@id="works_txt"]//a[contains(@href,"actor_id")]/text()')
        cover = extract_text(html, '//div[@id="works_pic"]//img/@src')
        extrafanart = extract_all_texts(html, '//div[contains(@class,"gasatsu_images_pc")]//img/@src')

        return MediaMetadata(
            number=extract_text(html, self._work_field("作品番号")),
            title=title,
            actors=film_actors(actors),
            studio="GIGA",
            release=extract_text(html, self._work_field("DVDリリース日")) or None,
            runtime=self._parse_runtime(extract_text(html, self._work_field("収録時間"))),
            thumb_urls=[urljoin(url, cover)] if cover else [],
            extrafanart=[urljoin(url, u) for u in extrafanart],
            source_url=url,
        )

    async def _get_html(self, url: str) -> str:
        html = await self.client.get_html(url, headers=self._referer())
        if '/cookie_set.php' in html and not Selector(text=html).css('div.thumBox, #works_txt'):
            raise SourceError(FailureReason.AGE_VERIFICATION)
        return html

    @staticmethod
    def _work_field(label: str) -> str:
        """作品信息里 ``<dt>标签</dt><dd>值</dd>`` 的取值路径; ``dd`` 是 ``dt`` 的兄弟, 不是子节点."""
        return f'//div[@id="works_txt"]//dl[dt[text()="{label}"]]/dd/text()'

    def _referer(self) -> dict[str, str]:
        """站内请求要求带 Referer; 缺失时搜索与商品页都返回首页."""
        return {"Referer": f"{self.base_url}/"}

    @staticmethod
    def _parse_runtime(text: str) -> int | None:
        if not text:
            return None
        match = re.search(r"(\d+)", text)
        return int(match.group(1)) if match else None
