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

$userTargets = @(
  (Join-Path $awHome '.agents/skills'),
  (Join-Path $awHome '.agents/references'),
  (Join-Path $awHome '.cursor/skills'),
  (Join-Path $awHome '.cursor/references'),
  (Join-Path $awHome '.claude/skills'),
  (Join-Path $awHome '.claude/references'),
  (Join-Path $awHome '.codex/AGENTS.md'),
  (Join-Path $awHome '.claude/CLAUDE.md')
)

foreach ($targetPath in $userTargets) {
  Remove-PathIfPresent $targetPath
}

Remove-PathIfPresent (Join-Path $repoRoot 'AGENTS.md')
Remove-PathIfPresent (Join-Path $repoRoot 'CLAUDE.md')
Remove-PathIfPresent (Join-Path $repoRoot 'AGENT.md')
Remove-PathIfPresent (Join-Path $repoRoot '.cursor/rules/agentic-workspace.mdc')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/skills')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/references')

# The installer moves pre-existing paths to <path>.aw-backup-<timestamp> rather
# than deleting them. Backups are the user's data, so list them and leave them.
$backupsFound = $false
foreach ($targetPath in $userTargets) {
  $parentPath = Split-Path -Parent $targetPath
  $leafName = Split-Path -Leaf $targetPath
  if (-not (Test-Path -LiteralPath $parentPath)) {
    continue
  }

  foreach ($backup in Get-ChildItem -LiteralPath $parentPath -Force -Filter "$leafName.aw-backup-*") {
    if (-not $backupsFound) {
      Write-Host 'Backups made by the installer were kept. To restore one, move it back, for example:'
      $backupsFound = $true
    }
    Write-Host "  Move-Item -LiteralPath '$($backup.FullName)' -Destination '$targetPath'"
  }
}
