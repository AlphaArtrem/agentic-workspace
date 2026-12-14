#!/usr/bin/env node
import { chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const VSCODE_AGENTS_MD_KEY = 'chat.useAgentsMdFile';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function defaultVscodeUserDir({
  platform = process.platform,
  env = process.env,
  home,
} = {}) {
  const custom = typeof env?.AW_VSCODE_USER_DIR === 'string' ? env.AW_VSCODE_USER_DIR.trim() : '';
  if (custom !== '') {
    return resolve(custom);
  }
  const rawAwHome = typeof env?.AW_HOME === 'string' ? env.AW_HOME.trim() : '';
  const rawHome = typeof env?.HOME === 'string' ? env.HOME.trim() : '';
  const rawUserProfile = typeof env?.USERPROFILE === 'string' ? env.USERPROFILE.trim() : '';
  const resolvedHome = home || rawAwHome || rawHome || rawUserProfile || homedir();
  const baseHome = (platform === 'win32' ? rawUserProfile : '') || rawHome || rawUserProfile || '';
  const awHomeIsolated = Boolean(rawAwHome && (!baseHome || resolve(rawAwHome) !== resolve(baseHome)));
  const explicitHomeIsolated = Boolean(home && baseHome && resolve(home) !== resolve(baseHome));
  const ignoreProfileEnv = awHomeIsolated || explicitHomeIsolated;

  if (platform === 'darwin') {
    return join(resolvedHome, 'Library', 'Application Support', 'Code', 'User');
  }
  if (platform === 'win32') {
    const appData = !ignoreProfileEnv && typeof env?.APPDATA === 'string' && env.APPDATA.trim() !== ''
      ? env.APPDATA
      : join(resolvedHome, 'AppData', 'Roaming');
    return join(appData, 'Code', 'User');
  }
  const xdgConfig = !ignoreProfileEnv && typeof env?.XDG_CONFIG_HOME === 'string' && env.XDG_CONFIG_HOME.trim() !== ''
    ? env.XDG_CONFIG_HOME
    : join(resolvedHome, '.config');
  return join(xdgConfig, 'Code', 'User');
}

export function defaultVscodeSettingsPath(options = {}) {
  return join(defaultVscodeUserDir(options), 'settings.json');
}

function readStringEnd(text, startIdx) {
  let i = startIdx + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '"') {
      return i + 1;
    }
    i += 1;
  }
  throw new SyntaxError('Unterminated string literal in JSONC');
}

function stripJsoncComments(text) {
  let out = '';
  let i = text.startsWith('\uFEFF') ? 1 : 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      const end = readStringEnd(text, i);
      out += text.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n' && text[i] !== '\r') {
        i += 1;
      }
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      if (close === -1) {
        throw new SyntaxError('Unterminated block comment in JSONC');
      }
      out += ' ';
      i = close + 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function stripTrailingCommas(noComments) {
  let out = '';
  let i = 0;
  while (i < noComments.length) {
    const ch = noComments[i];
    if (ch === '"') {
      const end = readStringEnd(noComments, i);
      out += noComments.slice(i, end);
      i = end;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < noComments.length && /\s/.test(noComments[j])) {
        j += 1;
      }
      if (noComments[j] === '}' || noComments[j] === ']') {
        i += 1;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function parseJsoncObject(text) {
  if (typeof text !== 'string') {
    throw new TypeError('JSONC input must be a string');
  }
  const clean = stripTrailingCommas(stripJsoncComments(text));
  const parsed = JSON.parse(clean);
  if (!isPlainObject(parsed)) {
    throw new TypeError('VS Code settings must be a JSON object');
  }
  return parsed;
}

function skipWhitespaceAndComments(text, startIdx) {
  let i = startIdx;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n' && text[i] !== '\r') {
        i += 1;
      }
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      if (close === -1) {
        throw new SyntaxError('Unterminated block comment in JSONC');
      }
      i = close + 2;
      continue;
    }
    break;
  }
  return i;
}

function skipJsoncValue(text, startIdx) {
  const first = text[startIdx];
  if (first === '"') {
    return readStringEnd(text, startIdx);
  }
  if (first === '{' || first === '[') {
    let depth = 0;
    let i = startIdx;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '"') {
        i = readStringEnd(text, i);
        continue;
      }
      if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
        i = skipWhitespaceAndComments(text, i);
        continue;
      }
      if (ch === '{' || ch === '[') {
        depth += 1;
      } else if (ch === '}' || ch === ']') {
        depth -= 1;
        if (depth === 0) {
          return i + 1;
        }
      }
      i += 1;
    }
    throw new SyntaxError('Unterminated composite value in JSONC');
  }
  let i = startIdx;
  while (i < text.length) {
    const ch = text[i];
    if (/[\s,\}\]]/.test(ch)) break;
    if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) break;
    i += 1;
  }
  return i;
}

function inspectRootObject(text) {
  let pos = text.startsWith('\uFEFF') ? 1 : 0;
  pos = skipWhitespaceAndComments(text, pos);
  if (text[pos] !== '{') {
    throw new SyntaxError('Expected root object opening brace');
  }
  const openBraceIdx = pos;
  pos = skipWhitespaceAndComments(text, pos + 1);
  const properties = [];
  let closeBraceIdx = -1;

  while (pos < text.length) {
    if (text[pos] === '}') {
      closeBraceIdx = pos;
      break;
    }
    if (text[pos] !== '"') {
      throw new SyntaxError(`Expected property key string at offset ${pos}`);
    }
    const keyStart = pos;
    const keyEnd = readStringEnd(text, pos);
    const key = JSON.parse(text.slice(keyStart, keyEnd));
    pos = skipWhitespaceAndComments(text, keyEnd);
    if (text[pos] !== ':') {
      throw new SyntaxError(`Expected ':' after key at offset ${pos}`);
    }
    const colonIdx = pos;
    pos = skipWhitespaceAndComments(text, pos + 1);
    const valueStart = pos;
    const valueEnd = skipJsoncValue(text, pos);
    pos = skipWhitespaceAndComments(text, valueEnd);
    let commaIdx = -1;
    if (text[pos] === ',') {
      commaIdx = pos;
      pos = skipWhitespaceAndComments(text, pos + 1);
    }
    properties.push({ key, keyStart, colonIdx, valueStart, valueEnd, commaIdx });
  }

  if (closeBraceIdx === -1) {
    throw new SyntaxError('Unterminated root object in JSONC');
  }
  return { openBraceIdx, closeBraceIdx, properties };
}

function detectEol(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function lineInfoAt(text, idx) {
  const prevNl = text.lastIndexOf('\n', idx - 1);
  const lineStart = prevNl === -1 ? 0 : prevNl + 1;
  const beforeOnLine = text.slice(lineStart, idx);
  return { lineStart, beforeOnLine };
}

function detectPropertyIndent(text, properties) {
  for (const prop of properties) {
    const { beforeOnLine } = lineInfoAt(text, prop.keyStart);
    if (/^[ \t]*$/.test(beforeOnLine) && beforeOnLine.length > 0) {
      return beforeOnLine;
    }
  }
  return '  ';
}

function insertAgentsMdProperty(text) {
  const { openBraceIdx, closeBraceIdx, properties } = inspectRootObject(text);
  const eol = detectEol(text);
  const propLine = `"${VSCODE_AGENTS_MD_KEY}": true`;
  const closeLine = lineInfoAt(text, closeBraceIdx);
  const closeOnOwnLine = /^[ \t]*$/.test(closeLine.beforeOnLine)
    && text.slice(openBraceIdx, closeBraceIdx).includes('\n');

  if (properties.length === 0) {
    const propIndent = `${closeOnOwnLine ? closeLine.beforeOnLine : ''}  `;
    if (closeOnOwnLine) {
      const insertAt = closeLine.lineStart;
      return `${text.slice(0, insertAt)}${propIndent}${propLine}${eol}${text.slice(insertAt)}`;
    }
    const inside = text.slice(openBraceIdx + 1, closeBraceIdx);
    if (/^[ \t]*$/.test(inside)) {
      return `${text.slice(0, openBraceIdx + 1)}${eol}${propIndent}${propLine}${eol}${text.slice(closeBraceIdx)}`;
    }
    return `${text.slice(0, closeBraceIdx)}${eol}${propIndent}${propLine}${eol}${text.slice(closeBraceIdx)}`;
  }

  const last = properties[properties.length - 1];
  const hadTrailingComma = last.commaIdx !== -1;
  const propIndent = detectPropertyIndent(text, properties);

  if (closeOnOwnLine) {
    const commaPart = hadTrailingComma ? ',' : '';
    const insertAt = closeLine.lineStart;
    if (hadTrailingComma) {
      return `${text.slice(0, insertAt)}${propIndent}${propLine}${commaPart}${eol}${text.slice(insertAt)}`;
    }
    return (
      text.slice(0, last.valueEnd)
      + ','
      + text.slice(last.valueEnd, insertAt)
      + propIndent
      + propLine
      + eol
      + text.slice(insertAt)
    );
  }

  const suffixComma = hadTrailingComma ? ',' : '';
  if (hadTrailingComma) {
    const afterComma = text.slice(last.commaIdx + 1, closeBraceIdx);
    const space = afterComma.length > 0 ? '' : ' ';
    return `${text.slice(0, closeBraceIdx)}${space}${propLine}${suffixComma}${text.slice(closeBraceIdx)}`;
  }
  return (
    text.slice(0, last.valueEnd)
    + ', '
    + text.slice(last.valueEnd, closeBraceIdx).replace(/^[ \t]+/, '')
    + propLine
    + text.slice(closeBraceIdx)
  );
}

function removeAgentsMdProperty(text) {
  const { properties } = inspectRootObject(text);
  let targetIdx = -1;
  for (let i = properties.length - 1; i >= 0; i -= 1) {
    if (properties[i].key === VSCODE_AGENTS_MD_KEY) {
      targetIdx = i;
      break;
    }
  }
  if (targetIdx === -1) return text;

  const prop = properties[targetIdx];
  const prev = targetIdx > 0 ? properties[targetIdx - 1] : null;
  const endTokenIdx = prop.commaIdx !== -1 ? prop.commaIdx + 1 : prop.valueEnd;

  const keyLine = lineInfoAt(text, prop.keyStart);
  const nextLf = text.indexOf('\n', endTokenIdx);
  const afterOnSameLine = nextLf === -1 ? text.slice(endTokenIdx) : text.slice(endTokenIdx, nextLf);
  const lineSuffixEmpty = /^[ \t\r]*$/.test(afterOnSameLine);
  const ownLine = /^[ \t]*$/.test(keyLine.beforeOnLine) && lineSuffixEmpty && nextLf !== -1;

  let nextText;
  if (ownLine) {
    const lineEnd = nextLf + 1;
    if (prev && prop.commaIdx === -1 && prev.commaIdx !== -1) {
      nextText = (
        text.slice(0, prev.commaIdx)
        + text.slice(prev.commaIdx + 1, keyLine.lineStart)
        + text.slice(lineEnd)
      );
    } else {
      nextText = text.slice(0, keyLine.lineStart) + text.slice(lineEnd);
    }
  } else if (prev && prop.commaIdx === -1 && prev.commaIdx !== -1) {
    const between = text.slice(prev.commaIdx + 1, prop.keyStart);
    if (/^[ \t]*$/.test(between)) {
      nextText = text.slice(0, prev.commaIdx) + text.slice(prop.valueEnd);
    } else {
      nextText = (
        text.slice(0, prev.commaIdx)
        + text.slice(prev.commaIdx + 1, prop.keyStart)
        + text.slice(prop.valueEnd)
      );
    }
  } else if (prop.commaIdx !== -1) {
    const after = text.slice(prop.commaIdx + 1);
    const trimSpace = /^[ \t]+/.exec(after)?.[0].length ?? 0;
    nextText = text.slice(0, prop.keyStart) + text.slice(prop.commaIdx + 1 + trimSpace);
  } else {
    nextText = text.slice(0, prop.keyStart) + text.slice(prop.valueEnd);
  }

  if (properties.length === 1) {
    const eol = detectEol(text);
    const match = /^([ \t\r\n]*)\{[ \t\r\n]*\}([ \t\r\n]*)$/.exec(nextText);
    if (match) {
      const trailing = match[2] || (text.endsWith('\n') ? eol : '');
      return `${match[1]}{}${trailing}`;
    }
  }
  return nextText;
}

function isDanglingSymlink(targetPath) {
  try {
    const lst = lstatSync(targetPath);
    if (!lst.isSymbolicLink()) return false;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
  try {
    realpathSync(targetPath);
    return false;
  } catch (error) {
    if (error?.code === 'ENOENT') return true;
    throw error;
  }
}

function writeTextAtomic(targetPath, content, existed) {
  let dest = targetPath;
  let mode = 0o644;
  if (existed) {
    try {
      dest = realpathSync(targetPath);
    } catch (error) {
      if (error?.code === 'ENOENT') {
        const err = new Error(`Refusing to write to dangling symlink: ${targetPath}`);
        err.code = 'EDANGLING';
        throw err;
      }
      throw error;
    }
    mode = statSync(dest).mode & 0o777;
  } else {
    try {
      const lst = lstatSync(targetPath);
      if (lst.isSymbolicLink()) {
        try {
          dest = realpathSync(targetPath);
        } catch (error) {
          if (error?.code === 'ENOENT') {
            const err = new Error(`Refusing to write to dangling symlink: ${targetPath}`);
            err.code = 'EDANGLING';
            throw err;
          }
          throw error;
        }
        mode = statSync(dest).mode & 0o777;
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  mkdirSync(dirname(dest), { recursive: true });
  const temp = `${dest}.aw-tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temp, content, { encoding: 'utf8', mode });
  chmodSync(temp, mode);
  renameSync(temp, dest);
}

function readOptionalFile(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

function parseAddedFile(addedFile, { backupOnCorrupt = false } = {}) {
  const raw = readOptionalFile(addedFile);
  if (raw === null) {
    return { existed: false, doc: {}, corrupt: false };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      throw new TypeError('aw-added-settings.json root is not an object');
    }
    if (parsed.vscodeSettings !== undefined && !isPlainObject(parsed.vscodeSettings)) {
      throw new TypeError('aw-added-settings.json vscodeSettings is not an object');
    }
    return { existed: true, doc: parsed, corrupt: false };
  } catch (error) {
    if (backupOnCorrupt) {
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
      const aside = `${addedFile}.corrupt-${stamp}`;
      renameSync(addedFile, aside);
      console.error(`vscode-jsonc: warning: ${addedFile} is corrupt (${error.message}); moved to ${aside}`);
      return { existed: false, doc: {}, corrupt: true };
    }
    return { existed: true, doc: null, corrupt: true, error };
  }
}

export function applyVscodeAgentsMdSetting({
  settingsPath = defaultVscodeSettingsPath(),
  dryRun = false,
} = {}) {
  if (isDanglingSymlink(settingsPath)) {
    return {
      status: 'skipped',
      reason: 'dangling symlink',
      changed: false,
      settingsPath,
    };
  }
  const existingText = readOptionalFile(settingsPath);
  let parsed = {};
  if (existingText !== null) {
    try {
      parsed = parseJsoncObject(existingText);
    } catch (error) {
      return {
        status: 'skipped',
        reason: `invalid JSONC (${error.message})`,
        changed: false,
        settingsPath,
      };
    }
  }

  const currentVal = parsed[VSCODE_AGENTS_MD_KEY];
  if (currentVal === true) {
    return {
      status: 'unchanged',
      reason: 'already enabled',
      changed: false,
      settingsPath,
    };
  }
  if (currentVal !== undefined) {
    return {
      status: 'preserved',
      reason: 'existing user setting preserved',
      changed: false,
      settingsPath,
    };
  }

  const nextText = existingText === null
    ? `{\n  "${VSCODE_AGENTS_MD_KEY}": true\n}\n`
    : insertAgentsMdProperty(existingText);
  const addedFile = join(dirname(settingsPath), 'aw-added-settings.json');
  if (isDanglingSymlink(addedFile)) {
    return {
      status: 'skipped',
      reason: 'dangling aw-added-settings.json symlink',
      changed: false,
      settingsPath,
    };
  }

  if (!dryRun) {
    writeTextAtomic(settingsPath, nextText, existingText !== null);
    const added = parseAddedFile(addedFile, { backupOnCorrupt: true });
    const nextDoc = { ...(added.doc ?? {}) };
    const prevVs = isPlainObject(nextDoc.vscodeSettings) ? { ...nextDoc.vscodeSettings } : {};
    prevVs[VSCODE_AGENTS_MD_KEY] = { hadPrevious: false, value: true };
    nextDoc.vscodeSettings = prevVs;
    writeTextAtomic(addedFile, `${JSON.stringify(nextDoc, null, 2)}\n`, added.existed);
  }

  return {
    status: existingText === null ? 'created' : 'updated',
    changed: true,
    settingsPath,
  };
}

export function uninstallVscodeAgentsMdSetting({
  settingsPath = defaultVscodeSettingsPath(),
  dryRun = false,
} = {}) {
  if (isDanglingSymlink(settingsPath)) {
    return {
      status: 'skipped',
      reason: 'dangling symlink',
      changed: false,
      settingsPath,
    };
  }
  const addedFile = join(dirname(settingsPath), 'aw-added-settings.json');
  if (isDanglingSymlink(addedFile)) {
    return {
      status: 'skipped',
      reason: 'dangling aw-added-settings.json symlink',
      changed: false,
      settingsPath,
    };
  }
  const added = parseAddedFile(addedFile, { backupOnCorrupt: false });
  if (!added.existed) {
    return { status: 'unchanged', changed: false, settingsPath };
  }
  if (added.corrupt || !added.doc) {
    return {
      status: 'skipped',
      reason: `invalid ${addedFile}`,
      changed: false,
      settingsPath,
    };
  }

  const entry = added.doc.vscodeSettings?.[VSCODE_AGENTS_MD_KEY];
  if (!isPlainObject(entry)) {
    return { status: 'unchanged', changed: false, settingsPath };
  }

  const existingText = readOptionalFile(settingsPath);
  let settingsChanged = false;
  if (existingText !== null) {
    let parsed;
    try {
      parsed = parseJsoncObject(existingText);
    } catch (error) {
      return {
        status: 'skipped',
        reason: `invalid JSONC (${error.message})`,
        changed: false,
        settingsPath,
      };
    }

    if (entry.hadPrevious === false && parsed[VSCODE_AGENTS_MD_KEY] === true) {
      const nextText = removeAgentsMdProperty(existingText);
      if (nextText !== existingText) {
        settingsChanged = true;
        if (!dryRun) {
          writeTextAtomic(settingsPath, nextText, true);
        }
      }
    }
  }

  if (!dryRun) {
    const nextDoc = structuredClone(added.doc);
    if (isPlainObject(nextDoc.vscodeSettings)) {
      delete nextDoc.vscodeSettings[VSCODE_AGENTS_MD_KEY];
      if (Object.keys(nextDoc.vscodeSettings).length === 0) {
        delete nextDoc.vscodeSettings;
      }
    }
    if (Object.keys(nextDoc).length === 0) {
      rmSync(addedFile, { force: true });
    } else {
      writeTextAtomic(addedFile, `${JSON.stringify(nextDoc, null, 2)}\n`, true);
    }
  }

  return {
    status: settingsChanged ? 'removed' : 'unchanged',
    changed: settingsChanged,
    settingsPath,
  };
}

function runCli(argv) {
  const args = argv.slice(2);
  let action = null;
  let settingsPath;
  let dryRun = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === 'install' || arg === 'uninstall') {
      if (action !== null) {
        console.error('Usage: vscode-jsonc.mjs install|uninstall [--settings <path>] [--dry-run]');
        return 1;
      }
      action = arg;
    } else if (arg === '--settings') {
      if (i + 1 >= args.length) {
        console.error('Missing value for --settings');
        return 1;
      }
      settingsPath = resolve(args[++i]);
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else {
      console.error(`Unknown option: ${arg}`);
      return 1;
    }
  }

  if (!action) {
    console.error('Usage: vscode-jsonc.mjs install|uninstall [--settings <path>] [--dry-run]');
    return 1;
  }

  const targetPath = settingsPath ?? defaultVscodeSettingsPath();
  const result = action === 'install'
    ? applyVscodeAgentsMdSetting({ settingsPath: targetPath, dryRun })
    : uninstallVscodeAgentsMdSetting({ settingsPath: targetPath, dryRun });
  const detail = result.reason ? ` (${result.reason})` : '';
  console.log(`VS Code ${VSCODE_AGENTS_MD_KEY} ${action}: ${result.status}${detail} [${result.settingsPath}]`);
  return 0;
}

const isEntrypoint = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
})();

if (isEntrypoint) {
  process.exitCode = runCli(process.argv);
}
