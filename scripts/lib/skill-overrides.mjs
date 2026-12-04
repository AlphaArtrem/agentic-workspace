import { generatedSkillsDir } from './paths.mjs';
import { dirname, join } from 'node:path';

export const skillOverridesPath = join(generatedSkillsDir, '..', 'skill-overrides.json');
export const OVERRIDE_PREFIX = 'aw-';

// Claude Code `skillOverrides` for every registered skill: core skills stay fully
// listed, deprecated ones are hidden, everything else lists name-only so the model
// can still discover and load it without paying for the description.
export function buildSkillOverrides(registeredSkills) {
  const entries = registeredSkills.map((skill) => {
    let value = 'name-only';
    if (skill.status === 'deprecated') value = 'off';
    else if (skill.tier === 'core') value = 'on';
    return [skill.slug, value];
  });

  entries.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return Object.fromEntries(entries);
}

export function serializeSkillOverrides(overrides) {
  return `${JSON.stringify(overrides, null, 2)}\n`;
}

// Anthropic bundled skills (shipped inside Claude Code) whose listing description
// is long. The installer lists them name-only: the model still sees the name and
// can load the skill with the Skill tool or /name, but skips about 4 KB of
// description text per session. Claude Code 2.1.335 applies user skillOverrides
// to bundled prompt skills by name. Left out on purpose because their listing
// text carries a guard or trigger the model must see: code-review (cost limit on
// max/ultra levels), ship-local and steward ("never call it yourself"),
// update-config (hooks, not memory, fulfil "from now on" requests) and
// claude-approvals (edits can let changes merge unreviewed).
export const BUNDLED_NAME_ONLY = Object.freeze([
  'claude-api',
  'dataviz',
  'loop',
  'plugin-authoring',
  'run',
  'schedule',
  'workflow-authoring',
]);

// Records which non-aw settings values AW wrote, so the uninstaller removes only
// those and a re-run never re-adds a value the user deleted. It sits beside the
// settings file it describes.
export function addedSettingsPath(settingsPath) {
  return join(dirname(settingsPath), 'aw-added-settings.json');
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Pure. Adds each vetted bundled name as name-only where the user has no entry
// and AW never added one before. `added` maps names AW wrote to the value it wrote.
export function addBundledNameOnly(overrides, added) {
  const nextOverrides = { ...overrides };
  const nextAdded = { ...added };
  for (const name of BUNDLED_NAME_ONLY) {
    if (name in nextOverrides || name in nextAdded) continue;
    nextOverrides[name] = 'name-only';
    nextAdded[name] = 'name-only';
  }
  return { overrides: nextOverrides, added: nextAdded };
}

// Pure. Drops each value AW added that still holds the value AW wrote; a value
// the user changed since then is theirs and stays.
export function removeBundledNameOnly(overrides, added) {
  const nextOverrides = { ...overrides };
  for (const [name, value] of Object.entries(added)) {
    if (nextOverrides[name] === value) delete nextOverrides[name];
  }
  return nextOverrides;
}

export function parseAddedSettings(text, path) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`${path} is not valid JSON (${error.message})`);
  }
  if (!isPlainObject(parsed) || (parsed.skillOverrides !== undefined && !isPlainObject(parsed.skillOverrides))) {
    throw new Error(`${path} has an unexpected shape`);
  }
  return parsed.skillOverrides ?? {};
}
