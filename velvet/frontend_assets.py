"""Shared integrity checks for a Windows UI payload and its offline bundle."""
import hashlib
import re

ASSET = re.compile(r'assets/[A-Za-z0-9_-]+\.(?:js|css|txt)')
REQUIRED = {'index.html', 'assets/main.js', 'assets/theme.css', 'assets/warm-glass.js',
            'assets/headset.js', 'assets/liquid-glass-license.txt'}


def check(manifest, files):
    if not isinstance(manifest, dict) or not isinstance(manifest.get('files'), dict):
        raise ValueError('invalid asset manifest')  # noqa: TRY004 - malformed input is a package error
    identity = manifest.get('id')
    if not isinstance(identity, str) or not re.fullmatch('[a-f0-9]{16}', identity):
        raise ValueError('invalid build id')
    if not REQUIRED.issubset(files) or set(files) != set(manifest['files']):
        raise ValueError('invalid asset list')
    for name, data in files.items():
        if name != 'index.html' and not ASSET.fullmatch(name):
            raise ValueError('unexpected asset')
        if hashlib.sha256(data).hexdigest() != manifest['files'][name]:
            raise ValueError('asset digest mismatch: ' + name)
    if f'name="velvet-build" content="{identity}"'.encode() not in files['index.html']:
        raise ValueError('wrong build identity')
    return identity
