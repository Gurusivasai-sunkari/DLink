targetScope = 'resourceGroup'

param location string = 'indiasouthcentral'
param planName string
param webAppName string
@allowed(['B2'])
param sku string = 'B2'
param image string
@description('Pinned Redis container digest (localhost-only sidecar, no public ingress).')
param redisImage string = 'redis:7.4-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe'
param frontendOrigin string
param environmentId string = 'production'
param customApiHostname string = ''
@allowed(['1', '2'])
param uvicornWorkers string = '2'
@minValue(1)
@maxValue(10)
param databasePoolSize int = 8
@minValue(0)
@maxValue(2)
param databaseMaxOverflow int = 2
@allowed(['/api/health/live'])
param healthCheckPath string = '/api/health/live'
@description('Read-only GHCR username for pulling the private main backend image.')
param ghcrUsername string
@description('Read-only GHCR token/PAT injected securely at deploy time for main only.')
@secure()
param ghcrToken string
param tags object = {}
// Complete secrets/settings merged in memory before deployment. Never output this object.
@secure()
param runtimeSettings object

var resourceTags = union(tags, {
  'dlink-toolkit': 'PERF-06-SITECONTAINERS'
  environment: environmentId
  'planned-api-host': customApiHostname
})

var useRedis = uvicornWorkers == '2'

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
  UVICORN_WORKERS: uvicornWorkers
  REDIS_ENABLED: useRedis ? 'true' : 'false'
  REDIS_URL: useRedis ? 'redis://127.0.0.1:6379/0' : ''
  REALTIME_MANAGER: useRedis ? 'redis' : 'memory'
  RATE_LIMIT_BACKEND: useRedis ? 'redis' : 'memory'
  MULTI_INSTANCE_MODE: useRedis ? 'true' : 'false'
  DB_POOL_SIZE: useRedis ? string(databasePoolSize) : '5'
  DB_MAX_OVERFLOW: useRedis ? string(databaseMaxOverflow) : '5'
  AUTH_IDLE_DISCONNECT_SECONDS: '240'
  OMP_NUM_THREADS: '1'
  OPENBLAS_NUM_THREADS: '1'
  MKL_NUM_THREADS: '1'
  NUMEXPR_NUM_THREADS: '1'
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
      linuxFxVersion: 'SITECONTAINERS'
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

resource mainContainer 'Microsoft.Web/sites/sitecontainers@2025-03-01' = {
  parent: app
  name: 'main'
  properties: {
    image: image
    isMain: true
    targetPort: '8080'
    authType: 'UserCredentials'
    userName: ghcrUsername
    passwordSecret: ghcrToken
    inheritAppSettingsAndConnectionStrings: true
  }
}

resource redisSidecar 'Microsoft.Web/sites/sitecontainers@2025-03-01' = if (useRedis) {
  parent: app
  name: 'redis'
  properties: {
    image: redisImage
    isMain: false
    targetPort: '6379'
    authType: 'Anonymous'
    startUpCommand: 'redis-server --bind 127.0.0.1 --port 6379 --protected-mode yes --save "" --appendonly no --maxmemory 128mb --maxmemory-policy noeviction'
    inheritAppSettingsAndConnectionStrings: false
  }
}

output backendHostname string = app.properties.defaultHostName
output applicationId string = app.id
output topologyMode string = useRedis ? 'two-worker-redis-sidecar' : 'single-worker-memory-fallback'
