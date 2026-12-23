# This is test scaffolding injected at the dependency boundary in a temporary script copy.
# All deployment logic after common.ps1 is copied byte-for-byte from deploy.ps1.
function Get-ToolkitMockMode {
    $mode=Get-Variable -Name ToolkitMockMode -Scope Global -ErrorAction SilentlyContinue
    if ($mode) { return $mode.Value }
    return 'success'
}
function bicep {
    if ((Get-ToolkitMockMode) -eq 'compiler-failure') { $global:LASTEXITCODE=23; return 'synthetic-private-diagnostic' }
    $global:LASTEXITCODE=0; return '{"resources":[]}'
}
function Assert-CompiledTemplate { }
function Test-OnlineTarget {
    if ((Get-ToolkitMockMode) -eq 'preflight-failure') { throw 'Synthetic online preflight failed.' }
    return @{ExistingApp=$true;PlanId='synthetic-plan'}
}
function Invoke-AzJson([string[]]$Arguments) {
    Assert-Condition ($Arguments[0] -eq 'account' -and $Arguments[1] -eq 'get-access-token') 'Unexpected CLI call in deployment mock.'
    $tenant=if ((Get-ToolkitMockMode) -eq 'wrong-tenant') { '99999999-9999-4999-8999-999999999999' } else { '22222222-2222-4222-8222-222222222222' }
    return @{subscription='11111111-1111-4111-8111-111111111111';tenant=$tenant;accessToken='synthetic-arm-token'}
}
function Invoke-Arm([string]$Method, [string]$Url, $Body, [string]$Token) {
    Assert-Condition ($Token -ceq 'synthetic-arm-token') 'Token was not passed in memory.'
    if ($Url -like '*/config/appsettings/list?*') {
        return @{properties=@{UNRELATED_RETAINED_SETTING='retained';UVICORN_LIMIT_CONCURRENCY='old-value'}}
    }
    if ($Method -eq 'PUT') {
        Assert-Condition ($Body.properties.mode -ceq 'Incremental') 'Deployment mode is not incremental.'
        Assert-Condition ($Body.properties.debugSetting.detailLevel -ceq 'none') 'Server-side debug logging must be disabled.'
        $r=$Body.properties.parameters.runtimeSettings.value
        Assert-Condition ($r.UNRELATED_RETAINED_SETTING -ceq 'retained') 'Unrelated app setting lost.'
        Assert-Condition ($r.UVICORN_LIMIT_CONCURRENCY -ceq '2') 'Approved performance setting not merged.'
        Assert-Condition ($r.JWT_SECRET -ceq ('synthetic-' + ('z'*36))) 'Secret not injected in memory.'
        Assert-Condition (-not $r.ContainsKey('DIRECT_URL')) 'Migration credential leaked into runtime.'
        Assert-Condition ($r.DOCKER_REGISTRY_SERVER_URL -ceq 'https://ghcr.io') 'Private registry setting missing.'
        return @{properties=@{provisioningState='Accepted'}}
    }
    Assert-Condition ($Method -eq 'GET') 'Unexpected ARM operation in deployment mock.'
    if ((Get-ToolkitMockMode) -eq 'canceled') { return @{properties=@{provisioningState='Canceled'}} }
    if ((Get-ToolkitMockMode) -eq 'failed') { return @{properties=@{provisioningState='Failed'}} }
    if ((Get-ToolkitMockMode) -eq 'cooperative-stop') {
        $global:ToolkitCancelSignal.Set()
        return @{properties=@{provisioningState='Running'}}
    }
    return @{properties=@{provisioningState='Succeeded'}}
}
