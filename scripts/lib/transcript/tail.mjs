// Reads the complete lines a growing file gained since the last call. A trailing partial line is held back
// until its newline arrives; a file that shrank (rotated or rewritten) is read again from the start.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

export function createFileTail(file, { maxChunk = 1024 * 1024 } = {}) {
  let offset = 0;
  let carry = '';
  // A multi-byte character can straddle two reads; the decoder holds its first bytes until the rest arrive.
  let decoder = new StringDecoder('utf8');
  return {
    read() {
      let fd;
      try {
        fd = openSync(file, 'r');
      } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
      }
      try {
        const stat = fstatSync(fd);
        if (!stat.isFile()) return [];
        if (stat.size < offset) { offset = 0; carry = ''; decoder = new StringDecoder('utf8'); }
        const lines = [];
        while (offset < stat.size) {
          const length = Math.min(maxChunk, stat.size - offset);
          const buffer = Buffer.alloc(length);
          const got = readSync(fd, buffer, 0, length, offset);
          if (got <= 0) break;
          offset += got;
          const text = carry + decoder.write(buffer.subarray(0, got));
          const parts = text.split('\n');
          carry = parts.pop() ?? '';
          for (const part of parts) if (part.trim() !== '') lines.push(part);
        }
        return lines;
      } finally {
        closeSync(fd);
      }
    },
    // Whatever is left after the last newline (a final line the app never terminated).
    flush() {
      const rest = carry.trim();
      carry = '';
      return rest ? [rest] : [];
    },
  };
}
