"""Browser acceptance for disk backlog organization, using temporary synthetic media."""
from pathlib import Path
from check_auto_archive_browser import ArchiveTests, run_browser


def main():
    fixture=ArchiveTests()
    fixture.setUp()
    try:
        group=fixture.source/'Example Series'
        group.mkdir()
        for name in ('VIDEO2.mp4','VIDEO10.mp4'):
            (group/name).write_bytes(b'synthetic')
        fixture.app.INVENTORY.scan(fixture.device,hashing=True)
        run_browser(fixture,Path(__file__).with_suffix('.cjs'))
    finally:
        fixture.tearDown()


if __name__=='__main__':
    main()
