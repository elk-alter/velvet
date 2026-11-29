"""Backups are published atomically and verification reflects current files."""

from pathlib import Path
import os
import unittest
from unittest.mock import patch
from zipfile import BadZipFile

from . import test_features as fixtures
from velvet.backup_maintenance import BackupMaintenance


class BackupMaintenanceTests(unittest.TestCase):
    setUp = fixtures.FeatureTests.setUp
    tearDown = fixtures.FeatureTests.tearDown

    def test_scheduled_backup_is_verified_once_and_capacity_updates(self):
        data = self.app.DATA
        maintenance = BackupMaintenance(self.app.CORE)
        (data / '1.jpg').write_bytes(b'frame')
        first = maintenance.automatic()
        self.assertTrue(first.startswith('auto-'))
        self.assertIsNone(maintenance.automatic())
        status = maintenance.snapshot()
        self.assertEqual(status['cache_bytes'], len(b'frame'))
        self.assertGreater(status['backup_bytes'], 0)
        self.assertEqual(status['latest_verification']['name'], first)
        self.assertTrue(status['latest_verification']['valid'])
        (data / 'backups' / first).write_bytes(b'changed')
        self.assertIsNone(maintenance.snapshot()['latest_verification'])
        with self.assertRaises(BadZipFile):
            maintenance.verify(first)
        self.assertFalse(maintenance.snapshot()['latest_verification']['valid'])

    def test_backup_write_failure_never_publishes_partial_archive(self):
        data = self.app.DATA
        maintenance = BackupMaintenance(self.app.CORE)
        with patch('zipfile.ZipFile.write', side_effect=OSError('synthetic disk error')):
            with self.assertRaises(OSError):
                maintenance.automatic()
        self.assertEqual(list((Path(data) / 'backups').iterdir()), [])
        self.assertTrue(maintenance.snapshot()['auto_error'])
        self.assertTrue(maintenance.due())
        self.assertTrue(maintenance.automatic())
        self.assertFalse(maintenance.snapshot()['auto_error'])

    @unittest.skipUnless(os.name == 'nt', 'Cache cleanup uses Windows handle identity')
    def test_cleanup_requires_current_preview_and_keeps_originals_and_manual_backups(self):
        maintenance = BackupMaintenance(self.app.CORE)
        data = self.app.DATA
        for name in ('1.jpg', '1-5.jpg', '1-poster.jpg', '2-still-1.jpg', 'untouched.mp4'):
            (data / name).write_bytes(name.encode())
        old = self.app.CORE.backup('auto-20200101')
        latest = self.app.CORE.backup('auto-20200102')
        manual = self.app.CORE.backup()
        maintenance.verify(latest)
        os.utime(data / 'backups' / old, (100, 100))
        plan = maintenance.cleanup_preview(keep=1, limit_mb=0)
        self.assertEqual(plan['count'], 3)
        (data / '1.jpg').write_bytes(b'newly regenerated frame')
        with self.assertRaisesRegex(ValueError, '重新预览'):
            maintenance.cleanup(1, 0, plan['digest'])
        current = maintenance.cleanup_preview(1, 0)
        result = maintenance.cleanup(1, 0, current['digest'])
        self.assertEqual(result['removed'], 3)
        self.assertEqual(result['skipped'], 0)
        self.assertEqual({p.name for p in (data / 'backups').glob('*.zip')}, {latest, manual})
        self.assertTrue(all((data / name).exists() for name in ('1-poster.jpg', '2-still-1.jpg', 'untouched.mp4')))
