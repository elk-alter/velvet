"""Backlog review changes only proposals in a fixed physical selection."""
import unittest
from . import test_organization_service as fixtures
from velvet.inventory_query import InventoryQuery


class BacklogTests(unittest.TestCase):
    tearDown = fixtures.ServiceTests.tearDown
    shutdown = fixtures.ServiceTests.shutdown

    def setUp(self):
        fixtures.ServiceTests.setUp(self)
        self.folder = self.clip.parent / 'Series'
        self.folder.mkdir()
        for name in ('VIDEO10.mp4', 'VIDEO2.mp4'):
            (self.folder / name).write_bytes(b'synthetic')
        self.inventory.scan(self.device, hashing=True)
        self.query = InventoryQuery(self.inventory)

    def scope(self):
        return self.query.query({'directory': 'Series'})['snapshot']

    def test_review_undo_preserves_prior_annotation_and_media(self):
        self.inventory.annotate(self.device, 'Series/VIDEO2.mp4', {'archive_code':'TEST-022'})
        snapshot = self.scope()
        service = self.service.backlog
        preview = service.review(snapshot, 'all', 'episode', 'Series', 1)
        self.assertEqual([row['relative'] for row in preview['items']], ['Series/VIDEO2.mp4','Series/VIDEO10.mp4'])
        with self.assertRaises(ValueError):
            service.apply(snapshot, 'all', 'episode', 'Series', 1, 'stale')
        result = service.apply(snapshot, 'all', 'episode', 'Series', 1, preview['digest'])
        self.assertEqual(service.history()[0]['id'], result['id'])
        with self.app.db() as c:
            import json
            values = [json.loads(r[0]) for r in c.execute('SELECT payload FROM inventory_annotations ORDER BY relative_path')]
        self.assertEqual([v['number'] for v in values], [2,1])
        self.assertEqual(values[1]['archive_code'], 'TEST-022')
        service.undo(result['id'])
        self.assertEqual(service.history()[0]['state'], 'undone')
        self.assertEqual((self.folder/'VIDEO2.mp4').read_bytes(), b'synthetic')

    def test_old_generic_title_uses_relative_parent_on_rescan_and_suggests_group(self):
        self.inventory.metadata=lambda path: {'source':'filename','title':path.stem}
        self.inventory.scan(self.device, reuse_metadata=False)
        snapshot=self.scope()
        preview=self.service.backlog.review(snapshot,'all','episode','',None)
        self.assertEqual([i['title'] for i in preview['items']],['Series','Series'])
        self.assertEqual([i['after']['number'] for i in preview['items']],[2,10])
        self.assertEqual(preview['items'][0]['after']['collection'],'Series')
        self.assertFalse(self.service.backlog.history())

    def test_replaced_file_cannot_receive_an_old_batch_proposal(self):
        service=self.service.backlog
        snapshot=self.scope()
        preview=service.review(snapshot,'all','part','',1)
        (self.folder/'VIDEO2.mp4').write_bytes(b'replaced synthetic contents')
        self.inventory.scan(self.device,hashing=True)
        with self.assertRaisesRegex(ValueError,'已变化'):
            service.apply(snapshot,'all','part','',1,preview['digest'])
        self.assertFalse(service.history())

    def test_comparisons_separate_parts_and_show_subtitle_evidence(self):
        for name in ('Work CD1.mp4','Work CD2.mp4','Work CD1.mkv'):
            (self.folder/name).write_bytes(name.encode())
        (self.folder/'Work CD1.en.srt').write_text('synthetic subtitle')
        self.inventory.metadata=lambda path: {'source':'filename','code':'TEST-001' if 'Work' in path.name else ''}
        self.inventory.scan(self.device,hashing=True,reuse_metadata=False)
        page=self.inventory.comparison_page()
        variants=next(group for group in page['groups'] if group['kind']=='candidate')
        self.assertEqual({i['relative_path'] for i in variants['files']},{'Series/Work CD1.mp4','Series/Work CD1.mkv'})
        self.assertFalse(any(i['subtitles'] for i in variants['files']))  # shared basename
        (self.folder/'Work CD1.mkv').rename(self.folder/'Alt CD1.mkv')
        (self.folder/'Work CD1.en.srt').rename(self.folder/'Work CD1.srt')
        self.inventory.metadata=lambda path: {'source':'filename','code':'TEST-001' if 'CD' in path.name else ''}
        self.inventory.scan(self.device,hashing=True,reuse_metadata=False)
        variants=next(g for g in self.inventory.comparisons() if g['kind']=='candidate')
        row=next(i for i in variants['files'] if i['relative_path'].endswith('Work CD1.mp4'))
        self.assertEqual(row['subtitles'],['SRT'])
        self.assertEqual(self.inventory.comparison_page(100)['groups'],[])

    def test_manual_change_blocks_entire_undo_and_cross_folder_group(self):
        service = self.service.backlog
        with self.assertRaises(ValueError):
            service.review(self.query.query({})['snapshot'], 'all', 'part', 'Series', 1)
        snapshot = self.scope()
        preview = service.review(snapshot, 'all', 'collection', 'Series', None)
        result = service.apply(snapshot, 'all', 'collection', 'Series', None, preview['digest'])
        self.inventory.annotate(self.device, 'Series/VIDEO10.mp4', {'title':'new manual title'})
        with self.assertRaises(ValueError):
            service.undo(result['id'])
        self.assertEqual(service.history()[0]['state'], 'applied')
