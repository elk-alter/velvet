"""Exercise approved cross-volume releases through real process exits and fault injection."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from . import ROOT
from . import test_auto_archive as fixtures


@unittest.skipUnless(os.name=='nt' and os.environ.get('VELVET_TEST_SECOND_VOLUME'), 'needs a second Windows volume')
class MigrationRecoveryTests(unittest.TestCase):
    tearDown=fixtures.ArchiveTests.tearDown

    def setUp(self):
        fixtures.ArchiveTests.setUp(self)
        folder=tempfile.TemporaryDirectory(dir=os.environ['VELVET_TEST_SECOND_VOLUME'])
        self.addCleanup(folder.cleanup)
        self.target=Path(folder.name).resolve()
        self.video=self.source/'DEMO-123.mp4'
        self.sub=self.video.with_suffix('.en.srt')
        self.video.write_bytes(b'video')
        self.sub.write_bytes(b'subtitle')
        with self.app.db() as db:
            self.vid=db.execute('INSERT INTO videos(path,title,code,favorite,position) VALUES(?,?,?,1,27)',
                                (str(self.video),'Example','DEMO-123')).lastrowid
        self.app.INVENTORY.scan(self.device)
        self.m=self.archive.migrations
        preview=self.archive.preview(self.device,str(self.target),'code')
        self.draft=self.m.preview(self.device,str(self.target),'code',{},preview['digest'])
        self.assertEqual(self.draft['operation'],'copy')
        self.job=self.m.approve(self.draft['id'],self.draft['digest'])['job']
        self.dest=self.target/'DEMO-123'/'DEMO-123.mp4'

    def copy(self):
        self.assertEqual(self.app.ORGANIZATION.run_once(self.job)['state'],'done')

    def retained(self):
        self.assertTrue(self.video.exists() and self.sub.exists())
        self.assertEqual(self.m.status()[0]['state'],'review')

    def finished(self):
        self.assertEqual(self.m.status()[0]['state'],'done',self.m.status())
        self.assertFalse(self.video.exists() or self.sub.exists())
        self.assertEqual(self.dest.read_bytes(),b'video')
        self.assertEqual(self.dest.with_suffix('.en.srt').read_bytes(),b'subtitle')
        with self.app.db() as db:
            row=db.execute('SELECT path,favorite,position FROM videos WHERE id=?',(self.vid,)).fetchone()
            self.assertEqual(tuple(row),(str(self.dest),1,27))
            self.assertEqual(db.execute("SELECT COUNT(*) FROM archive_releases WHERE state='removed'").fetchone()[0],2)

    def test_target_full_before_copy(self):
        with patch('velvet.archive_budget.free_bytes',return_value=0):
            result=self.app.ORGANIZATION.run_once(self.job)
        self.assertNotEqual(result['state'],'done')
        self.assertTrue(self.video.exists() and self.sub.exists())
        self.assertFalse(self.dest.exists())

    def test_disconnected_target_retry_after_reconnect(self):
        self.copy()
        offline=self.target.with_name(self.target.name+'-offline')
        self.target.rename(offline)
        try:
            self.m.tick()
            self.retained()
        finally:
            offline.rename(self.target)
        self.m.retry(self.draft['id'])
        self.m.tick()
        self.finished()

    def test_replaced_source_identity(self):
        self.copy()
        old=self.video.with_suffix('.original')
        self.video.rename(old)
        self.video.write_bytes(old.read_bytes())
        os.utime(self.video,ns=(old.stat().st_atime_ns,old.stat().st_mtime_ns))
        self.m.tick()
        self.retained()
        self.assertEqual(self.dest.read_bytes(),b'video')

    def test_missing_attachment_binding(self):
        self.copy()
        with self.app.db() as db:
            db.execute("UPDATE media_resources SET origin_task='' WHERE origin_task=?",(self.job,))
        self.m.tick()
        self.retained()
        with self.app.db() as db:self.assertEqual(db.execute('SELECT COUNT(*) FROM archive_releases').fetchone()[0],0)

    def crash(self,checkpoint):
        self.copy()
        # Kill the actual writer at the file/database boundary and reopen the same synthetic database.
        worker="""
import app,os,sys
import velvet.archive_migration as module
migration=app.AUTO_ARCHIVE.migrations
if sys.argv[1]=='after_unlink':
    unlink=module.remove_verified_fragment
    def interrupt(*args):
        unlink(*args)
        os._exit(73)
    module.remove_verified_fragment=interrupt
else:
    check=migration.check_scope
    def interrupt(entry):
        check(entry)
        with app.db() as db:
            if db.execute("SELECT COUNT(*) FROM archive_releases WHERE state='removed'").fetchone()[0]:os._exit(73)
    migration.check_scope=interrupt
migration.tick()
"""
        result=subprocess.run([sys.executable,'-c',worker,checkpoint],cwd=ROOT,timeout=45)
        self.assertEqual(result.returncode,73)
        self.assertFalse(self.video.exists())
        self.assertTrue(self.sub.exists())
        subprocess.run([sys.executable,'-c','import app;app.LEASES.recover();app.AUTO_ARCHIVE.migrations.tick()'],cwd=ROOT,check=True,timeout=45)

    def test_restart_after_committed_first_release(self):
        self.crash('after_commit')
        self.finished()
        self.m.tick()
        self.finished()

    def test_restart_after_unlink_before_commit_requires_review(self):
        self.crash('after_unlink')
        self.assertEqual(self.m.status()[0]['state'],'review')
        with self.assertRaisesRegex(ValueError,'中断'):self.m.retry(self.draft['id'])
        self.assertTrue(self.sub.exists())
        self.assertEqual(self.dest.read_bytes(),b'video')
        self.assertEqual(self.dest.with_suffix('.en.srt').read_bytes(),b'subtitle')
