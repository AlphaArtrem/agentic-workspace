#!/usr/bin/env node
// Measures doc fact extraction on the eval fixture (scripts/fixtures/
// memory-doc-extract/) with the AI this machine has: facts per doc, the
// quote-verification drop rate, AI calls, and time, scored against the
// hand-labeled expected facts. With --review it also runs auto-review on the
// extracted candidates and reports reviewer calls and time.
//
//   node scripts/memory-doc-extract-eval.mjs [--ai auto|off] [--review] [--max-reviews <n>] [--json]
//
// It works on a temporary copy of the fixture and never touches a real
// project. `--ai auto` uses the same provider chain as auto-review (a
// configured OpenAI-compatible endpoint, the Claude Code CLI, the Codex CLI),
// so it can spend model calls; `--ai off` measures the rules alone. The
// regression test (scripts/memory-doc-extract.test.mjs) covers the same
// fixture hermetically with a scripted extractor.
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fromRepoRoot } from './lib/paths.mjs';
import { initMemoryProject } from '../packages/mnema/lib/memory/store.mjs';
import { defaultPolicy } from '../packages/mnema/lib/memory/policy.mjs';
import { runDocImport } from '../packages/mnema/lib/memory/doc-import.mjs';
import { runAutoReview } from '../packages/mnema/lib/memory/auto-review.mjs';
import { scoreExtraction } from '../packages/mnema/lib/memory/doc-extract-eval.mjs';

const FIXTURE = fromRepoRoot('packages', 'mnema', 'test', 'fixtures', 'memory-doc-extract');

function parseArgs(argv) {
  const options = { ai: 'auto', review: false, maxReviews: 40, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--ai') options.ai = argv[++index];
    else if (arg === '--review') options.review = true;
    else if (arg === '--max-reviews') options.maxReviews = Number(argv[++index]);
    else if (arg === '--json') options.json = true;
    else throw new Error(`unknown option ${arg}`);
  }
  if (!['auto', 'off'].includes(options.ai)) throw new Error('--ai must be auto or off');
  if (!Number.isInteger(options.maxReviews) || options.maxReviews < 1 || options.maxReviews > 500) throw new Error('--max-reviews must be 1 to 500');
  return options;
}

async function readInbox(root) {
  const text = await readFile(join(root, '.aw', 'memory', 'inbox.jsonl'), 'utf8');
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

async function measure(options) {
  const root = await mkdtemp(join(tmpdir(), 'aw-memory-extract-eval-'));
  try {
    await cp(join(FIXTURE, 'project'), root, { recursive: true });
    await initMemoryProject(root);
    const policy = { ...defaultPolicy(), auto_review: { ai: { provider: 'auto', max_reviews_per_run: options.maxReviews } } };
    await writeFile(join(root, '.aw', 'memory', 'policy.yaml'), `${JSON.stringify(policy, null, 2)}\n`, 'utf8');

    const started = Date.now();
    const imported = await runDocImport(root, { ai: options.ai });
    if (!imported.ok) throw new Error(imported.diagnostics.map((item) => `${item.code} ${item.message}`).join('; '));
    const extractionMs = Date.now() - started;
    const inbox = await readInbox(root);
    const expected = JSON.parse(await readFile(join(FIXTURE, 'expected.json'), 'utf8'));
    const score = scoreExtraction(inbox, expected);
    const totals = imported.totals;
    const sent = totals.ai_facts + totals.ai_dropped;
    const result = {
      provider: imported.provider,
      extraction: {
        ms: extractionMs,
        docs: imported.docs.map((doc) => ({ path: doc.path, facts: doc.facts, rule_facts: doc.rule_facts, ai_facts: doc.ai?.facts ?? 0, ai_dropped: doc.ai?.dropped ?? 0, ai_calls: doc.ai?.calls ?? 0, ai_state: doc.ai?.state })),
        facts: totals.facts,
        ai_calls: totals.ai_calls,
        ai_failed_calls: totals.ai_failed_calls,
        ai_facts_returned: sent + totals.ai_malformed,
        ai_verified: totals.ai_facts,
        ai_dropped: totals.ai_dropped,
        ai_malformed: totals.ai_malformed,
        drop_rate: sent === 0 ? 0 : Math.round((totals.ai_dropped / sent) * 1000) / 1000,
      },
      score,
    };
    if (options.review) {
      const reviewStarted = Date.now();
      const review = await runAutoReview(root, { limit: 500 });
      if (!review.ok) throw new Error(review.diagnostics.map((item) => item.code).join(', '));
      result.review = { ms: Date.now() - reviewStarted, provider: review.provider, counts: review.counts, timing: review.timing };
    }
    return result;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function render(result) {
  const { extraction, score } = result;
  const lines = [
    `# Doc Extraction Eval (${result.provider === 'none' ? 'rules only' : `rules + AI via ${result.provider}`})`,
    '',
    `Extraction: ${extraction.facts} fact(s) in ${extraction.ms} ms; ${extraction.ai_calls} AI call(s), ${extraction.ai_facts_returned} AI fact(s) returned, ${extraction.ai_verified} verified, ${extraction.ai_dropped} dropped (drop rate ${extraction.drop_rate}), ${extraction.ai_malformed} malformed.`,
    `Score: recall ${score.recall} (${score.matched}/${score.expected}), precision ${score.precision}.`,
    '',
    '| Doc | Facts | Rules | AI verified | AI dropped | AI calls |',
    '| --- | --- | --- | --- | --- | --- |',
    ...extraction.docs.map((doc) => `| ${doc.path} | ${doc.facts} | ${doc.rule_facts} | ${doc.ai_facts} | ${doc.ai_dropped} | ${doc.ai_calls} |`),
  ];
  if (score.missed.length > 0) lines.push('', 'Missed:', ...score.missed.map((item) => `- ${item.file}:${item.lines.join('-')} ${item.fact}`));
  if (score.false_positives.length > 0) lines.push('', 'Not in the expected list:', ...score.false_positives.map((item) => `- ${item.ref} [${item.type}] ${item.statement}`));
  if (result.review) {
    const { counts, timing } = result.review;
    lines.push('', `Review (${result.review.provider}): ${counts.accepted} accepted, ${counts.merged} merged, ${counts.rejected} rejected, ${counts.escalated} escalated, ${counts.deferred} deferred; ${timing.ai_calls} reviewer call(s), ${timing.ai_ms} ms in calls, ${result.review.ms} ms total.`);
  }
  lines.push('');
  return lines.join('\n');
}

try {
  const options = parseArgs(process.argv.slice(2));
  const result = await measure(options);
  process.stdout.write(options.json ? `${JSON.stringify(result, null, 2)}\n` : render(result));
} catch (error) {
  process.stderr.write(`memory-doc-extract-eval: ${error.message}\n`);
  process.exitCode = 1;
}
