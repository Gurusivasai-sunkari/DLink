# Permanent and temporary toolkit files

No user-owned file was deleted. Only this toolkit's generated historical evidence was relocated.
No .gitignore or Git index was changed. FINAL-05C.3 also includes backend source/tests and owned
local-integration helpers; see its [exact inventory](FINAL-05C.3-REPORT.md).

| Class | Files | Handling |
|---|---|---|
| A — required permanent toolkit | `appservice.bicep`, `common.ps1`, `template-contract.ps1`, `preflight.ps1`, `deploy.ps1`, `verify.ps1`, `read-secrets.ps1`, `switch-backend.ps1`, `rollback.ps1`; three `*.example.*` templates; `README.md`, `production-readiness.md`, `configuration-inventory.json`, `CONFIGURATION.md`, `refresh-contracts.py`, `evidence/source-fingerprints.json` | Keep versionable, with placeholders only. Fingerprints and configuration inventory are machine-independent contract inputs, not local run logs. |
| B — useful permanent tests | All files under `tests/` | Keep dependency-free tests and explicit compiler runner. Compiled-template tests consume fresh external compiler output; no generated ARM fixture or compiler executable is committed. |
| C — optional reference documentation | `ARCHITECTURE.md`, `PORTABILITY-AUDIT.md`, `COST-CONTROLS.md`, `domain-setup.md`, `github-container-registry.md`, `migration-checklist.md`, `recovery-checklist.md`, `local-rehearsal.md`, `BOOTSTRAP-SAFETY-PLAN.md`, `REPOSITORY-HYGIENE.md`, `FINAL-REPORT.md` | Kept as requested operator/reference documentation; scripts do not require these documents to run. Reports contain sanitized facts and relative paths. |
| D — machine-specific generated evidence | Prior Git before/after, HEAD/branch snapshots, offline-test output, static-validation result and fingerprint-comparison result; new compiler logs, generated ARM, acquisition metadata and local reports | Relocated/generated in one dedicated external temporary `dlink-azure-hardening-*` directory. Its exact local path is returned in the session, not embedded in repository docs. Temporary reports may expire. |
| E — never commit | Real parameter/settings/secret files, secret-bearing exports or request bodies, tokens/transcripts/debug dumps, private user data, downloaded compiler executable and generated deployment artifacts | Real inputs stay outside checkout in an approved private location. No secret file or secret-bearing temporary ARM parameter file is produced. No compiler binary/global dependency or permanent PATH modification. |

The nine prior temporary evidence files contained repository-relative statuses, public commit IDs,
branch names and synthetic test summaries. No credential-shaped material was found. They were moved
to the external report's `previous-evidence/`, with byte hashes checked before and after relocation.
`evidence/source-fingerprints.json` contains relative source names and byte fingerprints; it remains
in the repository because `refresh-contracts.py` consumes it. The prior complete toolkit was also
snapshotted externally before hardening, preserving the historical report and test assertions.

Local compiler diagnostics can contain absolute source paths/usernames, and acquisition metadata
contains temporary machine paths. Keep these reports external and review/redact before sharing.
The permanent final report records public compiler version/digest and summarized results only.

Future local checks should write their output to a dedicated external temporary report directory.
The permanent `FINAL-05C.3-REPORT.md` records sanitized conclusions. Its disposable Docker evidence,
source snapshots, image metadata, fingerprints and test logs remain outside the checkout.
`tests/run-compiler-checks.ps1` enforces temporary output placement. The default test runner removes
only its own checked `.work-*` child directory. A failed/forcibly killed process can leave temporary
test files; inspect ownership before any manual cleanup. Root .gitignore remains untouched.
