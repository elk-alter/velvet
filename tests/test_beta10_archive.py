import unittest
from pathlib import Path
from unittest.mock import patch

from . import test_auto_archive as fixtures


class ArchiveWorkflowTests(unittest.TestCase):
    setUp = fixtures.ArchiveTests.setUp
    tearDown = fixtures.ArchiveTests.tearDown

    def sample(self):
        film=self.source/'Example'
        film.mkdir()
        (film/'DEMO-123.mp4').write_bytes(b'video')
        (film/'DEMO-123.en.srt').write_bytes(b'subtitle')
        self.app.INVENTORY.scan(self.device)
        return film

    def test_blocked_approval_rechecks_without_starting_or_splitting_family(self):
        film=self.sample()
        (self.source/'DEMO-555.mp4').write_bytes(b'other')
        self.app.INVENTORY.scan(self.device)
        migrations=self.archive.migrations
        preview=self.archive.preview(self.device,str(self.target),'code')
        draft=migrations.preview(self.device,str(self.target),'code',{},preview['digest'])
        with self.app.db() as c:
            c.execute("UPDATE archive_migrations SET state='review' WHERE draft=?",(draft['id'],))
        self.assertIn('recheck',migrations.status()[0]['actions'])
        with patch('velvet.organization_preflight.delete_access',side_effect=lambda p:not str(p).endswith('.srt')):
            check=migrations.recheck(draft['id'])
            self.assertEqual((check['files'],check['videos'],len(check['blocked'])),(1,1,1))
            revised=migrations.revise(draft['id'],check['digest'])
        self.assertNotEqual(revised['id'],draft['id'])
        self.assertEqual(revised['videos'],1)
        with self.app.db() as c:self.assertEqual(c.execute('select count(*) from organization_jobs').fetchone()[0],0)
        self.assertTrue((film/'DEMO-123.mp4').exists())
        self.assertEqual(migrations.page(revised['id'])['total'],1)
        with self.assertRaises(ValueError):migrations.approve(draft['id'],draft['digest'])

    def test_fit_batch_and_metadata_files(self):
        for i in range(10):(self.source/f'DEMO-{101+i}.mp4').write_bytes(b'v')
        foreign=self.source/'unrelated.mp4'
        foreign.write_bytes(bytes.fromhex('0005160700020000')+bytes(4088))
        self.app.INVENTORY.scan(self.device)
        p=self.archive.preview(self.device,str(self.target),'jp-flex',{'fit':True})
        self.assertEqual(p['total'],10)
        self.assertEqual(p['eligible'],10,p['items'])
        self.assertEqual(p['batch']['count'],8)
        self.assertTrue(all('待补演员' in i['destination'] for i in p['items']))
        self.archive.enable(self.device,str(self.target),'jp-flex',p['digest'],{'fit':True})
        self.archive.tick()
        self.assertEqual(len(self.archive.status()['jobs']),8)
        self.assertTrue(foreign.exists())

    def test_defer_one_version_and_keep_companions_in_the_fixed_scope(self):
        for folder in ('Cut A','Cut B'):
            movie=self.source/folder
            movie.mkdir()
            (movie/'DEMO-321.mp4').write_bytes(folder.encode())
            (movie/'DEMO-321.srt').write_bytes(b'subtitle')
        self.app.INVENTORY.scan(self.device)
        p=self.archive.preview(self.device,str(self.target),'code',{'fit':True})
        self.assertEqual(p['review'],2)
        self.assertEqual(len({r['group'] for r in p['items']}),1)
        options={'fit':True,'deferred':[p['items'][1]['relative']]}
        revised=self.archive.preview(self.device,str(self.target),'code',options)
        self.assertEqual((revised['eligible'],revised['migration']['count']),(1,1))
        self.assertEqual(revised['items'][0]['attachments'],['DEMO-321.srt'])
        with self.assertRaises(ValueError):self.archive.enable(self.device,str(self.target),'code',revised['digest'],options)
        fixed=self.archive.migrations.preview(self.device,str(self.target),'code',options,revised['digest'])
        self.assertEqual((fixed['videos'],fixed['total']),(1,2))

    def test_blocked_companion_is_actionable_before_freezing_the_first_draft(self):
        self.sample()
        p=self.archive.preview(self.device,str(self.target),'code',{'fit':True})
        with patch('velvet.archive_migration.delete_access',side_effect=lambda path:path.suffix!='.srt'):
            report=self.archive.migrations.preview(self.device,str(self.target),'code',{'fit':True},p['digest'])
        self.assertEqual(report['blocked'][0]['relative'],p['items'][0]['relative'])
        with self.app.db() as c:self.assertEqual(c.execute('SELECT count(*) FROM archive_migrations').fetchone()[0],0)

    def test_lost_job_link_recovers_the_existing_receipt_without_executing(self):
        self.sample()
        p=self.archive.preview(self.device,str(self.target),'code')
        m=self.archive.migrations
        draft=m.preview(self.device,str(self.target),'code',{},p['digest'])
        job=m.approve(draft['id'],draft['digest'])['job']
        self.assertEqual(self.app.ORGANIZATION.run_once(job)['state'],'done')
        with self.app.db() as c:c.execute("UPDATE archive_migrations SET job='',state='review' WHERE draft=?",(draft['id'],))
        m.ensure();m.ensure()
        status=m.status()[0]
        self.assertEqual((status['job'],status['state'],status['phase']),(job,'review','result_review'))
        self.assertNotIn('recheck',status['actions'])
        with self.app.db() as c:
            self.assertEqual(c.execute("SELECT count(*) FROM organization_jobs").fetchone()[0],1)
            self.assertEqual(c.execute("SELECT count(*) FROM archive_releases").fetchone()[0],0)

    def test_capacity_selects_complete_smaller_file(self):
        from velvet.archive_budget import fit_batch
        mib=1024**2
        entries=[dict(size=s*mib,companions=[],sidecar_bytes=500,cached_image_bytes=0) for s in (300,14,40)]
        items=[dict(state='ready') for _ in entries]
        batch=fit_batch(entries,items,dict(free=125*mib,pending=5*mib),0,0)
        self.assertEqual([i.get('in_batch',False) for i in items],[False,True,False])
        self.assertEqual(batch['count'],1)
        self.assertTrue(batch['space']['sufficient'])

    def test_exfat_same_volume_fixed_transfer(self):
        import os,tempfile
        from velvet.storage_inventory import volume_details,root_file_id
        root=os.environ.get('VELVET_TEST_EXFAT')
        if not root or volume_details(root)['filesystem'].upper()!='EXFAT':self.skipTest('requires an exFAT test volume')
        self.assertTrue(root_file_id(Path(root).anchor))
        with tempfile.TemporaryDirectory(dir=root) as tmp:
            self.source=Path(tmp)/'incoming'
            self.target=self.source/'sorted'
            self.source.mkdir()
            self.target.mkdir()
            self.device=self.app.INVENTORY.register(str(self.source),'exFAT sample')
            self.sample()
            p=self.archive.preview(self.device,str(self.target),'code',{'fit':True})
            m=self.archive.migrations
            draft=m.preview(self.device,str(self.target),'code',{'fit':True},p['digest'])
            self.assertEqual((draft['same_volume'],draft['operation'],draft['source_bytes']),(True,'copy',0))
            job=m.approve(draft['id'],draft['digest'])['job']
            result=self.app.ORGANIZATION.run_once(job)
            self.assertEqual(result['state'],'done',result)
            m.tick()
            self.assertEqual(m.status()[0]['state'],'done',m.status())
            self.assertEqual((self.target/'DEMO-123/DEMO-123.mp4').read_bytes(),b'video')
            self.assertEqual((self.target/'DEMO-123/DEMO-123.en.srt').read_bytes(),b'subtitle')
            self.assertFalse((self.source/'Example/DEMO-123.mp4').exists())
            self.app.INVENTORY.scan(self.device)
            next_preview=self.archive.preview(self.device,str(self.target),'code',{'fit':True})
            self.assertEqual(next_preview['total'],0)

    def test_custom_plan_is_the_path_that_gets_copied(self):
        self.sample()
        options={'folder':'Library/{code}','filename':'{code}[ - {edition}]','directory':'Example'}
        preview=self.archive.preview(self.device,str(self.target),'custom',options)
        expected=self.target/'Library'/'DEMO-123'/'DEMO-123.mp4'
        self.assertEqual(preview['items'][0]['destination'],str(expected))
        self.assertEqual(preview['space']['video_bytes'],5)
        self.assertEqual(preview['space']['companions_bytes'],8)
        self.assertGreater(preview['space']['metadata_bytes'],0)
        self.archive.enable(self.device,str(self.target),'custom',preview['digest'],options)
        self.archive.tick()
        job=self.archive.status()['jobs'][0]['job']
        self.app.ORGANIZATION.run_once(job)
        self.archive.tick()
        self.assertEqual(expected.read_bytes(),b'video')
        self.assertEqual(expected.with_suffix('.en.srt').read_bytes(),b'subtitle')
        self.assertTrue(expected.with_suffix('.nfo').is_file())

    def test_fixed_migration_moves_current_batch_only(self):
        self.sample()
        preview=self.archive.preview(self.device,str(self.target),'jp-film')
        migration=self.archive.migrations
        plan=migration.preview(self.device,str(self.target),'jp-film',{},preview['digest'])
        self.assertEqual(plan['operation'],'move')
        (self.source/'DEMO-999.mp4').write_bytes(b'later')
        job=migration.approve(plan['id'],plan['digest'])['job']
        self.assertEqual(self.app.ORGANIZATION.run_once(job)['state'],'done')
        migration.tick()
        self.assertEqual(migration.status()[0]['state'],'done')
        self.assertTrue((self.source/'DEMO-999.mp4').is_file())
        self.assertFalse((self.source/'Example/DEMO-123.mp4').exists())
        self.assertTrue(any(self.target.rglob('*.mp4')))

    def cross_volume(self,replace=False):
        import os
        import tempfile
        parent=os.environ.get('VELVET_TEST_SECOND_VOLUME')
        if os.name!='nt' or not parent:self.skipTest('requires a second Windows test volume')
        folder=tempfile.TemporaryDirectory(dir=parent)
        self.addCleanup(folder.cleanup)
        self.target=Path(folder.name).resolve()
        source=self.sample()
        album=source/'写真'
        album.mkdir()
        (album/'原画.png').write_bytes(b'art')
        self.app.INVENTORY.scan(self.device)
        preview=self.archive.preview(self.device,str(self.target),'code')
        migration=self.archive.migrations
        plan=migration.preview(self.device,str(self.target),'code',{},preview['digest'])
        self.assertEqual(plan['operation'],'copy')
        job=migration.approve(plan['id'],plan['digest'])['job']
        self.assertEqual(self.app.ORGANIZATION.run_once(job)['state'],'done')
        dest=self.target/'DEMO-123/DEMO-123.mp4'
        if replace=='photo':(dest.parent/'写真/原画.png').write_bytes(b'changed album image')
        elif replace:dest.write_bytes(b'changed bytes')
        migration.tick()
        result=migration.status()[0]
        if replace:
            self.assertEqual(result['state'],'review')
            self.assertTrue((source/'DEMO-123.mp4').exists())
            self.assertTrue((source/'DEMO-123.en.srt').exists())
            self.assertTrue((album/'原画.png').exists())
        else:
            self.assertEqual(result['state'],'done',result['message'])
            self.assertFalse((source/'DEMO-123.mp4').exists())
            self.assertFalse((source/'DEMO-123.en.srt').exists())
            self.assertFalse((album/'原画.png').exists())
            self.assertEqual((dest.parent/'写真/原画.png').read_bytes(),b'art')
            self.assertEqual(dest.read_bytes(),b'video')
            self.assertEqual(dest.with_suffix('.en.srt').read_bytes(),b'subtitle')
            migration.tick()
            self.assertTrue(dest.with_suffix('.nfo').exists())

    def test_cross_volume_release(self):
        self.cross_volume()

    def test_changed_album_holds_entire_source_group(self):
        self.cross_volume(replace='photo')

    def test_restored_plan_requires_new_approval(self):
        self.sample()
        p=self.archive.preview(self.device,str(self.target),'code')
        m=self.archive.migrations
        draft=m.preview(self.device,str(self.target),'code',{},p['digest'])
        self.archive.ensure(restored=True)
        with self.assertRaisesRegex(ValueError,'重新预览'):m.approve(draft['id'],draft['digest'])
        with self.assertRaisesRegex(ValueError,'单独确认'):self.app.ORGANIZATION.approve(draft['id'],draft['digest'])
        self.assertTrue((self.source/'Example/DEMO-123.mp4').is_file())
        again=self.archive.preview(self.device,str(self.target),'code')
        fresh=m.preview(self.device,str(self.target),'code',{},again['digest'])
        self.assertNotEqual(fresh['id'],draft['id'])
        self.assertTrue(m.approve(fresh['id'],fresh['digest'])['job'])

    def test_changed_copy_retains_originals(self):
        self.cross_volume(replace=True)

    def test_japanese_film_with_no_number_preserves_original_title_and_year(self):
        path=self.source/'本編.mp4'
        path.write_bytes(b'original')
        path.with_suffix('.nfo').write_text('<movie><title>海浪的记忆</title><originaltitle>波の記憶 後編</originaltitle><year>2024</year></movie>',encoding='utf-8')
        self.app.INVENTORY.scan(self.device)
        preview=self.archive.preview(self.device,str(self.target),'jp-film')
        self.assertEqual(preview['eligible'],1,preview['items'])
        name='波の記憶 後編 (2024)'
        self.assertEqual(Path(preview['items'][0]['destination']),self.target/name/(name+'.mp4'))
        self.archive.enable(self.device,str(self.target),'jp-film',preview['digest'])
        self.archive.tick()
        job=self.archive.status()['jobs'][0]['job']
        self.assertEqual(self.app.ORGANIZATION.run_once(job)['state'],'done')
        self.archive.tick()
        self.assertEqual((self.target/name/(name+'.mp4')).read_bytes(),b'original')
        self.assertTrue(path.exists())

    def test_actor_album_and_numbered_photo_follow_verified_copy(self):
        film=self.sample()
        base=film/'DEMO-123'
        base.with_suffix('.nfo').write_text('<movie><title>風の庭</title><actor><name>花野凪</name></actor><actor><name>月野空</name></actor></movie>',encoding='utf-8')
        folder=film/'写真集'/'特典'
        folder.mkdir(parents=True)
        (folder/'表紙.webp').write_bytes(b'book image')
        (film/'001.jpg').write_bytes(b'loose')
        (film/'personal.jpg').write_bytes(b'unrelated')
        (film/'DEMO-123-poster.jpg').write_bytes(b'cover')
        self.app.INVENTORY.scan(self.device)
        p=self.archive.preview(self.device,str(self.target),'jp-actor-film')
        self.assertEqual(p['eligible'],1,p['items'])
        self.assertEqual(p['space']['companions_bytes'],8+10+5+5)
        self.assertIn('写真集/特典/表紙.webp',p['items'][0]['attachments'])
        self.archive.enable(self.device,str(self.target),'jp-actor-film',p['digest'])
        self.archive.tick()
        job=self.archive.status()['jobs'][0]['job']
        self.assertEqual(self.app.ORGANIZATION.run_once(job)['state'],'done')
        self.archive.tick()
        dest=self.target/'花野凪'/'DEMO-123'
        self.assertEqual((dest/'DEMO-123.mp4').read_bytes(),b'video')
        self.assertEqual((dest/'写真集/特典/表紙.webp').read_bytes(),b'book image')
        self.assertEqual((dest/'写真/001.jpg').read_bytes(),b'loose')
        self.assertEqual((dest/'DEMO-123-poster.jpg').read_bytes(),b'cover')
        self.assertFalse((dest/'写真/personal.jpg').exists())
        self.assertTrue((folder/'表紙.webp').is_file())
        self.assertIn('月野空',(dest/'DEMO-123.nfo').read_text('utf8'))

    def test_confirmed_disc_set_archives_album_once(self):
        for disc in (1,2):(self.source/f'DEMO-123 CD{disc}.mp4').write_bytes(bytes([disc]))
        album=self.source/'写真集'
        album.mkdir()
        (album/'001.jpg').write_bytes(b'album')
        self.app.INVENTORY.scan(self.device)
        p=self.archive.preview(self.device,str(self.target),'jp-film')
        self.assertEqual(p['eligible'],2,p['items'])
        self.assertEqual(p['space']['companions_bytes'],5)
        self.assertEqual([i['relative'] for i in p['items'] if i['attachments']],['DEMO-123 CD1.mp4'])

    def test_mixed_movies_retain_shared_photos_and_list_them(self):
        (self.source/'DEMO-121.mp4').write_bytes(b'one')
        (self.source/'DEMO-125.mp4').write_bytes(b'two')
        album=self.source/'Photos'
        album.mkdir()
        (album/'IMG_001.jpg').write_bytes(b'ambiguous')
        self.app.INVENTORY.scan(self.device)
        p=self.archive.preview(self.device,str(self.target),'code')
        self.assertEqual(p['eligible'],2,p['items'])
        self.assertTrue(all('Photos/IMG_001.jpg' in item['retained'] for item in p['items']))
        migration=self.archive.migrations
        fixed=migration.preview(self.device,str(self.target),'code',{},p['digest'])
        self.assertEqual(fixed['total'],2)
        self.assertEqual(len(fixed['retained']),1)
        job=migration.approve(fixed['id'],fixed['digest'])['job']
        self.assertEqual(self.app.ORGANIZATION.run_once(job)['state'],'done')
        migration.tick()
        self.assertTrue((album/'IMG_001.jpg').exists())
        self.assertFalse(list(self.target.rglob('*.jpg')))

    def test_manual_title_and_year_without_number(self):
        path=self.source/'VIDEO.mp4'
        path.write_bytes(b'film')
        self.app.INVENTORY.scan(self.device)
        first=self.archive.preview(self.device,str(self.target),'jp-film')
        self.assertEqual(first['review'],1)
        self.archive.correct(self.device,path.name,'',None,{'title':'風の庭','year':'1998','edition':'修復版'})
        second=self.archive.preview(self.device,str(self.target),'jp-film')
        self.assertEqual(second['eligible'],1)
        self.assertEqual(Path(second['items'][0]['destination']).name,'風の庭 (1998) - 修復版.mp4')

    def test_film_disc_markers_and_series_are_distinct(self):
        from velvet.archive_templates import rendered_path,options_for
        from velvet.storage_inventory import safe_component
        def render(stem,layout='jp-film',**metadata):
            return rendered_path(self.target,self.source/(stem+'.mkv'),Path(stem+'.mkv'),
                dict({'title':'風の庭 第2章','code':'DEMO-123','source':'nfo'},**metadata),
                layout,options_for(layout,{}),safe_component)
        for suffix in ('DISC２','ディスク2','2枚目'):
            path,error=render('DEMO-123 '+suffix,height=2160)
            self.assertEqual(error,'')
            self.assertEqual(path.name,'DEMO-123 - 風の庭 第2章 - CD02 - 2160p.mkv')
        path,error=render('DEMO-123 第2章')
        self.assertEqual(path.stem,'DEMO-123 - 風の庭 第2章')
        self.assertIsNone(render('DEMO-123 第2話')[0])
        annotation={'kind':'episode','number':2,'season':0,'collection':'冬の庭'}
        path,error=render('DEMO-123','series-episode',organization_annotation=annotation)
        self.assertEqual(path.stem,'冬の庭 - S00E02')
        self.assertIsNone(render('DEMO-123',organization_annotation=annotation)[0])

    def test_capacity_rechecked_and_template_cannot_escape(self):
        self.sample()
        p=self.archive.preview(self.device,str(self.target),'code')
        with patch('shutil.disk_usage',return_value=type('Usage',(),{'free':1,'total':100,'used':99})()):
            with self.assertRaisesRegex(ValueError,'空间'):
                self.archive.enable(self.device,str(self.target),'code',p['digest'])
        for folder in ['../Outside','{unknown}','C:/Escape']:
            with self.assertRaises(ValueError):
                self.archive.preview(self.device,str(self.target),'custom',{'folder':folder,'filename':'{code}'})
