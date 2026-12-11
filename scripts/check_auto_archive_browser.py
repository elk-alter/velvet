"""Exercise the archive rule screen against synthetic media and an isolated HTTP server."""
from dataclasses import replace
import os
from pathlib import Path
import subprocess
import sys
import threading

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from tests.test_auto_archive import ArchiveTests


def run_browser(fixture,script,timeout=70):
    app=fixture.app
    with app.LocalServer(('127.0.0.1',0),app.Handler) as server:
        app.RUNTIME=replace(app.RUNTIME,port=server.server_port)
        thread=threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            env=dict(os.environ,VELVET_TEST_LOCAL=f'http://127.0.0.1:{server.server_port}',
                     VELVET_TEST_TARGET=str(fixture.target))
            subprocess.run(['node',str(script)],env=env,check=True,timeout=timeout)
        finally:
            server.shutdown()
            thread.join()


def main():
    fixture=ArchiveTests()
    fixture.setUp()
    try:
        (fixture.source/'DEMO-123.mp4').write_bytes(b'synthetic')
        (fixture.source/'DEMO-123.nfo').write_text('<movie><actor><name>花野凪</name></actor></movie>',encoding='utf-8')
        album=fixture.source/'写真集'
        album.mkdir()
        (album/'001.jpg').write_bytes(b'synthetic photo')
        unknown=fixture.source/'待确认'
        unknown.mkdir()
        (unknown/'DEMO-456 CD2.mp4').write_bytes(b'second film')
        extra=fixture.root/'Unregistered source'
        extra.mkdir()
        (extra/'unknown.mp4').write_bytes(b'local video')
        for cut in ('First','Second'):
            folder=extra/cut
            folder.mkdir()
            (folder/'DEMO-789.mp4').write_bytes(cut.encode())
        fixture.app.LIBRARIES.save({'path':str(extra),'automation':'off'})
        fixture.scan()
        blocked=fixture.root/'Blocked approval'
        blocked.mkdir()
        for code in ('DEMO-881','DEMO-882'):(blocked/(code+'.mp4')).write_bytes(code.encode())
        device=fixture.app.INVENTORY.register(str(blocked),'ZZ prior batch')
        fixture.app.INVENTORY.scan(device)
        rules=fixture.app.AUTO_ARCHIVE
        summary=rules.preview(device,str(fixture.target),'code')
        plan=rules.migrations.preview(device,str(fixture.target),'code',{},summary['digest'])
        with fixture.app.db() as c:c.execute("UPDATE archive_migrations SET state='review' WHERE draft=?",(plan['id'],))
        (blocked/'DEMO-881.mp4').unlink()
        run_browser(fixture,Path(__file__).with_suffix('.cjs'))
    finally:
        fixture.tearDown()


if __name__=='__main__':
    main()
