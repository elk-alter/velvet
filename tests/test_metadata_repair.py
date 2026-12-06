"""Selected-field repair must survive interruption and respect edits and scope."""
import json
import unittest
from pathlib import Path
from unittest.mock import Mock

from velvet.metadata_repair import MetadataRepair
from . import test_features as fixtures


class MetadataRepairTests(unittest.TestCase):
    setUp=fixtures.FeatureTests.setUp
    tearDown=fixtures.FeatureTests.tearDown
    add=fixtures.FeatureTests.add

    def service(self):
        app=self.app
        return MetadataRepair(app.db,app.BROWSE,app.LIBRARIES,app.read_metadata,
                              app.identify,Mock(side_effect=AssertionError('unexpected network')),app.replenish_cover)

    def begin(self, service, field, criteria=None):
        snapshot=self.app.BROWSE.query(criteria or {})['snapshot']
        preview=service.preview(snapshot,field)
        self.assertEqual(service.preview(snapshot,field,preview['digest']),preview)
        return preview

    def test_53_resume_and_preserve_manual_and_unrelated_fields(self):
        for n in range(53):
            code=f'DEM-{n+100}'
            self.add(code+'.mp4',b'synthetic',code)
            (self.root/(code+'.nfo')).write_text(f'<movie><id>{code}</id><actor><name>Credit</name></actor><genre>Other</genre></movie>')
        repair=self.service()
        preview=self.begin(repair,'actors')
        self.assertEqual((preview['works'],preview['tasks']),(53,53))
        for _ in range(50):
            result=repair.step(preview['digest'])
        self.assertEqual(result['counts'],{'done':50,'pending':3})
        with self.app.db() as c:
            c.execute("UPDATE videos SET locked_fields=? WHERE id=51",(json.dumps(['actors']),))
        resumed=self.service()
        for _ in range(3):
            result=resumed.step(preview['digest'])
        self.assertEqual(result['counts'],{'done':52,'skipped':1})
        self.assertEqual(resumed.step(preview['digest'])['counts'],result['counts'])
        tail=resumed.status(preview['digest'],50)
        self.assertEqual((tail['offset'],tail['total'],len(tail['items'])),(50,53,3))
        with self.app.db() as c:
            self.assertEqual(c.execute("SELECT count(*) FROM videos WHERE actors='Credit' AND source_tags=''").fetchone()[0],52)

    def test_scope_and_identifier_conflict(self):
        for code in ('DEM-101','DEM-102'):
            self.add(code+'.mp4',b'synthetic',code)
        (self.root/'DEM-101.nfo').write_text('<movie><num>DEM-999</num><genre>Unrelated</genre></movie>')
        repair=self.service()
        preview=self.begin(repair,'tags',{'q':'DEM-101'})
        self.assertEqual(preview['works'],1)
        result=repair.step(preview['digest'])
        self.assertEqual(result['counts'],{'conflict':1})
        with self.app.db() as c:
            self.assertEqual(c.execute("SELECT count(*) FROM videos WHERE source_tags!=''").fetchone()[0],0)

