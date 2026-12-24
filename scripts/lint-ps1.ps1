<#
.SYNOPSIS
  PSScriptAnalyzer over the PowerShell scripts of scripts/, the same locally (.testing.lua) and in the CI.
.DESCRIPTION
  Exit 0: no finding (or, with -Changed, nothing to check); 1: findings; 3: the module is not on this machine, so
  nothing was checked. Only -Install (the CI) installs it.
.PARAMETER Changed
  Check only when a .ps1 was changed: since origin/main, in the last commit or in the working tree. When git cannot
  say, it checks.
#>
param([switch]$Changed, [switch]$Install, [string]$Version = '1.24.0')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

function Test-ScriptChange {
  foreach ($range in @(@('origin/main...HEAD'), @('HEAD~1', 'HEAD'), @('HEAD'))) {
    $files = git -C $root diff --name-only @range -- '*.ps1' 2>$null
    if ($LASTEXITCODE -ne 0 -or $files) { return $true }
  }
  $new = git -C $root ls-files --others --exclude-standard -- '*.ps1' 2>$null
  return ($LASTEXITCODE -ne 0 -or [bool]$new)
}

if ($Changed -and -not (Test-ScriptChange)) {
  Write-Output 'n/a  no PowerShell script was changed'
  exit 0
}
if ($Install) {
  Install-Module PSScriptAnalyzer -RequiredVersion $Version -Scope CurrentUser -Force
} elseif (-not (Get-Module -ListAvailable PSScriptAnalyzer | Where-Object Version -EQ $Version)) {
  Write-Output "n/a  PSScriptAnalyzer $Version is not installed on this machine; the scripts were not checked"
  exit 3
}
Import-Module PSScriptAnalyzer -RequiredVersion $Version
$found = @(Invoke-ScriptAnalyzer -Path $PSScriptRoot -Recurse -Severity Error, Warning)
$found | Format-Table RuleName, ScriptName, Line, Message -AutoSize -Wrap | Out-String -Width 160 | Write-Output
Write-Output "$($found.Count) finding(s)"
if ($found) { exit 1 }
