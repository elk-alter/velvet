"""Exercise the glass surface against an isolated, two-part synthetic movie."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess

from check_cinema_browser import ArchiveTests, FeatureTests, run_browser, seed


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--reference-art', type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    fixture = ArchiveTests()
    fixture.setUp()
    try:
        seed(fixture)
        clip = fixture.root / 'sample.mp4'
        if args.reference_art:
            clip = fixture.root / 'scene.mp4'
            subprocess.run([
                'ffmpeg', '-v', 'error', '-loop', '1', '-framerate', '1/4',
                '-i', str(args.reference_art / 'hero.jpg'), '-t', '5680',
                '-vf', 'scale=480:270', '-c:v', 'libx264', '-threads', '2',
                '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(clip),
            ], check=True)
        ident = FeatureTests.add(fixture, 'DEMO-006 CD2.mp4', clip.read_bytes(), 'DEMO-006')
        subtitle = fixture.root / 'DEMO-006 CD2.en.srt'
        subtitle.write_text('1\n00:00:00,000 --> 00:10:00,000\nDemo subtitle\n', 'utf8')
        with fixture.app.db() as db:
            db.execute('UPDATE videos SET favorite=1 WHERE id IN (6,12)')
            db.execute("UPDATE videos SET title='月台尽头',height=2160,width=3840,duration=5680,position=33 WHERE id=?", (ident,))
            db.execute("INSERT OR REPLACE INTO media_links VALUES(?, 'test-platform','uhd',2,1)", (ident,))
        if args.reference_art:
            for movie in range(1, 37):
                poster = args.reference_art / f'poster{movie % 5}.jpg'
                for kind in ('poster', 'cover'):
                    shutil.copyfile(poster, fixture.app.DATA / f'{movie}-{kind}.jpg')
            for movie in (6, 35, ident):
                shutil.copyfile(args.reference_art / 'hero.jpg', fixture.app.DATA / f'{movie}.jpg')
        fixture.app.BROWSE.refresh()
        os.environ.update(GLASS_OUTPUT=str(args.output.resolve()), GLASS_PART=str(ident))
        run_browser(fixture, Path(__file__).with_suffix('.cjs'), timeout=480)
    finally:
        fixture.tearDown()


if __name__ == '__main__':
    main()
