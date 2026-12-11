"""M4 Windows package and cutover guards. No installed data or real media."""
import hashlib
import json
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from scripts import release
from velvet import windows_delivery as delivery


class FrontendDeliveryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.source = self.base / 'source.zip'
        self.package = self.base / 'windows.zip'
        self.ui = self.base / 'ui.zip'
        self.identity = '0123456789abcdef'
        with zipfile.ZipFile(self.source, 'w') as src:
            src.writestr('sample/windows/Install-Velvet.cmd', 'launcher')
            src.writestr('sample/web/index.html', 'legacy Velvet')
            src.writestr('sample/VERSION', '0.1.0-beta.10.1')
        self.files = {'assets/' + name: b'fixture' for name in
                      ('main.js', 'theme.css', 'headset.js', 'warm-glass.js', 'liquid-glass-license.txt', 'page.js')}
        self.files['index.html'] = f'<meta name="velvet-build" content="{self.identity}">'.encode()
        self.manifest = {'id': self.identity,
                         'files': {name: hashlib.sha256(data).hexdigest() for name, data in self.files.items()}}

    def stage(self, enabled=True):
        with zipfile.ZipFile(self.ui, 'w') as ui:
            ui.writestr('manifest.json', json.dumps(self.manifest))
            for name, data in self.files.items():
                ui.writestr(name, data)
        with zipfile.ZipFile(self.source) as src:
            release.write_windows(src, 'sample', self.package, self.ui if enabled else None)
        with zipfile.ZipFile(self.package) as archive:
            archive.extractall(self.base / 'test')
        return self.base / 'test' / 'payload'

    def test_upgrade_carries_the_locked_ui_and_keeps_legacy_files(self):
        payload = self.stage()
        self.assertEqual(delivery.verify_frontend(payload), self.identity)
        self.assertEqual((payload / 'web/index.html').read_bytes(), b'legacy Velvet')
        for name, data in self.files.items():
            self.assertEqual((payload / 'web/candidate' / name).read_bytes(), data)

    def test_legacy_package_still_installs_without_a_candidate(self):
        payload = self.stage(False)
        self.assertIsNone(delivery.verify_frontend(payload))
        self.assertFalse((payload / 'web/candidate').exists())

    def test_bad_input_bundle_never_produces_a_windows_zip(self):
        self.files['assets/page.js'] = b'corrupt'
        with self.assertRaisesRegex(ValueError, 'digest'):
            self.stage()
        self.assertFalse(self.package.exists())

    def test_missing_or_corrupt_asset_rejected_before_installer_or_stop(self):
        payload = self.stage()
        chunk = payload / 'web/candidate/assets/page.js'
        for content in (b'broken', None):
            if content is None:
                chunk.unlink()
            else:
                chunk.write_bytes(content)
            with patch.object(delivery, 'stop') as stop, patch.object(delivery, 'install_program') as prepare:
                with self.assertRaises(ValueError):
                    delivery.install(payload, self.base / 'home', self.base / 'data', 11299)
                stop.assert_not_called()
                prepare.assert_not_called()

    def test_missing_manifest_does_not_allow_silent_fallback(self):
        payload = self.stage()
        (payload / 'windows/frontend.json').unlink()
        with self.assertRaises(ValueError):
            delivery.verify_frontend(payload)

    def test_corrupt_previous_ui_does_not_stop_current_service(self):
        payload = self.stage()
        home = self.base / 'home'
        home.mkdir()
        current = {'data': str(self.base / 'now')}
        before = {'data': str(self.base / 'then'), 'frontend': self.identity, 'program': str(payload)}
        delivery.activate(home, current, before)
        (payload / 'web/candidate/assets/main.js').write_bytes(b'missing')
        with patch.object(delivery, 'instance', return_value=True), patch.object(delivery, 'stop') as stop:
            with self.assertRaisesRegex(ValueError, 'digest'):
                delivery.rollback(home)
            stop.assert_not_called()
        self.assertEqual(delivery.active(home)['current'], current)

    def test_database_error_after_stop_restarts_current_slot(self):
        home = self.base / 'home'
        home.mkdir()
        current, previous = [{'data': str(self.base / key)} for key in ('now', 'then')]
        for slot in (current, previous):
            data = Path(slot['data'])
            data.mkdir()
            (data / 'library.db').touch()
        delivery.activate(home, current, previous)
        with patch.object(delivery, 'instance', return_value=True), patch.object(delivery, 'stop') as stop, \
                patch.object(delivery, 'database', side_effect=sqlite3.OperationalError('locked')), \
                patch.object(delivery, 'service') as service:
            with self.assertRaises(sqlite3.OperationalError):
                delivery.rollback(home)
            stop.assert_called_once()
            service.assert_called_once_with(current, 'start')
        self.assertEqual(delivery.active(home)['current'], current)

    def test_version_string_alone_cannot_pass_the_new_homepage_check(self):
        payload = self.stage()
        slot = {'program': str(payload), 'data': str(self.base / 'data'), 'version': '0.1.0-beta.10.1',
                    'frontend': self.identity}
        from email.message import Message
        from io import BytesIO
        legacy = BytesIO(b'<title>Velvet</title>')
        legacy.headers = Message()
        legacy.headers['Content-Type'] = 'text/html'
        health = BytesIO(json.dumps({'version': slot['version']}).encode())
        with patch.object(delivery, 'local_instance', return_value={'url': 'http://127.0.0.1:11299'}), \
                patch.object(delivery.LOCAL_HTTP, 'open', side_effect=[health, legacy]), self.assertRaises(ValueError):
            delivery.verify_service(slot)
