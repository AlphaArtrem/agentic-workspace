// The small session card: where the project is (stage), what is next
// (handoff), the few traps and decisions that matter, and how to fetch more.
// Pure and deterministic: the same inputs give the same text. The hard cap
// trims the lowest sections first (decisions, then traps, then handoff
// lines) and never drops the stage.

export const BOOT_CARD_CHARS = 3200;
export const HANDOFF_CARD_LINES = 10;
export const CARD_TRAPS = 5;
export const CARD_DECISIONS = 5;
export const SUBAGENT_CARD_CHARS = 800;
export const SUBAGENT_TRAPS = 3;
const TITLE_CHARS = 160;
const LINE_CHARS = 200;

function oneLine(text, limit) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > limit ? `${value.slice(0, limit - 1).trimEnd()}…` : value;
}

function day(item) {
  return typeof item?.created_at === 'string' ? item.created_at.slice(0, 10) : '';
}

function protocolLines(cli) {
  return [
    'Memory is the project-context source. Project docs are human reference: read them only when the user asks.',
    `Search: \`${cli} search "<topic>"\`; task briefing: \`${cli} boot --task "<task>"\`; scripts: \`${cli} tool find "<intent>"\`.`,
    `Update \`${cli} stage "<where we are>"\` when the stage changes;`,
    `run \`${cli} handoff --stdin\` before ending a session with unfinished work.`,
  ];
}

function stageLine(stage, cli) {
  if (!stage) return `Stage: none recorded — set one with \`${cli} stage "<where we are>"\``;
  const date = day(stage);
  return `Stage: ${oneLine(stage.text, 500)}${date ? `  (${date})` : ''}`;
}

function handoffBlock(handoff, cli, maxLines) {
  if (!handoff) return [];
  const all = String(handoff.text ?? '').split(/\r?\n/).map((line) => line.trimEnd()).filter((line) => line.trim() !== '');
  const shown = all.slice(0, Math.min(HANDOFF_CARD_LINES, maxLines));
  const lines = [`Handoff (${day(handoff)}):`, ...shown.map((line) => oneLine(line, LINE_CHARS))];
  if (shown.length < all.length) lines.push(`… full: \`${cli} handoff\``);
  return lines;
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
  let handoffLines = HANDOFF_CARD_LINES;
  const render = () => {
    const out = [];
    if (header) out.push(header, '');
    out.push(stageLine(stage, cli));
    const block = (lines) => { if (lines.length > 0) out.push('', ...lines); };
    block(handoffBlock(handoff, cli, handoffLines));
    block(listBlock('Traps', traps.slice(0, trapCount), counts.traps ?? traps.length, (t) => `- ${oneLine(t.title, TITLE_CHARS)}`));
    block(listBlock('Recent decisions', decisions.slice(0, decisionCount), counts.decisions ?? decisions.length,
      (d) => `- ${day(d) ? `${day(d)} ` : ''}${oneLine(d.title, TITLE_CHARS)}`));
    out.push('', ...protocolLines(cli));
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
