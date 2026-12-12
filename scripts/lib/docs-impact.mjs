// Pure logic for scripts/docs-impact.mjs: the docs impact map, the
// `Docs-Impact: none — <reason>` trailer, the impact evaluation, and the
// stale-reference checks over hand-written docs. Git and file-system access
// stay in the CLI; everything here takes plain values so it is easy to test.
import { readFile } from 'node:fs/promises';

export const DEFAULT_MAP_PATH = '.aw_registry/quality/docs-impact-map.json';

// ---------------------------------------------------------------------------
// Globs

// `**` matches any number of path segments, `*` anything but `/`, `?` one
// character but `/`. Everything else is literal.
export function globToRegExp(glob) {
  let pattern = '';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index];
    if (char === '*' && glob[index + 1] === '*') {
      const slash = glob[index + 2] === '/';
      pattern += slash ? '(?:.*/)?' : '.*';
      index += slash ? 2 : 1;
    } else if (char === '*') {
      pattern += '[^/]*';
    } else if (char === '?') {
      pattern += '[^/]';
    } else {
      pattern += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${pattern}$`);
}

export function matchesAny(path, globs) {
  return globs.some((glob) => globToRegExp(glob).test(path));
}

// ---------------------------------------------------------------------------
// The map

function mapError(message) {
  return new Error(`docs-impact map: ${message}`);
}

function assertStringArray(value, where, { allowEmpty = false } = {}) {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0) || value.some((item) => typeof item !== 'string' || item === '')) {
    throw mapError(`${where} must be ${allowEmpty ? 'an' : 'a non-empty'} array of non-empty strings`);
  }
}

// Validates the parsed map and returns it. Throws with the offending key.
export function validateDocsImpactMap(map) {
  if (!map || typeof map !== 'object') throw mapError('must be a JSON object');
  if (map.version !== 1) throw mapError('version must be 1');
  if (typeof map.changelog !== 'string' || map.changelog === '') throw mapError('changelog must be a path');
  assertStringArray(map.exempt, 'exempt', { allowEmpty: true });
  if (!Array.isArray(map.areas) || map.areas.length === 0) throw mapError('areas must be a non-empty array');
  const ids = new Set();
  for (const area of map.areas) {
    if (typeof area.id !== 'string' || !/^[a-z0-9-]+$/.test(area.id) || ids.has(area.id)) {
      throw mapError(`area id "${area.id}" must be unique kebab-case`);
    }
    ids.add(area.id);
    if (typeof area.title !== 'string' || area.title === '') throw mapError(`${area.id}.title must be a string`);
    assertStringArray(area.paths, `${area.id}.paths`);
    // An empty docs list means the pages are generated: only a changelog
    // entry is required.
    assertStringArray(area.docs, `${area.id}.docs`, { allowEmpty: true });
  }
  const references = map.references ?? {};
  for (const key of ['pages', 'skipPages', 'skipPathChecks', 'pathPrefixes', 'ignorePaths']) {
    assertStringArray(references[key] ?? [], `references.${key}`, { allowEmpty: true });
  }
  return map;
}

export async function loadDocsImpactMap(path) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw mapError(`cannot read ${path}: ${error.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw mapError(`${path} is not valid JSON: ${error.message}`);
  }
  return validateDocsImpactMap(parsed);
}

// The first area whose paths match, or null. First match wins, so the map
// lists specific areas before broad ones.
export function areaFor(path, map) {
  return map.areas.find((area) => matchesAny(path, area.paths)) ?? null;
}

// ---------------------------------------------------------------------------
// The trailer

const TRAILER_LINE = /^Docs-Impact:(.*)$/im;
const TRAILER_NONE = /^\s*none\s*(?:—|–|--?|:)\s*(\S.*?)\s*$/i;

// Reads `Docs-Impact: none — <reason>` from a commit message. Comment lines
// (starting with #) are ignored, as git does. `malformed` is true when a
// Docs-Impact line exists but has no `none` and reason.
export function parseDocsImpactTrailer(message) {
  const text = String(message ?? '').split('\n').filter((line) => !line.startsWith('#')).join('\n');
  const line = text.match(TRAILER_LINE);
  if (!line) return { exempt: false, malformed: false, reason: null };
  const none = line[1].match(TRAILER_NONE);
  if (!none) return { exempt: false, malformed: true, reason: null };
  return { exempt: true, malformed: false, reason: none[1] };
}

// ---------------------------------------------------------------------------
// Impact

/**
 * Decides whether a change carries the human docs it needs.
 *
 * @param {object} input
 * @param {string[]} input.touched every path the change adds, modifies, or deletes
 * @param {Set<string>} [input.formattingOnly] paths whose diff is whitespace only
 * @param {Set<string>} [input.trailerExempt] paths covered by a Docs-Impact trailer
 * @param {object} input.map the validated docs impact map
 * @returns {{ ok: boolean, areas: object[], changelog: { required: boolean, touched: boolean, path: string }, skipped: object[] }}
 */
export function evaluateDocsImpact({ touched, formattingOnly = new Set(), trailerExempt = new Set(), map }) {
  const touchedSet = new Set(touched);
  const byArea = new Map();
  const skipped = [];

  for (const path of [...touchedSet].sort()) {
    const area = areaFor(path, map);
    // A page an area lists as its docs (such as .githooks/README.md) is the
    // documentation, never a trigger.
    if (!area || matchesAny(path, area.docs)) continue;
    if (matchesAny(path, map.exempt)) {
      skipped.push({ path, why: 'exempt (tests, fixtures, or generated)' });
    } else if (formattingOnly.has(path)) {
      skipped.push({ path, why: 'whitespace-only change' });
    } else if (trailerExempt.has(path)) {
      skipped.push({ path, why: 'Docs-Impact: none trailer' });
    } else {
      if (!byArea.has(area.id)) byArea.set(area.id, { area, files: [] });
      byArea.get(area.id).files.push(path);
    }
  }

  const areas = [...byArea.values()].map(({ area, files }) => {
    const docsTouched = [...touchedSet].filter((path) => matchesAny(path, area.docs));
    return {
      id: area.id,
      title: area.title,
      files,
      docs: area.docs,
      docsTouched,
      satisfied: area.docs.length === 0 || docsTouched.length > 0,
    };
  });
  const required = areas.length > 0;
  const changelogTouched = touchedSet.has(map.changelog);
  return {
    ok: areas.every((area) => area.satisfied) && (!required || changelogTouched),
    areas,
    changelog: { required, touched: changelogTouched, path: map.changelog },
    skipped,
  };
}

// Orders candidate pages so the ones that already mention a changed file come
// first. `pages` is [{ path, text }]; returns [{ path, mentions: string[] }].
export function rankPages(pages, changedFiles) {
  const needles = [...new Set(changedFiles.flatMap((file) => {
    const base = file.split('/').at(-1);
    const stem = base.replace(/(\.test)?\.[a-z0-9]+$/i, '');
    return stem.length >= 4 && stem !== base ? [base, stem] : [base];
  }))];
  return pages
    .map(({ path, text }) => ({ path, mentions: needles.filter((needle) => text.includes(needle)) }))
    .sort((a, b) => b.mentions.length - a.mentions.length || a.path.localeCompare(b.path));
}

// ---------------------------------------------------------------------------
// Stale references

// Code in a Markdown page: each fenced block line and each inline code span,
// with the line it starts on.
export function extractCode(text) {
  const spans = [];
  let fence = null;
  text.split('\n').forEach((line, index) => {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = null;
      else spans.push({ line: index + 1, code: line, fenced: true });
      return;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      return;
    }
    for (const match of line.matchAll(/(`+)([^`]+?)\1(?!`)/g)) {
      spans.push({ line: index + 1, code: match[2].trim(), fenced: false });
    }
  });
  return spans;
}

const PLACEHOLDER = /[*<>{}[\]$]|\.\.\./;

// Repository paths named in code, for the given prefixes. Placeholders and
// globs are skipped; a trailing `:line` or punctuation is dropped.
export function findPathReferences(code, prefixes) {
  const found = [];
  for (const token of code.split(/[\s`'"(),=|;]+/)) {
    const cleaned = token.replace(/^\.\//, '').replace(/:\d+(-\d+)?$/, '').replace(/[.,:]+$/, '');
    if (!prefixes.some((prefix) => cleaned.startsWith(prefix)) || PLACEHOLDER.test(cleaned)) continue;
    found.push(cleaned);
  }
  return found;
}

// `node scripts/<file> [args]` invocations: the script path and its flags.
export function findNodeScriptCalls(code) {
  const calls = [];
  for (const match of code.matchAll(/\bnode\s+(?:\.\/)?(scripts\/[\w./-]+\.mjs)([^|;&`]*)/g)) {
    calls.push({ script: match[1], flags: [...match[2].matchAll(/(?:^|\s)(--[a-z][\w-]*)/g)].map((flag) => flag[1]) });
  }
  return calls;
}

// Parses the aw-memory usage text into command -> Set of literal
// subcommands (empty when the command takes arguments instead).
export function parseMemoryUsage(usage) {
  const commands = new Map();
  for (const line of usage.split('\n')) {
    const match = line.match(/^ {2}(?:aw-memory|mnema) (\S+)(?: (\S+))?/);
    if (!match) continue;
    if (!commands.has(match[1])) commands.set(match[1], new Set());
    if (match[2] && /^[a-z][a-z|-]*$/.test(match[2])) {
      for (const sub of match[2].split('|')) commands.get(match[1]).add(sub);
    }
  }
  return commands;
}

// `aw-memory <command> [<subcommand>] [flags]` commands in code, run by the
// bare name, a shim path, or `node scripts/aw-memory.mjs`. Only commands at
// the start of the code or after `&&`, `;`, `|`, or `$(` count, so sample
// output that mentions aw-memory in a sentence is not mistaken for a command.
const MEMORY_CALL = /(?:^|&&|;|\||\$\()\s*(?:\$\s+)?(?:[A-Z_]+=\S*\s+)*(?:node\s+(?:\.\/)?scripts\/aw-memory\.mjs|(?:[\w.~/-]*\/)?aw-memory)[ \t]+([a-z][\w-]*)(?:[ \t]+([a-z][\w|-]*))?([^|;&`]*)/g;

export function findMemoryCalls(code) {
  const calls = [];
  for (const match of code.matchAll(MEMORY_CALL)) {
    calls.push({
      command: match[1],
      sub: match[2] ?? null,
      flags: [...`${match[2] ?? ''} ${match[3]}`.matchAll(/(?:^|\s)(--[a-z][\w-]*)/g)].map((flag) => flag[1]),
    });
  }
  return calls;
}

// Checks one page. `context` supplies what exists:
//   exists(path) -> boolean, ignored(path) -> boolean (gitignored, so generated),
//   scriptSource(path) -> string | null (the script and its relative imports),
//   memory: { commands: Map, text: string } | null, checkPaths: boolean,
//   prefixes: string[], ignorePaths: string[]
export function checkPageReferences(page, text, context) {
  const problems = [];
  const seen = new Set();
  const report = (line, message) => {
    const key = `${line}:${message}`;
    if (!seen.has(key)) problems.push(`${page}:${line}: ${message}`);
    seen.add(key);
  };

  for (const { line, code } of extractCode(text)) {
    if (context.checkPaths) {
      for (const path of findPathReferences(code, context.prefixes)) {
        const bare = path.replace(/\/$/, '');
        if (matchesAny(bare, context.ignorePaths) || context.ignored(bare)) continue;
        if (!context.exists(bare)) report(line, `\`${path}\` does not exist`);
      }
    }
    // Pages that skip path checks describe other projects, whose scripts
    // are not in this repository.
    for (const call of context.checkPaths ? findNodeScriptCalls(code) : []) {
      const source = context.scriptSource(call.script);
      if (source === null) {
        report(line, `\`node ${call.script}\`: the script does not exist`);
        continue;
      }
      for (const flag of call.flags) {
        if (!source.includes(flag)) report(line, `\`node ${call.script} ${flag}\`: the script has no ${flag} option`);
      }
    }
    if (!context.memory) continue;
    for (const call of findMemoryCalls(code)) {
      const subs = context.memory.commands.get(call.command);
      if (!subs) {
        report(line, `\`aw-memory ${call.command}\` is not an aw-memory command`);
        continue;
      }
      if (subs.size > 0 && call.sub && !call.sub.startsWith('-') && !call.sub.split('|').every((sub) => subs.has(sub))) {
        report(line, `\`aw-memory ${call.command} ${call.sub}\`: expected one of ${[...subs].join(', ')}`);
      }
      for (const flag of call.flags) {
        if (!context.memory.text.includes(flag)) report(line, `\`aw-memory ${call.command} ${flag}\`: no such option`);
      }
    }
  }
  return problems;
}

// Checks that the scripts page lists every top-level script and names no
// script that is gone. `scripts` is the top-level file names in scripts/;
// `allScriptNames` every file name anywhere under scripts/.
export function checkScriptsPage(page, text, { scripts, allScriptNames, exists }) {
  const problems = [];
  const codeTokens = new Set(extractCode(text).filter((span) => !span.fenced).map((span) => span.code));
  const mentioned = (name) => new RegExp(`(^|[^\\w.-])${name.replace(/[.]/g, '\\.')}($|[^\\w-])`).test(text);

  for (const name of scripts) {
    const stem = name.endsWith('.test.mjs') ? name.slice(0, -'.test.mjs'.length) : null;
    if (mentioned(name) || (stem && codeTokens.has(stem))) continue;
    problems.push(`${page}: scripts/${name} is not documented; add it to this page`);
  }
  for (const token of codeTokens) {
    const match = token.match(/^(?:node\s+|bash\s+)?((?:scripts\/)?[\w./-]+\.(?:mjs|sh|ps1))\b/);
    if (!match || PLACEHOLDER.test(match[1])) continue;
    const path = match[1];
    const ok = path.includes('/') ? exists(path) : allScriptNames.has(path);
    if (!ok) problems.push(`${page}: \`${token}\` names a script that does not exist`);
  }
  return problems;
}
