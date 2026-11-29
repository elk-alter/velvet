"""Backups are published atomically and verification reflects current files."""

from pathlib import Path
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
