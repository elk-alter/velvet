"""End-to-end Beta.10.1 review using isolated media and a delayed synthetic engine."""
from pathlib import Path
import json
import os
import sys
import time

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from scripts.check_auto_archive_browser import run_browser,ArchiveTests
from tests.test_features import FeatureTests


def main(scope):
    fixture=ArchiveTests()
    fixture.setUp()
    try:
        app=fixture.app
        for index in range(56):
            code='TEST-%03d'%index
            video=FeatureTests.add(fixture,code+'.mp4',b'synthetic',code)
            with app.db() as c:
                c.execute("""INSERT INTO scrape_jobs(code,status,remote_id,retry_kind,engine,details,updated)
                          VALUES(?,'failed',?,?,?,?,?)""",(code,index+1,'retryable' if index<52 else 'not_found',
                          'builtin','demo: timeout' if index<52 else 'demo: 未匹配',time.time()))
                if index==52:
                    c.execute("INSERT INTO scrape_jobs(code,status,remote_id,engine,updated) VALUES(?,'running',999,'builtin',?)",(code,time.time()))
                if index==0:c.execute('UPDATE videos SET position=11,last_played_at=? WHERE id=?',(time.time(),video))
        app.LIBRARIES.save({'path':str(fixture.root),'automation':'off'})
        app.BROWSE.refresh()
        for i in range(57):
            media=fixture.source/('DEMO-%03d.mp4'%i)
            media.write_bytes(b'sample')
            media.with_suffix('.srt').write_bytes(b'sub')
        app.INVENTORY.scan(fixture.device)
        calls=[]
        def engine(path,data=None):
            if path!='tasks' or not data:raise ValueError('Synthetic engine accepts test submissions only')
            if not calls:time.sleep(1)
            calls.append(data['number'])
            return {'id':100+len(calls),'status':'queued'}
        app.amane_request=engine
        receipt=fixture.root/'expected-codes.json'
        os.environ.update(VELVET_RETRY_TEST_SCOPE=scope,VELVET_RETRY_TEST_RECEIPT=str(receipt))
        run_browser(fixture,Path(__file__).with_suffix('.cjs'))
        expected=json.loads(receipt.read_text('utf8')) if scope!='all' else ['TEST-%03d'%i for i in range(52)]
        assert sorted(calls)==sorted(expected) and len(calls)==len(set(calls))
        print(scope,len(calls),'distinct engine submissions')
    finally:fixture.tearDown()


if __name__=='__main__':
    for scope in ('selected','page','all'):
        main(scope)
