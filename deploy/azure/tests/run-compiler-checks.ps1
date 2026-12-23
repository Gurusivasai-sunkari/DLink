# Explicit local compilation only. No downloads, Azure CLI, login, restore or cloud request.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$BicepPath,
    [Parameter(Mandatory=$true)][string]$ReportDirectory
)
. "$PSScriptRoot/../common.ps1"
Assert-Condition (Test-Path -LiteralPath $BicepPath -PathType Leaf) 'Standalone compiler not found.'
$destination=[IO.Path]::GetFullPath($ReportDirectory)
$temporaryRoot=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
Assert-Condition ($destination.StartsWith($temporaryRoot,[StringComparison]::OrdinalIgnoreCase)) 'Generated compiler files must stay in a dedicated temporary directory.'
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$templatePath=Join-Path $destination 'appservice.json'
$sourcePath=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../appservice.bicep'))
$version=(& $BicepPath --version) -join "`n"
if ($LASTEXITCODE -ne 0) { throw 'Compiler version command failed.' }
foreach ($command in @('build','lint')) {
    $arguments=@($command,$sourcePath,'--no-restore')
    if ($command -eq 'build') { $arguments+=@('--outfile',$templatePath) }
    $diagnostics=@(& $BicepPath @arguments 2>&1)
    $code=$LASTEXITCODE
    [IO.File]::WriteAllLines((Join-Path $destination "$command.txt"),[string[]]@($diagnostics | ForEach-Object { [string]$_ }))
    Assert-Condition ($code -eq 0 -and $diagnostics.Count -eq 0) "Bicep $command returned errors or warnings; review the temporary diagnostic log."
}
$compiled=Read-JsonMap $templatePath
Assert-CompiledTemplate $compiled
$summary=@{
    Compiler=$version; Build='Passed'; Lint='Passed'; Diagnostics=0
    Resources=@($compiled.resources | ForEach-Object { $_.type }); ParameterContract='Passed'
    SourceSha256=(Get-FileHash -LiteralPath $sourcePath -Algorithm SHA256).Hash
    CompiledSha256=(Get-FileHash -LiteralPath $templatePath -Algorithm SHA256).Hash
}
$summary | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $destination 'compiler-summary.json') -Encoding UTF8
[pscustomobject]$summary
