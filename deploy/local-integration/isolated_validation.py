"""Run local checks from an environment-file-free snapshot, never the developer checkout."""
from __future__ import annotations
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]


def clean_environment():
    allowed = {'PATH','SYSTEMROOT','WINDIR','COMSPEC','PATHEXT','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA',
               'PROGRAMDATA','PROGRAMFILES','PROGRAMFILES(X86)','HOMEDRIVE','HOMEPATH'}
    return {**{k:v for k,v in os.environ.items() if k.upper() in allowed},
            'ENVIRONMENT':'test', 'JWT_SECRET':'isolated-final05c3-secret-not-for-production-000000',
            'FRONTEND_URL':'http://localhost:5173', 'DATABASE_URL':'', 'DIRECT_URL':'',
            'REDIS_ENABLED':'false','REALTIME_MANAGER':'memory','RATE_LIMIT_BACKEND':'memory',
            'MEDIA_STORAGE_PROVIDER':'none','PYTHONDONTWRITEBYTECODE':'1',
            'AWS_EC2_METADATA_DISABLED':'true','NO_PROXY':'127.0.0.1,localhost',
            'PYTEST_DISABLE_PLUGIN_AUTOLOAD':'1'}


def snapshot(destination: Path, frontend=False):
    if destination.exists():
        raise RuntimeError('A fresh snapshot directory is required.')
    destination.mkdir(parents=True)
    for name in ('app','tests','alembic'):
        shutil.copytree(ROOT/'backend'/name,destination/'backend'/name,
                        ignore=shutil.ignore_patterns('__pycache__','*.pyc','.env*'))
    for name in ('Dockerfile','requirements.lock','alembic.ini','.dockerignore'):
        shutil.copy2(ROOT/'backend'/name,destination/'backend'/name)
    shutil.copytree(ROOT/'deploy/local-integration',destination/'deploy/local-integration',
                    ignore=shutil.ignore_patterns('__pycache__','*.pyc','.env*'))
    if frontend:
        shutil.copytree(ROOT/'frontend',destination/'frontend',ignore=shutil.ignore_patterns(
            'node_modules','dist','.env*','*.tsbuildinfo','.git'))
        shutil.copytree(ROOT/'frontend/node_modules',destination/'frontend/node_modules')
    return destination


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--report-directory',required=True)
    parser.add_argument('--frontend',action='store_true')
    parser.add_argument('--frontend-only',action='store_true')
    parser.add_argument('tests',nargs='*')
    args=parser.parse_args()
    report=Path(args.report_directory).resolve()
    if not report.is_relative_to(Path(tempfile.gettempdir()).resolve()) or report.exists():
        raise RuntimeError('Reports must use a fresh external temporary directory.')
    report.mkdir(parents=True)
    source=snapshot(report/'snapshot',args.frontend or args.frontend_only)
    env=clean_environment()
    env['PYTHONPATH']=str(source/'backend')
    python=ROOT/'backend/.venv/Scripts/python.exe'
    command=[str(python),'-m','pytest','-p','anyio.pytest_plugin','--basetemp',str(report/'pytest-temp'),'-q',*(args.tests or ['tests'])]
    outcomes={}
    if not args.frontend_only:
        with (report/'backend-tests.txt').open('w',encoding='utf-8') as log:
            outcomes['backend']=subprocess.run(command,cwd=source/'backend',env=env,stdout=log,stderr=subprocess.STDOUT).returncode
        with (report/'pip-check.txt').open('w',encoding='utf-8') as log:
            outcomes['pipCheck']=subprocess.run([str(python),'-m','pip','check'],cwd=source/'backend',env=env,stdout=log,stderr=subprocess.STDOUT).returncode
    if args.frontend or args.frontend_only:
        front=source/'frontend'
        env.update(VITE_API_URL='https://api.synthetic.invalid',VITE_ENABLE_DEMO_MODE='false')
        checks={'frontendTests':['node','--test',*[str(p) for p in sorted((front/'tests').glob('*.test.cjs'))]],
                'typescript':['node','node_modules/typescript/bin/tsc','-b'],
                'vite':['node','node_modules/vite/bin/vite.js','build']}
        for name,argv in checks.items():
            with (report/(name+'.txt')).open('w',encoding='utf-8') as log:
                outcomes[name]=subprocess.run(argv,cwd=front,env=env,stdout=log,stderr=subprocess.STDOUT).returncode
    outcomes['report']=str(report)
    (report/'validation.json').write_text(json.dumps(outcomes,indent=2))
    print(json.dumps(outcomes))
    return int(any(value!=0 for name,value in outcomes.items() if name!='report'))


if __name__=='__main__':
    raise SystemExit(main())
