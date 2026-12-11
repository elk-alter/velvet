"""Validate public sources and archive a clean Git revision (no runtime imports)."""
import argparse
import ast
import hashlib
import json
import re
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def check():
    paths = [Path(p) for p in git('ls-files', '-z').decode('utf-8').split('\0') if p]
    version = (ROOT / 'VERSION').read_text('utf-8-sig').strip()
    if not re.fullmatch(r'\d+\.\d+\.\d+(?:-[a-z]+\.\d+(?:\.\d+)?)?', version):
        raise ValueError('Invalid VERSION')
    if not shutil.which('node'):
        raise ValueError('Release validation requires Node.js for JavaScript syntax checks')
    forbidden = {'data', 'work', 'tools', 'dist', 'node_modules', '__pycache__', '.venv'}
    credentials = re.compile(r'gh[pousr]_[A-Za-z0-9]{25,}|github_pat_[A-Za-z0-9_]{20,}')
    for relative in paths:
        if forbidden.intersection(relative.parts) or relative.name == '.env':
            raise ValueError(f'Private/build path tracked: {relative}')
        if relative.suffix.lower() in {'.db', '.sqlite', '.mp4', '.mkv', '.nfo', '.log', '.zip', '.exe'}:
            raise ValueError(f'Runtime/media file tracked: {relative}')
        path = ROOT / relative
        try:
            source = path.read_text('utf-8-sig')
        except UnicodeDecodeError:
            continue
        if credentials.search(source):
            raise ValueError(f'Credential pattern found: {relative}')
        if relative.suffix == '.py':
            compile(source, str(relative), 'exec')
        if relative.suffix in {'.js', '.cjs'}:
            subprocess.run(['node', '--check', str(path)], check=True, cwd=ROOT)
        if relative.suffix == '.md':
            for target in re.findall(r'!?\[[^\]]*\]\(([^\s)]+)', source):
                parsed = urlsplit(target)
                if parsed.scheme or not parsed.path:
                    continue
                linked = (path.parent / unquote(parsed.path)).resolve()
                if not linked.is_relative_to(ROOT) or not linked.exists():
                    raise ValueError(f'Broken local link in {relative}: {target}')
    # Check scripts embedded in the page, without evaluating them or importing app.py.
    web = ROOT / 'web'
    html = (web / 'index.html').read_text('utf-8')
    with tempfile.TemporaryDirectory() as tmp:
        for index, script in enumerate(re.findall(r'<script(?:\s[^>]*)?>(.*?)</script>', html, re.DOTALL)):
            path = Path(tmp) / f'inline-{index}.js'
            path.write_text(script, encoding='utf-8')
            subprocess.run(['node', '--check', str(path)], check=True)
    tree = ast.parse((ROOT / 'app.py').read_text('utf-8-sig'))
    asset_sets = {node.targets[0].id: ast.literal_eval(node.value) for node in tree.body
                  if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name)
                  and node.targets[0].id in ('UI_ASSETS', 'VIEWER_ASSETS')}
    tracked = {p.as_posix() for p in paths}
    if 'web/lan-login.html' not in tracked:
        raise ValueError('LAN login page missing from Git')
    dockerfile = (ROOT / 'Dockerfile').read_text('utf-8')
    if not any(line.split() == ['COPY', 'web/', './web/'] for line in dockerfile.splitlines()):
        raise ValueError('Dockerfile must copy the web directory')
    for assets in (asset_sets['UI_ASSETS'], asset_sets['VIEWER_ASSETS']):
        for filename, _ in assets.values():
            relative = (web / filename).relative_to(ROOT).as_posix()
            if relative not in tracked:
                raise ValueError(f'UI asset missing from Git: {relative}')
        page = (web / assets['/'][0]).read_text('utf-8')
        for name in re.findall(r'(?:src|href)="/([^"?#]+\.(?:js|css))"', page):
            if '/' + name not in assets:
                raise ValueError(f'Page asset not served: {name}')
    if f'## {version}' not in (ROOT / 'CHANGELOG.md').read_text('utf-8'):
        raise ValueError('VERSION missing from CHANGELOG')
    print(f'Validated {len(paths)} tracked files; version {version}')
    return version


def write_windows(package, name, windows, frontend_bundle=None):
    """Build from the selected source archive. Never pick up an ambient dist directory."""
    installer = f'{name}/windows/Install-Velvet.cmd'
    if installer not in package.namelist():
        raise ValueError('Windows setup missing from source archive')
    if any(p.casefold().startswith(f'{name}/web/candidate/'.casefold()) or
           p.casefold() == f'{name}/windows/frontend.json'.casefold() for p in package.namelist()):
        raise ValueError('Source archive already contains a staged frontend')
    if frontend_bundle is not None:
        if __package__:
            from .frontend_bundle import read_bundle
        else:
            from frontend_bundle import read_bundle
        manifest, files = read_bundle(frontend_bundle)
    with zipfile.ZipFile(windows, 'w', compression=zipfile.ZIP_DEFLATED) as delivery:
        delivery.writestr('Install-Velvet.cmd', package.read(installer))
        for item in package.infolist():
            if not item.is_dir():
                delivery.writestr('payload/' + item.filename.removeprefix(name + '/'), package.read(item))
        if frontend_bundle is not None:
            delivery.writestr('payload/windows/frontend.json', json.dumps(manifest))
            for path, data in files.items():
                delivery.writestr('payload/web/candidate/' + path, data)


def build(output, frontend_bundle=None):
    version = check()
    if git('status', '--porcelain').strip():
        raise ValueError('Commit all public changes before packaging')
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    name = f'velvet-{version}'
    archive = output / f'{name}-source.zip'
    subprocess.run(['git', 'archive', '--format=zip', f'--prefix={name}/',
                    f'--output={archive}', 'HEAD'], cwd=ROOT, check=True)
    windows = output / f'{name}-windows.zip'
    with zipfile.ZipFile(archive) as package:
        if package.testzip() is not None:
            raise ValueError('Corrupt source archive')
        if package.read(f'{name}/VERSION').decode('utf-8-sig').strip() != version:
            raise ValueError('Archive version mismatch')
        write_windows(package, name, windows, frontend_bundle)
    with zipfile.ZipFile(windows) as delivery:
        if delivery.testzip() is not None:
            raise ValueError('Corrupt Windows delivery archive')
    checksums = [f'{hashlib.sha256(file.read_bytes()).hexdigest()}  {file.name}\n' for file in (archive, windows)]
    (output / 'SHA256SUMS.txt').write_text(''.join(checksums), encoding='utf-8')
    print(f'Built {archive.name} and {windows.name}; commit {git("rev-parse", "HEAD").decode().strip()}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Validate tracked working files only')
    parser.add_argument('--output', type=Path, default=ROOT / 'dist')
    parser.add_argument('--frontend-bundle', type=Path, help='Embed this verified offline UI in Windows only')
    args = parser.parse_args()
    try:
        check() if args.check else build(args.output, args.frontend_bundle)
    except (ValueError, OSError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        parser.exit(1, f'Release validation failed: {error}\n')
