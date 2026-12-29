[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$ParametersPath,
    [Parameter(Mandatory=$true)][string]$SettingsPath,
    [switch]$Execute,
    [string]$AuthorizedSubscriptionId,
    [string]$AuthorizedEnvironment,
    [string]$AuthorizedResourceGroup,
    [string]$BicepPath,
    [switch]$AllowExisting,
    [switch]$SecureSessionConfirmed,
    [switch]$UseSitecontainers
)
. "$PSScriptRoot/common.ps1"
$token = $null
$runtime = $null
$body = $null
$parameters=$null; $credentials=$null; $secretMap=$null; $existing=$null; $state=$null; $validated=$null
try {
    $validated=Test-LocalConfiguration $ParametersPath $SettingsPath -UseSitecontainers:$UseSitecontainers
    $p=$validated.Parameters
    $templateFile = if ($UseSitecontainers) { 'appservice-sitecontainers.bicep' } else { 'appservice.bicep' }
    if (-not $Execute) {
        [pscustomobject]@{ Mode='Offline validation only'; Template=$templateFile; ResourceGroup=$p.resourceGroup; WebApp=$p.webAppName; Image=$p.image }
        return
    }
    Assert-Condition ($AuthorizedSubscriptionId -eq $p.subscriptionId -and $AuthorizedEnvironment -ceq $p.environmentId -and $AuthorizedResourceGroup -ceq $p.resourceGroup) 'Explicit authorized subscription/environment/resource group does not match parameters.'
    Assert-Condition ([bool]$SecureSessionConfirmed) 'Use a private session without transcription, debugging, command tracing or recording; then explicitly confirm SecureSessionConfirmed.'
    Assert-Condition ($DebugPreference -eq 'SilentlyContinue' -and $VerbosePreference -eq 'SilentlyContinue') 'Debug/verbose execution is prohibited for secret injection.'
    $secretMap=Get-SecretMap
    $compilerToUse='bicep'
    if ($BicepPath) {
        Assert-Condition (Test-Path -LiteralPath $BicepPath -PathType Leaf) 'Explicit standalone compiler path not found.'
        $compilerToUse=(Get-Item -LiteralPath $BicepPath).FullName
    } else {
        Assert-Condition ($null -ne (Get-Command bicep -ErrorAction SilentlyContinue)) 'Existing standalone Bicep compiler required; no tools will be downloaded.'
    }
    try {
        $compiled=& $compilerToUse build (Join-Path $PSScriptRoot $templateFile) --stdout --no-restore 2>$null
        if ($LASTEXITCODE -ne 0) { throw 'Native compiler failure.' }
        $template=($compiled -join "`n") | ConvertFrom-Json
    } catch { throw 'Bicep compilation failed; deployment not submitted. Diagnostics suppressed.' }
    if ($UseSitecontainers) {
        $scTypes = @($template.resources | ForEach-Object { $_.type })
        Assert-Condition ($scTypes.Count -eq 4 -and (@($scTypes | Where-Object { $_ -eq 'Microsoft.Web/sites/sitecontainers' })).Count -eq 2) 'Sitecontainers template must define 4 resources including main and redis sidecars.'
        Assert-Condition ($template.variables.enforcedSettings.REDIS_URL -match '127\.0\.0\.1:6379') 'Sitecontainers REDIS_URL must bind to localhost 127.0.0.1:6379.'
        Assert-Condition ($template.parameters.healthCheckPath.allowedValues.Count -eq 1 -and $template.parameters.healthCheckPath.allowedValues[0] -eq '/api/health/live') 'Sitecontainers healthCheckPath must be locked to /api/health/live.'
    } else {
        Assert-CompiledTemplate $template
    }
    $target=Test-OnlineTarget $p -AllowExisting:$AllowExisting -UseSitecontainers:$UseSitecontainers
    $credentials = Invoke-AzJson @('account','get-access-token','--subscription',$p.subscriptionId,'--resource','https://management.azure.com/')
    Assert-Condition ($credentials.subscription -eq $p.subscriptionId -and $credentials.tenant -eq $p.tenantId) 'ARM token target mismatch.'
    $token = $credentials.accessToken
    $credentials = $null
    $siteId = "/subscriptions/$($p.subscriptionId)/resourceGroups/$($p.resourceGroup)/providers/Microsoft.Web/sites/$($p.webAppName)"
    $runtime = @{}
    if ($target.ExistingApp) {
        $existing = Invoke-Arm 'POST' "https://management.azure.com$siteId/config/appsettings/list?api-version=2025-03-01" $null $token
        foreach ($key in $existing.properties.Keys) { $runtime[$key] = $existing.properties[$key] }
        $existing = $null
        # Preserve unrelated settings, but never preserve migration/bootstrap/local overrides.
        foreach ($key in @('DIRECT_URL','SUPER_ADMIN_INITIAL_PASSWORD','SUPER_ADMIN_EMAIL','SUPER_ADMIN_REG_NO','REDIS_URL','REDIS_KEY_PREFIX','S3_BUCKET_NAME','PYTHONPATH','PYTHONHOME')) {
            if ($UseSitecontainers -and $key -ceq 'REDIS_URL' -and $runtime.ContainsKey('REDIS_URL')) {
                $existingRedisUrl = [string]$runtime['REDIS_URL']
                if ($existingRedisUrl -ceq 'redis://127.0.0.1:6379/0' -or [string]::IsNullOrWhiteSpace($existingRedisUrl)) {
                    if ([string]$p.uvicornWorkers -cne '2') {
                        # REVIEW-11A (A02): Clear stale localhost REDIS_URL when transitioning 2 -> 1 worker fallback.
                        $runtime.Remove('REDIS_URL')
                    }
                    continue
                }
            }
            Assert-Condition (-not $runtime.ContainsKey($key)) "Existing forbidden setting requires separate review before deployment: $key"
        }
        foreach ($key in $runtime.Keys) {
            if ($UseSitecontainers -and $key -ceq 'UVICORN_WORKERS') {
                # REVIEW-11A (A02): Accept previously managed UVICORN_WORKERS values ('1' or '2') on redeploy/rollback.
                Assert-Condition ([string]$runtime[$key] -cin @('1','2')) 'Existing UVICORN_WORKERS value is unsupported and requires manual review.'
                continue
            }
            Assert-Condition ($key -notmatch '(?i)DEBUG|DEMO|MIGRAT|INIT_DB|CREATE_TABLE|RUN_MIGRATIONS|WEBSITE_RUN_FROM_PACKAGE' -and ($key -notmatch '^(UVICORN_|WEB_CONCURRENCY$)' -or $key -in @('UVICORN_LIMIT_CONCURRENCY','UVICORN_BACKLOG'))) 'Existing startup/development override requires manual review.'
        }
    }
    foreach ($key in $validated.Settings.Keys) { $runtime[$key] = $validated.Settings[$key] }
    foreach ($key in $secretMap.Keys) { $runtime[$key] = $secretMap[$key] }
    $runtime.DOCKER_REGISTRY_SERVER_URL = 'https://ghcr.io'
    $ghcrUser = if ($UseSitecontainers) { $secretMap.DOCKER_REGISTRY_SERVER_USERNAME } else { $null }
    $ghcrPass = if ($UseSitecontainers) { $secretMap.DOCKER_REGISTRY_SERVER_PASSWORD } else { $null }
    $secretMap.Clear()
    $parameters = @{}
    foreach ($key in Get-DeploymentParameterNames) { if ($key -ne 'runtimeSettings') { $parameters[$key] = @{ value=$p[$key] } } }
    if ($UseSitecontainers) {
        $parameters.redisImage = @{ value=$p.redisImage }
        $parameters.uvicornWorkers = @{ value=$p.uvicornWorkers }
        $parameters.ghcrUsername = @{ value=$ghcrUser }
        $parameters.ghcrToken = @{ value=$ghcrPass }
        $ghcrUser = $null; $ghcrPass = $null
    }
    $parameters.runtimeSettings = @{ value=$runtime }
    $body = @{ properties=@{ mode='Incremental'; debugSetting=@{detailLevel='none'}; template=$template; parameters=$parameters } }
    $deploymentName = 'dlink-' + [DateTime]::UtcNow.ToString('yyyyMMddHHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8)
    $url = "https://management.azure.com/subscriptions/$($p.subscriptionId)/resourceGroups/$($p.resourceGroup)/providers/Microsoft.Resources/deployments/${deploymentName}?api-version=2022-09-01"
    $null = Invoke-Arm 'PUT' $url $body $token
    # Poll only this deployment; no retries or rollback writes after failure.
    $complete = $false
    for ($attempt=0; $attempt -lt 120; $attempt++) {
        $state = Invoke-Arm 'GET' $url $null $token
        $status = $state.properties.provisioningState
        if ($status -eq 'Succeeded') { $complete=$true; break }
        if ($status -in @('Failed','Canceled')) { throw 'Deployment failed; inspect Azure privately. No automatic rollback or database operation was attempted.' }
        Start-Sleep -Seconds 10
    }
    Assert-Condition $complete 'Deployment observation timed out; deployment may still be running. Inspect before retrying.'
    [pscustomobject]@{ Deployment=$deploymentName; Status='Succeeded'; Next='Run explicitly authorized verify.ps1; deployment success alone is not application readiness.' }
} finally {
    Clear-OwnedSecrets
    if ($null -ne $runtime) { $runtime.Clear() }
    if ($null -ne $secretMap) { $secretMap.Clear() }
    $token=$null; $body=$null; $parameters=$null; $credentials=$null; $existing=$null; $state=$null; $validated=$null
}
