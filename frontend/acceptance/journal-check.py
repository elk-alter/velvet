import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

out = Path(__file__).resolve().parents[1] / "evidence"
root = out.parents[1]
sys.path.insert(0, str(root))
from tests.test_restore_reconciliation import RestoreReconciliationTests
from velvet.windows_delivery import activate, active, rollback

test = RestoreReconciliationTests()
test.setUp()
try:
    old = test.root / "old"
    old.mkdir()
    home = test.root / "home"
    home.mkdir()
    with test.app.db() as c, closing(sqlite3.connect(old / "library.db")) as dst:
        c.backup(dst)
    current = {"data": str(test.app.DATA)}
    activate(home, current, {"data": str(old)})
    original = test.clip.read_bytes()
    job, target = test.execute("move")
    assert target.read_bytes() == original and not test.clip.exists()
    try:
        rollback(home)
    except ValueError as exc:
        reason = str(exc)
        assert "文件对账" in reason
    else:
        raise AssertionError("unguarded rollback")
    assert active(home)["current"] == current
    undo = test.service.move.prepare_undo(job)
    assert (
        test.service.run_once(test.service.move.approve_undo(job, undo["digest"]))["state"]
        == "done"
    )
    assert test.clip.read_bytes() == original and not target.exists()
    result = {
        "build": json.loads((root / "frontend/dist/manifest.json").read_bytes())["id"],
        "blocked": reason,
        "sameSlot": True,
        "restoredOriginalBytes": True,
        "destinationRemoved": True,
    }
    (out / "journal-protection.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2), "utf8"
    )
    print(result)
finally:
    test.tearDown()
