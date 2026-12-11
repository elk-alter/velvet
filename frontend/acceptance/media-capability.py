"""Compare the same synthetic clips outside Velvet over loopback HTTP, self-signed HTTPS and data URLs."""

import base64
import json
import re
import ssl
import subprocess
import tempfile
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import ip_address
from pathlib import Path
from threading import Thread

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from playwright.sync_api import sync_playwright

with (
    tempfile.TemporaryDirectory(prefix="velvet-wk-codecs-") as wd,
    sync_playwright() as p,
):
    root = Path(wd)
    files = []
    urls = []
    for name, args in [
        ("same.mp4", ["-c:v", "libx264"]),
        (
            "standard.mp4",
            ["-c:v", "libx264", "-profile:v", "baseline", "-movflags", "+faststart"],
        ),
        ("test.webm", ["-c:v", "libvpx", "-deadline", "realtime"]),
    ]:
        file = root / name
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
                "6",
                *args,
                "-pix_fmt",
                "yuv420p",
                str(file),
            ],
            check=True,
        )
        urls.append('<video muted autoplay playsinline src="/' + name + '"></video>')
        files.append(
            '<video muted autoplay playsinline src="data:video/'
            + name.split(".")[-1]
            + ";base64,"
            + base64.b64encode(file.read_bytes()).decode()
            + '"></video>'
        )
    (root / "test.html").write_text("".join(files), "utf8")

    class VideoHandler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if self.path == "/":
                body = "".join(urls).encode()
                mime = "text/html"
            elif self.path in ["/same.mp4", "/standard.mp4", "/test.webm"]:
                body = (root / self.path[1:]).read_bytes()
                mime = "video/" + self.path.split(".")[-1]
            else:
                self.send_error(404)
                return
            m = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
            self.send_response(206 if m else 200)
            if m:
                a, b = int(m[1]), min(len(body) - 1, int(m[2] or len(body) - 1))
                self.send_header("Content-Range", f"bytes {a}-{b}/{len(body)}")
                body = body[a : b + 1]
            self.send_header("Content-Type", mime)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", 0), VideoHandler)
    assert server.server_port not in (8765, 11252)
    Thread(target=server.serve_forever, daemon=True).start()
    # Never register this short-lived test certificate with the OS.
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    issuer = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "127.0.0.1")])
    now = datetime.now(timezone.utc)  # noqa: UP017 - Windows acceptance also runs on Python 3.10
    cert = (
        x509.CertificateBuilder()
        .subject_name(issuer)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=1))
        .not_valid_after(now + timedelta(hours=1))
        .add_extension(
            x509.SubjectAlternativeName([x509.IPAddress(ip_address("127.0.0.1"))]),
            False,
        )
        .sign(key, hashes.SHA256())
    )
    (root / "cert.pem").write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    (root / "key.pem").write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(root / "cert.pem", root / "key.pem")
    secure = ThreadingHTTPServer(("127.0.0.1", 0), VideoHandler)
    assert secure.server_port not in (8765, 11252)
    secure.socket = tls.wrap_socket(secure.socket, server_side=True)
    Thread(target=secure.serve_forever, daemon=True).start()
    result = {}
    for name in ["webkit", "edge"]:
        b = (
            p.webkit.launch()
            if name == "webkit"
            else p.chromium.launch(channel="msedge")
        )
        page = b.new_page(
            ignore_https_errors=True,
            is_mobile=True,
            has_touch=True,
            viewport={"width": 390, "height": 844},
        )
        for mode, url in [
            ("data", (root / "test.html").as_uri()),
            ("http", f"http://127.0.0.1:{server.server_port}/"),
            ("self-signed", f"https://127.0.0.1:{secure.server_port}/"),
        ]:
            page.goto(url, wait_until="domcontentloaded")
            page.wait_for_timeout(2800)
            result[name + "-" + mode] = page.evaluate(
                """()=>Array.from(document.querySelectorAll('video'),(v,i)=>({type:['same H264','baseline H264 faststart','WebM VP8'][i],ready:v.readyState,seconds:v.currentTime,error:v.error?.code||0}))"""
            )
            print(name, mode, result[name + "-" + mode], flush=True)
        b.close()
    secure.shutdown()
    secure.server_close()
    server.shutdown()
    server.server_close()
    (Path(__file__).resolve().parents[1] / "evidence/webkit-codecs.json").write_text(
        json.dumps(result, indent=2), "utf8"
    )
