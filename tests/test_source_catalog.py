import json
import time
import unittest
from unittest.mock import patch
from velvet.source_catalog import SourceCatalog,NATIVE_SOURCES
from velvet.network_checks import NetworkChecks

class CatalogTests(unittest.TestCase):
    def test_inventory_does_not_expose_secrets(self):
        config={'scrape_sources':['javdb'],'scrape_site_config':{'javdb':{'cookie':'private-cookie'}}}
        catalog=SourceCatalog(lambda:config).snapshot()
        self.assertEqual(len(catalog['items']),24)
        self.assertTrue(all(row['native'] for row in catalog['items']))
        self.assertEqual([r['id'] for r in catalog['items'] if r['native_enabled']],['javdb'])
        self.assertNotIn('private-cookie',json.dumps(catalog))

    def test_old_external_configuration_uses_native_probes(self):
        checks=NetworkChecks(lambda:{'scrape_engine':'external','scrape_sources':['javdb']})
        with patch('velvet.network_checks.probe',return_value={'source_id':'javdb','status':'ok','reason':''}) as probe:
            checks.start()
            deadline=time.monotonic()+2
            while checks.status()['running'] and time.monotonic()<deadline:time.sleep(.01)
            probe.assert_called_once()
        self.assertEqual(checks.status()['engine'],'builtin')
        self.assertEqual(checks.status()['items'][0]['status'],'ok')
