[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$PreviousImage,
    [Parameter(Mandatory=$true)][ValidateSet('confirmed','unknown','incompatible')][string]$SchemaCompatibility,
    [Parameter(Mandatory=$true)][string]$BackendIdentifier
)
. "$PSScriptRoot/common.ps1"
Assert-ImageReference $PreviousImage
Assert-Condition (-not (Test-Placeholder $BackendIdentifier)) 'Backend identifier required.'
[pscustomobject]@{
    Mode='PLAN ONLY'; Backend=$BackendIdentifier; Image=$PreviousImage; Blocked=($SchemaCompatibility -ne 'confirmed')
    Steps=@('Fence traffic and preserve diagnostics without exposing secrets.','Check current schema and all writes since release/backup against previous code. Unknown or incompatible schema blocks rollback.','Restore reviewed nonsecret settings and intentionally preserved secrets from authorized secure records.','Prepare parameters with previous digest; run offline preflight.','After separate approval, run deploy.ps1 -Execute -AllowExisting with explicit target and all prerequisite gates.','Run authorized verify.ps1 and application checks; reconnect clients and reconcile durable history.','For host rollback, fence replacement before routing to original; account for DNS caches and TLS.','Never downgrade migrations or restore an old database snapshot just because deployment failed.')
}
