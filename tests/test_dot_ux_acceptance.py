"""Dot P0. Read-only import preview and stable ordinals in filtered plans."""
import hashlib
import time
import unittest
from . import test_organization_http as fixtures


class DefaultLayoutSafetyTests(unittest.TestCase):
    setUp=fixtures.OrganizationHTTPTests.setUp
    tearDown=fixtures.OrganizationHTTPTests.tearDown
    shutdown=fixtures.OrganizationHTTPTests.shutdown
    request=fixtures.OrganizationHTTPTests.request

    def test_directory_preview_then_import_leaves_originals_and_attachments_untouched(self):
        folder=self.root/'Import sample'
        folder.mkdir()
        (folder/'DEMO-101.mp4').write_bytes(b'synthetic movie one')
        (folder/'DEMO-102.mp4').write_bytes(b'synthetic movie two')
        (folder/'DEMO-101.nfo').write_text('<movie><title>Harbor</title></movie>',encoding='utf8')
        def hashes():
            return {p.name:hashlib.sha256(p.read_bytes()).digest() for p in folder.iterdir()}
        before=hashes()
        self.assertEqual(self.request('/api/folder',{'path':str(folder/'absent'),'preview':True})[0],400)
        status,report=self.request('/api/folder',{'path':str(folder),'preview':True})
        self.assertEqual((status,report['operation']),(200,'scan'))
        self.assertFalse(any(p['path']==str(folder) for p in self.app.LIBRARIES.policies()))
        self.assertEqual(hashes(),before)
        self.assertEqual(self.request('/api/folder',{'path':str(folder)})[0],200)
        for _ in range(300):
            if self.app.STATUS.get('finished') and not self.app.LOCK.locked():break
            time.sleep(.05)
        with self.app.db() as c:
            files={r[0] for r in c.execute('SELECT path FROM videos') if r[0].startswith(str(folder))}
            jobs=c.execute('SELECT COUNT(*) FROM organization_jobs').fetchone()[0]
        self.assertEqual(files,{str(folder/'DEMO-101.mp4'),str(folder/'DEMO-102.mp4')})
        self.assertEqual(jobs,0)
        self.assertEqual(hashes(),before)

    def test_filtered_conflicts_use_original_plan_indices(self):
        (self.source/'z.mp4').write_bytes(b'synthetic second film')
        self.inventory.scan(self.device,hashing=True)
        self.target.mkdir(exist_ok=True)
        base=self.inventory.plan(self.device,str(self.target),'preserve')
        from pathlib import Path
        dest=Path(base['entries'][1]['destination'])
        dest.parent.mkdir(parents=True,exist_ok=True)
        dest.write_bytes(b'existing destination')
        plan=self.inventory.plan(self.device,str(self.target),'preserve')
        url='/api/organization/preview?id='+plan['id']
        status,all_rows=self.request(url)
        self.assertEqual(status,200)
        expected=[r['index'] for r in all_rows['items'] if r['conflicts']]
        self.assertTrue(expected)
        status,filtered=self.request(url+'&status=conflicts&limit=1')
        self.assertEqual(status,200)
        self.assertEqual(filtered['matched'],len(expected))
        self.assertEqual(filtered['total'],all_rows['total'])
        self.assertEqual(filtered['items'][0]['index'],expected[0])
        self.assertEqual(dest.read_bytes(),b'existing destination')
