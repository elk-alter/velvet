import json
from contextlib import closing
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path
from velvet.full_backup import create, restore, verify


class FullBackupTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name).resolve();self.data=self.root/'data';self.data.mkdir()
        for name in ('library.db','builtin-scraper.db'):
            with closing(sqlite3.connect(self.data/name)) as c, c:
                c.execute('CREATE TABLE fixture(value TEXT)');c.execute("INSERT INTO fixture VALUES('before')")
        (self.data/'settings.json').write_text('{"fixture":"private-test-value"}')
        (self.data/'analysis').mkdir();(self.data/'analysis'/'fixture.jpg').write_bytes(b'synthetic image cache')

    def test_restore_after_many_upgrades_keeps_a_usable_rollback_directory(self):
        data=self.data.with_name('v'*232)
        self.data.rename(data)
        archive=self.root/'backup.zip'
        create(data,archive)
        result=restore(data,archive)
        self.assertTrue((Path(result['rollback'])/'library.db').is_file())
        self.assertTrue((data/'library.db').is_file())

    def test_full_restore_preserves_both_databases_config_and_optional_cache(self):
        archive=self.root/'backup.zip';create(self.data,archive,True)
        self.assertEqual(verify(archive), {'verified': True, 'files': 4, 'cache': True, 'contains_credentials': True})
        with closing(sqlite3.connect(self.data/'library.db')) as c, c:c.execute("UPDATE fixture SET value='after'")
        result=restore(self.data,archive)
        self.assertTrue(Path(result['rollback']).is_dir())
        for name in ('library.db','builtin-scraper.db'):
            with closing(sqlite3.connect(self.data/name)) as c, c:self.assertEqual(c.execute('SELECT value FROM fixture').fetchone()[0],'before')
        self.assertEqual(json.loads((self.data/'settings.json').read_text())['fixture'],'private-test-value')
        self.assertTrue((self.data/'analysis'/'fixture.jpg').exists())

    def test_bad_archive_cannot_replace_live_data_or_escape(self):
        archive=self.root/'bad.zip'
        with zipfile.ZipFile(archive,'w') as z:
            z.writestr('manifest.json',json.dumps({'format':'velvet-full-1','files':{'../escape':{'size':1,'sha256':'bad'},'library.db':{'size':1,'sha256':'bad'}}}))
            z.writestr('../escape',b'x');z.writestr('library.db',b'x')
        with self.assertRaises(ValueError):restore(self.data,archive)
        with self.assertRaises(ValueError):verify(archive)
        self.assertFalse((self.root/'escape').exists())
        with closing(sqlite3.connect(self.data/'library.db')) as c, c:self.assertEqual(c.execute('SELECT value FROM fixture').fetchone()[0],'before')

    def test_default_excludes_cache_and_runtime_descriptor(self):
        archive=self.root/'backup.zip';create(self.data,archive)
        with zipfile.ZipFile(archive) as z:self.assertNotIn('analysis/fixture.jpg',z.namelist())
        with self.assertRaises(ValueError):create(self.data,archive)
        with self.assertRaises(ValueError):create(self.data,self.data/'recursive.zip')

    def test_local_restore_keeps_local_lan_pairing_out_of_portable_archive(self):
        lan = self.data / 'lan'
        lan.mkdir()
        (lan / 'listener.dat').write_bytes(b'synthetic-protected-lan-config')
        archive = self.root / 'portable.zip'
        create(self.data, archive, True)
        with zipfile.ZipFile(archive) as package:
            self.assertNotIn('lan/listener.dat', package.namelist())
        restore(self.data, archive)
        self.assertEqual((lan / 'listener.dat').read_bytes(), b'synthetic-protected-lan-config')
        elsewhere = self.root / 'fresh'
        restore(elsewhere, archive)
        self.assertFalse((elsewhere / 'lan').exists())

    def test_actor_crop_preferences_and_credited_identity_restore_together(self):
        import base64
        from contextlib import contextmanager
        from velvet.people_catalog import PortraitOverrides, actor_key
        from velvet.library_governance import actor_state, save_record, credited_names

        @contextmanager
        def db():
            with closing(sqlite3.connect(self.data/'library.db')) as connection, connection:
                yield connection

        with db() as c:
            c.execute("CREATE TABLE app_state(name TEXT PRIMARY KEY,value TEXT)")
            c.execute("CREATE TABLE actor_preferences(name TEXT PRIMARY KEY,rating INTEGER,favorite INTEGER)")
            c.execute("INSERT INTO actor_preferences VALUES('Later',4,1)")
            save_record(c, 'actor_identity', {'aliases': {'Early': 'Later'}, 'assignments': {}})
        overrides = PortraitOverrides(db)
        pixels = base64.b64encode(bytes([20, 40, 80, 255]) * (192 * 240)).decode()
        revision = overrides.save('Later', pixels, '')
        expected_image = overrides.image(actor_key('Later'))
        archive = self.root/'actors.zip'
        create(self.data, archive)
        overrides.save('Later', None, revision)
        with db() as c:
            c.execute('DELETE FROM actor_preferences')
            save_record(c, 'actor_identity', {'aliases': {}, 'assignments': {}})
        restore(self.data, archive)
        self.assertEqual(overrides.revisions()[actor_key('Later')], revision)
        self.assertEqual(overrides.image(actor_key('Later')), expected_image)
        with db() as c:
            self.assertEqual(c.execute('SELECT rating,favorite FROM actor_preferences').fetchone(), (4, 1))
            self.assertEqual(credited_names(actor_state(c), 7, 'Early', 'Later'), ['Early'])

    def test_restore_cannot_discard_physical_operation_history(self):
        archive=self.root/'before-operations.zip';create(self.data,archive)
        with closing(sqlite3.connect(self.data/'library.db')) as c, c:
            c.execute('CREATE TABLE organization_steps(state TEXT)')
            c.execute("INSERT INTO organization_steps VALUES('committed')")
        with self.assertRaises(ValueError):restore(self.data,archive)
        with closing(sqlite3.connect(self.data/'library.db')) as c:
            self.assertEqual(c.execute('SELECT state FROM organization_steps').fetchone()[0],'committed')
        advanced=self.root/'with-operations.zip';create(self.data,advanced)
        with self.assertRaises(ValueError):restore(self.root/'new-data',advanced)
        self.assertFalse((self.root/'new-data').exists())
