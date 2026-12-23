"""Read source only; write contract evidence exclusively beside this file. No app imports."""
import argparse
import ast
import hashlib
import json
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SECRET = {'database_url', 'jwt_secret', 's3_access_key_id', 's3_secret_access_key',
          'super_admin_initial_password', 'redis_url'}
PERF = {'db_pool_size', 'db_max_overflow', 'image_processing_concurrency',
        'image_processing_max_queue', 'image_processing_acquire_timeout_seconds',
        'socketio_max_connections', 'auth_revalidate_interval_seconds',
        'media_max_daily_uploads', 'media_max_user_bytes', 'redis_connect_timeout_seconds',
        'redis_operation_timeout_seconds'}
OPTIONAL = {'allowed_email_domain', 'video_stream_provider', 'video_stream_enabled',
            'redis_enabled', 'redis_key_prefix', 'realtime_manager', 'rate_limit_backend',
            'multi_instance_mode', 'super_admin_reg_no', 'super_admin_email', 's3_bucket_name'}
ENVIRONMENT = {'port', 'environment', 'frontend_url', 'trust_proxy_headers', 'trusted_proxy_hops', 'trusted_proxy_cidrs',
               's3_endpoint_url', 's3_region', 's3_public_bucket_name', 's3_private_bucket_name', 's3_public_url'}

def inventory():
    tree = ast.parse((ROOT / 'backend/app/core/config.py').read_text(encoding='utf-8-sig'))
    settings = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == 'Settings')
    result = []
    for node in settings.body:
        if not isinstance(node, ast.AnnAssign) or not isinstance(node.target, ast.Name):
            continue
        name = node.target.id
        if name == 'model_config':
            continue
        category = ('F' if name == 'direct_url' else 'B' if name in SECRET else
                    'D' if name in PERF else 'E' if name in OPTIONAL else
                    'C' if name in ENVIRONMENT else 'A')
        result.append({'name': name.upper(), 'category': category,
                       'type': ast.unparse(node.annotation), 'sourceLine': node.lineno,
                       'default': '[REDACTED/NOT READ]' if name in SECRET or name == 'direct_url'
                       else ast.literal_eval(node.value)})
    return result

def fingerprints():
    paths = list((ROOT / 'backend/app').rglob('*.py')) + [
        ROOT / p for p in ('backend/Dockerfile', 'backend/alembic/env.py',
                          'backend/alembic.ini', 'backend/requirements.lock',
                          'frontend/src/services/api.ts', 'frontend/src/services/realtime.ts',
                          'frontend/src/features/auth/mockAuth.ts',
                          'frontend/src/components/GoogleSignInButton.tsx',
                          'frontend/src/components/PostCard.tsx')]
    return {p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(paths) if p.is_file()}

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--refresh', action='store_true', help='Replace audited baseline only after reviewing changed contracts.')
    args = parser.parse_args()
    path = HERE / 'evidence/source-fingerprints.json'
    current = fingerprints()
    if path.exists() and not args.refresh:
        previous = json.loads(path.read_text(encoding='utf-8'))
        changed = sorted(p for p in previous.keys() | current.keys() if previous.get(p) != current.get(p))
        print(json.dumps({'contractFilesChanged': changed, 'matches': not changed}, indent=2))
        raise SystemExit(bool(changed))
    path.write_text(json.dumps(current, indent=2) + '\n', encoding='utf-8')
    data = inventory()
    (HERE / 'configuration-inventory.json').write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
    lines = ['# Configuration inventory', '',
             'Generated from Settings declarations without importing the application or reading environment files.',
             'A permanent; B secret; C hosting environment; D performance; E optional; F migration only; G local only.',
             'Source defaults describe code, not approved production values. Names are case-sensitive in toolkit input.', '',
             '| Name | Category | Type | Source default |', '|---|---|---|---|']
    for row in data:
        lines.append(f"| {row['name']} | {row['category']} | {row['type']} | `{row['default']}` |")
    lines += ['', 'Additional Docker-only D settings: `UVICORN_LIMIT_CONCURRENCY`, `UVICORN_BACKLOG`.',
              'Azure-only C settings: `WEBSITES_PORT`, `WEBSITES_CONTAINER_START_TIME_LIMIT`,',
              '`WEBSITES_ENABLE_APP_SERVICE_STORAGE`, `WEBSITE_WARMUP_PATH`, `WEBSITE_WARMUP_STATUSES`,',
              '`DOCKER_REGISTRY_SERVER_URL`, `DOCKER_REGISTRY_SERVER_USERNAME`, `DOCKER_REGISTRY_SERVER_PASSWORD` (last two are B).',
              'Frontend G/local: Vite development server and `VITE_ENABLE_DEMO_MODE`; never enable demo mode in production.',
              'Frontend C/build: `VITE_API_URL`, `VITE_GOOGLE_CLIENT_ID`, `VITE_MEDIA_HOSTS`; D/build: `VITE_API_TIMEOUT_MS`.',
              'No runtime DIRECT_URL or bootstrap credentials are accepted. S3_BUCKET_NAME legacy fallback is excluded.',
              'Redis-only settings are inventory items, not requirements for this Redis-disabled deployment.']
    (HERE / 'CONFIGURATION.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print(f'Recorded {len(current)} fingerprints and {len(data)} Settings fields.')
