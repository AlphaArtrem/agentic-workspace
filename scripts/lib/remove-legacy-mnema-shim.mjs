import { constants, fstatSync, lstatSync, openSync, readFileSync, closeSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const SIGNATURES = {
  mnema: /^#!\/bin\/sh\n# aw command shim \(agentic-workspace\)\nexec node "[^"\r\n]+\/scripts\/aw-memory\.mjs" "\$@"\n(?![\s\S])/,
  'mnema.cmd': /^@echo off\r\nrem aw command shim \(agentic-workspace\)\r\nnode "[^"\r\n]+\\scripts\\aw-memory\.mjs" %\*\r\n(?![\s\S])/,
};

function sameFile(first, second) {
  return second.isFile() && first.dev === second.dev && first.ino === second.ino;
}

function removeLegacyShim(path, signature) {
  try {
    const before = lstatSync(path);
    if (!before.isFile() || before.size > 8192) return;
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      if (!sameFile(before, fstatSync(fd)) || !signature.test(readFileSync(fd, 'utf8'))) return;
      if (!sameFile(before, lstatSync(path))) return;
      unlinkSync(path);
      console.log(`Removed legacy AW Memory shim ${path}`);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ELOOP') throw error;
  }
}

const [binDir, name] = process.argv.slice(2);
if (!binDir || !Object.hasOwn(SIGNATURES, name)) throw new Error('Expected a bin directory and a legacy shim name');
removeLegacyShim(join(binDir, name), SIGNATURES[name]);
