// The swarm board page. Everything shown is built with createElement and textContent from plain trees
// (transcript-render.mjs): nothing from a snapshot or a transcript is ever parsed as HTML.
import { createEventStore, eventTree, fmtCount, fmtDuration, h, markdownTree } from './transcript-render.mjs';
import { etaText } from './limit-eta.mjs';

const $ = (id) => document.getElementById(id);
const SAFE_ATTR = /^(id|class|href|target|rel|type|checked|disabled|start|scope|tabindex|role|aria-[a-z-]+|data-[a-z-]+)$/;

// Plain tree -> DOM. Attribute names are allow-listed; there are no event or style attributes.
function toDom(node) {
  if (typeof node === 'string') return document.createTextNode(node);
  const el = document.createElement(node.tag);
  for (const [name, value] of Object.entries(node.attrs)) {
    if (!SAFE_ATTR.test(name) || value === false || value === null || value === undefined) continue;
    if (name === 'class') el.className = value;
    else if (typeof value === 'boolean') el.toggleAttribute(name, value);
    else el.setAttribute(name, String(value));
  }
  for (const child of node.children) el.appendChild(toDom(child));
  return el;
}
const mount = (parent, ...trees) => { for (const tree of trees.flat()) if (tree) parent.appendChild(toDom(tree)); return parent; };
const clear = (el) => { el.replaceChildren(); return el; };

const state = {
  snapshot: null, sel: { repoId: null, threadId: null, workerId: null }, tab: 'transcript', hideTools: false,
  feeds: new Map(), // "repo/thread/worker" -> { store, offset, plain, exists }
};
const keyOf = (repoId, threadId, workerId) => `${repoId}/${threadId}/${workerId}`;

// ---------------------------------------------------------------- snapshot helpers

const allThreads = () => (state.snapshot?.repos ?? []).flatMap((repo) => repo.threads.map((thread) => ({ repo, thread })));
function current() {
  const found = allThreads().find(({ repo, thread }) => repo.repoId === state.sel.repoId && thread.threadId === state.sel.threadId);
  return found ?? allThreads()[0] ?? null;
}
const threadActive = (thread) => thread.workers.some((w) => w.alive);
const sha = (value) => (value ? String(value).slice(0, 10) : '—');

function totals(thread) {
  let tokens = 0; let any = false; let cost = 0; let priced = false;
  for (const w of thread.workers) {
    const t = w.usage?.tokens;
    if (t && Number.isFinite(t.total)) { tokens += t.total; any = true; }
    if (Number.isFinite(w.usage?.costUsd)) { cost += w.usage.costUsd; priced = true; }
  }
  return { tokens: any ? tokens : null, cost: priced ? cost : null };
}

// ---------------------------------------------------------------- left rail

function renderRail() {
  const nav = clear($('threads'));
  const sel = current();
  for (const repo of state.snapshot?.repos ?? []) {
    if (!repo.threads.length) continue;
    mount(nav, h('div', { class: 'repo-name' }, repo.name || repo.repoId));
    for (const thread of repo.threads) {
      const running = thread.workers.filter((w) => w.alive).length;
      const button = toDom(h('button', { type: 'button', class: 'thread-btn', 'aria-current': sel && sel.thread === thread ? 'true' : 'false', 'data-repo': repo.repoId, 'data-thread': thread.threadId },
        h('div', { class: 't' }, thread.threadId),
        h('div', { class: 'm' }, `${thread.workers.length} workers · ${running ? `${running} running` : 'idle'}`)));
      nav.appendChild(button);
    }
  }
  if (!nav.children.length) mount(nav, h('p', { class: 'muted' }, 'No threads yet.'));
}

// ---------------------------------------------------------------- header, tiles, roster

function waveSteps(thread) {
  const waves = [...new Set(thread.workers.map((w) => w.wave).filter(Number.isInteger))].sort((a, b) => a - b);
  return waves.map((wave) => {
    const members = thread.workers.filter((w) => w.wave === wave);
    const done = members.every((w) => ['done', 'failed', 'killed'].includes(w.status));
    const label = wave === 1 ? 'Wave 1 · read only' : wave === 2 ? 'Wave 2 · writers' : `Wave ${wave}`;
    return h('span', { class: `step ${done ? 'done' : members.some((w) => w.alive) ? 'on' : ''}` }, `${done ? '✓ ' : ''}${label}`);
  });
}

function tile(k, v, note) {
  return h('div', { class: 'tile' }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v), note ? h('div', { class: 'n' }, note) : null);
}

function renderTiles(thread) {
  const workers = thread.workers.filter((w) => w.role !== 'critic');
  const running = thread.workers.filter((w) => w.alive).length;
  const verdicts = new Map(thread.verdicts.map((v) => [v.workerId, v.verdict]));
  const approved = workers.filter((w) => verdicts.get(w.id) === 'approved').length;
  const sum = totals(thread);
  const live = thread.workers.flatMap((w) => w.usage?.limit?.windows ?? []).filter((win) => Number.isFinite(win.remainingPct));
  const tightest = live.length ? live.reduce((a, b) => (a.remainingPct <= b.remainingPct ? a : b)) : null;
  return [
    tile('Members', `${workers.length}`, `${running} running now`),
    tile('Critic approvals', `${approved} / ${workers.filter((w) => w.wave === 2).length}`, 'writers approved by a critic'),
    tile('Tokens', sum.tokens === null ? '—' : fmtCount(sum.tokens), sum.tokens === null ? 'no app reported counts' : 'reported by each app'),
    tile('Tightest plan limit', tightest ? `${tightest.remainingPct}% left` : '—', tightest ? `${tightest.window || 'window'} · ${tightest.group || 'plan'}` : 'no app reported a limit'),
    sum.cost !== null ? tile('API cost', `$${sum.cost.toFixed(2)}`, 'list prices, API-key workers only') : null,
  ];
}

function memberCard(w, selected) {
  const plan = w.billing?.mode ?? 'unknown';
  return h('button', { type: 'button', class: 'member', 'aria-pressed': selected ? 'true' : 'false', 'data-worker': w.id },
    h('div', { class: 'top' }, h('span', { class: `dot ${w.alive ? 'running' : w.status}` }), h('span', { class: 'name' }, w.name || w.id),
      h('span', { class: `pill ${plan === 'api' ? 'api' : plan === 'subscription' ? 'sub' : 'local'}` }, plan === 'subscription' ? 'plan' : plan)),
    h('div', { class: 'desc' }, w.description || (w.role === 'critic' ? `Reviews ${w.reviews ?? 'a worker'}` : 'No description')),
    h('div', { class: 'meta' }, h('span', {}, w.role === 'critic' ? 'critic' : `wave ${w.wave ?? '?'}`), h('span', {}, w.harness ?? ''), h('span', {}, w.model ?? w.usage?.model ?? ''), h('span', {}, w.alive ? 'live' : (w.status ?? ''))));
}

// ---------------------------------------------------------------- transcript pane

function feedFor(repoId, threadId, workerId) {
  const key = keyOf(repoId, threadId, workerId);
  if (!state.feeds.has(key)) state.feeds.set(key, { store: createEventStore(), offset: 0, plain: null, exists: null, rendered: 0, nodes: [] });
  return state.feeds.get(key);
}

const nearBottom = (el) => el.scrollHeight - el.scrollTop - el.clientHeight < 60;

function paintStream(container, feed) {
  const stick = nearBottom(container);
  const items = feed.store.state.items;
  const visible = (ev) => !(state.hideTools && (ev.kind === 'tool' || ev.kind === 'thinking'));
  // Rebuild only when the visible list changed shape; otherwise update tool rows in place so open ones stay open.
  const key = `${state.hideTools}|${items.length}`;
  if (feed.paintedKey === key && feed.paintedVersion === feed.version) return;
  const previous = new Map();
  for (const [index, node] of feed.nodes) previous.set(index, node);
  const frag = document.createDocumentFragment();
  const nodes = [];
  items.forEach((ev, index) => {
    if (!visible(ev)) return;
    const tree = eventTree(ev);
    if (!tree) return;
    const old = previous.get(index);
    // The same event as last time keeps its element (and whether the person had folded it open).
    if (old && old.ev === ev) { frag.appendChild(old.el); nodes.push([index, old]); return; }
    const el = toDom(tree);
    if (old?.el?.open) el.open = true;
    frag.appendChild(el);
    nodes.push([index, { ev, el }]);
  });
  feed.nodes = nodes;
  feed.paintedKey = key;
  feed.paintedVersion = feed.version;
  container.replaceChildren(frag);
  if (feed.live) mount(container, h('div', { class: 'cursor-row' }, h('span', { class: 'cursor', 'aria-hidden': 'true' })));
  if (!items.length) mount(container, h('p', { class: 'note-line' }, feed.exists === false ? 'No structured transcript for this run.' : 'Waiting for the first event…'));
  if (stick) container.scrollTop = container.scrollHeight;
}

async function loadEvents(repoId, threadId, worker) {
  const feed = feedFor(repoId, threadId, worker.id);
  const q = `repo=${encodeURIComponent(repoId)}&thread=${encodeURIComponent(threadId)}&worker=${encodeURIComponent(worker.id)}`;
  try {
    const res = await fetch(`/api/events?${q}&offset=${feed.offset}`);
    if (!res.ok) return false;
    const data = await res.json();
    feed.exists = data.exists;
    if (data.next < feed.offset) { feed.store = createEventStore(); feed.nodes = []; } // the log was rewritten (a retry)
    feed.offset = data.next;
    if (feed.store.add(data.events)) feed.version = (feed.version ?? 0) + 1;
    feed.live = worker.alive;
    if (data.exists === false && feed.plain === null) {
      const plain = await fetch(`/api/transcript?${q}`);
      if (plain.ok) { const body = await plain.json(); feed.plain = body.exists ? body.text : ''; feed.version = (feed.version ?? 0) + 1; }
    }
    return data.size > data.next; // more waiting: ask again at once
  } catch {
    return false;
  }
}

let pollTimer = null;
function pollSelected() {
  clearTimeout(pollTimer);
  const sel = current();
  const worker = sel?.thread.workers.find((w) => w.id === state.sel.workerId);
  if (!sel || !worker || state.tab !== 'transcript') return;
  const run = async () => {
    const more = await loadEvents(sel.repo.repoId, sel.thread.threadId, worker);
    renderTranscriptBody();
    const fresh = current()?.thread.workers.find((w) => w.id === worker.id);
    if (!fresh || state.sel.workerId !== worker.id) return;
    if (more) pollTimer = setTimeout(run, 50);
    else if (fresh.alive || (feedFor(sel.repo.repoId, sel.thread.threadId, worker.id).tail ?? 0) < 2) {
      const feed = feedFor(sel.repo.repoId, sel.thread.threadId, worker.id);
      feed.tail = fresh.alive ? 0 : (feed.tail ?? 0) + 1; // once finished, two more reads catch the closing events
      pollTimer = setTimeout(run, 1000);
    }
  };
  run();
}

function renderTranscriptBody() {
  const sel = current();
  const body = $('stream');
  if (!sel || !body) return;
  const feed = feedFor(sel.repo.repoId, sel.thread.threadId, state.sel.workerId);
  const worker = sel.thread.workers.find((w) => w.id === state.sel.workerId);
  feed.live = Boolean(worker?.alive);
  if (feed.exists === false && feed.plain) {
    if (feed.paintedPlain !== feed.plain) {
      clear(body);
      mount(body, h('p', { class: 'note-line' }, 'This run has no structured transcript; showing the plain output the board captured.'), h('pre', { class: 'raw-out', tabindex: '0' }, feed.plain));
      feed.paintedPlain = feed.plain;
    }
    return;
  }
  paintStream(body, feed);
  renderSide();
}

// ---------------------------------------------------------------- side panel (usage, limits)

function etaLine(win) {
  const resetsAtMs = win.resetsAt ? Date.parse(win.resetsAt) : NaN;
  return etaText({ usedPct: Number.isFinite(win.remainingPct) ? 100 - win.remainingPct : NaN, resetsAtMs, label: win.window });
}

function limitBars(windows, source) {
  return windows.map((win) => {
    const left = Number.isFinite(win.remainingPct) ? win.remainingPct : null;
    const cls = left === null ? '' : left < 15 ? 'low' : left < 40 ? 'mid' : '';
    return h('div', { class: 'lim' },
      h('div', { class: 'row' }, h('span', {}, `${win.window || 'window'}${win.group ? ` · ${win.group}` : ''}`), h('span', {}, left === null ? '?' : `${left}% left`)),
      h('div', { class: 'bar', role: 'img', 'aria-label': left === null ? 'unknown' : `${left}% left` }, h('i', { class: cls, style: undefined }, '')),
      etaLine(win) ? h('div', { class: 'src eta' }, etaLine(win)) : null,
      win.resetsAt ? h('div', { class: 'src' }, `resets ${new Date(win.resetsAt).toLocaleString()}`) : null,
      source ? h('div', { class: 'src' }, `from ${source}`) : null);
  });
}

function renderSide() {
  const side = $('side');
  const sel = current();
  if (!side || !sel) return;
  const worker = sel.thread.workers.find((w) => w.id === state.sel.workerId);
  if (!worker) return;
  const feed = feedFor(sel.repo.repoId, sel.thread.threadId, worker.id);
  const liveUsage = feed.store.state.usage;
  const liveLimits = feed.store.state.limits;
  const u = worker.usage;
  const t = u?.tokens;
  const rows = [];
  const kv = (k, v) => rows.push(h('dt', {}, k), h('dd', {}, v));
  kv('Plan', worker.billing ? `${worker.billing.mode}${worker.billing.plan ? ` · ${worker.billing.plan}` : ''}` : 'not recorded yet');
  kv('Model', worker.model ?? liveUsage?.model ?? u?.model ?? 'not reported');
  kv('Harness', worker.harness ?? '—');
  if (worker.startedAt) kv('Started', new Date(worker.startedAt).toLocaleTimeString());
  if (worker.startedAt && worker.endedAt) kv('Took', fmtDuration(Date.parse(worker.endedAt) - Date.parse(worker.startedAt)));
  if (worker.branch) kv('Branch', `${worker.branch} @ ${sha(worker.commitSha)}`);
  const tokenRows = [];
  const tk = (k, v) => { if (Number.isFinite(v)) tokenRows.push(h('dt', {}, k), h('dd', {}, fmtCount(v))); };
  const src = liveUsage ?? null;
  if (src) { tk('Input', src.inputTokens); tk('Output', src.outputTokens); tk('Cache read', src.cacheReadTokens); tk('Cache write', src.cacheWriteTokens); tk('Reasoning', src.reasoningTokens); }
  else if (t) { tk('Input', t.input); tk('Output', t.output); tk('Cache read', t.cacheRead); tk('Cache write', t.cacheWrite); }
  const ctx = src?.contextTokens && src?.contextWindow ? Math.round((src.contextTokens / src.contextWindow) * 100) : null;
  const windows = u?.limit?.windows?.length ? u.limit.windows : (liveLimits?.windows ?? []).filter((w) => Number.isFinite(w.usedPct)).map((w) => ({ window: w.label || w.id, group: liveLimits.plan ?? '', remainingPct: Math.max(0, Math.round((100 - w.usedPct) * 10) / 10), resetsAt: Number.isFinite(w.resetsAt) ? new Date(w.resetsAt).toISOString() : null }));
  clear(side);
  mount(side,
    h('div', { class: 'block' }, h('h3', {}, 'Run'), h('dl', { class: 'kv' }, rows)),
    h('div', { class: 'block' }, h('h3', {}, 'Tokens'),
      tokenRows.length ? h('dl', { class: 'kv' }, tokenRows) : h('p', { class: 'src' }, u?.tokensNote || `${worker.harness ?? 'This app'} reported no token counts yet`),
      ctx !== null ? h('p', { class: 'src' }, `Context window ${ctx}% used (${fmtCount(src.contextTokens)} of ${fmtCount(src.contextWindow)})`) : null,
      src ? h('p', { class: 'src' }, 'Counts as reported by the app while it ran.') : null),
    h('div', { class: 'block' }, h('h3', {}, 'Plan limit'),
      windows.length ? limitBars(windows, u?.limit?.source ?? liveLimits?.source) : h('p', { class: 'src' }, u?.limitNote || 'Not reported by this app.'),
      worker.cooldown ? h('p', { class: 'warnline' }, `Provider cooling down until ${new Date(worker.cooldown.until).toLocaleTimeString()} (${worker.cooldown.class}).`) : null,
      Number.isFinite(u?.costUsd) ? h('p', { class: 'src' }, `API cost $${u.costUsd.toFixed(4)} — ${u.costNote ?? ''}`) : null));
  // The bar width is data, so it is set through the CSSOM (allowed by the policy), never as markup.
  side.querySelectorAll('.bar').forEach((bar, i) => { const w = windows[i]; if (w && Number.isFinite(w.remainingPct)) bar.firstChild.style.width = `${Math.min(100, Math.max(0, w.remainingPct))}%`; });
}

// ---------------------------------------------------------------- detail pane

function renderBriefTab(pane, thread, worker) {
  const feed = feedFor(state.sel.repoId, thread.threadId, worker.id);
  const brief = feed.store.state.items.find((e) => e.kind === 'user' && e.brief);
  mount(pane, h('div', { class: 'panel-body md' }, brief ? markdownTree(brief.text) : h('p', { class: 'muted' }, 'The brief appears once the worker has started.')));
}

function renderCriticTab(pane, thread, worker) {
  const verdicts = thread.verdicts.filter((v) => v.workerId === (worker.role === 'critic' ? worker.reviews : worker.id));
  const critic = thread.workers.find((w) => w.role === 'critic' && w.reviews === (worker.role === 'critic' ? worker.reviews : worker.id));
  if (!verdicts.length) return mount(pane, h('div', { class: 'panel-body' }, h('p', { class: 'muted' }, worker.wave === 2 || worker.role === 'critic' ? 'No critic verdict recorded yet.' : 'Wave 1 workers are read-only and are not reviewed by a critic.')));
  return mount(pane, h('div', { class: 'panel-body' }, verdicts.map((v) => h('div', {},
    h('div', { class: 'verdict' }, h('span', { class: `status st-${v.verdict === 'approved' ? 'ok' : 'error'}` }, v.verdict ?? 'none'), h('span', { class: 'muted' }, `on ${sha(v.reviewed_commit_sha)}`)),
    h('dl', { class: 'kv' }, h('dt', {}, 'Critic'), h('dd', {}, `${v.criticProfileId ?? '?'} (${v.criticFamily ?? '?'})`), h('dt', {}, 'Reviewed'), h('dd', {}, `${v.workerFamily ?? '?'} worker`)),
    v.error ? h('p', { class: 'warnline' }, v.error) : null)),
  critic && critic.id !== worker.id ? h('p', {}, h('button', { type: 'button', class: 'link-btn', 'data-worker': critic.id }, `Open the critic's transcript (${critic.name || critic.id})`)) : null));
}

function renderDetail(sel) {
  const root = $('detail');
  clear(root);
  const worker = sel.thread.workers.find((w) => w.id === state.sel.workerId);
  if (!worker) { mount(root, h('p', { class: 'empty' }, 'Select a member to read what it did.')); return; }
  const pane = toDom(h('section', { class: 'pane' }));
  const tabs = [['transcript', 'Transcript'], ['brief', 'Brief'], ['critic', 'Critic verdict']];
  mount(pane, h('div', { class: 'tabs', role: 'tablist' },
    tabs.map(([id, label]) => h('button', { type: 'button', class: 'tab', role: 'tab', 'aria-selected': state.tab === id ? 'true' : 'false', 'data-tab': id }, label)),
    h('span', { class: 'spacer' }),
    state.tab === 'transcript' ? h('label', { class: 'toggle' }, h('input', { type: 'checkbox', id: 'hide-tools', checked: state.hideTools }), 'Hide tool calls and thinking') : null));
  if (state.tab === 'transcript') {
    pane.appendChild(toDom(h('div', { class: 'stream', id: 'stream', tabindex: '0', role: 'log', 'aria-live': 'off', 'aria-label': `Transcript of ${worker.name || worker.id}` })));
  } else {
    const body = document.createElement('div');
    pane.appendChild(body);
    if (state.tab === 'brief') renderBriefTab(body, sel.thread, worker); else renderCriticTab(body, sel.thread, worker);
  }
  const side = toDom(h('aside', { class: 'side', id: 'side', 'aria-label': 'Usage and limits' }));
  const grid = toDom(h('div', { class: 'detail' }));
  grid.append(pane, side);
  root.appendChild(grid);
  if (state.tab === 'transcript') { const feed = feedFor(sel.repo.repoId, sel.thread.threadId, worker.id); feed.paintedKey = null; renderTranscriptBody(); } else renderSide();
}

// ---------------------------------------------------------------- main

function render() {
  const sel = current();
  renderRail();
  const main = $('main');
  if (!sel) { return; }
  state.sel.repoId = sel.repo.repoId;
  state.sel.threadId = sel.thread.threadId;
  if (!sel.thread.workers.some((w) => w.id === state.sel.workerId)) {
    const running = sel.thread.workers.find((w) => w.alive);
    state.sel.workerId = (running ?? sel.thread.workers[0])?.id ?? null;
  }
  const keep = main.scrollTop;
  clear(main);
  mount(main,
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, `Thread ${sel.thread.threadId}`), h('p', { class: 'muted' }, `${sel.repo.name} · base ${sha(sel.thread.baseSha)} · updated ${sel.thread.updatedAt ? new Date(sel.thread.updatedAt).toLocaleString() : '—'}`)),
      h('div', { class: 'steps' }, waveSteps(sel.thread))),
    h('div', { class: 'tiles' }, renderTiles(sel.thread)),
    h('div', { class: 'roster', role: 'group', 'aria-label': 'Members' }, sel.thread.workers.map((w) => memberCard(w, w.id === state.sel.workerId))),
    h('div', { id: 'detail' }));
  main.scrollTop = keep;
  renderDetail(sel);
  pollSelected();
}

// Re-render only when the snapshot content changed (the server also only sends real changes).
function applySnapshot(snapshot) {
  state.snapshot = snapshot;
  const workers = allThreads().flatMap(({ thread }) => thread.workers);
  $('status').textContent = `Live · ${workers.filter((w) => w.alive).length} running of ${workers.length} workers`;
  render();
}

function select(workerId) { state.sel.workerId = workerId; render(); }

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const thread = target.closest('.thread-btn');
  if (thread) { state.sel = { repoId: thread.dataset.repo, threadId: thread.dataset.thread, workerId: null }; render(); return; }
  const member = target.closest('[data-worker]');
  if (member) { select(member.dataset.worker); return; }
  const tab = target.closest('[data-tab]');
  if (tab) { state.tab = tab.dataset.tab; render(); return; }
  const copy = target.closest('[data-copy]');
  if (copy) {
    const code = copy.closest('.code')?.querySelector('code');
    navigator.clipboard?.writeText(code?.textContent ?? '').then(() => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1200); }, () => { copy.textContent = 'Copy failed'; });
  }
});
document.addEventListener('change', (event) => {
  if (event.target instanceof Element && event.target.id === 'hide-tools') {
    state.hideTools = event.target.checked;
    const sel = current();
    if (sel) { const feed = feedFor(sel.repo.repoId, sel.thread.threadId, state.sel.workerId); feed.paintedKey = null; feed.nodes = []; }
    renderTranscriptBody();
  }
});

function connect() {
  const source = new EventSource('/events');
  source.onmessage = (event) => {
    try { applySnapshot(JSON.parse(event.data)); } catch (error) { $('status').textContent = `Could not read an update: ${error.message}`; }
  };
  source.onerror = () => { $('status').textContent = 'Disconnected. Retrying…'; };
}
connect();
