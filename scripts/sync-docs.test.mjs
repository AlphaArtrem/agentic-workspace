import { execFile as execFileCallback } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDocsCatalog, CATEGORY_BLURBS, EDIT_SOURCES_FILE, OWNED_DIRS } from './lib/docs-catalog.mjs';
import { normalizePolicy, validatePolicy } from '../packages/mnema/lib/memory/policy.mjs';
import { fromRepoRoot, repoRoot } from './lib/paths.mjs';
import { deriveMirrorSlug, loadRegistry, MIRROR_CATEGORIES } from './lib/registry.mjs';
import { SKILL_PHASES } from './lib/mirror.mjs';

const execFile = promisify(execFileCallback);
const catalog = await buildDocsCatalog();
const registry = await loadRegistry();

function frontMatterOf(contents) {
  const match = contents.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(match, 'generated page must start with front matter');
  // Every value is JSON-quoted, so each line parses as JSON after the key.
  return Object.fromEntries(match[1].split('\n').map((line) => {
    const separator = line.indexOf(': ');
    return [line.slice(0, separator), JSON.parse(line.slice(separator + 2))];
  }));
}

function skillPagePath(entry) {
  const category = MIRROR_CATEGORIES[entry.domain];
  const slug = deriveMirrorSlug(entry);
  return `docs/catalog/skills/${category}/${slug.slice(`aw-${category}-`.length)}.md`;
}

test('every registry entry has exactly one catalog page', () => {
  const skills = registry.entries.filter((entry) => entry.type === 'skill');
  const references = registry.entries.filter((entry) => entry.type === 'reference');
  const entryPages = (prefix) => [...catalog.keys()].filter((file) => (
    file.startsWith(prefix)
    && file.endsWith('.md')
    && !file.endsWith('/index.md')
    && !file.startsWith('docs/catalog/skills/phases/')
  ));

  assert.equal(entryPages('docs/catalog/skills/').length, skills.length);
  assert.equal(entryPages('docs/catalog/references/').length, references.length);

  for (const skill of skills) {
    const contents = catalog.get(skillPagePath(skill));
    assert.ok(contents, `missing page for ${skill.name}`);
    const slug = deriveMirrorSlug(skill);
    assert.ok(frontMatterOf(contents).keywords.includes(slug), `${skill.name} keywords must include ${slug}`);
    assert.match(contents, new RegExp(`:::tip\\[Mirror slug: ${slug}\\]`));
    assert.ok(contents.includes(`\`${skill.name}\``), `${skill.name} page must show the canonical name`);
  }
});

test('generated pages have JSON-quoted front matter with a title', () => {
  for (const [file, contents] of catalog) {
    if (!file.endsWith('.md')) continue;
    assert.equal(typeof frontMatterOf(contents).title, 'string', `${file} needs a title`);
  }
});

test('every relative link in a generated page resolves', () => {
  const linkPattern = /!?\[(?:[^\]\\]|\\.)*\]\(([^)\s]+)\)/g;
  const broken = [];
  for (const [file, contents] of catalog) {
    if (!file.endsWith('.md')) continue;
    for (const match of contents.matchAll(linkPattern)) {
      const [href] = match[1].split('#');
      if (href === '' || /^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
      const target = posix.normalize(posix.join(posix.dirname(file), href));
      if (!catalog.has(target) && !existsSync(fromRepoRoot('website', target))) {
        broken.push(`${file} -> ${match[1]}`);
      }
    }
  }
  assert.deepEqual(broken, []);
});

test('generation is deterministic', async () => {
  const again = await buildDocsCatalog();
  assert.deepEqual([...again.keys()], [...catalog.keys()]);
  for (const [file, contents] of catalog) assert.equal(again.get(file), contents, `${file} differs between runs`);
});

test('every mirror category has a blurb and every skill phase a phase page', () => {
  for (const category of Object.values(MIRROR_CATEGORIES)) {
    assert.ok(CATEGORY_BLURBS[category], `CATEGORY_BLURBS is missing ${category}`);
  }
  for (const [phase] of SKILL_PHASES) {
    assert.ok(catalog.has(`docs/catalog/skills/phases/${phase}.md`), `missing phase page ${phase}`);
  }
});

test('rules page gives every rule a stable anchor', async () => {
  const manifest = JSON.parse(await readFile(fromRepoRoot('.aw_rules', 'rule-manifest.json'), 'utf8'));
  const rules = catalog.get('docs/reference/generated/rules.md');
  for (const rule of manifest.rules) assert.ok(rules.includes(`<a id="${rule.id}"></a>`), `missing anchor for ${rule.id}`);
});

test('edit sources point generated pages at their canonical files', () => {
  const editSources = JSON.parse(catalog.get(EDIT_SOURCES_FILE));
  const skill = registry.entries.find((entry) => entry.type === 'skill');
  assert.equal(editSources[skillPagePath(skill).slice('docs/'.length)], `.aw_registry/${skill.path}`);
  assert.equal(editSources['reference/generated/rules.md'], '.aw_rules/rule-manifest.json');
  for (const source of Object.values(editSources)) {
    assert.ok(existsSync(fromRepoRoot(source)), `edit source ${source} must exist`);
  }
});

// Runs the real CLI against a scratch copy of the repository so the working
// tree's generated pages are never touched.
test('sync-docs --check fails on missing, stale, and changed files', async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'aw-sync-docs-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  for (const dir of ['scripts', 'packages/mnema', '.aw_registry', '.aw_rules', 'website/docs']) {
    await cp(join(repoRoot, dir), join(scratch, dir), {
      recursive: true,
      // Leave out previously generated pages so the copy starts clean.
      filter: (source) => !/^website\/docs\/(catalog|reference\/generated)(\/|$)/
        .test(relative(repoRoot, source).split(sep).join('/')),
    });
  }

  const script = join(scratch, 'scripts', 'sync-docs.mjs');
  const run = (args) => execFile(process.execPath, [script, ...args], { cwd: scratch });
  const expectCheckFailure = async (pattern) => {
    await assert.rejects(run(['--check']), (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, pattern);
      return true;
    });
  };

  await expectCheckFailure(/missing: website\/docs\/catalog\/index\.md/);
  await run([]);
  await run(['--check']);

  const skillPage = join(scratch, 'website', skillPagePath(registry.entries.find((entry) => entry.type === 'skill')));
  await rm(skillPage);
  await expectCheckFailure(/missing: website\/docs\/catalog\/skills\//);
  await run([]);

  await writeFile(skillPage, 'tampered\n');
  await expectCheckFailure(/changed: website\/docs\/catalog\/skills\//);
  await run([]);

  const stalePage = join(scratch, 'website', 'docs', 'catalog', 'skills', 'stale.md');
  await writeFile(stalePage, 'stale\n');
  await expectCheckFailure(/stale: website\/docs\/catalog\/skills\/stale\.md/);
  await run([]);
  assert.equal(existsSync(stalePage), false, 'sync removes stale files in owned directories');
  await run(['--check']);

  // A canonical link to an unregistered file fails generation outright.
  const skill = registry.entries.find((entry) => entry.type === 'skill');
  const canonicalSkill = join(scratch, '.aw_registry', skill.path);
  await writeFile(canonicalSkill, `${await readFile(canonicalSkill, 'utf8')}\n[missing](./not-registered.md)\n`);
  await assert.rejects(run([]), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /not-registered\.md does not resolve to a registered entry/);
    return true;
  });
});

// ---------------------------------------------------------------------------
// Site structure: every docs page is reachable from a sidebar.

const docsDir = fromRepoRoot('website', 'docs');
const generatedDocPrefixes = OWNED_DIRS.map((dir) => `${dir.slice('docs/'.length)}/`);

async function collectDocPages(dir) {
  const pages = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) pages.push(...await collectDocPages(full));
    else if (/\.mdx?$/.test(entry.name)) pages.push(relative(docsDir, full).split(sep).join('/'));
  }
  return pages;
}

// Docusaurus doc id: the path without its extension, unless front matter sets `id`.
function docId(docPath, contents) {
  const frontMatter = contents.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? '';
  const id = frontMatter.match(/^id:\s*"?([^"\n]+?)"?\s*$/m)?.[1];
  const withoutExtension = docPath.replace(/\.mdx?$/, '');
  return id ? posix.join(posix.dirname(withoutExtension), id) : withoutExtension;
}

async function loadSidebars() {
  // sidebars.js is an ES module in a package without "type": "module"; load its
  // source as a data URL so Node parses it as ESM without a warning.
  const source = await readFile(fromRepoRoot('website', 'sidebars.js'), 'utf8');
  return (await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)).default;
}

function sidebarCoverage(sidebars) {
  const ids = new Set();
  const dirs = [];
  const visit = (item) => {
    if (typeof item === 'string') ids.add(item);
    else if (item.type === 'doc') ids.add(item.id);
    else if (item.type === 'autogenerated') dirs.push(`${item.dirName}/`);
    else if (item.type === 'category') {
      if (item.link?.type === 'doc') ids.add(item.link.id);
      item.items.forEach(visit);
    }
  };
  Object.values(sidebars).forEach((items) => items.forEach(visit));
  return { ids, dirs };
}

test('every docs page is in a sidebar and every sidebar id is a page', async () => {
  const handWritten = (await collectDocPages(docsDir))
    .filter((docPath) => !generatedDocPrefixes.some((prefix) => docPath.startsWith(prefix)));
  const pages = new Map();
  for (const docPath of handWritten) pages.set(docPath, await readFile(join(docsDir, docPath), 'utf8'));
  for (const [file, contents] of catalog) {
    if (file.startsWith('docs/') && /\.mdx?$/.test(file)) pages.set(file.slice('docs/'.length), contents);
  }
  const allIds = [...pages].map(([docPath, contents]) => docId(docPath, contents));
  const { ids, dirs } = sidebarCoverage(await loadSidebars());

  const orphans = allIds.filter((id) => !ids.has(id) && !dirs.some((dir) => id.startsWith(dir)));
  assert.deepEqual(orphans, [], 'add these pages to website/sidebars.js');
  const missing = [...ids].filter((id) => !allIds.includes(id));
  assert.deepEqual(missing, [], 'these sidebar ids have no page');
});

// ---------------------------------------------------------------------------
// The hand-written memory configuration page matches the policy defaults.

// Every policy section, filled with its defaults by the same code the CLI uses.
// `defaultPolicy()` omits `doc_sync_mode` (`ensureSsotMigration` writes `'explicit-only'`;
// `planDocUpdate` is retired unconditionally), so pass `'explicit-only'` here to match
// the documented default.
const policyDefaults = normalizePolicy({
  version: 1,
  doc_sync_mode: 'explicit-only',
  retrieval: {},
  semantic: {},
  maintenance: {},
  sharing: {},
  auto_review: {},
  freshness: {},
  upkeep: {},
  doc_import: {},
  reconcile: {},
  context: {},
});

function flattenDefaults(value, prefix = '') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [[prefix, value]];
  return Object.entries(value).flatMap(([key, child]) => flattenDefaults(child, prefix ? `${prefix}.${key}` : key));
}

// Rows of every table whose header starts `| Key | Type | Default |`, keyed by
// the full dotted key: the key cell is relative to the nearest heading that is
// a single code span (`## \`auto_review\``), or absolute under any other
// heading. A default cell's first code span is parsed as JSON when it can be,
// else read as a plain string (so `warn-only` means "warn-only").
function documentedDefaults(markdown) {
  const rows = new Map();
  let inDefaultsTable = false;
  let prefix = '';
  for (const line of markdown.split('\n')) {
    if (/^#{2,6} /.test(line)) prefix = line.match(/^#{2,6} `([^`]+)`$/)?.[1] ?? '';
    if (!line.startsWith('|')) {
      inDefaultsTable = false;
      continue;
    }
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    if (cells[0] === 'Key') {
      inDefaultsTable = cells[1] === 'Type' && cells[2] === 'Default';
      continue;
    }
    if (!inDefaultsTable || /^-+$/.test(cells[0])) continue;
    const key = cells[0].match(/^`([^`]+)`$/)?.[1];
    const raw = cells[2].match(/`([^`]+)`/)?.[1];
    assert.ok(key && raw !== undefined, `memory-config.md: malformed defaults row: ${line}`);
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = raw;
    }
    const fullKey = prefix ? `${prefix}.${key}` : key;
    assert.ok(!rows.has(fullKey), `memory-config.md documents ${fullKey} twice`);
    rows.set(fullKey, parsed);
  }
  return rows;
}

test('memory configuration page documents every policy key with its code default', async () => {
  // The policy's allowed top-level fields, read from the validator's own
  // diagnostic so a new section cannot be added without updating this test.
  const [unknown] = validatePolicy({ version: 1, zz_probe: true });
  const allowed = unknown.message.match(/allowed fields: (.+)$/)[1].split(', ');
  assert.deepEqual(allowed.filter((field) => !(field in policyDefaults)), [], 'add the new policy section to policyDefaults and memory-config.md');

  const documented = documentedDefaults(await readFile(join(docsDir, 'reference', 'memory-config.md'), 'utf8'));
  const expected = flattenDefaults(policyDefaults);
  const expectedKeys = new Set(expected.map(([key]) => key));

  assert.deepEqual(expected.map(([key]) => key).filter((key) => !documented.has(key)), [], 'undocumented policy keys');
  assert.deepEqual([...documented.keys()].filter((key) => !expectedKeys.has(key)), [], 'documented keys the policy does not have');
  for (const [key, value] of expected) {
    assert.deepEqual(documented.get(key), value, `memory-config.md default for ${key}`);
  }
});
