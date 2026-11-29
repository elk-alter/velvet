"""Online backup scheduling, verification receipts and capacity reporting."""

import json
import os
from pathlib import Path
import shutil
import stat
import tempfile
import time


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
                'free_bytes': usage.free, 'volume_bytes': usage.total, 'auto_schedule': 'daily'}

    @staticmethod
    def _proof(path):
        info = path.stat()
        return [info.st_size, info.st_mtime_ns, info.st_ino, info.st_dev]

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
