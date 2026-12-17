// Pure helpers for the Sonnet-main + Opus-advisor split (no I/O).
//
// Evidence: arm SA4 of the model-split A/B. A Sonnet main session, a start-of-session
// guide, and a UserPromptSubmit hook that runs Opus itself on review/decision prompts.
// Ownership of settings entries: a hook is ours when its command mentions
// AW_MODEL_SPLIT_HOOK; every other hook and setting is kept.
import { fileURLToPath } from 'node:url';
import { resolveModel as resolveTierModel } from './model-tiers.mjs';

export const MODEL_SPLIT_MARKER = 'AW_MODEL_SPLIT_HOOK';
export const MODEL_SPLIT_HOOK_PATH = fileURLToPath(new URL('../model-split-hook.mjs', import.meta.url));
export const MODEL_SPLIT_EVENTS = [
  { event: 'SessionStart', timeout: 10 },
  { event: 'UserPromptSubmit', timeout: 85 },
];
export const MODEL_SET_BY_AW = resolveTierModel('claude', 'standard');

export const ADVISOR_COOLDOWN_PROMPTS = 3;
export const ADVISOR_MAX_CALLS_PER_SESSION = 8;

export function sanitizeSessionId(sessionId) {
  const cleaned = String(sessionId ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned.length > 0 ? cleaned.slice(0, 128) : 'default';
}

function normalizeSessionState(state) {
  const s = state && typeof state === 'object' ? state : {};
  const prompts = Number.isInteger(s.prompts) && s.prompts >= 0 ? s.prompts : 0;
  const calls = Number.isInteger(s.calls) && s.calls >= 0 ? s.calls : 0;
  const lastCallPrompt = Number.isInteger(s.lastCallPrompt) && s.lastCallPrompt >= 0 ? s.lastCallPrompt : null;
  return { prompts, calls, lastCallPrompt, fallbackNoted: s.fallbackNoted === true };
}

export function recordPrompt(state = {}) {
  const s = normalizeSessionState(state);
  return { ...s, prompts: s.prompts + 1 };
}

export function canInvokeAdvisor(state = {}, { cooldown = ADVISOR_COOLDOWN_PROMPTS, maxCalls = ADVISOR_MAX_CALLS_PER_SESSION } = {}) {
  const s = normalizeSessionState(state);
  if (s.calls >= maxCalls) return false;
  if (s.lastCallPrompt !== null && s.prompts - s.lastCallPrompt < cooldown) return false;
  return true;
}

export function recordAdvisorCall(state = {}) {
  const s = normalizeSessionState(state);
  return { ...s, calls: s.calls + 1, lastCallPrompt: s.prompts };
}

// Same pattern as the hook measured in the model-split A/B test (word boundaries included).
export const DECISION_RE = /\b(review|merge|patch|diff|pull request|design|architecture|trade-?offs?|should (we|i|it|the)|recommend\w*|which (option|approach)|brainstorm)\b/i;

// Background-agent completion notices also arrive as prompts; they are not the user asking.
export function isDecisionPrompt(prompt) {
  const text = String(prompt ?? '');
  return !text.trimStart().startsWith('<task-notification') && DECISION_RE.test(text);
}

export function modelFromArgs(argsString) {
  const tokens = String(argsString ?? '').split(/\s+/).filter(Boolean);
  let found = null;
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].startsWith('--model=')) found = tokens[i].slice('--model='.length) || found;
    else if (tokens[i] === '--model' && tokens[i + 1]) found = tokens[i + 1];
  }
  return found;
}

export function isHeadless(argsString) {
  return String(argsString ?? '').split(/\s+/).some((token) => token === '-p' || token === '--print');
}

// Entrypoints of interactive sessions. `claude -p` and SDK runs report sdk-cli and must never be
// steered; an unset value (older CLI versions) counts as the interactive CLI.
export const INTERACTIVE_ENTRYPOINTS = ['cli', 'claude-desktop', 'claude-vscode', 'claude-jetbrains'];

export function isInteractive({ entrypoint, parentArgs } = {}) {
  const kind = entrypoint || 'cli';
  return INTERACTIVE_ENTRYPOINTS.includes(kind) && !isHeadless(parentArgs);
}

// True when the session model is the Claude standard tier (the alias 'sonnet').
export function isSonnet(model) {
  return typeof model === 'string' && model.toLowerCase().includes(MODEL_SET_BY_AW);
}

// Model of the last real assistant entry; a bad (partial) line is skipped.
export function modelFromTranscript(jsonlText) {
  let model = null;
  for (const line of String(jsonlText ?? '').split('\n')) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // the CLI may be mid-write on the last line
    }
    if (entry?.isSidechain === true) continue; // a subagent's model is not the main session's
    const value = entry?.type === 'assistant' ? entry.message?.model : null;
    if (typeof value === 'string' && value && value !== '<synthetic>') model = value;
  }
  return model;
}

// Order of trust: what the session actually ran, then how it was launched, then config.
export function resolveModel({ transcriptText, parentArgs, envModel, settingsModels = [] } = {}) {
  const candidates = [
    modelFromTranscript(transcriptText),
    modelFromArgs(parentArgs),
    envModel || null,
    ...settingsModels,
  ];
  return candidates.find((value) => typeof value === 'string' && value) ?? null;
}

export const SONNET_GUIDE = [
  'Model routing: you run the main session on Sonnet. An `advisor` subagent (Opus) is available through the Agent tool (subagent_type "advisor").',
  'Call the advisor BEFORE you answer when: a design or approach choice has more than one workable option; two readings of a requirement lead to different work; debugging after two failed hypotheses; reviewing a diff or patch before merge, or any irreversible step; the user says "think hard" or "ask Opus".',
  'Do not call it for questions, lookups, status, summaries, or routine edits.',
  'Brief: User said (verbatim) / Goal / Facts (file:line) / Ruled out / Question / What I would do and why. Continue an earlier advisor with SendMessage when available. Then act on its decision packet and report in your own short words.',
  'Check before you claim: read the file or diff before saying what code or a change does (a commit message is not evidence); run a quick test, grep or git show when it would confirm or refute you; never decline to look. Keep to any length the user asks for.',
  'When context holds an "Advisor decision packet", Opus was already consulted for this turn: weigh it, check what you rely on, act on it, and do not call the advisor again for the same question.',
  'Project facts: 1. check project memory first (boot card, `aw-memory search "<topic>"`). 2. If memory has an answer, open the source file it cites or names (code, not docs; docs can be stale) and confirm there. 3. If code disagrees with memory, the code wins; say the record looks stale. 4. If memory is silent, search the repository. 5. Name the file (path:line) your answer comes from.',
].join('\n');

export const ADVISOR_SYSTEM = [
  'You are the advisor to a main session that runs on a smaller model. You get the user\'s words verbatim and the recent conversation.',
  'Check the facts you depend on yourself by reading the files (you have read-only file tools only). Do not edit files.',
  'Answer ONLY in this format, at most 250 words:',
  'Verdict: one or two sentences.',
  'Why: 2-3 bullets.',
  'Next steps: numbered, concrete enough to carry out without re-deriving anything (file:line where it matters).',
  'What would change this: one line.',
  'Confidence: high, medium or low.',
].join('\n');

export const HISTORY_MESSAGES = 8;
export const HISTORY_CHARS = 1500;

// Last user/assistant text messages from a transcript, oldest first, formatted for buildBrief.
export function recentMessagesFromTranscript(jsonlText) {
  const messages = [];
  for (const line of String(jsonlText ?? '').split('\n')) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // partial last line while the CLI is writing
    }
    if (entry?.isSidechain || (entry?.type !== 'user' && entry?.type !== 'assistant')) continue;
    const content = entry.message?.content;
    const text = typeof content === 'string' ? content
      : Array.isArray(content) ? content.filter((block) => block?.type === 'text').map((block) => block.text).join('\n') : '';
    if (text.trim() && !text.trimStart().startsWith('<task-notification')) {
      messages.push(`${entry.type === 'user' ? 'User' : 'Assistant'}: ${text}`);
    }
  }
  return messages.slice(-HISTORY_MESSAGES);
}

export const PROMPT_MAX_CHARS = 60_000;

// Keep the head and tail of an over-long prompt so the brief stays a sane size.
export function capPrompt(prompt, max = PROMPT_MAX_CHARS) {
  const text = String(prompt ?? '');
  if (text.length <= max) return text;
  const head = Math.ceil(max / 2);
  const tail = max - head;
  return `${text.slice(0, head)}\n[... ${text.length - max} chars omitted ...]\n${text.slice(text.length - tail)}`;
}

export function buildBrief(prompt, recentMessages = []) {
  const history = recentMessages.slice(-HISTORY_MESSAGES).map((message) => String(message).slice(0, HISTORY_CHARS));
  return [
    `User said (verbatim): ${capPrompt(prompt)}`,
    `Recent conversation (oldest first):\n${history.length ? history.join('\n\n') : '(none)'}`,
    'Question: what should the main session tell the user? Give your decision packet.',
  ].join('\n\n');
}

export function packetContext(packetText) {
  return `Advisor decision packet (Opus, consulted automatically for this turn):\n${packetText}\nWeigh it, check anything you rely on, act on it, and do not call the advisor again for the same question.`;
}

// Same escaping as nudgeCommand: inside double quotes, `\`, `"`, `$`, backquote and `}` get a backslash.
export function modelSplitCommand(path = MODEL_SPLIT_HOOK_PATH) {
  const escaped = String(path).replace(/[\\"$`}]/g, (char) => `\\${char}`);
  return `f="\${${MODEL_SPLIT_MARKER}:-${escaped}}"; [ -f "$f" ] || exit 0; exec node "$f"`;
}

const isOurs = (hook) => typeof hook?.command === 'string' && hook.command.includes(MODEL_SPLIT_MARKER);
const ownsGroup = (group) => Array.isArray(group?.hooks) && group.hooks.some(isOurs);

function groupsFor(settings, event) {
  if (settings.hooks === undefined) return [];
  if (settings.hooks === null || typeof settings.hooks !== 'object' || Array.isArray(settings.hooks)) {
    throw new TypeError('"hooks" is not an object');
  }
  const groups = settings.hooks[event];
  if (groups === undefined) return [];
  if (!Array.isArray(groups)) throw new TypeError(`"hooks.${event}" is not an array`);
  return groups;
}

// Pure: both hooks added or refreshed; `model` set to sonnet only when the user set none.
// `setModel: false` when the user already declined the model default.
export function mergeModelSplit(settings, command = modelSplitCommand(), { setModel = true } = {}) {
  const next = structuredClone(settings);
  for (const { event, timeout } of MODEL_SPLIT_EVENTS) {
    const groups = groupsFor(next, event);
    const wanted = { type: 'command', command, timeout };
    const owner = groups.find(ownsGroup);
    if (owner) owner.hooks = owner.hooks.map((hook) => (isOurs(hook) ? { ...hook, ...wanted } : hook));
    else groups.push({ hooks: [wanted] });
    next.hooks ??= {};
    next.hooks[event] = groups;
  }
  if (setModel && next.model === undefined) next.model = MODEL_SET_BY_AW;
  return next;
}

// Pure: our hooks removed (emptied containers dropped); `model` removed only when AW set it and it is unchanged.
export function removeModelSplit(settings, { modelSetByAw } = {}) {
  const next = structuredClone(settings);
  for (const { event } of MODEL_SPLIT_EVENTS) {
    let groups;
    try {
      groups = groupsFor(next, event);
    } catch {
      continue; // nothing of ours can live in a malformed block; leave it for the user
    }
    const kept = groups.flatMap((group) => {
      if (!Array.isArray(group?.hooks)) return [group];
      const hooks = group.hooks.filter((hook) => !isOurs(hook));
      if (hooks.length === group.hooks.length) return [group];
      return hooks.length > 0 ? [{ ...group, hooks }] : [];
    });
    if (kept.length > 0) next.hooks[event] = kept;
    else if (next.hooks) delete next.hooks[event];
  }
  if (next.hooks && typeof next.hooks === 'object' && Object.keys(next.hooks).length === 0) delete next.hooks;
  if (modelSetByAw && next.model === modelSetByAw) delete next.model;
  return next;
}

export function modelSplitStatus(settings) {
  const hooks = {};
  for (const { event } of MODEL_SPLIT_EVENTS) {
    try {
      hooks[event] = groupsFor(settings, event).some(ownsGroup);
    } catch {
      hooks[event] = false; // status must never throw on a file we would refuse to edit
    }
  }
  return { hooks, model: settings.model ?? null };
}

// Settings for the headless advisor. It loads no user/project/local settings, so the
// user's own hooks (memory capture, this hook) never run inside it, but it keeps the
// VM guard: every advisor tool call goes through the guard command, and a guard that
// fails or hangs blocks the call (onFailure: 'block', as in the installed guard).
// From the user's settings it carries only apiKeyHelper (sign-in) and the
// permissions.deny/ask rules (a second layer on top of the guard). `env` is never
// put here: this JSON is a command-line argument that `ps` shows, so the caller
// passes settings env through the process environment instead (advisorEnv).
export function advisorSettings({ guardCommand, matcher, timeoutSeconds, userSettings } = {}) {
  if (typeof guardCommand !== 'string' || !guardCommand) throw new Error('advisorSettings: guardCommand is required');
  const settings = {};
  const user = isPlainObject(userSettings) ? userSettings : {};
  if (typeof user.apiKeyHelper === 'string') settings.apiKeyHelper = user.apiKeyHelper;
  if (isPlainObject(user.permissions)) {
    const permissions = {};
    for (const key of ['deny', 'ask']) {
      const rules = Array.isArray(user.permissions[key]) ? user.permissions[key].filter((rule) => typeof rule === 'string') : [];
      if (rules.length > 0) permissions[key] = rules;
    }
    if (Object.keys(permissions).length > 0) settings.permissions = permissions;
  }
  settings.hooks = {
    PreToolUse: [{ matcher, hooks: [{ type: 'command', command: guardCommand, timeout: timeoutSeconds, onFailure: 'block' }] }],
  };
  return JSON.stringify(settings);
}

// String values of the user's settings `env`, for the advisor's process environment.
export function advisorEnv(userSettings) {
  const env = isPlainObject(userSettings) && isPlainObject(userSettings.env) ? userSettings.env : {};
  return Object.fromEntries(Object.entries(env).filter(([, value]) => typeof value === 'string'));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
