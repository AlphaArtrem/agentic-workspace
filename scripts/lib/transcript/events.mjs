// The one transcript event shape every app adapter produces (schema aw.transcript.v1), plus the helpers they
// share: size caps, secret masking, tool classification and one-line summaries.
//
// kinds (all optional fields may be absent):
//   user      { text }
//   assistant { text, phase? }                       phase: 'commentary' | 'final'
//   thinking  { text?, hidden?, durationMs? }        hidden: the app withholds the reasoning text
//   tool      { id, name, family, title, input, detail?, status, output?, exitCode?, durationMs?, diffs?, mcp?, parent? }
//             emitted again with the same id when it finishes; a reader keeps the newest per id
//   note      { text, level? }                       level: 'info' | 'warn'
//   error     { text }
//   usage     { inputTokens, outputTokens, cacheReadTokens?, cacheWriteTokens?, reasoningTokens?, model?,
//               contextTokens?, contextWindow? }     running totals; the newest replaces the older ones
//   limits    { windows: [{ id, label, usedPct, resetsAt }], plan?, source }   resetsAt in epoch ms or null
//   status    { state: 'running' | 'done' | 'failed' | 'limit', text? }
import { redactSecrets } from '../swarm-transcript.mjs';

export const EVENT_SCHEMA = 'aw.transcript.v1';
export const KINDS = Object.freeze(['user', 'assistant', 'thinking', 'tool', 'note', 'error', 'usage', 'limits', 'status']);

export const CAPS = Object.freeze({ text: 20_000, output: 24_000, input: 600, detail: 12_000, patch: 40_000, title: 120 });

export function clip(value, max) {
  const text = typeof value === 'string' ? value : value == null ? '' : String(value);
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n… [${text.length - max} more characters not kept]`;
}

// Longest a string may be before masking: every field cap plus room for a secret that straddles the cut. Cutting
// this far first keeps masking fast on huge strings; masking then runs before the final cut to the field cap.
const MASK_SLACK = 1024;
const slackFor = (secrets) => Math.max(MASK_SLACK, ...secrets.map((secret) => String(secret).length));

// Secrets of every open event log in this process. Adapters cut short summaries (oneLine, maskThenClip) before the
// event reaches sanitizeEvent and have no secrets of their own, so the cut consults this set: an env secret that
// straddles the cut is masked whole first. Masking more than one log needs is harmless.
const ambientSecrets = new Map();
export function registerSecrets(secrets = []) {
  const token = Symbol('secrets');
  ambientSecrets.set(token, secrets.filter(Boolean));
  return () => { ambientSecrets.delete(token); };
}
export const openSecretCount = () => ambientSecrets.size;
const allSecrets = (secrets) => [...secrets, ...[...ambientSecrets.values()].flat()];

// Mask secrets and static secret shapes, then cut: the one-line summaries and notes that adapters cut themselves
// use this so a key near the cut never keeps a prefix too short for the patterns to recognise.
export function maskThenClip(value, max, secrets = []) {
  const text = typeof value === 'string' ? value : value == null ? '' : String(value);
  const all = allSecrets(secrets);
  return clip(redactSecrets(text.slice(0, max + slackFor(all)), all), max);
}

// First line only, cut to `max`, for headings and one-line summaries.
export function oneLine(value, max = 160, secrets = []) {
  const all = allSecrets(secrets);
  const first = redactSecrets(String(value ?? '').trim().split(/\r?\n/)[0]?.slice(0, max + slackFor(all)) ?? '', all);
  return first.length <= max ? first : `${first.slice(0, max - 1)}…`;
}

const FAMILIES = [
  ['shell', /^(bash|shell|run_command|exec_command|exec|command_execution|local_shell|terminal|powershell|stop_bash|read_bash|write_stdin|list_bash)$/i],
  ['read', /^(read|read_file|view|read_many_files|readfile|list_dir|ls|list_directory|readlints)$/i],
  ['edit', /^(edit|multiedit|str_replace|strreplace|edit_file|apply_patch|file_change|replace|notebookedit|editnotebook|patch)$/i],
  ['write', /^(write|write_file|create|create_file)$/i],
  ['search', /^(grep|glob|rg|find|grep_search|search|find_by_name|codebase_search|tool_search|toolsearch)$/i],
  ['web', /^(webfetch|websearch|web_fetch|web_search|search_web|read_url_content|browser|webview_browser)$/i],
  ['agent', /^(agent|task|subagent|invoke_subagent|spawn_agent|wait_agent|collab_agent|define_subagent|manage_subagents)$/i],
  ['plan', /^(taskcreate|taskupdate|tasklist|taskget|todowrite|update_plan|manage_task|update_steps|exitplanmode|enter_plan_mode|exit_plan_mode|plan|createplan)$/i],
  ['ask', /^(askuserquestion|ask_user|ask_question|request_user_input)$/i],
];

export function splitMcpName(name) {
  const match = /^mcp__(.+?)__(.+)$/.exec(String(name ?? ''));
  return match ? { server: match[1], tool: match[2] } : null;
}

export function toolFamily(name) {
  if (splitMcpName(name)) return 'mcp';
  for (const [family, pattern] of FAMILIES) if (pattern.test(String(name ?? ''))) return family;
  return 'other';
}

const TITLES = { shell: 'Run command', read: 'Read', edit: 'Edit', write: 'Write', search: 'Search', web: 'Web', agent: 'Subagent', plan: 'Plan', ask: 'Question', mcp: 'MCP', other: 'Tool' };
export const familyTitle = (family) => TITLES[family] ?? TITLES.other;

const pick = (input, keys) => {
  if (!input || typeof input !== 'object') return '';
  for (const key of keys) if (typeof input[key] === 'string' && input[key] !== '') return input[key];
  return '';
};

// What the tool was asked to do, on one line.
export function inputSummary(family, input) {
  if (typeof input === 'string') return oneLine(input, CAPS.input / 3);
  switch (family) {
    case 'shell': return oneLine(pick(input, ['command', 'cmd', 'CommandLine', 'script']), 200);
    case 'read': case 'write': case 'edit': return oneLine(pick(input, ['file_path', 'path', 'filePath', 'AbsolutePath', 'TargetFile', 'file']), 200);
    case 'search': return oneLine(pick(input, ['pattern', 'query', 'glob_pattern', 'Query', 'SearchPath']), 200);
    case 'web': return oneLine(pick(input, ['url', 'query', 'Url']), 200);
    case 'agent': return oneLine(pick(input, ['description', 'prompt', 'Prompt', 'name', 'agent']), 200);
    case 'ask': return oneLine(pick(input, ['question', 'message']), 200);
    default: break;
  }
  try {
    const text = JSON.stringify(input ?? {});
    return text === '{}' ? '' : oneLine(text, 200);
  } catch {
    return '';
  }
}

// Unified-style diff text from an old/new pair (apps that only report the edit arguments). Not clipped here:
// sanitizeEvent masks secrets first and clips after, so a secret never straddles the cut.
export function diffFromPair(path, before, after) {
  const minus = String(before ?? '').split('\n').map((line) => `-${line}`);
  const plus = String(after ?? '').split('\n').map((line) => `+${line}`);
  return { path: String(path ?? ''), patch: [...(before === '' || before == null ? [] : minus), ...plus].join('\n') };
}

// Hunks of { oldStart, oldLines, newStart, newLines, lines[] } (Claude structuredPatch) as one patch text.
export function diffFromHunks(path, hunks) {
  const out = [];
  for (const hunk of Array.isArray(hunks) ? hunks : []) {
    if (!hunk || !Array.isArray(hunk.lines)) continue;
    out.push(`@@ -${hunk.oldStart ?? 0},${hunk.oldLines ?? 0} +${hunk.newStart ?? 0},${hunk.newLines ?? 0} @@`);
    for (const line of hunk.lines) out.push(String(line));
  }
  return { path: String(path ?? ''), patch: out.join('\n') };
}

function maskDeep(value, secrets, hardMax) {
  if (typeof value === 'string') return redactSecrets(value.length > hardMax ? value.slice(0, hardMax) : value, secrets);
  if (Array.isArray(value)) return value.map((item) => maskDeep(item, secrets, hardMax));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = maskDeep(item, secrets, hardMax);
    return out;
  }
  return value;
}

const TEXT_FIELDS = { text: CAPS.text, output: CAPS.output, input: CAPS.input, detail: CAPS.detail, title: CAPS.title };

// Every adapter emits through this: it enforces the kind, masks secrets in every string (including nested
// ones), caps every long field, and drops anything that is not a known kind. Masking comes BEFORE clipping:
// clipping first would leave a prefix of a secret that straddles the cut, which no pattern then recognises.
export function sanitizeEvent(event, secrets = []) {
  if (!event || typeof event !== 'object' || !KINDS.includes(event.kind)) return null;
  // Room beyond each cap for a secret that straddles it (a known env secret may be longer than the default).
  const slack = slackFor(secrets);
  const pre = { ...event };
  for (const [field, max] of Object.entries(TEXT_FIELDS)) if (typeof pre[field] === 'string' && pre[field].length > max + slack) pre[field] = pre[field].slice(0, max + slack);
  const out = maskDeep(pre, secrets, CAPS.patch + slack);
  for (const [field, max] of Object.entries(TEXT_FIELDS)) if (typeof out[field] === 'string') out[field] = clip(out[field], max);
  if (Array.isArray(out.diffs)) out.diffs = out.diffs.slice(0, 20).map((diff) => ({ path: String(diff?.path ?? ''), patch: clip(diff?.patch ?? '', CAPS.patch) }));
  return out;
}

// A tool event in the running state; adapters call finishTool() with the same id when the result arrives.
export function startTool({ id, name, input, detail, ts, parent, mcp }) {
  // Some apps call every MCP tool through one wrapper whose arguments name the server and tool.
  const wrapped = input && typeof input === 'object' && typeof input.toolName === 'string' && (typeof input.namespace === 'string' || typeof input.server === 'string')
    ? { server: input.namespace ?? input.server, tool: input.toolName } : null;
  const mcpName = mcp ?? splitMcpName(name) ?? wrapped;
  const family = mcpName ? 'mcp' : toolFamily(name);
  return {
    kind: 'tool', id: String(id), name: String(name ?? ''), family, ts: ts ?? null,
    title: mcpName ? `${mcpName.server} · ${mcpName.tool}` : family === 'other' && name ? oneLine(name, CAPS.title) : familyTitle(family),
    input: inputSummary(family, input), ...(detail ? { detail } : {}),
    status: 'running', ...(mcpName ? { mcp: mcpName } : {}), ...(parent ? { parent } : {}),
  };
}

export function finishTool(tool, { ok, output, exitCode, durationMs, diffs, ts }) {
  return {
    ...tool, status: ok ? 'ok' : 'error', ...(ts ? { endedTs: ts } : {}),
    ...(output != null && output !== '' ? { output: String(output) } : {}),
    ...(Number.isInteger(exitCode) ? { exitCode } : {}),
    ...(Number.isFinite(durationMs) ? { durationMs } : {}),
    ...(diffs?.length ? { diffs } : {}),
  };
}
