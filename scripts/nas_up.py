"""Check local bind sources before starting Velvet with Docker Compose."""
import argparse
import json
from pathlib import Path
import subprocess
import sys


def checked_mounts(config):
    mounts = {mount.get('target'): mount for mount in config['services']['velvet']['volumes']}
    locations = []
    for target, variable in (('/media', 'MEDIA_PATH'), ('/var/lib/velvet', 'DATA_PATH')):
        mount = mounts.get(target, {})
        source = mount.get('source')
        if mount.get('type') != 'bind' or not source:
            raise ValueError(f'{variable} 必须是宿主机上的绑定目录')
        path = Path(source)
        if not path.is_absolute() or not path.is_dir():
            raise ValueError(f'{variable} 必须指向一个已存在并可访问的宿主机目录')
        locations.append(path.resolve(strict=True))
    media, data = locations
    if media.is_relative_to(data) or data.is_relative_to(media):
        raise ValueError('媒体与运行数据必须使用独立目录')


def main(argv=None):
    parser = argparse.ArgumentParser(description='先核对 Velvet 的挂载目录，再启动 Docker Compose。')
    parser.add_argument('--project-dir', type=Path, default=Path(__file__).resolve().parents[1],
                        help='包含 compose.yaml 和 .env 的本机目录')
    parser.add_argument('--project-name', help='Compose 项目名')
    parser.add_argument('--check', action='store_true', help='核对配置和目录后退出')
    args = parser.parse_args(argv)
    project = args.project_dir.resolve()
    compose_file = project / 'compose.yaml'
    if not compose_file.is_file():
        parser.error('项目目录缺少 compose.yaml')
    command = ['docker', 'compose', '-f', str(compose_file)]
    if args.project_name:
        command += ['-p', args.project_name]
    try:
        # The rendered config includes credentials. Read it in memory.
        rendered = subprocess.run(command + ['config', '--format', 'json'], cwd=project,
                                  stdout=subprocess.PIPE, check=True)
        checked_mounts(json.loads(rendered.stdout))
    except subprocess.CalledProcessError:
        print('Compose 配置无效，请核对 .env 和 Docker Compose。', file=sys.stderr)
        return 1
    except (KeyError, TypeError, ValueError, OSError) as exc:
        print(f'挂载预检失败：{exc}', file=sys.stderr)
        return 1
    print('媒体和数据目录检查通过。', flush=True)
    if args.check:
        return 0
    try:
        return subprocess.run(command + ['up', '-d', '--build'], cwd=project).returncode
    except OSError as exc:
        print(f'无法启动 Docker Compose：{exc}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
