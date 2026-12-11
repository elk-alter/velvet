import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
execFileSync(
  existsSync('../.venv/Scripts/python.exe')
    ? '../.venv/Scripts/python.exe'
    : 'python',
  ['-X', 'utf8', '../scripts/frontend_bundle.py'],
  { stdio: 'inherit' },
)
