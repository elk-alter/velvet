import hashlib
import json
import os
import sys
import tempfile
import threading
from dataclasses import replace
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
old = sys.argv[1] == "installed"
base = (
    Path(
        json.loads((Path(os.environ["LOCALAPPDATA"]) / "Velvet/active.json").read_bytes())[
            "current"
        ]["program"]
    )
    if old
    else ROOT
)
sys.path.insert(0, str(base))
with tempfile.TemporaryDirectory(prefix="velvet-50k-pair-") as d:
    root = Path(d)
    os.environ.update(
        VELVET_SERVER="0",
        VELVET_DATA=str(root / "data"),
        VELVET_BIND="127.0.0.1",
        VELVET_PORT="11252",
    )
    import app

    dist = ROOT / "frontend/dist"
    with app.db() as c:
        c.executemany(
            "INSERT INTO videos(path,title,size,mtime,height,duration,code) VALUES(?,?,?,?,?,?,?)",
            (
                (
                    str(root / "Synthetic-Media" / f"{i}.mp4"),
                    f"Example {i}",
                    1048576,
                    1,
                    1080,
                    1200,
                    f"DEMO-{i}",
                )
                for i in range(50000)
            ),
        )
        assert c.execute("select count(*) from browse_projection").fetchone()[0] == 0

    class Handler(app.Handler):
        def do_POST(self):
            self.send({}, status=403)
            self.finish_rejected_post()

        def do_GET(self):
            path = urlsplit(self.path).path
            if path.startswith("/thumb/"):
                return self.send(
                    b'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><rect width="400" height="600" fill="#506674"/></svg>',
                    "image/svg+xml",
                )
            if not old and path.startswith(("/app/", "/assets/")):
                p = (
                    dist / "index.html"
                    if path.startswith("/app/")
                    else dist / "assets" / Path(path).name
                )
                if not p.exists():
                    return self.send({}, status=404)
                return self.send(
                    p.read_bytes(),
                    {
                        ".js": "text/javascript",
                        ".css": "text/css",
                        ".html": "text/html; charset=utf-8",
                    }.get(p.suffix, "text/plain"),
                )
            return super().do_GET()

    with app.LocalServer(("127.0.0.1", 0), Handler) as server:
        app.RUNTIME = replace(app.RUNTIME, port=server.server_port)
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            print(
                json.dumps(
                    {
                        "url": f"http://127.0.0.1:{server.server_port}",
                        "source": hashlib.sha256((base / "app.py").read_bytes()).hexdigest(),
                        "ui": hashlib.sha256((base / "web/index.html").read_bytes()).hexdigest()
                        if old
                        else json.loads((dist / "manifest.json").read_bytes())["id"],
                    }
                ),
                flush=True,
            )
            sys.stdin.readline()
        finally:
            server.shutdown()
            thread.join()
