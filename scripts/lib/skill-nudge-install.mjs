// Pure settings edits for the skill-nudge hook (Claude Code PostToolBatch).
//
// Ownership: a hook is ours when its command mentions AW_SKILLS_NUDGE_HOOK
// (aw-memory's marker, AW_MEMORY_BIN, is different on purpose, so neither
// installer removes the other's hooks). Every other hook and setting is kept;
// merge is idempotent and removal drops containers it leaves empty.
//
// The command runs node on `${AW_SKILLS_NUDGE_HOOK:-<absolute path>}` and exits
// 0 when the file is missing, so a moved workspace never breaks the harness.
import { fileURLToPath } from 'node:url';

export const NUDGE_EVENT = 'PostToolBatch';
export const NUDGE_MARKER = 'AW_SKILLS_NUDGE_HOOK';
export const NUDGE_TIMEOUT_SECONDS = 5;
export const NUDGE_HOOK_PATH = fileURLToPath(new URL('../skill-nudge-hook.mjs', import.meta.url));

// Same escaping as binShellWord in memory/hook-install.mjs: inside double
// quotes, `\`, `"`, `$`, backquote, and `}` get a backslash.
export function nudgeCommand(path = NUDGE_HOOK_PATH) {
  const escaped = String(path).replace(/[\\"$`}]/g, (char) => `\\${char}`);
  return `f="\${${NUDGE_MARKER}:-${escaped}}"; [ -f "$f" ] || exit 0; exec node "$f"`;
}

export function isNudgeCommand(command) {
  return typeof command === 'string' && command.includes(NUDGE_MARKER);
}

const isOurs = (hook) => isNudgeCommand(hook?.command);

function eventGroups(settings) {
  if (settings.hooks === undefined) return [];
  if (settings.hooks === null || typeof settings.hooks !== 'object' || Array.isArray(settings.hooks)) {
    throw new TypeError('"hooks" is not an object');
  }
  const groups = settings.hooks[NUDGE_EVENT];
  if (groups === undefined) return [];
  if (!Array.isArray(groups)) throw new TypeError(`"hooks.${NUDGE_EVENT}" is not an array`);
  return groups;
}

// True when the settings carry our hook. Malformed hooks count as not installed.
export function nudgeHookInstalled(settings) {
  try {
    return eventGroups(settings).some((group) => Array.isArray(group?.hooks) && group.hooks.some(isOurs));
  } catch {
    // Status must never throw on a settings file we would refuse to edit.
    return false;
  }
}

// Pure: settings with our hook added, or refreshed where it already is.
export function mergeNudgeHook(settings, command = nudgeCommand()) {
  const next = structuredClone(settings);
  const groups = eventGroups(next);
  const wanted = { type: 'command', command, timeout: NUDGE_TIMEOUT_SECONDS };
  const owner = groups.find((group) => Array.isArray(group?.hooks) && group.hooks.some(isOurs));
  if (owner) owner.hooks = owner.hooks.map((hook) => (isOurs(hook) ? { ...hook, ...wanted } : hook));
  else groups.push({ hooks: [wanted] });
  next.hooks ??= {};
  next.hooks[NUDGE_EVENT] = groups;
  return next;
}

// Pure: settings with our hook removed; an emptied group, event, or `hooks` goes too.
export function removeNudgeHook(settings) {
  const next = structuredClone(settings);
  let groups;
  try {
    groups = eventGroups(next);
  } catch {
    // Nothing of ours can live in a malformed block; leave it for the user.
    return next;
  }
  const kept = groups.flatMap((group) => {
    if (!Array.isArray(group?.hooks)) return [group];
    const hooks = group.hooks.filter((hook) => !isOurs(hook));
    if (hooks.length === group.hooks.length) return [group];
    return hooks.length > 0 ? [{ ...group, hooks }] : [];
  });
  if (kept.length > 0) next.hooks[NUDGE_EVENT] = kept;
  else if (next.hooks) delete next.hooks[NUDGE_EVENT];
  if (next.hooks && Object.keys(next.hooks).length === 0) delete next.hooks;
  return next;
}
