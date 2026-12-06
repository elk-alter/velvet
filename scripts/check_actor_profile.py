"""Exercise actor credits and local portrait editing against an isolated library."""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

with tempfile.TemporaryDirectory(prefix="velvet-actor-browser-") as temporary:
    root = Path(temporary)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    os.environ.update(VELVET_PORT=str(port), VELVET_DATA=str(root / "data"), VELVET_SERVER="0", VELVET_BIND="127.0.0.1")
    import app
    from velvet.library_governance import save_record

    media = root / "media"
    media.mkdir()
    app.LIBRARIES.save({"path": str(media), "name": "Synthetic", "automation": "off"})
    with app.db() as c:
        for index, (name, actors) in enumerate([("Beach", "Early, Guest"), ("Snow", "Later"), ("Rain", "Early"), ("Fog", "")], 1):
            path = media / (name + ".mp4")
            path.write_bytes(b"synthetic video fixture")
            c.execute("INSERT INTO videos(id,path,title,actors,code,source,size,mtime) VALUES(?,?,?,?,?,'nfo',12,100)",
                      (index, str(path), name, actors, f"DEMO-{index:03}"))
        c.execute("UPDATE videos SET source='online',amane_snapshot=? WHERE id=2",
                  (json.dumps({'field_sources': {'actors': 'Fixture Feed'}}),))
        c.execute("UPDATE videos SET locked_fields=? WHERE id=3", (json.dumps(['actors']),))
        save_record(c, "actor_identity", {"aliases": {"Early": "Later"}, "assignments": {"3": {"Early": "Other"}}})
        c.execute("INSERT INTO actor_profiles(name,profile) VALUES(?,?)",
                  ("Later", json.dumps({"aliases": ["Stage", "Shared"]})))
        c.execute("INSERT INTO actor_profiles(name,profile) VALUES(?,?)",
                  ("Other", json.dumps({"aliases": ["Shared"]})))
    # The fixture supplies metadata directly. Browsing it must never contact portrait providers.
    app.PEOPLE.start = lambda names, force=False: False
    server = app.LocalServer(("127.0.0.1", port), app.Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        for width in (1280, 390):
            subprocess.run(["node", str(ROOT / "scripts" / "check_actor_profile.cjs")], check=True,
                           env=dict(os.environ, VELVET_TEST_PORT=str(port), VELVET_TEST_WIDTH=str(width)), timeout=100)
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
