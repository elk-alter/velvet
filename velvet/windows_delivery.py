"""Install a Windows program slot and switch to a separately migrated data directory."""

import json
import os
import re
import shutil
import socket
import sqlite3
import stat
import subprocess
import sys
import tempfile
import venv
from contextlib import closing
from pathlib import Path
from urllib.error import URLError
from uuid import uuid4

from service_control import LOCAL_HTTP, local_instance, stop

from .data_guard import DataGuard
from .frontend_assets import check as check_frontend
from .organization_preflight import no_links
from .restore_reconciliation import journal, metadata_only
from .video_ids import IMAGE_ID

DATABASES = ('library.db', 'builtin-scraper.db')
TOP_LEVEL_DATA = {'settings.json', 'tag_rules.json', 'gfriends-index.json', 'backup-verification.json'}
PRIVATE_DIRECTORIES = {'analysis': {'.jpg', '.png'}, 'actors': {'.jpg'}, 'backups': {'.zip'},
                       'restore-audits': {'.json'}, 'restore-plans': {'.json'}, 'lan': {'.dat'}}
PROGRAM_FILES = ('app.py', 'service_control.py', 'full_backup.py', 'VERSION', 'LICENSE',
                 'requirements.txt', 'requirements-lan.txt', 'requirements-vision.txt')


def version(program):
    value = (program / 'VERSION').read_text('utf-8-sig').strip()
    if not re.fullmatch(r'\d+\.\d+\.\d+(?:-[a-z]+\.\d+(?:\.\d+)?)?', value):
        raise ValueError('程序版本文件无效')
    return value


def active(home):
    try:
        return json.loads((home / 'active.json').read_text('utf-8'))
    except FileNotFoundError:
        return {'current': None, 'previous': None}


def activate(home, current, previous):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=home, delete=False) as output:
            temporary = Path(output.name)
            json.dump({'current': current, 'previous': previous}, output)
            output.flush()
            os.fsync(output.fileno())
        temporary.replace(home / 'active.json')
    finally:
        if temporary:
            temporary.unlink(missing_ok=True)


def data_files(data):
    for path in data.iterdir():
        if path.name in TOP_LEVEL_DATA or IMAGE_ID.fullmatch(path.name):
            yield no_links(path)
    for directory, suffixes in PRIVATE_DIRECTORIES.items():
        root = data / directory
        if not root.exists():
            continue
        no_links(root)
        pending = [root]
        while pending:
            with os.scandir(pending.pop()) as entries:
                for item in entries:
                    info = item.stat(follow_symlinks=False)
                    if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 1024:
                        raise ValueError('应用数据目录包含链接或挂载点，请先核对')
                    if stat.S_ISDIR(info.st_mode):
                        pending.append(item.path)
                    elif stat.S_ISREG(info.st_mode) and Path(item.name).suffix.lower() in suffixes:
                        yield Path(item.path)


def database(path):
    return closing(sqlite3.connect(no_links(path).as_uri() + '?mode=ro', uri=True))


def copy_data(source, target):
    with DataGuard(source):
        source = no_links(source)
        files = list(data_files(source))
        databases = [source / name for name in DATABASES if (source / name).is_file()]
        required = sum(path.stat().st_size for path in [*files, *databases])
        if shutil.disk_usage(target.parent).free < required + 128 * 1024**2:
            raise ValueError('空间不足，需预留一份应用数据及至少 128 MiB')
        target.mkdir()
        for path in databases:
            with database(path) as original, closing(sqlite3.connect(target / path.name)) as copy:
                original.backup(copy)
                if copy.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
                    raise ValueError('升级副本的数据库校验失败')
        for path in files:
            output = target / path.relative_to(source)
            output.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, output)


def instance(data):
    try:
        return local_instance(data)
    except (FileNotFoundError, URLError):
        return None


def verify_port(port):
    with socket.socket() as probe:
        if os.name == 'nt':
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            probe.bind(('127.0.0.1', port))
        except OSError as error:
            raise ValueError(f'端口 {port} 已被占用，请确认服务状态或选择其他端口') from error


def service(slot, action, *, browser=False):
    program, data = Path(slot['program']), Path(slot['data'])
    env = dict(os.environ, VELVET_SERVER='0', VELVET_BIND='127.0.0.1', PYTHONUTF8='1')
    env.pop('PYTHONPATH', None)
    command = [slot['python'], str(program / 'service_control.py'), action, '--data', str(data),
               '--port', str(slot['port'])]
    if browser:
        command.append('--open')
    subprocess.run(command, cwd=program, env=env, check=True, timeout=150)


def verify_frontend(program):
    """A legacy installer has neither artifact. A staged one must have both."""
    manifest = program / 'windows' / 'frontend.json'
    candidate = program / 'web' / 'candidate'
    if not manifest.exists() and not candidate.exists():
        return None
    if not manifest.is_file() or not (candidate / 'index.html').is_file():
        raise ValueError('安装包缺少前端清单或首页')
    files = {path.relative_to(candidate).as_posix(): path.read_bytes()
             for path in candidate.rglob('*') if path.is_file()}
    return check_frontend(json.loads(manifest.read_bytes()), files)


def verify_service(slot):
    url = local_instance(Path(slot['data']))['url']
    with LOCAL_HTTP.open(url + '/api/health', timeout=5) as response:
        health = json.load(response)
    with LOCAL_HTTP.open(url + '/', timeout=5) as response:
        head = response.read(4096)
        page_ready = response.headers.get_content_type() == 'text/html' and b'Velvet' in head
        if slot.get('frontend'):
            marker = f'name="velvet-build" content="{slot["frontend"]}"'.encode()
            page_ready = page_ready and marker in head
    if health.get('version') != slot['version'] or not page_ready or health.get('server_mode'):
        raise ValueError('新程序的健康检查或首页校验失败')
    return url


def install_program(source, program, wheelhouse):
    program.mkdir(parents=True)
    for name in PROGRAM_FILES:
        shutil.copy2(source / name, program / name)
    for folder in ('velvet', 'web', 'windows'):
        shutil.copytree(source / folder, program / folder, ignore=shutil.ignore_patterns('__pycache__'))
    venv.EnvBuilder(with_pip=True).create(program / 'venv')
    python = program / 'venv' / 'Scripts' / 'python.exe'
    pip = [str(python), '-m', 'pip', 'install', '--disable-pip-version-check', '--retries', '2', '--timeout', '20']
    if wheelhouse:
        pip.extend(['--no-index', '--find-links', str(wheelhouse)])
    subprocess.run(pip + ['-r', 'requirements.txt', '-r', 'requirements-lan.txt'], cwd=program, check=True, timeout=300)
    return str(python)


def install(source, home, data, port, *, previous_program=None, wheelhouse=None):
    app_version = version(source)
    frontend = verify_frontend(source)
    home.mkdir(parents=True, exist_ok=True)
    with DataGuard(home / 'installer'):
        installed = active(home)['current']
        if installed and data != Path(installed['data']):
            raise ValueError('升级必须使用当前安装的数据目录；换目录请新建独立安装')
        if data.is_relative_to(home / 'versions') or data.is_relative_to(source) or home.is_relative_to(data):
            raise ValueError('请选择与程序目录分离的数据目录')
        existing = (data / 'library.db').is_file()
        if data.exists() and not existing and any(data.iterdir()):
            raise ValueError('请选择空目录或已有 Velvet 数据目录')
        if previous_program and not existing:
            raise ValueError('升级旧程序需要关联已有 Velvet 数据目录')
        if not installed and existing and previous_program is None and (data.parent / 'app.py').is_file():
            previous_program = data.parent
        before = instance(data) if existing else None
        previous_port = before and int(before['url'].rsplit(':', 1)[1]) or port
        previous = installed
        if not previous and previous_program:
            previous = {'program': str(previous_program), 'data': str(data), 'python': sys.executable,
                        'version': version(previous_program), 'port': previous_port}
            if not (previous_program / 'service_control.py').is_file():
                raise ValueError('旧程序目录缺少服务控制入口')
        if before and previous is None:
            raise ValueError('请先填写旧程序目录，便于升级失败后恢复原服务')
        slot_id = f'{app_version}-{uuid4().hex[:8]}'
        program = home / 'versions' / slot_id
        python = install_program(source, program, wheelhouse)
        if verify_frontend(program) != frontend:
            raise ValueError('安装后的前端构建号与原包不一致')
        target = data.with_name(f'velvet-data-{slot_id}') if existing else data
        slot = {'program': str(program), 'data': str(target), 'python': python, 'version': app_version, 'port': port}
        if frontend:
            slot['frontend'] = frontend
        if before:
            stop(data, 60)
        starting = False
        try:
            verify_port(port)
            if existing:
                copy_data(data, target)
            starting = True
            service(slot, 'start')
            url = verify_service(slot)
            for name in ('Velvet.cmd', 'Control-Velvet.ps1'):
                launcher = home / name
                staged = launcher.with_suffix(launcher.suffix + '.new')
                shutil.copy2(source / 'windows' / name, staged)
                staged.replace(launcher)
            activate(home, slot, previous)
        except (OSError, RuntimeError, ValueError, sqlite3.Error, subprocess.SubprocessError):
            if starting and instance(target):
                stop(target, 60)
            if before:
                service(previous, 'start')
            raise
        return url


def rollback(home):
    with DataGuard(home / 'installer'):
        state = active(home)
        current, previous = state['current'], state['previous']
        if not current or not previous:
            raise ValueError('没有可回滚的安装版本')
        now, old = Path(current['data']), Path(previous['data'])
        if previous.get('frontend') and verify_frontend(Path(previous['program'])) != previous['frontend']:
            raise ValueError('回退目标的前端构建号与安装记录不一致')
        if not all((folder / 'library.db').is_file() for folder in (now, old)):
            raise ValueError('当前或回退资料目录缺少数据库，已取消回退')
        running = instance(now)
        if running:
            stop(now, 60)
        starting = False
        try:
            with DataGuard(now), DataGuard(old), database(now / 'library.db') as latest, database(old / 'library.db') as saved:
                if not (metadata_only(latest) and metadata_only(saved)) and journal(latest) != journal(saved):
                    raise ValueError('升级后文件整理记录发生变化，请先完成文件对账')
            verify_port(previous['port'])
            starting = True
            service(previous, 'start')
            url = verify_service(previous)
            activate(home, previous, current)
        except (OSError, RuntimeError, ValueError, sqlite3.Error, subprocess.SubprocessError):
            if starting and instance(old):
                stop(old, 60)
            if running:
                service(current, 'start')
            raise
        return url
