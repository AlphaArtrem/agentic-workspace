#!/usr/bin/env node
// CLI: install, remove or report the Sonnet-main + Opus-advisor hooks in a Claude Code settings file.
// Same safety as aw-skills hooks: refuse invalid JSON, no write when nothing changes, backup before a change.
// Ownership of `model`: a state file next to the settings file records that AW set it, so uninstall
// never removes a model the user chose.
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { FALLBACK_CONFIG_NAME, parseConfig as parseFallbackConfig, unwrapStatusLine, wrapStatusLine } from './lib/usage-fallback.mjs';
import { MODEL_SET_BY_AW, mergeModelSplit, modelSplitCommand, modelSplitStatus, removeModelSplit } from './lib/model-split.mjs';

const USAGE = 'Usage: aw-model-split install|uninstall|status --user [--settings <path>] [--dry-run] [--json]';

class UsageError extends Error {}

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--settings') {
      if (argv[i + 1] === undefined) throw new UsageError('--settings needs a value');
      flags[arg] = argv[(i += 1)];
    } else if (['--user', '--dry-run', '--json'].includes(arg)) flags[arg] = true;
    else throw new UsageError(`unknown option: ${arg}`);
  }
  return flags;
}

// Missing file is an empty object; an unreadable or invalid file is an error so we never overwrite it.
async function readJsonObject(path) {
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

async function writeSettings(path, settings) {
  await mkdir(dirname(path), { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  await copyFile(path, `${path}.aw-backup-${stamp}`).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  // Atomic: a crash mid-write must never leave a truncated settings file.
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  await rename(tmp, path);
}

async function main(argv) {
  const [action, ...rest] = argv;
  if (!['install', 'uninstall', 'status'].includes(action)) throw new UsageError('needs install, uninstall, or status');
  const flags = parseArgs(rest);
  if (!flags['--user']) throw new UsageError(`${action} needs --user`);
  const path = resolve(flags['--settings'] ?? join(homedir(), '.claude', 'settings.json'));
  const statePath = join(dirname(path), 'aw-model-split.json');
  const settings = await readJsonObject(path);
  const state = await readJsonObject(statePath);
  const modelSetByAw = typeof state.modelSetByAw === 'string' ? state.modelSetByAw : null;

  if (action === 'status') {
    const status = { path, ...modelSplitStatus(settings), modelSetByAw: modelSetByAw !== null && settings.model === modelSetByAw };
    if (flags['--json']) console.log(JSON.stringify(status, null, 2));
    else console.log(`model split: SessionStart ${status.hooks.SessionStart ? 'on' : 'off'}, UserPromptSubmit ${status.hooks.UserPromptSubmit ? 'on' : 'off'}, model ${status.model ?? '(none)'}${status.modelSetByAw ? ' (set by AW)' : ''}: ${path}`);
    return;
  }

  const install = action === 'install';
  // The user removed the model AW had set: that is a decline, remembered so install never re-adds it.
  const declined = install && (state.declined === true || (modelSetByAw !== null && settings.model === undefined));
  const merged = install ? mergeModelSplit(settings, modelSplitCommand(), { setModel: !declined }) : removeModelSplit(settings, { modelSetByAw });
  // Claude-only usage fallback: only when this user has a local config file; the tap saves plan limits for the hook.
  const fallbackPath = join(dirname(path), FALLBACK_CONFIG_NAME);
  const fallbackConfig = await readJsonObject(fallbackPath);
  const hasFallback = Object.keys(fallbackConfig).length > 0;
  // Wrap only for an enabled config on install; in every other case (uninstall, disabled, emptied) take the tap back out.
  const wanted = install && hasFallback && parseFallbackConfig(fallbackConfig) !== null;
  const wrapped = wanted ? wrapStatusLine(merged, fallbackConfig) : unwrapStatusLine(merged, fallbackConfig);
  const next = wrapped.settings;
  const fallbackChanged = JSON.stringify(wrapped.config) !== JSON.stringify(fallbackConfig);
  let wantedState = {};
  if (install) {
    if (declined) wantedState = { declined: true };
    else if (settings.model === undefined) wantedState = { modelSetByAw: MODEL_SET_BY_AW };
    else if (modelSetByAw !== null) wantedState = { modelSetByAw };
  }
  const currentState = state.declined === true ? { declined: true } : modelSetByAw !== null ? { modelSetByAw } : {};
  const settingsChanged = JSON.stringify(next) !== JSON.stringify(settings);
  const stateChanged = JSON.stringify(wantedState) !== JSON.stringify(currentState);
  if (!settingsChanged && !stateChanged && !fallbackChanged) {
    console.log(`No change: ${path}`);
    return;
  }
  const verb = install ? 'install' : 'remove';
  if (flags['--dry-run']) {
    console.log(`Would update ${path} (${verb} model split)`);
    return;
  }
  if (fallbackChanged) await writeFile(fallbackPath, `${JSON.stringify(wrapped.config, null, 2)}\n`, 'utf8');
  if (settingsChanged) await writeSettings(path, next);
  if (Object.keys(wantedState).length > 0) await writeFile(statePath, `${JSON.stringify(wantedState)}\n`, 'utf8');
  else await rm(statePath, { force: true });
  console.log(`Updated ${path} (${install ? 'installed' : 'removed'} model split)`);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(`aw-model-split: ${error.message}`);
  if (error instanceof UsageError) console.error(USAGE);
  process.exitCode = 1;
}
