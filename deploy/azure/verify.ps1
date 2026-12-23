[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$BaseUrl,
    [Parameter(Mandatory=$true)][string]$ExpectedHostname,
    [Parameter(Mandatory=$true)][string]$FrontendOrigin,
    [switch]$Online,
    [switch]$Authorized,
    [string]$MockResponsesPath,
    [ValidateRange(1,30)][int]$TimeoutSeconds=10,
    [string]$ExpectedVersion
)
. "$PSScriptRoot/common.ps1"
Assert-Origin $BaseUrl 'BaseUrl'
Assert-Origin $FrontendOrigin 'FrontendOrigin'
Assert-Condition (([uri]$BaseUrl).Host -ceq $ExpectedHostname) 'Expected hostname mismatch.'
Assert-Condition (-not $ExpectedVersion) 'Health endpoints expose no application version; verify image digest in Azure separately.'
Assert-Condition (-not ($Online -and $MockResponsesPath)) 'Choose online or mocked verification.'
if (-not $Online -and -not $MockResponsesPath) { [pscustomobject]@{ Mode='Offline plan'; Paths=@('/api/health/live','/api/health/ready'); Host=$ExpectedHostname }; return }
if ($Online) { Assert-Condition ([bool]$Authorized) 'Online verification requires Authorized.' }
$fixtures = if ($MockResponsesPath) { Read-JsonMap $MockResponsesPath } else { $null }
$usingFixtures=[bool]$MockResponsesPath
if ($usingFixtures) { Assert-Condition ($fixtures -is [System.Collections.IDictionary]) 'Mock responses must be an object.' }
foreach ($path in @('/api/health/live','/api/health/ready')) {
    if ($usingFixtures) { Assert-Condition ($fixtures.ContainsKey($path)) 'Mock response missing.'; $r=$fixtures[$path] }
    else {
        try {
            $response = Invoke-WebRequest -Uri ($BaseUrl.TrimEnd('/') + $path) -Method Get -Headers @{Origin=$FrontendOrigin} -TimeoutSec $TimeoutSeconds -MaximumRedirection 0 -UseBasicParsing
            $r = @{ status=[int]$response.StatusCode; body=ConvertTo-Map ($response.Content | ConvertFrom-Json); headers=$response.Headers }
        } catch { throw 'Health request failed; details suppressed. No redirects are accepted.' }
    }
    Assert-Condition ($r.status -eq 200 -and $r.body.ok -eq $true -and $r.body.service -ceq 'dlink-fastapi-backend') 'Invalid health response contract.'
    if ($path.EndsWith('/ready')) {
        Assert-Condition ($r.body.database -ceq 'connected') 'Database is not ready.'
        Assert-Condition ($r.body.schema -ceq 'compatible') 'Database schema is not compatible.'
    }
    Assert-Condition ($r.headers['Access-Control-Allow-Origin'] -ceq $FrontendOrigin) 'Frontend CORS origin mismatch.'
    Assert-Condition ($r.headers['Access-Control-Allow-Credentials'] -eq 'true') 'Credential CORS contract missing.'
    $exposed = @(([string]$r.headers['Access-Control-Expose-Headers']).Split(',') | ForEach-Object { $_.Trim().ToLowerInvariant() })
    Assert-Condition ('retry-after' -in $exposed -and 'x-dlink-error-code' -in $exposed) 'Retry-related exposed headers missing.'
}
[pscustomobject]@{ Mode= $(if ($usingFixtures) {'Mocked'} else {'Online'}); Passed=$true; Note='Liveness/readiness/CORS only; no OAuth, R2 or Socket.IO application flow was exercised.' }
