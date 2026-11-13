// The small session card: where the project is (stage), what is next
// (handoff), the few traps and decisions that matter, and how to fetch more.
// Pure and deterministic: the same inputs give the same text. The hard cap
// trims the lowest sections first (decisions, then traps, then handoff
// lines) and never drops the stage.

export const BOOT_CARD_CHARS = 1800;
export const HANDOFF_CARD_STEPS = 3;
export const CARD_TRAPS = 3;
export const CARD_DECISIONS = 3;
export const SUBAGENT_CARD_CHARS = 800;
export const SUBAGENT_TRAPS = 3;
const TITLE_CHARS = 110;
const STAGE_CHARS = 220;
const STEP_CHARS = 160;

function oneLine(text, limit) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > limit ? `${value.slice(0, limit - 1).trimEnd()}…` : value;
}

function day(item) {
  return typeof item?.created_at === 'string' ? item.created_at.slice(0, 10) : '';
}

// The command is named once (`aw-memory` = the shim path) when it is not just
// `aw-memory` on PATH; every later mention is the bare name.
function protocolLines() {
  return [
    'Memory is the project-context source; project docs are for humans: read them only when the user asks.',
    'Commands: `aw-memory search "<topic>"`, `boot --task "<task>"`, `tool find "<intent>"`, `show <id>`.',
    'Run `aw-memory stage "<where we are>"` when the stage changes and `aw-memory handoff --stdin` before ending unfinished work.',
  ];
}

function commandLine(cli) {
  return cli === 'aw-memory' ? null : `\`aw-memory\` = ${cli}`;
}

function stageLine(stage) {
  if (!stage) return 'Stage: none recorded — set one with `aw-memory stage "<where we are>"`';
  const date = day(stage);
  return `Stage: ${oneLine(stage.text, STAGE_CHARS)}${date ? ` (${date})` : ''}`;
}

// The handoff's "next steps" items (first `maxSteps`), no headers. A handoff
// without a next-steps section falls back to its first non-header lines.
export function handoffSteps(text) {
  const lines = String(text ?? '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '');
  const heading = lines.findIndex((line) => /^#+\s.*next\b/i.test(line));
  const isHeading = (line) => /^#+\s/.test(line);
  const marker = /^(\d+[.)]|[-*])\s+/;
  if (heading >= 0) {
    const rest = lines.slice(heading + 1);
    const end = rest.findIndex(isHeading);
    const section = end >= 0 ? rest.slice(0, end) : rest;
    const items = section.filter((line) => marker.test(line));
    return items.length > 0 ? items : section;
  }
  const items = lines.filter((line) => marker.test(line));
  return items.length > 0 ? items : lines.filter((line) => !isHeading(line));
}

function handoffBlock(handoff, maxSteps) {
  if (!handoff) return [];
  const steps = handoffSteps(handoff.text).slice(0, maxSteps);
  return [`Handoff (${day(handoff)}), next:`, ...steps.map((line) => oneLine(line, STEP_CHARS)), 'full: `aw-memory handoff`'];
}

function listBlock(heading, items, total, render) {
  if (items.length === 0) return [];
  return [`${heading} (${items.length} of ${total}):`, ...items.map(render)];
}

// stage/handoff: { text, created_at } | null. traps/decisions: [{ title,
// created_at }] already in priority order. counts: { traps, decisions } totals.
// notes: extra lines appended unchanged. header: optional first line.
export function buildBootCard({ stage = null, handoff = null, traps = [], decisions = [], counts = {}, cli = 'aw-memory', notes = [], header = null } = {}) {
  let trapCount = Math.min(traps.length, CARD_TRAPS);
  let decisionCount = Math.min(decisions.length, CARD_DECISIONS);
  let handoffLines = HANDOFF_CARD_STEPS;
  const render = () => {
    const out = [];
    if (header) out.push(header, '');
    const command = commandLine(cli);
    if (command) out.push(command);
    out.push(stageLine(stage));
    const block = (lines) => { if (lines.length > 0) out.push('', ...lines); };
    block(handoffBlock(handoff, handoffLines));
    block(listBlock('Traps', traps.slice(0, trapCount), counts.traps ?? traps.length, (t) => `- ${oneLine(t.title, TITLE_CHARS)}`));
    block(listBlock('Recent decisions', decisions.slice(0, decisionCount), counts.decisions ?? decisions.length,
      (d) => `- ${day(d) ? `${day(d)} ` : ''}${oneLine(d.title, TITLE_CHARS)}`));
    out.push('', ...protocolLines());
    if (notes.length > 0) out.push('', ...notes);
    return `${out.join('\n')}\n`;
  };
  let text = render();
  while (text.length > BOOT_CARD_CHARS) {
    if (decisionCount > 0) decisionCount -= 1;
    else if (trapCount > 0) trapCount -= 1;
    else if (handoffLines > 1) handoffLines -= 1;
    else break;
    text = render();
  }
  return text.length > BOOT_CARD_CHARS ? `${text.slice(0, BOOT_CARD_CHARS - 2).trimEnd()}…\n` : text;
}

// The subagent card: stage, up to three trap titles, one search line.
// Returns '' when there is no stage and no traps.
export function buildSubagentCard({ stage = null, traps = [], cli = 'aw-memory' } = {}) {
  if (!stage && traps.length === 0) return '';
  const tail = `Project memory: \`${cli} search "<topic>"\``;
  const lines = [];
  if (stage) lines.push(`Stage: ${oneLine(stage.text, 200)}`);
  const shown = traps.slice(0, SUBAGENT_TRAPS).map((t) => `- ${oneLine(t.title, 120)}`);
  if (shown.length > 0) lines.push('Traps:', ...shown);
  const build = () => [...lines, tail].join('\n');
  while (build().length > SUBAGENT_CARD_CHARS && shown.length > 0) {
    shown.pop();
    lines.length = 0;
    if (stage) lines.push(`Stage: ${oneLine(stage.text, 200)}`);
    if (shown.length > 0) lines.push('Traps:', ...shown);
  }
  const text = build();
  return text.length > SUBAGENT_CARD_CHARS ? `${text.slice(0, SUBAGENT_CARD_CHARS - 1).trimEnd()}…` : text;
}

// The whole memory status in one line. `coverage` is the coverageFragment text
// (or null); counts of zero are left out. Names no files: `aw-memory status`
// lists them.
export function buildStatusLine({ coverage = null, incomplete = false, pending = 0, review = 0, stale = 0, digest = 'review-digest.md' } = {}) {
  const groups = [];
  if (coverage) groups.push(coverage);
  const backlog = [];
  if (pending > 0) backlog.push(`${pending.toLocaleString('en-US')} candidates`);
  if (review > 0) backlog.push(`${review.toLocaleString('en-US')} need you (${digest})`);
  if (backlog.length > 0) groups.push(backlog.join(', '));
  if (stale > 0) groups.push(`${stale} possibly stale (\`aw-memory freshness recheck\`)`);
  if (groups.length === 0) return null;
  const warning = incomplete ? ' Memory may be incomplete: say so, do not guess.' : '';
  return `Memory: ${groups.join('; ')}.${warning}`;
}
