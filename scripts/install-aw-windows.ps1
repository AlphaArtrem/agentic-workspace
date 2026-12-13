param([ValidateSet('', 'off', 'keep')][string]$ClaudeAutoMemory = '')
$ErrorActionPreference = 'Stop'

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = (Resolve-Path (Join-Path $scriptDir '..')).Path
$awHome = if ($env:AW_HOME) { $env:AW_HOME } elseif ($env:USERPROFILE) { $env:USERPROFILE } else { [Environment]::GetFolderPath('UserProfile') }
$claudeDirExisted = Test-Path -LiteralPath (Join-Path $awHome '.claude') -PathType Container
$awCodexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $awHome '.codex' }
$awCodexHome = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($awCodexHome)
$awGeminiConfigDir = if ($env:GEMINI_CONFIG_DIR) { $env:GEMINI_CONFIG_DIR } else { Join-Path $awHome '.gemini/config' }
$awGeminiConfigDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($awGeminiConfigDir)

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
    [string]$TargetPath,
    [string]$LegacySourcePath = ''
  )

  $existing = Get-LinkAwareItem -Path $TargetPath
  $replaceLegacy = $false
  if ($existing -and $existing.LinkType) {
    # Windows PowerShell returns Target as an array; PowerShell 7 as a string.
    $currentTarget = @($existing.Target)[0]
    if ($currentTarget -and [System.IO.Path]::GetFullPath($currentTarget) -eq [System.IO.Path]::GetFullPath($SourcePath)) {
      return
    }
    if ($LegacySourcePath -and $currentTarget -and [System.IO.Path]::GetFullPath($currentTarget) -eq [System.IO.Path]::GetFullPath($LegacySourcePath)) {
      $replaceLegacy = $true
    }
  }

  $parentPath = Split-Path -Parent $TargetPath
  if ($parentPath) {
    New-Item -ItemType Directory -Force -Path $parentPath | Out-Null
  }

  if ($replaceLegacy) {
    [System.IO.File]::Delete($TargetPath)
  } elseif ($existing) {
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
  # AW memory runs on the Mnema submodule (packages/mnema). A plain `git pull`
  # leaves it empty or stale, so every install (and so every update) fetches
  # the pinned commit. Offline, memory reports the fix itself.
  if ((Test-Path -LiteralPath '.gitmodules') -and (Get-Command git -ErrorAction SilentlyContinue)) {
    & git submodule update --init packages/mnema
    if ($LASTEXITCODE -ne 0) { Write-Warning "Could not fetch packages/mnema; AW memory stays off until: git -C `"$repoRoot`" submodule update --init packages/mnema" }
  }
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
$geminiInstructionsSource = Join-Path $repoRoot '.agents/global/GEMINI.md'
$claudeRulesSource = Join-Path $repoRoot '.agents/rules'
$antigravityRulesSource = Join-Path $repoRoot '.agents/antigravity-rules'
$agentsSkillsTarget = Join-Path $awHome '.agents/skills'
$agentsReferencesTarget = Join-Path $awHome '.agents/references'
$cursorSkillsTarget = Join-Path $awHome '.cursor/skills'
$cursorReferencesTarget = Join-Path $awHome '.cursor/references'
$claudeSkillsTarget = Join-Path $awHome '.claude/skills'
$claudeReferencesTarget = Join-Path $awHome '.claude/references'
$codexInstructionsTarget = Join-Path $awCodexHome 'AGENTS.md'
$claudeInstructionsTarget = Join-Path $awHome '.claude/CLAUDE.md'
$claudeRulesTarget = Join-Path $awHome '.claude/rules'
$geminiInstructionsTarget = Join-Path $awGeminiConfigDir 'AGENTS.md'
$geminiReferencesTarget = Join-Path $awGeminiConfigDir 'references'
$geminiRulesTarget = Join-Path $awGeminiConfigDir 'rules'

New-WorkspaceLink -SourcePath $agentsSkillsSource -TargetPath $agentsSkillsTarget
New-WorkspaceLink -SourcePath $agentsReferencesSource -TargetPath $agentsReferencesTarget
New-WorkspaceLink -SourcePath $agentsSkillsSource -TargetPath $cursorSkillsTarget
New-WorkspaceLink -SourcePath $agentsReferencesSource -TargetPath $cursorReferencesTarget
New-WorkspaceLink -SourcePath $agentsSkillsSource -TargetPath $claudeSkillsTarget
New-WorkspaceLink -SourcePath $agentsReferencesSource -TargetPath $claudeReferencesTarget
New-WorkspaceLink -SourcePath $codexInstructionsSource -TargetPath $codexInstructionsTarget
New-WorkspaceLink -SourcePath $claudeInstructionsSource -TargetPath $claudeInstructionsTarget
New-WorkspaceLink -SourcePath $claudeRulesSource -TargetPath $claudeRulesTarget
New-WorkspaceLink -SourcePath $geminiInstructionsSource -TargetPath $geminiInstructionsTarget
New-WorkspaceLink -SourcePath $agentsReferencesSource -TargetPath $geminiReferencesTarget

# Antigravity rules link file by file so the user's own ~/.gemini/config/rules stay.
if (Test-Path -LiteralPath $antigravityRulesSource) {
  foreach ($ruleFile in Get-ChildItem -LiteralPath $antigravityRulesSource -Filter '*.md' -File) {
    New-WorkspaceLink -SourcePath $ruleFile.FullName -TargetPath (Join-Path $geminiRulesTarget $ruleFile.Name)
  }
}

# Subagents link file by file: ~/.claude/agents and ~/.gemini/config/agents may hold the user's own agents.
$claudeAgentDefsSource = Join-Path $repoRoot '.agents/claude-agents'
$agentDefsSource = Join-Path $repoRoot '.agents/agents'
$claudeAgentsTarget = Join-Path $awHome '.claude/agents'
$geminiAgentsTarget = Join-Path $awGeminiConfigDir 'agents'
if (Test-Path -LiteralPath $claudeAgentDefsSource) {
  foreach ($agentFile in Get-ChildItem -LiteralPath $claudeAgentDefsSource -Filter '*.md' -File) {
    New-WorkspaceLink -SourcePath $agentFile.FullName -TargetPath (Join-Path $claudeAgentsTarget $agentFile.Name) -LegacySourcePath (Join-Path $agentDefsSource $agentFile.Name)
  }
}
if (Test-Path -LiteralPath $agentDefsSource) {
  foreach ($agentFile in Get-ChildItem -LiteralPath $agentDefsSource -Filter '*.md' -File) {
    New-WorkspaceLink -SourcePath $agentFile.FullName -TargetPath (Join-Path $geminiAgentsTarget $agentFile.Name)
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

# Tier the skill listing: core skills stay in full, the rest list name-only, and
# long Anthropic bundled skills list name-only unless the user set a value.
Push-Location $repoRoot
try {
  & node 'scripts/aw-skills.mjs' 'apply' '--user' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills apply failed' }
  & node 'scripts/aw-skills.mjs' 'apply' '--user' '--target' 'antigravity' '--settings' (Join-Path $awGeminiConfigDir 'skills.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Antigravity apply failed' }
  # Gated, user-level Claude Code hooks: they only start node where .aw/memory exists.
  & node 'scripts/aw-memory.mjs' 'hooks' 'install' '--user' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-memory hooks install failed' }
  # Codex requires review of newly registered command hooks.
  & node 'scripts/aw-memory.mjs' 'hooks' 'install' '--user' '--targets' 'codex' '--settings' (Join-Path $awCodexHome 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-memory Codex hooks install failed' }
  # Antigravity user-level memory hooks across App, CLI, and IDE.
  & node 'scripts/aw-memory.mjs' 'hooks' 'install' '--user' '--targets' 'antigravity' '--settings' (Join-Path $awGeminiConfigDir 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-memory Antigravity hooks install failed' }
  # Single global nightly upkeep schedule (migrating any legacy per-repo schedules).
  # Skipped on CI runners where no user scheduler exists; fail-open so a scheduler
  # issue never aborts installing links, hooks, or shims.
  if (-not $env:CI) {
    $prevAwHome = $env:AW_HOME
    $prevMnemaHome = $env:MNEMA_HOME
    $env:AW_HOME = $awHome
    $env:MNEMA_HOME = $awHome
    try {
      $scheduleOut = (& node (Join-Path $repoRoot 'scripts/aw-memory.mjs') 'schedule' 'install' '--global' '--json' | Out-String).Trim()
      if ($LASTEXITCODE -ne 0) {
        Write-Warning "Failed to install global upkeep schedule (exit $LASTEXITCODE); run 'aw-memory schedule install --global' to retry."
      } else {
        $scheduleData = $scheduleOut | ConvertFrom-Json
        if (-not $scheduleData -or ($scheduleData.ok -eq $false) -or $scheduleData.error) {
          $errMsg = if ($scheduleData -and $scheduleData.error) { $scheduleData.error } else { 'unknown error' }
          Write-Warning "Global upkeep schedule install reported an error ($errMsg); run 'aw-memory schedule install --global' to retry."
        } elseif ($scheduleData.skipped) {
          Write-Host "Global upkeep schedule: skipped ($($scheduleData.skipped))"
        } elseif ($scheduleData.scheduler -and $scheduleData.load) {
          Write-Host "Global upkeep schedule: $($scheduleData.scheduler) ($($scheduleData.load))"
        } else {
          Write-Host 'Global upkeep schedule: ready'
        }
      }
    } catch {
      Write-Warning "Failed to install global upkeep schedule: $_"
    } finally {
      if ($null -eq $prevAwHome) { Remove-Item Env:AW_HOME -ErrorAction SilentlyContinue } else { $env:AW_HOME = $prevAwHome }
      if ($null -eq $prevMnemaHome) { Remove-Item Env:MNEMA_HOME -ErrorAction SilentlyContinue } else { $env:MNEMA_HOME = $prevMnemaHome }
    }
  }
  # Per-model auto-compact windows, only for models with none set (never
  # overwrites the user's value). The same script runs in the Unix installer;
  # it goes through stdin so no argument quoting can change it.
  $modelSettingsJs = @'
// Adds or migrates modelSettings.<model>.autoCompactWindow and tracks AW-owned
// values in aw-added-settings.json. User-customized or deleted entries are never
// overwritten, and a re-run with no changes writes nothing (byte-stable).
const fs = require('node:fs');
const path = require('node:path');
const file = process.argv[process.argv.length - 1];
const addedFile = path.join(path.dirname(file), 'aw-added-settings.json');
const windows = { 'claude-opus-5-5': 300000, 'claude-sonnet-5-5': 300000, 'claude-fable-5-2': 300000, 'claude-haiku-5-5': 200000 };
const previousDefaults = { 'claude-opus-5-5': 400000, 'claude-sonnet-5-5': 400000, 'claude-fable-5-2': 400000 };
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const writeAtomic = (targetPath, doc, existed) => {
  // Write through a symlink (dotfiles repos link settings.json) to its target,
  // keeping the file's mode; the rename makes the write atomic.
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
let text = null;
try {
  text = fs.readFileSync(file, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
let settings = {};
if (text !== null) {
  try {
    settings = JSON.parse(text);
  } catch (error) {
    console.log(`Skipped modelSettings autoCompactWindow: ${file} is not valid JSON (${error.message}); fix it and run the installer again.`);
    process.exit(0);
  }
}
if (!isObject(settings) || (settings.modelSettings !== undefined && !isObject(settings.modelSettings))) {
  console.log(`Skipped modelSettings autoCompactWindow: ${file} has an unexpected shape; left as it is.`);
  process.exit(0);
}
let addedText = null;
try {
  addedText = fs.readFileSync(addedFile, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
let addedDoc = {};
let corrupt = false;
let addedExists = addedText !== null;
if (addedText !== null) {
  try {
    const parsedAdded = JSON.parse(addedText);
    if (!isObject(parsedAdded) || (parsedAdded.modelSettings !== undefined && !isObject(parsedAdded.modelSettings))) {
      throw new Error('unexpected shape');
    }
    addedDoc = parsedAdded;
  } catch (error) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const aside = `${addedFile}.corrupt-${stamp}`;
    fs.renameSync(addedFile, aside);
    console.error(`modelSettings: warning: ${addedFile} is corrupt (${error.message}); moved it to ${aside}`);
    addedDoc = {};
    corrupt = true;
    addedExists = false;
  }
}
const models = settings.modelSettings ?? {};
const addedModels = { ...(addedDoc.modelSettings ?? {}) };
const updated = [];
let settingsChanged = false;
let addedChanged = false;
for (const [model, window] of Object.entries(windows)) {
  const entry = models[model];
  if (entry !== undefined && !isObject(entry)) continue;
  const cur = entry ? entry.autoCompactWindow : undefined;
  if (Object.prototype.hasOwnProperty.call(addedModels, model)) {
    if (cur !== undefined && cur === addedModels[model] && cur !== window) {
      entry.autoCompactWindow = window;
      addedModels[model] = window;
      updated.push(model);
      settingsChanged = true;
      addedChanged = true;
    }
  } else if (cur === undefined) {
    if (!entry) models[model] = {};
    models[model].autoCompactWindow = window;
    addedModels[model] = window;
    updated.push(model);
    settingsChanged = true;
    addedChanged = true;
  } else if (!corrupt && previousDefaults[model] !== undefined && cur === previousDefaults[model]) {
    entry.autoCompactWindow = window;
    addedModels[model] = window;
    updated.push(model);
    settingsChanged = true;
    addedChanged = true;
  }
}
if (!settingsChanged && !addedChanged) {
  console.log('modelSettings autoCompactWindow: unchanged');
  process.exit(0);
}
if (settingsChanged) {
  settings.modelSettings = models;
  writeAtomic(file, settings, text !== null);
}
if (addedChanged) {
  addedDoc.modelSettings = addedModels;
  writeAtomic(addedFile, addedDoc, addedExists);
}
console.log(`modelSettings autoCompactWindow updated for ${updated.join(', ')}`);
'@
  $modelSettingsJs | & node - (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'modelSettings update failed' }
  # Skill nudge: a PostToolBatch / PostInvocation hook that points big tasks at the orchestration skill.
  & node 'scripts/aw-skills.mjs' 'hooks' 'install' '--user' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills hooks install failed' }
  & node 'scripts/aw-skills.mjs' 'hooks' 'install' '--user' '--target' 'antigravity' '--settings' (Join-Path $awGeminiConfigDir 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Antigravity hooks install failed' }
  # Hook health doctor: daily cached SessionStart check that surfaces broken hooks once per 24h.
  & node 'scripts/aw-skills.mjs' 'hooks' 'install' '--user' '--health' '--target' 'claude' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Claude health hook install failed' }
  & node 'scripts/aw-skills.mjs' 'hooks' 'install' '--user' '--health' '--target' 'codex' '--settings' (Join-Path $awCodexHome 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Codex health hook install failed' }
  & node 'scripts/aw-skills.mjs' 'hooks' 'install' '--user' '--health' '--target' 'antigravity' '--settings' (Join-Path $awGeminiConfigDir 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Antigravity health hook install failed' }
  # RTK output filter: optional PreToolUse hook when rtk is on PATH (preserves existing user rtk hooks).
  & node 'scripts/aw-skills.mjs' 'hooks' 'install' '--user' '--rtk' '--target' 'claude' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Claude rtk hook install failed' }
  & node 'scripts/aw-skills.mjs' 'hooks' 'install' '--user' '--rtk' '--target' 'codex' '--settings' (Join-Path $awCodexHome 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Codex rtk hook install failed' }
  & node 'scripts/aw-skills.mjs' 'hooks' 'install' '--user' '--rtk' '--target' 'antigravity' '--settings' (Join-Path $awGeminiConfigDir 'hooks.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-skills Antigravity rtk hook install failed' }
  # Model split: Sonnet main session (CLI default when no model is set); in Sonnet sessions a hook
  # asks Opus first on review and decision prompts. Opus sessions are left alone.
  & node 'scripts/aw-model-split.mjs' 'install' '--user' '--settings' (Join-Path $awHome '.claude/settings.json')
  if ($LASTEXITCODE -ne 0) { throw 'aw-model-split install failed' }
  # Claude Code auto-memory: when ~/.claude existed before install, ask interactively
  # whether to disable it and import its notes into AW memory (or honor -ClaudeAutoMemory).
  if ($claudeDirExisted) {
    $claudeSettingsFile = Join-Path $awHome '.claude/settings.json'
    $claudeAutoStateJs = @'
const fs = require('node:fs');
const file = process.argv[process.argv.length - 1];
let text = null;
try {
  text = fs.readFileSync(file, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (text === null) {
  console.log('not_false');
  process.exit(0);
}
let doc;
try {
  doc = JSON.parse(text);
} catch (error) {
  console.log(`skip:Skipped claude auto-memory: ${file} is not valid JSON (${error.message}); left as it is.`);
  process.exit(0);
}
if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
  console.log(`skip:Skipped claude auto-memory: ${file} has an unexpected shape; left as it is.`);
  process.exit(0);
}
console.log(doc.autoMemoryEnabled === false ? 'already_false' : 'not_false');
'@
    $claudeAutoState = ($claudeAutoStateJs | & node - $claudeSettingsFile | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) { throw 'claude auto-memory inspection failed' }
    if ($claudeAutoState.StartsWith('skip:')) {
      Write-Host $claudeAutoState.Substring(5)
    } elseif ($claudeAutoState -eq 'already_false') {
      if ($ClaudeAutoMemory -eq 'off') {
        & node 'scripts/aw-memory.mjs' 'import' 'claude-auto' '--claude-dir' (Join-Path $awHome '.claude')
        if ($LASTEXITCODE -ne 0) { Write-Warning 'claude-auto import failed; continuing install.' }
      }
    } elseif ($claudeAutoState -eq 'not_false') {
      $claudeAutoDecision = ''
      if ($ClaudeAutoMemory) {
        $claudeAutoDecision = $ClaudeAutoMemory
      } elseif ([Environment]::UserInteractive -and -not [Console]::IsInputRedirected) {
        Write-Host -NoNewline "AW keeps project memory in .aw/memory so every app shares it. Claude Code's private auto-memory keeps a separate copy only Claude can see. Turn it off and import its notes into project memory? [Y/n] "
        $answer = [Console]::ReadLine()
        if ($null -eq $answer) {
          $claudeAutoDecision = 'keep'
        } else {
          $answer = $answer.TrimEnd("`r")
          if ($answer -cin @('', 'y', 'Y', 'yes', 'YES')) {
            $claudeAutoDecision = 'off'
          } else {
            $claudeAutoDecision = 'keep'
          }
        }
      } else {
        $claudeAutoDecision = 'keep'
        Write-Host 'Claude auto-memory: kept enabled (non-interactive run; pass -ClaudeAutoMemory off to disable and import).'
      }
      if ($claudeAutoDecision -eq 'off') {
        & node 'scripts/aw-memory.mjs' 'import' 'claude-auto' '--claude-dir' (Join-Path $awHome '.claude')
        if ($LASTEXITCODE -eq 0) {
          $claudeAutoMemoryJs = @'
// Disables Claude Code autoMemoryEnabled and autoDreamEnabled when not already
// false, and tracks AW-owned changes in aw-added-settings.json so uninstall can
// restore prior values. Never overwrites user-set false, and re-runs with no
// changes write nothing (byte-stable).
const fs = require('node:fs');
const path = require('node:path');
const file = process.argv[process.argv.length - 1];
const addedFile = path.join(path.dirname(file), 'aw-added-settings.json');
const keys = ['autoMemoryEnabled', 'autoDreamEnabled'];
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const writeAtomic = (targetPath, doc, existed) => {
  // Write through a symlink (dotfiles repos link settings.json) to its target,
  // keeping the file's mode; the rename makes the write atomic.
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
let text = null;
try {
  text = fs.readFileSync(file, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
let settings = {};
if (text !== null) {
  try {
    settings = JSON.parse(text);
  } catch (error) {
    console.log(`Skipped claude auto-memory: ${file} is not valid JSON (${error.message}); left as it is.`);
    process.exit(0);
  }
}
if (!isObject(settings)) {
  console.log(`Skipped claude auto-memory: ${file} has an unexpected shape; left as it is.`);
  process.exit(0);
}
let addedText = null;
try {
  addedText = fs.readFileSync(addedFile, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
let addedDoc = {};
let addedExists = addedText !== null;
if (addedText !== null) {
  try {
    const parsedAdded = JSON.parse(addedText);
    if (!isObject(parsedAdded) || (parsedAdded.claudeAutoMemory !== undefined && !isObject(parsedAdded.claudeAutoMemory))) {
      throw new Error('unexpected shape');
    }
    addedDoc = parsedAdded;
  } catch (error) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const aside = `${addedFile}.corrupt-${stamp}`;
    fs.renameSync(addedFile, aside);
    console.error(`claudeAutoMemory: warning: ${addedFile} is corrupt (${error.message}); moved it to ${aside}`);
    addedDoc = {};
    addedExists = false;
  }
}
const addedClaude = { ...(addedDoc.claudeAutoMemory ?? {}) };
const updated = [];
let settingsChanged = false;
let addedChanged = false;
for (const k of keys) {
  if (settings[k] === false) continue;
  if (!Object.hasOwn(addedClaude, k) || !isObject(addedClaude[k])) {
    addedClaude[k] = Object.hasOwn(settings, k)
      ? { hadPrevious: true, previous: settings[k], value: false }
      : { hadPrevious: false, value: false };
    addedChanged = true;
  } else if (addedClaude[k].value !== false) {
    addedClaude[k] = { ...addedClaude[k], value: false };
    addedChanged = true;
  }
  settings[k] = false;
  updated.push(k);
  settingsChanged = true;
}
if (!settingsChanged && !addedChanged) {
  console.log('claude auto-memory: unchanged');
  process.exit(0);
}
if (settingsChanged) {
  writeAtomic(file, settings, text !== null);
}
if (addedChanged) {
  addedDoc.claudeAutoMemory = addedClaude;
  writeAtomic(addedFile, addedDoc, addedExists);
}
console.log(`claude auto-memory disabled (${updated.join(', ')})`);
'@
          $claudeAutoMemoryJs | & node - $claudeSettingsFile
          if ($LASTEXITCODE -ne 0) { throw 'claude auto-memory update failed' }
        } else {
          Write-Warning 'claude-auto import failed; keeping Claude auto-memory setting unchanged so you can retry.'
        }
      }
    }
  }
} finally {
  Pop-Location
}

# Command shims so aw-memory, aw-skills, token-bench, and mnema run without editing the PATH by hand.
$binDir = Join-Path $awHome '.agents/bin'
New-Item -ItemType Directory -Force -Path $binDir | Out-Null
foreach ($tool in 'aw-memory', 'aw-skills', 'token-bench') {
  $shim = "@echo off`r`nrem aw command shim (agentic-workspace)`r`nnode `"$repoRoot\scripts\$tool.mjs`" %*`r`n"
  Set-Content -Path (Join-Path $binDir "$tool.cmd") -Value $shim -NoNewline -Encoding ASCII
}
$mnemaShim = "@echo off`r`nrem aw command shim (agentic-workspace)`r`nnode `"$repoRoot\scripts\aw-memory.mjs`" %*`r`n"
Set-Content -Path (Join-Path $binDir 'mnema.cmd') -Value $mnemaShim -NoNewline -Encoding ASCII
if (($env:PATH -split ';') -notcontains $binDir) {
  Write-Host "Add $binDir to your PATH to use aw-memory, aw-skills, and token-bench."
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
Write-Host "  $claudeAgentsTarget\<name>.md -> $claudeAgentDefsSource\<name>.md (scout, runner, implementer, advisor)"
Write-Host "  $geminiInstructionsTarget -> $geminiInstructionsSource"
Write-Host "  $geminiReferencesTarget -> $agentsReferencesSource"
Write-Host "  $geminiRulesTarget\aw-<domain>.md -> $antigravityRulesSource\aw-<domain>.md"
Write-Host "  $geminiAgentsTarget\<name>.md -> $agentDefsSource\<name>.md (scout, runner, implementer, advisor)"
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
