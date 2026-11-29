import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch

from scripts import nas_up


class NASLaunchTest(unittest.TestCase):
    def test_missing_bind_source_prevents_compose_start(self):
        import json
        from subprocess import CompletedProcess

        with tempfile.TemporaryDirectory() as temp:
            project = Path(temp).resolve()
            (project / 'compose.yaml').touch()
            data = project / 'data'
            data.mkdir()
            media = project / 'missing'
            mounts = [{'target': '/media', 'type': 'bind', 'source': str(media)},
                      {'target': '/var/lib/velvet', 'type': 'bind', 'source': str(data)}]
            config = {'services': {'velvet': {'volumes': mounts}}}
            completed = CompletedProcess([], 0, stdout=json.dumps(config).encode())
            with patch.object(nas_up.subprocess, 'run', return_value=completed) as run:
                self.assertEqual(nas_up.main(['--project-dir', str(project)]), 1)
                self.assertEqual(run.call_count, 1)
            self.assertFalse(media.exists())

    def test_existing_independent_directories_are_accepted(self):
        with tempfile.TemporaryDirectory() as temp:
            project = Path(temp).resolve()
            media, data = project / 'media', project / 'data'
            media.mkdir()
            data.mkdir()
            mounts = [{'target': '/media', 'type': 'bind', 'source': str(media)},
                      {'target': '/var/lib/velvet', 'type': 'bind', 'source': str(data)}]
            config = {'services': {'velvet': {'volumes': mounts}}}
            nas_up.checked_mounts(config)
            mounts[1]['source'] = str(media)
            with self.assertRaisesRegex(ValueError, '独立目录'):
                nas_up.checked_mounts(config)
