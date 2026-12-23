# Interactive process-scoped injection for one subsequent preflight or deployment invocation.
[CmdletBinding()]
param([switch]$SecureSessionConfirmed)
. "$PSScriptRoot/common.ps1"
$complete=$false
$secureInput=$null
$pointer=[IntPtr]::Zero
try {
    Assert-Condition ([bool]$SecureSessionConfirmed) 'Confirm a private session without recording, transcription, tracing or debugging.'
    Assert-Condition ($DebugPreference -eq 'SilentlyContinue' -and $VerbosePreference -eq 'SilentlyContinue') 'Debug/verbose execution is prohibited for secret injection.'
    foreach ($name in Get-SecretNames) {
        try {
            $secureInput=Read-Host -Prompt "Enter DLINK_$name" -AsSecureString
            $pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureInput)
            [Environment]::SetEnvironmentVariable("DLINK_$name",[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer),'Process')
        } finally {
            if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer); $pointer=[IntPtr]::Zero }
            if ($secureInput) { $secureInput.Dispose(); $secureInput=$null }
        }
    }
    $validatedSecrets=$null
    try { $validatedSecrets=Get-SecretMap } finally { if ($null -ne $validatedSecrets) { $validatedSecrets.Clear() } }
    $complete=$true
} finally { if (-not $complete) { Clear-OwnedSecrets } }
