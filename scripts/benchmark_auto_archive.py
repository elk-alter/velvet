"""Exercise the archive HTTP preview against a complete synthetic inventory with real files."""
import argparse
import json
import os
import sys
import tempfile
import threading
import time
from dataclasses import replace
from pathlib import Path
from urllib.request import Request, urlopen

from benchmark_library import peak_memory


def measure(root, count):
    source, target = root / 'incoming', root / 'archive'
    source.mkdir()
    target.mkdir()
    os.environ.update(VELVET_DATA=str(root / 'data'), VELVET_SERVER='0', VELVET_BIND='127.0.0.1')
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    import app
    device = app.INVENTORY.register(str(source), 'Synthetic volume')
    def rows():
        for i in range(count):
            code = f'DEMO-{10000+i}'
            path = source / f'group{i//250:04d}' / (code + '.mp4')
            if i % 250 == 0:
                path.parent.mkdir()
            path.write_bytes(b'x')
            meta = dict(code=code, title=code, source='nfo', actors='Example' if i % 100 else '', locked_fields=['code'])
            yield device, path.relative_to(source).as_posix(), 1, path.stat().st_mtime_ns, '', json.dumps(meta), '[]', 'load'
    with app.db() as db:
        db.execute("INSERT INTO inventory_snapshots(id,device_id,state,created,finished,processed,failed) VALUES('load',?,'done',1,2,?,0)", (device,count))
        db.executemany('INSERT INTO inventory_files VALUES(?,?,?,?,?,?,?,?)', rows())
    print('Synthetic inventory ready',flush=True)
    with app.LocalServer(('127.0.0.1',0),app.Handler) as server:
        app.RUNTIME=replace(app.RUNTIME,port=server.server_port)
        thread=threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        def post(action, **params):
            req=Request(f'http://127.0.0.1:{server.server_port}/api/organization/auto-archive/{action}',
                        data=json.dumps(params).encode(),headers={'Content-Type':'application/json','X-Velvet-Token':app.TOKEN})
            with urlopen(req, timeout=120) as response:
                body=response.read()
            return json.loads(body),len(body)
        options=dict(device=device,target=str(target),layout='jp-actor-film')
        try:
            cancelled,_=post('inspect',**options)
            assert post('cancel',**cancelled)[0]['state']=='cancelled'
            start=time.perf_counter()
            ticket,_=post('inspect',**options)
            enqueue=time.perf_counter()-start
            progress=set()
            while True:
                page,size=post('page',**ticket)
                if page['state']=='done':break
                assert page['state']=='running',page
                progress.add((page['phase'],page['processed']))
                assert time.perf_counter()-start<900,'preview timed out'
                time.sleep(0.15)
            duration=time.perf_counter()-start
            review=(count+99)//100
            assert page['total']==count and page['review']==review and page['eligible']==count-review
            assert len(page['items'])==min(50,count) and any(n>0 for _,n in progress)
            first_bytes=size
            seen=set()
            timings=[]
            for offset in range(0,count,50):
                tick=time.perf_counter()
                if offset:page,size=post('page',offset=offset,**ticket)
                timings.append(time.perf_counter()-tick)
                assert page['offset']==offset and len(page['items'])<=50
                for item in page['items']:
                    relative=item['relative']
                    assert relative not in seen
                    seen.add(relative)
                    if item['state']=='ready':
                        code=Path(relative).stem
                        assert Path(item['destination'])==target/'Example'/code/(code+'.mp4')
            assert len(seen)==count
            for state,expected in [('ready',count-review),('review',review)]:
                filtered,_=post('page',state=state,**ticket)
                assert filtered['matched']==expected and all(r['state']==state for r in filtered['items'])
            with app.db() as db:
                for table in ('auto_archive_rules','organization_jobs','organization_plans','organization_drafts'):
                    assert db.execute('SELECT COUNT(*) FROM '+table).fetchone()[0]==0
            assert not any(target.iterdir())
            return dict(files=count,ready=count-review,review=review,pages=len(timings),enqueue_ms=round(enqueue*1000,1),
                        preview_seconds=round(duration,2),first_page_bytes=first_bytes,progress_samples=len(progress),
                        page_p95_ms=round(sorted(timings)[int(.95*(len(timings)-1))]*1000,1),peak_memory_bytes=peak_memory())
        finally:
            server.shutdown()
            thread.join()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--count',type=int,default=50000)
    args=parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='velvet-archive-load-') as folder:
        print(json.dumps(measure(Path(folder).resolve(),args.count)),flush=True)
