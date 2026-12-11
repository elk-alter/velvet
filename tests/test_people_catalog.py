import json
import sqlite3
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from velvet.people_catalog import PeopleCache,FacetCatalog,actor_key


class PeopleCatalogTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name)
        @contextmanager
        def db():
            connection=sqlite3.connect(self.root/'test.db');connection.row_factory=sqlite3.Row
            try:
                with connection:yield connection
            finally:connection.close()
        self.db=db
        with db() as c:
            c.executescript("CREATE TABLE videos(id INTEGER PRIMARY KEY,path TEXT,code TEXT,missing INTEGER DEFAULT 0,source_tags TEXT DEFAULT '',tags TEXT DEFAULT '',auto_tags TEXT DEFAULT '',studio TEXT DEFAULT '',amane_snapshot TEXT DEFAULT '{}');CREATE TABLE media_links(video_id INTEGER,movie_key TEXT);")

    def tearDown(self):self.tmp.cleanup()

    def run_cache(self,cache,names,force=False):
        self.assertTrue(cache.lock.acquire(False));cache.run(names,force)

    def test_exact_portrait_match_and_cache_preservation(self):
        def request(path):
            if path.startswith('actors?'):return {'items':[{'id':1,'name':'Actor'}]}
            return {'image_urls':['/api/resources/1234567890abcdef'],'aliases':['Alias'],'overview':'Bio'}
        cache=PeopleCache(self.db,self.root,lambda:{},request,lambda url:b'\xff\xd8synthetic')
        self.run_cache(cache,['Actor'])
        portrait=self.root/'actors'/(actor_key('Actor')+'.jpg')
        self.assertTrue(portrait.is_file());self.assertEqual(cache.state['matched'],1)
        self.assertEqual(json.loads(cache.profiles()['Actor']['profile'])['aliases'],['Alias'])
        cache.index=lambda:{}
        cache.image_loader=lambda url:b'<html>bad image</html>'
        self.run_cache(cache,['Actor'],True)
        self.assertEqual(portrait.read_bytes(),b'\xff\xd8synthetic')
        self.assertEqual(cache.state['failed'],1)

    def test_ambiguous_profile_does_not_bind_or_fall_back(self):
        def request(path):
            return {'items':[{'id':1,'name':'Sample'},{'id':2,'name':'Sample'}]}
        cache=PeopleCache(self.db,self.root,lambda:{},request,lambda url:self.fail('ambiguous portrait downloaded'))
        cache.index=lambda:self.fail('ambiguous identities fell through to filename lookup')
        self.run_cache(cache,['Sample'])
        profile=json.loads(cache.profiles()['Sample']['profile'])
        self.assertEqual(profile['portrait_state'],'ambiguous')
        self.assertFalse((self.root/'actors'/(actor_key('Sample')+'.jpg')).exists())

    def test_failed_portrait_falls_back_and_does_not_disable_other_people(self):
        from unittest.mock import patch
        def request(path):
            if path.startswith('actors?'):
                name=path.split('search=')[1]
                return {'items':[{'id':name,'name':name}]}
            return {'image_urls':[path]}
        def image(url):
            if url.endswith('First'):raise OSError('synthetic download failure')
            return b'\xff\xd8SECOND'
        cache=PeopleCache(self.db,self.root,lambda:{},request,image)
        cache.index=lambda:{'First.jpg':{'url':'https://raw.githubusercontent.com/demo/First.jpg'}}
        with patch('velvet.people_catalog.fetch_bytes',return_value=(b'\xff\xd8FALLBACK','image/jpeg')):
            self.run_cache(cache,['First','Second'])
        self.assertEqual(cache.profiles()['First']['origin'],'GFriends')
        self.assertEqual(cache.profiles()['Second']['origin'],'Amane')
        self.assertEqual(cache.state['matched'],2)

    def test_ambiguous_name_is_not_assigned(self):
        def request(path):return {'items':[{'id':1,'name':'Actor'},{'id':2,'name':'Actor'}]}
        cache=PeopleCache(self.db,self.root,lambda:{},request,lambda url:self.fail('ambiguous actor must not download'))
        cache.index=lambda:{}
        self.run_cache(cache,['Actor'])
        self.assertFalse((self.root/'actors'/(actor_key('Actor')+'.jpg')).exists())
        with self.assertRaises(ValueError):cache.start(['x']*37)

    def test_local_portrait_crop_survives_refresh_and_rejects_stale_edits(self):
        import base64
        from velvet.people_catalog import PortraitOverrides
        cache = PeopleCache(self.db, self.root, lambda: {}, lambda path: {}, lambda url: b'')
        overrides = PortraitOverrides(self.db)
        pixels = base64.b64encode(bytes([50, 90, 110, 255]) * (192 * 240)).decode()
        key = actor_key('Synthetic')
        revision = overrides.save('Synthetic', pixels, '')
        cache.index = lambda: {}
        self.run_cache(cache, ['Synthetic'], True)
        self.assertEqual(overrides.revisions()[key], revision)
        self.assertTrue(overrides.image(key).startswith(bytes.fromhex('89504e470d0a1a0a')))
        with self.assertRaises(ValueError):
            overrides.save('Synthetic', None, '')
        with self.assertRaises(ValueError):
            overrides.save('Synthetic', 'YQ==', revision)
        self.assertEqual(overrides.save('Synthetic', None, revision), '')
        self.assertIsNone(overrides.image(key))

    def test_original_credit_after_alias_split_and_multi_actor(self):
        from velvet.library_governance import credited_names
        state = {'aliases': {'Early': 'Later'}, 'assignments': {'9': {'Early': 'Other'}}}
        self.assertEqual(credited_names(state, 1, 'Early, Later, Guest', 'Later'), ['Early', 'Later'])
        self.assertEqual(credited_names(state, 9, 'Early, Guest', 'Later'), [])
        self.assertEqual(credited_names(state, 9, 'Early, Guest', 'Other'), ['Early'])
        self.assertEqual(credited_names(state, 2, '', 'Later'), [])

    def test_categories_count_movies_not_versions_and_keep_preferences(self):
        with self.db() as c:
            for i in (1,2):
                c.execute('INSERT INTO videos(id,path,code,source_tags,tags,auto_tags,studio,amane_snapshot) VALUES(?,?,?,?,?,?,?,?)',(i,'file'+str(i),'ABC-1','AliasTag','MyTag','画质/4K','Studio',json.dumps({'series':'Series','directors':['Director']})))
                c.execute('INSERT INTO media_links VALUES(?,?)',(i,'one-movie'))
            c.execute("INSERT INTO videos(id,path,code,missing,source_tags) VALUES(3,'offline','ABC-2',1,'Other')")
        catalog=FacetCatalog(self.db,lambda:{'tag_aliases':{'AliasTag':'Canonical'}})
        tags=[c for c in catalog.list() if c['kind']=='tags']
        self.assertEqual({c['name'] for c in tags},{'Canonical','MyTag'})
        canonical=next(c for c in tags if c['name']=='Canonical')
        self.assertEqual((canonical['movie_count'],canonical['file_count']),(1,2))
        catalog.favorite('tags','Canonical',1)
        self.assertTrue(next(c for c in catalog.list() if c['kind']=='tags' and c['name']=='Canonical')['favorite'])
        self.assertEqual({c['kind'] for c in catalog.list()},{'tags','user_tags','technical','studio','series','director'})
        with self.assertRaises(ValueError):catalog.favorite('invalid','Name',1)


if __name__=='__main__':unittest.main()
