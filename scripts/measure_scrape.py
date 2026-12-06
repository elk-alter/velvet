"""Measure source scheduling with deterministic delays and no external connections."""
import asyncio
import statistics
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from velvet.builtin_scraper import Engine
from velvet.scrapers.compat import Crawler, CrawlerProfile, MediaMetadata, RequestError


class Healthy(Crawler):
    @classmethod
    def profile(cls):
        return CrawlerProfile("fixture", "https://fixture.invalid")

    async def fetch(self, query):
        await asyncio.sleep(0.16)
        return MediaMetadata(number=query.number, title="Synthetic", release="2025-01-01",
                             studio="Fixture", tags=["Fixture"], poster_urls=["https://fixture.invalid/image"])


class SlowFailure(Healthy):
    async def fetch(self, query):
        await asyncio.sleep(0.25)
        raise RequestError("synthetic timeout", reason="timeout")


def measure(primary):
    samples = {"first": [], "cached": []}
    config = {"scrape_sources": ["javbus", "javdb"], "scrape_strategy": "auto"}
    with patch("velvet.builtin_scraper.source_types", return_value={"javbus": primary, "javdb": Healthy}):
        for _ in range(5):
            with tempfile.TemporaryDirectory() as folder:
                engine = Engine(folder, lambda: config)
                for stage, times in samples.items():
                    start = time.perf_counter()
                    result, outcomes = engine.fetch("DEMO-101")
                    times.append(1000 * (time.perf_counter() - start))
                    assert result.get("title") == "Synthetic"
                    if stage == "cached":
                        assert any(item.get("cached") for item in outcomes)
    return {stage: round(statistics.median(values), 1) for stage, values in samples.items()}


if __name__ == "__main__":
    for name, provider in (("healthy", Healthy), ("timeout_and_fallback", SlowFailure)):
        print(name, "median_ms", measure(provider), flush=True)
