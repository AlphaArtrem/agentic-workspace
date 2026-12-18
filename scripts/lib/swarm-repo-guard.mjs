// Read-only workers must leave the checkout exactly as they found it. Capability flags and launch flags can
// be wrong or bypassed (a user attestation, a tool that writes anyway), so after a read-only wave the
// orchestrator compares a fingerprint of the working tree taken before and after, and fails the wave's
// finished tasks when anything changed. The swarm's own state lives under .aw/, which is excluded.
//
// Covered: tracked, untracked and git-ignored files (ignored directories by their own timestamp, ignored files
// by size and mtime), where each symlink points, and the repository's hooks, config and info files.
// Limits, stated plainly: edits inside an ignored directory, `.aw/` (the swarm's own state lives there) and
// submodule contents are not seen; a change is not attributed to one task because
// wave-1 workers share the checkout; an edit by you or another program while the wave runs is
// indistinguishable from a worker's and is reported the same way.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

const STATUS_ARGS = ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored=traditional', '--ignore-submodules=all', '--', '.', ':(exclude).aw'];
const HASH_CHUNK = 200;
const MAX_REPORTED_PATHS = 20;

// Every path git reports changed (tracked or untracked), keyed to its status code and content hash.
// { ok: true, head, entries: Map<path, string> } or { ok: false, error }.
export function repoFingerprint(git, cwd) {
  const head = git(['rev-parse', 'HEAD'], { cwd });
  const status = git(STATUS_ARGS, { cwd });
  if (head.status !== 0 || status.status !== 0) return { ok: false, error: (status.stderr || head.stderr || 'git failed').trim().slice(0, 200) };
  const tokens = status.stdout.split('\0').filter(Boolean);
  const entries = new Map();
  for (let i = 0; i < tokens.length; i += 1) {
    const code = tokens[i].slice(0, 2);
    const path = tokens[i].slice(3);
    entries.set(path, code);
    // A rename or copy carries its origin as the next token.
    if (/[RC]/.test(code)) {
      i += 1;
      if (tokens[i]) entries.set(tokens[i], `${code}-from`);
    }
  }
  const isLink = (path) => { try { return lstatSync(join(cwd, path)).isSymbolicLink(); } catch { return false; } };
  const files = [...entries.keys()].filter((path) => entries.get(path) !== '!!' && !isLink(path) && existsSync(join(cwd, path)) && lstatSync(join(cwd, path)).isFile());
  const hashes = new Map();
  for (let i = 0; i < files.length; i += HASH_CHUNK) {
    const chunk = files.slice(i, i + HASH_CHUNK);
    const hashed = git(['hash-object', '--', ...chunk], { cwd });
    if (hashed.status !== 0) return { ok: false, error: hashed.stderr.trim().slice(0, 200) || 'git hash-object failed' };
    hashed.stdout.split('\n').filter(Boolean).forEach((hash, index) => hashes.set(chunk[index], hash));
  }
  const withHash = new Map([...entries].map(([path, code]) => [path, `${code}:${hashes.get(path) ?? cheapState(cwd, path)}`]));
  for (const [path, state] of gitInternals(git, cwd)) withHash.set(path, state);
  return { ok: true, head: head.stdout.trim(), entries: withHash };
}

// Symlink target, or size and mtime for ignored files and directories (no content read), or 'none'.
function cheapState(cwd, path) {
  try {
    const stat = lstatSync(join(cwd, path));
    return stat.isSymbolicLink() ? `link:${readlinkSync(join(cwd, path))}` : `${stat.size}:${stat.mtimeMs}`;
  } catch {
    return 'none';
  }
}

// Hooks, config and exclude files under the git directories: a worker that plants one gets code run later.
function gitInternals(git, cwd) {
  const out = new Map();
  for (const flag of ['--git-dir', '--git-common-dir']) {
    const found = git(['rev-parse', flag], { cwd });
    if (found.status !== 0) continue;
    const dir = isAbsolute(found.stdout.trim()) ? found.stdout.trim() : resolve(cwd, found.stdout.trim());
    const files = ['config', 'info/exclude', ...listFiles(join(dir, 'hooks')).map((name) => `hooks/${name}`)];
    for (const rel of files) {
      try {
        out.set(`.git(${flag})/${rel}`, `git:${createHash('sha256').update(readFileSync(join(dir, rel))).digest('hex')}`);
      } catch {
        out.set(`.git(${flag})/${rel}`, 'git:none'); // absent is a state too: creating it is a change
      }
    }
  }
  return out;
}

function listFiles(dir) {
  try { return readdirSync(dir); } catch { return []; }
}

// Sorted paths whose state differs between two fingerprints ('HEAD' when the checked-out commit moved).
export function changedPaths(before, after) {
  const changed = new Set();
  if (before.head !== after.head) changed.add('HEAD');
  for (const path of new Set([...before.entries.keys(), ...after.entries.keys()])) {
    if (before.entries.get(path) !== after.entries.get(path)) changed.add(path);
  }
  return [...changed].sort();
}

export const describeViolation = (paths) => {
  const shown = paths.slice(0, MAX_REPORTED_PATHS).join(', ');
  return `read-only workers changed the checkout during the wave: ${shown}${paths.length > MAX_REPORTED_PATHS ? `, and ${paths.length - MAX_REPORTED_PATHS} more` : ''}`;
};
