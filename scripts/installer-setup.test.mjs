import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod, copyFile, cp, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, stat, symlink, utimes, writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAddedSettingsDoc } from './lib/health-hook-install.mjs';
import { stableNodePath as stableHookNodePath } from './lib/memory/hook-install.mjs';
import { stableNodePath } from './lib/memory/schedule.mjs';
import { repoRoot } from './lib/paths.mjs';
import { antigravityNudgeCommand, mergeAntigravityNudgeHook } from './lib/skill-nudge-install.mjs';
import {
  applyVscodeAgentsMdSetting,
  defaultVscodeSettingsPath,
  defaultVscodeUserDir,
  parseJsoncObject,
  uninstallVscodeAgentsMdSetting,
} from './lib/vscode-jsonc.mjs';

async function fileExists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return false;
    }

    throw error;
  }
}

test('installer scripts exist for Unix and Windows users', async () => {
  const unixInstaller = join(repoRoot, 'scripts', 'install-aw-unix.sh');
  const windowsInstaller = join(repoRoot, 'scripts', 'install-aw-windows.ps1');
  const unixUninstaller = join(repoRoot, 'scripts', 'uninstall-aw-unix.sh');
  const windowsUninstaller = join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1');
  const instructionSyncScript = join(repoRoot, 'scripts', 'sync-instructions.mjs');

  assert.equal(await fileExists(unixInstaller), true);
  assert.equal(await fileExists(windowsInstaller), true);
  assert.equal(await fileExists(unixUninstaller), true);
  assert.equal(await fileExists(windowsUninstaller), true);
  assert.equal(await fileExists(instructionSyncScript), true);

  const unixContents = await readFile(unixInstaller, 'utf8');
  const windowsContents = await readFile(windowsInstaller, 'utf8');
  const unixUninstallContents = await readFile(unixUninstaller, 'utf8');
  const windowsUninstallContents = await readFile(windowsUninstaller, 'utf8');

  for (const contents of [unixContents, windowsContents]) {
    assert.match(contents, /scripts\/sync-instructions\.mjs/);
    assert.match(contents, /scripts\/sync-skills\.mjs/);
    assert.match(contents, /\.agents[\\/]+skills/);
    assert.match(contents, /\.agents[\\/]+references/);
    assert.match(contents, /\.cursor[\\/]+skills/);
    assert.match(contents, /\.cursor[\\/]+references/);
    assert.match(contents, /\.copilot[\\/]+copilot-instructions\.md/);
    assert.match(contents, /\.copilot[\\/]+skills/);
    assert.match(contents, /\.copilot[\\/]+agents/);
    assert.match(contents, /vscode-jsonc\.mjs/);
    assert.match(contents, /\.claude[\\/]+skills/);
    assert.match(contents, /\.claude[\\/]+references/);
    assert.match(contents, /(?:AW_CODEX_HOME|awCodexHome)[^\n]*AGENTS\.md/);
    assert.match(contents, /\.claude[\\/]+CLAUDE\.md/);
    assert.match(contents, /(?:AW_GEMINI_CONFIG_DIR|awGeminiConfigDir)[^\n]*AGENTS\.md/);
    assert.match(contents, /(?:AW_GEMINI_CONFIG_DIR|awGeminiConfigDir)[^\n]*references/);
    assert.match(contents, /(?:AW_OPENCODE_CONFIG_DIR|awOpencodeConfigDir)[^\n]*AGENTS\.md/);
    assert.match(contents, /(?:AW_OPENCODE_CONFIG_DIR|awOpencodeConfigDir)[^\n]*references/);
    assert.match(contents, /(?:AW_OPENCODE_CONFIG_DIR|awOpencodeConfigDir)[^\n]*skills/);
    assert.match(contents, /(?:AW_OPENCODE_CONFIG_DIR|awOpencodeConfigDir)[^\n]*agents/);
    assert.match(contents, /--targets['"]?\s+['"]?opencode/);
    assert.match(contents, /--rtk['"]?\s+['"]?--target['"]?\s+['"]?opencode/);
  }

  for (const contents of [unixUninstallContents, windowsUninstallContents]) {
    assert.match(contents, /\.agents[\\/]+skills/);
    assert.match(contents, /\.agents[\\/]+references/);
    assert.match(contents, /\.cursor[\\/]+skills/);
    assert.match(contents, /\.cursor[\\/]+references/);
    assert.match(contents, /\.copilot[\\/]+copilot-instructions\.md/);
    assert.match(contents, /\.copilot[\\/]+skills/);
    assert.match(contents, /\.copilot[\\/]+agents/);
    assert.match(contents, /vscode-jsonc\.mjs/);
    assert.match(contents, /\.claude[\\/]+skills/);
    assert.match(contents, /\.claude[\\/]+references/);
    assert.match(contents, /(?:AW_CODEX_HOME|awCodexHome)[^\n]*AGENTS\.md/);
    assert.match(contents, /\.claude[\\/]+CLAUDE\.md/);
    assert.match(contents, /(?:AW_GEMINI_CONFIG_DIR|awGeminiConfigDir)[^\n]*AGENTS\.md/);
    assert.match(contents, /(?:AW_GEMINI_CONFIG_DIR|awGeminiConfigDir)[^\n]*references/);
    assert.match(contents, /(?:AW_OPENCODE_CONFIG_DIR|awOpencodeConfigDir)[^\n]*AGENTS\.md/);
    assert.match(contents, /(?:AW_OPENCODE_CONFIG_DIR|awOpencodeConfigDir)[^\n]*references/);
    assert.match(contents, /(?:AW_OPENCODE_CONFIG_DIR|awOpencodeConfigDir)[^\n]*skills/);
    assert.match(contents, /(?:AW_OPENCODE_CONFIG_DIR|awOpencodeConfigDir)[^\n]*agents/);
    assert.match(contents, /--targets['"]?\s+['"]?opencode/);
    assert.match(contents, /--rtk['"]?\s+['"]?--target['"]?\s+['"]?opencode/);
    assert.match(contents, /AGENTS\.md/);
    assert.match(contents, /CLAUDE\.md/);
    assert.match(contents, /AGENT\.md/);
    assert.match(contents, /agentic-workspace\.mdc/);
  }
});

test('installers point to the opt-in --mcp-clients option without registering by default', async () => {
  const docsPath = join(repoRoot, 'website', 'docs', 'project-memory', 'project-memory-mcp.md');
  assert.equal(await fileExists(join(repoRoot, 'scripts', 'aw-memory-mcp.mjs')), true);
  assert.equal(await fileExists(docsPath), true);

  for (const installer of ['install-aw-unix.sh', 'install-aw-windows.ps1']) {
    const contents = await readFile(join(repoRoot, 'scripts', installer), 'utf8');
    assert.match(contents, /--mcp-clients claude-desktop|-McpClients claude-desktop/, `${installer} prints the opt-in flag`);
    assert.match(contents, /project-memory-mcp\.md/, `${installer} points to the setup docs`);
    assert.doesNotMatch(contents, /config\.toml|\.mcp\.json|mcp_config\.json|config\.json|claude mcp add/, `${installer} must not write MCP config or Antigravity config.json`);
  }

  const docs = await readFile(docsPath, 'utf8');
  assert.match(docs, /\.mcp\.json/);
  assert.match(docs, /claude mcp add/);
  assert.match(docs, /~\/\.codex\/config\.toml/);
  assert.match(docs, /\[mcp_servers\.aw-memory\]/);
});

test('canonical instruction source exists for generated Codex, Claude, and Cursor outputs', async () => {
  const canonicalInstructions = join(
    repoRoot,
    '.aw_registry',
    'workspace',
    'instructions',
    'agent-workspace.md',
  );

  assert.equal(await fileExists(canonicalInstructions), true);

  const canonicalContents = await readFile(canonicalInstructions, 'utf8');

  assert.match(canonicalContents, /Workspace Contract/);
  assert.match(canonicalContents, /\.aw_rules\/rule-manifest\.json/);
  assert.match(canonicalContents, /sync-instructions\.mjs/);
});

test('README documents clone-and-run installer usage for both platforms', async () => {
  const readme = await readFile(join(repoRoot, 'README.md'), 'utf8');

  assert.match(readme, /install-aw-unix\.sh/);
  assert.match(readme, /install-aw-windows\.ps1/);
  assert.match(readme, /uninstall-aw-unix\.sh/);
  assert.match(readme, /uninstall-aw-windows\.ps1/);
  assert.match(readme, /not committed/i);
  assert.match(readme, /~\/\.codex\/AGENTS\.md/);
  assert.match(readme, /~\/\.cursor\/skills/);
  assert.match(readme, /~\/\.cursor\/references/);
  assert.match(readme, /~\/\.claude\/CLAUDE\.md/);
  assert.match(readme, /~\/\.claude\/skills/);
  assert.match(readme, /~\/\.claude\/references/);
  assert.match(readme, /~\/\.agents\/skills/);
  assert.match(readme, /~\/\.agents\/references/);
});

// Link targets the installers manage, relative to the user's home directory.
const USER_LINK_TARGETS = [
  '.agents/skills', '.agents/references', '.cursor/skills', '.cursor/references',
  '.copilot/copilot-instructions.md', '.copilot/skills',
  '.claude/skills', '.claude/references', '.codex/AGENTS.md', '.claude/CLAUDE.md', '.claude/rules',
  '.gemini/config/AGENTS.md', '.gemini/config/references',
  '.config/opencode/AGENTS.md', '.config/opencode/references', '.config/opencode/skills',
];

function generatedCodexRole(name, contents = `name = "${name}"\n`) {
  return `# Generated from .aw_registry/workspace/agents/${name}.md by scripts/sync-instructions.mjs; do not edit.\n${contents}`;
}

// Builds a disposable clone holding the real Unix installer and uninstaller,
// stub sync scripts, and minimal generated outputs, plus an empty home
// directory. Running against this never touches the real clone or HOME.
async function createInstallSandbox(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-installer-')));
  t.after(() => rm(root, { recursive: true, force: true }));

  const repo = join(root, 'repo');
  const home = join(root, 'home');
  await mkdir(join(repo, 'scripts', 'lib'), { recursive: true });
  await mkdir(join(repo, '.agents', 'skills', 'aw-example'), { recursive: true });
  await mkdir(join(repo, '.agents', 'references'), { recursive: true });
  await mkdir(home);
  for (const script of ['install-aw-unix.sh', 'uninstall-aw-unix.sh', 'lib/vscode-jsonc.mjs', 'lib/remove-legacy-mnema-shim.mjs']) {
    await copyFile(join(repoRoot, 'scripts', script), join(repo, 'scripts', script));
  }
  for (const script of ['sync-rules.mjs', 'sync-instructions.mjs', 'sync-skills.mjs']) {
    await writeFile(join(repo, 'scripts', script), '// stub: outputs are pre-created by the test\n');
  }
  // Records its arguments so tests can assert the installers call it.
  await writeFile(
    join(repo, 'scripts', 'aw-skills.mjs'),
    "import { appendFileSync } from 'node:fs';\nappendFileSync(new URL('../aw-skills-calls.log', import.meta.url), process.argv.slice(2).join(' ') + '\\n');\n",
  );
  // Records its arguments so tests can assert the installers wire the VM guard.
  await writeFile(
    join(repo, 'scripts', 'lib', 'vm-guard-install.mjs'),
    "import { appendFileSync } from 'node:fs';\nappendFileSync(new URL('../../vm-guard-calls.log', import.meta.url), process.argv.slice(2).join(' ') + '\\n');\n",
  );
  await writeFile(
    join(repo, 'scripts', 'aw-model-split.mjs'),
    "import { appendFileSync } from 'node:fs';\nappendFileSync(new URL('../aw-model-split-calls.log', import.meta.url), process.argv.slice(2).join(' ') + '\\n');\n",
  );
  await writeFile(
    join(repo, 'scripts', 'aw-memory.mjs'),
    [
      "import { appendFileSync } from 'node:fs';",
      "appendFileSync(new URL('../aw-memory-calls.log', import.meta.url), process.argv.slice(2).join(' ') + '\\n');",
      "if (process.argv[2] === 'schedule' && process.argv.includes('--json')) console.log(JSON.stringify({ ok: true, scheduler: 'launchd', load: 'loaded' }));",
    ].join('\n') + '\n',
  );
  await mkdir(join(repo, '.agents', 'global'), { recursive: true });
  await mkdir(join(repo, '.agents', 'rules'), { recursive: true });
  await mkdir(join(repo, '.agents', 'antigravity-rules'), { recursive: true });
  await writeFile(join(repo, '.agents', 'global', 'AGENTS.md'), '# global agents\n');
  await writeFile(join(repo, '.agents', 'global', 'CLAUDE.md'), '# global claude\n');
  await writeFile(join(repo, '.agents', 'global', 'GEMINI.md'), '# global gemini\n');
  await writeFile(join(repo, '.agents', 'rules', 'aw-qa.md'), '# qa rules\n');
  await writeFile(join(repo, '.agents', 'antigravity-rules', 'aw-qa.md'), '---\ntrigger: glob\nglobs: "**/*.test.*"\n---\n# qa rules\n');
  await mkdir(join(repo, '.agents', 'claude-agents'), { recursive: true });
  await mkdir(join(repo, '.agents', 'agents'), { recursive: true });
  for (const name of ['scout', 'runner', 'implementer', 'advisor']) {
    await writeFile(join(repo, '.agents', 'claude-agents', `${name}.md`), `# claude ${name}\n`);
    await writeFile(join(repo, '.agents', 'agents', `${name}.md`), `# antigravity ${name}\n`);
  }
  for (const dir of ['copilot-agents', 'cursor-agents', 'opencode-agents', 'copilot-instructions']) {
    await mkdir(join(repo, '.agents', dir), { recursive: true });
  }
  for (const name of ['scout', 'runner', 'implementer', 'advisor']) {
    await writeFile(join(repo, '.agents', 'copilot-agents', `${name}.agent.md`), `# copilot ${name}\n`);
    await writeFile(join(repo, '.agents', 'cursor-agents', `${name}.md`), `# cursor ${name}\n`);
    await writeFile(join(repo, '.agents', 'opencode-agents', `${name}.md`), `# opencode ${name}\n`);
  }
  await writeFile(join(repo, '.agents', 'copilot-instructions', 'aw-qa.instructions.md'), '---\napplyTo: "**/*.test.*"\n---\n# qa\n');
  await mkdir(join(repo, '.agents', 'codex-agents'), { recursive: true });
  for (const name of ['scout', 'runner', 'implementer']) {
    await writeFile(join(repo, '.agents', 'codex-agents', `${name}.toml`), generatedCodexRole(name));
  }
  await writeFile(join(repo, 'AGENTS.md'), '# generated agents\n');
  await writeFile(join(repo, 'CLAUDE.md'), '# generated claude\n');
  await writeFile(join(repo, '.agents', 'skills', 'aw-example', 'SKILL.md'), '# example\n');

  const vscodeUserDir = join(root, 'vscode-user');
  const run = (script, codexHome = '', geminiConfigDir = '', args = [], opencodeConfigDir = '') => execFileSync('bash', [join(repo, 'scripts', script), ...args], {
    cwd: home,
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: home,
      AW_HOME: home,
      AW_VSCODE_USER_DIR: vscodeUserDir,
      CODEX_HOME: codexHome,
      GEMINI_CONFIG_DIR: geminiConfigDir,
      OPENCODE_CONFIG_DIR: opencodeConfigDir,
      AW_OPENCODE_CONFIG_DIR: '',
      MNEMA_OPENCODE_CONFIG_DIR: '',
      XDG_CONFIG_HOME: '',
    },
  });

  return { repo, home, run };
}

async function listBackups(home) {
  const backups = [];
  for (const target of USER_LINK_TARGETS) {
    const dir = join(home, dirname(target));
    const leaf = target.split('/').pop();
    const entries = await readdir(dir).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      if (entry.startsWith(`${leaf}.aw-backup-`)) backups.push(join(dir, entry));
    }
  }
  return backups.sort();
}

const unixOnly = { skip: process.platform === 'win32' ? 'bash installer is Unix-only' : false };

test('Unix installs retire only the legacy AW Memory alias', unixOnly, async (t) => {
  const { home, run } = await createInstallSandbox(t);
  const bin = join(home, '.agents', 'bin');
  const alias = join(bin, 'mnema');
  const owned = '#!/bin/sh\n# aw command shim (agentic-workspace)\nexec node "/old checkout/scripts/aw-memory.mjs" "$@"\n';
  run('install-aw-unix.sh');
  await assert.rejects(lstat(alias), { code: 'ENOENT' });
  await writeFile(alias, owned);
  run('install-aw-unix.sh');
  await assert.rejects(lstat(alias), { code: 'ENOENT' });
  assert.ok((await stat(join(bin, 'aw-memory'))).isFile());

  const independent = owned + 'echo "user customization"\n';
  await writeFile(alias, independent);
  run('install-aw-unix.sh');
  run('uninstall-aw-unix.sh');
  assert.equal(await readFile(alias, 'utf8'), independent);

  run('install-aw-unix.sh');
  await writeFile(alias, owned);
  run('uninstall-aw-unix.sh');
  await assert.rejects(lstat(alias), { code: 'ENOENT' });
});

test('legacy AW Memory cleanup recognizes the Windows cmd format and preserves links and independent launchers', unixOnly, async (t) => {
  const { home } = await createInstallSandbox(t);
  const shim = join(home, 'mnema.cmd');
  const target = join(home, 'target.cmd');
  const remove = () => execFileSync(process.execPath, [join(repoRoot, 'scripts/lib/remove-legacy-mnema-shim.mjs'), home, 'mnema.cmd']);
  const owned = '@echo off\r\nrem aw command shim (agentic-workspace)\r\nnode "C:\\Old Checkout\\scripts\\aw-memory.mjs" %*\r\n';
  await writeFile(target, owned);
  await symlink(target, shim);
  remove();
  assert.equal(await readlink(shim), target);
  assert.equal(await readFile(target, 'utf8'), owned);
  await rm(shim);
  const independent = owned.replace('aw-memory.mjs', 'mnema.mjs');
  await writeFile(shim, independent);
  remove();
  assert.equal(await readFile(shim, 'utf8'), independent);
  await writeFile(shim, owned);
  remove();
  await assert.rejects(lstat(shim), { code: 'ENOENT' });
});

test('unix installer backs up existing user paths instead of deleting them', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  await mkdir(join(home, '.claude', 'skills', 'my-skill'), { recursive: true });
  await writeFile(join(home, '.claude', 'skills', 'my-skill', 'SKILL.md'), 'my own skill\n');
  await writeFile(join(home, '.claude', 'CLAUDE.md'), 'my own instructions\n');
  await mkdir(join(home, '.codex'));
  await writeFile(join(home, '.codex', 'AGENTS.md'), 'my codex instructions\n');
  await mkdir(join(home, '.cursor'));
  await symlink(join(home, 'elsewhere'), join(home, '.cursor', 'skills'));

  const output = run('install-aw-unix.sh');

  const backups = await listBackups(home);
  assert.equal(backups.length, 4, `expected four backups, got ${backups.join(', ')}`);
  for (const backup of backups) {
    assert.match(backup, /\.aw-backup-\d{8}T\d{6}Z$/);
    assert.match(output, new RegExp(`Backed up .* -> ${backup.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  }
  const backupOf = (target) => backups.find((backup) => backup.startsWith(`${join(home, target)}.aw-backup-`));
  assert.equal(await readFile(backupOf('.claude/CLAUDE.md'), 'utf8'), 'my own instructions\n');
  assert.equal(await readFile(join(backupOf('.claude/skills'), 'my-skill', 'SKILL.md'), 'utf8'), 'my own skill\n');
  assert.equal(await readFile(backupOf('.codex/AGENTS.md'), 'utf8'), 'my codex instructions\n');
  assert.equal(await readlink(backupOf('.cursor/skills')), join(home, 'elsewhere'));
  assert.match(output, /Moved 4 existing path\(s\) aside/);

  const expectedSources = {
    '.agents/skills': '.agents/skills',
    '.agents/references': '.agents/references',
    '.cursor/skills': '.agents/skills',
    '.cursor/references': '.agents/references',
    '.copilot/copilot-instructions.md': '.agents/global/AGENTS.md',
    '.copilot/skills': '.agents/skills',
    '.claude/skills': '.agents/skills',
    '.claude/references': '.agents/references',
    '.codex/AGENTS.md': '.agents/global/AGENTS.md',
    '.claude/CLAUDE.md': '.agents/global/CLAUDE.md',
    '.claude/rules': '.agents/rules',
    '.gemini/config/AGENTS.md': '.agents/global/GEMINI.md',
    '.gemini/config/references': '.agents/references',
    '.config/opencode/AGENTS.md': '.agents/global/AGENTS.md',
    '.config/opencode/references': '.agents/references',
    '.config/opencode/skills': '.agents/skills',
  };
  for (const [target, source] of Object.entries(expectedSources)) {
    assert.equal(await readlink(join(home, target)), join(repo, source), `${target} links into the clone`);
  }
});

test('unix installer re-run leaves correct links untouched and makes no backups', unixOnly, async (t) => {
  const { home, run } = await createInstallSandbox(t);
  await mkdir(join(home, '.claude'));
  await writeFile(join(home, '.claude', 'CLAUDE.md'), 'my own instructions\n');

  run('install-aw-unix.sh');
  const backupsAfterFirstRun = await listBackups(home);
  const linkInodes = await Promise.all(USER_LINK_TARGETS.map(async (target) => (await lstat(join(home, target))).ino));

  const output = run('install-aw-unix.sh');

  assert.deepEqual(await listBackups(home), backupsAfterFirstRun);
  assert.equal(backupsAfterFirstRun.length, 1);
  assert.doesNotMatch(output, /Backed up/);
  assert.doesNotMatch(output, /existing path\(s\) aside/);
  const inodesAfterRerun = await Promise.all(USER_LINK_TARGETS.map(async (target) => (await lstat(join(home, target))).ino));
  assert.deepEqual(inodesAfterRerun, linkInodes, 'links are not recreated on a re-run');
});

test('unix uninstaller removes the links, keeps backups, and explains how to restore them', unixOnly, async (t) => {
  const { home, run } = await createInstallSandbox(t);
  await mkdir(join(home, '.claude'));
  await writeFile(join(home, '.claude', 'CLAUDE.md'), 'my own instructions\n');
  run('install-aw-unix.sh');
  const [backup] = await listBackups(home);

  const output = run('uninstall-aw-unix.sh');

  for (const target of USER_LINK_TARGETS) {
    await assert.rejects(lstat(join(home, target)), { code: 'ENOENT' }, `${target} is removed`);
  }
  assert.equal(await readFile(backup, 'utf8'), 'my own instructions\n');
  assert.ok(output.includes(`mv "${backup}" "${join(home, '.claude', 'CLAUDE.md')}"`), output);
});

test('unix uninstaller leaves user files and foreign links in place and reports them', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  run('install-aw-unix.sh');

  // After install, the user swaps three links for their own content.
  const claudeFile = join(home, '.claude', 'CLAUDE.md');
  const claudeSkills = join(home, '.claude', 'skills');
  const cursorSkills = join(home, '.cursor', 'skills');
  const foreignDir = join(home, 'my-skills');
  await rm(claudeFile);
  await writeFile(claudeFile, 'my own instructions\n');
  await rm(claudeSkills);
  await mkdir(join(claudeSkills, 'mine'), { recursive: true });
  await writeFile(join(claudeSkills, 'mine', 'SKILL.md'), 'my own skill\n');
  await mkdir(join(foreignDir, 'kept'), { recursive: true });
  await writeFile(join(foreignDir, 'kept', 'SKILL.md'), 'linked skill\n');
  await rm(cursorSkills);
  await symlink(foreignDir, cursorSkills);

  const output = run('uninstall-aw-unix.sh');

  for (const kept of [claudeFile, claudeSkills, cursorSkills]) {
    assert.ok(output.includes(`Skipped ${kept}: not a link to this workspace`), output);
    assert.ok(!output.includes(`Removed ${kept}\n`), `${kept} must not be reported as removed`);
  }
  assert.equal(await readFile(claudeFile, 'utf8'), 'my own instructions\n');
  assert.equal(await readFile(join(claudeSkills, 'mine', 'SKILL.md'), 'utf8'), 'my own skill\n');
  assert.equal(await readlink(cursorSkills), foreignDir);
  assert.equal(await readFile(join(foreignDir, 'kept', 'SKILL.md'), 'utf8'), 'linked skill\n');

  // The untouched workspace links are still removed.
  for (const target of ['.agents/skills', '.claude/references', '.codex/AGENTS.md']) {
    await assert.rejects(lstat(join(home, target)), { code: 'ENOENT' }, `${target} is removed`);
    assert.ok(output.includes(`Removed ${join(home, target)}`), output);
  }
  await assert.rejects(lstat(join(repo, '.agents', 'skills')), { code: 'ENOENT' });
});

test('both uninstallers remove workspace links without recursively deleting their targets', async () => {
  for (const uninstaller of ['uninstall-aw-unix.sh', 'uninstall-aw-windows.ps1']) {
    const contents = await readFile(join(repoRoot, 'scripts', uninstaller), 'utf8');
    assert.match(contents, /not a link to this workspace/, `${uninstaller} reports skipped paths`);
  }
  const windows = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');
  const removeLink = windows.match(/^function Remove-WorkspaceLink \{[\s\S]*?^\}/m)?.[0];
  assert.ok(removeLink, 'workspace link cleanup function exists');
  assert.match(removeLink, /\[System\.IO\.Directory\]::Delete\(\$TargetPath\)/, 'folder links are deleted non-recursively');
  assert.doesNotMatch(removeLink, /-Recurse|Remove-Item/, 'user-level links never go through Remove-Item -Recurse');
});

test('both installers back up instead of deleting, and both uninstallers mention restoring', async () => {
  for (const installer of ['install-aw-unix.sh', 'install-aw-windows.ps1']) {
    const contents = await readFile(join(repoRoot, 'scripts', installer), 'utf8');
    assert.match(contents, /\.aw-backup-/, `${installer} names backups <path>.aw-backup-<stamp>`);
    assert.doesNotMatch(contents, /rm -rf|-Recurse/, `${installer} must not delete user paths`);
  }
  for (const uninstaller of ['uninstall-aw-unix.sh', 'uninstall-aw-windows.ps1']) {
    const contents = await readFile(join(repoRoot, 'scripts', uninstaller), 'utf8');
    assert.match(contents, /\.aw-backup-/, `${uninstaller} lists installer backups`);
    assert.match(contents, /restore/i, `${uninstaller} explains how to restore`);
  }
});

test('unix installer and uninstaller call aw-skills against Claude, Codex, Antigravity, Cursor, and Copilot user settings', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  const log = join(repo, 'aw-skills-calls.log');
  const settings = join(home, '.claude', 'settings.json');
  const codexHooks = join(home, '.codex', 'hooks.json');
  const geminiSkills = join(home, '.gemini', 'config', 'skills.json');
  const geminiHooks = join(home, '.gemini', 'config', 'hooks.json');
  const cursorHooks = join(home, '.cursor', 'hooks.json');
  const copilotHooks = join(home, '.copilot', 'hooks', 'aw-hooks.json');

  run('install-aw-unix.sh');
  run('uninstall-aw-unix.sh');

  assert.equal(
    await readFile(log, 'utf8'),
    `apply --user --settings ${settings}\n`
    + `apply --user --target antigravity --settings ${geminiSkills}\n`
    + `hooks install --user --settings ${settings}\n`
    + `hooks install --user --target antigravity --settings ${geminiHooks}\n`
    + `hooks install --user --target codex --settings ${codexHooks}\n`
    + `hooks install --user --target cursor --settings ${cursorHooks}\n`
    + `hooks install --user --target copilot --settings ${copilotHooks}\n`
    + `hooks install --user --health --target claude --settings ${settings}\n`
    + `hooks install --user --health --target codex --settings ${codexHooks}\n`
    + `hooks install --user --health --target antigravity --settings ${geminiHooks}\n`
    + `hooks install --user --health --target cursor --settings ${cursorHooks}\n`
    + `hooks install --user --health --target copilot --settings ${copilotHooks}\n`
    + `hooks install --user --rtk --target claude --settings ${settings}\n`
    + `hooks install --user --rtk --target codex --settings ${codexHooks}\n`
    + `hooks install --user --rtk --target antigravity --settings ${geminiHooks}\n`
    + `hooks install --user --rtk --target cursor --settings ${cursorHooks}\n`
    + `hooks install --user --rtk --target copilot --settings ${copilotHooks}\n`
    + `hooks install --user --rtk --target opencode\n`
    + `apply --user --remove --settings ${settings}\n`
    + `apply --user --remove --target antigravity --settings ${geminiSkills}\n`
    + `hooks uninstall --user --settings ${settings}\n`
    + `hooks uninstall --user --target antigravity --settings ${geminiHooks}\n`
    + `hooks uninstall --user --target codex --settings ${codexHooks}\n`
    + `hooks uninstall --user --target cursor --settings ${cursorHooks}\n`
    + `hooks uninstall --user --target copilot --settings ${copilotHooks}\n`
    + `hooks uninstall --user --health --target claude --settings ${settings}\n`
    + `hooks uninstall --user --health --target codex --settings ${codexHooks}\n`
    + `hooks uninstall --user --health --target antigravity --settings ${geminiHooks}\n`
    + `hooks uninstall --user --health --target cursor --settings ${cursorHooks}\n`
    + `hooks uninstall --user --health --target copilot --settings ${copilotHooks}\n`
    + `hooks uninstall --user --rtk --target claude --settings ${settings}\n`
    + `hooks uninstall --user --rtk --target codex --settings ${codexHooks}\n`
    + `hooks uninstall --user --rtk --target antigravity --settings ${geminiHooks}\n`
    + `hooks uninstall --user --rtk --target cursor --settings ${cursorHooks}\n`
    + `hooks uninstall --user --rtk --target copilot --settings ${copilotHooks}\n`
    + `hooks uninstall --user --rtk --target opencode\n`,
  );
});

test('unix installs regular Codex role copies, updates managed files, and preserves custom roles', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  const codexAgents = join(home, '.codex', 'agents');
  const roleSources = join(repo, '.agents', 'codex-agents');
  await mkdir(codexAgents, { recursive: true });
  await writeFile(join(codexAgents, 'my-reviewer.toml'), 'name = "my-reviewer"\n');
  await writeFile(join(codexAgents, 'scout.toml'), 'name = "my scout"\n');
  await writeFile(join(codexAgents, 'runner.toml'), generatedCodexRole('runner', 'name = "old runner"\n'));
  await symlink(join(roleSources, 'implementer.toml'), join(codexAgents, 'implementer.toml'));

  run('install-aw-unix.sh');

  for (const name of ['scout', 'runner', 'implementer']) {
    const destination = join(codexAgents, `${name}.toml`);
    assert.equal((await lstat(destination)).isFile(), true, `${name} is a regular file`);
    assert.equal(await readFile(destination, 'utf8'), generatedCodexRole(name));
  }
  assert.equal((await lstat(codexAgents)).isSymbolicLink(), false, 'directory stays real');
  assert.equal(await readFile(join(codexAgents, 'my-reviewer.toml'), 'utf8'), 'name = "my-reviewer"\n');
  const backups = (await readdir(codexAgents)).filter((name) => name.includes('.aw-backup-'));
  assert.equal(backups.length, 1, 'only the custom role is backed up');
  assert.match(backups[0], /^scout\.toml\.aw-backup-/);
  assert.equal(await readFile(join(codexAgents, backups[0]), 'utf8'), 'name = "my scout"\n');

  const inode = (await lstat(join(codexAgents, 'runner.toml'))).ino;
  run('install-aw-unix.sh');
  assert.equal((await lstat(join(codexAgents, 'runner.toml'))).ino, inode, 'a re-run leaves correct copies unchanged');
  assert.deepEqual((await readdir(codexAgents)).filter((name) => name.includes('.aw-backup-')), backups);

  const uninstallOutput = run('uninstall-aw-unix.sh');
  assert.match(uninstallOutput, /mv ".*scout\.toml\.aw-backup-[^"]*" ".*\.codex\/agents\/scout\.toml"/, 'the uninstaller tells the user how to restore their own role');
  const left = (await readdir(codexAgents)).sort();
  assert.deepEqual(left.filter((n) => !n.includes('.aw-backup-')), ['my-reviewer.toml']);
});

test('unix role install preserves custom symlinks and uninstall removes legacy workspace links', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  const codexAgents = join(home, '.codex', 'agents');
  const scoutPath = join(codexAgents, 'scout.toml');
  const runnerPath = join(codexAgents, 'runner.toml');
  const customPath = join(home, 'custom.toml');
  await mkdir(codexAgents, { recursive: true });
  await writeFile(customPath, 'name = "my custom role"\n');
  await symlink(customPath, scoutPath);

  run('install-aw-unix.sh');

  const backup = (await readdir(codexAgents)).find((name) => name.startsWith('scout.toml.aw-backup-'));
  assert.ok(backup, 'custom symlink is backed up');
  assert.equal(await readlink(join(codexAgents, backup)), customPath);
  assert.equal(await readFile(customPath, 'utf8'), 'name = "my custom role"\n');

  await writeFile(scoutPath, 'name = "my updated scout"\n');
  await rm(runnerPath);
  await symlink(join(repo, '.agents', 'codex-agents', 'runner.toml'), runnerPath);
  const retiredRole = join(codexAgents, 'retired.toml');
  await writeFile(retiredRole, generatedCodexRole('retired'));
  run('uninstall-aw-unix.sh');

  assert.equal(await readFile(scoutPath, 'utf8'), 'name = "my updated scout"\n');
  await assert.rejects(lstat(runnerPath), { code: 'ENOENT' });
  await assert.rejects(lstat(retiredRole), { code: 'ENOENT' });
});

test('unix role uninstall reports backups for deleted active roles', unixOnly, async (t) => {
  const { home, run } = await createInstallSandbox(t);
  const codexAgents = join(home, '.codex', 'agents');
  const scoutPath = join(codexAgents, 'scout.toml');
  await mkdir(codexAgents, { recursive: true });
  await writeFile(scoutPath, 'name = "my scout"\n');
  run('install-aw-unix.sh');
  await rm(scoutPath);

  const output = run('uninstall-aw-unix.sh');

  assert.match(output, /mv ".*scout\.toml\.aw-backup-[^"]*" ".*\.codex\/agents\/scout\.toml"/);
});

test('windows installer copies Codex roles and uninstaller removes managed role files', async () => {
  const install = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const uninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');
  for (const script of [install, uninstall]) {
    assert.match(script, /\$codexAgentsTarget = Join-Path \$awCodexHome 'agents'/);
  }
  assert.match(install, /'\.agents\/codex-agents'[\s\S]*-Filter '\*\.toml'[\s\S]*Install-CodexRole[^\n]*codexAgentsTarget/);
  assert.match(uninstall, /-LiteralPath \$codexAgentsTarget -Filter '\*\.toml' -File -Force\) \{\s+Remove-CodexRole/);
  assert.match(install, /Copy-Item -LiteralPath \$SourcePath/);
  assert.match(uninstall, /Generated from \.aw_registry\/workspace\/agents\//);
});

test('unix installer and uninstaller install and remove the model-split hooks in the user settings', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  const settings = join(home, '.claude', 'settings.json');

  run('install-aw-unix.sh');
  run('uninstall-aw-unix.sh');

  assert.equal(
    await readFile(join(repo, 'aw-model-split-calls.log'), 'utf8'),
    `install --user --settings ${settings}\nuninstall --user --settings ${settings}\n`,
  );
});

test('unix installer and uninstaller install and remove the VM guard for every app, after the other hooks', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);

  run('install-aw-unix.sh');
  run('uninstall-aw-unix.sh');

  assert.equal(
    await readFile(join(repo, 'vm-guard-calls.log'), 'utf8'),
    `install --home ${home}\nuninstall --home ${home}\n`,
  );
  // The guard merges into hook files the other installers write, so it must run last.
  const installer = await readFile(join(repoRoot, 'scripts', 'install-aw-unix.sh'), 'utf8');
  assert.ok(installer.indexOf('vm-guard-install.mjs install') > installer.lastIndexOf('hooks install'));
});

const mcpSetupCalls = async (repo, flag) => (await readFile(join(repo, 'aw-memory-calls.log'), 'utf8').catch(() => ''))
  .split('\n')
  .filter((line) => line.startsWith(`setup ${flag}`));

test('unix installer writes no MCP entries by default', unixOnly, async (t) => {
  const { repo, run } = await createInstallSandbox(t);

  const output = run('install-aw-unix.sh');

  assert.deepEqual(await mcpSetupCalls(repo, '--mcp-clients'), []);
  assert.match(output, /--mcp-clients claude-desktop/);
});

test('unix installer passes --mcp-clients through to aw-memory setup exactly once', unixOnly, async (t) => {
  for (const args of [['--mcp-clients', 'cursor,claude-desktop'], ['--mcp-clients=cursor,claude-desktop']]) {
    const { repo, run } = await createInstallSandbox(t);
    run('install-aw-unix.sh', '', '', args);
    assert.deepEqual(await mcpSetupCalls(repo, '--mcp-clients'), ['setup --mcp-clients cursor,claude-desktop']);
  }
});

test('unix installer rejects a malformed --mcp-clients value before doing anything', unixOnly, async (t) => {
  const { repo, run } = await createInstallSandbox(t);

  assert.throws(() => run('install-aw-unix.sh', '', '', ['--mcp-clients', 'cursor;rm']), (error) => {
    assert.notEqual(error.status, 0);
    assert.match(String(error.stderr), /Invalid value for --mcp-clients/);
    return true;
  });
  const calls = await readFile(join(repo, 'aw-memory-calls.log'), 'utf8').catch(() => '');
  assert.equal(calls, '');
});

test('unix uninstaller removes exactly the recorded user-level MCP clients and nothing without a record', unixOnly, async (t) => {
  const withRecord = await createInstallSandbox(t);
  await mkdir(join(withRecord.home, '.aw-memory'), { recursive: true });
  await writeFile(
    join(withRecord.home, '.aw-memory', 'mcp-clients.json'),
    JSON.stringify({ version: 1, clients: { cursor: { user: { path: 'c' } }, opencode: { user: { path: 'o' } }, codex: { project: { path: 'p' } } } }),
  );
  withRecord.run('uninstall-aw-unix.sh');
  assert.deepEqual(await mcpSetupCalls(withRecord.repo, '--remove-mcp-clients'), ['setup --remove-mcp-clients cursor,opencode']);

  const noRecord = await createInstallSandbox(t);
  noRecord.run('uninstall-aw-unix.sh');
  assert.deepEqual(await mcpSetupCalls(noRecord.repo, '--remove-mcp-clients'), []);

  const emptyRecord = await createInstallSandbox(t);
  await mkdir(join(emptyRecord.home, '.aw-memory'), { recursive: true });
  await writeFile(join(emptyRecord.home, '.aw-memory', 'mcp-clients.json'), JSON.stringify({ version: 1, clients: {} }));
  emptyRecord.run('uninstall-aw-unix.sh');
  assert.deepEqual(await mcpSetupCalls(emptyRecord.repo, '--remove-mcp-clients'), []);
});

test('a failed MCP client removal warns, finishes the uninstall and exits non-zero', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  await mkdir(join(home, '.aw-memory'), { recursive: true });
  await writeFile(join(home, '.aw-memory', 'mcp-clients.json'), JSON.stringify({ version: 1, clients: { cursor: { user: { path: 'c' } } } }));
  // The stub fails only the removal call; every other aw-memory call still succeeds.
  await writeFile(
    join(repo, 'scripts', 'aw-memory.mjs'),
    [
      "import { appendFileSync } from 'node:fs';",
      "appendFileSync(new URL('../aw-memory-calls.log', import.meta.url), process.argv.slice(2).join(' ') + '\\n');",
      "if (process.argv.includes('--remove-mcp-clients')) process.exit(3);",
    ].join('\n') + '\n',
  );

  assert.throws(() => run('uninstall-aw-unix.sh'), (error) => {
    assert.equal(error.status, 1);
    assert.match(String(error.stderr), /MCP client removal failed for: cursor/);
    return true;
  });
  // The VM guard uninstall runs after the MCP step, so reaching it proves the uninstall went on.
  assert.match(await readFile(join(repo, 'vm-guard-calls.log'), 'utf8'), /^uninstall --home /m);
});

test('windows installer and uninstaller wire opt-in MCP clients', async () => {
  const install = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const uninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');
  assert.match(install, /\[string\[\]\]\$McpClients/);
  assert.match(install, /\^\[a-z\]\[a-z-\]\*\(,\[a-z\]\[a-z-\]\*\)\*\$/);
  assert.match(install, /'setup'\s+'--mcp-clients'\s+\$mcpClientsCsv[\s\S]{0,120}LASTEXITCODE/);
  assert.match(install, /-McpClients claude-desktop/);
  assert.match(uninstall, /'setup'\s+'--remove-mcp-clients'\s+\$mcpClientsCsv[\s\S]{0,120}LASTEXITCODE/);
  // Only user-level entries are removed, and the client list is matched case-sensitively.
  assert.match(uninstall, /Where-Object \{ \$null -ne \$_\.Value\.user \}/);
  assert.match(install, /-cnotmatch '\^\[a-z\]/);
  assert.match(uninstall, /mcp-clients\.json/);
});

test('windows installer and uninstaller call the VM guard installer and fail on error', async () => {
  const install = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const uninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');
  assert.match(install, /vm-guard-install\.mjs'\s+'install'\s+'--home'\s+\$awHome[\s\S]{0,200}LASTEXITCODE/);
  assert.match(uninstall, /vm-guard-install\.mjs'\)\s+'uninstall'\s+'--home'\s+\$awHome[\s\S]{0,200}LASTEXITCODE/);
});

test('windows installer and uninstaller call aw-model-split', async () => {
  const install = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const uninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');
  assert.match(install, /aw-model-split\.mjs'\s+'install'\s+'--user'/);
  assert.match(uninstall, /aw-model-split\.mjs'\)\s+'uninstall'\s+'--user'/);
});

test('windows installer and uninstaller call aw-skills apply and hooks', async () => {
  const install = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const uninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');
  assert.match(install, /aw-skills\.mjs'\s+'apply'\s+'--user'/);
  assert.match(uninstall, /aw-skills\.mjs'\)\s+'apply'\s+'--user'\s+'--remove'/);
  assert.match(install, /aw-skills\.mjs'\s+'hooks'\s+'install'\s+'--user'/);
  assert.match(uninstall, /aw-skills\.mjs'\)\s+'hooks'\s+'uninstall'\s+'--user'/);
  assert.match(install, /aw-skills\.mjs'\s+'apply'\s+'--user'\s+'--target'\s+'antigravity'/);
  assert.match(uninstall, /aw-skills\.mjs'\)\s+'apply'\s+'--user'\s+'--remove'\s+'--target'\s+'antigravity'/);
  assert.match(install, /aw-skills\.mjs'\s+'hooks'\s+'install'\s+'--user'\s+'--target'\s+'antigravity'/);
  assert.match(uninstall, /aw-skills\.mjs'\)\s+'hooks'\s+'uninstall'\s+'--user'\s+'--target'\s+'antigravity'/);
  for (const target of ['claude', 'codex', 'antigravity', 'cursor', 'copilot']) {
    assert.match(install, new RegExp(`aw-skills\\.mjs'\\s+'hooks'\\s+'install'\\s+'--user'\\s+'--health'\\s+'--target'\\s+'${target}'`));
    assert.match(uninstall, new RegExp(`aw-skills\\.mjs'\\)\\s+'hooks'\\s+'uninstall'\\s+'--user'\\s+'--health'\\s+'--target'\\s+'${target}'`));
  }
  for (const target of ['claude', 'codex', 'antigravity', 'cursor', 'copilot', 'opencode']) {
    assert.match(install, new RegExp(`aw-skills\\.mjs'\\s+'hooks'\\s+'install'\\s+'--user'\\s+'--rtk'\\s+'--target'\\s+'${target}'`));
    assert.match(uninstall, new RegExp(`aw-skills\\.mjs'\\)\\s+'hooks'\\s+'uninstall'\\s+'--user'\\s+'--rtk'\\s+'--target'\\s+'${target}'`));
  }
});

test('unix installer runs the user-level hook install and writes ~/.agents/bin shims; uninstaller removes both', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  const log = join(repo, 'aw-memory-calls.log');
  const settings = join(home, '.claude', 'settings.json');
  const codexHooks = join(home, '.codex', 'hooks.json');
  const geminiHooks = join(home, '.gemini', 'config', 'hooks.json');
  const cursorHooks = join(home, '.cursor', 'hooks.json');
  const copilotHooks = join(home, '.copilot', 'hooks', 'aw-hooks.json');

  run('install-aw-unix.sh');
  for (const tool of ['aw-memory', 'aw-skills', 'token-bench']) {
    const shim = join(home, '.agents', 'bin', tool);
    assert.equal(
      await readFile(shim, 'utf8'),
      `#!/bin/sh\n# aw command shim (agentic-workspace)\nexec node "${repo}/scripts/${tool}.mjs" "$@"\n`,
    );
    assert.ok(((await stat(shim)).mode & 0o111) !== 0, `${tool} shim is executable`);
  }
  await assert.rejects(lstat(join(home, '.agents', 'bin', 'mnema')), { code: 'ENOENT' });
  const memoryRun = spawnSync(join(home, '.agents', 'bin', 'aw-memory'), ['boot', '--lite'], { encoding: 'utf8' });
  assert.equal(memoryRun.status, 0, memoryRun.stderr);

  run('uninstall-aw-unix.sh');
  assert.equal(
    await readFile(log, 'utf8'),
    [
      `hooks install --user --settings ${settings}`,
      `hooks install --user --targets codex --settings ${codexHooks}`,
      `hooks install --user --targets antigravity --settings ${geminiHooks}`,
      `hooks install --user --targets cursor --settings ${cursorHooks}`,
      `hooks install --user --targets copilot --settings ${copilotHooks}`,
      'hooks install --user --targets opencode',
      ...(process.env.CI ? [] : ['schedule install --global --json']),
      'boot --lite',
      `hooks uninstall --user --settings ${settings}`,
      `hooks uninstall --user --targets codex --settings ${codexHooks}`,
      `hooks uninstall --user --targets antigravity --settings ${geminiHooks}`,
      `hooks uninstall --user --targets cursor --settings ${cursorHooks}`,
      `hooks uninstall --user --targets copilot --settings ${copilotHooks}`,
      'hooks uninstall --user --targets opencode',
      'schedule uninstall --global',
    ].join('\n') + '\n',
  );
  for (const tool of ['aw-memory', 'aw-skills', 'token-bench', 'mnema']) {
    await assert.rejects(stat(join(home, '.agents', 'bin', tool)));
  }
});

test('unix installers resolve relative CODEX_HOME from the calling directory', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  const workspaceSetting = 'Codex settings';
  const codexHome = join(home, workspaceSetting);
  const instructions = join(codexHome, 'AGENTS.md');
  const role = join(codexHome, 'agents', 'scout.toml');
  const hooks = join(codexHome, 'hooks.json');

  run('install-aw-unix.sh', workspaceSetting);
  assert.equal(await readlink(instructions), join(repo, '.agents/global/AGENTS.md'));
  assert.ok((await lstat(role)).isFile(), 'Codex role is installed as a regular file');
  assert.equal(await readFile(role, 'utf8'), await readFile(join(repo, '.agents/codex-agents/scout.toml'), 'utf8'));
  assert.match(await readFile(join(repo, 'aw-memory-calls.log'), 'utf8'), /hooks install --user --targets codex/);
  run('uninstall-aw-unix.sh', workspaceSetting);
  await assert.rejects(lstat(instructions), { code: 'ENOENT' });
  await assert.rejects(lstat(role), { code: 'ENOENT' });
  const calls = (await readFile(join(repo, 'aw-memory-calls.log'), 'utf8')).split('\n');
  assert.deepEqual(calls.filter((call) => call.includes('--targets codex')), [
    `hooks install --user --targets codex --settings ${hooks}`,
    `hooks uninstall --user --targets codex --settings ${hooks}`,
  ]);
});

test('windows installers wire the user-level hooks and .cmd shims', async () => {
  const install = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const uninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');
  assert.match(install, /aw-memory\.mjs'\s+'hooks'\s+'install'\s+'--user'/);
  assert.match(install, /'install' '--user' '--targets' 'codex' '--settings' \(Join-Path \$awCodexHome 'hooks\.json'\)/);
  assert.match(install, /'install' '--user' '--targets' 'antigravity' '--settings' \(Join-Path \$awGeminiConfigDir 'hooks\.json'\)/);
  assert.match(install, /'install' '--user' '--targets' 'cursor' '--settings' \(Join-Path \$awHome '\.cursor\/hooks\.json'\)/);
  assert.match(install, /'install' '--user' '--targets' 'copilot' '--settings' \(Join-Path \$awHome '\.copilot\/hooks\/aw-hooks\.json'\)/);
  assert.match(install, /'install' '--user' '--targets' 'opencode'/);
  assert.match(install, /vscode-jsonc\.mjs'\s+'install'/);
  assert.match(install, /\.cmd/);
  assert.match(install, /'token-bench'/);
  assert.match(install, /remove-legacy-mnema-shim\.mjs.*'mnema\.cmd'/);
  assert.doesNotMatch(install, /Set-Content[^\n]*'mnema\.cmd'/);
  assert.match(uninstall, /aw-memory\.mjs'\)\s+'hooks'\s+'uninstall'\s+'--user'/);
  assert.match(uninstall, /'uninstall' '--user' '--targets' 'codex' '--settings' \(Join-Path \$awCodexHome 'hooks\.json'\)/);
  assert.match(uninstall, /'uninstall' '--user' '--targets' 'antigravity' '--settings' \(Join-Path \$awGeminiConfigDir 'hooks\.json'\)/);
  assert.match(uninstall, /'uninstall' '--user' '--targets' 'cursor' '--settings' \(Join-Path \$awHome '\.cursor\/hooks\.json'\)/);
  assert.match(uninstall, /'uninstall' '--user' '--targets' 'copilot' '--settings' \(Join-Path \$awHome '\.copilot\/hooks\/aw-hooks\.json'\)/);
  assert.match(uninstall, /'uninstall' '--user' '--targets' 'opencode'/);
  assert.match(uninstall, /vscode-jsonc\.mjs'\)\s+'uninstall'/);
  assert.match(uninstall, /\.cmd/);
  assert.match(uninstall, /'token-bench'/);
  assert.match(uninstall, /remove-legacy-mnema-shim\.mjs.*'mnema\.cmd'/);
});

test('unix installer links Copilot, Cursor, OpenCode agents and Copilot instructions, migrating old links', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  await mkdir(join(home, '.copilot', 'agents'), { recursive: true });
  await symlink(join(repo, '.agents', 'claude-agents', 'scout.md'), join(home, '.copilot', 'agents', 'scout.md'));
  await symlink(join(repo, '.agents', 'agents', 'runner.md'), join(home, '.copilot', 'agents', 'runner.md'));
  await writeFile(join(home, '.copilot', 'agents', 'mine.md'), 'my agent\n');
  await writeFile(join(home, '.copilot', 'agents', 'advisor.md'), 'my own advisor\n');
  await mkdir(join(home, '.config', 'opencode', 'agents'), { recursive: true });
  await symlink(join(repo, '.agents', 'agents', 'scout.md'), join(home, '.config', 'opencode', 'agents', 'scout.md'));

  run('install-aw-unix.sh');

  for (const name of ['scout', 'runner', 'implementer', 'advisor']) {
    assert.equal(await readlink(join(home, '.copilot', 'agents', `${name}.agent.md`)), join(repo, '.agents', 'copilot-agents', `${name}.agent.md`));
    assert.equal(await readlink(join(home, '.cursor', 'agents', `${name}.md`)), join(repo, '.agents', 'cursor-agents', `${name}.md`));
    assert.equal(await readlink(join(home, '.config', 'opencode', 'agents', `${name}.md`)), join(repo, '.agents', 'opencode-agents', `${name}.md`));
  }
  assert.equal(await readlink(join(home, '.copilot', 'instructions', 'aw-qa.instructions.md')), join(repo, '.agents', 'copilot-instructions', 'aw-qa.instructions.md'));
  await assert.rejects(lstat(join(home, '.copilot', 'agents', 'scout.md')), { code: 'ENOENT' });
  await assert.rejects(lstat(join(home, '.copilot', 'agents', 'runner.md')), { code: 'ENOENT' });
  assert.equal(await readFile(join(home, '.copilot', 'agents', 'mine.md'), 'utf8'), 'my agent\n');
  assert.equal(await readFile(join(home, '.copilot', 'agents', 'advisor.md'), 'utf8'), 'my own advisor\n');
  const opencodeBackups = (await readdir(join(home, '.config', 'opencode', 'agents'))).filter((n) => n.includes('.aw-backup-'));
  assert.deepEqual(opencodeBackups, [], 'legacy OpenCode link migrates without a backup');

  const inode = (await lstat(join(home, '.cursor', 'agents', 'scout.md'))).ino;
  run('install-aw-unix.sh');
  assert.equal((await lstat(join(home, '.cursor', 'agents', 'scout.md'))).ino, inode, 'second install changes nothing');

  await writeFile(join(home, '.cursor', 'agents', 'user.md'), 'user cursor agent\n');
  run('uninstall-aw-unix.sh');
  for (const link of [
    ['.copilot', 'agents', 'scout.agent.md'], ['.cursor', 'agents', 'scout.md'],
    ['.config', 'opencode', 'agents', 'scout.md'], ['.copilot', 'instructions', 'aw-qa.instructions.md'],
  ]) {
    await assert.rejects(lstat(join(home, ...link)), { code: 'ENOENT' }, link.join('/'));
  }
  assert.equal(await readFile(join(home, '.copilot', 'agents', 'mine.md'), 'utf8'), 'my agent\n');
  assert.equal(await readFile(join(home, '.cursor', 'agents', 'user.md'), 'utf8'), 'user cursor agent\n');
});

test('unix uninstaller still removes an old-style Copilot agent link into this clone', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  await mkdir(join(home, '.copilot', 'agents'), { recursive: true });
  await symlink(join(repo, '.agents', 'claude-agents', 'scout.md'), join(home, '.copilot', 'agents', 'scout.md'));
  await writeFile(join(home, '.copilot', 'agents', 'mine.md'), 'my agent\n');
  run('uninstall-aw-unix.sh');
  await assert.rejects(lstat(join(home, '.copilot', 'agents', 'scout.md')), { code: 'ENOENT' });
  assert.equal(await readFile(join(home, '.copilot', 'agents', 'mine.md'), 'utf8'), 'my agent\n');
});

test('windows installer and uninstaller wire the per-app agent and Copilot instruction links', async () => {
  const install = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const uninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');
  assert.match(install, /'\.agents\/copilot-agents'/);
  assert.match(install, /-Filter '\*\.agent\.md'[\s\S]*New-WorkspaceLink[^\n]*copilotAgentsTarget/);
  assert.match(install, /'\.agents\/cursor-agents'[\s\S]*cursorAgentsTarget \$agentFile\.Name/);
  assert.match(install, /'\.agents\/opencode-agents'[\s\S]*opencodeAgentsTarget \$agentFile\.Name\) -LegacySourcePath/);
  assert.match(install, /'\.agents\/copilot-instructions'[\s\S]*-Filter '\*\.instructions\.md'[\s\S]*copilotInstructionRulesTarget/);
  assert.doesNotMatch(install, /New-WorkspaceLink[^\n]*copilotAgentsTarget \$agentFile\.Name\) -LegacySourcePath/);
  assert.match(install, /\$cursorAgentsTarget,/);
  assert.match(install, /\$copilotInstructionRulesTarget,/);
  for (const dir of ['copilot-agents', 'cursor-agents', 'opencode-agents', 'copilot-instructions']) {
    assert.match(uninstall, new RegExp(`Dir = '\\.agents/${dir}'`));
    assert.match(uninstall, new RegExp(`Remove-PathIfPresent \\(Join-Path \\$repoRoot '\\.agents/${dir}'\\)`));
  }
  assert.match(uninstall, /Remove-WorkspaceLink -SourcePath \$kindFile\.FullName -TargetPath \$kindTarget[\s\S]*userTargets \+= \$kindTarget/);
});

test('unix installer links each agent file and leaves the user\'s other agents alone', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  await mkdir(join(home, '.claude', 'agents'), { recursive: true });
  await writeFile(join(home, '.claude', 'agents', 'other-project-agent.md'), 'project agent\n');
  await writeFile(join(home, '.claude', 'agents', 'scout.md'), 'my own scout\n');
  // Legacy symlink from earlier releases pointing to .agents/agents/<name>.md upgrades cleanly without a backup.
  await symlink(join(repo, '.agents', 'agents', 'advisor.md'), join(home, '.claude', 'agents', 'advisor.md'));
  await mkdir(join(home, '.gemini', 'config', 'agents'), { recursive: true });
  await mkdir(join(home, '.gemini', 'config', 'rules'), { recursive: true });
  await writeFile(join(home, '.gemini', 'config', 'agents', 'user-agent.md'), 'user antigravity agent\n');
  await writeFile(join(home, '.gemini', 'config', 'rules', 'user-rule.md'), 'user antigravity rule\n');

  run('install-aw-unix.sh');

  for (const name of ['scout', 'runner', 'implementer', 'advisor']) {
    assert.equal(await readlink(join(home, '.claude', 'agents', `${name}.md`)), join(repo, '.agents', 'claude-agents', `${name}.md`));
    assert.equal(await readlink(join(home, '.gemini', 'config', 'agents', `${name}.md`)), join(repo, '.agents', 'agents', `${name}.md`));
  }
  assert.equal(await readlink(join(home, '.gemini', 'config', 'rules', 'aw-qa.md')), join(repo, '.agents', 'antigravity-rules', 'aw-qa.md'));
  assert.equal((await lstat(join(home, '.claude', 'agents'))).isSymbolicLink(), false, 'directory stays real');
  assert.equal((await lstat(join(home, '.gemini', 'config', 'agents'))).isSymbolicLink(), false, 'gemini agents directory stays real');
  assert.equal((await lstat(join(home, '.gemini', 'config', 'rules'))).isSymbolicLink(), false, 'gemini rules directory stays real');
  assert.equal(await readFile(join(home, '.claude', 'agents', 'other-project-agent.md'), 'utf8'), 'project agent\n');
  assert.equal(await readFile(join(home, '.gemini', 'config', 'agents', 'user-agent.md'), 'utf8'), 'user antigravity agent\n');
  assert.equal(await readFile(join(home, '.gemini', 'config', 'rules', 'user-rule.md'), 'utf8'), 'user antigravity rule\n');
  const allBackups = (await readdir(join(home, '.claude', 'agents'))).filter((n) => n.includes('.aw-backup-'));
  assert.equal(allBackups.length, 1, 'legacy advisor symlink upgraded without creating a backup');
  assert.match(allBackups[0], /^scout\.md\.aw-backup-/);
  assert.equal(await readFile(join(home, '.claude', 'agents', allBackups[0]), 'utf8'), 'my own scout\n');

  const inode = (await lstat(join(home, '.claude', 'agents', 'runner.md'))).ino;
  run('install-aw-unix.sh');
  assert.equal((await lstat(join(home, '.claude', 'agents', 'runner.md'))).ino, inode, 'correct link is unchanged');
});

test('unix installers resolve relative GEMINI_CONFIG_DIR from the calling directory', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  const relDir = 'Gemini config';
  const geminiConfig = join(home, relDir);

  run('install-aw-unix.sh', '', relDir);
  assert.equal(await readlink(join(geminiConfig, 'AGENTS.md')), join(repo, '.agents/global/GEMINI.md'));
  assert.equal(await readlink(join(geminiConfig, 'references')), join(repo, '.agents/references'));
  assert.equal(await readlink(join(geminiConfig, 'agents', 'scout.md')), join(repo, '.agents/agents/scout.md'));
  assert.equal(await readlink(join(geminiConfig, 'rules', 'aw-qa.md')), join(repo, '.agents/antigravity-rules/aw-qa.md'));

  run('uninstall-aw-unix.sh', '', relDir);
  await assert.rejects(lstat(join(geminiConfig, 'AGENTS.md')), { code: 'ENOENT' });
  await assert.rejects(lstat(join(geminiConfig, 'references')), { code: 'ENOENT' });
  await assert.rejects(lstat(join(geminiConfig, 'agents', 'scout.md')), { code: 'ENOENT' });
  await assert.rejects(lstat(join(geminiConfig, 'rules', 'aw-qa.md')), { code: 'ENOENT' });
});

test('unix uninstaller removes only agent links into this clone', unixOnly, async (t) => {
  const { home, run } = await createInstallSandbox(t);
  run('install-aw-unix.sh');
  const agents = join(home, '.claude', 'agents');
  await writeFile(join(agents, 'other-project-agent.md'), 'project agent\n');
  await rm(join(agents, 'runner.md'));
  await writeFile(join(agents, 'runner.md'), 'my own runner\n');

  run('uninstall-aw-unix.sh');

  assert.deepEqual((await readdir(agents)).sort(), ['other-project-agent.md', 'runner.md']);
  assert.equal(await readFile(join(agents, 'runner.md'), 'utf8'), 'my own runner\n');
});

test('unix installer fetches the Mnema submodule and warns, without failing, when it cannot', unixOnly, async (t) => {
  const { repo, home } = await createInstallSandbox(t);
  // A git work tree with .gitmodules but no registered submodule: the fetch
  // fails the way an offline update does.
  execFileSync('git', ['init', '-q'], { cwd: repo });
  await writeFile(join(repo, '.gitmodules'), '[submodule "packages/mnema"]\n\tpath = packages/mnema\n\turl = https://example.invalid/mnema.git\n');
  const result = spawnSync('bash', [join(repo, 'scripts', 'install-aw-unix.sh')], {
    cwd: home,
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: home,
      AW_HOME: home,
      AW_VSCODE_USER_DIR: join(home, '.vscode-test-user'),
      CODEX_HOME: '',
      GEMINI_CONFIG_DIR: '',
      OPENCODE_CONFIG_DIR: '',
      AW_OPENCODE_CONFIG_DIR: '',
      MNEMA_OPENCODE_CONFIG_DIR: '',
      XDG_CONFIG_HOME: '',
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /could not fetch packages\/mnema; AW memory stays off until: git -C ".+" submodule update --init packages\/mnema/);
  assert.match(await readFile(join(repo, 'aw-memory-calls.log'), 'utf8'), /hooks install --user/);
});

test('both installers run git submodule update --init for packages/mnema before anything else uses it', async () => {
  const unix = await readFile(join(repoRoot, 'scripts', 'install-aw-unix.sh'), 'utf8');
  const windows = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  assert.ok(unix.indexOf('git submodule update --init packages/mnema') < unix.indexOf('scripts/aw-memory.mjs hooks install'));
  assert.ok(windows.indexOf('git submodule update --init packages/mnema') < windows.indexOf("'scripts/aw-memory.mjs' 'hooks' 'install'"));
});

test('real aw-skills apply and hooks --health preserve aw-added-settings.json across install and clean uninstall', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-added-settings-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const claudeDir = join(root, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');
  const addedPath = join(claudeDir, 'aw-added-settings.json');
  await mkdir(claudeDir, { recursive: true });
  await writeFile(settingsPath, `${JSON.stringify({ theme: 'dark' }, null, 2)}\n`);

  const runSkills = (args) => spawnSync(process.execPath, [join(repoRoot, 'scripts', 'aw-skills.mjs'), ...args], {
    encoding: 'utf8',
    cwd: repoRoot,
    env: { ...process.env, HOME: root, AW_HOME: root },
  });

  assert.equal(runSkills(['apply', '--user', '--settings', settingsPath]).status, 0);
  assert.equal(runSkills(['hooks', 'install', '--user', '--health', '--target', 'claude', '--settings', settingsPath]).status, 0);
  const both = JSON.parse(await readFile(addedPath, 'utf8'));
  assert.ok(both.skillOverrides);
  assert.ok(both.hooks['aw-health']);

  assert.equal(runSkills(['apply', '--user', '--remove', '--settings', settingsPath]).status, 0);
  const onlyHooks = JSON.parse(await readFile(addedPath, 'utf8'));
  assert.equal(onlyHooks.skillOverrides, undefined);
  assert.ok(onlyHooks.hooks['aw-health']);

  assert.equal(runSkills(['hooks', 'uninstall', '--user', '--health', '--target', 'claude', '--settings', settingsPath]).status, 0);
  await assert.rejects(readFile(addedPath, 'utf8'), { code: 'ENOENT' });
  assert.deepEqual(JSON.parse(await readFile(settingsPath, 'utf8')), { theme: 'dark' });
});

test('real aw-skills hooks --rtk roundtrips aw-added-settings.json when rtk is on PATH and is a no-op when absent', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-rtk-added-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const claudeDir = join(root, '.claude');
  const binDir = join(root, 'bin');
  const settingsPath = join(claudeDir, 'settings.json');
  const addedPath = join(claudeDir, 'aw-added-settings.json');
  await mkdir(claudeDir, { recursive: true });
  await mkdir(binDir, { recursive: true });
  await writeFile(settingsPath, `${JSON.stringify({ theme: 'dark' }, null, 2)}\n`);

  const runSkills = (args, pathEnv) => spawnSync(process.execPath, [join(repoRoot, 'scripts', 'aw-skills.mjs'), ...args], {
    encoding: 'utf8',
    cwd: repoRoot,
    env: { ...process.env, HOME: root, AW_HOME: root, PATH: pathEnv },
  });

  // Absent rtk -> no-op
  const absentRes = runSkills(['hooks', 'install', '--user', '--rtk', '--target', 'claude', '--settings', settingsPath], '/usr/bin:/bin');
  assert.equal(absentRes.status, 0, absentRes.stderr);
  assert.match(absentRes.stdout, /rtk not on PATH/);
  await assert.rejects(readFile(addedPath, 'utf8'), { code: 'ENOENT' });
  assert.deepEqual(JSON.parse(await readFile(settingsPath, 'utf8')), { theme: 'dark' });

  // Present stub rtk -> records aw-rtk alongside aw-health and removes cleanly
  const rtkStub = join(binDir, process.platform === 'win32' ? 'rtk.exe' : 'rtk');
  await writeFile(rtkStub, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const withRtkPath = `${binDir}${process.platform === 'win32' ? ';' : ':'}/usr/bin:/bin`;

  assert.equal(runSkills(['hooks', 'install', '--user', '--health', '--target', 'claude', '--settings', settingsPath], withRtkPath).status, 0);
  assert.equal(runSkills(['hooks', 'install', '--user', '--rtk', '--target', 'claude', '--settings', settingsPath], withRtkPath).status, 0);
  const both = JSON.parse(await readFile(addedPath, 'utf8'));
  assert.ok(both.hooks['aw-health']);
  assert.ok(both.hooks['aw-rtk']);

  assert.equal(runSkills(['hooks', 'uninstall', '--user', '--rtk', '--target', 'claude', '--settings', settingsPath], withRtkPath).status, 0);
  const onlyHealth = JSON.parse(await readFile(addedPath, 'utf8'));
  assert.ok(onlyHealth.hooks['aw-health']);
  assert.equal(onlyHealth.hooks['aw-rtk'], undefined);

  assert.equal(runSkills(['hooks', 'uninstall', '--user', '--health', '--target', 'claude', '--settings', settingsPath], withRtkPath).status, 0);
  await assert.rejects(readFile(addedPath, 'utf8'), { code: 'ENOENT' });
  assert.deepEqual(JSON.parse(await readFile(settingsPath, 'utf8')), { theme: 'dark' });
});

function extractScriptBlock(text, start, end) {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  assert.ok(from !== -1 && to !== -1, `script block between ${start} and ${end}`);
  return text.slice(from + start.length, to).trim();
}

const EXPECTED_WINDOWS = {
  'claude-opus-5-5': 300000,
  'claude-sonnet-5-5': 300000,
  'claude-fable-5-2': 300000,
  'claude-haiku-5-5': 200000,
};

test('parseAddedSettingsDoc accepts optional plain-object modelSettings and rejects non-object modelSettings', () => {
  const ok = parseAddedSettingsDoc(
    JSON.stringify({ modelSettings: { 'claude-opus-5-5': 300000 }, skillOverrides: {}, hooks: {} }),
    'aw-added-settings.json',
  );
  assert.deepEqual(ok.modelSettings, { 'claude-opus-5-5': 300000 });
  assert.throws(
    () => parseAddedSettingsDoc(JSON.stringify({ modelSettings: [] }), 'aw-added-settings.json'),
    /unexpected shape/,
  );
  assert.throws(
    () => parseAddedSettingsDoc(JSON.stringify({ modelSettings: 'bad' }), 'aw-added-settings.json'),
    /unexpected shape/,
  );
});

test('unix installer sets 300k/200k autoCompactWindow, tracks in aw-added-settings.json, and is byte-identical on re-run', unixOnly, async (t) => {
  const { home, run } = await createInstallSandbox(t);
  const settingsPath = join(home, '.claude', 'settings.json');
  const addedPath = join(home, '.claude', 'aw-added-settings.json');

  run('install-aw-unix.sh');

  const settings = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.deepEqual(
    settings.modelSettings,
    Object.fromEntries(Object.entries(EXPECTED_WINDOWS).map(([model, w]) => [model, { autoCompactWindow: w }])),
  );
  const added = JSON.parse(await readFile(addedPath, 'utf8'));
  assert.deepEqual(added.modelSettings, EXPECTED_WINDOWS);

  const settingsBytes = await readFile(settingsPath, 'utf8');
  const addedBytes = await readFile(addedPath, 'utf8');
  const second = run('install-aw-unix.sh');
  assert.equal(await readFile(settingsPath, 'utf8'), settingsBytes, 'settings.json stays byte-identical');
  assert.equal(await readFile(addedPath, 'utf8'), addedBytes, 'aw-added-settings.json stays byte-identical');
  assert.match(second, /modelSettings autoCompactWindow: unchanged/);
});

test('unix installer performs one-time 400k->300k migration, keeps haiku 200k, and respects subsequent user edits/deletions and custom values', unixOnly, async (t) => {
  const { home, run } = await createInstallSandbox(t);
  const claudeDir = join(home, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');
  const addedPath = join(claudeDir, 'aw-added-settings.json');
  await mkdir(claudeDir, { recursive: true });

  // Unrecorded 400k defaults on opus/sonnet, custom 350k on fable, unrecorded 200k on haiku.
  await writeFile(settingsPath, `${JSON.stringify({
    theme: 'dark',
    modelSettings: {
      'claude-opus-5-5': { autoCompactWindow: 400000 },
      'claude-sonnet-5-5': { autoCompactWindow: 400000, maxEffortLevel: 'high' },
      'claude-fable-5-2': { autoCompactWindow: 350000 },
      'claude-haiku-5-5': { autoCompactWindow: 200000 },
    },
  }, null, 2)}\n`);

  run('install-aw-unix.sh');

  const migrated = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(migrated.theme, 'dark');
  assert.deepEqual(migrated.modelSettings['claude-opus-5-5'], { autoCompactWindow: 300000 });
  assert.deepEqual(migrated.modelSettings['claude-sonnet-5-5'], { autoCompactWindow: 300000, maxEffortLevel: 'high' });
  assert.deepEqual(migrated.modelSettings['claude-fable-5-2'], { autoCompactWindow: 350000 });
  assert.deepEqual(migrated.modelSettings['claude-haiku-5-5'], { autoCompactWindow: 200000 });

  const added = JSON.parse(await readFile(addedPath, 'utf8'));
  assert.deepEqual(added.modelSettings, {
    'claude-opus-5-5': 300000,
    'claude-sonnet-5-5': 300000,
  });

  // User later changes opus back to 400000 and deletes sonnet's autoCompactWindow.
  migrated.modelSettings['claude-opus-5-5'].autoCompactWindow = 400000;
  delete migrated.modelSettings['claude-sonnet-5-5'].autoCompactWindow;
  await writeFile(settingsPath, `${JSON.stringify(migrated, null, 2)}\n`);

  const reRun = run('install-aw-unix.sh');
  assert.match(reRun, /modelSettings autoCompactWindow: unchanged/);
  const afterReRun = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(afterReRun.modelSettings['claude-opus-5-5'].autoCompactWindow, 400000);
  assert.equal(afterReRun.modelSettings['claude-sonnet-5-5'].autoCompactWindow, undefined);
  assert.equal(afterReRun.modelSettings['claude-sonnet-5-5'].maxEffortLevel, 'high');
  assert.equal(afterReRun.modelSettings['claude-fable-5-2'].autoCompactWindow, 350000);
  assert.equal(afterReRun.modelSettings['claude-haiku-5-5'].autoCompactWindow, 200000);
});

test('unix installer moves corrupt aw-added-settings.json aside and does not migrate unrecorded 400k values', unixOnly, async (t) => {
  const { home, run } = await createInstallSandbox(t);
  const claudeDir = join(home, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');
  const addedPath = join(claudeDir, 'aw-added-settings.json');
  await mkdir(claudeDir, { recursive: true });
  await writeFile(settingsPath, `${JSON.stringify({
    modelSettings: {
      'claude-opus-5-5': { autoCompactWindow: 400000 },
    },
  }, null, 2)}\n`);
  await writeFile(addedPath, '{ corrupt json');

  run('install-aw-unix.sh');

  const files = await readdir(claudeDir);
  assert.equal(files.filter((name) => name.startsWith('aw-added-settings.json.corrupt-')).length, 1);
  const after = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(after.modelSettings['claude-opus-5-5'].autoCompactWindow, 400000, 'corrupt record skips 400k migration');
  assert.equal(after.modelSettings['claude-sonnet-5-5'].autoCompactWindow, 300000);
  const added = JSON.parse(await readFile(addedPath, 'utf8'));
  assert.equal(added.modelSettings['claude-opus-5-5'], undefined);
  assert.equal(added.modelSettings['claude-sonnet-5-5'], 300000);
});

test('unix uninstaller removes only AW-recorded autoCompactWindow entries, cleans empty objects, preserves other keys, and deletes empty aw-added-settings.json', unixOnly, async (t) => {
  const { home, run } = await createInstallSandbox(t);
  const claudeDir = join(home, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');
  const addedPath = join(claudeDir, 'aw-added-settings.json');
  await mkdir(claudeDir, { recursive: true });

  // Pre-seed user settings (custom fable window, extra key on sonnet) and other aw-added-settings keys.
  await writeFile(settingsPath, `${JSON.stringify({
    theme: 'dark',
    modelSettings: {
      'claude-sonnet-5-5': { maxEffortLevel: 'high' },
      'claude-fable-5-2': { autoCompactWindow: 350000 },
    },
  }, null, 2)}\n`);
  await writeFile(addedPath, `${JSON.stringify({
    skillOverrides: { loop: 'off' },
    hooks: { 'aw-health': { event: 'SessionStart', marker: 'AW_HEALTH_HOOK', command: 'echo ok' } },
  }, null, 2)}\n`);

  run('install-aw-unix.sh');

  // Modify opus after install so it becomes user-owned and must be preserved on uninstall.
  const installed = JSON.parse(await readFile(settingsPath, 'utf8'));
  installed.modelSettings['claude-opus-5-5'].autoCompactWindow = 320000;
  await writeFile(settingsPath, `${JSON.stringify(installed, null, 2)}\n`);

  run('uninstall-aw-unix.sh');

  const afterSettings = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(afterSettings.theme, 'dark');
  assert.deepEqual(afterSettings.modelSettings, {
    'claude-opus-5-5': { autoCompactWindow: 320000 },
    'claude-sonnet-5-5': { maxEffortLevel: 'high' },
    'claude-fable-5-2': { autoCompactWindow: 350000 },
  });
  assert.equal(afterSettings.modelSettings['claude-haiku-5-5'], undefined);

  const afterAdded = JSON.parse(await readFile(addedPath, 'utf8'));
  assert.equal(afterAdded.modelSettings, undefined);
  assert.deepEqual(afterAdded.skillOverrides, { loop: 'off' });
  assert.ok(afterAdded.hooks['aw-health']);

  // Second scenario: pure AW install + uninstall removes modelSettings and deletes aw-added-settings.json cleanly.
  await rm(settingsPath);
  await rm(addedPath);
  run('install-aw-unix.sh');
  run('uninstall-aw-unix.sh');

  const cleanSettings = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(cleanSettings.modelSettings, undefined);
  await assert.rejects(readFile(addedPath, 'utf8'), { code: 'ENOENT' });
});

test('unix uninstaller preserves symlinked settings.json and mode, and fails safely on invalid JSON', unixOnly, async (t) => {
  const { home, run } = await createInstallSandbox(t);
  const claudeDir = join(home, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');
  const dotfiles = join(home, 'dotfiles');
  await mkdir(dotfiles, { recursive: true });
  const real = join(dotfiles, 'claude-settings.json');
  await writeFile(real, '{"theme":"dark"}\n');
  await chmod(real, 0o600);
  await mkdir(claudeDir, { recursive: true });
  await symlink(real, settingsPath);

  run('install-aw-unix.sh');
  run('uninstall-aw-unix.sh');

  assert.ok((await lstat(settingsPath)).isSymbolicLink(), 'settings.json symlink preserved');
  assert.equal((await stat(real)).mode & 0o777, 0o600, 'target file mode preserved');
  assert.deepEqual(JSON.parse(await readFile(real, 'utf8')), { theme: 'dark' });

  // Invalid settings.json on uninstall skips safely without crashing.
  await writeFile(real, '{ broken');
  await writeFile(join(claudeDir, 'aw-added-settings.json'), JSON.stringify({ modelSettings: { 'claude-opus-5-5': 300000 } }));
  const out = run('uninstall-aw-unix.sh');
  assert.match(out, /not valid JSON/);
  assert.equal(await readFile(real, 'utf8'), '{ broken');
});

test('Windows installer and uninstaller embed the exact same modelSettings JS blocks as Unix', async () => {
  const unixInstall = await readFile(join(repoRoot, 'scripts', 'install-aw-unix.sh'), 'utf8');
  const winInstall = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const unixUninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-unix.sh'), 'utf8');
  const winUninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');

  const unixInstallJs = extractScriptBlock(unixInstall, "<<'MODEL_SETTINGS_JS'", '\nMODEL_SETTINGS_JS');
  const winInstallJs = extractScriptBlock(winInstall, "$modelSettingsJs = @'", "\n'@");
  assert.equal(winInstallJs, unixInstallJs);
  assert.match(winInstall, /\$modelSettingsJs \| & node - /);

  const unixUninstallJs = extractScriptBlock(unixUninstall, "<<'UNINSTALL_MODEL_SETTINGS_JS'", '\nUNINSTALL_MODEL_SETTINGS_JS');
  const winUninstallJs = extractScriptBlock(winUninstall, "$uninstallModelSettingsJs = @'", "\n'@");
  assert.equal(winUninstallJs, unixUninstallJs);
  assert.match(winUninstall, /\$uninstallModelSettingsJs \| & node - /);
});

const hasPwsh = spawnSync('pwsh', ['--version'], { stdio: 'ignore' }).status === 0;
test('pwsh executes Windows modelSettings install and uninstall JS blocks identically when pwsh is available', { skip: hasPwsh ? false : 'pwsh is not installed' }, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-pwsh-model-settings-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const settingsPath = join(root, '.claude', 'settings.json');
  const addedPath = join(root, '.claude', 'aw-added-settings.json');
  const winInstall = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const winUninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');
  const installJs = extractScriptBlock(winInstall, "$modelSettingsJs = @'", "\n'@");
  const uninstallJs = extractScriptBlock(winUninstall, "$uninstallModelSettingsJs = @'", "\n'@");

  const psScript = `
$installJs = @'
${installJs}
'@
$uninstallJs = @'
${uninstallJs}
'@
$installJs | & node - '${settingsPath.replaceAll("'", "''")}'
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
`;
  const res1 = spawnSync('pwsh', ['-NoProfile', '-Command', psScript], { encoding: 'utf8' });
  assert.equal(res1.status, 0, res1.stderr);
  assert.deepEqual(JSON.parse(await readFile(addedPath, 'utf8')).modelSettings, EXPECTED_WINDOWS);

  const psUninstall = `
$uninstallJs = @'
${uninstallJs}
'@
$uninstallJs | & node - '${settingsPath.replaceAll("'", "''")}'
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
`;
  const res2 = spawnSync('pwsh', ['-NoProfile', '-Command', psUninstall], { encoding: 'utf8' });
  assert.equal(res2.status, 0, res2.stderr);
  await assert.rejects(readFile(addedPath, 'utf8'), { code: 'ENOENT' });
  assert.equal(JSON.parse(await readFile(settingsPath, 'utf8')).modelSettings, undefined);
});

const CLAUDE_AUTO_PROMPT = "AW keeps project memory in .aw/memory so every app shares it. Claude Code's private auto-memory keeps a separate copy only Claude can see. Turn it off and import its notes into project memory? [Y/n] ";

const hasPython3 = spawnSync('python3', ['--version'], { stdio: 'ignore' }).status === 0;
function runUnixWithPty(repo, home, script, reply, args = []) {
  const pyCode = `
import os, pty, select, sys, time

script = sys.argv[1]
home = sys.argv[2]
reply = sys.argv[3].encode('utf-8')
args = sys.argv[4:]
prompt_marker = b'[Y/n]'

pid, master = pty.fork()
if pid == 0:
    os.chdir(home)
    env = dict(os.environ)
    env['HOME'] = home
    env['AW_HOME'] = home
    env['CODEX_HOME'] = ''
    env['GEMINI_CONFIG_DIR'] = ''
    os.execvpe('bash', ['bash', script, *args], env)

buf = bytearray()
sent = False
deadline = time.monotonic() + 20.0
try:
    while time.monotonic() < deadline:
        r, _, _ = select.select([master], [], [], 0.1)
        if master in r:
            try:
                chunk = os.read(master, 4096)
            except OSError:
                break
            if not chunk:
                break
            buf.extend(chunk)
            if not sent and prompt_marker in buf and reply != b'__NONE__':
                os.write(master, reply)
                sent = True
        else:
            wpid, status = os.waitpid(pid, os.WNOHANG)
            if wpid == pid:
                while True:
                    try:
                        chunk = os.read(master, 4096)
                    except OSError:
                        break
                    if not chunk:
                        break
                    buf.extend(chunk)
                sys.stdout.buffer.write(buf)
                sys.exit(os.waitstatus_to_exitcode(status))
    _, status = os.waitpid(pid, 0)
    sys.stdout.buffer.write(buf)
    sys.exit(os.waitstatus_to_exitcode(status))
finally:
    try:
        os.close(master)
    except OSError:
        pass
`;
  return spawnSync('python3', ['-c', pyCode, join(repo, 'scripts', script), home, reply, ...args], {
    encoding: 'utf8',
  });
}

test('unix installer skips claude auto-memory when .claude did not exist before install', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  run('install-aw-unix.sh', '', '', ['--claude-auto-memory', 'off']);

  const settings = JSON.parse(await readFile(join(home, '.claude', 'settings.json'), 'utf8'));
  assert.equal(settings.autoMemoryEnabled, undefined);
  assert.equal(settings.autoDreamEnabled, undefined);
  const added = JSON.parse(await readFile(join(home, '.claude', 'aw-added-settings.json'), 'utf8'));
  assert.equal(added.claudeAutoMemory, undefined);
  const memLog = await readFile(join(repo, 'aw-memory-calls.log'), 'utf8');
  assert.doesNotMatch(memLog, /import claude-auto/);
});

test('unix installer parses --claude-auto-memory off|keep and exits 1 on invalid flags', unixOnly, async (t) => {
  const { repo, home } = await createInstallSandbox(t);
  const badVal = spawnSync('bash', [join(repo, 'scripts', 'install-aw-unix.sh'), '--claude-auto-memory', 'invalid'], {
    cwd: home,
    encoding: 'utf8',
    env: { ...process.env, HOME: home, AW_HOME: home },
  });
  assert.equal(badVal.status, 1);
  assert.match(badVal.stderr, /claude-auto-memory/);

  const unknownFlag = spawnSync('bash', [join(repo, 'scripts', 'install-aw-unix.sh'), '--unknown-flag'], {
    cwd: home,
    encoding: 'utf8',
    env: { ...process.env, HOME: home, AW_HOME: home },
  });
  assert.equal(unknownFlag.status, 1);
  assert.match(unknownFlag.stderr, /unknown-flag|Unknown/i);

  const helpRes = spawnSync('bash', [join(repo, 'scripts', 'install-aw-unix.sh'), '--help'], {
    cwd: home,
    encoding: 'utf8',
    env: { ...process.env, HOME: home, AW_HOME: home },
  });
  assert.equal(helpRes.status, 0);
  assert.match(helpRes.stdout, /--claude-auto-memory/);
});

test('unix installer --claude-auto-memory off disables both keys, records ownership, calls import claude-auto, is byte-stable, and uninstall cleans up', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  const claudeDir = join(home, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');
  const addedPath = join(claudeDir, 'aw-added-settings.json');
  await mkdir(claudeDir, { recursive: true });
  await writeFile(settingsPath, '{"theme":"dark"}\n');

  run('install-aw-unix.sh', '', '', ['--claude-auto-memory=off']);

  const settings = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(settings.theme, 'dark');
  assert.equal(settings.autoMemoryEnabled, false);
  assert.equal(settings.autoDreamEnabled, false);

  const added = JSON.parse(await readFile(addedPath, 'utf8'));
  assert.deepEqual(added.claudeAutoMemory, {
    autoMemoryEnabled: { hadPrevious: false, value: false },
    autoDreamEnabled: { hadPrevious: false, value: false },
  });

  const memLog1 = await readFile(join(repo, 'aw-memory-calls.log'), 'utf8');
  assert.match(memLog1, new RegExp(`import claude-auto --claude-dir ${claudeDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));

  // Byte-stable on re-run without flag (already false) and with explicit --claude-auto-memory off.
  const settingsBytes = await readFile(settingsPath, 'utf8');
  const addedBytes = await readFile(addedPath, 'utf8');
  run('install-aw-unix.sh');
  assert.equal(await readFile(settingsPath, 'utf8'), settingsBytes);
  assert.equal(await readFile(addedPath, 'utf8'), addedBytes);

  run('install-aw-unix.sh', '', '', ['--claude-auto-memory', 'off']);
  assert.equal(await readFile(settingsPath, 'utf8'), settingsBytes);
  assert.equal(await readFile(addedPath, 'utf8'), addedBytes);
  const memLines = (await readFile(join(repo, 'aw-memory-calls.log'), 'utf8')).trim().split('\n').filter((l) => l.startsWith('import claude-auto'));
  assert.equal(memLines.length, 2, 'explicit --claude-auto-memory off still triggers idempotent import');

  // Uninstall removes AW-written keys cleanly.
  run('uninstall-aw-unix.sh');
  const afterUninstall = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(afterUninstall.theme, 'dark');
  assert.equal(Object.hasOwn(afterUninstall, 'autoMemoryEnabled'), false);
  assert.equal(Object.hasOwn(afterUninstall, 'autoDreamEnabled'), false);
  await assert.rejects(readFile(addedPath, 'utf8'), { code: 'ENOENT' });
});

test('unix installer preserves user-set autoDreamEnabled: false and restores prior autoMemoryEnabled: true on uninstall', unixOnly, async (t) => {
  const { home, run } = await createInstallSandbox(t);
  const claudeDir = join(home, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');
  const addedPath = join(claudeDir, 'aw-added-settings.json');
  await mkdir(claudeDir, { recursive: true });
  await writeFile(settingsPath, `${JSON.stringify({ autoMemoryEnabled: true, autoDreamEnabled: false }, null, 2)}\n`);

  run('install-aw-unix.sh', '', '', ['--claude-auto-memory', 'off']);

  const installed = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(installed.autoMemoryEnabled, false);
  assert.equal(installed.autoDreamEnabled, false);

  const added = JSON.parse(await readFile(addedPath, 'utf8'));
  assert.deepEqual(added.claudeAutoMemory, {
    autoMemoryEnabled: { hadPrevious: true, previous: true, value: false },
  });
  assert.equal(added.claudeAutoMemory.autoDreamEnabled, undefined);

  run('uninstall-aw-unix.sh');
  const restored = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(restored.autoMemoryEnabled, true);
  assert.equal(restored.autoDreamEnabled, false);
  await assert.rejects(readFile(addedPath, 'utf8'), { code: 'ENOENT' });
});

test('unix uninstaller leaves user-edited autoMemoryEnabled: true untouched while removing unchanged AW keys', unixOnly, async (t) => {
  const { home, run } = await createInstallSandbox(t);
  const claudeDir = join(home, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');
  const addedPath = join(claudeDir, 'aw-added-settings.json');
  await mkdir(claudeDir, { recursive: true });
  await writeFile(settingsPath, '{}\n');

  run('install-aw-unix.sh', '', '', ['--claude-auto-memory', 'off']);

  const edited = JSON.parse(await readFile(settingsPath, 'utf8'));
  edited.autoMemoryEnabled = true;
  await writeFile(settingsPath, `${JSON.stringify(edited, null, 2)}\n`);

  run('uninstall-aw-unix.sh');
  const after = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(after.autoMemoryEnabled, true);
  assert.equal(Object.hasOwn(after, 'autoDreamEnabled'), false);
  await assert.rejects(readFile(addedPath, 'utf8'), { code: 'ENOENT' });
});

test('unix installer --claude-auto-memory keep and non-interactive default leave settings untouched and skip import', unixOnly, async (t) => {
  const { repo, home, run } = await createInstallSandbox(t);
  const claudeDir = join(home, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');
  const addedPath = join(claudeDir, 'aw-added-settings.json');
  await mkdir(claudeDir, { recursive: true });
  await writeFile(settingsPath, '{"theme":"dark"}\n');

  const keepOut = run('install-aw-unix.sh', '', '', ['--claude-auto-memory', 'keep']);
  assert.doesNotMatch(keepOut, /non-interactive run/);
  assert.equal(JSON.parse(await readFile(settingsPath, 'utf8')).autoMemoryEnabled, undefined);
  assert.equal(JSON.parse(await readFile(addedPath, 'utf8')).claudeAutoMemory, undefined);
  assert.doesNotMatch(await readFile(join(repo, 'aw-memory-calls.log'), 'utf8'), /import claude-auto/);

  const nonInteractiveOut = run('install-aw-unix.sh');
  assert.match(nonInteractiveOut, /Claude auto-memory: kept enabled \(non-interactive run; pass --claude-auto-memory off to disable and import\)\./);
  assert.equal(JSON.parse(await readFile(settingsPath, 'utf8')).autoMemoryEnabled, undefined);
  assert.doesNotMatch(await readFile(join(repo, 'aw-memory-calls.log'), 'utf8'), /import claude-auto/);

  // Invalid settings.json skips cleanly without crashing.
  await writeFile(settingsPath, '{ broken');
  const invalidOut = run('install-aw-unix.sh');
  assert.match(invalidOut, /Skipped claude auto-memory: .* is not valid JSON .*; left as it is\./);
  assert.equal(await readFile(settingsPath, 'utf8'), '{ broken');
});

test('unix installer interactive TTY [Y/n] handles empty, y, n, re-asks after n, and skips prompt when already false', { skip: process.platform === 'win32' || !hasPython3 ? 'requires Unix and python3 pty' : false }, async (t) => {
  const { repo, home } = await createInstallSandbox(t);
  const claudeDir = join(home, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');
  await mkdir(claudeDir, { recursive: true });
  await writeFile(settingsPath, '{"theme":"dark"}\n');

  // Answer 'n': keep enabled, skip import.
  const noRes = runUnixWithPty(repo, home, 'install-aw-unix.sh', 'n\n');
  assert.equal(noRes.status, 0, noRes.stderr || noRes.stdout);
  assert.ok(noRes.stdout.includes(CLAUDE_AUTO_PROMPT));
  assert.equal(JSON.parse(await readFile(settingsPath, 'utf8')).autoMemoryEnabled, undefined);
  assert.doesNotMatch(await readFile(join(repo, 'aw-memory-calls.log'), 'utf8'), /import claude-auto/);

  // Next interactive run re-asks; answer empty (Enter) -> off + import.
  const enterRes = runUnixWithPty(repo, home, 'install-aw-unix.sh', '\n');
  assert.equal(enterRes.status, 0, enterRes.stderr || enterRes.stdout);
  assert.ok(enterRes.stdout.includes(CLAUDE_AUTO_PROMPT));
  assert.equal(JSON.parse(await readFile(settingsPath, 'utf8')).autoMemoryEnabled, false);
  assert.equal(JSON.parse(await readFile(settingsPath, 'utf8')).autoDreamEnabled, false);
  assert.match(await readFile(join(repo, 'aw-memory-calls.log'), 'utf8'), /import claude-auto/);

  // Next interactive run sees autoMemoryEnabled === false -> does NOT prompt!
  const alreadyOffRes = runUnixWithPty(repo, home, 'install-aw-unix.sh', '__NONE__');
  assert.equal(alreadyOffRes.status, 0, alreadyOffRes.stderr || alreadyOffRes.stdout);
  assert.equal(alreadyOffRes.stdout.includes('[Y/n]'), false);

  // Separate sandbox for 'y' answer.
  const s2 = await createInstallSandbox(t);
  await mkdir(join(s2.home, '.claude'), { recursive: true });
  await writeFile(join(s2.home, '.claude', 'settings.json'), '{}\n');
  const yesRes = runUnixWithPty(s2.repo, s2.home, 'install-aw-unix.sh', 'y\n');
  assert.equal(yesRes.status, 0, yesRes.stderr || yesRes.stdout);
  assert.equal(JSON.parse(await readFile(join(s2.home, '.claude', 'settings.json'), 'utf8')).autoMemoryEnabled, false);
  assert.match(await readFile(join(s2.repo, 'aw-memory-calls.log'), 'utf8'), /import claude-auto/);
});

test('Windows installer and uninstaller embed the exact same claudeAutoMemory JS blocks and flag contract as Unix', async () => {
  const unixInstall = await readFile(join(repoRoot, 'scripts', 'install-aw-unix.sh'), 'utf8');
  const winInstall = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const unixUninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-unix.sh'), 'utf8');
  const winUninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');

  const unixInstallJs = extractScriptBlock(unixInstall, "<<'CLAUDE_AUTO_MEMORY_JS'", '\nCLAUDE_AUTO_MEMORY_JS');
  const winInstallJs = extractScriptBlock(winInstall, "$claudeAutoMemoryJs = @'", "\n'@");
  assert.equal(winInstallJs, unixInstallJs);
  assert.match(winInstall, /\$claudeAutoMemoryJs \| & node - /);

  const unixUninstallJs = extractScriptBlock(unixUninstall, "<<'UNINSTALL_CLAUDE_AUTO_MEMORY_JS'", '\nUNINSTALL_CLAUDE_AUTO_MEMORY_JS');
  const winUninstallJs = extractScriptBlock(winUninstall, "$uninstallClaudeAutoMemoryJs = @'", "\n'@");
  assert.equal(winUninstallJs, unixUninstallJs);
  assert.match(winUninstall, /\$uninstallClaudeAutoMemoryJs \| & node - /);

  assert.match(winInstall, /^\s*param\(\s*\[ValidateSet\('',\s*'off',\s*'keep'\)\]\[string\]\$ClaudeAutoMemory = '',\s*\[string\[\]\]\$McpClients = @\(\)\s*\)\s*\r?\n\$ErrorActionPreference = 'Stop'/m);
  assert.match(winInstall, /\[Environment\]::UserInteractive -and -not \[Console\]::IsInputRedirected/);
  assert.match(winInstall, /Claude auto-memory: kept enabled \(non-interactive run; pass -ClaudeAutoMemory off to disable and import\)\./);
  assert.match(winInstall, /& node 'scripts\/aw-memory\.mjs' 'import' 'claude-auto' '--claude-dir' \(Join-Path \$awHome '\.claude'\)/);
});

test('pwsh executes Windows claudeAutoMemory install and uninstall JS blocks identically when pwsh is available', { skip: hasPwsh ? false : 'pwsh is not installed' }, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-pwsh-claude-auto-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const settingsPath = join(root, '.claude', 'settings.json');
  const addedPath = join(root, '.claude', 'aw-added-settings.json');
  await mkdir(join(root, '.claude'), { recursive: true });
  await writeFile(settingsPath, '{"autoMemoryEnabled":true,"autoDreamEnabled":false}\n');

  const winInstall = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const winUninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');
  const installJs = extractScriptBlock(winInstall, "$claudeAutoMemoryJs = @'", "\n'@");
  const uninstallJs = extractScriptBlock(winUninstall, "$uninstallClaudeAutoMemoryJs = @'", "\n'@");

  const psInstall = `
$installJs = @'
${installJs}
'@
$installJs | & node - '${settingsPath.replaceAll("'", "''")}'
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
`;
  const res1 = spawnSync('pwsh', ['-NoProfile', '-Command', psInstall], { encoding: 'utf8' });
  assert.equal(res1.status, 0, res1.stderr);
  assert.equal(JSON.parse(await readFile(settingsPath, 'utf8')).autoMemoryEnabled, false);
  assert.deepEqual(JSON.parse(await readFile(addedPath, 'utf8')).claudeAutoMemory, {
    autoMemoryEnabled: { hadPrevious: true, previous: true, value: false },
  });

  const psUninstall = `
$uninstallJs = @'
${uninstallJs}
'@
$uninstallJs | & node - '${settingsPath.replaceAll("'", "''")}'
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
`;
  const res2 = spawnSync('pwsh', ['-NoProfile', '-Command', psUninstall], { encoding: 'utf8' });
  assert.equal(res2.status, 0, res2.stderr);
  await assert.rejects(readFile(addedPath, 'utf8'), { code: 'ENOENT' });
  const restored = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(restored.autoMemoryEnabled, true);
  assert.equal(restored.autoDreamEnabled, false);
});

test('real aw-memory.mjs import claude-auto writes to .aw/memory/ and archives memory/', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-claude-auto-smoke-')));
  t.after(() => rm(root, { recursive: true, force: true }));

  const repoDir = join(root, 'repo');
  await mkdir(repoDir, { recursive: true });
  execFileSync('git', ['init'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir });
  await writeFile(join(repoDir, 'README.md'), '# Smoke\n');
  execFileSync('git', ['add', 'README.md'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir });

  const claudeDir = join(root, 'claude');
  const realRepoDir = await realpath(repoDir);
  const slug = String(realRepoDir).replace(/[^a-zA-Z0-9]/g, '-');
  const projMemDir = join(claudeDir, 'projects', slug, 'memory');
  await mkdir(projMemDir, { recursive: true });
  await writeFile(join(projMemDir, 'MEMORY.md'), '# Smoke Note\nRemember this architecture fact.\n');

  const out = execFileSync(
    process.execPath,
    [join(repoRoot, 'scripts', 'aw-memory.mjs'), 'import', 'claude-auto', '--claude-dir', claudeDir, '--json'],
    { cwd: root, encoding: 'utf8' },
  );
  const parsed = JSON.parse(out);
  assert.equal(parsed.totals.imported_records, 1);
  assert.equal(parsed.totals.errors, 0);
  assert.equal(await fileExists(join(realRepoDir, '.aw', 'memory', 'inbox.jsonl')), true);
  assert.equal(await fileExists(join(realRepoDir, '.mnema')), false);
  assert.equal(await fileExists(projMemDir), false);
  const projEntries = await readdir(join(claudeDir, 'projects', slug));
  assert.ok(projEntries.some((name) => name.startsWith('memory.migrated-to-aw-')));
});

test('unix installer keeps autoMemoryEnabled untouched and still writes ~/.agents/bin shims when import claude-auto fails', unixOnly, async (t) => {
  const { repo, home } = await createInstallSandbox(t);
  const claudeDir = join(home, '.claude');
  const settingsPath = join(claudeDir, 'settings.json');
  await mkdir(claudeDir, { recursive: true });
  await writeFile(settingsPath, '{"theme":"dark"}\n');

  await writeFile(
    join(repo, 'scripts', 'aw-memory.mjs'),
    [
      "import { appendFileSync } from 'node:fs';",
      "appendFileSync(new URL('../aw-memory-calls.log', import.meta.url), process.argv.slice(2).join(' ') + '\\n');",
      "if (process.argv[2] === 'import' && process.argv[3] === 'claude-auto') { console.error('simulated import failure'); process.exit(1); }",
    ].join('\n') + '\n',
  );

  const res = spawnSync('bash', [join(repo, 'scripts', 'install-aw-unix.sh'), '--claude-auto-memory', 'off'], {
    cwd: home,
    encoding: 'utf8',
    env: { ...process.env, HOME: home, AW_HOME: home, CODEX_HOME: '', GEMINI_CONFIG_DIR: '' },
  });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  assert.match(res.stderr, /Warning: claude-auto import failed; keeping Claude auto-memory setting unchanged so you can retry\./);

  const settings = JSON.parse(await readFile(settingsPath, 'utf8'));
  assert.equal(settings.autoMemoryEnabled, undefined);
  assert.equal(settings.autoDreamEnabled, undefined);
  assert.equal(JSON.parse(await readFile(join(claudeDir, 'aw-added-settings.json'), 'utf8')).claudeAutoMemory, undefined);
  assert.equal(await fileExists(join(home, '.agents', 'bin', 'aw-memory')), true);
  assert.equal(await fileExists(join(home, '.agents', 'bin', 'aw-skills')), true);
  assert.equal(await fileExists(join(home, '.agents', 'bin', 'token-bench')), true);
});

test('installers and uninstallers wire global upkeep schedule and skip install on CI', unixOnly, async (t) => {
  const winInstall = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const winUninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');
  assert.match(winInstall, /\$env:MNEMA_HOME\s*=\s*\$awHome/);
  assert.match(winInstall, /if \(-not \$env:CI\)[\s\S]*?'schedule'\s+'install'\s+'--global'\s+'--json'/);
  assert.match(winInstall, /ConvertFrom-Json[\s\S]*?\.error/);
  assert.match(winUninstall, /\$env:MNEMA_HOME\s*=\s*\$awHome/);
  assert.match(winUninstall, /'schedule'\s+'uninstall'\s+'--global'/);

  const { repo, home } = await createInstallSandbox(t);
  const log = join(repo, 'aw-memory-calls.log');

  // With CI unset/empty, install calls schedule install --global --json, overrides any pre-set MNEMA_HOME, and prints status.
  await writeFile(
    join(repo, 'scripts', 'aw-memory.mjs'),
    [
      "import { appendFileSync } from 'node:fs';",
      "appendFileSync(new URL('../aw-memory-calls.log', import.meta.url), process.argv.slice(2).join(' ') + '\\n');",
      "if (process.argv[2] === 'schedule' && process.env.MNEMA_HOME !== process.env.AW_HOME) { console.error('MNEMA_HOME mismatch'); process.exit(1); }",
      "if (process.argv[2] === 'schedule' && process.argv.includes('--json')) console.log(JSON.stringify({ ok: true, scheduler: 'launchd', load: 'loaded' }));",
    ].join('\n') + '\n',
  );
  const normalInstall = spawnSync('bash', [join(repo, 'scripts', 'install-aw-unix.sh')], {
    cwd: home,
    encoding: 'utf8',
    env: { ...process.env, CI: '', HOME: home, AW_HOME: home, MNEMA_HOME: '/should/not/override', CODEX_HOME: '', GEMINI_CONFIG_DIR: '' },
  });
  assert.equal(normalInstall.status, 0, normalInstall.stderr);
  assert.match(normalInstall.stdout, /Global upkeep schedule: launchd \(loaded\)/);
  assert.match(await readFile(log, 'utf8'), /^schedule install --global --json$/m);

  // With CI=true, install skips schedule install --global --json.
  await writeFile(log, '');
  const ciInstall = spawnSync('bash', [join(repo, 'scripts', 'install-aw-unix.sh')], {
    cwd: home,
    encoding: 'utf8',
    env: { ...process.env, CI: 'true', HOME: home, AW_HOME: home, CODEX_HOME: '', GEMINI_CONFIG_DIR: '' },
  });
  assert.equal(ciInstall.status, 0, ciInstall.stderr);
  assert.doesNotMatch(await readFile(log, 'utf8'), /schedule install --global/);

  // Exit 0 with JSON error field warns on stderr and never prints ready.
  await writeFile(
    join(repo, 'scripts', 'aw-memory.mjs'),
    [
      "import { appendFileSync } from 'node:fs';",
      "appendFileSync(new URL('../aw-memory-calls.log', import.meta.url), process.argv.slice(2).join(' ') + '\\n');",
      "if (process.argv[2] === 'schedule' && process.argv.includes('--json')) console.log(JSON.stringify({ ok: true, error: 'launchctl failed' }));",
    ].join('\n') + '\n',
  );
  const jsonErrorInstall = spawnSync('bash', [join(repo, 'scripts', 'install-aw-unix.sh')], {
    cwd: home,
    encoding: 'utf8',
    env: { ...process.env, CI: '', HOME: home, AW_HOME: home, CODEX_HOME: '', GEMINI_CONFIG_DIR: '' },
  });
  assert.equal(jsonErrorInstall.status, 0, jsonErrorInstall.stderr);
  assert.match(jsonErrorInstall.stderr, /launchctl failed/);
  assert.match(jsonErrorInstall.stderr, /Warning: global upkeep schedule install reported an error/);
  assert.doesNotMatch(jsonErrorInstall.stdout, /Global upkeep schedule:/);

  // Exit 0 with invalid JSON warns on stderr and never prints ready.
  await writeFile(
    join(repo, 'scripts', 'aw-memory.mjs'),
    [
      "import { appendFileSync } from 'node:fs';",
      "appendFileSync(new URL('../aw-memory-calls.log', import.meta.url), process.argv.slice(2).join(' ') + '\\n');",
      "if (process.argv[2] === 'schedule' && process.argv.includes('--json')) console.log('not-json');",
    ].join('\n') + '\n',
  );
  const invalidJsonInstall = spawnSync('bash', [join(repo, 'scripts', 'install-aw-unix.sh')], {
    cwd: home,
    encoding: 'utf8',
    env: { ...process.env, CI: '', HOME: home, AW_HOME: home, CODEX_HOME: '', GEMINI_CONFIG_DIR: '' },
  });
  assert.equal(invalidJsonInstall.status, 0, invalidJsonInstall.stderr);
  assert.match(invalidJsonInstall.stderr, /Warning: global upkeep schedule install reported an error/);
  assert.doesNotMatch(invalidJsonInstall.stdout, /Global upkeep schedule:/);

  // Fail-open when schedule install/uninstall exits non-zero.
  await writeFile(
    join(repo, 'scripts', 'aw-memory.mjs'),
    [
      "import { appendFileSync } from 'node:fs';",
      "appendFileSync(new URL('../aw-memory-calls.log', import.meta.url), process.argv.slice(2).join(' ') + '\\n');",
      "if (process.argv[2] === 'schedule') { console.error('simulated scheduler error'); process.exit(1); }",
    ].join('\n') + '\n',
  );
  await writeFile(log, '');
  const failingInstall = spawnSync('bash', [join(repo, 'scripts', 'install-aw-unix.sh')], {
    cwd: home,
    encoding: 'utf8',
    env: { ...process.env, CI: '', HOME: home, AW_HOME: home, CODEX_HOME: '', GEMINI_CONFIG_DIR: '' },
  });
  assert.equal(failingInstall.status, 0, failingInstall.stderr);
  assert.match(failingInstall.stderr, /Warning: failed to install global upkeep schedule/);
  assert.doesNotMatch(failingInstall.stdout, /Global upkeep schedule:/);

  const failingUninstall = spawnSync('bash', [join(repo, 'scripts', 'uninstall-aw-unix.sh')], {
    cwd: home,
    encoding: 'utf8',
    env: { ...process.env, CI: '', HOME: home, AW_HOME: home, MNEMA_HOME: '/should/not/override', CODEX_HOME: '', GEMINI_CONFIG_DIR: '' },
  });
  assert.equal(failingUninstall.status, 0, failingUninstall.stderr);
  assert.match(await readFile(log, 'utf8'), /^schedule uninstall --global$/m);
});

test('aw-memory schedule install --global migrates legacy plists, prunes deleted projects, uses stableNodePath, is idempotent, and uninstall cleans up', { skip: process.platform !== 'darwin' ? 'macOS launchd global schedule E2E test' : false }, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-global-schedule-')));
  t.after(() => rm(root, { recursive: true, force: true }));

  const awHome = join(root, 'aw-home');
  const binDir = join(root, 'bin');
  const projOne = join(root, 'proj-one');
  const projTwo = join(root, 'proj-two');
  const deletedProj = join(root, 'deleted-proj');
  const scheduleDir = join(awHome, '.aw-memory', 'schedule');
  const launchAgentsDir = join(awHome, 'Library', 'LaunchAgents');
  await mkdir(binDir, { recursive: true });
  await mkdir(projOne, { recursive: true });
  await mkdir(projTwo, { recursive: true });
  await mkdir(scheduleDir, { recursive: true });
  await mkdir(launchAgentsDir, { recursive: true });

  const stateFile = join(root, 'launchctl-loaded.txt');
  const launchctlLog = join(root, 'launchctl-calls.log');
  const launchctlBin = join(binDir, 'launchctl');
  await writeFile(
    launchctlBin,
    `#!/bin/sh
set -eu
STATE=${JSON.stringify(stateFile)}
LOG=${JSON.stringify(launchctlLog)}
cmd="$1"
shift
echo "$cmd $*" >> "$LOG"
touch "$STATE"
case "$cmd" in
  print)
    label="\${1##*/}"
    grep -Fxq "$label" "$STATE" || exit 1
    printf 'path = %s\\n' "$AW_HOME/Library/LaunchAgents/$label.plist"
    ;;
  bootout)
    label="\${1##*/}"
    grep -Fxv "$label" "$STATE" > "$STATE.tmp" || true
    mv "$STATE.tmp" "$STATE"
    ;;
  bootstrap)
    plist="$2"
    label="$(basename "$plist" .plist)"
    grep -Fxq "$label" "$STATE" || echo "$label" >> "$STATE"
    ;;
  *)
    exit 1
    ;;
esac
`,
  );
  await chmod(launchctlBin, 0o755);

  const seededLabels = [];
  const legacyEntries = [];
  for (const projectPath of [projOne, projTwo, deletedProj]) {
    const id = createHash('sha256').update(resolve(projectPath)).digest('hex').slice(0, 12);
    const label = `com.aw-memory.upkeep.${id}`;
    const scriptPath = join(scheduleDir, `${id}.sh`);
    const plistPath = join(launchAgentsDir, `${label}.plist`);
    await writeFile(
      scriptPath,
      [
        '#!/bin/sh',
        `root='${projectPath}'`,
        "PATH='/opt/homebrew/Cellar/node/23.7.0/bin:/usr/bin:/bin'",
        "n='/opt/homebrew/Cellar/node/23.7.0/bin/node'",
        '',
      ].join('\n'),
    );
    await writeFile(
      plistPath,
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<plist version="1.0"><dict>',
        `<key>Label</key><string>${label}</string>`,
        '<key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/Cellar/node/23.7.0/bin:/usr/bin</string></dict>',
        '</dict></plist>',
        '',
      ].join('\n'),
    );
    seededLabels.push(label);
    legacyEntries.push({ id, label, scriptPath, plistPath });
  }
  await writeFile(stateFile, `${seededLabels.join('\n')}\n`);

  const env = { ...process.env, HOME: awHome, AW_HOME: awHome, PATH: `${binDir}:${process.env.PATH}` };
  delete env.MNEMA_HOME;

  const firstRun = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'aw-memory.mjs'), 'schedule', 'install', '--global'], {
    cwd: repoRoot,
    encoding: 'utf8',
    env,
  });
  assert.equal(firstRun.status, 0, firstRun.stderr || firstRun.stdout);

  const projectsDoc = JSON.parse(await readFile(join(awHome, '.aw-memory', 'projects.json'), 'utf8'));
  const registeredRoots = (projectsDoc.projects ?? []).map((entry) => (typeof entry === 'string' ? entry : entry.root)).sort();
  assert.deepEqual(registeredRoots, [resolve(projOne), resolve(projTwo)].sort());

  const callsAfterFirst = await readFile(launchctlLog, 'utf8');
  for (const legacy of legacyEntries) {
    assert.match(callsAfterFirst, new RegExp(`^bootout gui/\\d+/${legacy.label}$`, 'm'));
    assert.equal(await fileExists(legacy.plistPath), false, `${legacy.plistPath} should be removed`);
    assert.equal(await fileExists(legacy.scriptPath), false, `${legacy.scriptPath} should be removed`);
  }

  const globalPlist = join(launchAgentsDir, 'com.aw-memory.upkeep.plist');
  const globalScript = join(scheduleDir, 'upkeep.sh');
  assert.equal(await fileExists(globalPlist), true);
  assert.equal(await fileExists(globalScript), true);

  const expectedNode = stableNodePath(process.execPath);
  const scriptContents = await readFile(globalScript, 'utf8');
  const plistContents = await readFile(globalPlist, 'utf8');
  assert.doesNotMatch(scriptContents, /23\.7\.0/);
  assert.doesNotMatch(plistContents, /23\.7\.0/);
  assert.doesNotMatch(scriptContents, /AW_HOME=/);
  assert.doesNotMatch(scriptContents, /MNEMA_HOME=/);
  assert.ok(scriptContents.includes(expectedNode), `upkeep.sh should use stableNodePath (${expectedNode})`);
  assert.match(callsAfterFirst, new RegExp(`^bootstrap gui/\\d+ ${globalPlist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));

  // Plain `aw-memory schedule status` without AW_HOME/MNEMA_HOME (normal user shell after install-aw-unix.sh) matches upkeep.sh.
  const plainEnv = { ...process.env, HOME: awHome, PATH: `${binDir}:${process.env.PATH}` };
  delete plainEnv.AW_HOME;
  delete plainEnv.MNEMA_HOME;
  const plainStatus = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'aw-memory.mjs'), 'schedule', 'status', '--global', '--json'], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: plainEnv,
  });
  assert.equal(plainStatus.status, 0, plainStatus.stderr);
  const plainJson = JSON.parse(plainStatus.stdout);
  assert.equal(plainJson.script.installed, true);
  assert.equal(plainJson.script.current, true);

  // Second run must be idempotent.
  await writeFile(launchctlLog, '');
  const secondRun = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'aw-memory.mjs'), 'schedule', 'install', '--global'], {
    cwd: repoRoot,
    encoding: 'utf8',
    env,
  });
  assert.equal(secondRun.status, 0, secondRun.stderr || secondRun.stdout);
  assert.match(secondRun.stdout, /unchanged/);
  assert.match(secondRun.stdout, /already loaded/);
  const callsAfterSecond = await readFile(launchctlLog, 'utf8');
  assert.doesNotMatch(callsAfterSecond, /^(bootstrap|bootout) /m);

  // Uninstall unloads and removes the global plist and upkeep.sh.
  const uninstallRun = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'aw-memory.mjs'), 'schedule', 'uninstall', '--global'], {
    cwd: repoRoot,
    encoding: 'utf8',
    env,
  });
  assert.equal(uninstallRun.status, 0, uninstallRun.stderr || uninstallRun.stdout);
  const callsAfterUninstall = await readFile(launchctlLog, 'utf8');
  assert.match(callsAfterUninstall, /^bootout gui\/\d+\/com\.aw-memory\.upkeep$/m);
  assert.equal(await fileExists(globalPlist), false);
  assert.equal(await fileExists(globalScript), false);
});

test('unix installer prunes old .aw-backup-* entries to the 3 newest per target and ignores mtime for ISO stamps', unixOnly, async (t) => {
  const { home, run } = await createInstallSandbox(t);
  const claudeDir = join(home, '.claude');
  await mkdir(claudeDir, { recursive: true });
  await writeFile(join(claudeDir, 'CLAUDE.md'), 'user instructions\n');

  const isoBasicStamps = [
    '20260101T000000Z',
    '20260201T000000Z',
    '20260301T000000Z',
    '20260401T000000Z',
    '20260501T000000Z',
  ];
  for (let i = 0; i < isoBasicStamps.length; i++) {
    const filePath = join(claudeDir, `CLAUDE.md.aw-backup-${isoBasicStamps[i]}`);
    await writeFile(filePath, `backup-${i}\n`);
    // Invert mtimes so oldest ISO stamp has newest mtime (proving mv-preserved mtimes are ignored).
    const invertedTime = new Date(Date.UTC(2026, 0, 10 - i));
    await utimes(filePath, invertedTime, invertedTime);
  }

  const isoExtStamps = [
    '2026-01-01T00-00-00-000Z',
    '2026-02-01T00-00-00-000Z',
    '2026-03-01T00-00-00-000Z',
    '2026-04-01T00-00-00-000Z',
    '2026-05-01T00-00-00-000Z',
  ];
  for (const stamp of isoExtStamps) {
    await writeFile(join(claudeDir, `settings.json.aw-backup-${stamp}`), '{}\n');
  }

  const firstOutput = run('install-aw-unix.sh');
  assert.match(firstOutput, /Pruned \d+ old backup\(s\) \(keeping at most 3 per target\)/);

  const claudeEntries = (await readdir(claudeDir)).sort();
  const claudeMdBackups = claudeEntries.filter((name) => name.startsWith('CLAUDE.md.aw-backup-'));
  assert.equal(claudeMdBackups.length, 3, `expected 3 CLAUDE.md backups, got ${claudeMdBackups.join(', ')}`);
  assert.ok(claudeMdBackups.includes('CLAUDE.md.aw-backup-20260401T000000Z'));
  assert.ok(claudeMdBackups.includes('CLAUDE.md.aw-backup-20260501T000000Z'));
  assert.ok(claudeMdBackups.some((name) => !isoBasicStamps.some((s) => name.endsWith(s))));

  const settingsBackups = claudeEntries.filter((name) => name.startsWith('settings.json.aw-backup-'));
  assert.deepEqual(settingsBackups, [
    'settings.json.aw-backup-2026-03-01T00-00-00-000Z',
    'settings.json.aw-backup-2026-04-01T00-00-00-000Z',
    'settings.json.aw-backup-2026-05-01T00-00-00-000Z',
  ]);

  const rerunOutput = run('install-aw-unix.sh');
  assert.doesNotMatch(rerunOutput, /Pruned /);
  assert.doesNotMatch(rerunOutput, /Backed up/);
  assert.doesNotMatch(rerunOutput, /existing path\(s\) aside/);
});

test('PRUNE_BACKUPS_JS handles mixed formats, collision counters, mtime fallback, dirs/symlinks, prefixes, and non-aw-backup files', async (t) => {
  const unixInstall = await readFile(join(repoRoot, 'scripts', 'install-aw-unix.sh'), 'utf8');
  const pruneJs = extractScriptBlock(unixInstall, "<<'PRUNE_BACKUPS_JS'", '\nPRUNE_BACKUPS_JS');

  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-prune-backups-')));
  t.after(() => rm(root, { recursive: true, force: true }));

  const dir = join(root, 'managed');
  const outsideDir = join(root, 'outside-target');
  await mkdir(dir, { recursive: true });
  await mkdir(outsideDir, { recursive: true });
  await writeFile(join(outsideDir, 'keep.txt'), 'must not be deleted\n');

  // 1. Mixed ISO basic + ISO extended + numeric collision counters
  for (const suffix of [
    '20260101T000000Z',
    '20260101T000000Z-1',
    '20260101T000000Z-2',
    '20260101T000000Z-10',
    '2026-01-01T00-00-00-500Z',
  ]) {
    await writeFile(join(dir, `mixed.aw-backup-${suffix}`), suffix);
  }

  // 2. Non-ISO suffixes fall back to mtimeMs descending
  const mtimeEntries = [
    ['alpha', 1000],
    ['beta', 4000],
    ['gamma', 2000],
    ['delta', 3000],
  ];
  for (const [suffix, sec] of mtimeEntries) {
    const p = join(dir, `custom.aw-backup-${suffix}`);
    await writeFile(p, suffix);
    const d = new Date(sec * 1000);
    await utimes(p, d, d);
  }

  // 3. Directory and symlink backups (oldest symlink must be unlinked without touching target)
  await symlink(outsideDir, join(dir, 'skills.aw-backup-20260101T000000Z'));
  await mkdir(join(dir, 'skills.aw-backup-20260102T000000Z', 'nested'), { recursive: true });
  await writeFile(join(dir, 'skills.aw-backup-20260102T000000Z', 'nested', 'file.txt'), 'old dir\n');
  await mkdir(join(dir, 'skills.aw-backup-20260103T000000Z'), { recursive: true });
  await writeFile(join(dir, 'skills.aw-backup-20260104T000000Z'), 'file\n');
  await symlink(outsideDir, join(dir, 'skills.aw-backup-20260105T000000Z'));

  // 4. Non-.aw-backup- files and empty-prefix .aw-backup-* must be untouched
  const untouchedFiles = [
    'CLAUDE.md.bak',
    'settings.json.backup',
    'custom.bak',
    'CLAUDE.md.aw-install-abc123',
    '.aw-backup-20260101T000000Z',
    '.aw-backup-20260102T000000Z',
    '.aw-backup-20260103T000000Z',
    '.aw-backup-20260104T000000Z',
  ];
  for (const name of untouchedFiles) {
    await writeFile(join(dir, name), 'keep\n');
  }

  // 5. Independent target prefixes (4 each -> 3 kept per prefix)
  const prefixes = ['CLAUDE.md', 'CLAUDE.md.local', 'settings.json', 'hooks.json'];
  for (const prefix of prefixes) {
    for (let day = 1; day <= 4; day++) {
      await writeFile(join(dir, `${prefix}.aw-backup-2026010${day}T000000Z`), `${prefix}-${day}`);
    }
  }

  // Test --target mode first on CLAUDE.md only (leaves CLAUDE.md.local and others untouched).
  const targetRes = spawnSync(process.execPath, ['-', '--target', join(dir, 'CLAUDE.md')], {
    input: pruneJs,
    encoding: 'utf8',
  });
  assert.equal(targetRes.status, 0, targetRes.stderr);
  assert.match(targetRes.stdout, /Pruned 1 old backup\(s\) \(keeping at most 3 per target\)/);

  let entries = (await readdir(dir)).sort();
  assert.deepEqual(
    entries.filter((n) => n.startsWith('CLAUDE.md.aw-backup-')),
    [
      'CLAUDE.md.aw-backup-20260102T000000Z',
      'CLAUDE.md.aw-backup-20260103T000000Z',
      'CLAUDE.md.aw-backup-20260104T000000Z',
    ],
  );
  assert.equal(entries.filter((n) => n.startsWith('CLAUDE.md.local.aw-backup-')).length, 4);

  // Test --dirs mode on the whole directory (and a directory with spaces in its path).
  const spaceDir = join(root, 'dir with spaces');
  await mkdir(spaceDir, { recursive: true });
  for (let day = 1; day <= 4; day++) {
    await writeFile(join(spaceDir, `notes.aw-backup-2026010${day}T000000Z`), `note-${day}\n`);
  }

  const dirsRes = spawnSync(process.execPath, ['-', '--dirs', dir, spaceDir], {
    input: pruneJs,
    encoding: 'utf8',
  });
  assert.equal(dirsRes.status, 0, dirsRes.stderr);
  assert.match(dirsRes.stdout, /Pruned 9 old backup\(s\) \(keeping at most 3 per target\)/);

  assert.deepEqual((await readdir(spaceDir)).sort(), [
    'notes.aw-backup-20260102T000000Z',
    'notes.aw-backup-20260103T000000Z',
    'notes.aw-backup-20260104T000000Z',
  ]);

  entries = (await readdir(dir)).sort();
  assert.deepEqual(entries.filter((n) => n.startsWith('mixed.aw-backup-')), [
    'mixed.aw-backup-2026-01-01T00-00-00-500Z',
    'mixed.aw-backup-20260101T000000Z-10',
    'mixed.aw-backup-20260101T000000Z-2',
  ]);
  assert.deepEqual(entries.filter((n) => n.startsWith('custom.aw-backup-')), [
    'custom.aw-backup-beta',
    'custom.aw-backup-delta',
    'custom.aw-backup-gamma',
  ]);
  assert.deepEqual(entries.filter((n) => n.startsWith('skills.aw-backup-')), [
    'skills.aw-backup-20260103T000000Z',
    'skills.aw-backup-20260104T000000Z',
    'skills.aw-backup-20260105T000000Z',
  ]);
  assert.equal(await readFile(join(outsideDir, 'keep.txt'), 'utf8'), 'must not be deleted\n');
  for (const name of untouchedFiles) {
    assert.ok(entries.includes(name), `${name} should remain untouched`);
  }
  for (const prefix of prefixes) {
    assert.deepEqual(
      entries.filter((n) => n.startsWith(`${prefix}.aw-backup-`)),
      [
        `${prefix}.aw-backup-20260102T000000Z`,
        `${prefix}.aw-backup-20260103T000000Z`,
        `${prefix}.aw-backup-20260104T000000Z`,
      ],
    );
  }
});

test('Windows installer embeds the exact same PRUNE_BACKUPS_JS block as Unix and wires backup pruning', async () => {
  const unixInstall = await readFile(join(repoRoot, 'scripts', 'install-aw-unix.sh'), 'utf8');
  const winInstall = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');

  const unixPruneJs = extractScriptBlock(unixInstall, "<<'PRUNE_BACKUPS_JS'", '\nPRUNE_BACKUPS_JS');
  const winPruneJs = extractScriptBlock(winInstall, "$pruneBackupsJs = @'", "\n'@");
  assert.equal(winPruneJs, unixPruneJs);
  assert.match(winInstall, /\$pruneBackupsJs \| & node - @Arguments/);
  assert.match(winInstall, /function Backup-ExistingPath[\s\S]*?Remove-OldBackups -TargetPath \$TargetPath/);
  assert.match(winInstall, /function Backup-ExistingPath[\s\S]*?Get-ChildItem -LiteralPath[\s\S]*?StartsWith/);
  assert.match(winInstall, /Invoke-ManagedBackupPrune/);
});

test('unix backup_path assigns monotonic suffixes on 5 same-second replacements so the 5th backup survives pruning (with spaces in path)', unixOnly, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-same-second-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'dir with spaces');
  await mkdir(dir, { recursive: true });

  const unixInstall = await readFile(join(repoRoot, 'scripts', 'install-aw-unix.sh'), 'utf8');
  const start = unixInstall.indexOf('prune_backups() {');
  const end = unixInstall.indexOf('\n# Links target_path to source_path.', start);
  assert.ok(start !== -1 && end !== -1, 'backup_path functions in install-aw-unix.sh');
  const funcs = unixInstall.slice(start, end);

  const scriptPath = join(root, 'run-backups.sh');
  const target = join(dir, 'CLAUDE.md');
  await writeFile(
    scriptPath,
    `#!/usr/bin/env bash
set -euo pipefail
BACKUP_STAMP="20261213T120000Z"
BACKUP_COUNT=0
${funcs}
for i in 1 2 3 4 5; do
  printf 'run-%s\\n' "$i" > "$1"
  backup_path "$1"
done
`,
  );

  const res = spawnSync('bash', [scriptPath, target], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr || res.stdout);

  const remaining = (await readdir(dir)).sort();
  assert.deepEqual(remaining, [
    'CLAUDE.md.aw-backup-20261213T120000Z-2',
    'CLAUDE.md.aw-backup-20261213T120000Z-3',
    'CLAUDE.md.aw-backup-20261213T120000Z-4',
  ]);
  assert.equal(await readFile(join(dir, 'CLAUDE.md.aw-backup-20261213T120000Z-2'), 'utf8'), 'run-3\n');
  assert.equal(await readFile(join(dir, 'CLAUDE.md.aw-backup-20261213T120000Z-3'), 'utf8'), 'run-4\n');
  assert.equal(await readFile(join(dir, 'CLAUDE.md.aw-backup-20261213T120000Z-4'), 'utf8'), 'run-5\n');
});

test('pwsh executes Windows pruneBackups JS block identically when pwsh is available', { skip: hasPwsh ? false : 'pwsh is not installed' }, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-pwsh-prune-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, '.claude');
  await mkdir(dir, { recursive: true });
  for (let day = 1; day <= 5; day++) {
    await writeFile(join(dir, `settings.json.aw-backup-2026010${day}T000000Z`), `${day}\n`);
  }

  const winInstall = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const pruneJs = extractScriptBlock(winInstall, "$pruneBackupsJs = @'", "\n'@");
  const psScript = `
$pruneBackupsJs = @'
${pruneJs}
'@
$Arguments = @('--dirs', '${dir.replaceAll("'", "''")}')
$pruneBackupsJs | & node - @Arguments
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
`;
  const res = spawnSync('pwsh', ['-NoProfile', '-Command', psScript], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /Pruned 2 old backup\(s\) \(keeping at most 3 per target\)/);
  assert.deepEqual((await readdir(dir)).sort(), [
    'settings.json.aw-backup-20260103T000000Z',
    'settings.json.aw-backup-20260104T000000Z',
    'settings.json.aw-backup-20260105T000000Z',
  ]);
});

test('install-aw-unix.sh E2E idempotently migrates Cellar Node in Antigravity aw-skill-nudge while preserving sibling keys, Codex roles/hooks, and Antigravity parity', unixOnly, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-unix-e2e-')));
  t.after(() => rm(root, { recursive: true, force: true }));

  const repoCopy = join(root, 'repo');
  const home = join(root, 'home');
  const stableBinDir = join(root, 'stable-bin');
  await mkdir(repoCopy, { recursive: true });
  await mkdir(home, { recursive: true });
  await mkdir(stableBinDir, { recursive: true });

  const stableNode = join(stableBinDir, 'node');
  await symlink(process.execPath, stableNode);

  // Copy real workspace sources into an isolated repoCopy without .git so
  // install-aw-unix.sh runs real sync/hooks scripts without mutating the source checkout.
  const noGitFilter = (src) => !src.endsWith(`${sep}.git`) && !src.includes(`${sep}.git${sep}`);
  for (const rel of ['scripts', '.aw_registry', '.aw_rules']) {
    await cp(join(repoRoot, rel), join(repoCopy, rel), { recursive: true, filter: noGitFilter });
  }
  await mkdir(join(repoCopy, 'packages'), { recursive: true });
  await cp(join(repoRoot, 'packages', 'mnema'), join(repoCopy, 'packages', 'mnema'), { recursive: true, filter: noGitFilter });

  const env = {
    AW_VM_GUARD: 'on', // these tests install the guard into a sandbox home that has no VM folders
    ...process.env,
    HOME: home,
    AW_HOME: home,
    CODEX_HOME: '',
    GEMINI_CONFIG_DIR: '',
    OPENCODE_CONFIG_DIR: '',
    AW_OPENCODE_CONFIG_DIR: '',
    MNEMA_OPENCODE_CONFIG_DIR: '',
    XDG_CONFIG_HOME: '',
    CI: 'true',
    PATH: `${stableBinDir}:/usr/bin:/bin`,
  };
  for (const key of Object.keys(env)) {
    if (/^(AW_MEMORY_|AW_USER_SETTINGS|MNEMA_)/.test(key)) delete env[key];
  }
  const expectedNode = stableHookNodePath({ env });
  assert.equal(expectedNode, stableNode);

  const geminiDir = join(home, '.gemini', 'config');
  const codexDir = join(home, '.codex');
  await mkdir(geminiDir, { recursive: true });
  await mkdir(codexDir, { recursive: true });

  // Seed broken Cellar Node path in ~/.gemini/config/hooks.json aw-skill-nudge + sibling user keys.
  const brokenCellar = '/opt/homebrew/Cellar/node/23.7.0/bin/node';
  const brokenNudgeCmd = antigravityNudgeCommand(join(repoCopy, 'scripts', 'skill-nudge-hook.mjs'), {
    platform: 'darwin',
    runtime: brokenCellar,
  });
  const initialGeminiHooks = mergeAntigravityNudgeHook(
    {
      'user-custom': { PostInvocation: [{ type: 'command', command: 'echo keep-user-agy', timeout: 5 }] },
    },
    brokenNudgeCmd,
  );
  await writeFile(join(geminiDir, 'hooks.json'), `${JSON.stringify(initialGeminiHooks, null, 2)}\n`, 'utf8');
  await writeFile(join(geminiDir, 'skills.json'), `${JSON.stringify({ entries: [{ path: '/tmp/user-custom-skills' }] }, null, 2)}\n`, 'utf8');

  const initialCodexHooks = {
    hooks: {
      Stop: [{ hooks: [{ type: 'command', command: 'echo keep-user-codex', timeout: 5 }] }],
    },
  };
  await writeFile(join(codexDir, 'hooks.json'), `${JSON.stringify(initialCodexHooks, null, 2)}\n`, 'utf8');

  const runInstaller = () => spawnSync('bash', [join(repoCopy, 'scripts', 'install-aw-unix.sh')], {
    cwd: home,
    encoding: 'utf8',
    env,
    timeout: 60_000,
  });

  const first = runInstaller();
  assert.equal(first.status, 0, first.stderr || first.stdout);

  // 1. ~/.gemini/config/hooks.json migrated aw-skill-nudge away from Cellar Node to stableNodePath() and kept sibling user keys.
  const geminiHooksAfter = JSON.parse(await readFile(join(geminiDir, 'hooks.json'), 'utf8'));
  assert.deepEqual(geminiHooksAfter['user-custom'], initialGeminiHooks['user-custom']);
  const nudgeCmds = [
    geminiHooksAfter['aw-skill-nudge'].PostToolUse[0].hooks[0].command,
    geminiHooksAfter['aw-skill-nudge'].PostInvocation[0].command,
  ];
  for (const cmd of nudgeCmds) {
    assert.doesNotMatch(cmd, /\/Cellar\/node\//);
    assert.equal(cmd.split(expectedNode).length - 1, 2, `expected 2 occurrences of ${expectedNode} in ${cmd}`);
  }
  assert.ok(geminiHooksAfter['aw-memory']?.SessionStart, 'Antigravity aw-memory hooks installed');
  assert.ok(geminiHooksAfter['aw-health']?.SessionStart, 'Antigravity aw-health hook installed');

  // 2. Antigravity global files, agents, rules, references, and skills.json parity.
  assert.equal(await readlink(join(geminiDir, 'AGENTS.md')), join(repoCopy, '.agents', 'global', 'GEMINI.md'));
  assert.equal(await readlink(join(geminiDir, 'references')), join(repoCopy, '.agents', 'references'));
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    assert.equal(
      await readlink(join(geminiDir, 'agents', `${role}.md`)),
      join(repoCopy, '.agents', 'agents', `${role}.md`),
    );
  }
  const geminiRules = await readdir(join(geminiDir, 'rules'));
  assert.ok(geminiRules.some((name) => /^aw-.*\.md$/.test(name)), 'expected aw-*.md Antigravity rule symlinks');
  for (const ruleName of geminiRules.filter((name) => /^aw-.*\.md$/.test(name))) {
    assert.equal(
      await readlink(join(geminiDir, 'rules', ruleName)),
      join(repoCopy, '.agents', 'antigravity-rules', ruleName),
    );
  }
  const skillsJson = JSON.parse(await readFile(join(geminiDir, 'skills.json'), 'utf8'));
  assert.ok(skillsJson.entries.some((entry) => entry.path === '/tmp/user-custom-skills'));
  assert.ok(skillsJson.entries.some((entry) => entry.path === join(repoCopy, '.agents', 'skills')));

  // 3. Codex role copies, AGENTS.md, and hooks.json parity.
  assert.equal(await readlink(join(codexDir, 'AGENTS.md')), join(repoCopy, '.agents', 'global', 'AGENTS.md'));
  const roleInodes = {};
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    const dest = join(codexDir, 'agents', `${role}.toml`);
    const st = await lstat(dest);
    assert.equal(st.isSymbolicLink(), false, `${role}.toml must be a regular copy`);
    assert.equal(st.isFile(), true);
    assert.equal(await readFile(dest, 'utf8'), await readFile(join(repoCopy, '.agents', 'codex-agents', `${role}.toml`), 'utf8'));
    roleInodes[role] = st.ino;
  }
  const codexHooksAfter = JSON.parse(await readFile(join(codexDir, 'hooks.json'), 'utf8'));
  assert.ok(
    codexHooksAfter.hooks.Stop.some((g) => g.hooks?.some((h) => h.command === 'echo keep-user-codex')),
    'Codex sibling user hook preserved',
  );
  assert.ok(
    codexHooksAfter.hooks.SessionStart.some((g) => g.hooks?.some((h) => h.command.includes('hook session-start --codex-user') && h.command.includes(expectedNode))),
    'Codex user memory hook uses stableNodePath()',
  );

  // 4. Re-running install-aw-unix.sh is idempotent (byte-stable hooks/skills JSON, unchanged role inodes, no new backups).
  const geminiHooksBytes = await readFile(join(geminiDir, 'hooks.json'), 'utf8');
  const geminiSkillsBytes = await readFile(join(geminiDir, 'skills.json'), 'utf8');
  const codexHooksBytes = await readFile(join(codexDir, 'hooks.json'), 'utf8');
  const geminiBackupsBefore = (await readdir(geminiDir)).filter((n) => n.includes('.aw-backup-'));
  const codexBackupsBefore = (await readdir(codexDir)).filter((n) => n.includes('.aw-backup-'));

  const second = runInstaller();
  assert.equal(second.status, 0, second.stderr || second.stdout);
  assert.equal(await readFile(join(geminiDir, 'hooks.json'), 'utf8'), geminiHooksBytes);
  assert.equal(await readFile(join(geminiDir, 'skills.json'), 'utf8'), geminiSkillsBytes);
  assert.equal(await readFile(join(codexDir, 'hooks.json'), 'utf8'), codexHooksBytes);
  assert.deepEqual((await readdir(geminiDir)).filter((n) => n.includes('.aw-backup-')), geminiBackupsBefore);
  assert.deepEqual((await readdir(codexDir)).filter((n) => n.includes('.aw-backup-')), codexBackupsBefore);
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    assert.equal((await lstat(join(codexDir, 'agents', `${role}.toml`))).ino, roleInodes[role]);
  }
});

test('install-aw-unix.sh and uninstall-aw-unix.sh E2E manage Cursor memory + RTK hooks, migrate legacy beforeShellExecution, and preserve third-party hooks', unixOnly, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-cursor-e2e-')));
  t.after(() => rm(root, { recursive: true, force: true }));

  const repoCopy = join(root, 'repo');
  const home = join(root, 'home');
  const stableBinDir = join(root, 'stable-bin');
  await mkdir(repoCopy, { recursive: true });
  await mkdir(home, { recursive: true });
  await mkdir(stableBinDir, { recursive: true });

  const stableNode = join(stableBinDir, 'node');
  await symlink(process.execPath, stableNode);
  const stubRtk = join(stableBinDir, 'rtk');
  await writeFile(stubRtk, '#!/bin/sh\nprintf \'{"continue":true,"permission":"allow"}\\n\'\n', { mode: 0o755 });

  const noGitFilter = (src) => !src.endsWith(`${sep}.git`) && !src.includes(`${sep}.git${sep}`);
  for (const rel of ['scripts', '.aw_registry', '.aw_rules']) {
    await cp(join(repoRoot, rel), join(repoCopy, rel), { recursive: true, filter: noGitFilter });
  }
  await mkdir(join(repoCopy, 'packages'), { recursive: true });
  await cp(join(repoRoot, 'packages', 'mnema'), join(repoCopy, 'packages', 'mnema'), { recursive: true, filter: noGitFilter });

  const env = {
    AW_VM_GUARD: 'on', // these tests install the guard into a sandbox home that has no VM folders
    ...process.env,
    HOME: home,
    AW_HOME: home,
    CODEX_HOME: '',
    GEMINI_CONFIG_DIR: '',
    OPENCODE_CONFIG_DIR: '',
    AW_OPENCODE_CONFIG_DIR: '',
    MNEMA_OPENCODE_CONFIG_DIR: '',
    XDG_CONFIG_HOME: '',
    CI: 'true',
    PATH: `${stableBinDir}:/usr/bin:/bin`,
  };
  for (const key of Object.keys(env)) {
    if (/^(AW_MEMORY_|AW_USER_SETTINGS|CURSOR_HOOKS_PATH|MNEMA_)/.test(key)) delete env[key];
  }

  const cursorDir = join(home, '.cursor');
  const cursorHooksPath = join(cursorDir, 'hooks.json');
  await mkdir(cursorDir, { recursive: true });
  const initialCursorHooks = {
    version: 1,
    hooks: {
      beforeShellExecution: [
        { command: 'AW_MEMORY_BIN=old hook pre-tool-use --cursor-user # AW_CURSOR_USER_MEMORY_HOOK', timeout: 10 },
        { command: 'echo keep-user-legacy-shell', timeout: 5 },
      ],
      preToolUse: [
        { matcher: 'Read', command: 'echo keep-user-pretool', timeout: 5 },
      ],
    },
  };
  await writeFile(cursorHooksPath, `${JSON.stringify(initialCursorHooks, null, 2)}\n`, 'utf8');

  const runScript = (name) => spawnSync('bash', [join(repoCopy, 'scripts', name)], {
    cwd: home,
    encoding: 'utf8',
    env,
    timeout: 60_000,
  });

  const first = runScript('install-aw-unix.sh');
  assert.equal(first.status, 0, first.stderr || first.stdout);

  const hooksAfterInstall = JSON.parse(await readFile(cursorHooksPath, 'utf8'));
  assert.deepEqual(
    hooksAfterInstall.hooks.beforeShellExecution,
    [{ command: 'echo keep-user-legacy-shell', timeout: 5 }],
    'legacy AW beforeShellExecution hook removed while third-party hook preserved',
  );
  assert.equal(hooksAfterInstall.hooks.sessionStart?.some((h) => h.command.includes('hook session-start --cursor-user')), true);
  assert.equal(hooksAfterInstall.hooks.beforeSubmitPrompt?.some((h) => h.command.includes('hook user-prompt-submit --cursor-user')), true);
  assert.equal(
    hooksAfterInstall.hooks.preToolUse?.some((h) => h.matcher === 'Shell|Write|Edit|StrReplace|MultiEdit|EditNotebook|Read|Grep|Glob|Delete|ApplyPatch|apply_patch' && h.command.includes('hook pre-tool-use --cursor-user')),
    true,
  );
  assert.equal(hooksAfterInstall.hooks.preCompact?.some((h) => h.command.includes('hook pre-compact --cursor-user')), true);
  assert.equal(hooksAfterInstall.hooks.stop?.some((h) => h.command.includes('hook stop --cursor-user')), true);
  assert.equal(
    hooksAfterInstall.hooks.preToolUse?.some((h) => h.matcher === 'Shell' && h.command.includes('rtk hook cursor')),
    true,
    'Cursor RTK preToolUse hook installed with Shell matcher',
  );
  assert.equal(
    hooksAfterInstall.hooks.preToolUse?.some((h) => h.matcher === 'Read' && h.command === 'echo keep-user-pretool'),
    true,
    'third-party preToolUse hook preserved',
  );

  assert.equal(await readlink(join(cursorDir, 'skills')), join(repoCopy, '.agents', 'skills'));
  assert.equal(await readlink(join(cursorDir, 'references')), join(repoCopy, '.agents', 'references'));
  for (const absent of ['mcp.json', 'AGENTS.md', 'rules']) {
    await assert.rejects(lstat(join(cursorDir, absent)), { code: 'ENOENT' }, `~/.cursor/${absent} must not be created`);
  }

  // Re-run is idempotent (byte-stable hooks.json, no extra backups).
  const cursorHooksBytes = await readFile(cursorHooksPath, 'utf8');
  const cursorBackupsBefore = (await readdir(cursorDir)).filter((n) => n.includes('.aw-backup-'));
  const second = runScript('install-aw-unix.sh');
  assert.equal(second.status, 0, second.stderr || second.stdout);
  assert.equal(await readFile(cursorHooksPath, 'utf8'), cursorHooksBytes);
  assert.deepEqual((await readdir(cursorDir)).filter((n) => n.includes('.aw-backup-')), cursorBackupsBefore);

  // Uninstall cleanly removes AW Cursor memory + RTK hooks while keeping third-party hooks.
  const uninstall = runScript('uninstall-aw-unix.sh');
  assert.equal(uninstall.status, 0, uninstall.stderr || uninstall.stdout);

  const hooksAfterUninstall = JSON.parse(await readFile(cursorHooksPath, 'utf8'));
  assert.deepEqual(hooksAfterUninstall, {
    version: 1,
    hooks: {
      beforeShellExecution: [{ command: 'echo keep-user-legacy-shell', timeout: 5 }],
      preToolUse: [{ matcher: 'Read', command: 'echo keep-user-pretool', timeout: 5 }],
    },
  });
  await assert.rejects(lstat(join(cursorDir, 'skills')), { code: 'ENOENT' });
  await assert.rejects(lstat(join(cursorDir, 'references')), { code: 'ENOENT' });
});

test('vscode-jsonc defaultVscodeUserDir resolves platform defaults and AW_VSCODE_USER_DIR override', () => {
  assert.equal(
    defaultVscodeUserDir({ platform: 'darwin', env: { AW_VSCODE_USER_DIR: '/tmp/custom-vscode' }, home: '/Users/alice' }),
    resolve('/tmp/custom-vscode'),
  );
  assert.equal(
    defaultVscodeUserDir({ platform: 'darwin', env: {}, home: '/Users/alice' }),
    join('/Users/alice', 'Library', 'Application Support', 'Code', 'User'),
  );
  assert.equal(
    defaultVscodeUserDir({ platform: 'win32', env: { APPDATA: 'C:\\Users\\alice\\AppData\\Roaming' }, home: 'C:\\Users\\alice' }),
    join('C:\\Users\\alice\\AppData\\Roaming', 'Code', 'User'),
  );
  assert.equal(
    defaultVscodeUserDir({ platform: 'win32', env: {}, home: 'C:\\Users\\alice' }),
    join('C:\\Users\\alice', 'AppData', 'Roaming', 'Code', 'User'),
  );
  assert.equal(
    defaultVscodeUserDir({ platform: 'linux', env: { XDG_CONFIG_HOME: '/home/alice/.xdg' }, home: '/home/alice' }),
    join('/home/alice/.xdg', 'Code', 'User'),
  );
  assert.equal(
    defaultVscodeUserDir({ platform: 'linux', env: {}, home: '/home/alice' }),
    join('/home/alice', '.config', 'Code', 'User'),
  );
  assert.equal(
    defaultVscodeUserDir({
      platform: 'linux',
      env: { HOME: '/home/alice', AW_HOME: '/tmp/aw-home', XDG_CONFIG_HOME: '/home/alice/.xdg' },
    }),
    join('/tmp/aw-home', '.config', 'Code', 'User'),
  );
  assert.equal(
    defaultVscodeUserDir({
      platform: 'win32',
      env: { USERPROFILE: 'C:\\Users\\alice', AW_HOME: 'C:\\Temp\\aw-home', APPDATA: 'C:\\Users\\alice\\AppData\\Roaming' },
    }),
    join('C:\\Temp\\aw-home', 'AppData', 'Roaming', 'Code', 'User'),
  );
});

test('vscode-jsonc parseJsoncObject parses comments/trailing commas, keeps string markers intact, and rejects invalid inputs', () => {
  const parsed = parseJsoncObject(`{
    // line comment
    "url": "https://example.com/a/*keep*/b//still-string",
    /* block
       comment */
    "arr": [1, 2, /* trailing */ ],
    "nested": { "k": "v", },
  }`);
  assert.deepEqual(parsed, {
    url: 'https://example.com/a/*keep*/b//still-string',
    arr: [1, 2],
    nested: { k: 'v' },
  });

  assert.throws(() => parseJsoncObject('{"unclosed": 1 /* nope'));
  assert.throws(() => parseJsoncObject('{"bad": 1,,}'));
  assert.throws(() => parseJsoncObject('["not", "an", "object"]'));
  assert.throws(() => parseJsoncObject('"just a string"'));
});

test('vscode-jsonc preserves comments, trailing commas, existing true/false, corrupt JSONC, and uninstalls symmetrically', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-vscode-jsonc-')));
  t.after(() => rm(root, { recursive: true, force: true }));

  // 1. JSONC with //, /* */, inline comments, and no trailing comma -> install + uninstall byte-restores original.
  const dir1 = join(root, 'case1');
  await mkdir(dir1, { recursive: true });
  const settings1 = join(dir1, 'settings.json');
  const added1 = join(dir1, 'aw-added-settings.json');
  const original1 = [
    '{',
    '  // Editor settings',
    '  "editor.fontSize": 14, // keep inline comment',
    '  /* block comment */',
    '  "editor.tabSize": 2 // last inline comment',
    '}',
    '',
  ].join('\n');
  await writeFile(settings1, original1, 'utf8');
  await writeFile(added1, `${JSON.stringify({ skillOverrides: { keepMe: true } }, null, 2)}\n`, 'utf8');

  const res1 = applyVscodeAgentsMdSetting({ settingsPath: settings1 });
  assert.equal(res1.status, 'updated');
  assert.equal(res1.changed, true);

  const after1 = await readFile(settings1, 'utf8');
  assert.match(after1, /\/\/ Editor settings/);
  assert.match(after1, /\/\* block comment \*\//);
  assert.match(after1, /"editor\.tabSize": 2, \/\/ last inline comment/);
  assert.equal(parseJsoncObject(after1)['chat.useAgentsMdFile'], true);

  const addedDoc1 = JSON.parse(await readFile(added1, 'utf8'));
  assert.deepEqual(addedDoc1.skillOverrides, { keepMe: true });
  assert.deepEqual(addedDoc1.vscodeSettings, {
    'chat.useAgentsMdFile': { hadPrevious: false, value: true },
  });

  // Re-running install is byte-stable.
  const rerun1 = applyVscodeAgentsMdSetting({ settingsPath: settings1 });
  assert.equal(rerun1.status, 'unchanged');
  assert.equal(rerun1.changed, false);
  assert.equal(await readFile(settings1, 'utf8'), after1);

  // Uninstall restores original JSONC byte-for-byte and keeps sibling keys in aw-added-settings.json.
  const un1 = uninstallVscodeAgentsMdSetting({ settingsPath: settings1 });
  assert.equal(un1.status, 'removed');
  assert.equal(un1.changed, true);
  assert.equal(await readFile(settings1, 'utf8'), original1);
  assert.deepEqual(JSON.parse(await readFile(added1, 'utf8')), { skillOverrides: { keepMe: true } });

  // 2. JSONC with trailing comma preserves trailing-comma style and deletes empty aw-added-settings.json on uninstall.
  const dir2 = join(root, 'case2');
  await mkdir(dir2, { recursive: true });
  const settings2 = join(dir2, 'settings.json');
  const added2 = join(dir2, 'aw-added-settings.json');
  const original2 = '{\n  // trailing comma style\n  "files.autoSave": "afterDelay",\n}\n';
  await writeFile(settings2, original2, 'utf8');
  assert.equal(applyVscodeAgentsMdSetting({ settingsPath: settings2 }).status, 'updated');
  const after2 = await readFile(settings2, 'utf8');
  assert.match(after2, /"chat\.useAgentsMdFile": true,\n\}/);
  assert.equal(uninstallVscodeAgentsMdSetting({ settingsPath: settings2 }).status, 'removed');
  assert.equal(await readFile(settings2, 'utf8'), original2);
  await assert.rejects(stat(added2), { code: 'ENOENT' });

  // 3. Existing true is untouched (byte-stable) and does not claim ownership.
  const dir3 = join(root, 'case3');
  await mkdir(dir3, { recursive: true });
  const settings3 = join(dir3, 'settings.json');
  const original3 = '{\n  // already enabled by user\n  "chat.useAgentsMdFile": true\n}\n';
  await writeFile(settings3, original3, 'utf8');
  const res3 = applyVscodeAgentsMdSetting({ settingsPath: settings3 });
  assert.equal(res3.status, 'unchanged');
  assert.equal(await readFile(settings3, 'utf8'), original3);
  await assert.rejects(stat(join(dir3, 'aw-added-settings.json')), { code: 'ENOENT' });
  assert.equal(uninstallVscodeAgentsMdSetting({ settingsPath: settings3 }).status, 'unchanged');
  assert.equal(await readFile(settings3, 'utf8'), original3);

  // 4. Existing false is preserved (never overwritten).
  const dir4 = join(root, 'case4');
  await mkdir(dir4, { recursive: true });
  const settings4 = join(dir4, 'settings.json');
  const original4 = '{\n  "chat.useAgentsMdFile": false\n}\n';
  await writeFile(settings4, original4, 'utf8');
  const res4 = applyVscodeAgentsMdSetting({ settingsPath: settings4 });
  assert.equal(res4.status, 'preserved');
  assert.equal(await readFile(settings4, 'utf8'), original4);
  await assert.rejects(stat(join(dir4, 'aw-added-settings.json')), { code: 'ENOENT' });

  // 5. Corrupt JSONC is skipped safely without modifying file.
  const dir5 = join(root, 'case5');
  await mkdir(dir5, { recursive: true });
  const settings5 = join(dir5, 'settings.json');
  const original5 = '{ broken jsonc // unclosed\n';
  await writeFile(settings5, original5, 'utf8');
  const res5 = applyVscodeAgentsMdSetting({ settingsPath: settings5 });
  assert.equal(res5.status, 'skipped');
  assert.equal(res5.changed, false);
  assert.equal(await readFile(settings5, 'utf8'), original5);

  // 6. CLI install/uninstall respects AW_VSCODE_USER_DIR, writes trailing newline, and formats cleanly on uninstall.
  const dir6 = join(root, 'case6');
  await mkdir(dir6, { recursive: true });
  const cliEnv = { ...process.env, AW_VSCODE_USER_DIR: dir6 };
  const cliInstall = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'lib', 'vscode-jsonc.mjs'), 'install'], {
    encoding: 'utf8',
    env: cliEnv,
  });
  assert.equal(cliInstall.status, 0, cliInstall.stderr || cliInstall.stdout);
  assert.equal(
    await readFile(join(dir6, 'settings.json'), 'utf8'),
    '{\n  "chat.useAgentsMdFile": true\n}\n',
  );

  const cliUninstall = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'lib', 'vscode-jsonc.mjs'), 'uninstall'], {
    encoding: 'utf8',
    env: cliEnv,
  });
  assert.equal(cliUninstall.status, 0, cliUninstall.stderr || cliUninstall.stdout);
  assert.equal(await readFile(join(dir6, 'settings.json'), 'utf8'), '{}\n');

  // 7. Dangling symlinks are skipped safely without throwing or creating targets.
  if (process.platform !== 'win32') {
    const dir7 = join(root, 'case7');
    await mkdir(dir7, { recursive: true });
    const danglingSettings = join(dir7, 'settings.json');
    const missingTarget = join(dir7, 'missing-target.json');
    await symlink(missingTarget, danglingSettings);
    const res7Install = applyVscodeAgentsMdSetting({ settingsPath: danglingSettings });
    assert.equal(res7Install.status, 'skipped');
    assert.equal(res7Install.changed, false);
    assert.equal((await lstat(danglingSettings)).isSymbolicLink(), true);
    await assert.rejects(stat(missingTarget), { code: 'ENOENT' });
    await assert.rejects(stat(join(dir7, 'aw-added-settings.json')), { code: 'ENOENT' });

    const res7Uninstall = uninstallVscodeAgentsMdSetting({ settingsPath: danglingSettings });
    assert.equal(res7Uninstall.status, 'skipped');
    assert.equal(res7Uninstall.changed, false);

    // 8. Symlinked settings.json preserves symlink and file mode (e.g. 0o600) across install & uninstall.
    const dir8 = join(root, 'case8');
    await mkdir(dir8, { recursive: true });
    const realTarget8 = join(dir8, 'dotfiles-settings.json');
    const link8 = join(dir8, 'settings.json');
    const original8 = '{\n  "editor.tabSize": 4\n}\n';
    await writeFile(realTarget8, original8, { mode: 0o600 });
    await chmod(realTarget8, 0o600);
    await symlink(realTarget8, link8);

    const res8Install = applyVscodeAgentsMdSetting({ settingsPath: link8 });
    assert.equal(res8Install.status, 'updated');
    assert.equal((await lstat(link8)).isSymbolicLink(), true);
    assert.equal((await stat(realTarget8)).mode & 0o777, 0o600);
    assert.equal(parseJsoncObject(await readFile(realTarget8, 'utf8'))['chat.useAgentsMdFile'], true);

    const res8Uninstall = uninstallVscodeAgentsMdSetting({ settingsPath: link8 });
    assert.equal(res8Uninstall.status, 'removed');
    assert.equal((await lstat(link8)).isSymbolicLink(), true);
    assert.equal((await stat(realTarget8)).mode & 0o777, 0o600);
    assert.equal(await readFile(realTarget8, 'utf8'), original8);
  }
});

test('install-aw-unix.sh and uninstall-aw-unix.sh E2E manage Copilot links, gated hooks, RTK hook, and VS Code JSONC setting without MCP', unixOnly, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-copilot-e2e-')));
  t.after(() => rm(root, { recursive: true, force: true }));

  const repoCopy = join(root, 'repo');
  const home = join(root, 'home');
  const vscodeUserDir = join(root, 'vscode-user');
  const stableBinDir = join(root, 'stable-bin');
  await mkdir(repoCopy, { recursive: true });
  await mkdir(home, { recursive: true });
  await mkdir(vscodeUserDir, { recursive: true });
  await mkdir(stableBinDir, { recursive: true });

  const stableNode = join(stableBinDir, 'node');
  await symlink(process.execPath, stableNode);
  const stubRtk = join(stableBinDir, 'rtk');
  await writeFile(stubRtk, '#!/bin/sh\nprintf \'{"continue":true,"permission":"allow"}\\n\'\n', { mode: 0o755 });

  const noGitFilter = (src) => !src.endsWith(`${sep}.git`) && !src.includes(`${sep}.git${sep}`);
  for (const rel of ['scripts', '.aw_registry', '.aw_rules']) {
    await cp(join(repoRoot, rel), join(repoCopy, rel), { recursive: true, filter: noGitFilter });
  }
  await mkdir(join(repoCopy, 'packages'), { recursive: true });
  await cp(join(repoRoot, 'packages', 'mnema'), join(repoCopy, 'packages', 'mnema'), { recursive: true, filter: noGitFilter });

  const copilotDir = join(home, '.copilot');
  await mkdir(join(copilotDir, 'agents'), { recursive: true });
  await writeFile(join(copilotDir, 'agents', 'user-agent.md'), '# user agent\n', 'utf8');

  const vscodeSettingsPath = join(vscodeUserDir, 'settings.json');
  const initialVscodeSettings = [
    '{',
    '  // Keep user VS Code comment',
    '  /* Keep block comment */',
    '  "editor.fontSize": 14,',
    '}',
    '',
  ].join('\n');
  await writeFile(vscodeSettingsPath, initialVscodeSettings, 'utf8');

  const env = {
    AW_VM_GUARD: 'on', // these tests install the guard into a sandbox home that has no VM folders
    ...process.env,
    HOME: home,
    AW_HOME: home,
    AW_VSCODE_USER_DIR: vscodeUserDir,
    CODEX_HOME: '',
    GEMINI_CONFIG_DIR: '',
    OPENCODE_CONFIG_DIR: '',
    AW_OPENCODE_CONFIG_DIR: '',
    MNEMA_OPENCODE_CONFIG_DIR: '',
    XDG_CONFIG_HOME: '',
    CI: 'true',
    PATH: `${stableBinDir}:/usr/bin:/bin`,
  };
  for (const key of Object.keys(env)) {
    if (/^(AW_MEMORY_|AW_USER_SETTINGS|CURSOR_HOOKS_PATH|MNEMA_)/.test(key)) delete env[key];
  }

  const runScript = (name) => spawnSync('bash', [join(repoCopy, 'scripts', name)], {
    cwd: home,
    encoding: 'utf8',
    env,
    timeout: 60_000,
  });

  const first = runScript('install-aw-unix.sh');
  assert.equal(first.status, 0, first.stderr || first.stdout);

  // 1. Copilot user links created and user's own agent preserved.
  assert.equal(
    await readlink(join(copilotDir, 'copilot-instructions.md')),
    join(repoCopy, '.agents', 'global', 'AGENTS.md'),
  );
  assert.equal(
    await readlink(join(copilotDir, 'skills')),
    join(repoCopy, '.agents', 'skills'),
  );
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    assert.equal(
      await readlink(join(copilotDir, 'agents', `${role}.agent.md`)),
      join(repoCopy, '.agents', 'copilot-agents', `${role}.agent.md`),
    );
  }
  assert.equal(await readFile(join(copilotDir, 'agents', 'user-agent.md'), 'utf8'), '# user agent\n');

  // 2. Gated ~/.copilot/hooks/aw-hooks.json + RTK preToolUse hook installed.
  const awHooksPath = join(copilotDir, 'hooks', 'aw-hooks.json');
  const hooksAfterInstall = JSON.parse(await readFile(awHooksPath, 'utf8'));
  const entryCommand = (entry) => entry?.bash ?? entry?.command ?? '';
  assert.equal(
    hooksAfterInstall.hooks?.sessionStart?.some((h) => entryCommand(h).includes('hook session-start --copilot-user')),
    true,
    'Copilot sessionStart memory hook installed',
  );
  assert.equal(
    hooksAfterInstall.hooks?.preToolUse?.some((h) => entryCommand(h).includes('hook pre-tool-use --copilot-user')),
    true,
    'Copilot preToolUse memory hook installed',
  );
  assert.equal(
    hooksAfterInstall.hooks?.preToolUse?.some((h) => entryCommand(h).includes('rtk')),
    true,
    'Copilot RTK preToolUse hook installed',
  );

  // 3. VS Code chat.useAgentsMdFile enabled while preserving JSONC comments/trailing comma.
  const vscodeAfterInstall = await readFile(vscodeSettingsPath, 'utf8');
  assert.match(vscodeAfterInstall, /\/\/ Keep user VS Code comment/);
  assert.match(vscodeAfterInstall, /\/\* Keep block comment \*\//);
  assert.equal(parseJsoncObject(vscodeAfterInstall)['chat.useAgentsMdFile'], true);

  // 4. Zero MCP files created.
  for (const absent of [
    join(copilotDir, 'mcp-config.json'),
    join(copilotDir, 'mcp.json'),
    join(vscodeUserDir, 'mcp.json'),
    join(home, '.mcp.json'),
  ]) {
    await assert.rejects(lstat(absent), { code: 'ENOENT' }, `${absent} must not be created`);
  }

  // 5. Re-run is idempotent (byte-stable hooks and VS Code settings, no extra backups).
  const hooksBytes = await readFile(awHooksPath, 'utf8');
  const copilotBackupsBefore = (await readdir(copilotDir)).filter((n) => n.includes('.aw-backup-'));
  const second = runScript('install-aw-unix.sh');
  assert.equal(second.status, 0, second.stderr || second.stdout);
  assert.equal(await readFile(awHooksPath, 'utf8'), hooksBytes);
  assert.equal(await readFile(vscodeSettingsPath, 'utf8'), vscodeAfterInstall);
  assert.deepEqual((await readdir(copilotDir)).filter((n) => n.includes('.aw-backup-')), copilotBackupsBefore);

  // 6. Uninstall cleanly removes Copilot links, AW hooks, and chat.useAgentsMdFile while preserving user files.
  const uninstall = runScript('uninstall-aw-unix.sh');
  assert.equal(uninstall.status, 0, uninstall.stderr || uninstall.stdout);

  await assert.rejects(lstat(join(copilotDir, 'copilot-instructions.md')), { code: 'ENOENT' });
  await assert.rejects(lstat(join(copilotDir, 'skills')), { code: 'ENOENT' });
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    await assert.rejects(lstat(join(copilotDir, 'agents', `${role}.md`)), { code: 'ENOENT' });
  }
  assert.equal(await readFile(join(copilotDir, 'agents', 'user-agent.md'), 'utf8'), '# user agent\n');
  assert.equal(await readFile(vscodeSettingsPath, 'utf8'), initialVscodeSettings);
  if (await fileExists(awHooksPath)) {
    const hooksAfterUninstall = JSON.parse(await readFile(awHooksPath, 'utf8'));
    assert.equal(hooksAfterUninstall.hooks?.sessionStart ?? undefined, undefined);
    assert.equal(hooksAfterUninstall.hooks?.preToolUse ?? undefined, undefined);
  }
});

test('install-aw-unix.sh and uninstall-aw-unix.sh E2E manage OpenCode links, plugin, and RTK config without touching opencode.jsonc or MCP', unixOnly, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-opencode-e2e-')));
  t.after(() => rm(root, { recursive: true, force: true }));

  const repoCopy = join(root, 'repo');
  const home = join(root, 'home');
  const vscodeUserDir = join(root, 'vscode-user');
  const stableBinDir = join(root, 'stable-bin');
  await mkdir(repoCopy, { recursive: true });
  await mkdir(home, { recursive: true });
  await mkdir(vscodeUserDir, { recursive: true });
  await mkdir(stableBinDir, { recursive: true });

  const stableNode = join(stableBinDir, 'node');
  await symlink(process.execPath, stableNode);
  const stubRtk = join(stableBinDir, 'rtk');
  await writeFile(stubRtk, '#!/bin/sh\nprintf \'{"continue":true,"permission":"allow"}\\n\'\n', { mode: 0o755 });

  const noGitFilter = (src) => !src.endsWith(`${sep}.git`) && !src.includes(`${sep}.git${sep}`);
  for (const rel of ['scripts', '.aw_registry', '.aw_rules']) {
    await cp(join(repoRoot, rel), join(repoCopy, rel), { recursive: true, filter: noGitFilter });
  }
  await mkdir(join(repoCopy, 'packages'), { recursive: true });
  await cp(join(repoRoot, 'packages', 'mnema'), join(repoCopy, 'packages', 'mnema'), { recursive: true, filter: noGitFilter });

  const opencodeDir = join(home, '.config', 'opencode');
  await mkdir(join(opencodeDir, 'agents'), { recursive: true });
  const customAgentPath = join(opencodeDir, 'agents', 'custom.md');
  await writeFile(customAgentPath, '# user custom opencode agent\n', 'utf8');

  const opencodeJsoncPath = join(opencodeDir, 'opencode.jsonc');
  const initialOpencodeJsonc = [
    '{',
    '  // Keep user OpenCode comment',
    '  /* Keep block comment */',
    '  "$schema": "https://opencode.ai/config.json",',
    '  "model": "anthropic/claude-sonnet-4-5",',
    '}',
    '',
  ].join('\n');
  await writeFile(opencodeJsoncPath, initialOpencodeJsonc, 'utf8');

  const env = {
    AW_VM_GUARD: 'on', // these tests install the guard into a sandbox home that has no VM folders
    ...process.env,
    HOME: home,
    AW_HOME: home,
    AW_VSCODE_USER_DIR: vscodeUserDir,
    CODEX_HOME: '',
    GEMINI_CONFIG_DIR: '',
    OPENCODE_CONFIG_DIR: '',
    AW_OPENCODE_CONFIG_DIR: '',
    MNEMA_OPENCODE_CONFIG_DIR: '',
    XDG_CONFIG_HOME: '',
    CI: 'true',
    PATH: `${stableBinDir}:/usr/bin:/bin`,
  };
  for (const key of Object.keys(env)) {
    if (/^(AW_MEMORY_|AW_USER_SETTINGS|CURSOR_HOOKS_PATH|MNEMA_)/.test(key)) delete env[key];
  }

  const runScript = (name) => spawnSync('bash', [join(repoCopy, 'scripts', name)], {
    cwd: home,
    encoding: 'utf8',
    env,
    timeout: 60_000,
  });

  const first = runScript('install-aw-unix.sh');
  assert.equal(first.status, 0, first.stderr || first.stdout);

  // 1. OpenCode user links created; user's agents/custom.md and opencode.jsonc untouched.
  assert.equal(
    await readlink(join(opencodeDir, 'AGENTS.md')),
    join(repoCopy, '.agents', 'global', 'AGENTS.md'),
  );
  assert.equal(
    await readlink(join(opencodeDir, 'references')),
    join(repoCopy, '.agents', 'references'),
  );
  assert.equal(
    await readlink(join(opencodeDir, 'skills')),
    join(repoCopy, '.agents', 'skills'),
  );
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    assert.equal(
      await readlink(join(opencodeDir, 'agents', `${role}.md`)),
      join(repoCopy, '.agents', 'opencode-agents', `${role}.md`),
    );
  }
  assert.equal(await readFile(customAgentPath, 'utf8'), '# user custom opencode agent\n');
  assert.equal(await readFile(opencodeJsoncPath, 'utf8'), initialOpencodeJsonc);

  // 2. OpenCode plugin files and RTK config created.
  const pluginDir = join(opencodeDir, 'plugins', 'aw-memory');
  const pkgPath = join(pluginDir, 'package.json');
  const indexPath = join(pluginDir, 'index.mjs');
  const rtkPath = join(pluginDir, 'rtk.json');
  const addedSettings = join(opencodeDir, 'aw-added-settings.json');

  assert.equal(JSON.parse(await readFile(pkgPath, 'utf8')).name, 'aw-memory-opencode-plugin');
  assert.match(await readFile(indexPath, 'utf8'), /AW_OPENCODE_USER_MEMORY_HOOK/);
  const rtkDoc = JSON.parse(await readFile(rtkPath, 'utf8'));
  assert.equal(rtkDoc.enabled, true);
  assert.ok(JSON.parse(await readFile(addedSettings, 'utf8')).hooks?.['aw-rtk']);

  // 3. Zero MCP entries created.
  for (const absent of [
    join(opencodeDir, 'opencode.json'),
    join(opencodeDir, 'mcp.json'),
    join(opencodeDir, 'mcp-config.json'),
    join(home, '.mcp.json'),
  ]) {
    await assert.rejects(lstat(absent), { code: 'ENOENT' }, `${absent} must not be created`);
  }

  // 4. Re-run is byte-stable (unchanged) and produces no extra backups.
  const pkgBytes = await readFile(pkgPath, 'utf8');
  const indexBytes = await readFile(indexPath, 'utf8');
  const rtkBytes = await readFile(rtkPath, 'utf8');
  const addedBytes = await readFile(addedSettings, 'utf8');
  const backupsBefore = (await readdir(opencodeDir)).filter((n) => n.includes('.aw-backup-'));

  const second = runScript('install-aw-unix.sh');
  assert.equal(second.status, 0, second.stderr || second.stdout);
  assert.match(second.stdout, /unchanged|No change/);
  assert.equal(await readFile(pkgPath, 'utf8'), pkgBytes);
  assert.equal(await readFile(indexPath, 'utf8'), indexBytes);
  assert.equal(await readFile(rtkPath, 'utf8'), rtkBytes);
  assert.equal(await readFile(addedSettings, 'utf8'), addedBytes);
  assert.equal(await readFile(opencodeJsoncPath, 'utf8'), initialOpencodeJsonc);
  assert.deepEqual((await readdir(opencodeDir)).filter((n) => n.includes('.aw-backup-')), backupsBefore);

  // 5. Uninstall removes AW links, plugin files, rtk.json, and aw-added-settings.json cleanly.
  const uninstall = runScript('uninstall-aw-unix.sh');
  assert.equal(uninstall.status, 0, uninstall.stderr || uninstall.stdout);

  for (const removed of [
    join(opencodeDir, 'AGENTS.md'),
    join(opencodeDir, 'references'),
    join(opencodeDir, 'skills'),
    ...['advisor', 'implementer', 'runner', 'scout'].map((role) => join(opencodeDir, 'agents', `${role}.md`)),
    pkgPath,
    indexPath,
    rtkPath,
    pluginDir,
    addedSettings,
  ]) {
    await assert.rejects(lstat(removed), { code: 'ENOENT' }, `${removed} should be removed on uninstall`);
  }
  assert.equal(await readFile(customAgentPath, 'utf8'), '# user custom opencode agent\n');
  assert.equal(await readFile(opencodeJsoncPath, 'utf8'), initialOpencodeJsonc);
});

test('install-aw-unix.sh and uninstall-aw-unix.sh export AW_HOME to child node processes when AW_HOME starts unset', unixOnly, async (t) => {
  const { repo, home } = await createInstallSandbox(t);
  await writeFile(
    join(repo, 'scripts', 'aw-skills.mjs'),
    "import { appendFileSync } from 'node:fs';\nappendFileSync(new URL('../aw-home-env.log', import.meta.url), `${process.env.AW_HOME ?? 'UNSET'}\\n`);\n",
  );
  const env = {
    AW_VM_GUARD: 'on', // these tests install the guard into a sandbox home that has no VM folders
    ...process.env,
    HOME: home,
    CI: 'true',
    CODEX_HOME: '',
    GEMINI_CONFIG_DIR: '',
    OPENCODE_CONFIG_DIR: '',
    AW_OPENCODE_CONFIG_DIR: '',
    MNEMA_OPENCODE_CONFIG_DIR: '',
    XDG_CONFIG_HOME: '',
  };
  delete env.AW_HOME;
  delete env.AW_VSCODE_USER_DIR;

  for (const script of ['install-aw-unix.sh', 'uninstall-aw-unix.sh']) {
    const res = spawnSync('bash', [join(repo, 'scripts', script)], {
      cwd: home,
      encoding: 'utf8',
      env,
      timeout: 30_000,
    });
    assert.equal(res.status, 0, res.stderr || res.stdout);
  }
  const seen = (await readFile(join(repo, 'aw-home-env.log'), 'utf8')).trim().split('\n');
  assert.ok(seen.length >= 4);
  assert.equal(seen.every((v) => v === home), true, `expected exported AW_HOME=${home}, got: ${JSON.stringify(seen)}`);
});

test('install-aw-unix.sh and uninstall-aw-unix.sh full 6-app E2E under AW_HOME !== HOME with canary HOME, JSONC VS Code, RTK, byte-identical re-run, and clean uninstall', unixOnly, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-6app-e2e-')));
  t.after(() => rm(root, { recursive: true, force: true }));

  const repoCopy = join(root, 'repo');
  const realHome = join(root, 'real-home');
  const awHome = join(root, 'aw-home');
  const stableBinDir = join(root, 'stable-bin');
  await mkdir(repoCopy, { recursive: true });
  await mkdir(realHome, { recursive: true });
  await mkdir(awHome, { recursive: true });
  await mkdir(stableBinDir, { recursive: true });

  const stableNode = join(stableBinDir, 'node');
  await symlink(process.execPath, stableNode);
  const stubRtk = join(stableBinDir, 'rtk');
  await writeFile(
    stubRtk,
    '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "rtk 0.25.0"; else printf \'{"continue":true,"permission":"allow"}\\n\'; fi\n',
    { mode: 0o755 },
  );

  const noGitFilter = (src) => !src.endsWith(`${sep}.git`) && !src.includes(`${sep}.git${sep}`);
  for (const rel of ['scripts', '.aw_registry', '.aw_rules']) {
    await cp(join(repoRoot, rel), join(repoCopy, rel), { recursive: true, filter: noGitFilter });
  }
  await mkdir(join(repoCopy, 'packages'), { recursive: true });
  await cp(join(repoRoot, 'packages', 'mnema'), join(repoCopy, 'packages', 'mnema'), { recursive: true, filter: noGitFilter });

  // Plant canary files in $HOME and verify $HOME stays untouched across install + uninstall.
  const canaries = new Map([
    [join(realHome, '.claude', 'settings.json'), '{"canary":"claude-home"}\n'],
    [join(realHome, '.codex', 'hooks.json'), '{"canary":"codex-home"}\n'],
    [join(realHome, '.cursor', 'hooks.json'), '{"canary":"cursor-home"}\n'],
    [join(realHome, '.copilot', 'hooks', 'aw-hooks.json'), '{"canary":"copilot-home"}\n'],
    [join(realHome, '.gemini', 'config', 'hooks.json'), '{"canary":"gemini-home"}\n'],
    [join(realHome, '.config', 'opencode', 'opencode.jsonc'), '{"canary":"opencode-home"}\n'],
  ]);
  for (const [canaryPath, body] of canaries) {
    await mkdir(dirname(canaryPath), { recursive: true });
    await writeFile(canaryPath, body, 'utf8');
  }

  // Pre-seed user configs & VS Code settings.json inside $AW_HOME.
  const claudeDir = join(awHome, '.claude');
  const codexDir = join(awHome, '.codex');
  const agyDir = join(awHome, '.gemini', 'config');
  const cursorDir = join(awHome, '.cursor');
  const copilotDir = join(awHome, '.copilot');
  const opencodeDir = join(awHome, '.config', 'opencode');
  for (const dir of [claudeDir, codexDir, agyDir, cursorDir, join(copilotDir, 'hooks'), opencodeDir]) {
    await mkdir(dir, { recursive: true });
  }

  const initialClaudeSettings = {
    theme: 'dark',
    hooks: {
      Notification: [{ matcher: '', hooks: [{ type: 'command', command: 'echo keep-user-claude', timeout: 5 }] }],
    },
  };
  await writeFile(join(claudeDir, 'settings.json'), `${JSON.stringify(initialClaudeSettings, null, 2)}\n`, 'utf8');

  const initialCodexHooks = {
    hooks: {
      Stop: [{ hooks: [{ type: 'command', command: 'echo keep-user-codex', timeout: 5 }] }],
    },
  };
  await writeFile(join(codexDir, 'hooks.json'), `${JSON.stringify(initialCodexHooks, null, 2)}\n`, 'utf8');

  const initialAgyHooks = {
    'user-custom': { PostInvocation: [{ type: 'command', command: 'echo keep-user-agy', timeout: 5 }] },
  };
  await writeFile(join(agyDir, 'hooks.json'), `${JSON.stringify(initialAgyHooks, null, 2)}\n`, 'utf8');
  await writeFile(join(agyDir, 'skills.json'), `${JSON.stringify({ entries: [{ path: '/tmp/user-custom-skills' }] }, null, 2)}\n`, 'utf8');

  const initialCursorHooks = {
    version: 1,
    hooks: {
      preToolUse: [{ matcher: 'Read', command: 'echo keep-user-cursor', timeout: 5 }],
    },
  };
  await writeFile(join(cursorDir, 'hooks.json'), `${JSON.stringify(initialCursorHooks, null, 2)}\n`, 'utf8');

  const initialCopilotHooks = {
    version: 1,
    hooks: {
      postToolUse: [{ type: 'command', bash: 'echo keep-user-copilot', timeoutSec: 5 }],
    },
  };
  await writeFile(join(copilotDir, 'hooks', 'aw-hooks.json'), `${JSON.stringify(initialCopilotHooks, null, 2)}\n`, 'utf8');

  const initialOpencodeJsonc = [
    '{',
    '  // Keep OpenCode user comment',
    '  "$schema": "https://opencode.ai/config.json",',
    '  "model": "anthropic/claude-sonnet-4-5",',
    '}',
    '',
  ].join('\n');
  await writeFile(join(opencodeDir, 'opencode.jsonc'), initialOpencodeJsonc, 'utf8');

  const vscodeSettingsPath = defaultVscodeSettingsPath({ env: { AW_HOME: awHome } });
  await mkdir(dirname(vscodeSettingsPath), { recursive: true });
  const initialVscodeSettings = [
    '{',
    '  // Keep user VS Code comment',
    '  "editor.fontSize": 14,',
    '}',
    '',
  ].join('\n');
  await writeFile(vscodeSettingsPath, initialVscodeSettings, 'utf8');

  const env = {
    AW_VM_GUARD: 'on', // these tests install the guard into a sandbox home that has no VM folders
    ...process.env,
    HOME: realHome,
    AW_HOME: awHome,
    CODEX_HOME: '',
    GEMINI_CONFIG_DIR: '',
    OPENCODE_CONFIG_DIR: '',
    AW_OPENCODE_CONFIG_DIR: '',
    MNEMA_OPENCODE_CONFIG_DIR: '',
    XDG_CONFIG_HOME: '',
    CI: 'true',
    PATH: `${stableBinDir}:/usr/bin:/bin`,
  };
  for (const key of Object.keys(env)) {
    if (/^(AW_MEMORY_|AW_USER_SETTINGS|AW_VSCODE_USER_DIR|CURSOR_HOOKS_PATH|COPILOT_HOOKS_PATH|MNEMA_)/.test(key)) delete env[key];
  }

  const runScript = (name) => spawnSync('bash', [join(repoCopy, 'scripts', name)], {
    cwd: awHome,
    encoding: 'utf8',
    env,
    timeout: 60_000,
  });

  // 1. Install across all 6 apps under AW_HOME !== HOME.
  const first = runScript('install-aw-unix.sh');
  assert.equal(first.status, 0, first.stderr || first.stdout);

  // Shared links & .agents/bin shims.
  assert.equal(await readlink(join(awHome, '.agents', 'skills')), join(repoCopy, '.agents', 'skills'));
  assert.equal(await readlink(join(awHome, '.agents', 'references')), join(repoCopy, '.agents', 'references'));
  await assert.rejects(lstat(join(awHome, '.agents', 'bin', 'mnema')), { code: 'ENOENT' });
  for (const tool of ['aw-memory', 'aw-skills', 'token-bench']) {
    const shimPath = join(awHome, '.agents', 'bin', tool);
    assert.match(await readFile(shimPath, 'utf8'), /aw command shim \(agentic-workspace\)/);
  }

  // Claude.
  assert.equal(await readlink(join(claudeDir, 'CLAUDE.md')), join(repoCopy, '.agents', 'global', 'CLAUDE.md'));
  assert.equal(await readlink(join(claudeDir, 'skills')), join(repoCopy, '.agents', 'skills'));
  assert.equal(await readlink(join(claudeDir, 'references')), join(repoCopy, '.agents', 'references'));
  assert.equal(await readlink(join(claudeDir, 'rules')), join(repoCopy, '.agents', 'rules'));
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    assert.equal(await readlink(join(claudeDir, 'agents', `${role}.md`)), join(repoCopy, '.agents', 'claude-agents', `${role}.md`));
  }
  const claudeDoc = JSON.parse(await readFile(join(claudeDir, 'settings.json'), 'utf8'));
  assert.equal(claudeDoc.theme, 'dark');
  assert.ok(claudeDoc.skillOverrides);
  assert.ok(claudeDoc.modelSettings);
  assert.equal(claudeDoc.mcpServers, undefined);
  assert.ok(claudeDoc.hooks.Notification.some((g) => g.hooks?.some((h) => h.command === 'echo keep-user-claude')));
  assert.ok(claudeDoc.hooks.SessionStart.some((g) => g.hooks?.some((h) => h.command.includes('aw-memory'))));
  assert.ok(claudeDoc.hooks.SessionStart.some((g) => g.hooks?.some((h) => h.command.includes('aw-health-hook'))));
  assert.ok(claudeDoc.hooks.PreToolUse.some((g) => g.hooks?.some((h) => h.command.includes('rtk hook claude'))));
  assert.ok(claudeDoc.hooks.UserPromptSubmit.some((g) => g.hooks?.some((h) => h.command.includes('model-split-hook'))));

  // Codex.
  assert.equal(await readlink(join(codexDir, 'AGENTS.md')), join(repoCopy, '.agents', 'global', 'AGENTS.md'));
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    const dest = join(codexDir, 'agents', `${role}.toml`);
    assert.equal((await lstat(dest)).isSymbolicLink(), false);
    assert.equal(await readFile(dest, 'utf8'), await readFile(join(repoCopy, '.agents', 'codex-agents', `${role}.toml`), 'utf8'));
  }
  const codexDoc = JSON.parse(await readFile(join(codexDir, 'hooks.json'), 'utf8'));
  assert.ok(codexDoc.hooks.Stop.some((g) => g.hooks?.some((h) => h.command === 'echo keep-user-codex')));
  assert.ok(codexDoc.hooks.SessionStart.some((g) => g.hooks?.some((h) => h.command.includes('hook session-start --codex-user'))));
  assert.ok(codexDoc.hooks.SessionStart.some((g) => g.hooks?.some((h) => h.command.includes('aw-health-hook'))));
  assert.ok(codexDoc.hooks.PreToolUse.some((g) => g.hooks?.some((h) => h.command.includes('rtk hook codex'))));

  // Antigravity.
  assert.equal(await readlink(join(agyDir, 'AGENTS.md')), join(repoCopy, '.agents', 'global', 'GEMINI.md'));
  assert.equal(await readlink(join(agyDir, 'references')), join(repoCopy, '.agents', 'references'));
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    assert.equal(await readlink(join(agyDir, 'agents', `${role}.md`)), join(repoCopy, '.agents', 'agents', `${role}.md`));
  }
  const agyRules = (await readdir(join(agyDir, 'rules'))).filter((n) => /^aw-.*\.md$/.test(n));
  assert.ok(agyRules.length > 0);
  const agySkills = JSON.parse(await readFile(join(agyDir, 'skills.json'), 'utf8'));
  assert.ok(agySkills.entries.some((e) => e.path === '/tmp/user-custom-skills'));
  assert.ok(agySkills.entries.some((e) => e.path === join(repoCopy, '.agents', 'skills')));
  const agyDoc = JSON.parse(await readFile(join(agyDir, 'hooks.json'), 'utf8'));
  assert.deepEqual(agyDoc['user-custom'], initialAgyHooks['user-custom']);
  assert.ok(agyDoc['aw-memory']?.SessionStart);
  assert.ok(agyDoc['aw-health']?.SessionStart);
  assert.ok(agyDoc['aw-skill-nudge']?.PostInvocation);
  assert.ok(agyDoc['aw-rtk']?.PreToolUse);

  // Cursor.
  assert.equal(await readlink(join(cursorDir, 'skills')), join(repoCopy, '.agents', 'skills'));
  assert.equal(await readlink(join(cursorDir, 'references')), join(repoCopy, '.agents', 'references'));
  const cursorDoc = JSON.parse(await readFile(join(cursorDir, 'hooks.json'), 'utf8'));
  assert.ok(cursorDoc.hooks.preToolUse.some((h) => h.matcher === 'Read' && h.command === 'echo keep-user-cursor'));
  assert.ok(cursorDoc.hooks.sessionStart.some((h) => h.command.includes('hook session-start --cursor-user')));
  assert.ok(cursorDoc.hooks.preToolUse.some((h) => h.matcher === 'Shell' && h.command.includes('rtk hook cursor')));
  // Routing nudge (AW9): one entry of ours per harness, next to the user's own hooks.
  assert.ok(cursorDoc.hooks.postToolUse.some((h) => h.command.includes('AW_SKILLS_NUDGE_HOOK') && h.command.includes('--harness cursor')));
  assert.ok(codexDoc.hooks.PostToolUse.some((g) => g.hooks?.some((h) => h.command.includes('AW_SKILLS_NUDGE_HOOK') && h.command.includes('--harness codex'))));
  const copilotNudgeDoc = JSON.parse(await readFile(join(copilotDir, 'hooks', 'aw-hooks.json'), 'utf8'));
  assert.ok(copilotNudgeDoc.hooks.postToolUse.some((h) => h.bash.includes('AW_SKILLS_NUDGE_HOOK') && h.bash.includes('--harness copilot')));

  // Copilot + VS Code JSONC.
  assert.equal(await readlink(join(copilotDir, 'copilot-instructions.md')), join(repoCopy, '.agents', 'global', 'AGENTS.md'));
  assert.equal(await readlink(join(copilotDir, 'skills')), join(repoCopy, '.agents', 'skills'));
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    assert.equal(await readlink(join(copilotDir, 'agents', `${role}.agent.md`)), join(repoCopy, '.agents', 'copilot-agents', `${role}.agent.md`));
    assert.equal(await readlink(join(cursorDir, 'agents', `${role}.md`)), join(repoCopy, '.agents', 'cursor-agents', `${role}.md`));
  }
  const copilotDoc = JSON.parse(await readFile(join(copilotDir, 'hooks', 'aw-hooks.json'), 'utf8'));
  assert.ok(copilotDoc.hooks.postToolUse.some((h) => h.bash === 'echo keep-user-copilot'));
  assert.ok(copilotDoc.hooks.sessionStart.some((h) => (h.bash ?? '').includes('hook session-start --copilot-user')));
  assert.ok(copilotDoc.hooks.preToolUse.some((h) => (h.bash ?? '').includes('rtk hook copilot')));
  const vscodeAfterInstall = await readFile(vscodeSettingsPath, 'utf8');
  assert.match(vscodeAfterInstall, /\/\/ Keep user VS Code comment/);
  assert.equal(parseJsoncObject(vscodeAfterInstall)['chat.useAgentsMdFile'], true);

  // OpenCode.
  assert.equal(await readlink(join(opencodeDir, 'AGENTS.md')), join(repoCopy, '.agents', 'global', 'AGENTS.md'));
  assert.equal(await readlink(join(opencodeDir, 'references')), join(repoCopy, '.agents', 'references'));
  assert.equal(await readlink(join(opencodeDir, 'skills')), join(repoCopy, '.agents', 'skills'));
  for (const role of ['advisor', 'implementer', 'runner', 'scout']) {
    assert.equal(await readlink(join(opencodeDir, 'agents', `${role}.md`)), join(repoCopy, '.agents', 'opencode-agents', `${role}.md`));
  }
  const ocPluginDir = join(opencodeDir, 'plugins', 'aw-memory');
  assert.equal(JSON.parse(await readFile(join(ocPluginDir, 'package.json'), 'utf8')).name, 'aw-memory-opencode-plugin');
  assert.match(await readFile(join(ocPluginDir, 'index.mjs'), 'utf8'), /AW_OPENCODE_USER_MEMORY_HOOK/);
  assert.equal(JSON.parse(await readFile(join(ocPluginDir, 'rtk.json'), 'utf8')).enabled, true);
  assert.equal(await readFile(join(opencodeDir, 'opencode.jsonc'), 'utf8'), initialOpencodeJsonc);

  // Zero MCP files created anywhere.
  for (const absent of [
    join(awHome, '.mcp.json'),
    join(claudeDir, '.mcp.json'),
    join(codexDir, 'mcp.json'),
    join(cursorDir, 'mcp.json'),
    join(copilotDir, 'mcp-config.json'),
    join(copilotDir, 'mcp.json'),
    join(agyDir, 'mcp.json'),
    join(opencodeDir, 'opencode.json'),
    join(opencodeDir, 'mcp.json'),
    join(opencodeDir, 'mcp-config.json'),
    join(dirname(vscodeSettingsPath), 'mcp.json'),
  ]) {
    await assert.rejects(lstat(absent), { code: 'ENOENT' }, `${absent} must not be created`);
  }

  // 2. Re-run install-aw-unix.sh -> byte-identical hook/settings/plugin files.
  const trackedFiles = [
    join(claudeDir, 'settings.json'),
    join(claudeDir, 'aw-added-settings.json'),
    join(codexDir, 'hooks.json'),
    join(codexDir, 'aw-added-settings.json'),
    join(agyDir, 'hooks.json'),
    join(agyDir, 'skills.json'),
    join(agyDir, 'aw-added-settings.json'),
    join(cursorDir, 'hooks.json'),
    join(cursorDir, 'aw-added-settings.json'),
    join(copilotDir, 'hooks', 'aw-hooks.json'),
    join(copilotDir, 'hooks', 'aw-added-settings.json'),
    join(ocPluginDir, 'package.json'),
    join(ocPluginDir, 'index.mjs'),
    join(ocPluginDir, 'rtk.json'),
    join(opencodeDir, 'aw-added-settings.json'),
    vscodeSettingsPath,
  ];
  const beforeRerun = await Promise.all(trackedFiles.map((p) => readFile(p, 'utf8')));
  const second = runScript('install-aw-unix.sh');
  assert.equal(second.status, 0, second.stderr || second.stdout);
  const afterRerun = await Promise.all(trackedFiles.map((p) => readFile(p, 'utf8')));
  for (let i = 0; i < trackedFiles.length; i += 1) {
    assert.equal(afterRerun[i], beforeRerun[i], `expected byte-identical re-run for ${trackedFiles[i]}`);
  }

  // 3. Uninstall cleanly removes all AW artifacts while preserving user keys and $HOME canaries.
  const uninstall = runScript('uninstall-aw-unix.sh');
  assert.equal(uninstall.status, 0, uninstall.stderr || uninstall.stdout);

  for (const removed of [
    join(awHome, '.agents', 'skills'),
    join(awHome, '.agents', 'references'),
    join(awHome, '.agents', 'bin'),
    join(claudeDir, 'CLAUDE.md'),
    join(claudeDir, 'skills'),
    join(claudeDir, 'references'),
    join(claudeDir, 'rules'),
    ...['advisor', 'implementer', 'runner', 'scout'].map((r) => join(claudeDir, 'agents', `${r}.md`)),
    join(claudeDir, 'aw-added-settings.json'),
    join(codexDir, 'AGENTS.md'),
    ...['advisor', 'implementer', 'runner', 'scout'].map((r) => join(codexDir, 'agents', `${r}.toml`)),
    join(codexDir, 'aw-added-settings.json'),
    join(agyDir, 'AGENTS.md'),
    join(agyDir, 'references'),
    ...agyRules.map((r) => join(agyDir, 'rules', r)),
    ...['advisor', 'implementer', 'runner', 'scout'].map((r) => join(agyDir, 'agents', `${r}.md`)),
    join(agyDir, 'aw-added-settings.json'),
    join(cursorDir, 'skills'),
    join(cursorDir, 'references'),
    join(cursorDir, 'aw-added-settings.json'),
    join(copilotDir, 'copilot-instructions.md'),
    join(copilotDir, 'skills'),
    ...['advisor', 'implementer', 'runner', 'scout'].map((r) => join(copilotDir, 'agents', `${r}.md`)),
    join(copilotDir, 'hooks', 'aw-added-settings.json'),
    join(opencodeDir, 'AGENTS.md'),
    join(opencodeDir, 'references'),
    join(opencodeDir, 'skills'),
    ...['advisor', 'implementer', 'runner', 'scout'].map((r) => join(opencodeDir, 'agents', `${r}.md`)),
    ocPluginDir,
    join(opencodeDir, 'aw-added-settings.json'),
    join(dirname(vscodeSettingsPath), 'aw-added-settings.json'),
  ]) {
    await assert.rejects(lstat(removed), { code: 'ENOENT' }, `${removed} should be removed on uninstall`);
  }

  // User keys/hooks & JSONC comments preserved.
  assert.deepEqual(JSON.parse(await readFile(join(claudeDir, 'settings.json'), 'utf8')), initialClaudeSettings);
  assert.deepEqual(JSON.parse(await readFile(join(codexDir, 'hooks.json'), 'utf8')), initialCodexHooks);
  assert.deepEqual(JSON.parse(await readFile(join(agyDir, 'hooks.json'), 'utf8')), initialAgyHooks);
  assert.deepEqual(JSON.parse(await readFile(join(agyDir, 'skills.json'), 'utf8')), { entries: [{ path: '/tmp/user-custom-skills' }] });
  assert.deepEqual(JSON.parse(await readFile(join(cursorDir, 'hooks.json'), 'utf8')), initialCursorHooks);
  assert.deepEqual(JSON.parse(await readFile(join(copilotDir, 'hooks', 'aw-hooks.json'), 'utf8')), initialCopilotHooks);
  assert.equal(await readFile(join(opencodeDir, 'opencode.jsonc'), 'utf8'), initialOpencodeJsonc);
  assert.equal(await readFile(vscodeSettingsPath, 'utf8'), initialVscodeSettings);

  // $HOME canary files untouched.
  for (const [canaryPath, body] of canaries) {
    assert.equal(await readFile(canaryPath, 'utf8'), body, `canary in $HOME modified: ${canaryPath}`);
  }
});

test('windows installer and uninstaller parity across all 6 apps, vscode-jsonc, empty .agents/bin cleanup, and zero MCP', async () => {
  const install = await readFile(join(repoRoot, 'scripts', 'install-aw-windows.ps1'), 'utf8');
  const uninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');

  for (const target of ['claude', 'codex', 'antigravity', 'cursor', 'copilot', 'opencode']) {
    if (target !== 'claude') {
      assert.match(install, new RegExp(`aw-memory\\.mjs'\\s+'hooks'\\s+'install'\\s+'--user'\\s+'--targets'\\s+'${target}'`));
      assert.match(uninstall, new RegExp(`aw-memory\\.mjs'\\)\\s+'hooks'\\s+'uninstall'\\s+'--user'\\s+'--targets'\\s+'${target}'`));
    }
    assert.match(install, new RegExp(`aw-skills\\.mjs'\\s+'hooks'\\s+'install'\\s+'--user'\\s+'--rtk'\\s+'--target'\\s+'${target}'`));
    assert.match(uninstall, new RegExp(`aw-skills\\.mjs'\\)\\s+'hooks'\\s+'uninstall'\\s+'--user'\\s+'--rtk'\\s+'--target'\\s+'${target}'`));
  }
  assert.match(install, /aw-memory\.mjs'\s+'hooks'\s+'install'\s+'--user'\s+'--settings'/);
  assert.match(uninstall, /aw-memory\.mjs'\)\s+'hooks'\s+'uninstall'\s+'--user'\s+'--settings'/);
  assert.match(install, /'scripts\/lib\/vscode-jsonc\.mjs'\s+'install'/);
  assert.match(uninstall, /'scripts\/lib\/vscode-jsonc\.mjs'\)\s+'uninstall'/);
  assert.match(install, /Optional project memory MCP server \(not registered by default\):/);
  assert.doesNotMatch(install, /mcp\.json|mcp-config\.json|\.mcp\.json/);
  // Uninstaller cleans up empty .agents/bin after removing .cmd shims.
  assert.match(uninstall, /\.agents\/bin[\s\S]*Remove-Item/i);
});

test('pwsh removes empty .agents/bin on Windows uninstall and preserves non-empty directory when pwsh is available', { skip: hasPwsh ? false : 'pwsh is not installed' }, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aw-pwsh-bin-cleanup-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const winUninstall = await readFile(join(repoRoot, 'scripts', 'uninstall-aw-windows.ps1'), 'utf8');
  const startIdx = winUninstall.indexOf('# Remove the command shims the installer wrote');
  const endIdx = winUninstall.indexOf('# Repo-local generated outputs live inside the clone');
  assert.ok(startIdx !== -1 && endIdx > startIdx);
  const shimBlock = winUninstall.slice(startIdx, endIdx);
  const scriptDir = join(repoRoot, 'scripts').replaceAll("'", "''");

  const runCleanup = async (extraFile) => {
    const awHome = join(root, extraFile ? 'non-empty' : 'empty');
    const binDir = join(awHome, '.agents', 'bin');
    await mkdir(binDir, { recursive: true });
    for (const tool of ['aw-memory', 'aw-skills', 'token-bench']) {
      await writeFile(join(binDir, `${tool}.cmd`), '@echo off\r\nrem aw command shim (agentic-workspace)\r\n', 'utf8');
    }
    const legacyShim = '@echo off\r\nrem aw command shim (agentic-workspace)\r\nnode "C:\\Old AW\\scripts\\aw-memory.mjs" %*\r\n';
    await writeFile(join(binDir, 'mnema.cmd'), legacyShim, 'utf8');
    if (extraFile) await writeFile(join(binDir, extraFile), 'keep\n', 'utf8');
    const psScript = `
$awHome = '${awHome.replaceAll("'", "''")}'
$scriptDir = '${scriptDir}'
function Remove-PathIfPresent { param([string]$TargetPath) if (Test-Path -LiteralPath $TargetPath) { Remove-Item -LiteralPath $TargetPath -Force -Recurse } }
${shimBlock}
`;
    const res = spawnSync('pwsh', ['-NoProfile', '-Command', psScript], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    return binDir;
  };

  const emptyBin = await runCleanup(null);
  await assert.rejects(lstat(emptyBin), { code: 'ENOENT' });

  const nonEmptyBin = await runCleanup('custom.cmd');
  assert.equal((await lstat(nonEmptyBin)).isDirectory(), true);
  await assert.rejects(lstat(join(nonEmptyBin, 'mnema.cmd')), { code: 'ENOENT' });
  assert.equal(await readFile(join(nonEmptyBin, 'custom.cmd'), 'utf8'), 'keep\n');
});
