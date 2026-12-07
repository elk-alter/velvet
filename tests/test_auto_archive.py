import unittest
from pathlib import Path
from . import test_features as fixtures


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        fixtures.FeatureTests.setUp(self)
        self.root = self.root.resolve()
        self.source = self.root / 'Incoming'
        self.target = self.root / 'Organized'
        self.source.mkdir()
        self.target.mkdir()
        self.device = self.app.INVENTORY.register(str(self.source), 'Incoming')
        self.archive = self.app.AUTO_ARCHIVE

    tearDown = fixtures.FeatureTests.tearDown

    def scan(self):
        self.app.INVENTORY.scan(self.device)
        return self.archive.preview(self.device, str(self.target), 'code')

    def enable(self, preview):
        self.archive.enable(self.device, str(self.target), 'code', preview['digest'])

    def test_copy_parts_subtitle_nfo_and_repeat(self):
        for i in (1, 2):
            (self.source / f'DEMO-123 CD{i}.mp4').write_bytes(bytes([i]))
        (self.source / 'DEMO-123 CD1.en.srt').write_bytes(b'captions')
        preview = self.scan()
        self.assertEqual(preview['eligible'], 2)
        self.assertEqual(list(self.target.iterdir()), [])
        self.enable(preview)
        for _ in range(4):
            self.archive.tick()
            for job in self.app.ORGANIZATION.listing()['items']:
                if job['state'] == 'queued':
                    self.app.ORGANIZATION.run_once(job['id'])
        dest = self.target / 'DEMO-123'
        self.assertEqual((dest / 'DEMO-123-CD01.mp4').read_bytes(), bytes([1]))
        self.assertEqual((dest / 'DEMO-123-CD01.en.srt').read_bytes(), b'captions')
        self.assertTrue((dest / 'DEMO-123-CD02.nfo').is_file())
        self.assertEqual(len(self.app.ORGANIZATION.listing()['items']), 2)
        self.assertEqual(len(list(self.source.glob('*.mp4'))), 2)

    def test_ambiguous_and_existing_targets(self):
        for name in ['unknown', 'DEMO-321', 'DEMO-456', 'DEMO-456 extra']:
            (self.source / (name+'.mp4')).write_bytes(b'synthetic')
        folder = self.target / 'DEMO-321'
        folder.mkdir()
        (folder / 'DEMO-321.mp4').write_bytes(b'existing')
        preview = self.scan()
        self.assertEqual((preview['eligible'], preview['review']), (0, 4))
        with self.assertRaises(ValueError):
            self.archive.preview(self.device, str(self.source), 'code')
        self.enable(preview)
        self.archive.tick()
        self.assertEqual(self.app.ORGANIZATION.listing()['items'], [])
        self.assertEqual((folder / 'DEMO-321.mp4').read_bytes(), b'existing')

    def test_correct_raw_number_and_reject_stale_enable(self):
        (self.source / 'unknown.mp4').write_bytes(b'synthetic')
        preview = self.scan()
        self.archive.correct(self.device,'unknown.mp4','DEMO-009',2)
        with self.assertRaisesRegex(ValueError,'重新预览'):
            self.enable(preview)
        corrected=self.archive.preview(self.device,str(self.target),'code')
        self.assertEqual(corrected['eligible'],1)
        self.assertIn('DEMO-009-CD02',corrected['items'][0]['destination'])
        self.enable(corrected)
        self.archive.tick()
        job=self.archive.status()['jobs'][0]['job']
        self.app.ORGANIZATION.run_once(job)
        self.archive.tick()
        exported=self.target/'DEMO-009'/'DEMO-009-CD02.nfo'
        self.assertIn('<num>DEMO-009</num>',exported.read_text('utf-8'))

    def test_replacement_root_is_held_and_restore_pauses_rules(self):
        (self.source/'DEMO-901.mp4').write_bytes(b'synthetic')
        self.enable(self.scan())
        original=self.target.with_name('original')
        self.target.rename(original)
        self.target.mkdir()
        self.archive.tick()
        self.assertEqual(self.app.ORGANIZATION.listing()['total'],0)
        self.assertTrue(self.archive.status()['rules'][0]['message'])
        self.target.rmdir()
        original.rename(self.target)
        self.archive.ensure(restored=True)
        self.archive.tick()
        self.assertFalse(self.archive.status()['rules'][0]['enabled'])
        self.assertEqual(list(self.target.iterdir()),[])

    def test_interrupted_copy_and_late_artwork(self):
        path=self.source/'DEMO-904.mp4'
        path.write_bytes(b'synthetic')
        with self.app.db() as c:
            video=c.execute('INSERT INTO videos(path,size,mtime,code,title,locked_fields) VALUES(?,?,?,?,?,?)',
                (str(path),9,path.stat().st_mtime,'DEMO-904','Custom title','["title"]')).lastrowid
        self.enable(self.scan())
        self.archive.tick()
        org=self.app.ORGANIZATION
        job=org.listing()['items'][0]['id']
        def interrupt(phase,*args):
            if phase=='verified':raise SystemExit()
        org.copy.checkpoint=interrupt
        with self.assertRaises(SystemExit):org.run_once(job)
        org.jobs.recover()
        org.control(job,'resume')
        org.copy.checkpoint=lambda *args:None
        self.assertEqual(org.run_once(job)['state'],'done')
        self.archive.tick()
        dest=self.target/'DEMO-904'
        self.assertIn('Custom title',(dest/'DEMO-904.nfo').read_text('utf-8'))
        (self.app.DATA/f'{video}-poster.jpg').write_bytes(b'image fixture')
        with self.app.db() as c:c.execute('UPDATE auto_archive_checks SET checked=0')
        self.archive.tick()
        self.assertEqual((dest/'DEMO-904-poster.jpg').read_bytes(),b'image fixture')
        self.assertEqual(org.listing()['total'],1)
        self.assertEqual(path.read_bytes(),b'synthetic')

    def test_delayed_recognition_actor_layout_and_partial_snapshot(self):
        path=self.source/'unidentified.mp4'
        path.write_bytes(b'synthetic')
        self.scan()
        preview=self.archive.preview(self.device,str(self.target),'actor-code')
        self.archive.enable(self.device,str(self.target),'actor-code',preview['digest'])
        self.archive.tick(rescan=True)
        self.assertFalse(self.archive.status()['jobs'])
        with self.app.db() as c:
            c.execute('INSERT INTO videos(path,title,code,actors,locked_fields,size,mtime) VALUES(?,?,?,?,?,?,?)',
                      (str(path),'Example','SYN-201','A Person','["code"]',9,path.stat().st_mtime))
        self.archive.tick(rescan=True)
        job=self.archive.status()['jobs'][0]['job']
        self.app.ORGANIZATION.run_once(job)
        self.assertTrue((self.target/'A Person'/'SYN-201'/'SYN-201.mp4').is_file())
        with self.app.db() as c:c.execute("UPDATE inventory_snapshots SET state='partial'")
        with self.assertRaisesRegex(ValueError,'完整盘点'):
            self.archive.preview(self.device,str(self.target),'code')

    def test_low_space_retries_without_copy_or_orphaned_plans(self):
        from unittest.mock import patch
        from velvet.organization_preflight import PreflightError
        (self.source/'SYN-201.mp4').write_bytes(b'video')
        self.enable(self.scan())
        with patch.object(self.app.ORGANIZATION,'prepare',side_effect=PreflightError(['insufficient_space'])):
            self.archive.tick()
        self.assertIn('空间', self.archive.status()['rules'][0]['message'])
        self.assertEqual(list(self.target.iterdir()),[])
        with self.app.db() as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM organization_plans').fetchone()[0],0)
        self.archive.tick()
        self.assertEqual(len(self.archive.status()['jobs']),1)

    def test_removing_destination_from_library_pauses_unattended_writes(self):
        (self.source/'DEMO-108.mp4').write_bytes(b'synthetic')
        self.enable(self.scan())
        self.app.LIBRARIES.remove(str(self.target))
        self.archive.tick()
        self.assertFalse(self.archive.status()['rules'][0]['enabled'])
        self.assertEqual(self.archive.status()['jobs'],[])
        self.assertEqual(list(self.target.iterdir()),[])
