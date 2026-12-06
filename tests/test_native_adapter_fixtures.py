"""Exercise provider response parsers with synthetic film pages and local fixtures."""
import asyncio
import json
import unittest
from unittest.mock import AsyncMock, patch

from velvet.builtin_scraper import source_types
from velvet.scrapers.compat import SearchQuery, fold_number


class ProviderFixtures(unittest.TestCase):
    def test_detail_page_contracts(self):
        cases = {
            "getchu": ("soft/1", '<h1 id="soft-title">DEMO-123 Fixture film</h1>'),
            "iqqtv": ("detail/1", '<h1 class="h4 b">Fixture film DEMO-123</h1>'),
            "mgstage": ("product/product_detail/DEMO-123/", '<div id="center_column"><div><h1>Fixture film</h1></div></div>'),
            "official": ("works/1", '<title>Fixture film | Studio</title><div class="th">品番</div><div class="td"><p>DEMO123</p></div>'),
            "giga": ("works/1", '<div id="works_pic"><h5>Fixture film</h5></div><div id="works_txt"><dl><dt>作品番号</dt><dd>DEMO-123</dd></dl></div>'),
            "avbase": ("works/DEMO-123", '<script id="__NEXT_DATA__">' + json.dumps({"props":{"pageProps":{"work":{"work_id":"DEMO-123","title":"Fixture film"}}}}) + '</script>'),
            "dmm": ("mono/dvd/-/detail/=/cid=demo123/", '<h1 id="title">Fixture film</h1>'),
        }
        for source, (path, html) in cases.items():
            with self.subTest(source=source):
                client = AsyncMock()
                client.get_html.return_value = html
                parser = source_types()[source](client)
                result = asyncio.run(parser._scrape(parser.base_url + "/" + path))
                self.check_film(result)

    def check_film(self, result):
        self.assertIsNotNone(result)
        self.assertEqual(fold_number(result.values["number"]), "demo123")
        self.assertIn("Fixture film", result.values["title"])

    def test_json_responses(self):
        sources = source_types()
        client = AsyncMock()
        client.options = {"api_token": "fixture"}
        client.get_json.return_value = {"sku":[{"deliveryItemId":"DEMO-123"}], "title":"Fixture film"}
        self.check_film(asyncio.run(sources["prestige"](client)._scrape("https://example.invalid/123")))
        client.get_html.return_value = "<html></html>"
        client.post_json.return_value = {"code":200,"data":{"movieFanHao":"DEMO-123","title":"Fixture film"}}
        self.check_film(asyncio.run(sources["avsox"](client)._scrape("https://example.invalid/cn/movie/123")))

        client.post_json.return_value = {"data":{"searchScene":[{"code":"DEMO-123","id":"fixture","title":"Fixture film"}]}}
        source = sources["theporndb"](client)
        self.check_film(asyncio.run(source.fetch(SearchQuery("DEMO-123"))))
        self.assertIsNone(asyncio.run(source.fetch(SearchQuery("DEMO-124"))))

    @patch("psycopg.connect")
    def test_local_mirror_read_only_exact_row(self, connect):
        from velvet.scrapers.r18dev import R18DevCrawler
        connection = connect.return_value.__enter__.return_value
        row = dict.fromkeys("dvd_id content_id title_ja title_en comment_ja comment_en release_date runtime_mins jacket_full_url jacket_thumb_url".split())
        row.update(dvd_id="DEMO-123", title_en="Fixture film")
        connection.execute.return_value.fetchall.return_value = [row]
        self.check_film(R18DevCrawler.lookup("fixture", "DEMO-123"))
        self.assertEqual(connection.execute.call_args_list[0].args, ("SET TRANSACTION READ ONLY",))
        self.assertIsNone(R18DevCrawler.lookup("fixture", "DEMO-124"))

    def test_smart_route_collects_rating_then_reuses_cache_during_outage(self):
        import tempfile
        import time
        from velvet.builtin_scraper import Engine
        from velvet.scrapers.compat import Crawler, CrawlerProfile, MediaMetadata, RequestError

        class Fixture(Crawler):
            @classmethod
            def profile(cls):
                return CrawlerProfile("fixture", "https://fixture.invalid")

            async def fetch(self, query):
                return MediaMetadata(number=query.number, title="Fixture film", release="2026-01-01",
                                     studio="Fixture studio", tags=["Fixture"], poster_urls=["https://fixture.invalid/cover"])

        class Rated(Fixture):
            async def fetch(self, query):
                return MediaMetadata(number=query.number, score=4.25)

        class Missing(Fixture):
            async def fetch(self, query):
                raise RequestError("test response", http_status=404)

        registry = {"javbus":Fixture, "javdb":Rated, "jav321":Missing}
        config = {"scrape_sources":list(registry), "scrape_strategy":"auto"}
        with tempfile.TemporaryDirectory() as folder, patch("velvet.builtin_scraper.source_types", return_value=registry), patch("velvet.builtin_scraper.asyncio.sleep", new_callable=AsyncMock):
            engine = Engine(folder, lambda:config)
            result, outcomes = engine.fetch("DEMO-222")
            self.assertEqual(result["score"], 4.25)
            self.assertEqual([item["site"] for item in outcomes], ["javbus", "javdb"])
            with engine.connect() as db:
                db.execute("INSERT INTO source_cooldowns VALUES(?,?,?)", ("javbus", time.time()+120, "network"))
            replay, cached = engine.fetch("DEMO-222")
            self.assertEqual(replay["score"], 4.25)
            self.assertTrue(all(item["cached"] for item in cached))
            config["scrape_sources"] = ["jav321"]
            missing = engine.fetch("DEMO-222")[1]
            self.assertEqual([(row["site"], row["outcome"]) for row in missing], [("jav321", "not_found")])

    def test_javdb_checks_fc2_alias_and_ignores_similar_article(self):
        client = AsyncMock()
        def search(url, **kwargs):
            if "FC2-PPV-123456" in url:
                return '<a class="box result" href="/v/exact"><div class="video-title title"><strong>FC2-PPV-123456</strong></div></a>'
            return '<a class="box" href="/v/other"><div class="video-title"><strong>FC2-PPV-1234567</strong></div></a>'
        client.get_html.side_effect = search
        source = source_types()["javdb"](client)
        path = asyncio.run(source._search(SearchQuery("FC2-123456")))
        self.assertEqual(path, source.base_url + "/v/exact")
        self.assertEqual(client.get_html.await_count, 2)

    def test_smart_batches_are_bounded_and_keep_priority_when_later_site_finishes_first(self):
        import tempfile
        from velvet.builtin_scraper import Engine
        from velvet.scrapers.compat import Crawler, CrawlerProfile, MediaMetadata

        async def run(folder):
            started = []
            options = {}
            second_ready = asyncio.Event()
            def adapter(site):
                class Source(Crawler):
                    @classmethod
                    def profile(cls):
                        return CrawlerProfile(site, "https://fixture.invalid")
                    async def fetch(self, query):
                        started.append(site)
                        options[site] = self.client.options
                        if site == "javbus":
                            await asyncio.wait_for(second_ready.wait(), 2)
                            self_test.assertEqual(started, ["javbus", "javdb"])
                        elif site == "javdb":
                            second_ready.set()
                        return MediaMetadata(number=query.number, title=site)
                return Source
            self_test = self
            registry = {site:adapter(site) for site in ("javbus", "javdb", "jav321")}
            cfg = {"scrape_sources":list(registry), "scrape_strategy":"auto",
                   "scrape_site_config":{"javdb":{"timeout":30,"retries":2}}}
            with patch("velvet.builtin_scraper.source_types", return_value=registry):
                result, outcomes = await Engine(folder, lambda:cfg).fetch_async("DEMO-123")
            self.assertEqual([row["site"] for row in outcomes], list(registry))
            self.assertEqual(result["title"], "javbus")
            self.assertEqual(options["javbus"], {"timeout":8, "retries":0})
            self.assertEqual(options["javdb"], {"timeout":30, "retries":2})
        with tempfile.TemporaryDirectory() as folder:
            asyncio.run(run(folder))

    def test_learned_complete_source_runs_alone_after_restart_and_falls_back(self):
        import tempfile
        from velvet.builtin_scraper import Engine
        from velvet.scrapers.compat import Crawler, CrawlerProfile, MediaMetadata
        calls = []
        empty = set()
        def adapter(site, delay):
            class Source(Crawler):
                @classmethod
                def profile(cls):
                    return CrawlerProfile(site, "https://fixture.invalid")
                async def fetch(self, query):
                    calls.append(site)
                    await asyncio.sleep(delay)
                    if site in empty:
                        return None
                    return MediaMetadata(number=query.number, title=site, release="2025-01-01",
                                         tags=["Fixture"], studio="Fixture", thumb_urls=["https://fixture.invalid/cover"])
            return Source

        registry = {"javbus":adapter("javbus", .05), "javdb":adapter("javdb", .001), "jav321":adapter("jav321", .001)}
        config = {"scrape_sources":list(registry), "scrape_strategy":"auto"}
        with tempfile.TemporaryDirectory() as folder, patch("velvet.builtin_scraper.source_types", return_value=registry):
            Engine(folder, lambda:config).fetch("DEMO-001")
            self.assertEqual(calls, ["javbus", "javdb"])
            calls.clear()
            result, _ = Engine(folder, lambda:config).fetch("DEMO-002")
            self.assertEqual(calls, ["javdb"])
            self.assertEqual(result["title"], "javdb")
            empty.add("javdb")
            calls.clear()
            result, _ = Engine(folder, lambda:config).fetch("DEMO-003")
            self.assertEqual(calls[0], "javdb")
            self.assertIn("javbus", calls)
            self.assertTrue(result["title"])
            empty.clear()
            calls.clear()
            Engine(folder, lambda:config).fetch("ANOTHER-100")
            self.assertEqual(calls, ["javbus", "javdb"])
            config["scrape_strategy"] = "custom"
            calls.clear()
            Engine(folder, lambda:config).fetch("DEMO-004")
            self.assertEqual(calls, list(registry))
