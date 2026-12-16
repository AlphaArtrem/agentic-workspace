#!/usr/bin/env node
// Manage Claude Code `skillOverrides` for the workspace's skill listing.
//   report  estimate the skill-listing size, baseline vs effective
//   apply   merge/remove the generated aw-* overrides, plus name-only entries for
//           long bundled skills (only where the user set none), in the user settings
//   find    search skills and references for a task
//   use     turn whole stacks fully on for one project (settings.local.json)
//   hooks   install/uninstall/status of the skill-nudge hook and the native-swarm block
import { realpathSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opencodeUserConfigDir, opencodeUserPluginDir } from './lib/memory/hook-install.mjs';
import { repoRoot } from './lib/paths.mjs';
import { KNOWN_STACKS, loadRegisteredSkills } from './lib/registry.mjs';
import { loadSearchDocs } from './lib/skill-docs.mjs';
import { buildSkillIndex, searchSkills } from './lib/skill-find.mjs';
import {
  HEALTH_EVENT,
  HEALTH_MARKER,
  antigravityHealthCommand,
  antigravityHealthHookInstalled,
  FLAT_HEALTH_EVENT,
  codexHealthEntry,
  copilotHealthEntry,
  copilotHealthHookInstalled,
  cursorHealthEntry,
  cursorHealthHookInstalled,
  mergeCopilotHealthHook,
  mergeCursorHealthHook,
  removeCopilotHealthHook,
  removeCursorHealthHook,
  codexHealthHookInstalled,
  healthCommand,
  healthHookInstalled,
  mergeAntigravityHealthHook,
  mergeCodexHealthHook,
  mergeHealthHook,
  parseAddedSettingsDoc,
  recordAddedHook,
  removeAddedHook,
  removeAntigravityHealthHook,
  removeCodexHealthHook,
  removeHealthHook,
} from './lib/health-hook-install.mjs';
import {
  applySafeFixes,
  formatHealthNotice,
  formatHealthText,
  runHookHealth,
} from './lib/hook-health.mjs';
import {
  OPENCODE_RTK_CONFIG_FILENAME,
  RTK_ADDED_HOOK_KEY,
  RTK_EVENT,
  RTK_MARKER,
  applyOpencodeRtk,
  codexRtkEntry,
  copilotRtkEntry,
  findRtkOnPath,
  hasExternalOpencodeRtk,
  hasExternalRtkHook,
  mergeRtkHook,
  opencodeRtkConfigPath,
  removeRtkHook,
  rtkHookCommand,
  rtkHookInstalled,
} from './lib/rtk-wiring.mjs';
import {
  antigravityNudgeCommand,
  antigravityNudgeHookInstalled,
  codexNudgeEntry,
  codexNudgeHookInstalled,
  copilotNudgeEntry,
  copilotNudgeHookInstalled,
  cursorNudgeEntry,
  cursorNudgeHookInstalled,
  mergeAntigravityNudgeHook,
  mergeCodexNudgeHook,
  mergeCopilotNudgeHook,
  mergeCursorNudgeHook,
  mergeNudgeHook,
  nudgeCommand,
  nudgeHookInstalled,
  removeAntigravityNudgeHook,
  removeCodexNudgeHook,
  removeCopilotNudgeHook,
  removeCursorNudgeHook,
  removeNudgeHook,
} from './lib/skill-nudge-install.mjs';
import {
  installOpenCodeBlockPlugin,
  mergeSwarmBlock,
  openCodeBlockPluginDir,
  openCodeBlockPluginInstalled,
  removeOpenCodeBlockPlugin,
  removeSwarmBlock,
  swarmBlockInstalled,
} from './lib/swarm-block-install.mjs';
import {
  OVERRIDE_PREFIX,
  addBundledNameOnly,
  addedSettingsPath,
  buildSkillOverrides,
  removeBundledNameOnly,
  skillOverridesPath,
} from './lib/skill-overrides.mjs';

const USAGE = `Usage:
  aw-skills report [--project <dir>] [--settings <userSettingsPath>] [--json]
  aw-skills apply --user [--target claude|antigravity] [--settings <path>] [--dry-run] [--remove]
  aw-skills find "<query>" [--limit N] [--type skill|reference] [--json]
  aw-skills use <stack...> [--project <dir>]
  aw-skills use --list | --clear [--project <dir>]
  aw-skills hooks install|uninstall|status --user [--health|--rtk] [--target claude|codex|cursor|copilot|antigravity|opencode] [--settings <path>] [--dry-run] [--json]
  aw-skills doctor hooks [--project <dir>] [--json] [--fix-safe]`;

function userHome(env = process.env) {
  return env.AW_HOME || env.HOME || homedir();
}

function resolveTarget(rawTarget, { allowCodex = false, allowCursor = false, allowCopilot = false, allowOpencode = false } = {}) {
  const target = rawTarget ?? 'claude';
  const allowed = ['claude'];
  if (allowCodex) allowed.push('codex');
  if (allowCursor) allowed.push('cursor');
  if (allowCopilot) allowed.push('copilot');
  allowed.push('antigravity');
  if (allowOpencode) allowed.push('opencode');
  if (!allowed.includes(target)) {
    throw new UsageError(`unknown target: ${target} (expected ${allowed.join(' or ')})`);
  }
  return target;
}

function codexConfigDir(env = process.env) {
  const custom = typeof env.CODEX_HOME === 'string' && env.CODEX_HOME.trim() !== ''
    ? resolve(process.cwd(), env.CODEX_HOME)
    : null;
  return custom ?? join(userHome(env), '.codex');
}

function antigravityConfigDir(env = process.env) {
  const custom = typeof env.GEMINI_CONFIG_DIR === 'string' && env.GEMINI_CONFIG_DIR.trim() !== ''
    ? resolve(process.cwd(), env.GEMINI_CONFIG_DIR)
    : null;
  return custom ?? join(userHome(env), '.gemini', 'config');
}

class UsageError extends Error {}

function parseArgs(argv, valueFlags, boolFlags) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (valueFlags.includes(arg)) {
      if (argv[i + 1] === undefined) throw new UsageError(`${arg} needs a value`);
      flags[arg] = argv[(i += 1)];
    } else if (boolFlags.includes(arg)) {
      flags[arg] = true;
    } else if (arg.startsWith('--')) {
      throw new UsageError(`unknown option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}

// Missing file is an empty object; an unreadable or invalid file is an error so
// callers never overwrite settings they could not parse.
async function readSettings(path) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`cannot read ${path}: ${error.message}`);
  }
  if (text.trim() === '') return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`${path} is not valid JSON (${error.message}); leaving it untouched`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${path} is not a JSON object; leaving it untouched`);
  }
  return parsed;
}

async function writeSettings(path, settings, { backup }) {
  await mkdir(dirname(path), { recursive: true });
  if (backup) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    await copyFile(path, `${path}.aw-backup-${stamp}`).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
  await writeFile(path, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
}

async function loadGeneratedOverrides() {
  try {
    return JSON.parse(await readFile(skillOverridesPath, 'utf8'));
  } catch {
    // Fall back to computing it so a fresh clone works before sync-skills ran.
    return buildSkillOverrides(await loadRegisteredSkills());
  }
}

const isAw = (key) => key.startsWith(OVERRIDE_PREFIX);

// Pure: returns the settings object after merging (or removing) aw-* overrides.
function mergeOverrides(settings, generated, remove) {
  const next = { ...settings };
  const kept = Object.fromEntries(
    Object.entries(settings.skillOverrides ?? {}).filter(([key]) => !isAw(key)),
  );
  const merged = remove ? kept : { ...kept, ...generated };

  if (Object.keys(merged).length === 0) delete next.skillOverrides;
  else next.skillOverrides = merged;
  return next;
}

// Reads the aw-added-settings.json document; missing means empty. A corrupt
// record must not abort the installer: it is moved aside with a warning and
// reported as `corrupt`, so apply adds only names with no user entry and remove
// deletes nothing (without the record, ownership is unknown).
async function readAddedDoc(path) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { doc: {}, exists: false, corrupt: false };
    throw new Error(`cannot read ${path}: ${error.message}`);
  }
  try {
    return { doc: parseAddedSettingsDoc(text, path), exists: true, corrupt: false };
  } catch (error) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const aside = `${path}.corrupt-${stamp}`;
    await rename(path, aside);
    console.error(`aw-skills: warning: ${error.message}; moved it to ${aside}`);
    return { doc: {}, exists: false, corrupt: true };
  }
}

// Pure: sets (or drops, when empty) skillOverrides on a copy of settings.
function withOverrides(settings, overrides) {
  const next = { ...settings };
  if (Object.keys(overrides).length === 0) delete next.skillOverrides;
  else next.skillOverrides = overrides;
  return next;
}

// Pure: the settings and the added-values record after apply or remove. Bundled
// names are handled before the aw-* merge so key order is stable across re-runs.
function planApply(settings, generated, added, remove) {
  const current = settings.skillOverrides ?? {};
  if (remove) {
    const trimmed = withOverrides(settings, removeBundledNameOnly(current, added));
    return { next: mergeOverrides(trimmed, {}, true), nextAdded: null };
  }
  const bundled = addBundledNameOnly(current, added);
  const next = mergeOverrides(withOverrides(settings, bundled.overrides), generated, false);
  return { next, nextAdded: bundled.added };
}

// Pure: merges or removes the repo's `.agents/skills` entry in Antigravity `skills.json`.
export function planAntigravitySkills(settings, skillsDir, generated, remove) {
  if (settings.entries !== undefined && !Array.isArray(settings.entries)) {
    throw new TypeError('"entries" is not an array');
  }
  const targetResolved = resolve(skillsDir);
  const matchesDir = (entry) => (
    entry !== null
    && typeof entry === 'object'
    && !Array.isArray(entry)
    && typeof entry.path === 'string'
    && resolve(entry.path) === targetResolved
  );

  if (remove) {
    const kept = (settings.entries ?? []).filter((entry) => !matchesDir(entry));
    const next = { ...settings };
    if (kept.length === 0) delete next.entries;
    else next.entries = kept;
    return next;
  }

  const deprecated = Object.entries(generated)
    .filter(([, value]) => value === 'off')
    .map(([slug]) => slug)
    .sort();
  const wanted = deprecated.length > 0 ? { path: skillsDir, exclude: deprecated } : { path: skillsDir };
  const existing = settings.entries ?? [];
  let replaced = false;
  const entries = [];
  for (const item of existing) {
    if (matchesDir(item)) {
      if (!replaced) {
        entries.push(wanted);
        replaced = true;
      }
    } else {
      entries.push(item);
    }
  }
  if (!replaced) entries.push(wanted);
  return { ...settings, entries };
}

async function applyAntigravitySkills(flags) {
  const path = resolve(flags['--settings'] ?? join(antigravityConfigDir(), 'skills.json'));
  const remove = Boolean(flags['--remove']);
  const settings = await readSettings(path);
  if (settings.entries !== undefined && !Array.isArray(settings.entries)) {
    throw new Error(`${path} has an entries field that is not an array; leaving it untouched`);
  }
  const skillsDir = join(repoRoot, '.agents', 'skills');
  const generated = remove ? {} : await loadGeneratedOverrides();
  const next = planAntigravitySkills(settings, skillsDir, generated, remove);

  if (JSON.stringify(next) === JSON.stringify(settings)) {
    console.log(`No change: ${path}`);
    return;
  }
  const deleteEmpty = remove && Object.keys(next).length === 0;
  const what = remove ? 'remove Antigravity skills entry' : 'apply Antigravity skills entry';
  if (flags['--dry-run']) {
    console.log(`Would ${deleteEmpty ? 'remove' : 'update'} ${path} (${what})`);
    return;
  }
  if (deleteEmpty) {
    await rm(path, { force: true });
    console.log(`Removed ${path} (removed Antigravity skills entry)`);
    return;
  }
  await writeSettings(path, next, { backup: true });
  console.log(`Updated ${path} (${remove ? 'removed' : 'applied'} Antigravity skills entry)`);
}

async function applyCommand(argv) {
  const { flags } = parseArgs(argv, ['--settings', '--target'], ['--user', '--dry-run', '--remove']);
  if (!flags['--user']) throw new UsageError('apply needs --user');
  const target = resolveTarget(flags['--target']);
  if (target === 'antigravity') {
    await applyAntigravitySkills(flags);
    return;
  }
  const path = resolve(flags['--settings'] ?? join(userHome(), '.claude', 'settings.json'));
  const remove = Boolean(flags['--remove']);
  const settings = await readSettings(path);
  const { skillOverrides } = settings;
  if (skillOverrides !== undefined && (skillOverrides === null || typeof skillOverrides !== 'object' || Array.isArray(skillOverrides))) {
    throw new Error(`${path} has a skillOverrides that is not an object; leaving it untouched`);
  }
  const trackPath = addedSettingsPath(path);
  const { doc, exists, corrupt } = await readAddedDoc(trackPath);
  const added = doc.skillOverrides ?? {};
  const generated = remove ? {} : await loadGeneratedOverrides();
  const { next, nextAdded } = corrupt && remove
    ? { next: mergeOverrides(settings, {}, true), nextAdded: null }
    : planApply(settings, generated, added, remove);

  const nextDoc = { ...doc };
  if (remove) delete nextDoc.skillOverrides;
  else nextDoc.skillOverrides = nextAdded;

  const settingsChanged = JSON.stringify(next) !== JSON.stringify(settings);
  const trackChanged = remove
    ? (exists && JSON.stringify(nextDoc) !== JSON.stringify(doc))
    : JSON.stringify(nextDoc) !== JSON.stringify(doc);
  if (!settingsChanged && !trackChanged) {
    console.log(`No change: ${path}`);
    return;
  }
  const what = remove ? 'remove aw-* and bundled skillOverrides' : 'apply aw-* and bundled skillOverrides';
  if (flags['--dry-run']) {
    console.log(`Would update ${path} (${what})`);
    return;
  }
  // Settings first: if the record write fails, the worst case is a value AW
  // added that the uninstaller later leaves in place, never a user value lost.
  if (settingsChanged) await writeSettings(path, next, { backup: true });
  if (trackChanged) {
    if (remove && Object.keys(nextDoc).length === 0) {
      await rm(trackPath, { force: true });
    } else {
      await mkdir(dirname(trackPath), { recursive: true });
      await writeFile(trackPath, `${JSON.stringify(nextDoc, null, 2)}\n`, 'utf8');
    }
  }
  console.log(`Updated ${path} (${remove ? 'removed' : 'applied'} aw-* and bundled skillOverrides)`);
}

// Installs, removes, or reports AW hooks (skill-nudge or --health) in user settings.
// Same safety as apply: invalid JSON is refused, an unchanged file is not
// written, and a timestamped backup is taken before any change.
async function hooksCommand(argv) {
  const [action, ...rest] = argv;
  if (!['install', 'uninstall', 'status'].includes(action)) {
    throw new UsageError('hooks needs install, uninstall, or status');
  }
  const { flags } = parseArgs(rest, ['--settings', '--target'], ['--user', '--dry-run', '--json', '--health', '--rtk']);
  if (!flags['--user']) throw new UsageError(`hooks ${action} needs --user`);
  if (flags['--health'] && flags['--rtk']) throw new UsageError('hooks cannot combine --health and --rtk');

  if (flags['--rtk']) {
    const target = resolveTarget(flags['--target'], { allowCodex: true, allowCursor: true, allowCopilot: true, allowOpencode: true });
    if (target === 'opencode') {
      const resolvedSetting = flags['--settings'] ? resolve(flags['--settings']) : null;
      const pluginDir = resolvedSetting
        ? (basename(resolvedSetting) === OPENCODE_RTK_CONFIG_FILENAME ? dirname(resolvedSetting) : resolvedSetting)
        : opencodeUserPluginDir(process.env);
      const configPath = opencodeRtkConfigPath(pluginDir);
      const opencodeDir = resolvedSetting
        ? (basename(dirname(pluginDir)) === 'plugins' ? dirname(dirname(pluginDir)) : dirname(pluginDir))
        : opencodeUserConfigDir(process.env);
      const rtkPath = findRtkOnPath({ env: process.env });
      const rtkOnPath = Boolean(rtkPath);

      if (action === 'install' && rtkPath === null) {
        console.log(`No change: ${configPath} (rtk not on PATH)`);
        return;
      }

      const currentCfg = await readSettings(configPath);
      const installed = rtkHookInstalled(currentCfg, 'opencode');
      const userRtkPresent = hasExternalRtkHook(currentCfg, 'opencode') || await hasExternalOpencodeRtk({ opencodeDir, pluginDir });

      if (action === 'status') {
        if (flags['--json']) {
          console.log(JSON.stringify({ path: configPath, target, rtk: true, rtkOnPath, installed, userRtkPresent }, null, 2));
        } else {
          console.log(`rtk hook (${target}) ${installed ? 'installed' : 'not installed'}: ${configPath}`);
        }
        return;
      }

      const install = action === 'install';
      const trackPath = addedSettingsPath(join(opencodeDir, 'aw-memory-rtk.json'));
      const { doc, exists } = await readAddedDoc(trackPath);
      const res = await applyOpencodeRtk({
        action,
        pluginDir,
        opencodeDir,
        addedHooks: doc.hooks ?? null,
        dryRun: Boolean(flags['--dry-run']),
      });
      if (install && res.skippedReason === 'user-rtk-present') {
        console.log(`No change: ${configPath} (user rtk hook preserved)`);
        return;
      }

      const nextDoc = install
        ? recordAddedHook(doc, RTK_ADDED_HOOK_KEY, { event: RTK_EVENT, marker: RTK_MARKER, command: configPath })
        : removeAddedHook(doc, RTK_ADDED_HOOK_KEY);
      const trackChanged = install
        ? JSON.stringify(nextDoc) !== JSON.stringify(doc)
        : (exists && JSON.stringify(nextDoc) !== JSON.stringify(doc));

      if (!res.changed && !trackChanged) {
        console.log(`No change: ${configPath}`);
        return;
      }
      const verb = install ? 'install' : 'remove';
      if (flags['--dry-run']) {
        console.log(`Would update ${configPath} (${verb} rtk hook)`);
        return;
      }
      if (trackChanged) {
        if (!install && Object.keys(nextDoc).length === 0) {
          await rm(trackPath, { force: true });
        } else {
          await mkdir(dirname(trackPath), { recursive: true });
          await writeFile(trackPath, `${JSON.stringify(nextDoc, null, 2)}\n`, 'utf8');
        }
      }
      console.log(`Updated ${configPath} (${install ? 'installed' : 'removed'} rtk hook)`);
      return;
    }

    const defaultPath = target === 'antigravity'
      ? join(antigravityConfigDir(), 'hooks.json')
      : target === 'codex'
        ? join(codexConfigDir(), 'hooks.json')
        : target === 'cursor'
          ? (process.env.CURSOR_HOOKS_PATH ? resolve(process.cwd(), process.env.CURSOR_HOOKS_PATH) : join(userHome(), '.cursor', 'hooks.json'))
          : target === 'copilot'
            ? (process.env.COPILOT_HOOKS_PATH ? resolve(process.cwd(), process.env.COPILOT_HOOKS_PATH) : join(userHome(), '.copilot', 'hooks', 'aw-hooks.json'))
            : join(userHome(), '.claude', 'settings.json');
    const path = resolve(flags['--settings'] ?? defaultPath);
    const rtkPath = findRtkOnPath({ env: process.env });
    const rtkOnPath = Boolean(rtkPath);

    if (action === 'install' && rtkPath === null) {
      console.log(`No change: ${path} (rtk not on PATH)`);
      return;
    }

    let antigravityPluginHooks = null;
    if (target === 'antigravity') {
      try {
        const pluginText = await readFile(join(dirname(path), 'plugins', 'rtk', 'hooks.json'), 'utf8');
        const parsed = JSON.parse(pluginText);
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          antigravityPluginHooks = parsed;
        }
      } catch {
        antigravityPluginHooks = null;
      }
    }

    const settings = await readSettings(path);
    const installed = rtkHookInstalled(settings, target);
    const userRtkPresent = hasExternalRtkHook(settings, target, { antigravityPluginHooks });

    if (action === 'status') {
      if (flags['--json']) {
        console.log(JSON.stringify({ path, target, rtk: true, rtkOnPath, installed, userRtkPresent }, null, 2));
      } else {
        console.log(`rtk hook (${target}) ${installed ? 'installed' : 'not installed'}: ${path}`);
      }
      return;
    }

    const install = action === 'install';
    const trackPath = addedSettingsPath(path);
    const { doc, exists } = await readAddedDoc(trackPath);

    let next = settings;
    let nextDoc = doc;
    if (install) {
      const merged = mergeRtkHook(settings, target, { antigravityPluginHooks });
      if (merged.skippedReason === 'user-rtk-present') {
        console.log(`No change: ${path} (user rtk hook preserved)`);
        return;
      }
      next = merged.settings;
      const entryCommand = target === 'codex'
        ? codexRtkEntry().command
        : (target === 'copilot' ? copilotRtkEntry().bash : rtkHookCommand(target));
      nextDoc = recordAddedHook(doc, RTK_ADDED_HOOK_KEY, {
        event: (target === 'cursor' || target === 'copilot') ? 'preToolUse' : RTK_EVENT,
        marker: RTK_MARKER,
        command: entryCommand,
      });
    } else {
      next = removeRtkHook(settings, target, { addedHooks: doc.hooks ?? null });
      nextDoc = removeAddedHook(doc, RTK_ADDED_HOOK_KEY);
    }

    const settingsChanged = JSON.stringify(next) !== JSON.stringify(settings);
    const trackChanged = install
      ? JSON.stringify(nextDoc) !== JSON.stringify(doc)
      : (exists && JSON.stringify(nextDoc) !== JSON.stringify(doc));

    if (!settingsChanged && !trackChanged) {
      console.log(`No change: ${path}`);
      return;
    }
    const verb = install ? 'install' : 'remove';
    if (flags['--dry-run']) {
      console.log(`Would update ${path} (${verb} rtk hook)`);
      return;
    }
    if (settingsChanged) await writeSettings(path, next, { backup: true });
    if (trackChanged) {
      if (!install && Object.keys(nextDoc).length === 0) {
        await rm(trackPath, { force: true });
      } else {
        await mkdir(dirname(trackPath), { recursive: true });
        await writeFile(trackPath, `${JSON.stringify(nextDoc, null, 2)}\n`, 'utf8');
      }
    }
    console.log(`Updated ${path} (${install ? 'installed' : 'removed'} rtk hook)`);
    return;
  }

  if (flags['--health']) {
    const target = resolveTarget(flags['--target'], { allowCodex: true, allowCursor: true, allowCopilot: true });
    const defaultPath = target === 'antigravity'
      ? join(antigravityConfigDir(), 'hooks.json')
      : target === 'codex'
        ? join(codexConfigDir(), 'hooks.json')
        : target === 'cursor'
          ? join(userHome(), '.cursor', 'hooks.json')
          : target === 'copilot'
            ? join(userHome(), '.copilot', 'hooks', 'aw-hooks.json')
            : join(userHome(), '.claude', 'settings.json');
    const path = resolve(flags['--settings'] ?? defaultPath);
    const settings = await readSettings(path);
    const installed = target === 'antigravity'
      ? antigravityHealthHookInstalled(settings)
      : target === 'codex'
        ? codexHealthHookInstalled(settings)
        : target === 'cursor'
          ? cursorHealthHookInstalled(settings)
          : target === 'copilot'
            ? copilotHealthHookInstalled(settings)
            : healthHookInstalled(settings);

    if (action === 'status') {
      if (flags['--json']) console.log(JSON.stringify({ path, target, health: true, installed }, null, 2));
      else console.log(`health hook (${target}) ${installed ? 'installed' : 'not installed'}: ${path}`);
      return;
    }

    const install = action === 'install';
    let entryCommand;
    let next;
    if (target === 'antigravity') {
      entryCommand = antigravityHealthCommand();
      next = install ? mergeAntigravityHealthHook(settings, entryCommand) : removeAntigravityHealthHook(settings);
    } else if (target === 'codex') {
      const entry = codexHealthEntry();
      entryCommand = entry.command;
      next = install ? mergeCodexHealthHook(settings, entry) : removeCodexHealthHook(settings);
    } else if (target === 'cursor') {
      const entry = cursorHealthEntry();
      entryCommand = entry.command;
      next = install ? mergeCursorHealthHook(settings, entry) : removeCursorHealthHook(settings);
    } else if (target === 'copilot') {
      const entry = copilotHealthEntry();
      entryCommand = entry.bash;
      next = install ? mergeCopilotHealthHook(settings, entry) : removeCopilotHealthHook(settings);
    } else {
      entryCommand = healthCommand();
      next = install ? mergeHealthHook(settings, entryCommand) : removeHealthHook(settings);
    }

    const trackPath = addedSettingsPath(path);
    const { doc, exists } = await readAddedDoc(trackPath);
    const nextDoc = install
      ? recordAddedHook(doc, 'aw-health', { event: (target === 'cursor' || target === 'copilot') ? FLAT_HEALTH_EVENT : HEALTH_EVENT, marker: HEALTH_MARKER, command: entryCommand })
      : removeAddedHook(doc, 'aw-health');

    const settingsChanged = JSON.stringify(next) !== JSON.stringify(settings);
    const trackChanged = install
      ? JSON.stringify(nextDoc) !== JSON.stringify(doc)
      : (exists && JSON.stringify(nextDoc) !== JSON.stringify(doc));

    if (!settingsChanged && !trackChanged) {
      console.log(`No change: ${path}`);
      return;
    }
    const verb = install ? 'install' : 'remove';
    if (flags['--dry-run']) {
      console.log(`Would update ${path} (${verb} health hook)`);
      return;
    }
    if (settingsChanged) await writeSettings(path, next, { backup: true });
    if (trackChanged) {
      if (!install && Object.keys(nextDoc).length === 0) {
        await rm(trackPath, { force: true });
      } else {
        await mkdir(dirname(trackPath), { recursive: true });
        await writeFile(trackPath, `${JSON.stringify(nextDoc, null, 2)}\n`, 'utf8');
      }
    }
    console.log(`Updated ${path} (${install ? 'installed' : 'removed'} health hook)`);
    return;
  }

  const target = resolveTarget(flags['--target'], { allowCodex: true, allowCursor: true, allowCopilot: true, allowOpencode: true });
  if (target === 'opencode') {
    await openCodeSwarmBlock(action, flags);
    return;
  }
  const defaultPath = target === 'antigravity'
    ? join(antigravityConfigDir(), 'hooks.json')
    : target === 'codex'
      ? join(codexConfigDir(), 'hooks.json')
      : target === 'cursor'
        ? join(userHome(), '.cursor', 'hooks.json')
        : target === 'copilot'
          ? join(userHome(), '.copilot', 'hooks', 'aw-hooks.json')
          : join(userHome(), '.claude', 'settings.json');
  const path = resolve(flags['--settings'] ?? defaultPath);
  const settings = await readSettings(path);
  const nudgeOps = {
    antigravity: { installed: antigravityNudgeHookInstalled, merge: () => mergeAntigravityNudgeHook(settings, antigravityNudgeCommand()), remove: removeAntigravityNudgeHook },
    codex: { installed: codexNudgeHookInstalled, merge: () => mergeCodexNudgeHook(settings, codexNudgeEntry()), remove: removeCodexNudgeHook },
    cursor: { installed: cursorNudgeHookInstalled, merge: () => mergeCursorNudgeHook(settings, cursorNudgeEntry()), remove: removeCursorNudgeHook },
    copilot: { installed: copilotNudgeHookInstalled, merge: () => mergeCopilotNudgeHook(settings, copilotNudgeEntry()), remove: removeCopilotNudgeHook },
    claude: { installed: nudgeHookInstalled, merge: () => mergeNudgeHook(settings, nudgeCommand()), remove: removeNudgeHook },
  }[target];
  const installed = nudgeOps.installed(settings) && swarmBlockInstalled(target, settings);

  if (action === 'status') {
    if (flags['--json']) console.log(JSON.stringify({ path, installed }, null, 2));
    else console.log(`skill-nudge and swarm-block hooks ${installed ? 'installed' : 'not installed'}: ${path}`);
    return;
  }
  const install = action === 'install';
  const next = install ? mergeSwarmBlock(target, nudgeOps.merge()) : removeSwarmBlock(target, nudgeOps.remove(settings));
  if (JSON.stringify(next) === JSON.stringify(settings)) {
    console.log(`No change: ${path}`);
    return;
  }
  const verb = install ? 'install' : 'remove';
  if (flags['--dry-run']) {
    console.log(`Would update ${path} (${verb} skill-nudge and swarm-block hooks)`);
    return;
  }
  await writeSettings(path, next, { backup: true });
  console.log(`Updated ${path} (${install ? 'installed' : 'removed'} skill-nudge and swarm-block hooks)`);
}

// OpenCode has no settings file for these: the swarm block is a plugin directory. --settings may name
// the plugin directory (or its index.mjs).
async function openCodeSwarmBlock(action, flags) {
  const given = flags['--settings'] ? resolve(flags['--settings']) : null;
  const pluginDir = given
    ? (basename(given) === 'index.mjs' ? dirname(given) : given)
    : openCodeBlockPluginDir(opencodeUserConfigDir(process.env));
  const installed = openCodeBlockPluginInstalled(pluginDir);
  if (action === 'status') {
    console.log(flags['--json']
      ? JSON.stringify({ path: pluginDir, installed }, null, 2)
      : `swarm-block plugin (opencode) ${installed ? 'installed' : 'not installed'}: ${pluginDir}`);
    return;
  }
  const install = action === 'install';
  const verb = install ? 'install' : 'remove';
  if (flags['--dry-run']) {
    console.log(install === installed ? `No change: ${pluginDir}` : `Would update ${pluginDir} (${verb} swarm-block plugin)`);
    return;
  }
  const changed = install ? installOpenCodeBlockPlugin(pluginDir) : removeOpenCodeBlockPlugin(pluginDir);
  console.log(changed ? `Updated ${pluginDir} (${install ? 'installed' : 'removed'} swarm-block plugin)` : `No change: ${pluginDir}`);
}

async function refreshHealthCacheBestEffort(report, env = process.env) {
  const cachePath = typeof env.AW_HEALTH_CACHE_PATH === 'string' && env.AW_HEALTH_CACHE_PATH.trim() !== ''
    ? env.AW_HEALTH_CACHE_PATH
    : join(userHome(env), '.cache', 'aw-skills', 'health.json');
  try {
    await mkdir(dirname(cachePath), { recursive: true });
    const tmp = `${cachePath}.${process.pid}.tmp`;
    const payload = {
      checkedAtMs: Date.now(),
      healthy: report.healthy,
      notice: formatHealthNotice(report),
      lastNotifiedAtMs: null,
      issueCount: (report.issues?.length ?? 0) + (report.activeTranscriptErrors?.length ?? 0),
    };
    await writeFile(tmp, `${JSON.stringify(payload)}\n`, 'utf8');
    await rename(tmp, cachePath);
  } catch {
    // Cache refresh is best-effort.
  }
}

async function doctorCommand(argv) {
  const [target, ...rest] = argv;
  if (target !== 'hooks') {
    throw new UsageError(target ? `unknown doctor target: ${target} (expected hooks)` : 'doctor needs hooks');
  }
  const { flags } = parseArgs(rest, ['--project'], ['--json', '--fix-safe']);
  const projectDir = resolve(flags['--project'] ?? process.cwd());
  let report = await runHookHealth({ projectDir, env: process.env });
  let fixResult = null;
  if (flags['--fix-safe']) {
    fixResult = await applySafeFixes(report, { projectDir, env: process.env });
    report = await runHookHealth({ projectDir, env: process.env });
    await refreshHealthCacheBestEffort(report, process.env);
  }
  if (flags['--json']) {
    console.log(JSON.stringify(fixResult ? { ...report, fixResult } : report, null, 2));
    return;
  }
  console.log(formatHealthText(report, fixResult));
}

async function useCommand(argv) {
  const { flags, positional } = parseArgs(argv, ['--project'], ['--list', '--clear']);
  const skills = await loadRegisteredSkills();

  if (flags['--list']) {
    for (const stack of KNOWN_STACKS) {
      const count = skills.filter((skill) => skill.stacks.includes(stack)).length;
      console.log(`${stack.padEnd(12)} ${count}`);
    }
    return;
  }

  const project = resolve(flags['--project'] ?? process.cwd());
  const path = join(project, '.claude', 'settings.local.json');

  if (flags['--clear']) {
    const settings = await readSettings(path);
    const next = mergeOverrides(settings, {}, true);
    if (JSON.stringify(next) !== JSON.stringify(settings)) await writeSettings(path, next, { backup: false });
    console.log(`Cleared aw-* skillOverrides in ${path}`);
    return;
  }

  if (positional.length === 0) throw new UsageError('use needs at least one stack (or --list / --clear)');
  const unknown = positional.filter((stack) => !KNOWN_STACKS.includes(stack));
  if (unknown.length > 0) {
    throw new UsageError(`Unknown stack: ${unknown.join(', ')}. Valid stacks: ${KNOWN_STACKS.join(', ')}`);
  }

  const settings = await readSettings(path);
  const enable = Object.fromEntries(
    skills
      .filter((skill) => skill.stacks.some((stack) => positional.includes(stack)))
      .map((skill) => [skill.slug, 'on']),
  );
  const next = { ...settings, skillOverrides: { ...(settings.skillOverrides ?? {}), ...enable } };
  await writeSettings(path, next, { backup: false });
  console.log(`Enabled ${Object.keys(enable).length} skills (${positional.join(', ')}) in ${path}`);
}

async function reportCommand(argv) {
  const { flags } = parseArgs(argv, ['--project', '--settings'], ['--json']);
  const project = resolve(flags['--project'] ?? process.cwd());
  const userPath = resolve(flags['--settings'] ?? join(homedir(), '.claude', 'settings.json'));
  const skills = await loadRegisteredSkills();

  // Later layers win: user < project < project-local.
  const layers = [userPath, join(project, '.claude', 'settings.json'), join(project, '.claude', 'settings.local.json')];
  const overrides = {};
  for (const layer of layers) Object.assign(overrides, (await readSettings(layer)).skillOverrides ?? {});

  const full = (skill) => `- ${skill.slug}: ${skill.description}\n`.length;
  const nameOnly = (skill) => `- ${skill.slug}\n`.length;
  const baseline = { chars: skills.reduce((sum, skill) => sum + full(skill), 0), counts: { on: skills.length } };
  const effective = { chars: 0, counts: { on: 0, 'name-only': 0, 'user-invocable-only': 0, off: 0 } };

  for (const skill of skills) {
    const value = overrides[skill.slug] ?? 'on';
    effective.counts[value] = (effective.counts[value] ?? 0) + 1;
    if (value === 'on') effective.chars += full(skill);
    else if (value === 'name-only') effective.chars += nameOnly(skill);
  }
  baseline.tokens = Math.round(baseline.chars / 4);
  effective.tokens = Math.round(effective.chars / 4);

  if (flags['--json']) {
    console.log(JSON.stringify({ skills: skills.length, baseline, effective }, null, 2));
    return;
  }
  console.log(`Skills registered: ${skills.length}`);
  for (const [value, count] of Object.entries(effective.counts)) console.log(`  ${value.padEnd(20)} ${count}`);
  console.log(`Baseline (all on): ${baseline.chars} chars, ~${baseline.tokens} tokens`);
  console.log(`Effective:         ${effective.chars} chars, ~${effective.tokens} tokens`);
}

async function findCommand(argv) {
  const { flags, positional } = parseArgs(argv, ['--limit', '--type'], ['--json']);
  const query = positional.join(' ').trim();
  if (!query) throw new UsageError('find needs a non-empty query');
  const limit = flags['--limit'] === undefined ? 3 : Number(flags['--limit']);
  if (!Number.isInteger(limit) || limit < 1) throw new UsageError('--limit must be a positive integer');
  const type = flags['--type'];
  if (type !== undefined && !['skill', 'reference'].includes(type)) {
    throw new UsageError('--type must be skill or reference');
  }

  const hits = searchSkills(buildSkillIndex(await loadSearchDocs()), query, { limit, type });
  if (flags['--json']) {
    console.log(JSON.stringify(hits, null, 2));
    return;
  }
  if (hits.length === 0) {
    console.log('No matching skills or references.');
    return;
  }
  // Absolute paths so the hit can be opened from any working directory.
  console.log(hits.map((hit) => `${hit.name} — ${hit.description}\n${join(repoRoot, hit.path)}`).join('\n\n'));
}

const commands = {
  find: findCommand,
  report: reportCommand,
  apply: applyCommand,
  use: useCommand,
  hooks: hooksCommand,
  doctor: doctorCommand,
};

function isDirectRun() {
  if (!process.argv[1]) return false;
  const scriptPath = fileURLToPath(import.meta.url);
  try {
    return realpathSync(process.argv[1]) === realpathSync(scriptPath);
  } catch {
    return resolve(process.argv[1]) === resolve(scriptPath);
  }
}

if (isDirectRun()) {
  try {
    const [command, ...rest] = process.argv.slice(2);
    if (!commands[command]) throw new UsageError(command ? `unknown command: ${command}` : 'missing command');
    await commands[command](rest);
  } catch (error) {
    console.error(`aw-skills: ${error.message}`);
    if (error instanceof UsageError) console.error(USAGE);
    process.exitCode = 1;
  }
}
