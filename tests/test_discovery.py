"""Follow and discovery contracts using an isolated catalog and synthetic providers."""
import threading
import unittest
from unittest.mock import patch
from . import test_features as fixtures
from velvet.discovery import Discovery
from velvet.discovery_sources import parse_listing, profile_url

class DiscoveryTests(unittest.TestCase):
    setUp=fixtures.FeatureTests.setUp
    tearDown=fixtures.FeatureTests.tearDown

    def service(self):
        self.offline=False
        def lookup(site,follow,anchors,link):
            if self.offline:raise ValueError('测试来源离线')
            return link or ('https://www.javbus.com/star/person' if site=='javbus' else 'https://javdb.com/actors/person'),[{'code':'DEMO-101' if site=='javbus' else 'DEMO101','title':'Synthetic film',
                     'release':'2026-01-01','url':'https://example.org/film'}]
        self.subject=Discovery(self.app.db,self.app.BROWSE,lambda:{'scrape_sources':['javbus','javdb']},lookup)
        return self.subject

    def test_merge_cache_and_state_lifecycle(self):
        d=self.service()
        actor=d.follow('actor','Example')['id']
        self.assertEqual(d.follow('actor','Example')['id'],actor)
        series=d.follow('series','Example')['id']
        self.assertTrue(d.refresh())
        d.worker.join(10)
        result=d.page({})
        self.assertEqual(result['counts']['pending'],1)
        row=result['items'][0]
        self.assertEqual(len(row['matches']),2)
        self.assertEqual(len(row['sources']),2)
        d.ignore(row['key'],True)
        self.offline=True
        d.refresh();d.worker.join(10)
        self.assertEqual(d.page({'state':'ignored'})['total'],1)
        self.assertTrue(all(f['last_success'] and f['error'] for f in d.settings()['follows']))
        with self.app.db() as c:
            vid=c.execute('INSERT INTO videos(path,code,title) VALUES(?,?,?)',
                          (str(self.root/'library.mp4'),'DEMO-101','Synthetic film')).lastrowid
        self.assertEqual(d.page({'state':'owned'})['items'][0]['video_id'],vid)
        with self.app.db() as c:c.execute('DELETE FROM videos WHERE id=?',(vid,))
        self.assertEqual(d.page({'state':'ignored'})['total'],1)
        d.unfollow(actor);d.unfollow(series)
        self.assertEqual(d.page({})['total'],0)
        d.follow('series','Example')
        self.offline=False;d.refresh();d.worker.join(10)
        self.assertEqual(d.page({'state':'ignored'})['total'],1)
        d.ignore(row['key'],False)
        self.assertEqual(d.page({'state':'pending'})['total'],1)

    def test_unfollow_during_refresh_and_opt_in_schedule(self):
        d=self.service()
        entered,release=threading.Event(),threading.Event()
        lookup=d.lookup
        def wait(*args):
            entered.set();release.wait(5);return lookup(*args)
        d.lookup=wait
        ident=d.follow('actor','Person')['id']
        self.assertFalse(d.tick())
        d.schedule(True);self.assertTrue(d.tick());self.assertTrue(entered.wait(3))
        self.assertFalse(d.refresh())
        d.unfollow(ident);d.follow('actor','Person')
        release.set();d.worker.join(10)
        self.assertEqual(d.page({})['total'],0)
        self.assertFalse(d.tick())

    def test_list_parsers_and_profile_validation(self):
        bus='<a class="movie-box" href="/DEMO-101"><img title="Synthetic"><div class="photo-info"><date>DEMO-101</date><date>2026-01-01</date></div></a>'
        db='<div class="movie-list"><a class="box" href="/v/abc"><div class="video-title"><strong>DEMO-101</strong> Synthetic</div><div class="meta">2026-01-01</div></a></div>'
        for site,html,base in [('javbus',bus,'https://www.javbus.com'),('javdb',db,'https://javdb.com')]:
            self.assertEqual(parse_listing(site,html,base)[0]['release'],'2026-01-01')
            with self.assertRaises(ValueError):parse_listing(site,'<html>Maintenance</html>',base)
        with self.assertRaises(ValueError):profile_url('javdb','actor','https://other.example/actors/test','https://javdb.com')


    def test_manual_profile_survives_backup_and_replacement_invalidates_only_one_source(self):
        d=self.service()
        ident=d.follow('actor','Person')['id']
        profile='https://javdb.com/actors/demo'
        d.set_link(ident,'javdb',profile)
        d.schedule(True);d.refresh();d.worker.join(10)
        work=d.page({})['items'][0]
        d.ignore(work['key'],True)
        backup=self.app.CORE.backup()
        d.set_link(ident,'javdb','https://javdb.com/actors/new')
        self.assertEqual([s['site'] for s in d.page({})['items'][0]['sources']],['javbus'])
        d.unfollow(ident);d.schedule(False)
        self.app.CORE.restore(backup)
        d=self.service()
        settings=d.settings()
        self.assertTrue(settings['scheduled'])
        self.assertEqual(settings['follows'][0]['name'],'Person')
        self.assertIn(profile,[s['url'] for s in settings['follows'][0]['sources']])
        self.assertEqual(len(d.page({'state':'ignored'})['items'][0]['sources']),2)
        with patch.object(d,'anchors',side_effect=AssertionError('resolved profiles are already known')):
            d.refresh();d.worker.join(10)
        self.assertEqual(d.settings()['error'],'')
        d.set_link(ident,'javbus','')
        self.assertEqual(next(s for s in d.settings()['follows'][0]['sources'] if s['site']=='javbus')['resolved'],'')

    def test_verified_alias_and_ambiguous_or_wrong_detail_pages(self):
        from velvet.discovery_sources import SourceReader
        from velvet.scrapers.compat import HttpClient
        reader=SourceReader(lambda:{})
        follow={'kind':'actor','name':'Canonical'}
        base='https://www.javbus.com'
        anchors=[{'code':'DEMO-'+code,'names':['Alias'],'urls':{'javbus':base+'/DEMO-'+code}} for code in ('101','102')]
        def detail(code,profile):
            return '<span>識別碼:</span><span>'+code+'</span><a href="/star/'+profile+'">Alias</a>'
        pages={base+'/DEMO-101':detail('DEMO-101','person'),base+'/DEMO-102':detail('DEMO-102','other'),
               base+'/star/person':'<a class="movie-box" href="/DEMO-103"><div class="photo-info"><date>DEMO-103</date></div></a>'}
        async def fetch(client,url,**kwargs):return pages[url]
        with patch.object(HttpClient,'get_html',fetch):
            self.assertEqual(reader('javbus',follow,anchors[:1],'')[1][0]['code'],'DEMO-103')
            with self.assertRaisesRegex(ValueError,'同名'):reader('javbus',follow,anchors,'')
            pages[base+'/DEMO-101']=detail('DEMO-999','person')
            with self.assertRaisesRegex(ValueError,'未找到'):reader('javbus',follow,anchors[:1],'')
            self.assertEqual(reader('javbus',follow,anchors,base+'/star/person')[1][0]['code'],'DEMO-103')

    def test_scoped_paging_counts_and_disabled_sources(self):
        d=self.service()
        a=d.follow('actor','A')['id']
        b=d.follow('series','B')['id']
        def many(site,follow,anchors,link):
            start=10 if follow['id']==b else 0
            return link,[dict(code=f'DEMO-{i:03}',title='Synthetic',release='2026-01-01',
                         url=f'https://example.org/{i}') for i in range(start,start+48)]
        d.lookup=many;d.refresh();d.worker.join(10)
        self.assertEqual(d.page({})['total'],58)
        page=d.page({'follow':a,'offset':9999})
        self.assertEqual((len(page['items']),page['offset'],page['total']),(8,40,48))
        d.config=lambda:{'scrape_sources':[]}
        with self.assertRaisesRegex(ValueError,'启用'):d.refresh()
        self.assertEqual(d.page({'follow':b})['counts']['pending'],48)

    def test_javdb_search_verifies_credited_series_and_reports_session_expiry(self):
        from velvet.discovery_sources import SourceReader
        from velvet.scrapers.compat import HttpClient
        read=SourceReader(lambda:{})
        base='https://javdb.com'
        card='<a class="box" href="/v/demo"><div class="video-title"><strong>DEMO-999</strong> Film</div></a>'
        profile=base+'/series/group'
        pages={base+'/search?q=DEMO-999&locale=zh':card, base+'/v/demo':
               '<a data-clipboard-text="DEMO-999"></a><a href="/series/group">Group</a>',profile:card}
        async def get(client,url,**kwargs):return pages[url]
        with patch.object(HttpClient,'get_html',get):
            resolved,works=read('javdb',{'kind':'series','name':'Group'},[{'code':'DEMO-999','urls':{}}],'')
            self.assertEqual((resolved,works[0]['code']),(profile,'DEMO-999'))
            pages[profile]='<div class="panel form-panel auth-page"><form class="auth-view" action="/auth/signin"></form></div>'
            with self.assertRaisesRegex(ValueError,'需要登录'):read('javdb',{'kind':'series','name':'Group'},[],profile)
