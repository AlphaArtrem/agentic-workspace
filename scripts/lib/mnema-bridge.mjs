// Runs Mnema (the packages/mnema submodule) as AW memory.
//
// scripts/aw-memory.mjs and scripts/aw-memory-mcp.mjs call prepareMnema(). It
// keeps every project that uses `.aw/memory` working as it did before the
// engine moved out of this repo:
//
// 1. Environment: AW_MEMORY_* becomes MNEMA_*, AW_HOME becomes MNEMA_HOME,
//    AW_USER_SETTINGS becomes MNEMA_USER_SETTINGS, the store is `.aw/memory`,
//    and the shared lesson store stays `<workspace>/.aw/shared-memory`. A value
//    the caller already set for a MNEMA_* name wins.
// 2. Missing submodule: after a plain `git pull` packages/mnema can be empty.
//    Then this prints the one command that fixes it, keeps hook calls safe for
//    the harness (no crash, valid hook stdout), and never imports Mnema.
// 3. AW-owned modules: Mnema has no settings for the names it writes into
//    hooks, git config, launchd jobs, the user config, or the keychain. A
//    resolve hook makes Mnema load AW's own copies of those four modules
//    (scripts/lib/memory/) instead of its own, so `hooks install`, `setup`,
//    `schedule`, `ai`, scaffold, SessionStart repairs, and store writes keep
//    AW's names. Mnema's files are never changed. Mnema starts its background
//    jobs (upkeep, freshness, auto-review) as `node packages/mnema/bin/mnema.mjs`
//    with this process's environment, so NODE_OPTIONS carries a preload
//    (mnema-preload.mjs) that installs the same redirect in those children.
import { existsSync, realpathSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AW_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const MNEMA_DIR = join(AW_ROOT, 'packages', 'mnema');
export const MNEMA_CLI = join(MNEMA_DIR, 'bin', 'mnema.mjs');
const AW_MODULE_DIR = join(AW_ROOT, 'scripts', 'lib', 'memory');

// The Mnema modules AW replaces with its own copy of the same name.
export const AW_OWNED_MODULES = Object.freeze([
  'hook-install', 'schedule', 'ai-config', 'keychain', 'mcp-install', 'setup-detect',
]);

export const STORE_DIR = '.aw/memory';

export function submoduleFixCommand(awRoot = AW_ROOT) {
  return `git -C ${/\s/.test(awRoot) ? `"${awRoot}"` : awRoot} submodule update --init packages/mnema`;
}

// Maps AW variable names onto the ones Mnema reads. Mutates and returns env.
export function mapEnvironment(env = process.env, { awRoot = AW_ROOT } = {}) {
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith('AW_MEMORY_') && value !== undefined) {
      env[`MNEMA_${key.slice('AW_MEMORY_'.length)}`] ??= value;
    }
  }
  if (env.AW_HOME !== undefined) env.MNEMA_HOME ??= env.AW_HOME;
  if (env.AW_USER_SETTINGS !== undefined) env.MNEMA_USER_SETTINGS ??= env.AW_USER_SETTINGS;
  env.MNEMA_STORE_DIR ??= STORE_DIR;
  // AW's default shared lesson store (federation.mjs on main) lived in the
  // workspace checkout; Mnema's default is ~/.mnema/shared-memory.
  env.MNEMA_SHARED_STORE ??= join(awRoot, '.aw', 'shared-memory');
  return env;
}

// What a hook call prints on stdout when the CLI cannot run: something the
// harness accepts. SessionStart carries the notice to the agent and the user;
// other events stay silent so a missing engine never blocks a tool call.
export function hookSafeStdout(argv, notice) {
  const [command, event] = argv;
  if (command !== 'hook') return '';
  if (argv.includes('--antigravity-user') || argv.includes('--antigravity')) {
    return event === 'pre-tool-use' ? '{"decision":"allow"}\n' : '{}\n';
  }
  if (argv.includes('--cursor-user') || argv.includes('--cursor')) {
    return event === 'pre-tool-use' ? '{"permission":"allow"}\n' : '{}\n';
  }
  if (event !== 'session-start') return '';
  return `${JSON.stringify({ systemMessage: notice, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: notice } })}\n`;
}

// Rewrites a resolved Mnema module URL to AW's copy, or returns null.
export function awOwnedUrl(url, mnemaModuleDirUrl) {
  if (!url.startsWith(mnemaModuleDirUrl)) return null;
  const name = url.slice(mnemaModuleDirUrl.length).replace(/\.mjs$/, '');
  if (!AW_OWNED_MODULES.includes(name)) return null;
  return pathToFileURL(join(AW_MODULE_DIR, `${name}.mjs`)).href;
}

const PRELOAD_URL = pathToFileURL(join(AW_ROOT, 'scripts', 'lib', 'mnema-preload.mjs')).href;
let redirectInstalled = false;

// Adds the preload to NODE_OPTIONS once, so Mnema's background children (and
// any node process they start) load AW's modules too. A file URL has no
// spaces, so it needs no quoting inside NODE_OPTIONS.
export function withPreload(nodeOptions = '') {
  const flag = `--import=${PRELOAD_URL}`;
  return nodeOptions.includes(flag) ? nodeOptions : `${nodeOptions} ${flag}`.trim();
}

// Idempotent: the preload and prepareMnema may both call it in one process.
export function installModuleRedirect() {
  if (redirectInstalled) return true;
  if (!existsSync(MNEMA_CLI)) return false;
  let mnemaModuleDirReal;
  try {
    // Resolved URLs use the real path (symlinks followed), so compare against it.
    mnemaModuleDirReal = realpathSync(join(MNEMA_DIR, 'lib', 'memory'));
  } catch {
    return false;
  }
  redirectInstalled = true;
  const mnemaModuleDirUrl = `${pathToFileURL(mnemaModuleDirReal).href}/`;
  if (typeof nodeModule.registerHooks === 'function') {
    nodeModule.registerHooks({
      resolve(specifier, context, nextResolve) {
        const result = nextResolve(specifier, context);
        const replacement = awOwnedUrl(result.url, mnemaModuleDirUrl);
        return replacement ? { ...result, url: replacement } : result;
      },
    });
    return true;
  }
  // Node before 22.15 has only the off-thread loader API.
  const loader = [
    'export async function resolve(specifier, context, nextResolve) {',
    '  const result = await nextResolve(specifier, context);',
    `  const dir = ${JSON.stringify(mnemaModuleDirUrl)};`,
    `  const owned = ${JSON.stringify(AW_OWNED_MODULES)};`,
    `  const target = ${JSON.stringify(pathToFileURL(AW_MODULE_DIR).href)};`,
    '  if (!result.url.startsWith(dir)) return result;',
    "  const name = result.url.slice(dir.length).replace(/\\.mjs$/, '');",
    "  return owned.includes(name) ? { ...result, url: `${target}/${name}.mjs` } : result;",
    '}',
  ].join('\n');
  nodeModule.register(`data:text/javascript,${encodeURIComponent(loader)}`);
  return true;
}

// Prepares this process to run one of Mnema's entry points (`mnema.mjs` or
// `mnema-mcp.mjs`). Returns true when the caller should import it; false when
// the submodule is missing or broken, after printing the fix and setting the exit code.
// The shims import the entry themselves, with a literal path, so tools that
// follow a script's imports (docs-impact --references) still reach Mnema.
export function prepareMnema(entry, { argv = process.argv.slice(2) } = {}) {
  mapEnvironment(process.env);
  if (!existsSync(MNEMA_CLI) || !existsSync(join(MNEMA_DIR, 'bin', entry)) || !installModuleRedirect()) {
    const fix = submoduleFixCommand();
    const notice = `AW memory is off: the Mnema submodule (packages/mnema) is missing. Run: ${fix}`;
    process.stderr.write(`aw-memory: packages/mnema is missing; run: ${fix}\n`);
    process.stdout.write(hookSafeStdout(argv, notice));
    // Hooks must never fail the harness; a direct call reports the failure.
    process.exitCode = argv[0] === 'hook' ? 0 : 1;
    return false;
  }
  process.env.NODE_OPTIONS = withPreload(process.env.NODE_OPTIONS);
  return true;
}
