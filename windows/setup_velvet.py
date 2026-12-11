"""Windows installation entry point for the extracted Velvet delivery ZIP."""

import argparse
import os
import shutil
import sqlite3
import subprocess
import sys
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def pick_path(prompt, default):
    choice = input(f'{prompt} [{default}]\n> ').strip().strip('"')
    return Path(choice or default).expanduser().resolve()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', nargs='?', choices=['install', 'rollback'], default='install')
    parser.add_argument('--home', type=Path, default=Path(os.environ.get('LOCALAPPDATA', '.')) / 'Velvet')
    parser.add_argument('--data', type=Path)
    parser.add_argument('--previous-program', type=Path)
    parser.add_argument('--wheelhouse', type=Path)
    parser.add_argument('--port', type=int)
    parser.add_argument('--confirm-rollback', action='store_true')
    parser.add_argument('--open', action='store_true')
    parser.add_argument('--yes', action='store_true')
    arguments = parser.parse_args()
    if os.name != 'nt' or sys.version_info < (3, 10):
        parser.exit(1, 'Velvet Setup requires Windows and Python 3.10 or newer.\n')
    from velvet import windows_delivery as delivery
    home = arguments.home.expanduser().resolve()
    interactive = not arguments.yes
    try:
        if arguments.action == 'rollback':
            prompt = '切回上一次程序及资料目录，当前数据副本会保留。确认回滚？[y/N] '
            if not arguments.confirm_rollback and (not interactive or input(prompt).lower() != 'y'):
                return
            url = delivery.rollback(home)
        else:
            installed = delivery.active(home)['current']
            default_data = Path(installed['data']) if installed else home / 'data'
            data = arguments.data or default_data
            previous = arguments.previous_program
            port = arguments.port if arguments.port is not None else (installed['port'] if installed else 8765)
            if interactive:
                print(f'Velvet {delivery.version(ROOT)}   Windows 安装\n程序位置 {home}')
                if not arguments.data and not installed:
                    data = pick_path('新建数据目录，或选择原 Velvet 数据目录', default_data)
                if not arguments.port and not installed:
                    value = input(f'本机服务端口 [{port}] ').strip()
                    port = int(value) if value else port
                if not previous and not installed and (data / 'library.db').is_file():
                    source = input('旧程序目录，可留空自动识别同级程序\n> ').strip().strip('"')
                    previous = Path(source) if source else None
                missing = [tool for tool in ('ffmpeg', 'ffprobe') if not shutil.which(tool)]
                if missing:
                    print('缺少 ' + '、'.join(missing) + '。扫描仍可使用，媒体探测和截图需要 FFmpeg。')
                print(f'数据位置 {data}\n升级会安全停止原服务，并在独立副本上运行迁移。')
                if input('继续安装？[y/N] ').lower() != 'y':
                    return
            if not 1 <= port <= 65535:
                raise ValueError('请选择 1–65535 的端口')
            url = delivery.install(ROOT, home, data.expanduser().resolve(), port,
                                   previous_program=previous.expanduser().resolve() if previous else None,
                                   wheelhouse=arguments.wheelhouse.resolve() if arguments.wheelhouse else None)
            print(f'日常使用请打开 {home / "Velvet.cmd"}')
        print(f'Velvet 已就绪 {url}')
        if interactive or arguments.open:
            webbrowser.open(url)
    except (OSError, RuntimeError, ValueError, sqlite3.Error, subprocess.SubprocessError) as error:
        parser.exit(1, str(error) + '\n请检查所选目录、依赖安装和 service.stderr.log。\n')


if __name__ == '__main__':
    main()
