$ErrorActionPreference = 'Stop'

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = (Resolve-Path (Join-Path $scriptDir '..')).Path
$awHome = if ($env:AW_HOME) { $env:AW_HOME } elseif ($env:USERPROFILE) { $env:USERPROFILE } else { [Environment]::GetFolderPath('UserProfile') }
$awCodexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $awHome '.codex' }
$awCodexHome = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($awCodexHome)

function Require-Command {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Name
  )

  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Missing required command: $Name"
  }
}

# One timestamp per run so every backup from the same install sorts together.
$backupStamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$script:backupCount = 0

# Returns the item at a path without following links, including dangling links
# that Test-Path reports as missing; $null when nothing is there.
function Get-LinkAwareItem {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Path
  )

  return Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
}

# Moves an existing path aside instead of deleting it. The suffix counter only
# matters when two runs land in the same second.
function Backup-ExistingPath {
  param(
    [Parameter(Mandatory = $true)]
    [string]$TargetPath
  )

  $backupPath = "$TargetPath.aw-backup-$backupStamp"
  $suffix = 1
  while (Get-LinkAwareItem -Path $backupPath) {
    $backupPath = "$TargetPath.aw-backup-$backupStamp-$suffix"
    $suffix++
  }

  Move-Item -LiteralPath $TargetPath -Destination $backupPath
  $script:backupCount++
  Write-Host "Backed up $TargetPath -> $backupPath"
}

# Links TargetPath to SourcePath. A link that already points at SourcePath is
# left alone, so re-runs are idempotent; anything else at TargetPath (a real
# file or directory, or a link elsewhere) is backed up, never deleted.
function New-WorkspaceLink {
  param(
    [Parameter(Mandatory = $true)]
    [string]$SourcePath,
    [Parameter(Mandatory = $true)]
    [string]$TargetPath
  )

  $existing = Get-LinkAwareItem -Path $TargetPath
  if ($existing -and $existing.LinkType) {
    # Windows PowerShell returns Target as an array; PowerShell 7 as a string.
    $currentTarget = @($existing.Target)[0]
    if ($currentTarget -and [System.IO.Path]::GetFullPath($currentTarget) -eq [System.IO.Path]::GetFullPath($SourcePath)) {
      return
    }
  }

  $parentPath = Split-Path -Parent $TargetPath
  if ($parentPath) {
    New-Item -ItemType Directory -Force -Path $parentPath | Out-Null
  }

  if ($existing) {
    Backup-ExistingPath -TargetPath $TargetPath
  }

  try {
    New-Item -ItemType SymbolicLink -Path $TargetPath -Target $SourcePath | Out-Null
  } catch {
    throw "Failed to create symlink at '$TargetPath'. Enable Developer Mode or run PowerShell with permission to create symbolic links. Original error: $($_.Exception.Message)"
  }
}

# Codex refuses to spawn roles loaded from symlinked TOMLs.
function Install-CodexRole {
  param([string]$SourcePath, [string]$TargetPath)

  $existing = Get-LinkAwareItem -Path $TargetPath
  $replaceLink = $false
  $replaceCopy = $false
  if ($existing -and $existing.LinkType -eq 'SymbolicLink') {
    $currentTarget = @($existing.Target)[0]
    # Only a link to this absolute source path is owned by the old installer.
    $replaceLink = $currentTarget -eq $SourcePath
  } elseif ($existing -and -not $existing.PSIsContainer -and -not ($existing.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    $roleName = [IO.Path]::GetFileNameWithoutExtension($SourcePath)
    $expectedHeader = "# Generated from .aw_registry/workspace/agents/$roleName.md by scripts/sync-instructions.mjs; do not edit."
    $replaceCopy = (Get-Content -LiteralPath $TargetPath -TotalCount 1) -ceq $expectedHeader
    if ($replaceCopy -and -not $existing.LinkType -and
        (Get-FileHash -LiteralPath $TargetPath).Hash -eq (Get-FileHash -LiteralPath $SourcePath).Hash) {
      return
    }
  }

  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $TargetPath) | Out-Null
  $stagedPath = "$TargetPath.aw-install-$([guid]::NewGuid())"
  try {
    Copy-Item -LiteralPath $SourcePath -Destination $stagedPath
    if ($replaceCopy) {
      # Use the empty backup path accepted by File.Replace through PowerShell.
      [IO.File]::Replace($stagedPath, $TargetPath, [NullString]::Value)
      return
    }
    if ($replaceLink) {
      [IO.File]::Delete($TargetPath)
    } elseif ($existing) {
      Backup-ExistingPath -TargetPath $TargetPath
    }
    [IO.File]::Move($stagedPath, $TargetPath)
  } finally {
    [IO.File]::Delete($stagedPath)
  }
}

Require-Command -Name 'node'

Push-Location $repoRoot
try {
  & node 'scripts/sync-rules.mjs'
  if ($LASTEXITCODE -ne 0) { throw 'sync-rules failed' }
  & node 'scripts/sync-instructions.mjs'
  if ($LASTEXITCODE -ne 0) { throw 'sync-instructions failed' }
  & node 'scripts/sync-skills.mjs'
  if ($LASTEXITCODE -ne 0) { throw 'sync-skills failed' }
} finally {
  Pop-Location
}

$agentsSkillsSource = Join-Path $repoRoot '.agents/skills'
$agentsReferencesSource = Join-Path $repoRoot '.agents/references'
# User-level instructions are the small global files; domain rules load by
# file path through ~/.claude/rules.
$codexInstructionsSource = Join-Path $repoRoot '.agents/global/AGENTS.md'
$claudeInstructionsSource = Join-Path $repoRoot '.agents/global/CLAUDE.md'
$claudeRulesSource = Join-Path $repoRoot '.agents/rules'
$agentsSkillsTarget = Join-Path $awHome '.agents/skills'
$agentsReferencesTarget = Join-Path $awHome '.agents/references'
$cursorSkillsTarget = Join-Path $awHome '.cursor/skills'
$cursorReferencesTarget = Join-Path $awHome '.cursor/references'
$claudeSkillsTarget = Join-Path $awHome '.claude/skills'
$claudeReferencesTarget = Join-Path $awHome '.claude/references'
$codexInstructionsTarget = Join-Path $awCodexHome 'AGENTS.md'
$claudeInstructionsTarget = Join-Path $awHome '.claude/CLAUDE.md'
$claudeRulesTarget = Join-Path $awHome '.claude/rules'

New-WorkspaceLink -SourcePath $agentsSkillsSource -TargetPath $agentsSkillsTarget
New-WorkspaceLink -SourcePath $agentsReferencesSource -TargetPath $agentsReferencesTarget
New-WorkspaceLink -SourcePath $agentsSkillsSource -TargetPath $cursorSkillsTarget
New-WorkspaceLink -SourcePath $agentsReferencesSource -TargetPath $cursorReferencesTarget
New-WorkspaceLink -SourcePath $agentsSkillsSource -TargetPath $claudeSkillsTarget
New-WorkspaceLink -SourcePath $agentsReferencesSource -TargetPath $claudeReferencesTarget
New-WorkspaceLink -SourcePath $codexInstructionsSource -TargetPath $codexInstructionsTarget
New-WorkspaceLink -SourcePath $claudeInstructionsSource -TargetPath $claudeInstructionsTarget
New-WorkspaceLink -SourcePath $claudeRulesSource -TargetPath $claudeRulesTarget

# Subagents link file by file: ~/.claude/agents may hold the user's own agents.
$agentDefsSource = Join-Path $repoRoot '.agents/agents'
$claudeAgentsTarget = Join-Path $awHome '.claude/agents'
if (Test-Path -LiteralPath $agentDefsSource) {
  foreach ($agentFile in Get-ChildItem -LiteralPath $agentDefsSource -Filter '*.md' -File) {
    New-WorkspaceLink -SourcePath $agentFile.FullName -TargetPath (Join-Path $claudeAgentsTarget $agentFile.Name)
  }
}

# Install each Codex role without replacing the user's agents directory.
$codexAgentsSource = Join-Path $repoRoot '.agents/codex-agents'
$codexAgentsTarget = Join-Path $awCodexHome 'agents'
if (Test-Path -LiteralPath $codexAgentsSource) {
  foreach ($roleFile in Get-ChildItem -LiteralPath $codexAgentsSource -Filter '*.toml' -File) {
    Install-CodexRole -SourcePath $roleFile.FullName -TargetPath (Join-Path $codexAgentsTarget $roleFile.Name)
  }
}

# Tier the skill listing: core skills stay in full, the rest list name-only.
Push-Location $repoRoot
try {
  & node 'scripts/aw-skills.mjs' 'apply' '--user' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills apply failed' }
  # Gated, user-level Claude Code hooks: they only start node where .aw/memory exists.
  & node 'scripts/aw-memory.mjs' 'hooks' 'install' '--user' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-memory hooks install failed' }
  # Codex requires review of newly registered command hooks.
  & node 'scripts/aw-memory.mjs' 'hooks' 'install' '--user' '--targets' 'codex' '--settings' (Join-Path $awCodexHome 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-memory Codex hooks install failed' }
  # Skill nudge: a PostToolBatch hook that points big tasks at the orchestration skill.
  & node 'scripts/aw-skills.mjs' 'hooks' 'install' '--user' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills hooks install failed' }
  # Model split: Sonnet main session (CLI default when no model is set); in Sonnet sessions a hook
  # asks Opus first on review and decision prompts. Opus sessions are left alone.
  & node 'scripts/aw-model-split.mjs' 'install' '--user' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-model-split install failed' }
} finally {
  Pop-Location
}

# Command shims so aw-memory and aw-skills run without editing the PATH by hand.
$binDir = Join-Path $awHome '.agents/bin'
New-Item -ItemType Directory -Force -Path $binDir | Out-Null
foreach ($tool in 'aw-memory', 'aw-skills') {
  $shim = "@echo off`r`nrem aw command shim (agentic-workspace)`r`nnode `"$repoRoot\scripts\$tool.mjs`" %*`r`n"
  Set-Content -Path (Join-Path $binDir "$tool.cmd") -Value $shim -NoNewline -Encoding ASCII
}
if (($env:PATH -split ';') -notcontains $binDir) {
  Write-Host "Add $binDir to your PATH to use aw-memory and aw-skills."
}

Write-Host 'Installed Agentic Workspace links:'
Write-Host "  $agentsSkillsTarget -> $agentsSkillsSource"
Write-Host "  $agentsReferencesTarget -> $agentsReferencesSource"
Write-Host "  $cursorSkillsTarget -> $agentsSkillsSource"
Write-Host "  $cursorReferencesTarget -> $agentsReferencesSource"
Write-Host "  $claudeSkillsTarget -> $agentsSkillsSource"
Write-Host "  $claudeReferencesTarget -> $agentsReferencesSource"
Write-Host "  $codexInstructionsTarget -> $codexInstructionsSource"
Write-Host "  $claudeInstructionsTarget -> $claudeInstructionsSource"
Write-Host "  $claudeRulesTarget -> $claudeRulesSource"
Write-Host "  $claudeAgentsTarget\<name>.md -> $agentDefsSource\<name>.md (scout, runner, implementer)"
Write-Host "Installed Codex role copies in $codexAgentsTarget"

if ($script:backupCount -gt 0) {
  Write-Host "Moved $($script:backupCount) existing path(s) aside instead of deleting them (see ""Backed up"" lines above)."
  Write-Host '  To restore one, remove the installed path (cmd /c rmdir <path> for a folder link, Remove-Item <path> for a file),'
  Write-Host '  then move the backup back: Move-Item <path>.aw-backup-<timestamp> <path>'
}

# Printed only: MCP registration writes per-harness config, so it stays opt-in.
$memoryMcpServer = Join-Path $repoRoot 'scripts/aw-memory-mcp.mjs'
Write-Host 'Optional project memory MCP server (not registered automatically):'
Write-Host "  node $memoryMcpServer"
Write-Host '  See website/docs/project-memory/project-memory-mcp.md for Claude Code and Codex setup.'
