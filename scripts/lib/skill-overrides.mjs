import { generatedSkillsDir } from './paths.mjs';
import { join } from 'node:path';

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
