[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$ExistingBackend,
    [Parameter(Mandatory=$true)][string]$ReplacementBackend,
    [Parameter(Mandatory=$true)][string]$ExistingApiHostname,
    [Parameter(Mandatory=$true)][string]$ReplacementHostname,
    [string]$StableHostname,
    [Parameter(Mandatory=$true)][string]$Image,
    [Parameter(Mandatory=$true)][ValidateSet('confirmed','unknown','incompatible')][string]$SchemaCompatibility,
    [Parameter(Mandatory=$true)][guid]$AuthorizedSubscriptionId,
    [Parameter(Mandatory=$true)][string]$MaintenanceWindow
)
. "$PSScriptRoot/common.ps1"
Assert-Condition ($ExistingBackend -ne $ReplacementBackend -and -not (Test-Placeholder $ExistingBackend) -and -not (Test-Placeholder $ReplacementBackend)) 'Distinct real backend identifiers required.'
foreach ($hostName in @($ExistingApiHostname,$ReplacementHostname)) { Assert-Origin "https://$hostName" 'backend hostname' }
if ($StableHostname) { Assert-Origin "https://$StableHostname" 'stable hostname' }
Assert-ImageReference $Image
Assert-Condition ($AuthorizedSubscriptionId -ne [guid]::Empty -and -not (Test-Placeholder $MaintenanceWindow)) 'Authorized subscription and maintenance window required.'
[pscustomobject]@{
    Mode='PLAN ONLY'; Source=$ExistingBackend; Replacement=$ReplacementBackend
    Subscription=$AuthorizedSubscriptionId; Image=$Image; Window=$MaintenanceWindow
    Blocked=($SchemaCompatibility -ne 'confirmed')
    HealthRequirements=@('/api/health/live: 200, ok=true, service=dlink-fastapi-backend','/api/health/ready: 200, database=connected','CORS, token continuity, signed media, Socket.IO: authorized rehearsal required')
    Sequence=@(
        'Inventory image, schema, settings and external service ownership; confirm backup restore readiness without copying user data.'
        'Confirm existing super admin; replacement startup can write otherwise. No supported startup write-disable flag exists.'
        'Build replacement with no public user traffic. Validation against production is not guaranteed write-free; startup bootstrap and Socket.IO revalidation must be reviewed.'
        'Before replacement startup, ensure source requests/background work are drained or use isolated dependencies. No active-active realtime serving.'
        'Announce maintenance; stop client submissions through separately authorized traffic controls. Wait for HTTP writes and upload completion, message acknowledgements and durable cleanup transactions.'
        'Record unresolved message/upload IDs; read persisted history after reconnect before retrying uncertain writes. Do not blindly resend.'
        'Separately authorized operator quiesces source, disconnects sockets and fences source traffic including old generated hostname and cached DNS paths.'
        'Confirm source no longer serves users; activate replacement only after schema and health gates pass. Rate limits, rooms, connections and caches start empty.'
        $(if ($StableHostname) { 'Manually validate stable hostname ownership/TLS; change routing after source is fenced. DNS TTL is not a traffic fence.' } else { 'Manually change VITE_API_URL and rebuild/release frontend to replacement generated hostname; old clients must remain fenced.' })
        'Reconnect clients; reconcile persisted chat, notifications, memberships and media cleanup metadata; validate complete migration-checklist.md.'
        'Keep original image/resources for approved rollback; retire only with separate approval and plan-level billing verification.'
    )
}
