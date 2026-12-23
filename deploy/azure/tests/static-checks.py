"""Small read-only checks over the new toolkit. Does not import application modules."""
import ast
import json
import re
from pathlib import Path

root = Path(__file__).resolve().parents[1]
checks = {'jsonFiles': 0, 'pythonFiles': 0, 'markdownLinks': 0, 'textFiles': 0}
failures = []
credential_patterns = [r'gh[pousr]_[A-Za-z0-9]{30,}', r'github_pat_[A-Za-z0-9_]{40,}',
                       r'AKIA[A-Z0-9]{16}', r'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',
                       r'AccountKey=[A-Za-z0-9+/]{40,}']
for path in sorted(root.rglob('*')):
    if not path.is_file() or '.work-' in path.as_posix():
        continue
    if path.suffix not in {'.md', '.json', '.txt', '.ps1', '.py', '.bicep'}:
        failures.append(f'Unexpected artifact type: {path.relative_to(root)}')
        continue
    text = path.read_text(encoding='utf-8-sig')
    checks['textFiles'] += 1
    if any(line.rstrip() != line for line in text.splitlines()):
        failures.append(f'Trailing whitespace: {path.relative_to(root)}')
    for pattern in credential_patterns:
        if re.search(pattern, text):
            failures.append(f'Credential-shaped material: {path.relative_to(root)}')
    if path.suffix == '.json':
        json.loads(text)
        checks['jsonFiles'] += 1
    if path.suffix == '.py':
        ast.parse(text)
        checks['pythonFiles'] += 1
    if path.suffix == '.md':
        for link in re.findall(r'\]\(([^)]+)\)', text):
            if '://' in link or link.startswith('#'):
                continue
            if not (path.parent / link.split('#')[0]).exists():
                failures.append(f'Missing local link {link}: {path.relative_to(root)}')
            checks['markdownLinks'] += 1
print(json.dumps({'checks': checks, 'failures': failures,
                  'credentialScanScope': 'Known credential/private-key patterns in toolkit text only; not a proof that arbitrary text cannot be a credential.'}, indent=2))
raise SystemExit(bool(failures))
