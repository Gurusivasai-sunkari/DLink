# Fail-closed checks for the actual Bicep compiler output; no ARM expression execution.
function Get-DeploymentParameterNames {
    return @('location','planName','webAppName','sku','image','frontendOrigin','environmentId','customApiHostname','healthCheckPath','tags','runtimeSettings')
}
function Assert-ExactKeys($Map, [string[]]$Names, [string]$Context) {
    Assert-Condition ($Map -is [System.Collections.IDictionary]) "Compiled ARM contract: $Context must be an object."
    Assert-Condition ($Map.PSBase.Count -eq $Names.Count -and @($Map.Keys | Where-Object { $_ -cnotin $Names }).Count -eq 0) "Compiled ARM contract: unexpected $Context fields."
}
function Assert-CompiledTemplate($Template) {
    $t=ConvertTo-Map $Template
    Assert-ExactKeys $t @('$schema','contentVersion','metadata','parameters','variables','resources','outputs') 'template'
    Assert-ExactKeys $t.parameters (Get-DeploymentParameterNames) 'parameters'
    foreach ($name in Get-DeploymentParameterNames) {
        $expectedType=if ($name -eq 'runtimeSettings') { 'secureObject' } elseif ($name -eq 'tags') { 'object' } else { 'string' }
        Assert-Condition ($t.parameters[$name].type -ceq $expectedType) 'Compiled ARM contract: parameter type mismatch.'
    }
    Assert-ExactKeys $t.parameters.runtimeSettings @('type') 'secure runtime parameter'
    Assert-Condition (@($t.parameters.sku.allowedValues).Count -eq 1 -and $t.parameters.sku.allowedValues[0] -ceq 'B2') 'Compiled ARM contract: only B2 may be selected.'
    Assert-Condition (@($t.parameters.healthCheckPath.allowedValues).Count -eq 1 -and $t.parameters.healthCheckPath.allowedValues[0] -ceq '/api/health/live') 'Compiled ARM contract: recurring liveness path changed.'
    Assert-ExactKeys $t.variables @('resourceTags','enforcedSettings') 'variables'
    Assert-Condition ($t.variables.resourceTags -ceq "[union(parameters('tags'), createObject('dlink-toolkit', 'FINAL-05C.2', 'environment', parameters('environmentId'), 'planned-api-host', parameters('customApiHostname')))]") 'Compiled ARM contract: resource tag expression changed.'
    $fixed=@{
        FRONTEND_URL="[parameters('frontendOrigin')]";ENVIRONMENT='production';PORT='8080';WEBSITES_PORT='8080'
        WEBSITES_ENABLE_APP_SERVICE_STORAGE='false';WEBSITES_CONTAINER_START_TIME_LIMIT='600'
        WEBSITE_WARMUP_PATH='/api/health/ready';WEBSITE_WARMUP_STATUSES='200'
        REDIS_ENABLED='false';REALTIME_MANAGER='memory';RATE_LIMIT_BACKEND='memory';MULTI_INSTANCE_MODE='false'
    }
    Assert-ExactKeys $t.variables.enforcedSettings @($fixed.Keys) 'enforced settings'
    foreach ($name in $fixed.Keys) { Assert-Condition ($t.variables.enforcedSettings[$name] -ceq $fixed[$name]) "Compiled ARM contract: enforced $name changed." }
    Assert-Condition ($t.resources -is [array] -and $t.resources.Count -eq 2) 'Compiled ARM contract: exactly two resources are required.'
    $plan=@($t.resources | Where-Object { $_.type -ceq 'Microsoft.Web/serverfarms' })
    $app=@($t.resources | Where-Object { $_.type -ceq 'Microsoft.Web/sites' })
    Assert-Condition ($plan.Count -eq 1 -and $app.Count -eq 1) 'Compiled ARM contract: unexpected resource inventory.'
    $plan=$plan[0]; $app=$app[0]
    Assert-ExactKeys $plan @('type','apiVersion','name','location','kind','tags','sku','properties') 'plan'
    Assert-ExactKeys $app @('type','apiVersion','name','location','kind','tags','properties','dependsOn') 'application'
    foreach ($r in @($plan,$app)) {
        Assert-Condition ($r.apiVersion -ceq '2025-03-01' -and $r.location -ceq "[parameters('location')]" -and $r.tags -ceq "[variables('resourceTags')]") 'Compiled ARM contract: resource version/location/tags changed.'
    }
    Assert-Condition ($plan.name -ceq "[parameters('planName')]" -and $plan.kind -ceq 'linux') 'Compiled ARM contract: Linux plan changed.'
    Assert-ExactKeys $plan.sku @('name','tier','capacity') 'plan SKU'
    Assert-Condition ($plan.sku.name -ceq "[parameters('sku')]" -and $plan.sku.tier -ceq 'Basic' -and $plan.sku.capacity -eq 1) 'Compiled ARM contract: single-instance Basic B2 required.'
    Assert-ExactKeys $plan.properties @('reserved','perSiteScaling','elasticScaleEnabled','maximumElasticWorkerCount') 'plan properties'
    Assert-Condition ($plan.properties.reserved -eq $true -and $plan.properties.perSiteScaling -eq $false -and $plan.properties.elasticScaleEnabled -eq $false -and $plan.properties.maximumElasticWorkerCount -eq 1) 'Compiled ARM contract: plan scaling changed.'
    Assert-Condition ($app.name -ceq "[parameters('webAppName')]" -and $app.kind -ceq 'app,linux,container') 'Compiled ARM contract: application kind/name changed.'
    $planId="[resourceId('Microsoft.Web/serverfarms', parameters('planName'))]"
    Assert-Condition (@($app.dependsOn).Count -eq 1 -and $app.dependsOn[0] -ceq $planId) 'Compiled ARM contract: plan dependency changed.'
    Assert-ExactKeys $app.properties @('serverFarmId','httpsOnly','clientAffinityEnabled','siteConfig') 'application properties'
    Assert-Condition ($app.properties.serverFarmId -ceq $planId -and $app.properties.httpsOnly -eq $true -and $app.properties.clientAffinityEnabled -eq $false) 'Compiled ARM contract: HTTPS or plan binding changed.'
    $c=$app.properties.siteConfig
    Assert-ExactKeys $c @('copy','linuxFxVersion','alwaysOn','healthCheckPath','minTlsVersion','scmMinTlsVersion','ftpsState','httpLoggingEnabled','detailedErrorLoggingEnabled','requestTracingEnabled') 'siteConfig'
    Assert-Condition ($c.linuxFxVersion -ceq "[format('DOCKER|{0}', parameters('image'))]" -and $c.alwaysOn -eq $true -and $c.healthCheckPath -ceq "[parameters('healthCheckPath')]") 'Compiled ARM contract: container/startup/health changed.'
    Assert-Condition ($c.minTlsVersion -ceq '1.2' -and $c.scmMinTlsVersion -ceq '1.2' -and $c.ftpsState -ceq 'Disabled') 'Compiled ARM contract: TLS/FTP changed.'
    Assert-Condition ($c.httpLoggingEnabled -eq $false -and $c.detailedErrorLoggingEnabled -eq $false -and $c.requestTracingEnabled -eq $false) 'Compiled ARM contract: logging changed.'
    Assert-Condition (@($c.copy).Count -eq 1) 'Compiled ARM contract: unexpected property copies.'
    $copy=$c.copy[0]
    Assert-ExactKeys $copy @('name','count','input') 'app-settings copy'
    $items="items(union(parameters('runtimeSettings'), variables('enforcedSettings')))"
    Assert-Condition ($copy.name -ceq 'appSettings' -and $copy.count -ceq "[length($items)]") 'Compiled ARM contract: settings merge order changed.'
    Assert-ExactKeys $copy.input @('name','value') 'app-settings copy input'
    Assert-Condition ($copy.input.name -ceq "[$items[copyIndex('appSettings')].key]" -and $copy.input.value -ceq "[string($items[copyIndex('appSettings')].value)]") 'Compiled ARM contract: settings mapping changed.'
    Assert-ExactKeys $t.outputs @('backendHostname','applicationId') 'outputs'
    Assert-Condition ($t.outputs.backendHostname.type -ceq 'string' -and $t.outputs.backendHostname.value -ceq "[reference(resourceId('Microsoft.Web/sites', parameters('webAppName')), '2025-03-01').defaultHostName]") 'Compiled ARM contract: hostname output changed.'
    Assert-Condition ($t.outputs.applicationId.type -ceq 'string' -and $t.outputs.applicationId.value -ceq "[resourceId('Microsoft.Web/sites', parameters('webAppName'))]") 'Compiled ARM contract: ID output changed.'
    foreach ($output in $t.outputs.Values) { Assert-ExactKeys $output @('type','value') 'output' }
}
