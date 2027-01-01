# Fail-closed compiled ARM template contract checks for appservice-sitecontainers.bicep
$ErrorActionPreference = "Stop"
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$bicepPath = Join-Path $scriptDir "appservice-sitecontainers.bicep"

function Assert-Check($Condition, [string]$Message) {
    if (-not $Condition) { throw "Sitecontainers contract FAIL: $Message" }
}

$raw = bicep build $bicepPath --stdout
if ($LASTEXITCODE -ne 0) { throw "bicep build failed for $bicepPath" }
$t = $raw | ConvertFrom-Json

# 1. Exact resource inventory: serverfarms, sites, sitecontainers/main, sitecontainers/redis
$types = @($t.resources | ForEach-Object { $_.type })
Assert-Check ($types.Count -eq 4) "Expected 4 resources, got $($types.Count)"
Assert-Check ($types -contains 'Microsoft.Web/serverfarms') "Missing serverfarms"
Assert-Check ($types -contains 'Microsoft.Web/sites') "Missing sites"
Assert-Check ((@($types | Where-Object { $_ -eq 'Microsoft.Web/sites/sitecontainers' })).Count -eq 2) "Expected 2 sitecontainers (main + redis)"

# 2. Single Basic B2 plan, no scaling surprises
$plan = $t.resources | Where-Object { $_.type -eq 'Microsoft.Web/serverfarms' }
Assert-Check ($plan.sku.tier -eq 'Basic' -and $plan.sku.capacity -eq 1) "Must be single-instance Basic tier"
Assert-Check ($plan.properties.reserved -eq $true) "Must be Linux (reserved=true)"
Assert-Check ($plan.properties.elasticScaleEnabled -eq $false -and $plan.properties.maximumElasticWorkerCount -eq 1) "Elastic scaling must be disabled"

# 3. Site configuration: SITECONTAINERS, HTTPS-only, no affinity, DB-free liveness
$site = $t.resources | Where-Object { $_.type -eq 'Microsoft.Web/sites' }
Assert-Check ($site.properties.httpsOnly -eq $true) "httpsOnly must be true"
Assert-Check ($site.properties.clientAffinityEnabled -eq $false) "clientAffinityEnabled must be false"
Assert-Check ($site.properties.siteConfig.linuxFxVersion -eq 'SITECONTAINERS') "linuxFxVersion must be SITECONTAINERS"
Assert-Check ($site.properties.siteConfig.alwaysOn -eq $true) "alwaysOn must be true"
Assert-Check ($t.parameters.healthCheckPath.allowedValues.Count -eq 1 -and $t.parameters.healthCheckPath.allowedValues[0] -eq '/api/health/live') "healthCheckPath must be locked to /api/health/live"
Assert-Check ($t.parameters.uvicornWorkers.allowedValues -contains '1' -and $t.parameters.uvicornWorkers.allowedValues -contains '2') "uvicornWorkers must allow 1 or 2"

# 4. Enforced settings contract
$es = $t.variables.enforcedSettings
Assert-Check ($es.WEBSITE_WARMUP_PATH -eq '/api/health/ready') "Warmup path must be /api/health/ready"
Assert-Check ($es.AUTH_IDLE_DISCONNECT_SECONDS -eq '240') "AUTH_IDLE_DISCONNECT_SECONDS must be 240"
Assert-Check ($es.OMP_NUM_THREADS -eq '1' -and $es.OPENBLAS_NUM_THREADS -eq '1') "Native BLAS threads must be bounded to 1"
Assert-Check ($es.REDIS_URL -match '127\.0\.0\.1:6379') "REDIS_URL must bind to localhost 127.0.0.1:6379"

# 5. Main private GHCR auth contract (UserCredentials) & Redis sidecar isolation (Anonymous, no inherited secrets)
$main = $t.resources | Where-Object { $_.type -eq 'Microsoft.Web/sites/sitecontainers' -and $_.name -like "*'main'*" }
Assert-Check ($null -ne $main) "Missing main sitecontainer resource"
Assert-Check ($main.properties.isMain -eq $true) "Main sitecontainer must have isMain=true"
Assert-Check ($main.properties.authType -eq 'UserCredentials') "Private GHCR main container must use UserCredentials, not Anonymous"
Assert-Check ($main.properties.userName -eq "[parameters('ghcrUsername')]") "Main container userName must come from ghcrUsername parameter"
Assert-Check ($main.properties.passwordSecret -eq "[parameters('ghcrToken')]") "Main container passwordSecret must come from secure ghcrToken parameter"
Assert-Check ($t.parameters.ghcrToken.type -eq 'secureString') "ghcrToken parameter must be secureString"

$redis = $t.resources | Where-Object { $_.type -eq 'Microsoft.Web/sites/sitecontainers' -and $_.name -like "*'redis'*" }
Assert-Check ($null -ne $redis) "Missing redis sidecar resource"
Assert-Check ($redis.properties.isMain -eq $false) "Redis sidecar must have isMain=false"
Assert-Check ($redis.properties.authType -eq 'Anonymous') "Redis sidecar must use Anonymous auth"
Assert-Check ($null -eq $redis.properties.userName -and $null -eq $redis.properties.passwordSecret) "Redis sidecar must NOT receive registry credentials"
Assert-Check ($redis.properties.inheritAppSettingsAndConnectionStrings -eq $false) "Redis sidecar must NOT inherit app settings/secrets"
Assert-Check ($redis.properties.startUpCommand -match '--bind 127\.0\.0\.1') "Redis must bind to 127.0.0.1 only"
Assert-Check ($redis.properties.startUpCommand -match '--maxmemory 128mb') "Redis must enforce 128mb limit"
Assert-Check ($redis.properties.startUpCommand -match '--maxmemory-policy noeviction') "Redis must use noeviction policy"
Assert-Check ($redis.properties.startUpCommand -match '--protected-mode yes') "Redis must enable protected-mode"

# 6. Single-worker fallback condition
Assert-Check ($redis.condition -eq "[variables('useRedis')]") "Redis sidecar must be conditional on useRedis (single-worker fallback)"

# 7. Ensure no hardcoded real secrets or tenant/subscription IDs
Assert-Check ($raw -notmatch '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}') "Template must not contain hardcoded GUIDs"

# 8. Validated database pool parameters (default 8+2 for two-worker mode, enforced over runtimeSettings)
$poolParam = $t.parameters.databasePoolSize
$ovfParam = $t.parameters.databaseMaxOverflow
Assert-Check ($null -ne $poolParam -and $poolParam.defaultValue -eq 8 -and $poolParam.minValue -eq 1 -and $poolParam.maxValue -eq 10) "databasePoolSize must default to 8 with bounds [1, 10]"
Assert-Check ($null -ne $ovfParam -and $ovfParam.defaultValue -eq 2 -and $ovfParam.minValue -eq 0 -and $ovfParam.maxValue -eq 2) "databaseMaxOverflow must default to 2 with bounds [0, 2]"
Assert-Check ($es.DB_POOL_SIZE -match "parameters\('databasePoolSize'\)" -and $es.DB_POOL_SIZE -match "'5'") "DB_POOL_SIZE must use validated databasePoolSize param for 2-worker mode and preserve '5' for 1-worker"
Assert-Check ($es.DB_MAX_OVERFLOW -match "parameters\('databaseMaxOverflow'\)" -and $es.DB_MAX_OVERFLOW -match "'5'") "DB_MAX_OVERFLOW must use validated databaseMaxOverflow param for 2-worker mode and preserve '5' for 1-worker"
Assert-Check ($raw -match "union\(parameters\('runtimeSettings'\),\s*variables\('enforcedSettings'\)\)") "appSettings must still apply enforcedSettings last"

Write-Host "appservice-sitecontainers.bicep contract: PASS (all 8 sections verified)"
