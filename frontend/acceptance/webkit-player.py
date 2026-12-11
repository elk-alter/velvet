"""Isolate player interaction from HTTPS trust. Local synthetic fixture only, never Safari."""

import json
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import Error as BrowserError
from playwright.sync_api import sync_playwright

front = Path(__file__).resolve().parents[1]
build = json.loads((front / "dist/manifest.json").read_bytes())["id"]
report = {
    "build": build,
    "scope": "Windows Playwright WebKit, synthetic local owner, HTTP loopback only",
    "runs": [],
}
out = front / "evidence/webkit-player.json"


def save():
    out.write_text(json.dumps(report, indent=2), "utf8")


def run(browser, base, width, height):
    record = {"viewport": [width, height]}
    report["runs"].append(record)
    save()
    p = browser.new_page(
        is_mobile=True, has_touch=True, viewport={"width": width, "height": height}
    )
    p.set_default_timeout(30000)
    errors = []
    p.on("pageerror", lambda exc: errors.append(type(exc).__name__))

    def click(name):
        button = p.get_by_role("button", name=name, exact=True)
        button.tap()

    try:
        p.goto(base + "/app/film/6?version=36")
        assert p.locator("meta[name=velvet-build]").get_attribute("content") == build
        control = p.locator(".hero .playAction")
        control.wait_for()
        p.evaluate("""() => {
          window.startEvents = []
          for(const event of ['touchstart','pointerdown','pointerup','click']) {
            document.addEventListener(event, e => window.startEvents.push({
              event, action: !!e.target.closest('.playAction'), device:e.pointerType,
              time: Math.round(performance.now()),
              button: e.target.closest('button')?.className || ''
            }), {capture:true,once:true})
          }
        }""")
        record["button"] = control.evaluate("el=>el.className")
        control.tap()
        media = p.locator("video")
        p.wait_for_timeout(1200)
        record["events"] = p.evaluate("() => window.startEvents")
        record["mounted"] = mounted = media.count()
        save()
        assert mounted == 1, "First tap did not open the player"
        media.wait_for(state="attached", timeout=6000)
        p.wait_for_timeout(1800)
        record["startup"] = (
            media.evaluate("""v => ({source: v.getAttribute('src'),time:v.currentTime,
          paused:v.paused, ready:v.readyState, network:v.networkState, error:v.error?.code || 0})""")
        )
        save()
        if record["startup"]["paused"] and not record["startup"]["error"]:
            media.press("Space")
            record["pressedSpace"] = True
            p.wait_for_timeout(1200)
            record["afterSpace"] = (
                media.evaluate("""v => ({time:v.currentTime, paused:v.paused,
                ready:v.readyState, network:v.networkState, error:v.error?.code || 0})""")
            )
            save()
        p.wait_for_function("""() => {
            const v = document.querySelector('video')
            return v && (v.currentTime > 0 || v.error !== null)
        }""")
        record["video"] = media.evaluate("""v => ({
          src: v.getAttribute('src'), played: v.currentTime, error: v.error?.code || 0,
          nativePiP: Boolean(document.pictureInPictureEnabled || v.webkitSupportsPresentationMode?.('picture-in-picture'))
        })""")
        save()
        assert record["video"]["src"] == "/media/36" and record["video"]["played"] > 0
        media.evaluate("v => { window.originalMedia=v }")
        click("网页小窗")
        p.locator(".player.mini").wait_for()
        t = media.evaluate("v=>v.currentTime")
        click("还原")
        p.locator(".player.theater").wait_for()
        p.wait_for_function(
            """t => {
          const v=document.querySelector('video')
          return v === window.originalMedia && v.currentTime > t+0.5
        }""",
            arg=t,
        )
        record["miniRestoredSameVideo"] = True
        record["secondsAdvanced"] = media.evaluate("v=>v.currentTime") - t
        click("网页小窗")
        click("隐私")
        media.wait_for(state="detached")
        record["privacyStoppedPlayback"] = p.evaluate(
            "() => window.originalMedia.paused && !window.originalMedia.hasAttribute('src')"
        )
        assert record["privacyStoppedPlayback"] and not errors
        record["passed"] = True
    finally:
        record["errors"] = errors
        save()
        p.close()


if __name__ == "__main__":
    fixture = subprocess.Popen(
        [sys.executable, "-X", "utf8", "../scripts/preview_frontend.py", "--port", "0"],
        cwd=front,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
        encoding="utf8",
    )
    try:
        origin = fixture.stdout.readline().strip()
        parts = urlsplit(origin)
        assert (
            parts.hostname == "127.0.0.1"
            and parts.scheme == "http"
            and parts.port not in (8765, 11252)
        )
        with sync_playwright() as pw:
            webkit = pw.webkit.launch()
            report["browser"] = webkit.version
            for viewport in [(390, 844), (820, 1180)]:
                try:
                    run(webkit, origin, *viewport)
                except (BrowserError, AssertionError) as exc:
                    report["runs"][-1]["failure"] = type(exc).__name__
                    save()
                    print(type(exc).__name__, str(exc)[:210], flush=True)
            assert all(r.get("passed") for r in report["runs"])
            webkit.close()
    finally:
        fixture.stdin.close()
        assert fixture.wait(timeout=40) == 0
