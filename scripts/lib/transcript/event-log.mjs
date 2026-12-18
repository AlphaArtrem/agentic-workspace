// Append-only JSON-lines log of normalised transcript events for one worker. The orchestrator writes it while
// the worker runs; the board reads it by byte offset, so a viewer polling every second only ever parses what
// is new. It lives next to the plain-text transcript in the git-ignored thread cache, mode 0600, and is opened
// without following symlinks. Secrets are masked before a line is written.
import { closeSync, constants as fsConstants, fstatSync, mkdirSync, openSync, readSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { registerSecrets, sanitizeEvent } from './events.mjs';

export const MAX_LOG_BYTES = 8 * 1024 * 1024;
const RESERVE = 400;
export const MAX_READ_BYTES = 1024 * 1024;

export function createEventLog({ file, secrets = [], maxBytes = MAX_LOG_BYTES, append = false, now = () => new Date() }) {
  mkdirSync(dirname(file), { recursive: true });
  const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_NOFOLLOW | (append ? fsConstants.O_APPEND : fsConstants.O_TRUNC);
  const fd = openSync(file, flags, 0o600);
  let bytes = append ? fstatSync(fd).size : 0;
  let seq = 0;
  let capped = false;
  let closed = false;
  const unregister = registerSecrets(secrets);
  // Ordinary events stop RESERVE bytes early so the closing note always fits and the file never exceeds maxBytes.
  const writeLine = (event, limit = maxBytes - RESERVE) => {
    const line = `${JSON.stringify(event)}\n`;
    const size = Buffer.byteLength(line);
    if (bytes + size > limit) return false;
    writeSync(fd, line);
    bytes += size;
    return true;
  };
  return {
    emit(raw) {
      if (closed) return false;
      const event = sanitizeEvent(raw, secrets);
      if (!event) return false;
      event.seq = ++seq;
      event.ts ??= now().toISOString();
      if (writeLine(event)) return true;
      if (!capped) {
        capped = true;
        writeLine({ kind: 'note', level: 'warn', seq: ++seq, ts: now().toISOString(), text: 'Transcript log reached its size limit; later events are not kept.' }, maxBytes);
      }
      return false;
    },
    get bytes() { return bytes; },
    end() {
      if (closed) return;
      closed = true;
      unregister();
      closeSync(fd);
    },
  };
}

// Events from byte `offset` up to the last complete line (at most MAX_READ_BYTES). `next` is the offset to ask
// for next time; `size` is the file size now, so a caller knows whether it has caught up.
export function readEventsFrom(file, offset = 0, maxBytes = MAX_READ_BYTES) {
  let fd;
  try {
    fd = openSync(file, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | (fsConstants.O_NONBLOCK ?? 0));
  } catch (error) {
    if (error.code === 'ENOENT') return { events: [], next: 0, size: 0 };
    throw error;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return { events: [], next: 0, size: 0 }; // a FIFO or device planted at the path
    const size = stat.size;
    const start = Math.min(Math.max(0, Math.trunc(offset) || 0), size);
    const length = Math.min(maxBytes, size - start);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, start);
    const lastNewline = buffer.lastIndexOf(0x0a);
    if (lastNewline < 0) return { events: [], next: start, size };
    const events = [];
    for (const line of buffer.subarray(0, lastNewline).toString('utf8').split('\n')) {
      if (!line) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed && typeof parsed === 'object') events.push(parsed);
      } catch {
        // A damaged line is skipped, never fatal for the rest of the log.
      }
    }
    return { events, next: start + lastNewline + 1, size };
  } finally {
    closeSync(fd);
  }
}
