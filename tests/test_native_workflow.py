"""Contracts for the standalone metadata workflow; fixtures never contact providers."""
import json
from pathlib import Path
import unittest
from velvet.builtin_scraper import source_types

class NativeWorkflowTests(unittest.TestCase):
    def test_every_catalog_source_has_an_adapter(self):
        catalog=json.loads((Path(__file__).resolve().parents[1]/'velvet/sources.json').read_text('utf8'))
        types=source_types()
        self.assertEqual(set(types),{row['id'] for row in catalog})
        for name,adapter in types.items():
            self.assertEqual(adapter.profile().name,name)

    def test_catalog_number_formats_and_false_positives(self):
        from velvet.catalog_number import identify,identify_path
        cases={'gachig321-CD1':'GACHIG-321','Tokyo-Hot n1234 [1080p]':'n1234','FC2＿PPV－987654':'FC2-987654',
               'ipvr00123.part1':'IPVR-123','prvr00045.part2':'PRVR-045','VRKM-01234':'VRKM-1234',
               'dsvr01234-1':'DSVR-1234','DEMO-00123':'DEMO-00123','carib-042622-123':'042622-123',
               'heyzo_lt_0123_full':'HEYZO-0123','k0123_unverified':'','042622_123':'042622-123','ABC—123.mp4':'ABC-123','[VIDEO-12] [PART-02] [FPS60]':'',
               'ABC-001 DEF-002':'','FC2PPV-9999x':'','991399-01':'','preview.1080p':''}
        for name,expected in cases.items():
            with self.subTest(name=name):self.assertEqual(identify(name),expected)
        self.assertEqual(identify_path(Path('ABC-001/VIDEO-001.mp4')),'ABC-001')
        self.assertEqual(identify_path(Path('ABC-001/DEF-002.mp4')),'')
        self.assertEqual(identify_path(Path('ABC-001/BDMV/STREAM/00001.m2ts')),'ABC-001')
        self.assertEqual(identify_path(Path('FC2-PPV/6543210-part1.mp4')),'FC2-6543210')
        self.assertEqual(identify_path(Path('DEF-002/ABC-001 DEF-002.mp4')),'DEF-002')

    def test_recommended_routes_and_forced_custom_source(self):
        from velvet.source_catalog import route_for,RECOMMENDED
        fc2=route_for('FC2-123456',RECOMMENDED,True)
        self.assertIn('fc2',fc2)
        self.assertNotIn('dmm',fc2)
        self.assertNotIn('theporndb',fc2)
        self.assertIn('theporndb',route_for('FC2-123456',RECOMMENDED,True,{'theporndb':{'api_token':'fixture'}}))
        self.assertIn('kin8',route_for('KIN8-0100',RECOMMENDED,True))
        self.assertNotIn('kin8',route_for('DEMO-010',RECOMMENDED,True))
        self.assertEqual(route_for('DEMO-010',['kin8'],False),['kin8'])

    def test_wordpress_and_site_by_id_sources_return_film(self):
        import asyncio
        from unittest.mock import AsyncMock
        from velvet.scrapers.compat import SearchQuery,fold_number
        types=source_types()
        for source,code in [('dahlia','DLDSS-123'),('faleno','FSDSS-123'),('kin8','KIN8-0123')]:
            client=AsyncMock()
            client.get_json.return_value=[{'slug':code.lower().replace('-',''),'title':{'rendered':'Fixture film'}}]
            client.get_html.return_value='<meta property="og:title" content="Fixture film">'
            with self.subTest(source=source):
                data=asyncio.run(types[source](client).fetch(SearchQuery(code)))
                self.assertEqual(fold_number(data.values['number']),fold_number(code))
                self.assertEqual(data.values['title'],'Fixture film')
