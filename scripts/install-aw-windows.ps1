$ErrorActionPreference = 'Stop'

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = (Resolve-Path (Join-Path $scriptDir '..')).Path
$awHome = if ($env:AW_HOME) { $env:AW_HOME } elseif ($env:USERPROFILE) { $env:USERPROFILE } else { [Environment]::GetFolderPath('UserProfile') }

function Require-Command {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Name
  )

  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Missing required command: $Name"
  }
}

function New-ForcedSymlink {
  param(
    [Parameter(Mandatory = $true)]
    [string]$SourcePath,
    [Parameter(Mandatory = $true)]
    [string]$TargetPath
  )

  $parentPath = Split-Path -Parent $TargetPath
  if ($parentPath) {
    New-Item -ItemType Directory -Force -Path $parentPath | Out-Null
  }

  if (Test-Path -LiteralPath $TargetPath) {
    Remove-Item -LiteralPath $TargetPath -Force -Recurse
  }

  try {
    New-Item -ItemType SymbolicLink -Path $TargetPath -Target $SourcePath | Out-Null
  } catch {
    throw "Failed to create symlink at '$TargetPath'. Enable Developer Mode or run PowerShell with permission to create symbolic links. Original error: $($_.Exception.Message)"
  }
}

Require-Command -Name 'node'

Push-Location $repoRoot
try {
  & node 'scripts/sync-rules.mjs'
  & node 'scripts/sync-instructions.mjs'
  & node 'scripts/sync-skills.mjs'
} finally {
  Pop-Location
}

$agentsSkillsSource = Join-Path $repoRoot '.agents/skills'
$agentsReferencesSource = Join-Path $repoRoot '.agents/references'
$codexInstructionsSource = Join-Path $repoRoot 'AGENTS.md'
$claudeInstructionsSource = Join-Path $repoRoot 'CLAUDE.md'
$agentsSkillsTarget = Join-Path $awHome '.agents/skills'
$agentsReferencesTarget = Join-Path $awHome '.agents/references'
$cursorSkillsTarget = Join-Path $awHome '.cursor/skills'
$cursorReferencesTarget = Join-Path $awHome '.cursor/references'
$claudeSkillsTarget = Join-Path $awHome '.claude/skills'
$claudeReferencesTarget = Join-Path $awHome '.claude/references'
$codexInstructionsTarget = Join-Path $awHome '.codex/AGENTS.md'
$claudeInstructionsTarget = Join-Path $awHome '.claude/CLAUDE.md'

New-ForcedSymlink -SourcePath $agentsSkillsSource -TargetPath $agentsSkillsTarget
New-ForcedSymlink -SourcePath $agentsReferencesSource -TargetPath $agentsReferencesTarget
New-ForcedSymlink -SourcePath $agentsSkillsSource -TargetPath $cursorSkillsTarget
New-ForcedSymlink -SourcePath $agentsReferencesSource -TargetPath $cursorReferencesTarget
New-ForcedSymlink -SourcePath $agentsSkillsSource -TargetPath $claudeSkillsTarget
New-ForcedSymlink -SourcePath $agentsReferencesSource -TargetPath $claudeReferencesTarget
New-ForcedSymlink -SourcePath $codexInstructionsSource -TargetPath $codexInstructionsTarget
New-ForcedSymlink -SourcePath $claudeInstructionsSource -TargetPath $claudeInstructionsTarget

Write-Host 'Installed Agentic Workspace links:'
Write-Host "  $agentsSkillsTarget -> $agentsSkillsSource"
Write-Host "  $agentsReferencesTarget -> $agentsReferencesSource"
Write-Host "  $cursorSkillsTarget -> $agentsSkillsSource"
Write-Host "  $cursorReferencesTarget -> $agentsReferencesSource"
Write-Host "  $claudeSkillsTarget -> $agentsSkillsSource"
Write-Host "  $claudeReferencesTarget -> $agentsReferencesSource"
Write-Host "  $codexInstructionsTarget -> $codexInstructionsSource"
Write-Host "  $claudeInstructionsTarget -> $claudeInstructionsSource"

# Printed only: MCP registration writes per-harness config, so it stays opt-in.
$memoryMcpServer = Join-Path $repoRoot 'scripts/aw-memory-mcp.mjs'
Write-Host 'Optional project memory MCP server (not registered automatically):'
Write-Host "  node $memoryMcpServer"
Write-Host '  See website/docs/project-memory/project-memory-mcp.md for Claude Code and Codex setup.'
