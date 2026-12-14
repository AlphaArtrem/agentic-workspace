import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';

const DAY_MS = 86_400_000;

function isWithinDays(mtimeMs, days, nowMs) {
  if (!days || days <= 0) return true;
  return mtimeMs >= nowMs - days * DAY_MS;
}

async function collectFiles(rootDir, predicate, days, nowMs) {
  const results = [];
  async function walk(dir) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile() && predicate(fullPath, entry.name)) {
        try {
          const info = await stat(fullPath);
          if (isWithinDays(info.mtimeMs, days, nowMs)) {
            results.push(fullPath);
          }
        } catch {
          // Skip unreadable files fail-open.
        }
      }
    }
  }
  await walk(rootDir);
  results.sort();
  return results;
}

async function streamJsonl(filePath, onRecord, onMalformed) {
  let stream;
  let rl;
  try {
    stream = createReadStream(filePath, { encoding: 'utf8' });
    rl = createInterface({ input: stream, crlfDelay: Infinity });
    let lineNo = 0;
    for await (const rawLine of rl) {
      lineNo += 1;
      const line = rawLine.trim();
      if (!line) continue;
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        onMalformed();
        continue;
      }
      if (parsed && typeof parsed === 'object') {
        onRecord(parsed, lineNo);
      } else {
        onMalformed();
      }
    }
  } catch {
    // Fail-open on unreadable files.
  } finally {
    rl?.close();
    stream?.destroy();
  }
}

function contentCharLength(content) {
  if (typeof content === 'string') return content.length;
  if (Array.isArray(content)) {
    let total = 0;
    for (const item of content) {
      if (typeof item === 'string') total += item.length;
      else if (item && typeof item.text === 'string') total += item.text.length;
      else if (item != null) total += JSON.stringify(item).length;
    }
    return total;
  }
  if (content != null) return String(content).length;
  return 0;
}

function classifySkillPrefix(name) {
  if (name.startsWith('aw-')) return 'aw-';
  if (name.startsWith('anthropic-skills:')) return 'anthropic-skills:';
  return 'other';
}

function parseSkillListing(att) {
  const rawContent = typeof att.content === 'string'
    ? att.content
    : (typeof att.rendered === 'string' ? att.rendered : '');
  const totalChars = rawContent.length;
  const byPrefix = {
    'aw-': { count: 0, chars: 0 },
    'anthropic-skills:': { count: 0, chars: 0 },
    other: { count: 0, chars: 0 },
  };

  const lineMatches = [];
  if (rawContent) {
    for (const line of rawContent.split('\n')) {
      const m = line.match(/^\s*(?:[-*]\s+)?`?([a-zA-Z0-9][a-zA-Z0-9_.:-]*)`?(?:\s*[:—-]|\s*$)/);
      if (m) {
        lineMatches.push({ name: m[1], chars: line.length });
      }
    }
  }

  if (Array.isArray(att.names) && att.names.length > 0) {
    const lineCharByName = new Map(lineMatches.map((item) => [item.name, item.chars]));
    const fallbackChars = att.names.length > 0 ? Math.round(totalChars / att.names.length) : 0;
    for (const rawName of att.names) {
      if (typeof rawName !== 'string' || !rawName) continue;
      const prefix = classifySkillPrefix(rawName);
      byPrefix[prefix].count += 1;
      byPrefix[prefix].chars += lineCharByName.get(rawName) ?? fallbackChars;
    }
    return { totalChars, skillCount: att.names.length, byPrefix };
  }

  for (const item of lineMatches) {
    const prefix = classifySkillPrefix(item.name);
    byPrefix[prefix].count += 1;
    byPrefix[prefix].chars += item.chars;
  }
  return { totalChars, skillCount: lineMatches.length, byPrefix };
}

function ensureSession(map, key, defaults) {
  let session = map.get(key);
  if (!session) {
    session = {
      sessionId: defaults.sessionId,
      agentId: defaults.agentId ?? null,
      isSubagent: Boolean(defaults.isSubagent),
      entrypoint: defaults.entrypoint || 'unknown',
      requests: [],
      compactions: 0,
    };
    map.set(key, session);
  }
  if (defaults.entrypoint && defaults.entrypoint !== 'unknown' && session.entrypoint === 'unknown') {
    session.entrypoint = defaults.entrypoint;
  }
  return session;
}

export async function readClaudeTranscripts({
  rootDir = join(homedir(), '.claude', 'projects'),
  days = 30,
  nowMs = Date.now(),
} = {}) {
  const rootsChecked = [rootDir];
  if (!existsSync(rootDir)) {
    return {
      app: 'claude',
      status: 'missing',
      rootsChecked,
      rootsFound: [],
      rootsMissing: [rootDir],
      filesScanned: 0,
      malformedLines: 0,
      requests: [],
      sessions: [],
      subagentSessions: [],
      compactions: [],
      hookContext: {},
      skillListings: [],
      bashToolResults: [],
      entrypointCounts: {},
    };
  }

  const files = await collectFiles(rootDir, (_, name) => name.endsWith('.jsonl'), days, nowMs);
  const seenRequests = new Map();
  const bashToolUseIds = new Set();
  const seenBashResultIds = new Set();

  const mainSessionMap = new Map();
  const subagentSessionMap = new Map();
  const requests = [];
  const compactions = [];
  const hookContext = {};
  const skillListings = [];
  const bashToolResults = [];
  const entrypointCounts = {};
  let malformedLines = 0;

  for (const filePath of files) {
    const relPath = relative(rootDir, filePath);
    const isSubagent =
      relPath.includes('/subagents/') ||
      relPath.includes('\\subagents\\') ||
      relPath.startsWith('subagents/') ||
      relPath.startsWith('subagents\\');
    const fileStem = basename(filePath, '.jsonl');
    const parentSessionDir = isSubagent ? basename(dirname(dirname(filePath))) : fileStem;

    await streamJsonl(
      filePath,
      (record, lineNo) => {
        const sessionId = typeof record.sessionId === 'string' && record.sessionId
          ? record.sessionId
          : parentSessionDir;
        const agentId = isSubagent
          ? (typeof record.agentId === 'string' && record.agentId ? record.agentId : fileStem)
          : null;
        const entrypoint = typeof record.entrypoint === 'string' && record.entrypoint
          ? record.entrypoint
          : 'unknown';
        const sessionKey = isSubagent ? `sub:${sessionId}:${agentId}` : `main:${sessionId}`;
        const targetMap = isSubagent ? subagentSessionMap : mainSessionMap;

        if (record.type === 'assistant' && Array.isArray(record.message?.content)) {
          for (const block of record.message.content) {
            if (block?.type === 'tool_use' && block.name === 'Bash' && typeof block.id === 'string') {
              bashToolUseIds.add(block.id);
            }
          }
        }

        if (record.type === 'user' && Array.isArray(record.message?.content)) {
          for (const block of record.message.content) {
            if (
              block?.type === 'tool_result' &&
              typeof block.tool_use_id === 'string' &&
              bashToolUseIds.has(block.tool_use_id) &&
              !seenBashResultIds.has(block.tool_use_id)
            ) {
              seenBashResultIds.add(block.tool_use_id);
              bashToolResults.push(contentCharLength(block.content));
            }
          }
        }

        if (record.type === 'attachment') {
          const att = record.attachment && typeof record.attachment === 'object' ? record.attachment : record;
          if (att.type === 'hook_additional_context') {
            const hookEvent = typeof att.hookEvent === 'string' && att.hookEvent ? att.hookEvent : 'unknown';
            const hookName = typeof att.hookName === 'string' && att.hookName ? att.hookName : 'unknown';
            const key = `${hookEvent}:${hookName}`;
            const chars = contentCharLength(att.content) || (typeof att.rendered === 'string' ? att.rendered.length : 0);
            if (!hookContext[key]) hookContext[key] = [];
            hookContext[key].push(chars);
          } else if (att.type === 'skill_listing') {
            skillListings.push(parseSkillListing(att));
          }
          return;
        }

        if (record.type === 'system' && record.subtype === 'compact_boundary') {
          const meta = record.compactMetadata && typeof record.compactMetadata === 'object'
            ? record.compactMetadata
            : record;
          const trigger = typeof meta.trigger === 'string' && meta.trigger ? meta.trigger : 'unknown';
          const preTokens = Number(meta.preTokens) || 0;
          const postTokens = Number(meta.postTokens) || 0;
          const session = ensureSession(targetMap, sessionKey, { sessionId, agentId, isSubagent, entrypoint });
          session.compactions += 1;
          compactions.push({ sessionId, trigger, preTokens, postTokens });
          return;
        }

        if (record.type === 'assistant' && record.message?.usage) {
          const dedupeKey = record.requestId || record.message?.id || `${filePath}:${lineNo}`;
          const usage = record.message.usage;
          const inputTokens = Number(usage.input_tokens) || 0;
          const cacheCreationTokens = Number(usage.cache_creation_input_tokens) || 0;
          const cacheReadTokens = Number(usage.cache_read_input_tokens) || 0;
          const outputTokens = Number(usage.output_tokens) || 0;
          const ctxTokens = inputTokens + cacheCreationTokens + cacheReadTokens;
          const model = typeof record.message?.model === 'string' ? record.message.model : 'unknown';
          const timestampMs = typeof record.timestamp === 'string' ? Date.parse(record.timestamp) || null : null;

          const existing = seenRequests.get(dedupeKey);
          if (existing) {
            if (ctxTokens > existing.ctxTokens || (ctxTokens === existing.ctxTokens && outputTokens > existing.outputTokens)) {
              existing.inputTokens = inputTokens;
              existing.uncachedInputTokens = inputTokens;
              existing.cacheCreationTokens = cacheCreationTokens;
              existing.cacheReadTokens = cacheReadTokens;
              existing.outputTokens = outputTokens;
              existing.ctxTokens = ctxTokens;
              if (model !== 'unknown') existing.model = model;
              if (timestampMs != null) existing.timestampMs = timestampMs;
            }
            return;
          }

          const req = {
            requestId: dedupeKey,
            sessionId,
            agentId,
            isSubagent,
            entrypoint,
            model,
            inputTokens,
            uncachedInputTokens: inputTokens,
            cacheCreationTokens,
            cacheReadTokens,
            outputTokens,
            ctxTokens,
            timestampMs,
          };

          seenRequests.set(dedupeKey, req);
          requests.push(req);
          const session = ensureSession(targetMap, sessionKey, { sessionId, agentId, isSubagent, entrypoint });
          session.requests.push(req);
          entrypointCounts[entrypoint] = (entrypointCounts[entrypoint] || 0) + 1;
        }
      },
      () => {
        malformedLines += 1;
      },
    );
  }

  return {
    app: 'claude',
    status: 'ok',
    rootsChecked,
    rootsFound: [rootDir],
    rootsMissing: [],
    filesScanned: files.length,
    malformedLines,
    requests,
    sessions: [...mainSessionMap.values()],
    subagentSessions: [...subagentSessionMap.values()],
    compactions,
    hookContext,
    skillListings,
    bashToolResults,
    entrypointCounts,
  };
}

export async function readCodexTranscripts({
  rootDir = join(homedir(), '.codex', 'sessions'),
  days = 30,
  nowMs = Date.now(),
} = {}) {
  const rootsChecked = [rootDir];
  if (!existsSync(rootDir)) {
    return {
      app: 'codex',
      status: 'missing',
      rootsChecked,
      rootsFound: [],
      rootsMissing: [rootDir],
      filesScanned: 0,
      malformedLines: 0,
      requests: [],
      sessions: [],
      subagentSessions: [],
      compactions: [],
      entrypointCounts: {},
    };
  }

  const files = await collectFiles(
    rootDir,
    (_, name) => name.startsWith('rollout-') && name.endsWith('.jsonl'),
    days,
    nowMs,
  );

  const sessionMap = new Map();
  const requests = [];
  const compactions = [];
  const entrypointCounts = {};
  let malformedLines = 0;

  for (const filePath of files) {
    let currentSessionId = basename(filePath, '.jsonl');
    let currentEntrypoint = 'unknown';
    let lastTotalSignature = null;
    let prevCtxTokens = null;
    let sawExplicitCompact = false;

    await streamJsonl(
      filePath,
      (record) => {
        if (record.type === 'session_meta' && record.payload && typeof record.payload === 'object') {
          const id = typeof record.payload.id === 'string' && record.payload.id
            ? record.payload.id
            : (typeof record.payload.session_id === 'string' && record.payload.session_id
              ? record.payload.session_id
              : currentSessionId);
          currentSessionId = id;
          const originator = typeof record.payload.originator === 'string' && record.payload.originator
            ? record.payload.originator
            : null;
          const source = typeof record.payload.source === 'string' && record.payload.source
            ? record.payload.source
            : null;
          currentEntrypoint = originator || source || currentEntrypoint;
          ensureSession(sessionMap, currentSessionId, {
            sessionId: currentSessionId,
            isSubagent: false,
            entrypoint: currentEntrypoint,
          });
          return;
        }

        if (record.type === 'compacted' || (record.type === 'event_msg' && record.payload?.type === 'compacted')) {
          const session = ensureSession(sessionMap, currentSessionId, {
            sessionId: currentSessionId,
            isSubagent: false,
            entrypoint: currentEntrypoint,
          });
          session.compactions += 1;
          compactions.push({
            sessionId: currentSessionId,
            trigger: 'explicit',
            preTokens: prevCtxTokens || 0,
            postTokens: 0,
          });
          sawExplicitCompact = true;
          return;
        }

        if (
          record.type === 'event_msg' &&
          record.payload?.type === 'token_count' &&
          record.payload?.info?.last_token_usage
        ) {
          const info = record.payload.info;
          const tot = info.total_token_usage;
          if (tot && typeof tot === 'object') {
            const sig = `${tot.input_tokens ?? ''}:${tot.cached_input_tokens ?? ''}:${tot.output_tokens ?? ''}:${tot.reasoning_output_tokens ?? ''}:${tot.total_tokens ?? ''}`;
            if (sig === lastTotalSignature) return;
            lastTotalSignature = sig;
          }

          const last = info.last_token_usage;
          const inputTokens = Number(last.input_tokens) || 0;
          const cachedInputTokens = Number(last.cached_input_tokens) || 0;
          const cacheWriteTokens = Number(last.cache_write_input_tokens) || 0;
          const outputTokens = Number(last.output_tokens) || 0;
          const ctxTokens = inputTokens;
          const uncachedInputTokens = Math.max(0, inputTokens - cachedInputTokens);

          const session = ensureSession(sessionMap, currentSessionId, {
            sessionId: currentSessionId,
            isSubagent: false,
            entrypoint: currentEntrypoint,
          });

          if (!sawExplicitCompact && prevCtxTokens != null && prevCtxTokens > 0 && ctxTokens < prevCtxTokens * 0.6) {
            session.compactions += 1;
            compactions.push({
              sessionId: currentSessionId,
              trigger: 'ctx_drop',
              preTokens: prevCtxTokens,
              postTokens: ctxTokens,
            });
          }
          sawExplicitCompact = false;
          prevCtxTokens = ctxTokens;

          const req = {
            sessionId: currentSessionId,
            isSubagent: false,
            entrypoint: currentEntrypoint,
            model: typeof info.model === 'string' ? info.model : 'unknown',
            inputTokens,
            uncachedInputTokens,
            cacheCreationTokens: cacheWriteTokens,
            cacheReadTokens: cachedInputTokens,
            outputTokens,
            ctxTokens,
            modelContextWindow: info.model_context_window ? Number(info.model_context_window) : null,
            timestampMs: typeof record.timestamp === 'string' ? Date.parse(record.timestamp) || null : null,
          };

          requests.push(req);
          session.requests.push(req);
          entrypointCounts[currentEntrypoint] = (entrypointCounts[currentEntrypoint] || 0) + 1;
        }
      },
      () => {
        malformedLines += 1;
      },
    );
  }

  return {
    app: 'codex',
    status: 'ok',
    rootsChecked,
    rootsFound: [rootDir],
    rootsMissing: [],
    filesScanned: files.length,
    malformedLines,
    requests,
    sessions: [...sessionMap.values()],
    subagentSessions: [],
    compactions,
    entrypointCounts,
  };
}

export async function readAntigravityTranscripts({
  geminiDir = join(homedir(), '.gemini'),
  rootDirs,
  days = 30,
  nowMs = Date.now(),
} = {}) {
  const rootsChecked = Array.isArray(rootDirs) && rootDirs.length > 0
    ? rootDirs
    : [
        join(geminiDir, 'antigravity', 'brain'),
        join(geminiDir, 'antigravity-cli', 'brain'),
        join(geminiDir, 'antigravity-ide', 'brain'),
      ];

  const rootsFound = [];
  const rootsMissing = [];
  for (const dir of rootsChecked) {
    if (existsSync(dir)) rootsFound.push(dir);
    else rootsMissing.push(dir);
  }

  if (rootsFound.length === 0) {
    return {
      app: 'antigravity',
      status: 'missing',
      rootsChecked,
      rootsFound,
      rootsMissing,
      filesScanned: 0,
      malformedLines: 0,
      requests: [],
      sessions: [],
      subagentSessions: [],
      compactions: [],
      entrypointCounts: {},
    };
  }

  const allFiles = [];
  for (const root of rootsFound) {
    const found = await collectFiles(
      root,
      (fullPath, name) =>
        name === 'transcript.jsonl' &&
        (fullPath.includes('/.system_generated/logs/') || fullPath.includes('\\.system_generated\\logs\\')),
      days,
      nowMs,
    );
    allFiles.push(...found);
  }
  allFiles.sort();

  const seenSteps = new Map();
  const sessionMap = new Map();
  const requests = [];
  const entrypointCounts = {};
  let malformedLines = 0;

  for (const filePath of allFiles) {
    const sessionDir = dirname(dirname(dirname(filePath)));
    const sessionId = basename(sessionDir) || basename(filePath, '.jsonl');
    const entrypoint = filePath.includes('antigravity-cli')
      ? 'antigravity-cli'
      : (filePath.includes('antigravity-ide') ? 'antigravity-ide' : 'antigravity');

    await streamJsonl(
      filePath,
      (record) => {
        const hasTokens = record.input_tokens != null || record.output_tokens != null;
        if (!hasTokens && record.type !== 'PLANNER_RESPONSE') return;
        if (!hasTokens) return;

        const inputTokens = Number(record.input_tokens) || 0;
        const cacheReadTokens = Number(record.cache_read_tokens) || 0;
        const outputTokens = Number(record.output_tokens) || 0;
        const ctxTokens = inputTokens + cacheReadTokens;
        const model = typeof record.model === 'string' ? record.model : 'unknown';
        const rawTs = record.created_at ?? record.timestamp ?? null;
        const timestampMs = typeof rawTs === 'string'
          ? Date.parse(rawTs) || null
          : (typeof rawTs === 'number' ? rawTs : null);

        if (record.step_index != null) {
          const stepKey = `${sessionId}:${record.step_index}`;
          const existing = seenSteps.get(stepKey);
          if (existing) {
            if (ctxTokens > existing.ctxTokens || (ctxTokens === existing.ctxTokens && outputTokens > existing.outputTokens)) {
              existing.inputTokens = inputTokens;
              existing.uncachedInputTokens = inputTokens;
              existing.cacheReadTokens = cacheReadTokens;
              existing.outputTokens = outputTokens;
              existing.ctxTokens = ctxTokens;
              if (model !== 'unknown') existing.model = model;
              if (timestampMs != null) existing.timestampMs = timestampMs;
            }
            return;
          }
        }

        const req = {
          sessionId,
          isSubagent: false,
          entrypoint,
          model,
          inputTokens,
          uncachedInputTokens: inputTokens,
          cacheCreationTokens: 0,
          cacheReadTokens,
          outputTokens,
          ctxTokens,
          timestampMs,
        };

        if (record.step_index != null) {
          seenSteps.set(`${sessionId}:${record.step_index}`, req);
        }
        requests.push(req);
        const session = ensureSession(sessionMap, sessionId, { sessionId, isSubagent: false, entrypoint });
        session.requests.push(req);
        entrypointCounts[entrypoint] = (entrypointCounts[entrypoint] || 0) + 1;
      },
      () => {
        malformedLines += 1;
      },
    );
  }

  return {
    app: 'antigravity',
    status: 'ok',
    rootsChecked,
    rootsFound,
    rootsMissing,
    filesScanned: allFiles.length,
    malformedLines,
    requests,
    sessions: [...sessionMap.values()],
    subagentSessions: [],
    compactions: [],
    entrypointCounts,
  };
}

function queryOpenCodeRows(dbPath, cutoffMs) {
  const sql = `
    SELECT id, parent_id, time_updated, tokens_input, tokens_output, tokens_reasoning,
           tokens_cache_read, tokens_cache_write, cost
    FROM session_v2
    WHERE time_updated >= ?
  `;
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      return db.prepare(sql).all(cutoffMs);
    } finally {
      db.close();
    }
  } catch {
    const safeSql = `
      SELECT id, parent_id, time_updated, tokens_input, tokens_output, tokens_reasoning,
             tokens_cache_read, tokens_cache_write, cost
      FROM session_v2
      WHERE time_updated >= ${Number(cutoffMs) || 0}
    `;
    const out = execFileSync('sqlite3', ['-readonly', '-json', dbPath, safeSql], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return JSON.parse(out || '[]');
  }
}

export async function readOpenCodeTranscripts({
  dbPath = join(homedir(), '.local', 'share', 'opencode', 'opencode.db'),
  days = 30,
  nowMs = Date.now(),
  include = false,
} = {}) {
  const rootsChecked = [dbPath];
  if (!include) {
    return {
      app: 'opencode',
      status: 'not_read',
      reason: 'Only read when --app opencode is specified',
      rootsChecked,
      rootsFound: [],
      rootsMissing: [],
      filesScanned: 0,
      malformedLines: 0,
      requests: [],
      sessions: [],
      subagentSessions: [],
      compactions: [],
      entrypointCounts: {},
    };
  }

  if (!existsSync(dbPath)) {
    return {
      app: 'opencode',
      status: 'missing',
      rootsChecked,
      rootsFound: [],
      rootsMissing: [dbPath],
      filesScanned: 0,
      malformedLines: 0,
      requests: [],
      sessions: [],
      subagentSessions: [],
      compactions: [],
      entrypointCounts: {},
    };
  }

  const cutoffMs = days > 0 ? nowMs - days * DAY_MS : 0;
  let rows = [];
  try {
    rows = queryOpenCodeRows(dbPath, cutoffMs);
  } catch (err) {
    return {
      app: 'opencode',
      status: 'error',
      reason: err instanceof Error ? err.message : 'Failed to query OpenCode SQLite DB',
      rootsChecked,
      rootsFound: [dbPath],
      rootsMissing: [],
      filesScanned: 1,
      malformedLines: 0,
      requests: [],
      sessions: [],
      subagentSessions: [],
      compactions: [],
      entrypointCounts: {},
    };
  }

  const sessions = [];
  const subagentSessions = [];
  const requests = [];

  for (const row of rows) {
    const isSubagent = row.parent_id != null && row.parent_id !== '';
    const inputTokens = Number(row.tokens_input) || 0;
    const cacheReadTokens = Number(row.tokens_cache_read) || 0;
    const cacheCreationTokens = Number(row.tokens_cache_write) || 0;
    const outputTokens = (Number(row.tokens_output) || 0) + (Number(row.tokens_reasoning) || 0);
    const ctxTokens = inputTokens + cacheReadTokens + cacheCreationTokens;
    const req = {
      sessionId: String(row.id),
      isSubagent,
      entrypoint: 'opencode',
      model: 'unknown',
      inputTokens,
      uncachedInputTokens: inputTokens,
      cacheCreationTokens,
      cacheReadTokens,
      outputTokens,
      ctxTokens,
      timestampMs: Number(row.time_updated) || null,
    };
    requests.push(req);
    const sessionObj = {
      sessionId: String(row.id),
      agentId: isSubagent ? String(row.id) : null,
      isSubagent,
      entrypoint: 'opencode',
      requests: [req],
      compactions: 0,
    };
    if (isSubagent) subagentSessions.push(sessionObj);
    else sessions.push(sessionObj);
  }

  return {
    app: 'opencode',
    status: 'ok',
    rootsChecked,
    rootsFound: [dbPath],
    rootsMissing: [],
    filesScanned: 1,
    malformedLines: 0,
    requests,
    sessions,
    subagentSessions,
    compactions: [],
    entrypointCounts: requests.length > 0 ? { opencode: requests.length } : {},
  };
}

export async function readCopilotTranscripts({
  rootDir = join(homedir(), '.copilot', 'session-state'),
  days = 30,
  nowMs = Date.now(),
} = {}) {
  const rootsChecked = [rootDir];
  if (!existsSync(rootDir)) {
    return {
      app: 'copilot',
      status: 'missing',
      rootsChecked,
      rootsFound: [],
      rootsMissing: [rootDir],
      filesScanned: 0,
      malformedLines: 0,
      requests: [],
      sessions: [],
      subagentSessions: [],
      compactions: [],
      entrypointCounts: {},
    };
  }

  const files = await collectFiles(
    rootDir,
    (fullPath, name) => name === 'events.jsonl' && relative(rootDir, fullPath).split(/[\\/]/).length === 2,
    days,
    nowMs,
  );

  const sessionMap = new Map();
  const seenRequests = new Map();
  const requests = [];
  const compactions = [];
  const entrypointCounts = {};
  let malformedLines = 0;

  for (const filePath of files) {
    let currentSessionId = basename(dirname(filePath));
    let currentEntrypoint = 'copilot';
    let startTimeMs = null;
    let sessionUsageCount = 0;
    let shutdownMetrics = null;

    await streamJsonl(
      filePath,
      (record, lineNo) => {
        if (record.type === 'session.start' && record.data && typeof record.data === 'object') {
          const data = record.data;
          if (typeof data.sessionId === 'string' && data.sessionId) {
            currentSessionId = data.sessionId;
          }
          if (typeof data.producer === 'string' && data.producer) {
            currentEntrypoint = data.producer;
          }
          if (typeof data.startTime === 'string') {
            startTimeMs = Date.parse(data.startTime) || startTimeMs;
          }
          ensureSession(sessionMap, currentSessionId, {
            sessionId: currentSessionId,
            isSubagent: false,
            entrypoint: currentEntrypoint,
          });
          return;
        }

        if (record.type === 'session.compaction_complete' && record.data && typeof record.data === 'object') {
          const data = record.data;
          if (data.success !== true) return;
          const session = ensureSession(sessionMap, currentSessionId, {
            sessionId: currentSessionId,
            isSubagent: false,
            entrypoint: currentEntrypoint,
          });
          session.compactions += 1;
          compactions.push({
            sessionId: currentSessionId,
            trigger: typeof data.trigger === 'string' && data.trigger ? data.trigger : 'auto',
            preTokens: Number(data.preCompactionTokens) || 0,
            postTokens: Number(data.postCompactionTokens) || 0,
          });
          return;
        }

        if (record.type === 'session.usage_record' && record.data?.usage && typeof record.data.usage === 'object') {
          const data = record.data;
          const usage = data.usage;
          const usageId = (typeof data.accounting?.usageId === 'string' && data.accounting.usageId)
            || (typeof record.id === 'string' && record.id)
            || `${filePath}:${lineNo}`;
          const inputTokens = Number(usage.inputTokens) || 0;
          const cacheReadTokens = Number(usage.cacheReadTokens) || 0;
          const cacheWriteTokens = Number(usage.cacheWriteTokens) || 0;
          const outputTokens = (Number(usage.outputTokens) || 0) + (Number(usage.reasoningTokens) || 0);
          // Copilot inputTokens already includes cacheReadTokens (and cacheWriteTokens when reported).
          const ctxTokens = inputTokens;
          const uncachedInputTokens = Math.max(0, inputTokens - cacheReadTokens - cacheWriteTokens);
          const model = typeof usage.model === 'string' && usage.model
            ? usage.model
            : (typeof data.model === 'string' && data.model ? data.model : 'unknown');
          const timestampMs = (typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : null)
            || (typeof data.timestamp === 'string' ? Date.parse(data.timestamp) : null)
            || startTimeMs;

          const existing = seenRequests.get(usageId);
          if (existing) {
            if (ctxTokens > existing.ctxTokens || (ctxTokens === existing.ctxTokens && outputTokens > existing.outputTokens)) {
              existing.inputTokens = inputTokens;
              existing.uncachedInputTokens = uncachedInputTokens;
              existing.cacheCreationTokens = cacheWriteTokens;
              existing.cacheReadTokens = cacheReadTokens;
              existing.outputTokens = outputTokens;
              existing.ctxTokens = ctxTokens;
              if (model !== 'unknown') existing.model = model;
              if (timestampMs != null) existing.timestampMs = timestampMs;
            }
            return;
          }

          const req = {
            requestId: usageId,
            sessionId: currentSessionId,
            isSubagent: false,
            entrypoint: currentEntrypoint,
            model,
            inputTokens,
            uncachedInputTokens,
            cacheCreationTokens: cacheWriteTokens,
            cacheReadTokens,
            outputTokens,
            ctxTokens,
            timestampMs,
          };

          seenRequests.set(usageId, req);
          requests.push(req);
          const session = ensureSession(sessionMap, currentSessionId, {
            sessionId: currentSessionId,
            isSubagent: false,
            entrypoint: currentEntrypoint,
          });
          session.requests.push(req);
          entrypointCounts[currentEntrypoint] = (entrypointCounts[currentEntrypoint] || 0) + 1;
          sessionUsageCount += 1;
          return;
        }

        if (record.type === 'session.shutdown' && record.data?.modelMetrics && typeof record.data.modelMetrics === 'object') {
          shutdownMetrics = {
            metrics: record.data.modelMetrics,
            timestampMs: (typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : null) || startTimeMs,
          };
        }
      },
      () => {
        malformedLines += 1;
      },
    );

    if (sessionUsageCount === 0 && shutdownMetrics) {
      for (const [modelName, metric] of Object.entries(shutdownMetrics.metrics)) {
        const u = metric?.usage && typeof metric.usage === 'object' ? metric.usage : metric;
        if (!u || typeof u !== 'object') continue;
        const inputTokens = Number(u.inputTokens) || 0;
        const cacheReadTokens = Number(u.cacheReadTokens) || 0;
        const cacheWriteTokens = Number(u.cacheWriteTokens) || 0;
        const outputTokens = (Number(u.outputTokens) || 0) + (Number(u.reasoningTokens) || 0);
        if (inputTokens === 0 && outputTokens === 0 && cacheReadTokens === 0 && cacheWriteTokens === 0) continue;

        const ctxTokens = inputTokens;
        const uncachedInputTokens = Math.max(0, inputTokens - cacheReadTokens - cacheWriteTokens);
        const req = {
          requestId: `shutdown:${currentSessionId}:${modelName}`,
          sessionId: currentSessionId,
          isSubagent: false,
          entrypoint: currentEntrypoint,
          model: modelName || 'unknown',
          inputTokens,
          uncachedInputTokens,
          cacheCreationTokens: cacheWriteTokens,
          cacheReadTokens,
          outputTokens,
          ctxTokens,
          timestampMs: shutdownMetrics.timestampMs,
        };
        requests.push(req);
        const session = ensureSession(sessionMap, currentSessionId, {
          sessionId: currentSessionId,
          isSubagent: false,
          entrypoint: currentEntrypoint,
        });
        session.requests.push(req);
        entrypointCounts[currentEntrypoint] = (entrypointCounts[currentEntrypoint] || 0) + 1;
      }
    }
  }

  return {
    app: 'copilot',
    status: 'ok',
    rootsChecked,
    rootsFound: [rootDir],
    rootsMissing: [],
    filesScanned: files.length,
    malformedLines,
    requests,
    sessions: [...sessionMap.values()],
    subagentSessions: [],
    compactions,
    entrypointCounts,
  };
}

export function copilotStatus() {
  return {
    app: 'copilot',
    status: 'not_measurable',
    reason: 'No local token-usage transcript source found',
    rootsChecked: [],
    rootsFound: [],
    rootsMissing: [],
    filesScanned: 0,
    malformedLines: 0,
    requests: [],
    sessions: [],
    subagentSessions: [],
    compactions: [],
    entrypointCounts: {},
  };
}

export function cursorStatus() {
  return {
    app: 'cursor',
    status: 'not_measurable',
    reason: 'Cursor store.db lacks token-usage metrics',
    rootsChecked: [],
    rootsFound: [],
    rootsMissing: [],
    filesScanned: 0,
    malformedLines: 0,
    requests: [],
    sessions: [],
    subagentSessions: [],
    compactions: [],
    entrypointCounts: {},
  };
}
