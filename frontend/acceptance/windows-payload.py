"""Rehearse the Windows ZIP writer on a local runtime snapshot, without a commit or release."""

import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "frontend/evidence"
sys.path.insert(0, str(ROOT))

from scripts.release import write_windows
from velvet.windows_delivery import PROGRAM_FILES, verify_frontend


def rehearsal():
    build = json.loads((ROOT / "frontend/dist/manifest.json").read_bytes())["id"]
    ui = OUT / f"velvet-ui-{build}.zip"
    destination = OUT / f"isolated-windows-{build}.zip"
    # Only the tracked runtime tree and the explicitly named M4 modules, no working data.
    tracked = subprocess.check_output(
        ["git", "ls-files", "-z", "--", "velvet", "web", "windows"], cwd=ROOT
    )
    names = set(tracked.decode("utf8").strip("\0").split("\0")) | set(PROGRAM_FILES)
    names.update(("velvet/frontend.py", "velvet/frontend_assets.py"))
    with tempfile.TemporaryDirectory(prefix="velvet-payload-") as directory:
        work = Path(directory)
        with ZipFile(work / "source.zip", "w") as source:
            for name in sorted(names):
                item = ROOT / name
                if not item.is_file() or not item.resolve().is_relative_to(ROOT):
                    raise ValueError(f"Invalid runtime input: {name}")
                source.write(item, "fixture/" + name)
        with ZipFile(work / "source.zip") as source:
            write_windows(source, "fixture", destination, ui)
        with ZipFile(destination) as archive:
            if archive.testzip() is not None:
                raise ValueError("Faulty rehearsal archive")
            archive.extractall(work)
        payload = work / "payload"
        if verify_frontend(payload) != build:
            raise ValueError("Wrong frontend build in extracted payload")
        manifest = json.loads((payload / "windows/frontend.json").read_bytes())
        result = {
            "id": build,
            "scope": "isolated runtime snapshot / Windows archive writer",
            "assets": len(manifest["files"]),
            "runtimeFiles": len(names),
            "uiSha256": hashlib.sha256(ui.read_bytes()).hexdigest(),
            "archiveSha256": hashlib.sha256(destination.read_bytes()).hexdigest(),
            "runtimeSha256": {
                name: hashlib.sha256((payload / name).read_bytes()).hexdigest()
                for name in sorted(names)
            },
        }
        (OUT / "windows-payload.json").write_text(json.dumps(result, indent=2), encoding="utf8")
        print(build, result["assets"], result["runtimeFiles"], result["archiveSha256"])


if __name__ == "__main__":
    rehearsal()
