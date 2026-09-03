$ErrorActionPreference = 'Stop'

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = (Resolve-Path (Join-Path $scriptDir '..')).Path
$awHome = if ($env:AW_HOME) { $env:AW_HOME } elseif ($env:USERPROFILE) { $env:USERPROFILE } else { [Environment]::GetFolderPath('UserProfile') }

function Remove-PathIfPresent {
  param(
    [Parameter(Mandatory = $true)]
    [string]$TargetPath
  )

  if (Test-Path -LiteralPath $TargetPath) {
    Remove-Item -LiteralPath $TargetPath -Force -Recurse
    Write-Host "Removed $TargetPath"
    return
  }

  if ([System.IO.File]::Exists($TargetPath) -or [System.IO.Directory]::Exists($TargetPath)) {
    Remove-Item -LiteralPath $TargetPath -Force -Recurse
    Write-Host "Removed $TargetPath"
  }
}

Remove-PathIfPresent (Join-Path $awHome '.agents/skills')
Remove-PathIfPresent (Join-Path $awHome '.agents/references')
Remove-PathIfPresent (Join-Path $awHome '.cursor/skills')
Remove-PathIfPresent (Join-Path $awHome '.cursor/references')
Remove-PathIfPresent (Join-Path $awHome '.claude/skills')
Remove-PathIfPresent (Join-Path $awHome '.claude/references')
Remove-PathIfPresent (Join-Path $awHome '.codex/AGENTS.md')
Remove-PathIfPresent (Join-Path $awHome '.claude/CLAUDE.md')

Remove-PathIfPresent (Join-Path $repoRoot 'AGENTS.md')
Remove-PathIfPresent (Join-Path $repoRoot 'CLAUDE.md')
Remove-PathIfPresent (Join-Path $repoRoot 'AGENT.md')
Remove-PathIfPresent (Join-Path $repoRoot '.cursor/rules/agentic-workspace.mdc')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/skills')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/references')
