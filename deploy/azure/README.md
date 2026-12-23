# DLink Azure backend toolkit

This prepares a deployment; it has not deployed anything. All commands below that contact Azure,
publish images or change routing are **NOT EXECUTED** and require a later authorized session.
Use PowerShell 5.1 or newer. This toolkit changes no application code and runs no migrations.

Start with [production readiness](production-readiness.md). FINAL-05C.3 removes automatic startup
provisioning. An empty compatible database may be ready without an administrator. Before opening
traffic, an authorized operator must confirm a usable administrator or follow the separate
[explicit provisioning procedure](BOOTSTRAP-SAFETY-PLAN.md). Deployment and health checks never provision.
FINAL-05C.1 is reported complete. The examples now use its measured local pool candidates:
`DB_POOL_SIZE=3` and `DB_MAX_OVERFLOW=5`. These remain configurable and are not cloud-verified capacity.
The isolated rehearsal envelope is one authoritative instance, one Uvicorn worker, 2 vCPU,
3584 MiB RAM and port 8080, with Redis disabled and memory realtime/rate limiting. Other unresolved
performance fields still require reviewed values; do not guess them or waive validation to proceed.
Forwarded-header rate limiting also requires explicit `TRUSTED_PROXY_CIDRS` for the immediate ingress
peer and the verified `TRUSTED_PROXY_HOPS`. Azure's actual chain remains unverified; never use `/0`.

## Prepare local inputs

Keep real files outside the checkout, in a private user directory. The examples intentionally fail
preflight. Replace placeholders with approved nonsecret values; set attestations true only after
the corresponding checks. `subscriptionId` and `tenantId` must be the destination, never a remembered default.

```powershell
$configDirectory = Join-Path $env:LOCALAPPDATA 'DLinkAzure'
New-Item -ItemType Directory -Path $configDirectory -Force
Copy-Item -LiteralPath .\deploy\azure\parameters.example.json -Destination (Join-Path $configDirectory 'parameters.json')
Copy-Item -LiteralPath .\deploy\azure\runtime-settings.example.json -Destination (Join-Path $configDirectory 'settings.json')
$parametersPath = Join-Path $configDirectory 'parameters.json'
$settingsPath = Join-Path $configDirectory 'settings.json'
.\deploy\azure\preflight.ps1 -ParametersPath $parametersPath -SettingsPath $settingsPath
.\deploy\azure\deploy.ps1 -ParametersPath $parametersPath -SettingsPath $settingsPath
```

Both scripts above are offline by default. Missing Azure CLI/Bicep is reported offline and blocks
execution later. Deploy also accepts `-BicepPath` for an already verified temporary standalone compiler.
These scripts do not install dependencies or log in.
The resource group must exist already. Bicep is resource-group scoped; `resourceGroup` is selected
by the script rather than declared as a Bicep resource.

## Secure injection for a future authorized deployment

Use a private interactive PowerShell session without transcription, debugger, tracing, screen
recording or terminal capture. If organizational policy forces transcripts/recording, **stop** and
use an approved secure deployment runner instead. `SecureSessionConfirmed` is an operator assertion,
not a way to detect or disable recording. Never type a credential as a literal command.
Do not print environment variables, inspect ARM request objects or use Azure CLI `--debug`.

```powershell
.\deploy\azure\read-secrets.ps1 -SecureSessionConfirmed
.\deploy\azure\preflight.ps1 -ParametersPath $parametersPath -SettingsPath $settingsPath -CheckSecrets
```

Preserve the existing strong `JWT_SECRET` intentionally for token continuity. The application
rejects a missing production secret; neither toolkit nor application generates a replacement JWT key.
Registry password is a restricted GHCR pull token, not an Azure login credential. Runtime URL is
the pooled PostgreSQL URL with explicit `sslmode=require` or stronger. Never supply `DIRECT_URL`.
Process variables and in-memory JSON necessarily contain plaintext during injection; local admin,
debuggers and crash dumps can expose them. No temporary secret file is used. Azure app settings
are encrypted at rest but privileged Azure operators can read them: restrict RBAC and auditing.
Secure ARM parameters suppress deployment-history parameter values; server-side debug detail is
explicitly `none`, native diagnostics are suppressed and request bodies are never printed.
[Microsoft secure-parameter caveats](https://learn.microsoft.com/en-us/azure/azure-resource-manager/templates/data-types#secure-strings-and-objects).

`read-secrets.ps1` securely prompts, zeroes its temporary BSTR and clears partial inputs on failure
or cancellation. Successful input is retained for **one** subsequent preflight/deploy invocation.
Both entrypoints clear the six reserved `DLINK_` inputs in their outermost `finally`, including
offline return, invalid inputs, compiler/online failure, success and cooperative cancellation.
A successful checked preflight consumes them too: prompt again before deploying, or run online
preflight without `-CheckSecrets`, then inject once immediately before deploy as shown below.
Unrelated environment variables, including other `DLINK_` names, are preserved. Do not reuse these
six reserved names for unrelated purposes. `verify.ps1` and the plan-only scripts do not acquire them.

Ownership starts when an entrypoint body begins. PowerShell parameter-binding failures before body
execution, host crashes/forced termination and hostile debuggers are outside its `finally` guarantee.
Use a dedicated private process and close it after use; do not dot-source entrypoints or persist
inputs in a profile/environment file. Clearing references is not guaranteed erasure of immutable
.NET strings or crash dumps. Debug/verbose injection is refused, but recording/transcription cannot
be reliably detected; secure-session confirmation remains an operator responsibility.

## Initial Azure deployment — NOT EXECUTED

First, separately authorize sign-in, provider registration if needed and creation of the intended
empty resource group. No automatic account selection, provider registration or resource-group
creation occurs in this toolkit. Example future preparation:

```powershell
az login --tenant $authorizedTenantId
if ($LASTEXITCODE -ne 0) { throw 'Azure login failed.' }
az group create --subscription $authorizedSubscriptionId --name $authorizedResourceGroup --location $authorizedLocation --output none
if ($LASTEXITCODE -ne 0) { throw 'Resource group preparation failed.' }
.\deploy\azure\preflight.ps1 -ParametersPath $parametersPath -SettingsPath $settingsPath -Online
.\deploy\azure\read-secrets.ps1 -SecureSessionConfirmed
.\deploy\azure\deploy.ps1 -ParametersPath $parametersPath -SettingsPath $settingsPath -Execute -AuthorizedSubscriptionId $authorizedSubscriptionId -AuthorizedEnvironment production -AuthorizedResourceGroup $authorizedResourceGroup -SecureSessionConfirmed -BicepPath $temporaryCompilerPath
.\deploy\azure\verify.ps1 -BaseUrl $authorizedBackendUrl -ExpectedHostname $authorizedBackendHostname -FrontendOrigin $authorizedFrontendOrigin -Online -Authorized
```

Define each `$authorized...` variable using your reviewed nonsecret target inventory first.
`$temporaryCompilerPath` must point to the trusted standalone compiler; omit `-BicepPath` only if
the `bicep` command is already available. The Execute path recompiles offline, audits actual ARM
against the parameter/resource contract, then validates the Azure subscription **and tenant**.
For a toolkit-owned redeployment, repeat the same procedure with `-AllowExisting` on both preflight
and deploy. Existing resource tags and plan ownership must match. Unrelated existing app settings
are merged in memory; migration, bootstrap and startup overrides stop the operation for review.
App settings application is a complete merged PUT and can restart the app. Freeze simultaneous
configuration editing: ARM has no transaction with another operator's edits. Do not use the toolkit
to adopt an unrelated existing app or plan. Inventory tags on managed resources are declarative.

## Replacement and recovery

Use a new parameters file for the authorized destination subscription/resource group and replacement
app/plan names, preserving the same image digest and external Neon/R2 resources. Follow
[migration checklist](migration-checklist.md); generate [switch plans](switch-backend.ps1) before
executing anything. Keep exactly one authoritative realtime process serving users. A different
generated hostname requires changing `VITE_API_URL` and rebuilding/releasing the frontend.
Stable-domain replacements can retain that URL after manual DNS/TLS configuration and source fencing.
See [domains](domain-setup.md), [rollback](recovery-checklist.md), [cost controls](COST-CONTROLS.md)
and [registry releases](github-container-registry.md).

## Lightweight local verification

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy\azure\tests\run-tests.ps1
python .\deploy\azure\refresh-contracts.py
```

For actual compiler and generated-template coverage using an already integrity-verified compiler:

```powershell
$compilerReport = Join-Path ([IO.Path]::GetTempPath()) ('dlink-azure-compiler-' + [guid]::NewGuid().ToString('N'))
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy\azure\tests\run-compiler-checks.ps1 -BicepPath $temporaryCompilerPath -ReportDirectory $compilerReport
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy\azure\tests\run-tests.ps1 -CompiledTemplatePath (Join-Path $compilerReport 'appservice.json')
```

Compiler checks use `--no-restore`, write ARM/diagnostics only under that temporary directory and
perform no cloud calls. Without `-CompiledTemplatePath`, the runner explicitly reports compiled
tests as NOT RUN. A compiler result is never inferred from mocked/static tests. New ARM emitters
that change expression shape require a reviewed update to `template-contract.ps1`; the guard fails
closed until then. See [repository hygiene](REPOSITORY-HYGIENE.md) for permanent and temporary files.

The execution policy override applies only to that child process; it changes no system policy.
The tests use synthetic data and mocked native commands. They do not need Pester, Azure, Docker
or any package installation. `refresh-contracts.py` only compares source hashes by default. Review
changed source, update the audit/scripts, then explicitly use `--refresh` to establish a new baseline.
The fingerprint set is an inventory of relevant source, not a claim that every hashed line was audited.
See [final report](FINAL-REPORT.md) for observed results and limitations.
