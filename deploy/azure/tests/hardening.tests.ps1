function Set-SyntheticSecrets {
    foreach ($name in Get-SecretNames) { [Environment]::SetEnvironmentVariable("DLINK_$name",('synthetic-' + ('z'*36)),'Process') }
    [Environment]::SetEnvironmentVariable('DLINK_DATABASE_URL','postgresql://synthetic:synthetic-secret@pooler.synthetic.invalid/dlink?sslmode=require','Process')
    [Environment]::SetEnvironmentVariable('DLINK_UNRELATED_INPUT','preserve-synthetic-input','Process')
}
function Assert-SecretsCleared {
    foreach ($name in Get-SecretNames) { Assert-Condition (-not [Environment]::GetEnvironmentVariable("DLINK_$name",'Process')) "Owned process input survived: DLINK_$name" }
    Assert-Condition ([Environment]::GetEnvironmentVariable('DLINK_UNRELATED_INPUT','Process') -ceq 'preserve-synthetic-input') 'Unrelated process input was changed.'
}
function New-MockDeployment {
    $source=Get-Content -LiteralPath "$script:Root/deploy.ps1" -Raw
    $boundary='. "$PSScriptRoot/common.ps1"'
    Assert-Condition ($source.Contains($boundary)) 'Review dependency loading adapter.'
    $replacement=". '${script:Root}/common.ps1'`n. '$PSScriptRoot/execution-mocks.ps1'"
    $path=Join-Path $script:Work 'hardening-mock-deploy.ps1'
    Set-Content -LiteralPath $path -Value $source.Replace($boundary,$replacement) -Encoding UTF8
    return $path
}
function Invoke-MockExecute([string]$Mode='success', [hashtable]$Overrides=@{}) {
    $global:ToolkitMockMode=$Mode
    $arguments=@{ParametersPath=$script:PP;SettingsPath=$script:SP;Execute=$true;AuthorizedSubscriptionId=$script:P.subscriptionId;AuthorizedEnvironment='synthetic';AuthorizedResourceGroup=$script:P.resourceGroup;AllowExisting=$true;SecureSessionConfirmed=$true}
    foreach ($key in $Overrides.Keys) { $arguments[$key]=$Overrides[$key] }
    try { & (New-MockDeployment) @arguments } finally { $global:ToolkitMockMode='success' }
}
Test-Case 'JSON conversion preserves string and scalar arrays' {
    $map=ConvertTo-Map ('{"allowedValues":["B2"],"empty":[],"values":[1,false,null]}' | ConvertFrom-Json)
    Assert-Condition ($map.allowedValues[0] -ceq 'B2' -and $map.empty.Count -eq 0 -and $map.values[0] -eq 1 -and $map.values[1] -eq $false -and $null -eq $map.values[2]) 'JSON scalar array was corrupted.'
}
Test-Case 'failed local preflight clears owned secrets' {
    New-Fixture; Set-SyntheticSecrets; $script:S.DB_POOL_SIZE='-1'; Save-Fixture
    Expect-Failure { & "$script:Root/preflight.ps1" -ParametersPath $script:PP -SettingsPath $script:SP -CheckSecrets } '*numeric*'
    Assert-SecretsCleared
}
Test-Case 'successful checked preflight consumes owned secrets' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    $null=& "$script:Root/preflight.ps1" -ParametersPath $script:PP -SettingsPath $script:SP -CheckSecrets
    Assert-SecretsCleared
}
Test-Case 'missing parameter file still clears secrets' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    Expect-Failure { & "$script:Root/deploy.ps1" -ParametersPath (Join-Path $script:Work 'missing.json') -SettingsPath $script:SP } '*JSON input*'
    Assert-SecretsCleared
}
Test-Case 'offline deployment return clears owned secrets' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    $null=& "$script:Root/deploy.ps1" -ParametersPath $script:PP -SettingsPath $script:SP
    Assert-SecretsCleared
}
Test-Case 'incorrect explicit environment rejected and cleared' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    Expect-Failure { Invoke-MockExecute -Overrides @{AuthorizedEnvironment='another-target'} } '*does not match*'
    Assert-SecretsCleared
}
Test-Case 'incorrect explicit resource group rejected and cleared' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    Expect-Failure { Invoke-MockExecute -Overrides @{AuthorizedResourceGroup='another-rg'} } '*does not match*'
    Assert-SecretsCleared
}
Test-Case 'unconfirmed secure session rejected and cleared' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    Expect-Failure { Invoke-MockExecute -Overrides @{SecureSessionConfirmed=$false} } '*SecureSessionConfirmed*'
    Assert-SecretsCleared
}
Test-Case 'compiler native failure is masked and clears secrets' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    try { $null=Invoke-MockExecute compiler-failure; throw 'Expected failure.' } catch {
        Assert-Condition ($_.Exception.Message -like '*Bicep compilation failed*' -and $_.Exception.Message -notlike '*synthetic-private-diagnostic*') 'Compiler diagnostics leaked.'
    }
    Assert-SecretsCleared
}
Test-Case 'online preflight failure clears secrets' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    Expect-Failure { Invoke-MockExecute preflight-failure } '*preflight failed*'
    Assert-SecretsCleared
}
Test-Case 'token tenant mismatch rejected and cleared' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    Expect-Failure { Invoke-MockExecute wrong-tenant } '*token target mismatch*'
    Assert-SecretsCleared
}
Test-Case 'canceled ARM deployment clears secrets' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    Expect-Failure { Invoke-MockExecute canceled } '*Deployment failed*'
    Assert-SecretsCleared
}
Test-Case 'failed ARM deployment clears secrets' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    Expect-Failure { Invoke-MockExecute failed } '*Deployment failed*'
    Assert-SecretsCleared
}
Test-Case 'cooperative pipeline cancellation executes cleanup' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    $path=New-MockDeployment
    $signal=[Threading.ManualResetEventSlim]::new($false)
    $pipeline=[PowerShell]::Create()
    try {
        $code={
            param($Path,$Parameters,$Settings,$Signal)
            $global:ToolkitMockMode='cooperative-stop'
            $global:ToolkitCancelSignal=$Signal
            & $Path -ParametersPath $Parameters -SettingsPath $Settings -Execute -AuthorizedSubscriptionId '11111111-1111-4111-8111-111111111111' -AuthorizedEnvironment synthetic -AuthorizedResourceGroup dlink-synthetic-rg -AllowExisting -SecureSessionConfirmed
        }
        $null=$pipeline.AddScript($code.ToString()).AddArgument($path).AddArgument($script:PP).AddArgument($script:SP).AddArgument($signal)
        $async=$pipeline.BeginInvoke()
        Assert-Condition ($signal.Wait(5000)) 'Mock deployment did not reach cancellable polling.'
        $pipeline.Stop()
        try { $null=$pipeline.EndInvoke($async) } catch [Management.Automation.PipelineStoppedException] { }
        Assert-SecretsCleared
    } finally { $pipeline.Stop(); $pipeline.Dispose(); $signal.Dispose() }
}
Test-Case 'missing bootstrap evidence field rejected' {
    New-Fixture; $script:P.attestations.Remove('existingSuperAdminConfirmed')
    Expect-Failure { Validate-Fixture } '*existingSuperAdminConfirmed*'
}
Test-Case 'incorrect runtime container port rejected' {
    New-Fixture; $script:S.PORT='80'; Expect-Failure { Validate-Fixture } '*PORT*'
}
Test-Case 'image tag even with commit text rejected without digest' {
    New-Fixture; $script:P.image='ghcr.io/synthetic-team/backend:abc1234'
    Expect-Failure { Validate-Fixture } '*immutable*'
}
Test-Case 'performance approval remains mandatory' {
    New-Fixture; $script:P.attestations.performanceValuesApproved=$false
    Expect-Failure { Validate-Fixture } '*performanceValuesApproved*'
}
Test-Case 'backend schema compatibility remains mandatory' {
    New-Fixture; $script:P.attestations.schemaCompatibilityConfirmed=$false
    Expect-Failure { Validate-Fixture } '*schemaCompatibilityConfirmed*'
}
Test-Case 'planner entrypoints expose no Execute or routing switches' {
    foreach ($file in @('switch-backend.ps1','rollback.ps1')) {
        $command=Get-Command (Join-Path $script:Root $file)
        Assert-Condition (@($command.Parameters.Keys | Where-Object { $_ -match '^(Execute|Online|Delete|ChangeDns|RotateSecrets|Migrate)$' }).Count -eq 0) 'Planner exposes an execution switch.'
    }
}
Test-Case 'empty repository path segment rejected' {
    New-Fixture; $script:P.image='ghcr.io/synthetic-team/backend//@sha256:' + ('a'*64)
    Expect-Failure { Validate-Fixture } '*immutable*'
}
Test-Case 'missing secret input during preflight clears remaining inputs' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    [Environment]::SetEnvironmentVariable('DLINK_JWT_SECRET',$null,'Process')
    Expect-Failure { & "$script:Root/preflight.ps1" -ParametersPath $script:PP -SettingsPath $script:SP -CheckSecrets } '*DLINK_JWT_SECRET*'
    Assert-SecretsCleared
}
. "$script:Root/common.ps1"
Test-Case 'native launch exception is masked' {
    function az { throw 'synthetic-private-native-exception' }
    try { $null=Invoke-AzJson @('account','show'); throw 'Expected failure.' } catch {
        Assert-Condition ($_.Exception.Message -like '*native diagnostics suppressed*' -and $_.Exception.Message -notmatch 'synthetic-private-native-exception') 'Native exception leaked.'
    }
}
Test-Case 'ARM request construction exception is masked before network access' {
    # Empty HTTP method must fail locally, before SendAsync. No management request is made.
    try { $null=Invoke-Arm '' 'https://management.azure.com/synthetic' $null 'synthetic-private-token'; throw 'Expected failure.' } catch {
        Assert-Condition ($_.Exception.Message -ceq 'ARM request failed; response and request bodies suppressed.') 'ARM exception was not suppressed.'
    }
}
function global:Read-Host {
    param([string]$Prompt,[switch]$AsSecureString)
    if ($global:SyntheticPromptCanceled) { throw [OperationCanceledException]::new('Synthetic prompt canceled.') }
    $value=if ($Prompt -like '*DLINK_DATABASE_URL') { 'postgresql://synthetic:synthetic-secret@pooler.synthetic.invalid/dlink?sslmode=require' } else { 'synthetic-' + ('z'*36) }
    return ConvertTo-SecureString $value -AsPlainText -Force
}
$global:SyntheticPromptCanceled=$false
Test-Case 'interactive injection failure clears owned inputs' {
    Set-SyntheticSecrets; $global:SyntheticPromptCanceled=$true
    try { Expect-Failure { & "$script:Root/read-secrets.ps1" -SecureSessionConfirmed } '*prompt canceled*' } finally { $global:SyntheticPromptCanceled=$false }
    Assert-SecretsCleared
}
Test-Case 'interactive injection emits no secret values' {
    Set-SyntheticSecrets
    $output=@(& "$script:Root/read-secrets.ps1" -SecureSessionConfirmed)
    Assert-Condition ($output.Count -eq 0) 'Injection emitted output.'
    $map=Get-SecretMap; Assert-Condition ($map.Count -eq 6) 'Injection was incomplete.'; $map.Clear()
    Clear-OwnedSecrets; Assert-SecretsCleared
}
Test-Case 'missing explicit compiler path clears secrets' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    Expect-Failure { Invoke-MockExecute -Overrides @{BicepPath=(Join-Path $script:Work 'missing-bicep.exe')} } '*compiler path not found*'
    Assert-SecretsCleared
}
Test-Case 'verbose Execute rejected before reading secrets' {
    New-Fixture; Save-Fixture; Set-SyntheticSecrets
    Expect-Failure { Invoke-MockExecute -Overrides @{Verbose=$true} } '*Debug/verbose*'
    Assert-SecretsCleared
}
Test-Case 'empty mocked health response cannot fall through to online requests' {
    function global:Invoke-WebRequest { throw 'Unexpected network boundary in offline test.' }
    $path=Join-Path $script:Work 'empty-health.json'
    Set-Content -LiteralPath $path -Value '{}' -Encoding UTF8
    Expect-Failure { & "$script:Root/verify.ps1" -BaseUrl https://synthetic-a.azurewebsites.net -ExpectedHostname synthetic-a.azurewebsites.net -FrontendOrigin https://synthetic-campus.pages.dev -MockResponsesPath $path } '*Mock response missing*'
}
Test-Case 'explicit trusted ingress CIDR is required' {
    New-Fixture; $script:S.Remove('TRUSTED_PROXY_CIDRS')
    Expect-Failure { Validate-Fixture } '*TRUSTED_PROXY_CIDRS*'
}
Test-Case 'unrestricted forwarded-header peer trust is refused' {
    New-Fixture; $script:S.TRUSTED_PROXY_CIDRS='0.0.0.0/0'
    Expect-Failure { Validate-Fixture } '*Unrestricted*'
}
Test-Case 'schema incompatibility is rejected independently of DB connectivity' {
    $path=Join-Path $script:Work 'incompatible-schema.json'
    $responses=@{}
    foreach ($endpoint in @('/api/health/live','/api/health/ready')) {
        $responses[$endpoint]=@{status=200;body=@{ok=$true;service='dlink-fastapi-backend';database='connected';schema='incompatible'};headers=@{'Access-Control-Allow-Origin'='https://synthetic-campus.pages.dev';'Access-Control-Allow-Credentials'='true';'Access-Control-Expose-Headers'='Retry-After, X-DLink-Error-Code'}}
    }
    $responses | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $path -Encoding UTF8
    Expect-Failure { & "$script:Root/verify.ps1" -BaseUrl https://synthetic-a.azurewebsites.net -ExpectedHostname synthetic-a.azurewebsites.net -FrontendOrigin https://synthetic-campus.pages.dev -MockResponsesPath $path } '*schema*not compatible*'
}
