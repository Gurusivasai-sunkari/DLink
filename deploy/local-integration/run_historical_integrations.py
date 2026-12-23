"""Run the four historical opt-in regressions on separate owned PostgreSQL + Redis."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile
from isolated_validation import ROOT, clean_environment, snapshot
from owned_stack import OwnedStack


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--report-directory',required=True)
    args=parser.parse_args()
    report=Path(args.report_directory).resolve()
    if not report.is_relative_to(Path(tempfile.gettempdir()).resolve()) or report.exists():
        raise RuntimeError('A fresh external temporary directory is required.')
    report.mkdir(parents=True)
    source=snapshot(report/'snapshot')
    with OwnedStack(report) as stack:
        redis=stack.start('historical-redis','redis:7.4-alpine',{},port=6379)
        redis_port=stack.address(redis,6379)
        stack.assert_owner(redis)
        stack.command('exec',redis,'redis-cli','ping')
        pg=stack.require_database()
        # The exact container IDs/nonce labels and random loopback bindings were checked above.
        env={**clean_environment(),'PYTHONPATH':str(source/'backend'),
             'DLINK_TEST_POSTGRES_URL':pg.replace('postgresql://','postgresql+psycopg://',1),
             'DLINK_TEST_REDIS_URL':f'redis://127.0.0.1:{redis_port}/0'}
        with (report/'historical-tests.txt').open('w',encoding='utf-8') as log:
            result=subprocess.run([str(ROOT/'backend/.venv/Scripts/python.exe'),'-m','pytest','-p','anyio.pytest_plugin',
                '--basetemp',str(report/'pytest-temp'),'-q',
                'tests/test_migration_integrity.py','tests/test_live_postgres_redis_integration.py'],
                cwd=source/'backend',env=env,stdout=log,stderr=subprocess.STDOUT)
        summary={'exitCode':result.returncode,'redisScope':'historical regression only','primaryArchitecture':'Redis disabled'}
        (report/'summary.json').write_text(json.dumps(summary))
        print(json.dumps(summary))
        return result.returncode


if __name__=='__main__': raise SystemExit(main())
