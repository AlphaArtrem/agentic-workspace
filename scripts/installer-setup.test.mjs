import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { repoRoot } from './lib/paths.mjs';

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
    assert.match(contents, /\.claude[\\/]+skills/);
    assert.match(contents, /\.claude[\\/]+references/);
    assert.match(contents, /\.codex[\\/]+AGENTS\.md/);
    assert.match(contents, /\.claude[\\/]+CLAUDE\.md/);
  }

  for (const contents of [unixUninstallContents, windowsUninstallContents]) {
    assert.match(contents, /\.agents[\\/]+skills/);
    assert.match(contents, /\.agents[\\/]+references/);
    assert.match(contents, /\.cursor[\\/]+skills/);
    assert.match(contents, /\.cursor[\\/]+references/);
    assert.match(contents, /\.claude[\\/]+skills/);
    assert.match(contents, /\.claude[\\/]+references/);
    assert.match(contents, /\.codex[\\/]+AGENTS\.md/);
    assert.match(contents, /\.claude[\\/]+CLAUDE\.md/);
    assert.match(contents, /AGENTS\.md/);
    assert.match(contents, /CLAUDE\.md/);
    assert.match(contents, /AGENT\.md/);
    assert.match(contents, /agentic-workspace\.mdc/);
  }
});

test('installers point to the optional memory MCP server without registering it', async () => {
  const docsPath = join(repoRoot, 'website', 'docs', 'project-memory', 'project-memory-mcp.md');
  assert.equal(await fileExists(join(repoRoot, 'scripts', 'aw-memory-mcp.mjs')), true);
  assert.equal(await fileExists(docsPath), true);

  for (const installer of ['install-aw-unix.sh', 'install-aw-windows.ps1']) {
    const contents = await readFile(join(repoRoot, 'scripts', installer), 'utf8');
    assert.match(contents, /scripts\/aw-memory-mcp\.mjs/, `${installer} prints the server path`);
    assert.match(contents, /project-memory-mcp\.md/, `${installer} points to the setup docs`);
    assert.doesNotMatch(contents, /config\.toml|\.mcp\.json|claude mcp add/, `${installer} must not write MCP config`);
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
