import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from . import ROOT


class RelinkTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        env = patch.dict(os.environ, VELVET_DATA=str(self.root/'data'), VELVET_SERVER='0')
        env.start()
        self.addCleanup(env.stop)
        spec = importlib.util.spec_from_file_location('b6_fixture', ROOT/'app.py')
        self.app = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.app)
        self.old, self.new = (self.root/n for n in ('first', 'second'))
        self.old.mkdir()
        if os.environ.get('VELVET_TEST_SECOND_VOLUME'):
            alternate=tempfile.TemporaryDirectory(prefix='velvet-b6-synthetic-',dir=os.environ['VELVET_TEST_SECOND_VOLUME'])
            self.addCleanup(alternate.cleanup)
            self.new=Path(alternate.name).resolve()
            self.assertNotEqual(self.new.stat().st_dev,self.old.stat().st_dev)
        else:
            self.new.mkdir()
        for folder in (self.old, self.new):
            self.app.LIBRARIES.save({'path':str(folder),'automation':'off'})
        self.path = self.old/'Demo.mp4'
        self.path.write_bytes(b'synthetic part')
        with self.app.db() as c:
            self.video = c.execute("INSERT INTO videos(path,size,mtime,position,favorite,code) VALUES(?,?,?,12,1,'DEMO-01')",
                                   (str(self.path),self.path.stat().st_size,self.path.stat().st_mtime)).lastrowid
        self.inventory = self.app.INVENTORY
        self.first = self.inventory.register(str(self.old),'First')
        self.second = self.inventory.register(str(self.new),'Second')
        self.inventory.scan(self.first, hashing=True)
        self.target = self.new/'renamed.mp4'
        self.target.write_bytes(self.path.read_bytes())
        self.inventory.scan(self.second, hashing=True)
        self.path.unlink()
        self.relink = self.app.RELINK

    def test_unique_recovery_keeps_identity_preferences_and_part_progress(self):
        self.app.BROWSE.refresh()
        with self.app.db() as c:
            before=tuple(c.execute('SELECT movie_key,version_key,part_no FROM media_links WHERE video_id=?',(self.video,)).fetchone())
        self.assertEqual(self.relink.on_scan(self.target,self.target.stat()), 'restored')
        self.app.BROWSE.refresh()
        with self.app.db() as c:
            self.assertEqual(c.execute('SELECT count(*) FROM videos').fetchone()[0],1)
            self.assertEqual(tuple(c.execute('SELECT path,position,favorite FROM videos WHERE id=?',(self.video,)).fetchone()),
                             (str(self.target),12,1))
            self.assertEqual(tuple(c.execute('SELECT movie_key,version_key,part_no FROM media_links WHERE video_id=?',(self.video,)).fetchone()),before)

    def test_zero_settle_accepts_a_rounded_future_mtime(self):
        import time
        future=time.time()+15
        os.utime(self.target,(future,future))
        self.inventory.scan(self.second,hashing=True)
        self.app.scan(folder_path=str(self.new))
        with self.app.db() as c:
            self.assertEqual(c.execute('SELECT path FROM videos WHERE id=?',(self.video,)).fetchone()[0],str(self.target))

    def test_beta5_full_inventory_can_restore_without_original_disk(self):
        with self.app.db() as c:
            c.execute("UPDATE videos SET file_hash='',hash_stamp='' WHERE id=?",(self.video,))
        self.assertTrue(self.relink.options(self.video)['verified_source'])
        self.app.scan(folder_path=str(self.new))
        with self.app.db() as c:
            row=c.execute('SELECT * FROM videos WHERE id=?',(self.video,)).fetchone()
            self.assertEqual(row['path'],str(self.target))
            self.assertTrue(self.relink.trusted(row))

    def test_live_scan_adds_backup_then_recovers_same_id_on_next_scan(self):
        self.path.write_bytes(self.target.read_bytes())
        with self.app.db() as c:
            c.execute('UPDATE videos SET mtime=? WHERE id=?',(self.path.stat().st_mtime,self.video))
        self.inventory.scan(self.first,hashing=True)
        self.app.scan(folder_path=str(self.new))
        with self.app.db() as c:
            self.assertEqual(c.execute('SELECT path FROM videos').fetchone()[0],str(self.path))
        self.assertEqual(len(self.app.ORGANIZATION.locations.locations(self.video)),2)
        self.path.unlink()
        self.app.scan(folder_path=str(self.new))
        with self.app.db() as c:
            self.assertEqual([tuple(r) for r in c.execute('SELECT id,path,position FROM videos')],
                             [(self.video,str(self.target),12)])
        self.assertEqual(len(self.app.ORGANIZATION.locations.locations(self.video)),2)

    def test_ambiguous_locations_require_selection_and_recheck_bytes(self):
        duplicate=self.new/'other.mp4'
        duplicate.write_bytes(self.target.read_bytes())
        self.inventory.scan(self.second,hashing=True)
        self.assertEqual(self.relink.on_scan(self.target,self.target.stat()),'ambiguous')
        preview=self.relink.options(self.video)
        self.assertEqual(len(preview['items']),2)
        chosen=next(x for x in preview['items'] if x['relative']==self.target.name)
        self.target.write_bytes(b'altered target')
        with self.assertRaises(ValueError):
            self.relink.apply(self.video,chosen['snapshot'],chosen['relative'])
        other=next(x for x in preview['items'] if x['relative']==duplicate.name)
        self.relink.apply(self.video,other['snapshot'],other['relative'])
        with self.app.db() as c:self.assertEqual(c.execute('SELECT path FROM videos').fetchone()[0],str(duplicate))

    def test_excluded_location_cannot_be_bound(self):
        chosen=self.relink.options(self.video)['items'][0]
        self.app.LIBRARIES.exclude(str(self.new))
        with self.assertRaises(ValueError):
            self.relink.apply(self.video,chosen['snapshot'],chosen['relative'])
