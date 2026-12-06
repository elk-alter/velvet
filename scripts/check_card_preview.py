import argparse
import os,sys,tempfile,threading,subprocess
from pathlib import Path
parser=argparse.ArgumentParser(description='Check Velvet owner-list preview with synthetic artwork and real browser input')
parser.add_argument('--port',type=int,default=18951)
parser.add_argument('--privacy',action='store_true',help='run narrow-layout keyboard and text privacy checks')
args=parser.parse_args()
os.environ['VELVET_TEST_PORT']=str(args.port)
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
with tempfile.TemporaryDirectory(prefix='velvet-touch-') as d:
 r=Path(d)
 os.environ.update(VELVET_DATA=str(r/'data'),VELVET_SERVER='0',VELVET_BIND='127.0.0.1',VELVET_PORT=str(args.port))
 import app
 m=r/'media';m.mkdir()
 app.LIBRARIES.save({'path':str(m),'name':'Synthetic','automation':'off'})
 with app.db() as c:
  for n in range(1,55 if args.privacy else 3):
   p=m/f'Sample{n}.mp4';p.write_bytes(b'Synthetic fixture')
   c.execute('INSERT INTO videos(path,title,size,mtime,duration,code) VALUES(?,?,?,?,20,?)',(str(p),f"Input Demo {n:02d}",p.stat().st_size,p.stat().st_mtime,f"DEM-{n:03d}"))
  c.execute("UPDATE videos SET amane_snapshot=?,source_tags='Sample tag',studio='Sample studio' WHERE id IN (1,2)", ('{"series":"Sample series","publisher":"Sample publisher","directors":["Director A","Director B"]}',))
  (m/'Sample1.nfo').write_text('<movie><num>DEM-001</num><actor><name>Fixture Person</name></actor></movie>')
 s=app.LocalServer(('127.0.0.1',args.port),app.Handler)
 t=threading.Thread(target=s.serve_forever,daemon=True);t.start()
 try: subprocess.run(['node',str(Path(__file__).with_name('check_card_privacy.cjs' if args.privacy else 'check_card_preview.cjs'))],check=True,timeout=65)
 finally: s.shutdown();s.server_close();t.join(5)
