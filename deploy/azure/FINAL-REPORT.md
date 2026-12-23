# Historical FINAL-05C.2B evidence

The report below records the earlier toolkit-only phase. Its statements about automatic bootstrap,
42 settings and deferred backend correction are historical. Current implementation, 43-setting
inventory and execution evidence are in [FINAL-05C.3-REPORT.md](FINAL-05C.3-REPORT.md).

# FINAL-05C.2B — Azure toolkit hardening report

The toolkit is hardened and **COMPILER VERIFIED** locally. No Azure deployment or account query,
backend/frontend edit, Docker operation, application build/test suite or Git write command was run.
All repository edits remain under `deploy/azure/`, unstaged and uncommitted.

## Compiler and generated template — COMPILER VERIFIED

- Exact compiler: **Bicep CLI version 0.50.24 (5c5b830cbb)**; embedded generator version
  `0.50.24.23643`.
- Source: official [Azure Bicep v0.50.24 release](https://github.com/Azure/bicep/releases/tag/v0.50.24),
  standalone `bicep-win-x64.exe`, downloaded into a dedicated external temporary directory.
- SHA-256: `866f25afc761a77099ca560ce185f07954b588056a6d71b1e7bc973f60275f4f`,
  matched against the official GitHub release-asset digest before execution.
- Authenticode: **Valid**, signer **Microsoft Corporation**.
- Actual offline build and standalone lint: **passed, zero errors, zero warnings**, using
  `--no-restore`. The initial template also compiled cleanly; no genuine compiler defect was found.
  Enforced settings were factored into a named variable to make the generated contract inspectable.
- Compiler/ARM/diagnostic files remain temporary; no global install, Azure CLI install or permanent
  PATH change. The generated artifact and current Bicep source hashes are tied to the compiler summary,
  and a permanent regression rejects stale or modified artifacts.

| Generated resource | Count | Audited configuration |
|---|---:|---|
| Microsoft.Web/serverfarms, API 2025-03-01 | 1 | Linux/reserved, Basic B2 only, capacity 1, per-site/elastic scale disabled |
| Microsoft.Web/sites, API 2025-03-01 | 1 | Classic DOCKER image parameter, Always On, HTTPS-only, TLS/SCM TLS 1.2, FTP disabled |

Actual ARM audit also verifies PORT and WEBSITES_PORT are 8080; readiness/warmup uses
`/api/health/ready`; Redis/multi-instance remain disabled; manager/rate limiter remain memory;
runtimeSettings is a secureObject without a default; outputs are only generated hostname and app ID.
There is no startup-command override, migration, nested extra resource or additional service.
All 11 generated parameters match the exact list used by deploy.ps1.

The selected APIs and classic/sidecar distinction were rechecked in official
[site](https://learn.microsoft.com/en-us/azure/templates/microsoft.web/2025-03-01/sites),
[plan](https://learn.microsoft.com/en-us/azure/templates/microsoft.web/2025-03-01/serverfarms) and
[container-model](https://learn.microsoft.com/en-us/azure/app-service/configure-sidecar) documentation.
Linux WebSockets need no Windows-only enable flag, as documented in the
[Linux FAQ](https://learn.microsoft.com/en-us/troubleshoot/azure/app-service/faqs-app-service-linux-new).
Compiler acceptance does not establish Azure capacity, offer eligibility or runtime behavior.

## Deployment safety defects and corrections — IMPLEMENTED / MOCK VERIFIED

| Finding | Correction and evidence |
|---|---|
| Local validation, authorization, compiler and online-preflight failures occurred before secret cleanup; offline return also bypassed cleanup. | An outer finally covers each deploy/preflight body. The six reserved inputs are cleared after success, failure, offline return and cooperative cancellation. |
| A partially constructed secret map could survive validation failure; request initialization failures could escape sanitization. | Partial maps are cleared, temporary references released and HTTP setup moved inside exception/disposal handling. |
| Native invocation exceptions could escape the native-exit-code wrapper. | Exit failures and thrown launch/parse failures now use fixed diagnostics; regression checks no synthetic secret appears. |
| ARM redirects and diagnostic capture needed explicit protection. | HttpClient redirects disabled; server-side deployment debug detail explicitly none; debug/verbose secret execution refused. No request body or secret parameter file is emitted. |
| Generated resource/settings/parameter drift was not checked in Execute. | Actual compiler output is audited before any online target query, with strict top-level/resource/property/parameter/output contracts and final settings precedence. Unknown emitter shapes fail closed for review. |
| PowerShell JSON array scalars could become property maps. | Scalars are preserved before object conversion; actual ARM allowedValues and mixed-array regression pass. |
| Resource group was not repeated in the Execute authorization arguments. | AuthorizedResourceGroup must match the reviewed JSON target, alongside subscription/environment; tenant is validated by account and token contracts. |
| Image validation permitted malformed empty path segments; planner validators differed. | One immutable GHCR digest validator is shared by preflight, switching and rollback. |
| Empty mocked health object evaluated false and could reach the network branch without Online. | Mock mode is selected by the explicit fixture-path input; missing responses fail locally. A permanent test blocks the network boundary. |
| Interactive input cancellation could leave partial process values. | read-secrets.ps1 wraps secure input, validation, BSTR disposal and partial-input cleanup; no secret output. |

The six owned process inputs are DATABASE_URL, JWT_SECRET, S3_ACCESS_KEY_ID,
S3_SECRET_ACCESS_KEY, DOCKER_REGISTRY_SERVER_USERNAME and DOCKER_REGISTRY_SERVER_PASSWORD,
each prefixed DLINK_. Other process variables, including other DLINK_ names, are preserved.
Successful checked preflight consumes these inputs; re-inject before deployment.
Cleanup was verified after failed preflight, missing file/secret, wrong environment/resource group/
tenant, missing compiler, compiler failure, remote canceled/failed state, offline return and success.
An actual in-process PowerShell pipeline Stop during mocked polling also ran cleanup.

Ownership begins when the entrypoint body starts. Parameter-binding failure before execution,
forced host/process termination, transcripts/debuggers and immutable .NET string copies cannot be
given a universal cleanup/erasure guarantee. Use a dedicated private session and close it afterward.
Secure parameters suppress normal deployment-history values; Microsoft documents debug logging as
an exception. See [secure parameter caveats](https://learn.microsoft.com/en-us/azure/azure-resource-manager/templates/data-types#secure-strings-and-objects).
Restrict Azure RBAC: authorized app-settings readers can still retrieve deployed secrets.

## Bootstrap investigation — SOURCE VERIFIED / REQUIRES BACKEND CORRECTION

[BOOTSTRAP-SAFETY-PLAN.md](BOOTSTRAP-SAFETY-PLAN.md) specifies the separate backend phase.
Current lifespan always calls bootstrap when a DB factory exists. An empty DB receives a privileged
account; a generated password is printed. Any existing SUPER_ADMIN causes an immediate return,
preserving it even if suspended. There is no current disable flag or guaranteed write-free startup.
The existing-admin attestation remains mandatory and is not proof against a later account removal.

Only test_phase2_audit.py directly calls bootstrap in the inspected tests: two explicit calls and
an idempotence assertion, not an automatic-lifespan creation assertion. Several TestClient contexts
reach lifespan; their independent session factory must be isolated in future backend tests.
The plan covers explicit CLI provisioning, production automatic bootstrap disabled by default,
no password logging, no ordinary-account promotion, preservation of existing accounts, empty DB
behavior, secure confirmation, atomic user/audit writes, concurrency protection and authentication
compatibility. No proposed backend setting or correction was implemented.

## Portability and replacement — SOURCE VERIFIED / MOCK VERIFIED

The existing [portability/ownership matrices](PORTABILITY-AUDIT.md),
[configuration inventory](CONFIGURATION.md), [domain guide](domain-setup.md),
[migration checklist](migration-checklist.md) and [recovery guide](recovery-checklist.md) remain applicable.
External Neon records/R2 objects stay in place; preserve intentional JWT configuration and frontend
origin when continuity is required. Generated-host replacements require the appropriate frontend
API build value; stable custom hosts can retain it after manual binding/TLS/routing work.

Switch and rollback scripts remain plan-only, with no execution/DNS/deletion/rotation/schema switch.
Drain HTTP/uploads/message acknowledgements, disconnect WebSockets, fence every source route
(including old generated hosts and stale clients), then permit one authoritative process to serve.
Reconnect and reconcile persisted history. DNS changes are not a fence; no zero-downtime guarantee
or active-active independent Socket.IO operation is claimed.

Future execution requires valid configuration, six attestations, immutable compatible digest,
approved FINAL-05C.1 settings, explicit Execute/subscription/environment/resource group, secure
session, verified compiler output, and matching tenant. Optional BicepPath uses a trusted temporary
compiler without PATH changes. No performance placeholders or checks were weakened.

## Repository hygiene and inventory — IMPLEMENTED

There are **38 permanent toolkit files**. Full A–E classification is in
[REPOSITORY-HYGIENE.md](REPOSITORY-HYGIENE.md).

- Operational/source inputs: Bicep, common/template-contract/preflight/deploy/verify/read-secrets/
  switch/rollback PowerShell, three placeholder templates, configuration inventory/docs and
  source-refresh tool.
- Permanent tests: all nine files under tests, including compiler runner, actual-ARM contract tests,
  original regression groups, hardening tests, external-boundary mocks and static checker.
- Reference/operator documents: README, architecture, portability, costs, readiness, registry,
  domains, migration/recovery/rehearsal, bootstrap specification, hygiene and this report.
- Preserved contract evidence: evidence/source-fingerprints.json, using repository-relative names.
- Nine historical machine-specific evidence files moved to the external report's previous-evidence/
  directory with matching byte hashes. The prior complete toolkit was snapshotted externally first.
  No user-owned file was deleted. Actual compiler/ARM/logs and this run's evidence are external.
- Real configs/secrets, tokens, debug dumps, compiler executables and generated deployment artifacts
  must never be committed. No root .gitignore or existing environment file was changed.

The temporary report location is provided in the session rather than stored with machine usernames
in repository docs. Local reports can expire and need review before sharing.

## Offline regression — MOCK VERIFIED / COMPILER VERIFIED

**84 passed, 0 failed:** all 40 original named tests retained, plus 44 new cases.
Coverage includes compiled inventory/B2 count/secure parameters, stale artifacts, extra services,
wrong port/instances/image/startup overrides, unsafe outputs/union order, environment and tenant
gates, bootstrap evidence, cleanup/cancellation, collision refusal, plan-only behavior and the empty
mocked-health network escape. Execution tests mock compiler/online boundaries; separate tests
exercise actual compiler output and its real guard. No production credentials were used.

PowerShell AST, JSON/Python syntax, local document links, whitespace and known credential-pattern
checks passed. These are lightweight toolkit checks, not application suites or proof against every
possible credential string. Initial guard integration exposed JSON scalar handling and a map count
key collision; both were corrected and the complete suite rerun. Original template build/lint had
no diagnostics. Windows PowerShell 5.1 tests use only a child-process execution-policy override.
No machine-wide configuration or dependency was installed.

## Git and concurrent work — SOURCE VERIFIED

Branch remains main; HEAD remains f25f313ea2dd85ccc3f53875f139b5e440211c94; index remains empty.
The toolkit remains an untracked directory. No staging/commit/push/reset/checkout/stash/branch write
was used. Exact before/after status and tracked-file hashes are in the external report.

Relative to the previous phase's source baseline, concurrent changes were observed in
backend/app/api/routes/communities.py and backend/app/api/routes/posts.py. Static review found
feed/community batch-loading/serialization work rather than a deployment configuration change.
New concurrent test files test_final05c1_cpu_optimization.py and test_final05c1_scheduling.py were
also observed outside the toolkit. All were preserved. Startup/config/Docker contracts were read
only. The 63-file baseline was refreshed after source review; its final comparison matched.
This is point-in-time evidence, not a freeze of Antigravity's future edits.

## Remaining gates

| Classification | Exact remaining work |
|---|---|
| REQUIRES BACKEND CORRECTION | Implement/review the bootstrap specification for production automatic-bootstrap removal and no password logging. Fresh-DB/write-free startup remains blocked today. |
| REQUIRES LOCAL REHEARSAL | Finish FINAL-05C.1, approve its actual tuning values, then run the isolated A/B PostgreSQL/S3/proxy rehearsal and verify persistent writes/media/auth/reconnect/rollback. |
| REQUIRES AZURE VERIFICATION | Authorized Azure CLI/account/tenant/RBAC setup, RG/provider/SKU/quota/capacity and credit review; private GHCR pull; service-side ARM acceptance; proxy/IP trust, WebSockets, health/CORS/OAuth/R2/TLS and shutdown behavior. |
| REQUIRES AZURE VERIFICATION | Deliberately arrange ingress restrictions, source fencing, maintenance/drain, custom-domain ownership/bindings and rollback/cost retirement. Default web-app creation is public. |
| IMPLEMENTED | Offline defaults, explicit target/authorization gates, secure injection/cleanup, strict template audit, compatible-digest plan-only replacement/rollback and operator documentation. |

Actual build/lint and generated-template audit are complete. Compiler availability is no longer
the blocker. Performance approval, bootstrap correction/safe existing-admin conditions, local rehearsal
and authorized Azure runtime checks remain. All future cloud commands in README remain NOT EXECUTED.
