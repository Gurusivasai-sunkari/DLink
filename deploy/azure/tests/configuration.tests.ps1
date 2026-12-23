Test-Case 'valid synthetic configuration' { New-Fixture; Validate-Fixture }
Test-Case 'missing configuration' { New-Fixture; $script:S.Remove('GOOGLE_CLIENT_ID'); Expect-Failure { Validate-Fixture } '*Missing runtime setting*' }
Test-Case 'invalid app name' { New-Fixture; $script:P.webAppName='bad_name'; Expect-Failure { Validate-Fixture } '*Invalid webAppName*' }
Test-Case 'invalid resource group' { New-Fixture; $script:P.resourceGroup='bad/group'; Expect-Failure { Validate-Fixture } '*Invalid resource group*' }
Test-Case 'missing secret environment variable names' {
    foreach ($name in Get-SecretNames) { [Environment]::SetEnvironmentVariable("DLINK_$name", $null, 'Process') }
    Expect-Failure { Get-SecretMap } '*DLINK_DATABASE_URL*'
}
Test-Case 'placeholder credentials rejected without disclosure' {
    foreach ($name in Get-SecretNames) { [Environment]::SetEnvironmentVariable("DLINK_$name", 'replace-private-sentinel', 'Process') }
    Expect-Failure { Get-SecretMap } '*DLINK_DATABASE_URL*'
}
Test-Case 'synthetic secret validation' {
    foreach ($name in Get-SecretNames) { [Environment]::SetEnvironmentVariable("DLINK_$name", ('synthetic-' + ('z'*36)), 'Process') }
    [Environment]::SetEnvironmentVariable('DLINK_DATABASE_URL','postgresql://synthetic:synthetic-secret@pooler.synthetic.invalid/dlink?sslmode=require','Process')
    $map=Get-SecretMap; Assert-Condition ($map.Count -eq 6) 'Secret map incomplete.'; $map.Clear()
}
Test-Case 'HTTP frontend rejected' { New-Fixture; $script:P.frontendOrigin='http://campus.pages.dev'; Expect-Failure { Validate-Fixture } '*HTTPS*' }
Test-Case 'origin path rejected' { New-Fixture; $script:P.frontendOrigin='https://campus.pages.dev/path'; Expect-Failure { Validate-Fixture } '*origin*' }
Test-Case 'localhost production URL rejected' { New-Fixture; $script:S.S3_PUBLIC_URL='https://localhost'; Expect-Failure { Validate-Fixture } '*placeholder*' }
Test-Case 'invalid pool rejected' { New-Fixture; $script:S.DB_POOL_SIZE='-1'; Expect-Failure { Validate-Fixture } '*numeric*' }
Test-Case 'noninteger pool rejected' { New-Fixture; $script:S.DB_MAX_OVERFLOW='1.5'; Expect-Failure { Validate-Fixture } '*numeric*' }
Test-Case 'Redis rejected' { New-Fixture; $script:S.REDIS_ENABLED='true'; Expect-Failure { Validate-Fixture } '*REDIS_ENABLED*' }
Test-Case 'multi-instance rejected' { New-Fixture; $script:S.MULTI_INSTANCE_MODE='true'; Expect-Failure { Validate-Fixture } '*MULTI_INSTANCE_MODE*' }
Test-Case 'capacity input rejected' { New-Fixture; $script:P.instanceCount=2; Expect-Failure { Validate-Fixture } '*Unknown parameter*' }
Test-Case 'missing image rejected' { New-Fixture; $script:P.Remove('image'); Expect-Failure { Validate-Fixture } '*parameter field*' }
Test-Case 'latest tag rejected' { New-Fixture; $script:P.image='ghcr.io/synthetic-team/backend:latest'; Expect-Failure { Validate-Fixture } '*immutable*' }
Test-Case 'development mode rejected' { New-Fixture; $script:S.ENVIRONMENT='development'; Expect-Failure { Validate-Fixture } '*ENVIRONMENT*' }
Test-Case 'migration credential setting rejected' { New-Fixture; $script:S.DIRECT_URL='synthetic-only'; Expect-Failure { Validate-Fixture } '*forbidden*' }
Test-Case 'unconfirmed startup safety rejected' { New-Fixture; $script:P.attestations.existingSuperAdminConfirmed=$false; Expect-Failure { Validate-Fixture } '*existingSuperAdminConfirmed*' }
Test-Case 'unresolved performance rejected' { New-Fixture; $script:S.DB_POOL_SIZE='__PENDING__'; Expect-Failure { Validate-Fixture } '*placeholder*' }
