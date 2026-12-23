[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$ParametersPath,
    [Parameter(Mandatory=$true)][string]$SettingsPath,
    [switch]$CheckSecrets,
    [switch]$Online,
    [switch]$AllowExisting
)
. "$PSScriptRoot/common.ps1"
try {
    $validated = Test-LocalConfiguration $ParametersPath $SettingsPath -CheckSecrets:$CheckSecrets
    $tooling = @{}
    foreach ($name in @('az','bicep')) { $tooling[$name] = $null -ne (Get-Command $name -ErrorAction SilentlyContinue) }
    if ($Online) {
        $target = Test-OnlineTarget $validated.Parameters -AllowExisting:$AllowExisting
        [pscustomobject]@{ Quotas=$target.Quotas; Capacity=$target.Capacity }
    }
    [pscustomobject]@{ Valid=$true; Online=[bool]$Online; AzureCLI=$tooling.az; Bicep=$tooling.bicep; Note='Tool availability is reported offline; both tools are mandatory to execute deployment.' }
} finally { Clear-OwnedSecrets; $validated=$null }
