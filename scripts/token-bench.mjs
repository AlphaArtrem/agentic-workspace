#!/usr/bin/env node
// Read-only local transcript token benchmark across Claude Code, Codex, Antigravity,
// and optionally OpenCode. Never outputs prompt or message text; refuses to write
// inside any git working tree.
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  cursorStatus,
  readAntigravityTranscripts,
  readClaudeTranscripts,
  readCodexTranscripts,
  readCopilotTranscripts,
  readOpenCodeTranscripts,
} from './lib/token-bench/readers.mjs';
import { buildReport, formatHumanReport } from './lib/token-bench/report.mjs';

const VALID_APPS = new Set(['claude', 'codex', 'cursor', 'copilot', 'antigravity', 'opencode', 'all']);

const USAGE = `Usage:
  token-bench report [--days <N>] [--app <claude|codex|cursor|copilot|antigravity|opencode|all>] [--json] [--out <dir>] [--no-write] [--claude-dir <dir>] [--codex-dir <dir>] [--copilot-dir <dir>] [--antigravity-dir <dir>] [--gemini-dir <dir>] [--opencode-db <path>]
  token-bench --help`;

class UsageError extends Error {}

function parseArgs(argv) {
  const valueFlags = new Set([
    '--days',
    '--app',
    '--out',
    '--claude-dir',
    '--codex-dir',
    '--copilot-dir',
    '--antigravity-dir',
    '--gemini-dir',
    '--opencode-db',
  ]);
  const boolFlags = new Set(['--json', '--no-write', '--help', '-h']);

  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (valueFlags.has(arg)) {
      if (argv[i + 1] === undefined) throw new UsageError(`${arg} needs a value`);
      flags[arg] = argv[(i += 1)];
    } else if (boolFlags.has(arg)) {
      flags[arg] = true;
    } else if (arg.startsWith('-')) {
      throw new UsageError(`unknown option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}

function resolveTargetWithRealAncestor(targetDir) {
  let current = resolve(targetDir);
  const missingSuffix = [];
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    missingSuffix.unshift(basename(current));
    current = parent;
  }
  const realAncestor = existsSync(current) ? realpathSync(current) : current;
  return {
    realAncestor,
    resolvedTarget: missingSuffix.length > 0 ? join(realAncestor, ...missingSuffix) : realAncestor,
  };
}

function isInsideGitWorkTree(targetDir) {
  const { realAncestor, resolvedTarget } = resolveTargetWithRealAncestor(targetDir);

  let dir = resolvedTarget;
  while (true) {
    if (existsSync(join(dir, '.git'))) return true;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  try {
    const out = execFileSync('git', ['-C', realAncestor, 'rev-parse', '--is-inside-work-tree'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (out.trim() === 'true') return true;
  } catch {
    // Not inside a git work tree.
  }

  return false;
}

async function writeAtomicJson(outDir, payload) {
  const { resolvedTarget } = resolveTargetWithRealAncestor(outDir);
  await mkdir(resolvedTarget, { recursive: true });
  const dest = join(resolvedTarget, 'latest.json');
  const tmp = join(resolvedTarget, `latest.json.tmp.${process.pid}.${Date.now()}`);
  try {
    await writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    await rename(tmp, dest);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
  return dest;
}

export async function main(argv = process.argv.slice(2)) {
  const { flags, positional } = parseArgs(argv);
  if (flags['--help'] || flags['-h']) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }

  const command = positional[0];
  if (command !== 'report' || positional.length > 1) {
    throw new UsageError(command ? `unknown command: ${command}` : 'missing command: report');
  }

  const rawDays = flags['--days'] ?? '30';
  if (!/^[1-9]\d*$/.test(rawDays)) {
    throw new UsageError(`--days must be a positive integer (got "${rawDays}")`);
  }
  const days = Number(rawDays);

  const app = flags['--app'] ?? 'all';
  if (!VALID_APPS.has(app)) {
    throw new UsageError(`--app must be one of claude, codex, cursor, copilot, antigravity, opencode, all (got "${app}")`);
  }

  const noWrite = Boolean(flags['--no-write']);
  const outDir = flags['--out'] ?? join(homedir(), '.cache', 'aw-token-bench');
  if (!noWrite && isInsideGitWorkTree(outDir)) {
    process.stderr.write(`Error: refusing to write token-bench output inside a git working tree: ${outDir}\n`);
    return 1;
  }

  const nowMs = Date.now();
  const includeAll = app === 'all';
  const results = [];

  if (includeAll || app === 'claude') {
    results.push(await readClaudeTranscripts({
      ...(flags['--claude-dir'] ? { rootDir: resolve(flags['--claude-dir']) } : {}),
      days,
      nowMs,
    }));
  }
  if (includeAll || app === 'codex') {
    results.push(await readCodexTranscripts({
      ...(flags['--codex-dir'] ? { rootDir: resolve(flags['--codex-dir']) } : {}),
      days,
      nowMs,
    }));
  }
  if (includeAll || app === 'antigravity') {
    results.push(await readAntigravityTranscripts({
      ...(flags['--gemini-dir'] ? { geminiDir: resolve(flags['--gemini-dir']) } : {}),
      ...(flags['--antigravity-dir'] ? { rootDirs: [resolve(flags['--antigravity-dir'])] } : {}),
      days,
      nowMs,
    }));
  }
  if (includeAll || app === 'opencode') {
    results.push(await readOpenCodeTranscripts({
      ...(flags['--opencode-db'] ? { dbPath: resolve(flags['--opencode-db']) } : {}),
      days,
      nowMs,
      include: app === 'opencode',
    }));
  }
  if (includeAll || app === 'cursor') {
    results.push(cursorStatus());
  }
  if (includeAll || app === 'copilot') {
    results.push(await readCopilotTranscripts({
      ...(flags['--copilot-dir'] ? { rootDir: resolve(flags['--copilot-dir']) } : {}),
      days,
      nowMs,
    }));
  }

  const report = buildReport({ appResults: results, days });

  if (!noWrite) {
    await writeAtomicJson(outDir, report);
  }

  if (flags['--json']) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(formatHumanReport(report));
  }

  return 0;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      if (err instanceof UsageError) {
        process.stderr.write(`Error: ${err.message}\n${USAGE}\n`);
      } else {
        process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
      }
      process.exitCode = 1;
    },
  );
}
