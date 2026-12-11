"""Compare the same isolated catalog and exercise real playback window transitions."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts.check_cinema_browser import ArchiveTests, run_browser, seed


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--reference-art', type=Path)
    parser.add_argument('--baseline', help='Optional git revision for before screenshots')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    os.environ['ATLAS_OUTPUT'] = str(args.output.resolve())
    fixture = ArchiveTests()
    fixture.setUp()
    try:
        seed(fixture)
        if args.reference_art:
            for ident in range(1, 37):
                poster = args.reference_art / f'poster{ident % 5}.jpg'
                for kind in ('cover', 'poster'):
                    shutil.copyfile(poster, fixture.app.DATA / f'{ident}-{kind}.jpg')
            shutil.copyfile(args.reference_art / 'hero.jpg', fixture.app.DATA / '6.jpg')
        script = Path(__file__).with_suffix('.cjs')
        if args.baseline:
            original = fixture.app.WEB
            archive = fixture.root / 'baseline.zip'
            subprocess.run(['git','archive',args.baseline,'web','--format=zip','--output='+str(archive)],check=True)
            with zipfile.ZipFile(archive) as bundle:
                bundle.extractall(fixture.root / 'baseline')
            fixture.app.WEB = fixture.root / 'baseline' / 'web'
            os.environ['ATLAS_PHASE'] = 'before'
            run_browser(fixture,script)
            fixture.app.WEB = original
        os.environ['ATLAS_PHASE'] = 'after'
        run_browser(fixture,script)
        run_browser(fixture,Path(__file__).with_name('check_default_layout.cjs'))
        run_browser(fixture,Path(__file__).with_name('check_glass_browser.cjs'))
    finally:
        fixture.tearDown()


if __name__ == '__main__':
    main()
