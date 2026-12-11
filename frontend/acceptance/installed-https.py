"""Windows loopback test. Only newly generated fixtures and temporary app slots."""

import argparse
import hashlib
import json
import os
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import zipfile
from contextlib import closing
from pathlib import Path
from urllib.request import Request

from playwright.sync_api import Error as BrowserError
from playwright.sync_api import sync_playwright

OUT = Path(__file__).resolve().parents[1] / "evidence"
ROOT = OUT.parents[1]
sys.path.insert(0, str(ROOT))
from service_control import LOCAL_HTTP, local_instance, stop
from velvet.windows_delivery import service, verify_service

if os.name != "nt" or not __debug__:
    raise RuntimeError("Requires Windows and enabled assertions")
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument(
    "--webkit-width",
    type=int,
    choices=(390, 820),
    help="Windows WebKit touch simulation, not Safari",
)
width = parser.parse_args().webkit_width
report_name = f"installed-webkit-{width}.json" if width else "installed-https.json"
build = json.loads((ROOT / "frontend/dist/manifest.json").read_bytes())["id"]
receipt = {
    "id": build,
    "scope": "Windows installed service, synthetic MP4, HTTPS loopback, workers enabled",
}


def save():
    (OUT / report_name).write_text(json.dumps(receipt, indent=2), "utf8")


def free():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def post(path, body):
    token = json.load(LOCAL_HTTP.open(url + "/api/context", timeout=5))["token"]
    request = Request(
        url + path,
        data=json.dumps(body).encode(),
        headers={
            "Origin": url,
            "Content-Type": "application/json",
            "X-Velvet-Token": token,
        },
    )
    with LOCAL_HTTP.open(request, timeout=30) as r:
        return json.load(r)


def login(role, path):
    p = browser.new_page(
        ignore_https_errors=True,
        viewport={"width": width or 390, "height": 1180 if width == 820 else 844},
        is_mobile=bool(width),
        has_touch=bool(width),
    )
    p.set_default_timeout(45000 if width else 12000)
    p.goto(origin + path)
    assert p.locator("meta[name=velvet-build]").get_attribute("content") == build
    p.get_by_label("账号", exact=True).fill(accounts[role]["username"])
    p.get_by_label("密码", exact=True).fill(accounts[role]["password"])
    p.get_by_role("button", name="登录", exact=True).click()
    p.locator(".filmCard").first.wait_for()
    r = p.request.get(origin + "/api/lan/whoami")
    assert r.ok and r.json()["role"] == role
    receipt[role] = p.url.removeprefix(origin)
    save()
    return p


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="velvet-synthetic-host-") as d:
        work = Path(d).resolve()
        home, src, data, media = [
            work / k for k in ("home", "package", "data", "media")
        ]
        for f in (src, data, media):
            f.mkdir()
        archive = OUT / f"isolated-windows-{build}.zip"
        expected = json.loads((OUT / "windows-payload.json").read_bytes())
        receipt["archiveSha256"] = hashlib.sha256(archive.read_bytes()).hexdigest()
        assert (
            expected["id"] == build
            and expected["archiveSha256"] == receipt["archiveSha256"]
        )
        with zipfile.ZipFile(archive) as delivery:
            delivery.extractall(src)
        src = src / "payload"
        port, lan = free(), free()
        assert len({port, lan, 8765, 11252}) == 4
        url, origin = "http://127.0.0.1:" + str(port), "https://127.0.0.1:" + str(lan)
        video = media / "TEST-68420.mp4"
        subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=s=192x108:r=5",
                "-t",
                "90",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                str(video),
            ],
            check=True,
        )
        env = {
            k: v
            for k, v in os.environ.items()
            if not k.startswith("VELVET_") and k != "PYTHONPATH"
        }
        env["PYTHONUTF8"] = "1"
        wheel = Path(os.environ["VELVET_TEST_WHEELHOUSE"]).resolve()
        if not wheel.is_dir():
            raise ValueError("Missing offline wheel directory")
        try:
            cmd = [
                sys.executable,
                str(src / "windows/setup_velvet.py"),
                "--home",
                str(home),
                "--yes",
                "--port",
                str(port),
                "--wheelhouse",
                str(wheel),
                "--data",
                str(data),
            ]
            subprocess.run(cmd, cwd=src, env=env, check=True, timeout=240)
            slot = json.loads((home / "active.json").read_bytes())["current"]
            assert slot["frontend"] == build
            data = Path(slot["data"]).resolve()
            assert (
                data.is_relative_to(work)
                and Path(slot["program"]).resolve().is_relative_to(home)
                and verify_service(slot) == url
            )
            post("/api/libraries", {"path": str(media), "automation": "off"})
            stop(data, 60)
            with closing(sqlite3.connect(data / "library.db")) as c:
                second = media / "TEST-68420-CD2.mp4"
                second.write_bytes(video.read_bytes())
                ids = []
                for part, sample in enumerate((video, second), start=1):
                    ident = c.execute(
                        "insert or replace into videos(path,title,code,size,mtime,duration,height) values(?,?,?,?,?,?,?)",
                        (
                            str(sample),
                            f"Fixture {part}",
                            "TEST-68420",
                            sample.stat().st_size,
                            sample.stat().st_mtime,
                            90,
                            1080,
                        ),
                    ).lastrowid
                    c.execute(
                        "insert or replace into media_links values(?, 'fixture', 'cut', ?, 1)",
                        (ident, part),
                    )
                    ids.append(ident)
                c.commit()
            service(slot, "start")
            assert verify_service(slot) == url
            accounts = {
                k: {"username": "test-" + k, "password": secrets.token_urlsafe(18)}
                for k in ["owner", "viewer"]
            }
            post(
                "/api/lan/control",
                dict(
                    action="start-managed",
                    address="127.0.0.1",
                    port=lan,
                    **accounts["owner"],
                    viewer=dict(**accounts["viewer"], roots=[str(media)]),
                ),
            )
            with sync_playwright() as pw:
                browser = (
                    pw.webkit.launch()
                    if width
                    else pw.chromium.launch(channel="msedge")
                )
                receipt["windowsWebKit" if width else "edge"] = browser.version
                if width:
                    receipt["simulatedTouchViewport"] = [
                        width,
                        1180 if width == 820 else 844,
                    ]
                save()
                owner = login("owner", "/app/library?q=TEST-68420")
                assert (
                    "q=TEST-68420" in owner.url
                    and owner.request.get(origin + "/api/context").ok
                )
                viewer = login("viewer", "/")
                assert "/app/shared" in viewer.url
                receipt["viewerContext"] = viewer.request.get(
                    origin + "/api/context"
                ).status
                assert receipt["viewerContext"] in [401, 403, 404]
                save()
                viewer.locator(".filmCard").first.click()

                route = viewer.url.removeprefix(origin)
                assert route == f"/app/shared/{ids[1]}", route
                detail = viewer.request.get(
                    f"{origin}/api/viewer/detail/{ids[1]}"
                ).json()
                assert detail["selected"]["id"] == ids[1]
                assert [p["id"] for p in detail["versions"][0]["parts"]] == ids
                headset = viewer.get_by_role("link", name="头显观影")
                receipt["parts"] = {
                    "order": ids,
                    "selected": detail["selected"]["id"],
                    "headset": headset.get_attribute("href"),
                }
                save()
                assert receipt["parts"]["headset"] == f"/app/headset?id={ids[1]}", (
                    receipt["parts"]
                )

                def click(name):
                    viewer.get_by_role("button", name=name, exact=True).first.click()

                if not width:
                    # A stale bookmark must not select an unrelated file or reset to part one.
                    viewer.goto(origin + route + "?file=99999999")
                    assert headset.get_attribute("href") == f"/app/headset?id={ids[1]}"
                    receipt["parts"]["staleBookmarkReturnsSelected"] = True
                    viewer.get_by_role("button", name="版本 1 · 第 1 段").click()
                    viewer.reload()
                    assert headset.get_attribute("href") == f"/app/headset?id={ids[0]}"
                    receipt["parts"]["explicitAfterReload"] = ids[0]
                    viewer.get_by_role("button", name="版本 1 · 第 2 段").click()
                    click("用手机播放器打开")
                    click("生成临时播放地址")
                    link = viewer.get_by_role("link", name="nPlayer").get_attribute(
                        "href"
                    )
                    assert link.startswith(f"nplayer-{origin}/stream/{ids[1]}.")
                    receipt["parts"]["externalTicket"] = ids[1]
                    click("关闭")
                    save()
                click("浏览器播放")
                media_src = viewer.locator("video").first.get_attribute("src")
                receipt["parts"]["player"] = media_src
                save()
                assert media_src == f"/media/{ids[1]}"
                viewer.wait_for_function(
                    """() => { const v = document.querySelector('video');
                    return v && (v.currentTime > 0 || !!v.error) }"""
                )
                state = viewer.locator("video").first.evaluate(
                    """async v => {
                        const r = await fetch(v.currentSrc || v.src, {headers: {Range: 'bytes=0-10'}});
                        await r.body?.cancel();
                        return {error: v.error?.code || 0, time: v.currentTime, ready: v.readyState,
                                rangeStatus: r.status, mime: r.headers.get('content-type'),
                                range: r.headers.get('content-range')};
                    }"""
                )
                receipt["video"] = state
                receipt["playbackAdvanced"] = state["time"] > 0 and not state["error"]
                save()
                if not receipt["playbackAdvanced"]:
                    browser.close()
                    raise RuntimeError(f"Media playback failed: {state}")
                click("网页小窗")
                t = viewer.locator("video").evaluate("v=>v.currentTime")
                # Deep links use a fallback anchor. In-app visits use a history button.
                viewer.get_by_text("返回共享片库", exact=True).click()
                viewer.locator(".filmCard").first.wait_for()
                click("还原")
                viewer.wait_for_function(
                    "t=>document.querySelector('video')?.currentTime>t+0.5", arg=t
                )
                receipt["miniPlayerContinued"] = True
                save()
                # Corrupt the extracted upgrade input, never the running program.
                original_instance = local_instance(data)
                active_state = (home / "active.json").read_bytes()
                playhead = viewer.locator("video").evaluate("v=>v.currentTime")
                chunk = src / "web/candidate/assets/headset.js"
                chunk.write_bytes(b"damaged upgrade fixture")
                rejected = subprocess.run(
                    cmd, cwd=src, env=env, capture_output=True, timeout=30, check=False
                )
                assert (
                    rejected.returncode != 0
                    and b"asset digest mismatch" in rejected.stderr
                )
                assert (home / "active.json").read_bytes() == active_state
                assert local_instance(data) == original_instance
                assert viewer.request.get(origin + "/api/lan/whoami").ok
                viewer.wait_for_function(
                    "t=>document.querySelector('video')?.currentTime>t+0.5",
                    arg=playhead,
                )
                receipt["damagedUpgrade"] = {
                    "rejectedBeforeStop": True,
                    "sameActiveSlot": True,
                    "sessionPreserved": True,
                    "playbackAdvanced": True,
                }
                save()
                receipt["systemPip"] = "not exposed"
                if viewer.get_by_role("button", name="系统画中画", exact=True).count():
                    click("系统画中画")
                    try:
                        viewer.wait_for_function(
                            "!!document.pictureInPictureElement && document.pictureInPictureElement===document.querySelector('video')",
                            timeout=4000,
                        )
                        click("退出画中画")
                        viewer.wait_for_function("!document.pictureInPictureElement")
                        receipt["systemPip"] = "entered and exited via DOM"
                    except BrowserError:
                        receipt["systemPip"] = "could not verify"
                save()
                stop(data, 60)
                service(slot, "start")
                assert verify_service(slot) == url
                for i in range(30):
                    try:
                        if (
                            viewer.request.get(
                                origin + "/api/lan/whoami", timeout=1000
                            ).status
                            == 401
                        ):
                            break
                    except BrowserError:
                        if i == 29:
                            raise
                    time.sleep(0.5)
                assert (
                    viewer.request.get(origin + "/api/lan/whoami").status == 401
                    and owner.request.get(origin + "/api/lan/whoami").status == 401
                )
                login("viewer", "/app/shared")
                receipt["restartRevokedSessionsAndAllowedNewLogin"] = True
                browser.close()
                save()
        finally:
            if (
                data.is_relative_to(work)
                and (data / "runtime-instance.json").exists()
                and local_instance(data)["url"] == url
            ):
                stop(data, 60)
    print(receipt)
