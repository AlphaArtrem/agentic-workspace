// Per-worker transcripts for the swarm board: redacted, line-buffered, capped, kept in the git-ignored
// thread cache (.aw/memory/cache/threads/<thread>/transcripts/<worker>.log; `*.log` is in .gitignore).
// Redaction runs BEFORE anything touches disk, and again when the board serves a tail, so a transcript that
// somehow holds a secret never leaves the machine's cache unmasked.
import { closeSync, constants as fsConstants, fstatSync, mkdirSync, openSync, readSync, writeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const MAX_TRANSCRIPT_BYTES = 2 * 1024 * 1024;
export const MAX_TAIL_BYTES = 64 * 1024;
const MAX_PENDING_LINE = 64 * 1024;
const HOLD_BACK = 256; // when a long line is flushed early, keep this much so a secret split at the cut is still caught
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MASK = '[REDACTED]';
const SECRET_ENV_NAME = /key|token|secret|password|passwd|auth|credential/i;

const PATTERNS = [
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, // OpenAI / Anthropic style keys
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // JWT
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/gi,
];
// label = value where the label looks secret and the value contains a letter (so token COUNTS stay visible).
// No left prefix is matched (the text before the label word stays as it is anyway) and the right side is bounded
// (128), which keeps this linear on very long runs of word characters.
const LABELLED = /((?:key|token|secret|password|passwd|auth)[A-Za-z0-9_.-]{0,128}["']?\s*[:=]\s*["']?)(?=[^\s"',}]*[A-Za-z])[^\s"',}]{6,}/gi;
const PRIVATE_KEY_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const PRIVATE_KEY_END = /-----END [A-Z ]*PRIVATE KEY-----/;
// A whole multi-line PEM private key block; with no END marker (cut off) it masks to the end of the text.
const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;

// Values of credential-looking variables in the worker's environment, to be masked wherever they appear.
export function secretValuesFromEnv(env = {}) {
  return Object.entries(env)
    .filter(([name, value]) => SECRET_ENV_NAME.test(name) && typeof value === 'string' && value.length >= 8)
    .map(([, value]) => value);
}

export function redactSecrets(text, secrets = []) {
  let out = String(text);
  for (const secret of secrets) if (secret && out.includes(secret)) out = out.split(secret).join(MASK);
  out = out.replace(PRIVATE_KEY_BLOCK, MASK);
  for (const pattern of PATTERNS) out = out.replace(pattern, MASK);
  return out.replace(LABELLED, `$1${MASK}`);
}

// Claude prints one JSON envelope (usage, timings, session ids) when it finishes; the transcript shows what
// the worker said (`result`), and the numbers live in the usage fields. Anything else is shown as printed.
export function readableOutput(harness, stdout) {
  const text = String(stdout ?? '');
  if (harness !== 'claude' || !/^\s*\{/.test(text)) return text;
  try {
    const doc = JSON.parse(text);
    if (doc && typeof doc.result === 'string') return `${doc.is_error === true ? '[error] ' : ''}${doc.result}\n`;
  } catch {
    // Not a JSON envelope (cut at the output cap, or another format): show it as printed.
  }
  return text;
}

export const transcriptDir = (repo, threadId) => {
  if (!ID_RE.test(threadId) || threadId.includes('..')) throw new Error(`invalid thread id: ${String(threadId).slice(0, 40)}`);
  return join(resolve(repo), '.aw', 'memory', 'cache', 'threads', threadId, 'transcripts');
};

export const transcriptPath = (repo, threadId, workerId) => {
  if (!ID_RE.test(workerId) || workerId.includes('..')) throw new Error(`invalid worker id: ${String(workerId).slice(0, 40)}`);
  return join(transcriptDir(repo, threadId), `${workerId}.log`);
};

// Normalised events of the same worker (aw.transcript.v1 JSON lines), what the board's transcript view reads.
// Named `.events.log` so the existing `*.log` ignore rule keeps it out of git.
export const transcriptEventsPath = (repo, threadId, workerId) => transcriptPath(repo, threadId, workerId).replace(/\.log$/, '.events.log');

// Appends redacted complete lines. stdout and stderr keep separate partial-line buffers, so a half line from
// one never splices into the other. Returns { write(stream, chunk), end(), bytes() }.
export function createTranscriptWriter({ file, secrets = [], maxBytes = MAX_TRANSCRIPT_BYTES, append = false }) {
  mkdirSync(dirname(file), { recursive: true });
  // One descriptor for the whole run, opened without following a symlink someone planted at the path,
  // always 0600 (also on a retry that appends).
  let fd = openSync(file, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_NOFOLLOW | (append ? fsConstants.O_APPEND : fsConstants.O_TRUNC), 0o600);
  const put = (text) => { if (fd !== null) writeSync(fd, text); };
  const pending = { stdout: '', stderr: '' };
  let written = 0;
  let truncated = false;
  let inPrivateKey = false;

  const emitLine = (stream, line) => {
    if (truncated) return;
    let text;
    if (inPrivateKey) {
      if (PRIVATE_KEY_END.test(line)) inPrivateKey = false;
      text = MASK;
    } else if (PRIVATE_KEY_BEGIN.test(line)) {
      inPrivateKey = !PRIVATE_KEY_END.test(line);
      text = MASK;
    } else {
      text = redactSecrets(line, secrets);
    }
    const out = `${stream === 'stderr' ? '[stderr] ' : ''}${text}\n`;
    const room = maxBytes - written;
    if (Buffer.byteLength(out) > room) {
      put('[transcript truncated: size cap reached]\n');
      truncated = true;
      return;
    }
    put(out);
    written += Buffer.byteLength(out);
  };

  const drain = (stream, final) => {
    let buf = pending[stream];
    let index = buf.indexOf('\n');
    while (index >= 0) {
      emitLine(stream, buf.slice(0, index));
      buf = buf.slice(index + 1);
      index = buf.indexOf('\n');
    }
    if (final && buf) { emitLine(stream, buf); buf = ''; }
    else if (buf.length > MAX_PENDING_LINE) { emitLine(stream, buf.slice(0, -HOLD_BACK)); buf = buf.slice(-HOLD_BACK); }
    pending[stream] = buf;
  };

  return {
    write(stream, chunk) {
      const key = stream === 'stderr' ? 'stderr' : 'stdout';
      pending[key] += String(chunk);
      drain(key, false);
    },
    end() {
      drain('stdout', true); drain('stderr', true);
      if (fd !== null) { closeSync(fd); fd = null; }
    },
    bytes: () => written,
  };
}

// Last `maxBytes` of a transcript, opened without following symlinks. Returns { text, size, truncated } or null.
export function readTranscriptTail(file, maxBytes = MAX_TAIL_BYTES, secrets = []) {
  let fd;
  try {
    fd = openSync(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile()) return null;
    const start = Math.max(0, stat.size - maxBytes);
    const buffer = Buffer.alloc(stat.size - start);
    const read = readSync(fd, buffer, 0, buffer.length, start);
    let text = buffer.subarray(0, read).toString('utf8');
    if (start > 0) text = text.slice(text.indexOf('\n') + 1); // drop the cut first line
    return { text: redactSecrets(text, secrets), size: stat.size, truncated: start > 0 };
  } catch (error) {
    if (['ENOENT', 'ELOOP', 'EACCES', 'EPERM', 'ENOTDIR', 'EISDIR', 'ENXIO'].includes(error.code)) return null;
    throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
