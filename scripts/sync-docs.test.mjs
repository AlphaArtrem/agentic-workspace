import { execFile as execFileCallback } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDocsCatalog, CATEGORY_BLURBS, EDIT_SOURCES_FILE } from './lib/docs-catalog.mjs';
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

  for (const dir of ['scripts', '.aw_registry', '.aw_rules', 'website/docs']) {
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
