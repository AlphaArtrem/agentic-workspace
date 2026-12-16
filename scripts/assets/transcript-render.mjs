// Turns normalised transcript events (aw.transcript.v1) into a plain element tree, with no DOM and no HTML
// strings anywhere: text is only ever a string child, so nothing a model, a tool or a file prints can become
// markup. The page turns the tree into elements with createElement/textContent (board.js); the tests read the
// same tree in Node. Markdown is parsed by the vendored `marked` lexer (spec-compliant tokens only; its HTML
// renderer is never used) and mapped token by token.
import { marked } from './marked.esm.js';

// A node is a string (text) or { tag, attrs, children }.
export const h = (tag, attrs, ...children) => ({ tag, attrs: attrs ?? {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== '') });

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', hellip: '…', mdash: '—', ndash: '–', rarr: '→', larr: '←' };
// Markdown allows character references in ordinary text (not in code); the browser used to decode them.
export function decodeEntities(text) {
  return String(text).replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z]{2,8}));/g, (whole, dec, hex, name) => {
    if (name) return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : whole;
    const code = dec !== undefined ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole;
  });
}

// Only web and mail links become links; javascript:, data:, file: and relative paths stay as plain text.
export function safeHref(href) {
  try {
    const url = new URL(String(href));
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- markdown

function inline(tokens) {
  const out = [];
  for (const token of Array.isArray(tokens) ? tokens : []) {
    switch (token.type) {
      case 'text': out.push(token.tokens ? inline(token.tokens) : decodeEntities(token.text)); break;
      case 'escape': out.push(token.text); break;
      case 'strong': out.push(h('strong', {}, inline(token.tokens))); break;
      case 'em': out.push(h('em', {}, inline(token.tokens))); break;
      case 'del': out.push(h('del', {}, inline(token.tokens))); break;
      case 'codespan': out.push(h('code', { class: 'md-code' }, token.text)); break;
      case 'br': out.push(h('br')); break;
      case 'checkbox': out.push(h('input', { type: 'checkbox', disabled: true, checked: Boolean(token.checked), 'aria-label': token.checked ? 'done' : 'not done' })); break;
      case 'link': {
        const href = safeHref(token.href);
        out.push(href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer nofollow' }, inline(token.tokens)) : inline(token.tokens));
        break;
      }
      // Remote images are never loaded: the alt text stands in.
      case 'image': out.push(h('span', { class: 'md-image' }, `[image: ${decodeEntities(token.text || 'no description')}]`)); break;
      // Raw HTML in a message is shown as the text it is, never parsed.
      case 'html': out.push(token.text); break;
      default: out.push(typeof token.raw === 'string' ? token.raw : '');
    }
  }
  return out;
}

function listItem(item) {
  const parts = [];
  for (const token of item.tokens ?? []) {
    if (token.type === 'checkbox') parts.push(...inline([token]));
    else if (token.type === 'text') parts.push(token.tokens ? inline(token.tokens) : decodeEntities(token.text));
    else parts.push(blocks([token]));
  }
  return h('li', item.task ? { class: 'task' } : {}, parts);
}

const align = (value) => (value ? { class: `al-${value}` } : {});

function blocks(tokens) {
  const out = [];
  for (const token of Array.isArray(tokens) ? tokens : []) {
    switch (token.type) {
      case 'space': break;
      case 'paragraph': out.push(h('p', {}, inline(token.tokens))); break;
      case 'text': out.push(h('p', {}, token.tokens ? inline(token.tokens) : decodeEntities(token.text))); break;
      case 'heading': out.push(h(`h${Math.min(6, token.depth + 2)}`, { class: 'md-h' }, inline(token.tokens))); break;
      case 'code': out.push(codeBlock(token.text, token.lang)); break;
      case 'blockquote': out.push(h('blockquote', {}, blocks(token.tokens))); break;
      case 'hr': out.push(h('hr')); break;
      case 'list': out.push(h(token.ordered ? 'ol' : 'ul', token.ordered && Number.isInteger(token.start) && token.start !== 1 ? { start: token.start } : {}, token.items.map(listItem))); break;
      case 'table':
        out.push(h('div', { class: 'md-table' }, h('table', {},
          h('thead', {}, h('tr', {}, token.header.map((cell) => h('th', { scope: 'col', ...align(cell.align) }, inline(cell.tokens))))),
          h('tbody', {}, token.rows.map((row) => h('tr', {}, row.map((cell) => h('td', align(cell.align), inline(cell.tokens)))))))));
        break;
      case 'html': out.push(h('pre', { class: 'md-literal' }, token.text.replace(/\n+$/, ''))); break;
      default: if (typeof token.raw === 'string' && token.raw.trim()) out.push(h('p', {}, token.raw.trim()));
    }
  }
  return out;
}

// The markdown text as block nodes. Text that cannot be lexed is shown as it is.
export function markdownTree(text) {
  const source = String(text ?? '');
  try {
    return blocks(marked.lexer(source, { gfm: true, breaks: false }));
  } catch {
    return [h('pre', { class: 'md-literal' }, source)];
  }
}

// ---------------------------------------------------------------- code and diffs

const DIFF_LINE = /^(?:[+-].*|@@ .* @@.*|diff --git .*|index [0-9a-f]+\.\..*|\\ No newline.*)$/;
export function looksLikeDiff(text) {
  const lines = String(text).split('\n').filter((l) => l !== '');
  return lines.length > 0 && lines.some((l) => /^@@ /.test(l) || /^[+-]{3} /.test(l)) && lines.every((l) => DIFF_LINE.test(l) || l.startsWith(' '));
}

export function diffStats(patch) {
  let added = 0;
  let removed = 0;
  for (const line of String(patch).split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added += 1;
    else if (line.startsWith('-') && !line.startsWith('---')) removed += 1;
  }
  return { added, removed };
}

const diffClass = (line) => {
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) return 'meta';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  return 'ctx';
};

export function diffTree(patch) {
  return h('pre', { class: 'diff', tabindex: '0' }, h('code', {}, String(patch).split('\n').map((line) => h('span', { class: `dl ${diffClass(line)}` }, line === '' ? ' ' : line))));
}

export function codeBlock(text, lang) {
  const label = String(lang ?? '').trim().split(/\s+/)[0].slice(0, 24);
  const isDiff = label === 'diff' || label === 'patch' || (label === '' && looksLikeDiff(text));
  return h('div', { class: 'code' },
    h('div', { class: 'code-head' }, h('span', { class: 'lang' }, isDiff ? 'diff' : (label || 'text')), h('button', { type: 'button', class: 'copy', 'data-copy': '1' }, 'Copy')),
    isDiff ? diffTree(text) : h('pre', { tabindex: '0' }, h('code', {}, String(text))));
}

// ---------------------------------------------------------------- events

export const fmtDuration = (ms) => {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
  return `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`;
};

export const fmtCount = (n) => {
  if (!Number.isFinite(n)) return '';
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k`;
  return String(Math.round(n));
};

const GLYPH = { shell: '$', read: '▤', edit: '✎', write: '✚', search: '⌕', web: '◍', agent: '◈', plan: '☰', ask: '?', mcp: '⬡', other: '•' };
const STATUS_LABEL = { running: 'running', ok: 'done', error: 'failed' };

function toolTree(ev) {
  const status = ev.status in STATUS_LABEL ? ev.status : 'ok';
  const diffs = Array.isArray(ev.diffs) ? ev.diffs : [];
  const body = [];
  for (const diff of diffs) {
    const { added, removed } = diffStats(diff.patch);
    body.push(h('div', { class: 'tool-diff' },
      h('div', { class: 'tool-diff-head' }, h('span', { class: 'path' }, diff.path || 'file'), h('span', { class: 'plus' }, `+${added}`), h('span', { class: 'minus' }, `−${removed}`)),
      diffTree(diff.patch)));
  }
  if (ev.detail) body.push(h('pre', { class: 'tool-detail', tabindex: '0' }, ev.detail));
  if (ev.output) body.push(h('pre', { class: status === 'error' ? 'tool-out err' : 'tool-out', tabindex: '0' }, ev.output));
  if (Number.isInteger(ev.exitCode) && ev.exitCode !== 0) body.push(h('div', { class: 'tool-exit' }, `exit code ${ev.exitCode}`));
  const hasBody = body.length > 0;
  const head = [
    h('span', { class: 'glyph', 'aria-hidden': 'true' }, GLYPH[ev.family] ?? GLYPH.other),
    h('span', { class: 'tool-title' }, ev.title || 'Tool'),
    ev.input ? h('code', { class: 'tool-input' }, ev.input) : null,
    diffs.length ? h('span', { class: 'tool-stat' }, `+${diffs.reduce((n, d) => n + diffStats(d.patch).added, 0)} −${diffs.reduce((n, d) => n + diffStats(d.patch).removed, 0)}`) : null,
    ev.durationMs ? h('span', { class: 'tool-time' }, fmtDuration(ev.durationMs)) : null,
    h('span', { class: `status st-${status}` }, STATUS_LABEL[status]),
  ];
  // A call with nothing to expand is a plain row; one with a diff or output folds open on click.
  return hasBody
    ? h('details', { class: `ev tool fam-${ev.family ?? 'other'} st-${status}`, 'data-id': ev.id }, h('summary', {}, head), h('div', { class: 'tool-body' }, body))
    : h('div', { class: `ev tool plain fam-${ev.family ?? 'other'} st-${status}`, 'data-id': ev.id }, h('div', { class: 'tool-row' }, head));
}

// One event as a tree, or null for kinds the stream does not show (usage and limits feed the side panel).
export function eventTree(ev) {
  switch (ev?.kind) {
    case 'user': return h('div', { class: ev.brief ? 'ev user brief' : 'ev user' }, h('div', { class: 'who' }, ev.brief ? 'Brief' : 'You'), h('div', { class: 'md' }, markdownTree(ev.text)));
    case 'assistant':
      return ev.raw
        ? h('div', { class: 'ev assistant raw' }, h('div', { class: 'who' }, 'Output'), h('pre', { class: 'raw-out', tabindex: '0' }, ev.text))
        : h('div', { class: `ev assistant${ev.phase === 'commentary' ? ' commentary' : ''}` }, h('div', { class: 'md' }, markdownTree(ev.text)));
    case 'thinking': {
      const time = Number.isFinite(ev.durationMs) ? ` · ${fmtDuration(ev.durationMs)}` : '';
      if (ev.hidden || !ev.text) return h('div', { class: 'ev thinking quiet' }, h('span', { class: 'glyph', 'aria-hidden': 'true' }, '…'), `Thought${time}`, ev.hidden ? ' (the app does not share its reasoning)' : '');
      return h('details', { class: 'ev thinking' }, h('summary', {}, h('span', { class: 'glyph', 'aria-hidden': 'true' }, '…'), `Thinking${time}`), h('div', { class: 'md' }, markdownTree(ev.text)));
    }
    case 'tool': return toolTree(ev);
    case 'note': return h('div', { class: `ev note${ev.level === 'warn' ? ' warn' : ''}` }, ev.text);
    case 'error': return h('div', { class: 'ev error', role: 'alert' }, ev.text);
    case 'status': {
      if (ev.state === 'running') return null;
      const label = { done: 'Finished', failed: 'Failed', limit: 'Stopped: usage limit reached' }[ev.state] ?? String(ev.state);
      return h('div', { class: `ev status-line st-${ev.state}` }, ev.text && ev.state !== 'limit' ? `${label} (${ev.text})` : label);
    }
    default: return null;
  }
}

// ---------------------------------------------------------------- the stream as a list

// Keeps what the viewer shows: events in arrival order, a tool call updated in place when it is re-emitted with
// the same id, and the newest usage / limits / status kept apart for the side panel.
export function createEventStore() {
  const items = [];
  const byId = new Map();
  const state = { usage: null, limits: null, status: null, items };
  return {
    state,
    // Returns true when anything the viewer shows changed.
    add(events) {
      let changed = false;
      for (const ev of Array.isArray(events) ? events : []) {
        if (!ev || typeof ev !== 'object') continue;
        if (ev.kind === 'usage') { state.usage = ev; changed = true; continue; }
        if (ev.kind === 'limits') { state.limits = ev; changed = true; continue; }
        if (ev.kind === 'status') state.status = ev;
        if (ev.kind === 'tool' && ev.id !== undefined) {
          const at = byId.get(ev.id);
          if (at !== undefined) { items[at] = ev; changed = true; continue; }
          byId.set(ev.id, items.length);
        }
        items.push(ev);
        changed = true;
      }
      return changed;
    },
  };
}

// ---------------------------------------------------------------- serialising (tests and fallbacks)

const VOID_TAGS = new Set(['br', 'hr', 'input']);
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function serialize(node) {
  if (typeof node === 'string') return escapeHtml(node);
  const attrs = Object.entries(node.attrs).filter(([, v]) => v !== false && v !== null && v !== undefined).map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${escapeHtml(v)}"`)).join('');
  if (VOID_TAGS.has(node.tag)) return `<${node.tag}${attrs}>`;
  return `<${node.tag}${attrs}>${node.children.map(serialize).join('')}</${node.tag}>`;
}
export function textOf(node) {
  return typeof node === 'string' ? node : node.children.map(textOf).join('');
}
