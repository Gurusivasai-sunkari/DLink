Test-Case 'rollback is plan-only' {
    $r=& "$script:Root/rollback.ps1" -PreviousImage ('ghcr.io/synthetic-team/backend@sha256:' + ('b'*64)) -SchemaCompatibility unknown -BackendIdentifier synthetic-source
    Assert-Condition ($r.Mode -eq 'PLAN ONLY' -and $r.Blocked) 'Rollback safety failed.'
}
Test-Case 'switch is plan-only and schema gated' {
    $r=& "$script:Root/switch-backend.ps1" -ExistingBackend synthetic-source -ReplacementBackend synthetic-replacement -ExistingApiHostname synthetic-a.azurewebsites.net -ReplacementHostname synthetic-b.azurewebsites.net -Image ('ghcr.io/synthetic-team/backend@sha256:' + ('a'*64)) -SchemaCompatibility unknown -AuthorizedSubscriptionId '11111111-1111-4111-8111-111111111111' -MaintenanceWindow '2099-01-01T00:00Z/01:00Z'
    Assert-Condition ($r.Mode -eq 'PLAN ONLY' -and $r.Blocked -and $r.Sequence.Count -gt 8) 'Switch planning failed.'
}
Test-Case 'verify default makes no requests' {
    $r=& "$script:Root/verify.ps1" -BaseUrl https://synthetic-a.azurewebsites.net -ExpectedHostname synthetic-a.azurewebsites.net -FrontendOrigin https://synthetic-campus.pages.dev
    Assert-Condition ($r.Mode -eq 'Offline plan') 'Verification did not remain offline.'
}
Test-Case 'online verify requires separate authorization' {
    Expect-Failure { & "$script:Root/verify.ps1" -BaseUrl https://synthetic-a.azurewebsites.net -ExpectedHostname synthetic-a.azurewebsites.net -FrontendOrigin https://synthetic-campus.pages.dev -Online } '*Authorized*'
}
Test-Case 'mock actual liveness/readiness/CORS contracts' {
    $script:Mock=@{}
    foreach ($path in @('/api/health/live','/api/health/ready')) {
        $script:Mock[$path]=@{status=200;body=@{ok=$true;service='dlink-fastapi-backend';database='connected';schema='compatible'};headers=@{'Access-Control-Allow-Origin'='https://synthetic-campus.pages.dev';'Access-Control-Allow-Credentials'='true';'Access-Control-Expose-Headers'='Retry-After, X-DLink-Error-Code'}}
    }
    $script:MP=Join-Path $script:Work 'responses.json'
    $script:Mock | ConvertTo-Json -Depth 10 | Set-Content -Encoding UTF8 $script:MP
    $r=& "$script:Root/verify.ps1" -BaseUrl https://synthetic-a.azurewebsites.net -ExpectedHostname synthetic-a.azurewebsites.net -FrontendOrigin https://synthetic-campus.pages.dev -MockResponsesPath $script:MP
    Assert-Condition ($r.Passed -and $r.Mode -eq 'Mocked') 'Mocked verification failed.'
}
Test-Case 'mock readiness failure rejected' {
    $script:Mock['/api/health/ready'].body.database='unreachable'
    $script:Mock | ConvertTo-Json -Depth 10 | Set-Content -Encoding UTF8 $script:MP
    Expect-Failure { & "$script:Root/verify.ps1" -BaseUrl https://synthetic-a.azurewebsites.net -ExpectedHostname synthetic-a.azurewebsites.net -FrontendOrigin https://synthetic-campus.pages.dev -MockResponsesPath $script:MP } '*not ready*'
}
Test-Case 'unsupported version assertion rejected' {
    Expect-Failure { & "$script:Root/verify.ps1" -BaseUrl https://synthetic-a.azurewebsites.net -ExpectedHostname synthetic-a.azurewebsites.net -FrontendOrigin https://synthetic-campus.pages.dev -ExpectedVersion 1.0.0 } '*no application version*'
}
Test-Case 'planner source contains no execution commands' {
    foreach ($name in @('switch-backend.ps1','rollback.ps1')) {
        $tokens=$null; $errors=$null
        $ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $script:Root $name),[ref]$tokens,[ref]$errors)
        $commands=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.CommandAst]},$true) | ForEach-Object { $_.GetCommandName() })
        Assert-Condition (@($commands | Where-Object { $_ -match '^(az|docker|Invoke-Arm|Invoke-AzJson|Invoke-WebRequest|Remove-Item|Set-Content)$' }).Count -eq 0) 'Planner has execution capability.'
    }
}
