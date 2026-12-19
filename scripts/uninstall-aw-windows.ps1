$ErrorActionPreference = 'Stop'
$mcpRemoveFailed = $false

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = (Resolve-Path (Join-Path $scriptDir '..')).Path
$awHome = if ($env:AW_HOME) { $env:AW_HOME } elseif ($env:USERPROFILE) { $env:USERPROFILE } else { [Environment]::GetFolderPath('UserProfile') }
$awCodexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $awHome '.codex' }
$awCodexHome = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($awCodexHome)
$awGeminiConfigDir = if ($env:GEMINI_CONFIG_DIR) { $env:GEMINI_CONFIG_DIR } else { Join-Path $awHome '.gemini/config' }
$awGeminiConfigDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($awGeminiConfigDir)
$defaultHome = if ($env:USERPROFILE) { $env:USERPROFILE } elseif ($env:HOME) { $env:HOME } else { [Environment]::GetFolderPath('UserProfile') }
$awOpencodeConfigDir = if ($env:AW_OPENCODE_CONFIG_DIR) {
  $env:AW_OPENCODE_CONFIG_DIR
} elseif ($env:OPENCODE_CONFIG_DIR) {
  $env:OPENCODE_CONFIG_DIR
} elseif ($awHome -ne $defaultHome) {
  Join-Path $awHome '.config/opencode'
} elseif ($env:XDG_CONFIG_HOME) {
  Join-Path $env:XDG_CONFIG_HOME 'opencode'
} else {
  Join-Path $awHome '.config/opencode'
}
$awOpencodeConfigDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($awOpencodeConfigDir)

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

# Removes TargetPath only when it is the link the installer made: a link whose
# full target path matches SourcePath, the same check the installer uses.
# Anything else (the user's own file or folder, or a link elsewhere) is left in
# place. The link is deleted without -Recurse because Remove-Item -Recurse on a
# directory link in Windows PowerShell 5.1 can delete the linked folder's contents.
function Remove-WorkspaceLink {
  param(
    [Parameter(Mandatory = $true)]
    [string]$SourcePath,
    [Parameter(Mandatory = $true)]
    [string]$TargetPath,
    [string]$LegacySourcePath = ''
  )

  # Get-Item -Force also finds dangling links, which Test-Path reports as missing.
  $existing = Get-Item -LiteralPath $TargetPath -Force -ErrorAction SilentlyContinue
  if (-not $existing) {
    return
  }

  $currentTarget = $null
  if ($existing.LinkType) {
    # Windows PowerShell returns Target as an array; PowerShell 7 as a string.
    $currentTarget = @($existing.Target)[0]
  }

  $matchesSource = $currentTarget -and [System.IO.Path]::GetFullPath($currentTarget) -eq [System.IO.Path]::GetFullPath($SourcePath)
  $matchesLegacy = $LegacySourcePath -and $currentTarget -and [System.IO.Path]::GetFullPath($currentTarget) -eq [System.IO.Path]::GetFullPath($LegacySourcePath)
  if ($matchesSource -or $matchesLegacy) {
    if ($existing.PSIsContainer) {
      # Non-recursive delete removes the link itself, never the folder it points to.
      [System.IO.Directory]::Delete($TargetPath)
    } else {
      [System.IO.File]::Delete($TargetPath)
    }
    Write-Host "Removed $TargetPath"
  } else {
    Write-Host "Skipped ${TargetPath}: not a link to this workspace"
  }
}

function Remove-CodexRole {
  param([IO.FileInfo]$RoleFile, [string]$SourcePath)

  if ($RoleFile.LinkType -eq 'SymbolicLink') {
    # A relative user-managed link is not part of the legacy installation.
    $currentTarget = @($RoleFile.Target)[0]
    if ($currentTarget -eq $SourcePath) {
      Remove-WorkspaceLink -SourcePath $SourcePath -TargetPath $RoleFile.FullName
    }
  } elseif (-not ($RoleFile.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    $roleName = $RoleFile.BaseName
    $expectedHeader = "# Generated from .aw_registry/workspace/agents/$roleName.md by scripts/sync-instructions.mjs; do not edit."
    if ((Get-Content -LiteralPath $RoleFile.FullName -TotalCount 1) -ceq $expectedHeader) {
      Remove-Item -LiteralPath $RoleFile.FullName -Force
      Write-Host "Removed $($RoleFile.FullName)"
    }
  }
}

$agentsSkillsSource = Join-Path $repoRoot '.agents/skills'
$agentsReferencesSource = Join-Path $repoRoot '.agents/references'

# Each user-level target and the workspace source the installer links it to.
$userLinks = @(
  @{ Target = (Join-Path $awHome '.agents/skills'); Source = $agentsSkillsSource },
  @{ Target = (Join-Path $awHome '.agents/references'); Source = $agentsReferencesSource },
  @{ Target = (Join-Path $awHome '.cursor/skills'); Source = $agentsSkillsSource },
  @{ Target = (Join-Path $awHome '.cursor/references'); Source = $agentsReferencesSource },
  @{ Target = (Join-Path $awHome '.copilot/copilot-instructions.md'); Source = (Join-Path $repoRoot '.agents/global/AGENTS.md') },
  @{ Target = (Join-Path $awHome '.copilot/skills'); Source = $agentsSkillsSource },
  @{ Target = (Join-Path $awHome '.claude/skills'); Source = $agentsSkillsSource },
  @{ Target = (Join-Path $awHome '.claude/references'); Source = $agentsReferencesSource },
  @{ Target = (Join-Path $awCodexHome 'AGENTS.md'); Source = (Join-Path $repoRoot '.agents/global/AGENTS.md') },
  @{ Target = (Join-Path $awHome '.claude/CLAUDE.md'); Source = (Join-Path $repoRoot '.agents/global/CLAUDE.md') },
  @{ Target = (Join-Path $awHome '.claude/rules'); Source = (Join-Path $repoRoot '.agents/rules') },
  @{ Target = (Join-Path $awGeminiConfigDir 'AGENTS.md'); Source = (Join-Path $repoRoot '.agents/global/GEMINI.md') },
  @{ Target = (Join-Path $awGeminiConfigDir 'references'); Source = $agentsReferencesSource },
  @{ Target = (Join-Path $awOpencodeConfigDir 'AGENTS.md'); Source = (Join-Path $repoRoot '.agents/global/AGENTS.md') },
  @{ Target = (Join-Path $awOpencodeConfigDir 'references'); Source = $agentsReferencesSource },
  @{ Target = (Join-Path $awOpencodeConfigDir 'skills'); Source = $agentsSkillsSource }
)
$userTargets = $userLinks | ForEach-Object { $_.Target }

foreach ($link in $userLinks) {
  Remove-WorkspaceLink -SourcePath $link.Source -TargetPath $link.Target
}

# Rules and agents are linked file by file; remove only the links that point into this clone.
$antigravityRulesSource = Join-Path $repoRoot '.agents/antigravity-rules'
if (Test-Path -LiteralPath $antigravityRulesSource) {
  foreach ($ruleFile in Get-ChildItem -LiteralPath $antigravityRulesSource -Filter '*.md' -File) {
    $ruleTarget = Join-Path $awGeminiConfigDir "rules/$($ruleFile.Name)"
    Remove-WorkspaceLink -SourcePath $ruleFile.FullName -TargetPath $ruleTarget
    $userTargets += $ruleTarget
  }
}
foreach ($kind in @(
    @{ Dir = '.agents/copilot-agents'; Filter = '*.agent.md'; Target = (Join-Path $awHome '.copilot/agents') },
    @{ Dir = '.agents/cursor-agents'; Filter = '*.md'; Target = (Join-Path $awHome '.cursor/agents') },
    @{ Dir = '.agents/opencode-agents'; Filter = '*.md'; Target = (Join-Path $awOpencodeConfigDir 'agents') },
    @{ Dir = '.agents/copilot-instructions'; Filter = '*.instructions.md'; Target = (Join-Path $awHome '.copilot/instructions') }
  )) {
  $kindSource = Join-Path $repoRoot $kind.Dir
  if (Test-Path -LiteralPath $kindSource) {
    foreach ($kindFile in Get-ChildItem -LiteralPath $kindSource -Filter $kind.Filter -File) {
      $kindTarget = Join-Path $kind.Target $kindFile.Name
      Remove-WorkspaceLink -SourcePath $kindFile.FullName -TargetPath $kindTarget
      $userTargets += $kindTarget
    }
  }
}
$claudeAgentDefsSource = Join-Path $repoRoot '.agents/claude-agents'
$agentDefsSource = Join-Path $repoRoot '.agents/agents'
if (Test-Path -LiteralPath $claudeAgentDefsSource) {
  foreach ($agentFile in Get-ChildItem -LiteralPath $claudeAgentDefsSource -Filter '*.md' -File) {
    Remove-WorkspaceLink -SourcePath $agentFile.FullName -TargetPath (Join-Path $awHome ".claude/agents/$($agentFile.Name)") -LegacySourcePath (Join-Path $agentDefsSource $agentFile.Name)
    $userTargets += (Join-Path $awHome ".claude/agents/$($agentFile.Name)")
    Remove-WorkspaceLink -SourcePath $agentFile.FullName -TargetPath (Join-Path $awHome ".copilot/agents/$($agentFile.Name)") -LegacySourcePath (Join-Path $agentDefsSource $agentFile.Name)
    $userTargets += (Join-Path $awHome ".copilot/agents/$($agentFile.Name)")
  }
}
if (Test-Path -LiteralPath $agentDefsSource) {
  foreach ($agentFile in Get-ChildItem -LiteralPath $agentDefsSource -Filter '*.md' -File) {
    if (-not (Test-Path -LiteralPath (Join-Path $claudeAgentDefsSource $agentFile.Name))) {
      Remove-WorkspaceLink -SourcePath $agentFile.FullName -TargetPath (Join-Path $awHome ".claude/agents/$($agentFile.Name)")
      $userTargets += (Join-Path $awHome ".claude/agents/$($agentFile.Name)")
      Remove-WorkspaceLink -SourcePath $agentFile.FullName -TargetPath (Join-Path $awHome ".copilot/agents/$($agentFile.Name)")
      $userTargets += (Join-Path $awHome ".copilot/agents/$($agentFile.Name)")
    }
    $geminiAgentTarget = Join-Path $awGeminiConfigDir "agents/$($agentFile.Name)"
    Remove-WorkspaceLink -SourcePath $agentFile.FullName -TargetPath $geminiAgentTarget
    $userTargets += $geminiAgentTarget
    $opencodeAgentTarget = Join-Path $awOpencodeConfigDir "agents/$($agentFile.Name)"
    Remove-WorkspaceLink -SourcePath $agentFile.FullName -TargetPath $opencodeAgentTarget
    $userTargets += $opencodeAgentTarget
  }
}
$codexAgentsSource = Join-Path $repoRoot '.agents/codex-agents'
$codexAgentsTarget = Join-Path $awCodexHome 'agents'
# Keep restore hints for generated role names even when the user deleted a copy.
if (Test-Path -LiteralPath $codexAgentsSource -PathType Container) {
  foreach ($roleFile in Get-ChildItem -LiteralPath $codexAgentsSource -Filter '*.toml' -File) {
    $userTargets += (Join-Path $codexAgentsTarget $roleFile.Name)
  }
}
if (Test-Path -LiteralPath $codexAgentsTarget -PathType Container) {
  foreach ($roleFile in Get-ChildItem -LiteralPath $codexAgentsTarget -Filter '*.toml' -File -Force) {
    Remove-CodexRole -RoleFile $roleFile -SourcePath (Join-Path $codexAgentsSource $roleFile.Name)
    if ($userTargets -notcontains $roleFile.FullName) {
      $userTargets += $roleFile.FullName
    }
  }
}

# Drop the aw-* skill overrides the installer merged into the user's settings.
if (Get-Command node -ErrorAction SilentlyContinue) {
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'apply' '--user' '--remove' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills apply --remove failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'apply' '--user' '--remove' '--target' 'antigravity' '--settings' (Join-Path $awGeminiConfigDir 'skills.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Antigravity apply --remove failed' }
  & node (Join-Path $repoRoot 'scripts/aw-memory.mjs') 'hooks' 'uninstall' '--user' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-memory hooks uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-memory.mjs') 'hooks' 'uninstall' '--user' '--targets' 'codex' '--settings' (Join-Path $awCodexHome 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-memory Codex hooks uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-memory.mjs') 'hooks' 'uninstall' '--user' '--targets' 'antigravity' '--settings' (Join-Path $awGeminiConfigDir 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-memory Antigravity hooks uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-memory.mjs') 'hooks' 'uninstall' '--user' '--targets' 'cursor' '--settings' (Join-Path $awHome '.cursor/hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-memory Cursor hooks uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-memory.mjs') 'hooks' 'uninstall' '--user' '--targets' 'copilot' '--settings' (Join-Path $awHome '.copilot/hooks/aw-hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-memory Copilot hooks uninstall failed' }
  $prevAwOpencodeConfigDir = $env:AW_OPENCODE_CONFIG_DIR
  $env:AW_OPENCODE_CONFIG_DIR = $awOpencodeConfigDir
  try {
    & node (Join-Path $repoRoot 'scripts/aw-memory.mjs') 'hooks' 'uninstall' '--user' '--targets' 'opencode'
    if ($LASTEXITCODE -ne 0) { throw 'aw-memory OpenCode hooks uninstall failed' }
  } finally {
    if ($null -eq $prevAwOpencodeConfigDir) { Remove-Item Env:AW_OPENCODE_CONFIG_DIR -ErrorAction SilentlyContinue } else { $env:AW_OPENCODE_CONFIG_DIR = $prevAwOpencodeConfigDir }
  }
  $prevAwHome = $env:AW_HOME
  $prevMnemaHome = $env:MNEMA_HOME
  $env:AW_HOME = $awHome
  $env:MNEMA_HOME = $awHome
  try {
    & node (Join-Path $repoRoot 'scripts/aw-memory.mjs') 'schedule' 'uninstall' '--global' | Out-Null
  } catch {
    # Fail-open: never block uninstall if scheduler cleanup fails.
  } finally {
    if ($null -eq $prevAwHome) { Remove-Item Env:AW_HOME -ErrorAction SilentlyContinue } else { $env:AW_HOME = $prevAwHome }
    if ($null -eq $prevMnemaHome) { Remove-Item Env:MNEMA_HOME -ErrorAction SilentlyContinue } else { $env:MNEMA_HOME = $prevMnemaHome }
  }
  # Remove exactly the MCP clients the installer recorded; no record means nothing to do.
  $mcpRecord = Join-Path $awHome '.aw-memory/mcp-clients.json'
  if (Test-Path -LiteralPath $mcpRecord) {
    $mcpClientsCsv = $null
    try {
      $mcpDoc = Get-Content -LiteralPath $mcpRecord -Raw | ConvertFrom-Json
      if ($null -eq $mcpDoc.clients) { throw 'no clients object' }
      # Only user-level entries: `--remove-mcp-clients` works on user scope, and a
      # project-level entry belongs to that project.
      $mcpClientsCsv = (@($mcpDoc.clients.PSObject.Properties | Where-Object { $null -ne $_.Value.user } | ForEach-Object { $_.Name })) -join ','
    } catch {
      Write-Warning "Could not read $mcpRecord; skipping MCP client removal: $_"
    }
    if ($mcpClientsCsv) {
      & node (Join-Path $repoRoot 'scripts/aw-memory.mjs') 'setup' '--remove-mcp-clients' $mcpClientsCsv
      # A failed removal must not stop the rest of the uninstall; it makes the final exit non-zero.
      if ($LASTEXITCODE -ne 0) {
        Write-Warning "MCP client removal failed for: $mcpClientsCsv"
        $mcpRemoveFailed = $true
      }
    }
  }
  # Removes the AW tor-vm guard and restores any legacy guard entries it replaced.
  & node (Join-Path $repoRoot 'scripts/lib/vm-guard-install.mjs') 'uninstall' '--home' $awHome
  if ($LASTEXITCODE -ne 0) { throw 'aw-vm-guard uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills hooks uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--target' 'antigravity' '--settings' (Join-Path $awGeminiConfigDir 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Antigravity hooks uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--target' 'codex' '--settings' (Join-Path $awCodexHome 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Codex nudge hook uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--target' 'cursor' '--settings' (Join-Path $awHome '.cursor/hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Cursor nudge hook uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--target' 'copilot' '--settings' (Join-Path $awHome '.copilot/hooks/aw-hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Copilot nudge hook uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--health' '--target' 'claude' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Claude health hook uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--health' '--target' 'codex' '--settings' (Join-Path $awCodexHome 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Codex health hook uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--health' '--target' 'antigravity' '--settings' (Join-Path $awGeminiConfigDir 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Antigravity health hook uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--health' '--target' 'cursor' '--settings' (Join-Path $awHome '.cursor/hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Cursor health hook uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--health' '--target' 'copilot' '--settings' (Join-Path $awHome '.copilot/hooks/aw-hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Copilot health hook uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--rtk' '--target' 'claude' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Claude rtk hook uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--rtk' '--target' 'codex' '--settings' (Join-Path $awCodexHome 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Codex rtk hook uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--rtk' '--target' 'antigravity' '--settings' (Join-Path $awGeminiConfigDir 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Antigravity rtk hook uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--rtk' '--target' 'cursor' '--settings' (Join-Path $awHome '.cursor/hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Cursor rtk hook uninstall failed' }
  & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--rtk' '--target' 'copilot' '--settings' (Join-Path $awHome '.copilot/hooks/aw-hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Copilot rtk hook uninstall failed' }
  $prevAwOpencodeConfigDirRtk = $env:AW_OPENCODE_CONFIG_DIR
  $env:AW_OPENCODE_CONFIG_DIR = $awOpencodeConfigDir
  try {
    & node (Join-Path $repoRoot 'scripts/aw-skills.mjs') 'hooks' 'uninstall' '--user' '--rtk' '--target' 'opencode'
    if ($LASTEXITCODE -ne 0) { throw 'aw-skills OpenCode rtk hook uninstall failed' }
  } finally {
    if ($null -eq $prevAwOpencodeConfigDirRtk) { Remove-Item Env:AW_OPENCODE_CONFIG_DIR -ErrorAction SilentlyContinue } else { $env:AW_OPENCODE_CONFIG_DIR = $prevAwOpencodeConfigDirRtk }
  }
  $prevAwHomeVscode = $env:AW_HOME
  $env:AW_HOME = $awHome
  try {
    & node (Join-Path $repoRoot 'scripts/lib/vscode-jsonc.mjs') 'uninstall'
    if ($LASTEXITCODE -ne 0) { throw 'vscode-jsonc uninstall failed' }
  } finally {
    if ($null -eq $prevAwHomeVscode) { Remove-Item Env:AW_HOME -ErrorAction SilentlyContinue } else { $env:AW_HOME = $prevAwHomeVscode }
  }
  & node (Join-Path $repoRoot 'scripts/aw-model-split.mjs') 'uninstall' '--user' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-model-split uninstall failed' }
  $uninstallModelSettingsJs = @'
// Removes only AW-owned modelSettings.<model>.autoCompactWindow values
// recorded in aw-added-settings.json, leaving user-customized values and other
// keys intact. Writes settings.json before updating or deleting the record.
const fs = require('node:fs');
const path = require('node:path');
const file = process.argv[process.argv.length - 1];
const addedFile = path.join(path.dirname(file), 'aw-added-settings.json');
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const writeAtomic = (targetPath, doc, existed) => {
  let target = targetPath;
  let mode = 0o644;
  if (existed) {
    target = fs.realpathSync(targetPath);
    mode = fs.statSync(target).mode & 0o777;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.aw-tmp-${process.pid}`;
  fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`, { mode });
  fs.chmodSync(temp, mode);
  fs.renameSync(temp, target);
};
let addedText = null;
try {
  addedText = fs.readFileSync(addedFile, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (addedText === null) process.exit(0);
let addedDoc;
try {
  addedDoc = JSON.parse(addedText);
} catch (error) {
  console.log(`Skipped modelSettings autoCompactWindow uninstall: ${addedFile} is not valid JSON (${error.message}); left as it is.`);
  process.exit(0);
}
if (!isObject(addedDoc)) {
  console.log(`Skipped modelSettings autoCompactWindow uninstall: ${addedFile} has an unexpected shape; left as it is.`);
  process.exit(0);
}
if (addedDoc.modelSettings === undefined) process.exit(0);
if (!isObject(addedDoc.modelSettings)) {
  console.log(`Skipped modelSettings autoCompactWindow uninstall: ${addedFile} has an unexpected shape; left as it is.`);
  process.exit(0);
}
let text = null;
try {
  text = fs.readFileSync(file, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
let settings = null;
if (text !== null) {
  try {
    settings = JSON.parse(text);
  } catch (error) {
    console.log(`Skipped modelSettings autoCompactWindow uninstall: ${file} is not valid JSON (${error.message}); left as it is.`);
    process.exit(0);
  }
  if (!isObject(settings) || (settings.modelSettings !== undefined && !isObject(settings.modelSettings))) {
    console.log(`Skipped modelSettings autoCompactWindow uninstall: ${file} has an unexpected shape; left as it is.`);
    process.exit(0);
  }
}
let settingsChanged = false;
if (settings && isObject(settings.modelSettings)) {
  for (const [model, recorded] of Object.entries(addedDoc.modelSettings)) {
    const entry = settings.modelSettings[model];
    if (!isObject(entry) || entry.autoCompactWindow === undefined || entry.autoCompactWindow !== recorded) continue;
    delete entry.autoCompactWindow;
    settingsChanged = true;
    if (Object.keys(entry).length === 0) delete settings.modelSettings[model];
  }
  if (settingsChanged && Object.keys(settings.modelSettings).length === 0) {
    delete settings.modelSettings;
  }
}
if (settingsChanged) {
  writeAtomic(file, settings, text !== null);
}
delete addedDoc.modelSettings;
if (Object.keys(addedDoc).length === 0) {
  fs.rmSync(addedFile, { force: true });
} else {
  writeAtomic(addedFile, addedDoc, true);
}
console.log(settingsChanged ? 'modelSettings autoCompactWindow: removed' : 'modelSettings autoCompactWindow: unchanged');
'@
  $uninstallModelSettingsJs | & node - (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'modelSettings uninstall failed' }
  $uninstallClaudeAutoMemoryJs = @'
// Restores or removes only AW-owned Claude auto-memory settings recorded in
// aw-added-settings.json, leaving user-modified values intact. Writes
// settings.json before updating or deleting the record.
const fs = require('node:fs');
const path = require('node:path');
const file = process.argv[process.argv.length - 1];
const addedFile = path.join(path.dirname(file), 'aw-added-settings.json');
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const writeAtomic = (targetPath, doc, existed) => {
  let target = targetPath;
  let mode = 0o644;
  if (existed) {
    target = fs.realpathSync(targetPath);
    mode = fs.statSync(target).mode & 0o777;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.aw-tmp-${process.pid}`;
  fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`, { mode });
  fs.chmodSync(temp, mode);
  fs.renameSync(temp, target);
};
let addedText = null;
try {
  addedText = fs.readFileSync(addedFile, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (addedText === null) process.exit(0);
let addedDoc;
try {
  addedDoc = JSON.parse(addedText);
} catch (error) {
  console.log(`Skipped claude auto-memory uninstall: ${addedFile} is not valid JSON (${error.message}); left as it is.`);
  process.exit(0);
}
if (!isObject(addedDoc)) {
  console.log(`Skipped claude auto-memory uninstall: ${addedFile} has an unexpected shape; left as it is.`);
  process.exit(0);
}
if (addedDoc.claudeAutoMemory === undefined) process.exit(0);
if (!isObject(addedDoc.claudeAutoMemory)) {
  console.log(`Skipped claude auto-memory uninstall: ${addedFile} has an unexpected shape; left as it is.`);
  process.exit(0);
}
let text = null;
try {
  text = fs.readFileSync(file, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
let settings = null;
if (text !== null) {
  try {
    settings = JSON.parse(text);
  } catch (error) {
    console.log(`Skipped claude auto-memory uninstall: ${file} is not valid JSON (${error.message}); left as it is.`);
    process.exit(0);
  }
  if (!isObject(settings)) {
    console.log(`Skipped claude auto-memory uninstall: ${file} has an unexpected shape; left as it is.`);
    process.exit(0);
  }
}
let settingsChanged = false;
if (settings) {
  for (const [k, entry] of Object.entries(addedDoc.claudeAutoMemory)) {
    if (!isObject(entry)) continue;
    if (!Object.hasOwn(settings, k) || settings[k] !== entry.value) continue;
    if (entry.hadPrevious === true) {
      settings[k] = entry.previous;
    } else {
      delete settings[k];
    }
    settingsChanged = true;
  }
}
if (settingsChanged) {
  writeAtomic(file, settings, text !== null);
}
delete addedDoc.claudeAutoMemory;
if (Object.keys(addedDoc).length === 0) {
  fs.rmSync(addedFile, { force: true });
} else {
  writeAtomic(addedFile, addedDoc, true);
}
console.log(settingsChanged ? 'claude auto-memory: restored' : 'claude auto-memory: unchanged');
'@
  $uninstallClaudeAutoMemoryJs | & node - (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'claude auto-memory uninstall failed' }
} else {
  Write-Host 'Skipped skill override cleanup: node not found'
}

# Remove the command shims the installer wrote (only files carrying its marker).
foreach ($tool in 'aw-memory', 'aw-skills', 'token-bench') {
  $shim = Join-Path $awHome ".agents/bin/$tool.cmd"
  if ((Test-Path $shim) -and (Select-String -Path $shim -Pattern 'aw command shim' -Quiet)) {
    Remove-PathIfPresent $shim
  }
}
$binDir = Join-Path $awHome '.agents/bin'
if (Get-Command node -ErrorAction SilentlyContinue) {
  & node (Join-Path $scriptDir 'lib/remove-legacy-mnema-shim.mjs') $binDir 'mnema.cmd'
  if ($LASTEXITCODE -ne 0) { throw 'Legacy AW Memory shim cleanup failed' }
} elseif (Test-Path -LiteralPath (Join-Path $binDir 'mnema.cmd') -PathType Leaf) {
  Write-Warning 'Skipped legacy AW Memory shim check: Node not found'
}
if ((Test-Path -LiteralPath $binDir -PathType Container) -and -not (Get-ChildItem -LiteralPath $binDir -Force | Select-Object -First 1)) {
  Remove-Item -LiteralPath $binDir -Force
  Write-Host "Removed $binDir"
}

# Repo-local generated outputs live inside the clone, so they are always removed.
Remove-PathIfPresent (Join-Path $repoRoot 'AGENTS.md')
Remove-PathIfPresent (Join-Path $repoRoot 'CLAUDE.md')
Remove-PathIfPresent (Join-Path $repoRoot 'AGENT.md')
Remove-PathIfPresent (Join-Path $repoRoot '.cursor/rules/agentic-workspace.mdc')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/skills')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/references')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/global')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/rules')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/antigravity-rules')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/claude-agents')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/copilot-agents')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/cursor-agents')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/opencode-agents')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/copilot-instructions')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/agents')
Remove-PathIfPresent (Join-Path $repoRoot '.agents/codex-agents')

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

if ($mcpRemoveFailed) { exit 1 }
