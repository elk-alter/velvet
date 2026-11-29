"""Online backup scheduling, verification receipts and capacity reporting."""

import json
import os
from pathlib import Path
import re
import shutil
import stat
import tempfile
import time

from .media_locations import fingerprint
from .organization_cleanup import remove_verified_fragment
from .organization_preflight import no_links
from .restore_reconciliation import hashed


AUTO_ARCHIVE = re.compile(r'auto-[0-9]{8}-[0-9]{8}-[0-9]{6}-[0-9]+\.zip')
FRAME = re.compile(r'([1-9][0-9]{0,18})(?:-([1-5]))?\.jpg')


class BackupMaintenance:
    def __init__(self, core):
        self.core = core
        self.data = Path(core.data)
        self.receipt = self.data / 'backup-verification.json'
        self.schedule_error = False

    def snapshot(self):
        backups = self.core.backups()
        try:
            receipt = json.loads(self.receipt.read_text('utf-8'))
        except (OSError, ValueError):
            receipt = None
        latest = None
        if isinstance(receipt, dict):
            item = next((item for item in backups if item['name'] == receipt.get('name')), None)
            if item:
                try:
                    proof = self._proof(self.data / 'backups' / item['name'])
                    if proof == receipt.get('proof'):
                        latest = {key: receipt[key] for key in ('name', 'verified_at', 'valid')}
                except (OSError, KeyError):
                    pass
        usage = shutil.disk_usage(self.data)
        return {'backups': backups, 'latest_verification': latest, 'auto_error': self.schedule_error,
                'backup_bytes': sum(item['size'] for item in backups), 'cache_bytes': self._cache_bytes(),
                'free_bytes': usage.free, 'volume_bytes': usage.total, 'auto_schedule': 'daily',
                'can_cleanup': os.name == 'nt'}

    @staticmethod
    def _proof(path):
        info = path.stat()
        return [info.st_size, info.st_mtime_ns, info.st_ino, info.st_dev]

    def _candidate(self, path):
        try:
            info = path.lstat()
        except FileNotFoundError:
            return None
        if stat.S_ISREG(info.st_mode) and not getattr(info, 'st_file_attributes', 0) & 1024 and info.st_nlink == 1:
            return {'name': path.relative_to(self.data).as_posix(), 'size': info.st_size,
                    'mtime_ns': info.st_mtime_ns, 'identity': [info.st_dev, info.st_ino]}
        return None

    def _cleanup_plan(self, keep, limit_mb):
        if keep is not None and (type(keep) is not int or not 1 <= keep <= 365):
            raise ValueError('自动备份保留数量须为 1–365')
        if limit_mb is not None and (type(limit_mb) is not int or not 0 <= limit_mb <= 1000000):
            raise ValueError('截图容量上限须为 0–1000000 MiB')
        entries = []
        backups = self.data / 'backups'
        if keep is not None and backups.exists():
            no_links(backups)
            items = [self._candidate(path) for path in backups.iterdir() if AUTO_ARCHIVE.fullmatch(path.name)]
            recent = sorted((item for item in items if item), key=lambda row: (-row['mtime_ns'], row['name']))
            receipt = self.snapshot()['latest_verification']
            protected = 'backups/' + receipt['name'] if receipt and receipt['valid'] else ''
            entries.extend(item for item in recent[keep:] if item['name'] != protected)
        if limit_mb is not None:
            groups = {}
            for path in self.data.iterdir():
                match = FRAME.fullmatch(path.name)
                if match:
                    row = self._candidate(path)
                    if row and row['size'] <= 32 * 1024**2:
                        groups.setdefault(match[1], []).append(row)
            total = sum(row['size'] for frames in groups.values() for row in frames)
            for _, frames in sorted(groups.items(), key=lambda group: (max(r['mtime_ns'] for r in group[1]), group[0])):
                if total <= limit_mb * 1024**2 or len(entries) >= 2500:
                    break
                # Delete the final frame first so an interrupted cleanup still triggers regeneration.
                entries.extend(sorted(frames, key=lambda row: (not row['name'].endswith('-5.jpg'), row['name'])))
                total -= sum(row['size'] for row in frames)
        return entries

    def cleanup_preview(self, keep=None, limit_mb=None):
        entries = self._cleanup_plan(keep, limit_mb)
        return {'count': len(entries), 'bytes': sum(row['size'] for row in entries),
                'snapshots': sum(row['name'].startswith('backups/') for row in entries),
                'digest': hashed([keep, limit_mb, entries]), 'examples': [row['name'] for row in entries[:12]]}

    def cleanup(self, keep, limit_mb, digest):
        if os.name != 'nt':
            raise ValueError('容量清理目前需要 Windows')
        entries = self._cleanup_plan(keep, limit_mb)
        if not isinstance(digest, str) or digest != hashed([keep, limit_mb, entries]):
            raise ValueError('备份或缓存已变化，请重新预览')
        removed = freed = 0
        for row in entries:
            path = self.data / row['name']
            try:
                no_links(path)
                if self._candidate(path) != row:
                    continue
                stamp = fingerprint(path)
                if stamp['size'] != row['size'] or stamp['mtime_ns'] != row['mtime_ns']:
                    continue
                remove_verified_fragment(path, {'file_identity': row['identity']}, stamp)
            except (OSError, ValueError):
                continue
            removed += 1
            freed += row['size']
        return {'removed': removed, 'bytes': freed, 'skipped': len(entries) - removed}

    def _cache_bytes(self):
        size = 0
        for candidate in self.data.glob('*'):
            if candidate.suffix.lower() not in ('.jpg', '.jpeg', '.png', '.webp'):
                continue
            try:
                info = candidate.lstat()
                if stat.S_ISREG(info.st_mode) and not getattr(info, 'st_file_attributes', 0) & 1024:
                    size += info.st_size
            except FileNotFoundError:
                continue
        return size

    def due(self):
        prefix = 'auto-' + time.strftime('%Y%m%d')
        return not any((self.data / 'backups').glob(prefix + '-*.zip'))

    def automatic(self):
        if not self.due():
            return None
        try:
            name = self.core.backup('auto-' + time.strftime('%Y%m%d'))
            self.verify(name)
        except Exception:
            self.schedule_error = True
            raise
        self.schedule_error = False
        return name

    def verify(self, name):
        if not isinstance(name, str) or Path(name).name != name or not name.endswith('.zip'):
            raise ValueError('备份名称无效')
        path = self.data / 'backups' / name
        proof = self._proof(path)
        try:
            self.core.validate_backup(name)
            if self._proof(path) != proof:
                raise ValueError('备份在校验期间发生变化，请重试')
        except Exception:
            self._record(name, proof, False)
            raise
        self._record(name, proof, True)

    def _record(self, name, proof, valid):
        receipt = {'name': name, 'proof': proof, 'verified_at': time.time(), 'valid': valid}
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(dir=self.data, delete=False, mode='w', encoding='utf-8') as output:
                temporary = Path(output.name)
                json.dump(receipt, output)
                output.flush()
                os.fsync(output.fileno())
            temporary.replace(self.receipt)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
