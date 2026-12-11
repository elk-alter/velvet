"""Capture the same synthetic library through the real HTTP service and Edge."""
import argparse
import subprocess
import json
import math
import os
from pathlib import Path
import random
import sys
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts.check_auto_archive_browser import ArchiveTests, run_browser
from tests.test_features import FeatureTests
from velvet.library_governance import save_record


def poster(path, seed):
    from PIL import Image, ImageDraw
    palettes = [
        ('#485770','#dca89a','#f4d796','#5b586d','#322f47'),
        ('#142f4b','#688a98','#daebdb','#466675','#192f44'),
        ('#463854','#bc8277','#f4ba85','#734f5f','#332a42'),
        ('#246061','#a0bfaa','#f3d897','#507271','#273f4c')]
    top, low, sun, far, near = palettes[seed % 4]
    image = Image.new('RGB',(640,360),top)
    draw = ImageDraw.Draw(image)
    rgb = lambda h: bytes.fromhex(h[1:])
    for y in range(360):
        draw.line((0,y,640,y),fill=tuple(round(a+(b-a)*y/360) for a,b in zip(rgb(top),rgb(low))))
    rng=random.Random(seed)
    x,y=rng.randrange(95,535),rng.randrange(70,155)
    draw.ellipse((x-34,y-34,x+34,y+34),fill=sun)
    for base,color in [(210,far),(280,near)]:
        phase=rng.random()*6
        points=[(i,base+round(32*math.sin(i/72+phase))+rng.randrange(-12,12)) for i in range(0,657,16)]
        draw.polygon(points+[(656,360),(0,360)],fill=color)
    image.save(path,quality=90)


def seed(f):
    app=f.app
    titles=['雾港来信','青屿','夜行列车','落日航线','风起之前','月台尽头','海岸回声','薄暮之城']
    clip=f.root/'sample.mp4'
    subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','color=c=0x463854:s=160x90:r=1/4',
                    '-t','5680','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',str(clip)],check=True)
    content=clip.read_bytes()
    for i in range(36):
        code='DEMO-%03d'%(i+1)
        ident=FeatureTests.add(f,code+'.mp4',content,code)
        key='DEMO-006' if i==35 else code
        title='月台尽头' if i in (5,35) else titles[i%8]+' · '+str(i+1)
        cast='林秋, 江宁, 陆遥, 佟雨, 白川, 夏野' if i in (5,35) else '林秋' if i in (2,3) else ''
        metadata={'series':'山海之间'} if i in (3,5,35) else {}
        with app.db() as c:
            c.execute("""UPDATE videos SET code=?,title=?,actors=?,studio=?,date=?,duration=?,height=?,
                         width=?,position=?,mtime=?,watched=?,source='amane',amane_snapshot=? WHERE id=?""",
                      (key,title,cast,'岸线影业' if i in (2,5,35) else '', '2024-10-02' if cast else '',
                       5680 if cast else 0,2160 if i==5 else 1080 if cast or i%3 else 0,3840 if i==5 else 1920,
                       1125 if i==5 else 325 if i==34 else 0,1700000000+(5 if i==35 else i),1 if i in (2,3) else 0,json.dumps(metadata),ident))
            if i in (5,35):
                c.execute('INSERT OR REPLACE INTO media_links VALUES(?,?,?,?,1)',(ident,'test-platform','hd' if i==35 else 'uhd',1))
        poster(app.DATA/f'{ident}-cover.jpg',i)
        if i in (5,35):
            poster(app.DATA/f'{ident}.jpg',i+1)
            poster(app.DATA/f'{ident}-poster.jpg',i)
    with app.db() as c:
        save_record(c,'actor_identity',{'aliases':{},'assignments':{'6':{'林秋':'林秋（北）'},'36':{'林秋':'林秋（北）'},'3':{'林秋':'林秋（北）'},'4':{'林秋':'林秋（南）'}}})
    # A historical indexed file outside every registered media root shares all three credits.
    with app.db() as c:
        c.execute("""INSERT INTO videos(path,title,actors,studio,amane_snapshot) VALUES(?,?,?,?,?)""",
                  (str(f.root.parent/'Unregistered'/'other.mp4'),'范围外作品','林秋（北）','岸线影业',json.dumps({'series':'山海之间'})))
    app.LIBRARIES.save({'path':str(f.root),'automation':'off'})
    app.BROWSE.refresh()


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--phase',choices=['before','after'],required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    os.environ.update(CINEMA_OUTPUT=str(args.output.resolve()),CINEMA_PHASE=args.phase)
    for viewport in ('desktop','phone'):
        os.environ['CINEMA_VIEWPORT']=viewport
        fixture=ArchiveTests()
        fixture.setUp()
        try:
            seed(fixture)
            if args.phase=='before':
                bundle=fixture.root/'baseline.zip'
                subprocess.run(['git','archive','4cf2f4b','web','--format=zip','--output='+str(bundle)],check=True)
                with zipfile.ZipFile(bundle) as archive:archive.extractall(fixture.root/'baseline')
                fixture.app.WEB=fixture.root/'baseline'/'web'
            run_browser(fixture,Path(__file__).with_suffix('.cjs'))
        finally:fixture.tearDown()
