targetScope = 'resourceGroup'

param location string
param planName string
param webAppName string
@allowed(['B2'])
param sku string = 'B2'
param image string
param frontendOrigin string
param environmentId string
param customApiHostname string = ''
@allowed(['/api/health/ready'])
param healthCheckPath string = '/api/health/ready'
param tags object = {}
// Complete settings merged in memory by deploy.ps1. Never output this object.
@secure()
param runtimeSettings object

var resourceTags = union(tags, {
  'dlink-toolkit': 'FINAL-05C.2'
  environment: environmentId
  // Inventory only: DNS, hostname binding and certificate are manual operations.
  'planned-api-host': customApiHostname
})

// Applied last so caller settings cannot override the hosting safety contract.
var enforcedSettings = {
  FRONTEND_URL: frontendOrigin
  ENVIRONMENT: 'production'
  PORT: '8080'
  WEBSITES_PORT: '8080'
  WEBSITES_ENABLE_APP_SERVICE_STORAGE: 'false'
  WEBSITES_CONTAINER_START_TIME_LIMIT: '600'
  WEBSITE_WARMUP_PATH: '/api/health/ready'
  WEBSITE_WARMUP_STATUSES: '200'
  REDIS_ENABLED: 'false'
  REALTIME_MANAGER: 'memory'
  RATE_LIMIT_BACKEND: 'memory'
  MULTI_INSTANCE_MODE: 'false'
}

resource plan 'Microsoft.Web/serverfarms@2025-03-01' = {
  name: planName
  location: location
  kind: 'linux'
  tags: resourceTags
  sku: {
    name: sku
    tier: 'Basic'
    capacity: 1
  }
  properties: {
    reserved: true
    perSiteScaling: false
    elasticScaleEnabled: false
    maximumElasticWorkerCount: 1
  }
}

resource app 'Microsoft.Web/sites@2025-03-01' = {
  name: webAppName
  location: location
  kind: 'app,linux,container'
  tags: resourceTags
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    clientAffinityEnabled: false
    siteConfig: {
      linuxFxVersion: 'DOCKER|${image}'
      alwaysOn: true
      healthCheckPath: healthCheckPath
      minTlsVersion: '1.2'
      scmMinTlsVersion: '1.2'
      ftpsState: 'Disabled'
      httpLoggingEnabled: false
      detailedErrorLoggingEnabled: false
      requestTracingEnabled: false
      appSettings: [for setting in items(union(runtimeSettings, enforcedSettings)): {
        name: setting.key
        value: string(setting.value)
      }]
    }
  }
}

output backendHostname string = app.properties.defaultHostName
output applicationId string = app.id
