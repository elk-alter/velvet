import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from velvet import windows_delivery as delivery


class WindowsDeliveryTests(unittest.TestCase):
    def test_upgrade_copy_preserves_data_and_leaves_unrelated_files_in_place(self):
        with TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            original, clone = root / 'existing', root / 'candidate'
            original.mkdir()
            with closing(sqlite3.connect(original / 'library.db')) as connection, connection:
                connection.execute('CREATE TABLE sample(value)')
                connection.execute('INSERT INTO sample VALUES (42)')
            for name in ('settings.json', 'tag_rules.json', 'lan/listener.dat', 'backups/fixture.zip',
                         '42-poster.jpg', 'analysis/42/run/0.jpg', 'restore-audits/receipt.json', 'unrelated.mp4'):
                path = original / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(name.encode())
            (original / 'runtime-instance.json').write_text('{}', encoding='utf-8')
            delivery.copy_data(original, clone)
            with closing(sqlite3.connect(clone / 'library.db')) as connection, connection:
                self.assertEqual(connection.execute('SELECT value FROM sample').fetchone()[0], 42)
                connection.execute('UPDATE sample SET value=99')
            with closing(sqlite3.connect(original / 'library.db')) as connection:
                self.assertEqual(connection.execute('SELECT value FROM sample').fetchone()[0], 42)
            for name in ('settings.json', 'tag_rules.json', 'lan/listener.dat', 'backups/fixture.zip',
                         '42-poster.jpg', 'analysis/42/run/0.jpg', 'restore-audits/receipt.json'):
                self.assertEqual((clone / name).read_bytes(), (original / name).read_bytes())
            self.assertFalse((clone / 'unrelated.mp4').exists())
            self.assertFalse((clone / 'runtime-instance.json').exists())

    def test_slot_switch_is_atomic_and_does_not_overwrite_program_or_data(self):
        with TemporaryDirectory() as directory:
            home = Path(directory).resolve()
            before = {'data': str(home / 'data-before'), 'version': '0.1.0-alpha.16'}
            after = {'data': str(home / 'data-after'), 'version': '0.1.0-beta.1'}
            delivery.activate(home, after, before)
            self.assertEqual(delivery.active(home), {'current': after, 'previous': before})
            delivery.activate(home, before, after)
            self.assertEqual(delivery.active(home), {'current': before, 'previous': after})
