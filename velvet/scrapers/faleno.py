# SPDX-License-Identifier: GPL-3.0-only
# Adapted from Amane @ 99369d2 for Velvet. See NOTICE.
from __future__ import annotations
from collections.abc import Mapping
from typing import ClassVar

from .adapter_support import SiteName
from .adapter_support import CrawlerProfile
from .wp_works import WordPressWorksCrawler


class FalenoCrawler(WordPressWorksCrawler):
    """FALENO 集团官网. 同站还发布 maryGOLD 与 JimmyScandal 番号, 发行商按番号前缀判定."""

    rest_prefix = "/top"
    studio = "FALENO"
    default_publisher = "FALENOstar"
    publisher_prefixes: ClassVar[Mapping[str, str]] = {"mgold": "maryGOLD", "jimmy": "JimmyScandal"}

    @classmethod
    def profile(cls) -> CrawlerProfile:
        return CrawlerProfile(name=SiteName.FALENO, base_url="https://faleno.jp")
