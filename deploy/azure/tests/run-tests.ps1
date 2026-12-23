# Dependency-free, local-only test runner; run in a fresh PowerShell process.
[CmdletBinding()]
param([string]$CompiledTemplatePath)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$script:Passed=0
$script:Failed=0
$script:Root=Split-Path $PSScriptRoot -Parent
$script:Work=Join-Path ([IO.Path]::GetTempPath()) ('dlink-azure-tests-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $script:Work | Out-Null
. "$script:Root/common.ps1"
function Test-Case([string]$Name, [scriptblock]$Body) {
    try { & $Body; $script:Passed++; Write-Output "PASS $Name" }
    catch { $script:Failed++; Write-Output "FAIL $Name :: $($_.Exception.Message)" }
}
function Expect-Failure([scriptblock]$Body, [string]$Pattern='*') {
    $threw=$false
    try { $null=& $Body } catch { $threw=$true; if ($_.Exception.Message -notlike $Pattern) { throw 'Unexpected failure reason.' } }
    if (-not $threw) { throw 'Expected failure did not occur.' }
}
function New-Fixture {
    $script:P=@{
        subscriptionId='11111111-1111-4111-8111-111111111111'; tenantId='22222222-2222-4222-8222-222222222222'
        resourceGroup='dlink-synthetic-rg'; location='southeastasia'; planName='dlink-synthetic-plan'; webAppName='dlink-synthetic-app'
        sku='B2'; image=('ghcr.io/synthetic-team/backend@sha256:' + ('a'*64)); frontendOrigin='https://synthetic-campus.pages.dev'
        environmentId='synthetic'; customApiHostname=''; healthCheckPath='/api/health/ready'; tags=@{project='synthetic'}
        attestations=@{existingSuperAdminConfirmed=$true;schemaCompatibilityConfirmed=$true;performanceValuesApproved=$true;proxyContractVerified=$true;capacityAndQuotaReviewed=$true;maintenanceWindowApproved=$true}
    }
    $script:S=Read-JsonMap "$script:Root/runtime-settings.example.json"
    $script:S.GOOGLE_CLIENT_ID='123456789-synthetic.apps.googleusercontent.com'
    $script:S.TRUSTED_PROXY_HOPS='1'
    $script:S.TRUSTED_PROXY_CIDRS='10.10.0.1/32'
    foreach ($key in @('DB_POOL_SIZE','DB_MAX_OVERFLOW','IMAGE_PROCESSING_CONCURRENCY','IMAGE_PROCESSING_MAX_QUEUE','SOCKETIO_MAX_CONNECTIONS','UVICORN_LIMIT_CONCURRENCY','UVICORN_BACKLOG')) { $script:S[$key]='2' }
    $script:S.IMAGE_PROCESSING_ACQUIRE_TIMEOUT_SECONDS='1.5'
    $script:S.S3_ENDPOINT_URL='https://synthetic-account.r2.cloudflarestorage.com'
    $script:S.S3_PUBLIC_URL='https://synthetic-media.invalid'
    $script:S.S3_PUBLIC_BUCKET_NAME='synthetic-public'; $script:S.S3_PRIVATE_BUCKET_NAME='synthetic-private'
    $script:PP=Join-Path $script:Work 'parameters.json'; $script:SP=Join-Path $script:Work 'settings.json'
}
function Save-Fixture {
    $script:P | ConvertTo-Json -Depth 10 | Set-Content -Encoding UTF8 $script:PP
    $script:S | ConvertTo-Json -Depth 10 | Set-Content -Encoding UTF8 $script:SP
}
function Validate-Fixture { Save-Fixture; $null=Test-LocalConfiguration $script:PP $script:SP }
try {
    foreach ($file in @('configuration.tests.ps1','deployment-contract.tests.ps1','safety.tests.ps1','hardening.tests.ps1')) { . (Join-Path $PSScriptRoot $file) }
    if ($CompiledTemplatePath) { . (Join-Path $PSScriptRoot 'compiled-template.tests.ps1') }
    else { Write-Output 'NOT RUN: compiled-template tests require explicit -CompiledTemplatePath from run-compiler-checks.ps1.' }
    Write-Output "RESULT: $script:Passed passed; $script:Failed failed."
} finally {
    # Only this runner's generated temporary directory may be removed.
    $resolved=[IO.Path]::GetFullPath($script:Work)
    $prefix=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    if ($resolved.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path $resolved -Leaf) -like 'dlink-azure-tests-*') { Remove-Item -LiteralPath $resolved -Recurse -Force }
    foreach ($name in Get-SecretNames) { [Environment]::SetEnvironmentVariable("DLINK_$name", $null, 'Process') }
}
if ($script:Failed) { exit 1 }
