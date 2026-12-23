# These tests always consume actual compiler output supplied by the local compiler runner.
. "$script:Root/template-contract.ps1"
$script:ActualCompiled=Read-JsonMap $CompiledTemplatePath
function New-CompiledFixture {
    return ConvertTo-Map (($script:ActualCompiled | ConvertTo-Json -Depth 80) | ConvertFrom-Json)
}
Test-Case 'compiled artifact matches compiler-runner source and output hashes' {
    $summary=Read-JsonMap (Join-Path (Split-Path $CompiledTemplatePath -Parent) 'compiler-summary.json')
    Assert-Condition ($summary.SourceSha256 -ceq (Get-FileHash -LiteralPath "$script:Root/appservice.bicep" -Algorithm SHA256).Hash -and $summary.CompiledSha256 -ceq (Get-FileHash -LiteralPath $CompiledTemplatePath -Algorithm SHA256).Hash) 'Compiled artifact is stale or changed; rerun the actual compiler.'
}
Test-Case 'compiled ARM complete deployment parameter and resource contract' { Assert-CompiledTemplate $script:ActualCompiled }
Test-Case 'compiled ARM has exactly one Basic B2 plan and one web app' {
    $plans=@($script:ActualCompiled.resources | Where-Object { $_.type -eq 'Microsoft.Web/serverfarms' })
    $apps=@($script:ActualCompiled.resources | Where-Object { $_.type -eq 'Microsoft.Web/sites' })
    Assert-Condition ($plans.Count -eq 1 -and $apps.Count -eq 1 -and $script:ActualCompiled.resources.Count -eq 2 -and $plans[0].sku.capacity -eq 1 -and $plans[0].sku.tier -eq 'Basic' -and $script:ActualCompiled.parameters.sku.allowedValues[0] -eq 'B2') 'Incorrect B2 resource inventory.'
}
Test-Case 'compiled ARM secureObject has no default or credential output' {
    Assert-Condition ($script:ActualCompiled.parameters.runtimeSettings.type -ceq 'secureObject' -and -not $script:ActualCompiled.parameters.runtimeSettings.ContainsKey('defaultValue')) 'Secure parameter protection failed.'
    Assert-Condition (($script:ActualCompiled.outputs | ConvertTo-Json -Depth 20) -notmatch 'runtimeSettings|JWT_SECRET|PASSWORD|DATABASE_URL') 'Credential-bearing output found.'
}
Test-Case 'compiled ARM unexpected paid resource rejected' {
    $t=New-CompiledFixture; $t.resources+=@{type='Microsoft.Storage/storageAccounts'}
    Expect-Failure { Assert-CompiledTemplate $t } '*exactly two resources*'
}
Test-Case 'compiled ARM resource substitution rejected' {
    $t=New-CompiledFixture; $t.resources[0].type='Microsoft.Cache/redis'
    Expect-Failure { Assert-CompiledTemplate $t } '*resource inventory*'
}
Test-Case 'compiled ARM incorrect port rejected' {
    $t=New-CompiledFixture; $t.variables.enforcedSettings.WEBSITES_PORT='4000'
    Expect-Failure { Assert-CompiledTemplate $t } '*WEBSITES_PORT*'
}
Test-Case 'compiled ARM multiple instances rejected' {
    $t=New-CompiledFixture; $t.resources[0].sku.capacity=2
    Expect-Failure { Assert-CompiledTemplate $t } '*single-instance*'
}
Test-Case 'compiled ARM insecure secret parameter rejected' {
    $t=New-CompiledFixture; $t.parameters.runtimeSettings.type='object'
    Expect-Failure { Assert-CompiledTemplate $t } '*parameter type*'
}
Test-Case 'compiled ARM secret default rejected' {
    $t=New-CompiledFixture; $t.parameters.runtimeSettings.defaultValue=@{JWT_SECRET='synthetic-only'}
    Expect-Failure { Assert-CompiledTemplate $t } '*secure runtime parameter*'
}
Test-Case 'compiled ARM secret-bearing output rejected' {
    $t=New-CompiledFixture; $t.outputs.backendHostname.value="[parameters('runtimeSettings').JWT_SECRET]"
    Expect-Failure { Assert-CompiledTemplate $t } '*hostname output*'
}
Test-Case 'compiled ARM startup migration override rejected' {
    $t=New-CompiledFixture; $t.resources[1].properties.siteConfig.appCommandLine='alembic upgrade head'
    Expect-Failure { Assert-CompiledTemplate $t } '*siteConfig*'
}
Test-Case 'compiled ARM reversed settings union rejected' {
    $t=New-CompiledFixture; $t.resources[1].properties.siteConfig.copy[0].count="[length(items(union(variables('enforcedSettings'), parameters('runtimeSettings'))))]"
    Expect-Failure { Assert-CompiledTemplate $t } '*merge order*'
}
Test-Case 'compiled ARM incorrect image binding rejected' {
    $t=New-CompiledFixture; $t.resources[1].properties.siteConfig.linuxFxVersion='DOCKER|ghcr.io/synthetic-team/backend:latest'
    Expect-Failure { Assert-CompiledTemplate $t } '*container/startup/health*'
}
Test-Case 'compiled ARM hidden nested resource rejected' {
    $t=New-CompiledFixture; $t.resources[1].resources=@(@{type='config';name='unsafe'})
    Expect-Failure { Assert-CompiledTemplate $t } '*application fields*'
}
