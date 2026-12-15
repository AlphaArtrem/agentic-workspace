#!/usr/bin/env node
// `aw-memory board`: read-only live board for `aw-memory swarm` runs (localhost only).
// Exit codes: 0 ok, 1 failed, 2 usage error.
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { authUrl, boardRunning, createBoardServer, readBoardFile } from './lib/swarm-board-server.mjs';
import { signalKillSync } from './lib/process-supervisor.mjs';

const USAGE = [
  'Usage: aw-memory board [options]',
  '  aw-memory board [--port N] [--idle-ttl-ms N] [--no-open] [--status] [--stop]',
  '  (no flag)       start the board, print its URL, open the browser, exit after the idle TTL',
  '  --port N        listen port on 127.0.0.1 (default: any free port)',
  '  --idle-ttl-ms N exit after this long with no live workers and no viewers (default 1800000)',
  '  --no-open       do not open a browser',
  '  --status        say whether a board is running and print its URL',
  '  --stop          stop the running board',
].join('\n');

export class UsageError extends Error {}

const VALUE_FLAGS = { '--port': 'port', '--idle-ttl-ms': 'idleTtlMs' };
const BOOLEAN_FLAGS = { '--no-open': 'noOpen', '--status': 'status', '--stop': 'stop', '--help': 'help' };

function parseNumber(flag, text, { min, max }) {
  if (!/^\d+$/.test(text)) throw new UsageError(`${flag} needs a whole number`);
  const value = Number(text);
  if (value < min || value > max) throw new UsageError(`${flag} must be between ${min} and ${max}`);
  return value;
}

export function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (VALUE_FLAGS[arg]) {
      if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new UsageError(`${arg} needs a value`);
      const limits = arg === '--port' ? { min: 0, max: 65535 } : { min: 1, max: 86_400_000 };
      flags[VALUE_FLAGS[arg]] = parseNumber(arg, argv[(i += 1)], limits);
    } else if (BOOLEAN_FLAGS[arg]) {
      flags[BOOLEAN_FLAGS[arg]] = true;
    } else {
      throw new UsageError(`unknown option: ${arg}`);
    }
  }
  if (flags.status && flags.stop) throw new UsageError('--status and --stop cannot be combined');
  return flags;
}

// Best effort: the URL is printed too, so a failed open is reported, not fatal.
function openBrowser(url, stderr) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', (error) => stderr.write(`aw-memory board: could not open a browser: ${error.message}\n`));
  child.unref();
}

async function status({ env, stdout }) {
  const info = await boardRunning(env);
  stdout.write(info ? `running: ${authUrl(info)}\n` : 'not running\n');
  return 0;
}

async function stop({ env, stdout, stderr }) {
  const info = await boardRunning(env);
  if (!info) {
    stdout.write('not running\n');
    return 0;
  }
  // boardRunning confirmed the pid is alive AND answers /healthz on the recorded port.
  const error = signalKillSync(info.pid, 'SIGTERM', { group: false });
  if (error) {
    stderr.write(`aw-memory board: cannot stop pid ${info.pid}: ${error.message}\n`);
    return 1;
  }
  stdout.write(`stopped pid ${info.pid}\n`);
  return 0;
}

async function start(flags, { env, stdout, stderr }) {
  if (await boardRunning(env)) {
    const info = readBoardFile(env);
    stdout.write(`already running: ${authUrl(info)}\n`);
    if (!flags.noOpen) openBrowser(authUrl(info), stderr);
    return 0;
  }
  const board = await createBoardServer({ env, port: flags.port ?? 0, idleTtlMs: flags.idleTtlMs });
  const url = authUrl({ url: board.url, token: board.token });
  stdout.write(`${url}\n`);
  if (!flags.noOpen) openBrowser(url, stderr);
  await new Promise((resolve) => {
    const stopNow = () => board.close().then(resolve, (error) => {
      stderr.write(`aw-memory board: shutdown failed: ${error.message}\n`);
      resolve();
    });
    process.once('SIGTERM', stopNow);
    process.once('SIGINT', stopNow);
    board.server.once('close', resolve); // idle exit closes the server
  });
  return 0;
}

export async function main(argv, { env = process.env, stdout = process.stdout, stderr = process.stderr } = {}) {
  try {
    const flags = parseArgs(argv);
    if (flags.help) {
      stdout.write(`${USAGE}\n`);
      return 0;
    }
    if (flags.status) return await status({ env, stdout });
    if (flags.stop) return await stop({ env, stdout, stderr });
    return await start(flags, { env, stdout, stderr });
  } catch (error) {
    if (error instanceof UsageError) {
      stderr.write(`aw-memory board: ${error.message}\n${USAGE}\n`);
      return 2;
    }
    stderr.write(`aw-memory board: ${error.code ? `${error.code}: ` : ''}${error.message}\n`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main(process.argv.slice(2));
}
