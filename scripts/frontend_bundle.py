"""Pack and check the offline frontend review. No library data or source tree."""
import argparse
import json
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

FRONTEND = Path(__file__).resolve().parents[1] / 'frontend'
if not __package__:
    sys.path.insert(0, str(FRONTEND.parent))
from velvet.frontend_assets import ASSET, check


def asset_type(path):
    # The build emits only these types. Avoid a per-process registry scan on Windows.
    return {'.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.txt': 'text/plain'}.get(
        path.suffix, 'application/octet-stream')


def pack():
    dist = FRONTEND / 'dist'
    manifest = json.loads((dist / 'manifest.json').read_bytes())
    names = manifest['files']
    if not all(name == 'index.html' or ASSET.fullmatch(name) for name in names):
        raise ValueError('unexpected file in manifest')
    files = {name: (dist / name).read_bytes() for name in names}
    identity = check(manifest, files)
    dest = FRONTEND / 'evidence' / f'velvet-ui-{identity}.zip'
    dest.parent.mkdir(exist_ok=True)
    with ZipFile(dest, 'w', compression=ZIP_DEFLATED) as archive:
        archive.writestr('manifest.json', json.dumps(manifest))
        for name, data in files.items():
            archive.writestr(name, data)
    return dest


def read_bundle(path):
    # Only use our own locally built review zips. Digests detect damage, not authorship.
    with ZipFile(path) as archive:
        entries = archive.infolist()
        if (len(entries) > 200 or sum(entry.file_size for entry in entries) > 32 * 1024 * 1024
                or len({e.filename.casefold() for e in entries}) != len(entries)):
            raise ValueError('unexpected bundle size or duplicate asset')
        if 'manifest.json' not in archive.namelist():
            raise ValueError('missing frontend manifest')
        manifest = json.loads(archive.read('manifest.json'))
        files = {e.filename: archive.read(e) for e in entries if e.filename != 'manifest.json'}
        check(manifest, files)
    return manifest, files


def unpack(path, destination):
    manifest, files = read_bundle(path)
    out = destination / manifest['id']
    out.mkdir()
    (out / 'assets').mkdir()
    for name, data in files.items():
        (out / name).write_bytes(data)
    return out


if __name__ == '__main__':
    argparse.ArgumentParser(description=__doc__).parse_args()
    print(pack())
