Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/template-contract.ps1"

function Read-JsonMap([string]$Path) {
    try { $obj = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json } catch { throw 'Invalid or missing JSON input.' }
    return ConvertTo-Map $obj
}
function ConvertTo-Map($Object) {
    if ($null -eq $Object) { return $null }
    # ConvertFrom-Json array scalars can carry a PSObject wrapper in Windows PowerShell.
    if ($Object -is [string] -or $Object -is [ValueType]) { return $Object }
    if ($Object -is [System.Collections.IDictionary]) { return $Object }
    if ($Object -is [array]) { return ,@($Object | ForEach-Object { ConvertTo-Map $_ }) }
    if ($Object -is [pscustomobject]) {
        $map = @{}
        foreach ($p in $Object.PSObject.Properties) { $map[$p.Name] = ConvertTo-Map $p.Value }
        return $map
    }
    return $Object
}
function Assert-Condition([bool]$Condition, [string]$Message) { if (-not $Condition) { throw $Message } }
function Test-Placeholder([string]$Value) {
    return [string]::IsNullOrWhiteSpace($Value) -or $Value -match '(?i)(__|<|>|replace(?=$|[-_ ])|replace[-_ ]?me(?=$|[-_ ])|placeholder|changeme|example\.|demo|development|localhost|127\.0\.0\.1|\[::1\])'
}
function Assert-Origin([string]$Value, [string]$Name) {
    $uri = $null
    Assert-Condition ([uri]::TryCreate($Value, [UriKind]::Absolute, [ref]$uri)) "$Name must be an HTTPS origin."
    Assert-Condition ($uri.Scheme -eq 'https' -and $uri.IsDefaultPort -and $uri.AbsolutePath -eq '/' -and -not $uri.Query -and -not $uri.Fragment -and -not $uri.UserInfo -and $uri.Host.Contains('.') -and -not $uri.IsLoopback -and -not (Test-Placeholder $Value)) "$Name must be a public HTTPS origin without a path."
    Assert-Condition ($Value -ceq $uri.GetLeftPart([UriPartial]::Authority)) "$Name must be a canonical origin without a trailing slash."
}
function Invoke-AzJson([string[]]$Arguments) {
    # No caller may pass secrets here. Native diagnostics are deliberately suppressed.
    try {
        $result = & az @Arguments --only-show-errors --output json 2>$null
        $code = $LASTEXITCODE
        if ($code -ne 0) { throw 'Native failure.' }
        return ConvertTo-Map (($result -join "`n") | ConvertFrom-Json)
    } catch { throw 'Azure CLI command failed; native diagnostics suppressed. Review authorization and target manually.' }
    finally { $result=$null }
}
function Invoke-Arm([string]$Method, [string]$Url, $Body, [string]$Token) {
    # In-process HTTPS; secrets never enter native arguments, temporary files or output.
    Assert-Condition ($Url.StartsWith('https://management.azure.com/')) 'Unexpected ARM endpoint.'
    $client=$null; $request=$null; $response=$null; $handler=$null; $payload=$null; $content=$null
    try {
        Add-Type -AssemblyName System.Net.Http
        $handler=[System.Net.Http.HttpClientHandler]::new()
        $handler.AllowAutoRedirect=$false
        $client=[System.Net.Http.HttpClient]::new($handler)
        $client.Timeout=[TimeSpan]::FromSeconds(60)
        $request=[System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::new($Method), $Url)
        $request.Headers.Authorization=[System.Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $Token)
        if ($null -ne $Body) {
            $payload=ConvertTo-Json -InputObject $Body -Depth 80 -Compress
            $request.Content=[System.Net.Http.StringContent]::new($payload, [Text.Encoding]::UTF8, 'application/json')
        }
        $response = $client.SendAsync($request).GetAwaiter().GetResult()
        if (-not $response.IsSuccessStatusCode) { throw 'ARM request failed.' }
        $content = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        if ($content) { return ConvertTo-Map ($content | ConvertFrom-Json) }
    } catch { throw 'ARM request failed; response and request bodies suppressed.' }
    finally {
        if ($response) { $response.Dispose() }
        if ($request) { $request.Dispose() }
        if ($client) { $client.Dispose() } elseif ($handler) { $handler.Dispose() }
        $payload=$null; $content=$null; $Token=$null; $Body=$null
    }
}
function Get-SecretNames { return @('DATABASE_URL','JWT_SECRET','S3_ACCESS_KEY_ID','S3_SECRET_ACCESS_KEY','DOCKER_REGISTRY_SERVER_USERNAME','DOCKER_REGISTRY_SERVER_PASSWORD') }
function Clear-OwnedSecrets {
    # Only these six reserved inputs belong to this toolkit. Never clear other DLINK_* values.
    foreach ($name in Get-SecretNames) { [Environment]::SetEnvironmentVariable("DLINK_$name", $null, 'Process') }
}
function Assert-ImageReference([string]$Image) {
    $pattern='^ghcr\.io/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*(?:/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*)*@sha256:[a-f0-9]{64}$'
    Assert-Condition ($Image -cmatch $pattern -and -not (Test-Placeholder $Image)) 'An immutable GHCR image digest is required.'
}
function Assert-RedisImageReference([string]$RedisImage) {
    $pattern='^(?:docker\.io/library/)?redis:7\.4-alpine@sha256:[a-f0-9]{64}$'
    Assert-Condition ($RedisImage -cmatch $pattern -and -not (Test-Placeholder $RedisImage)) 'An approved pinned redis:7.4-alpine@sha256:<digest> image reference is required.'
}
function Get-SecretMap {
    $secrets = @{}
    try {
        foreach ($name in Get-SecretNames) {
            $value = [Environment]::GetEnvironmentVariable("DLINK_$name", 'Process')
            Assert-Condition (-not (Test-Placeholder $value)) "Missing or placeholder process variable: DLINK_$name"
            $secrets[$name] = $value
        }
        Assert-Condition ($secrets.JWT_SECRET.Trim().Length -ge 32) 'JWT_SECRET must contain at least 32 characters.'
        Assert-Condition ($secrets.DATABASE_URL -match '^postgres(ql)?(\+psycopg)?://[^\s]+@[^/\s]+/[^\s]+') 'DATABASE_URL must be PostgreSQL.'
        Assert-Condition ($secrets.DATABASE_URL -match '[?&]sslmode=(require|verify-ca|verify-full)(&|$)') 'DATABASE_URL must explicitly require TLS.'
        Assert-Condition ($secrets.DATABASE_URL -notmatch '(?i)sslmode=disable|sqlite|localhost|127\.0\.0\.1') 'Local or insecure database is prohibited.'
        return $secrets
    } catch { $secrets.Clear(); throw }
    finally { $value=$null }
}
function Test-LocalConfiguration([string]$ParametersPath, [string]$SettingsPath, [switch]$CheckSecrets, [switch]$UseSitecontainers) {
    Assert-Condition ($PSVersionTable.PSVersion -ge [version]'5.1') 'PowerShell 5.1 or later is required.'
    $p = Read-JsonMap $ParametersPath
    $s = Read-JsonMap $SettingsPath
    $required = @('subscriptionId','tenantId','resourceGroup','location','planName','webAppName','sku','image','frontendOrigin','environmentId','customApiHostname','healthCheckPath','tags','attestations')
    if ($UseSitecontainers) { $required += @('redisImage','uvicornWorkers') }
    Assert-Condition (@($required | Where-Object { -not $p.ContainsKey($_) }).Count -eq 0) 'Required parameter field missing.'
    Assert-Condition (@($p.Keys | Where-Object { $_ -notin $required }).Count -eq 0) 'Unknown parameter field.'
    foreach ($key in @('subscriptionId','tenantId')) {
        $guid = [guid]::Empty
        Assert-Condition ([guid]::TryParse([string]$p[$key], [ref]$guid) -and $guid -ne [guid]::Empty) "Invalid $key."
    }
    Assert-Condition ($p.resourceGroup -match '^[a-zA-Z0-9_()-][a-zA-Z0-9_.()-]{0,89}$' -and -not $p.resourceGroup.EndsWith('.')) 'Invalid resource group name.'
    foreach ($key in @('planName','webAppName')) {
        Assert-Condition ($p[$key] -match '^[a-z][a-z0-9-]{1,58}[a-z0-9]$' -and -not (Test-Placeholder $p[$key])) "Invalid $key."
    }
    Assert-Condition ($p.location -match '^[a-z][a-z0-9]{1,39}$' -and -not (Test-Placeholder $p.location)) 'Invalid region format.'
    Assert-Condition ($p.environmentId -match '^[a-z][a-z0-9-]{1,30}$' -and -not (Test-Placeholder $p.environmentId)) 'Invalid environment identifier.'
    if ($p.environmentId -ceq 'production') {
        Assert-Condition ($p.location -ceq 'indiasouthcentral') 'Production deployments must target the owner-approved Hyderabad region (indiasouthcentral).'
    }
    Assert-Condition ($p.sku -ceq 'B2') 'Only B2 is allowed.'
    Assert-ImageReference $p.image
    if ($UseSitecontainers) {
        Assert-Condition ($p.redisImage -is [string]) 'redisImage must be a string.'
        Assert-RedisImageReference $p.redisImage
        Assert-Condition ($p.uvicornWorkers -is [string] -and $p.uvicornWorkers -cin @('1','2')) "uvicornWorkers must be '1' or '2'."
    }
    Assert-Origin $p.frontendOrigin 'frontendOrigin'
    if ($p.customApiHostname) { Assert-Origin "https://$($p.customApiHostname)" 'customApiHostname' }
    Assert-Condition ($p.healthCheckPath -ceq '/api/health/live') 'DB-free liveness health check (/api/health/live) is required for recurring Azure probes.'
    Assert-Condition ($p.tags -is [System.Collections.IDictionary]) 'tags must be an object.'
    foreach ($key in $p.tags.Keys) { Assert-Condition ($key -notmatch '(?i)secret|password|token|credential' -and -not (Test-Placeholder ([string]$p.tags[$key]))) 'Invalid tag.' }
    $fixed = if ($UseSitecontainers -and [string]$p.uvicornWorkers -ceq '2') {
        @{ ENVIRONMENT='production'; PORT='8080'; REDIS_ENABLED='true'; REDIS_URL='redis://127.0.0.1:6379/0'; REALTIME_MANAGER='redis'; RATE_LIMIT_BACKEND='redis'; MULTI_INSTANCE_MODE='true'; MEDIA_STORAGE_PROVIDER='s3_compatible'; S3_REGION='auto'; VIDEO_STREAM_ENABLED='false' }
    } else {
        @{ ENVIRONMENT='production'; PORT='8080'; REDIS_ENABLED='false'; REALTIME_MANAGER='memory'; RATE_LIMIT_BACKEND='memory'; MULTI_INSTANCE_MODE='false'; MEDIA_STORAGE_PROVIDER='s3_compatible'; S3_REGION='auto'; VIDEO_STREAM_ENABLED='false' }
    }
    foreach ($key in $fixed.Keys) { Assert-Condition ($s.ContainsKey($key) -and [string]$s[$key] -ceq $fixed[$key]) "Invalid or missing $key." }
    $inventory = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'configuration-inventory.json') -Raw | ConvertFrom-Json
    $allowed = @($inventory | Where-Object { $_.category -notin @('B','F','G') } | ForEach-Object { $_.name }) + @('UVICORN_LIMIT_CONCURRENCY','UVICORN_BACKLOG')
    $allowed = @($allowed | Where-Object { $_ -notin @('SUPER_ADMIN_REG_NO','SUPER_ADMIN_EMAIL','S3_BUCKET_NAME','FRONTEND_URL','REDIS_KEY_PREFIX','REDIS_CONNECT_TIMEOUT_SECONDS','REDIS_OPERATION_TIMEOUT_SECONDS') })
    # REVIEW-11A (A01): Permit REDIS_URL exclusively for the two-worker localhost sidecar topology.
    # Its exact value 'redis://127.0.0.1:6379/0' is strictly enforced by $fixed above.
    if ($UseSitecontainers -and [string]$p.uvicornWorkers -ceq '2') {
        $allowed += 'REDIS_URL'
    }
    foreach ($key in $s.Keys) {
        Assert-Condition ($key -cin $allowed) 'Unknown or forbidden runtime setting name.'
        # REVIEW-11A (A01): REDIS_URL='redis://127.0.0.1:6379/0' is strictly enforced by $fixed above;
        # exempt it from Test-Placeholder's loopback check so valid localhost sidecar configs pass.
        if ($UseSitecontainers -and [string]$p.uvicornWorkers -ceq '2' -and $key -ceq 'REDIS_URL') {
            Assert-Condition ($s[$key] -is [string] -and $s[$key] -ceq 'redis://127.0.0.1:6379/0') "Missing or placeholder runtime setting: $key"
            continue
        }
        Assert-Condition ($s[$key] -is [string] -and -not (Test-Placeholder $s[$key])) "Missing or placeholder runtime setting: $key"
    }
    foreach ($key in @('MEDIA_MAX_DAILY_UPLOADS','MEDIA_MAX_USER_BYTES','AUTH_REVALIDATE_INTERVAL_SECONDS')) {
        if ($s.ContainsKey($key)) {
            $optionalNumber=0
            Assert-Condition ([int]::TryParse($s[$key],[ref]$optionalNumber) -and $optionalNumber -ge 1) "Invalid numeric setting: $key"
        }
    }
    if ($s.ContainsKey('VIDEO_STREAM_PROVIDER')) { Assert-Condition ($s.VIDEO_STREAM_PROVIDER -ceq 'none') 'Video provider must remain disabled.' }
    foreach ($key in @('GOOGLE_CLIENT_ID','S3_ENDPOINT_URL','S3_PUBLIC_URL','S3_PUBLIC_BUCKET_NAME','S3_PRIVATE_BUCKET_NAME','JWT_EXPIRES_MINUTES','TRUST_PROXY_HEADERS','TRUSTED_PROXY_HOPS','DB_POOL_SIZE','DB_MAX_OVERFLOW','IMAGE_PROCESSING_CONCURRENCY','IMAGE_PROCESSING_MAX_QUEUE','IMAGE_PROCESSING_ACQUIRE_TIMEOUT_SECONDS','SOCKETIO_MAX_CONNECTIONS','UVICORN_LIMIT_CONCURRENCY','UVICORN_BACKLOG')) {
        Assert-Condition ($s.ContainsKey($key)) "Missing runtime setting: $key"
    }
    Assert-Condition ($s.GOOGLE_CLIENT_ID -match '^[a-zA-Z0-9-]+\.apps\.googleusercontent\.com$') 'Invalid GOOGLE_CLIENT_ID.'
    Assert-Origin $s.S3_ENDPOINT_URL 'S3_ENDPOINT_URL'
    Assert-Origin $s.S3_PUBLIC_URL 'S3_PUBLIC_URL'
    foreach ($key in @('S3_PUBLIC_BUCKET_NAME','S3_PRIVATE_BUCKET_NAME')) { Assert-Condition ($s[$key] -match '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$') "Invalid $key." }
    Assert-Condition ($s.S3_PUBLIC_BUCKET_NAME -cne $s.S3_PRIVATE_BUCKET_NAME) 'Public and private buckets must differ.'
    Assert-Condition ($s.TRUST_PROXY_HEADERS -ceq 'true') 'Proxy-aware rate limiting must be explicitly configured and verified.'
    Assert-Condition ($s.ContainsKey('TRUSTED_PROXY_CIDRS')) 'Missing runtime setting: TRUSTED_PROXY_CIDRS'
    foreach ($cidr in $s.TRUSTED_PROXY_CIDRS.Split(',')) {
        $parts=$cidr.Trim().Split('/')
        $ip=$null; $bits=0
        Assert-Condition ($parts.Count -eq 2) 'Trusted proxy CIDRs need explicit prefix lengths.'
        Assert-Condition ([Net.IPAddress]::TryParse($parts[0],[ref]$ip) -and [int]::TryParse($parts[1],[ref]$bits)) 'Invalid trusted proxy CIDR.'
        $maximum=if ($ip.AddressFamily -eq [Net.Sockets.AddressFamily]::InterNetwork) {32} else {128}
        Assert-Condition ($bits -ge 1 -and $bits -le $maximum) 'Unrestricted or invalid trusted proxy CIDR.'
    }
    foreach ($key in @('DB_POOL_SIZE','DB_MAX_OVERFLOW','JWT_EXPIRES_MINUTES','TRUSTED_PROXY_HOPS','IMAGE_PROCESSING_CONCURRENCY','IMAGE_PROCESSING_MAX_QUEUE','SOCKETIO_MAX_CONNECTIONS','UVICORN_LIMIT_CONCURRENCY','UVICORN_BACKLOG')) {
        $n = 0
        $minimum = if ($key -in @('DB_MAX_OVERFLOW','IMAGE_PROCESSING_MAX_QUEUE')) { 0 } else { 1 }
        Assert-Condition ([int]::TryParse($s[$key], [ref]$n) -and $n -ge $minimum -and $n -le 100000) "Invalid numeric setting: $key"
    }
    $timeout = 0.0
    Assert-Condition ([double]::TryParse($s.IMAGE_PROCESSING_ACQUIRE_TIMEOUT_SECONDS, [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$timeout) -and $timeout -ge 0.05 -and $timeout -le 120) 'Invalid image queue timeout.'
    foreach ($key in @('existingSuperAdminConfirmed','schemaCompatibilityConfirmed','performanceValuesApproved','proxyContractVerified','capacityAndQuotaReviewed','maintenanceWindowApproved')) {
        Assert-Condition ($p.attestations.ContainsKey($key) -and $p.attestations[$key] -is [bool] -and $p.attestations[$key]) "Deployment prerequisite not confirmed: $key"
    }
    if ($UseSitecontainers) {
        $template = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'appservice-sitecontainers.bicep') -Raw
        $types = @([regex]::Matches($template, "(?m)^\s*resource\s+\w+\s+'([^']+)'" ) | ForEach-Object { $_.Groups[1].Value })
        Assert-Condition ($types.Count -eq 4 -and @($types | Where-Object { $_ -notin @('Microsoft.Web/serverfarms@2025-03-01','Microsoft.Web/sites@2025-03-01','Microsoft.Web/sites/sitecontainers@2025-03-01') }).Count -eq 0) 'Unexpected sitecontainers resource declarations.'
    } else {
        $template = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'appservice.bicep') -Raw
        $types = @([regex]::Matches($template, "(?m)^\s*resource\s+\w+\s+'([^']+)'" ) | ForEach-Object { $_.Groups[1].Value })
        Assert-Condition ($types.Count -eq 2 -and @($types | Where-Object { $_ -notin @('Microsoft.Web/serverfarms@2025-03-01','Microsoft.Web/sites@2025-03-01') }).Count -eq 0) 'Unexpected resource declarations.'
    }
    Assert-Condition ($template -notmatch '(?m)^\s*module\s') 'Unexpected Bicep module declaration.'
    if ($CheckSecrets) {
        $secretMap=$null
        try { $secretMap=Get-SecretMap } finally { if ($secretMap) { $secretMap.Clear() } }
    }
    return @{ Parameters=$p; Settings=$s }
}
function Test-OnlineTarget($P, [switch]$AllowExisting, [switch]$UseSitecontainers) {
    Assert-Condition ($null -ne (Get-Command az -ErrorAction SilentlyContinue)) 'Azure CLI is required for online mode.'
    $account = Invoke-AzJson @('account','show','--subscription',$P.subscriptionId)
    Assert-Condition ($account.id -eq $P.subscriptionId -and $account.tenantId -eq $P.tenantId -and $account.state -eq 'Enabled') 'Subscription or tenant mismatch, or subscription disabled.'
    $locations = @(Invoke-AzJson @('account','list-locations','--subscription',$P.subscriptionId))
    Assert-Condition (@($locations | Where-Object { $_.name -eq $P.location }).Count -eq 1) 'Region is not allowed for this subscription.'
    $provider = Invoke-AzJson @('provider','show','--namespace','Microsoft.Web','--subscription',$P.subscriptionId)
    Assert-Condition ($provider.registrationState -eq 'Registered') 'Microsoft.Web must already be registered.'
    $skuLocations = @(Invoke-AzJson @('appservice','list-locations','--sku','B2','--linux-workers-enabled','--subscription',$P.subscriptionId))
    Assert-Condition (@($skuLocations | Where-Object { ($_.name -replace ' ','').ToLowerInvariant() -eq $P.location }).Count -gt 0) 'B2 Linux not advertised in requested region.'
    $exists = Invoke-AzJson @('group','exists','--name',$P.resourceGroup,'--subscription',$P.subscriptionId)
    Assert-Condition ($exists -eq $true) 'Resource group must already exist; this toolkit does not create it.'
    $resources = @(Invoke-AzJson @('resource','list','--resource-group',$P.resourceGroup,'--subscription',$P.subscriptionId))
    $expected = @{ 'Microsoft.Web/sites'=$P.webAppName; 'Microsoft.Web/serverfarms'=$P.planName }
    $foundApp = $false
    foreach ($r in $resources) {
        if ($r.name -in @($P.webAppName,$P.planName)) {
            Assert-Condition ($expected.ContainsKey($r.type) -and $expected[$r.type] -eq $r.name) 'Resource name/type collision.'
            $expectedToolkitTag = if ($UseSitecontainers) { 'PERF-06-SITECONTAINERS' } else { 'FINAL-05C.2' }
            Assert-Condition ($AllowExisting -and $r.tags -and $r.tags['dlink-toolkit'] -eq $expectedToolkitTag -and $r.tags.environment -eq $P.environmentId) 'Existing resource collision; explicit AllowExisting and matching ownership required.'
            if ($r.type -eq 'Microsoft.Web/sites') { $foundApp = $true }
            if ($r.type -eq 'Microsoft.Web/serverfarms') {
                $plan = Invoke-AzJson @('appservice','plan','show','--name',$P.planName,'--resource-group',$P.resourceGroup,'--subscription',$P.subscriptionId)
                Assert-Condition ($plan.sku.name -eq 'B2' -and $plan.sku.capacity -eq 1 -and $plan.reserved) 'Existing plan is not single-instance Linux B2.'
            }
        }
    }
    $apps = @(Invoke-AzJson @('webapp','list','--subscription',$P.subscriptionId))
    $planId = "/subscriptions/$($P.subscriptionId)/resourceGroups/$($P.resourceGroup)/providers/Microsoft.Web/serverfarms/$($P.planName)"
    Assert-Condition (@($apps | Where-Object { $_.serverFarmId -eq $planId -and $_.name -ne $P.webAppName }).Count -eq 0) 'Plan is shared with another application.'
    if ($foundApp) {
        $app = Invoke-AzJson @('webapp','show','--name',$P.webAppName,'--resource-group',$P.resourceGroup,'--subscription',$P.subscriptionId)
        Assert-Condition ($app.serverFarmId -eq $planId) 'Existing application uses another plan.'
        $config = Invoke-AzJson @('webapp','config','show','--name',$P.webAppName,'--resource-group',$P.resourceGroup,'--subscription',$P.subscriptionId)
        if ($UseSitecontainers) {
            Assert-Condition ($config.linuxFxVersion -ceq 'SITECONTAINERS') 'Existing app does not use the SITECONTAINERS model.'
        } else {
            Assert-Condition ($config.linuxFxVersion -like 'DOCKER|*') 'Existing app does not use the classic container model.'
        }
        Assert-Condition (-not $config.appCommandLine) 'Existing startup command override requires separate review.'
    } else {
        $available = Invoke-AzJson @('rest','--method','post','--url',"https://management.azure.com/subscriptions/$($P.subscriptionId)/providers/Microsoft.Web/checknameavailability?api-version=2025-03-01",'--body',('{"name":"' + $P.webAppName + '","type":"Microsoft.Web/sites"}'),'--subscription',$P.subscriptionId)
        Assert-Condition ($available.nameAvailable -eq $true) 'Web application name is unavailable.'
    }
    # A published SKU is not a capacity reservation. This read plus manual review is required.
    $usage = Invoke-AzJson @('rest','--method','get','--url',"https://management.azure.com/subscriptions/$($P.subscriptionId)/providers/Microsoft.Web/locations/$($P.location)/usages?api-version=2025-03-01",'--subscription',$P.subscriptionId)
    Assert-Condition ($usage.ContainsKey('value')) 'Regional quota response is incomplete; review manually before retrying.'
    $quotaSummary = @()
    foreach ($q in $usage.value) {
        if ($q.name.value -match '(?i)basic|cores|workers') {
            Assert-Condition ($q.currentValue -lt $q.limit) 'Relevant regional quota is exhausted.'
            $quotaSummary += @{ Name=$q.name.value; Current=$q.currentValue; Limit=$q.limit }
        }
    }
    return @{ ExistingApp=$foundApp; PlanId=$planId; Quotas=$quotaSummary; Capacity='Manual capacity/quota review still required; a published SKU and available quota do not reserve capacity.' }
}
