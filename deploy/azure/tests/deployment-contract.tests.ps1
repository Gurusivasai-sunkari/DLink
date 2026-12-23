Test-Case 'all PowerShell files parse' {
    foreach ($file in Get-ChildItem -LiteralPath $script:Root -Recurse -Filter '*.ps1') {
        $tokens=$null; $errors=$null
        $null=[Management.Automation.Language.Parser]::ParseFile($file.FullName,[ref]$tokens,[ref]$errors)
        Assert-Condition ($errors.Count -eq 0) "AST parsing failed: $($file.Name)"
    }
}
Test-Case 'template resource and container contract' {
    $b=Get-Content "$script:Root/appservice.bicep" -Raw
    Assert-Condition ($b -match "capacity: 1" -and $b -match "linuxFxVersion: 'DOCKER\|" -and $b -match "WEBSITES_PORT: '8080'" -and $b -notmatch 'sitecontainers|appCommandLine') 'Container model contract failed.'
    Assert-Condition ($b -match '@secure\(\)' -and $b -match "healthCheckPath" -and $b -match 'alwaysOn: true') 'Security/readiness contract failed.'
    Assert-Condition ($b -notmatch '(?im)^output.*(secret|runtimeSettings|password)') 'Secret output found.'
}
function global:az {
    $global:LASTEXITCODE=37
    Write-Output '{"private":"synthetic-do-not-echo"}'
}
Test-Case 'native failure checks exit code and masks diagnostics' {
    try { $null=Invoke-AzJson @('account','show'); throw 'Expected native failure.' }
    catch { Assert-Condition ($_.Exception.Message -like '*native diagnostics suppressed*' -and $_.Exception.Message -notlike '*synthetic-do-not-echo*') 'Native failure was not safely handled.' }
}
function global:az { throw 'Unexpected native command in offline mode.' }
Test-Case 'deploy defaults to offline even with az available' {
    New-Fixture; Save-Fixture
    $r=& "$script:Root/deploy.ps1" -ParametersPath $script:PP -SettingsPath $script:SP
    Assert-Condition ($r.Mode -eq 'Offline validation only') 'Deployment did not remain offline.'
}
Test-Case 'preflight offline requires no native call' {
    New-Fixture; Save-Fixture
    $r=& "$script:Root/preflight.ps1" -ParametersPath $script:PP -SettingsPath $script:SP
    Assert-Condition ($r.Valid -and -not $r.Online) 'Preflight did not remain offline.'
}
Test-Case 'Execute rejects wrong subscription before cloud call' {
    New-Fixture; Save-Fixture
    Expect-Failure { & "$script:Root/deploy.ps1" -ParametersPath $script:PP -SettingsPath $script:SP -Execute -AuthorizedSubscriptionId '33333333-3333-4333-8333-333333333333' -AuthorizedEnvironment synthetic } '*does not match*'
}
# Mock the same boundary used by online preflight. No real Azure process is invoked.
function Invoke-AzJson([string[]]$Arguments) {
    switch ($Arguments[0] + ' ' + $Arguments[1]) {
        'account show' {
            $id=if ($script:WrongAccount) { '99999999-9999-4999-8999-999999999999' } else { $script:P.subscriptionId }
            return @{id=$id; tenantId=$script:P.tenantId; state='Enabled'}
        }
        'account list-locations' { return @(@{name='southeastasia'}) }
        'provider show' { return @{registrationState='Registered'} }
        'appservice list-locations' { return @(@{name='Southeast Asia'}) }
        'group exists' { return $true }
        'resource list' { return $script:MockResources }
        'webapp list' { return @() }
        'rest --method' { return @{nameAvailable=$true;value=@()} }
        default { throw 'Unexpected mocked Azure query.' }
    }
}
$script:WrongAccount=$false
Test-Case 'online target query contract mocked' { New-Fixture; $script:MockResources=@(); $r=Test-OnlineTarget $script:P; Assert-Condition (-not $r.ExistingApp) 'Unexpected app.' }
Test-Case 'online account mismatch rejected' {
    New-Fixture; $script:WrongAccount=$true
    try { Expect-Failure { Test-OnlineTarget $script:P } '*Subscription or tenant mismatch*' } finally { $script:WrongAccount=$false }
}
Test-Case 'existing collision blocked' {
    New-Fixture; $script:MockResources=@(@{name=$script:P.webAppName; type='Microsoft.Web/sites';tags=@{}})
    Expect-Failure { Test-OnlineTarget $script:P } '*collision*'
}
Test-Case 'AllowExisting cannot adopt foreign resource' {
    New-Fixture; $script:MockResources=@(@{name=$script:P.webAppName; type='Microsoft.Web/sites';tags=@{environment='synthetic'}})
    Expect-Failure { Test-OnlineTarget $script:P -AllowExisting } '*collision*'
}
Test-Case 'mock deployment preserves settings injects secrets and observes completion' {
    New-Fixture; Save-Fixture
    foreach ($name in Get-SecretNames) { [Environment]::SetEnvironmentVariable("DLINK_$name", ('synthetic-' + ('z'*36)), 'Process') }
    [Environment]::SetEnvironmentVariable('DLINK_DATABASE_URL','postgresql://synthetic:synthetic-secret@pooler.synthetic.invalid/dlink?sslmode=require','Process')
    $source=Get-Content -LiteralPath "$script:Root/deploy.ps1" -Raw
    $boundary='. "$PSScriptRoot/common.ps1"'
    Assert-Condition ($source.Contains($boundary)) 'Dependency injection boundary changed; review test adapter.'
    $replacement=". '${script:Root}/common.ps1'`n. '$PSScriptRoot/execution-mocks.ps1'"
    # PSScriptRoot here refers to tests; no production statement is modified beyond dependency loading.
    $copy=$source.Replace($boundary,$replacement)
    $copyPath=Join-Path $script:Work 'mock-deploy.ps1'
    Set-Content -LiteralPath $copyPath -Value $copy -Encoding UTF8
    $r=& $copyPath -ParametersPath $script:PP -SettingsPath $script:SP -Execute -AuthorizedSubscriptionId $script:P.subscriptionId -AuthorizedEnvironment synthetic -AuthorizedResourceGroup $script:P.resourceGroup -AllowExisting -SecureSessionConfirmed
    Assert-Condition ($r.Status -ceq 'Succeeded') 'Mock deployment did not complete.'
    Assert-Condition (($r | ConvertTo-Json -Depth 10) -notmatch 'synthetic-arm-token|synthetic-secret|zzzzzz') 'Secret appeared in deployment output.'
    foreach ($name in Get-SecretNames) { Assert-Condition (-not [Environment]::GetEnvironmentVariable("DLINK_$name",'Process')) 'Deployment did not clear secret process variables.' }
}
