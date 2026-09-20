// `aw-memory import docs` and the upkeep `doc-import` step: extract typed
// facts from docs (importers/docs.mjs), add them to the inbox as candidates,
// and record per-doc coverage (doc-coverage.mjs) so the next run continues
// where this one stopped.
//
// AI extraction uses the project's reviewer settings (`auto_review.ai`) and
// the same provider chain as auto-review; `doc_import.ai: off`, the `--ai off`
// flag, or a reviewer that resolves to `none` leave the deterministic rules
// only. Nothing here accepts memory: every fact is a candidate for review.
import { resolve } from 'node:path';
import { loadPolicy } from './policy.mjs';
import { normalizeAutoReviewConfig } from './auto-review-config.mjs';
import { createAiReviewer } from './ai-reviewer.mjs';
import { normalizeDocImportConfig } from './doc-import-config.mjs';
import { readDocCoverage, writeDocCoverage } from './doc-coverage.mjs';
import { appendImportCandidates } from './operations.mjs';
import { readMemoryCorpus } from './store.mjs';
import { collectFiles } from './importers/common.mjs';
import { DOC_EXTENSIONS, extractDocFacts, importDocPlaceholders, isDocPlaceholder } from './importers/docs.mjs';
import { retireCoveredPlaceholders } from './placeholder-retire.mjs';

function failure(diagnostics) {
  return { ok: false, diagnostics };
}

// Pre-Phase-20 placeholder records still in memory, so the report can say
// how to retire them once facts replace them.
async function legacyPlaceholders(root) {
  const corpus = await readMemoryCorpus(root);
  if (corpus.diagnostics.length > 0) return { accepted: [], candidates: [] };
  const placeholders = corpus.records.filter(isDocPlaceholder);
  return {
    accepted: placeholders.filter((record) => record.status === 'accepted').map((record) => record.id),
    candidates: placeholders.filter((record) => record.status === 'candidate').map((record) => record.id),
  };
}

// The AI extractor for this run, or null. Returns { reviewer, aiOff, reason }.
async function extractorFor(root, policy, { ai, env, fetchImpl, context }) {
  if (ai === 'off') return { reviewer: null, aiOff: true, reason: 'AI extraction is off' };
  const reviewer = await createAiReviewer(normalizeAutoReviewConfig(policy.auto_review).ai, {
    root,
    env,
    ...(fetchImpl ? { fetchImpl } : {}),
    ...(context ? { context } : {}),
  });
  if (reviewer.provider === 'none') return { reviewer: null, aiOff: false, reason: 'no AI provider is available (auto_review.ai); rules only' };
  return { reviewer, aiOff: false, reason: `AI extraction through ${reviewer.provider}` };
}

// Docs to process: the given paths (default: the whole project), or with
// `resumeOnly` the docs coverage already knows (upkeep never starts on new
// docs by itself).
async function docFiles(root, paths, coverage, { resumeOnly, skip }) {
  let files;
  if (resumeOnly) {
    const known = Object.keys(coverage.docs);
    files = (await collectFiles(root, known, DOC_EXTENSIONS)).filter((file) => known.includes(file));
  } else {
    files = await collectFiles(root, paths.length > 0 ? paths : ['.'], DOC_EXTENSIONS);
  }
  const skipped = new Set(skip.map((path) => path.replace(/\\/g, '/')));
  return files.map((file) => file.replace(/\\/g, '/')).filter((file) => !skipped.has(file));
}

// Options: paths, ai ('auto' | 'off'; default doc_import.ai), placeholder
// (the old per-file mode), dryRun (plan only: no model call, no write),
// resumeOnly, skip (paths never imported,
// e.g. scaffold placeholders), deadline (epoch ms), now, env, fetchImpl,
// context (a machineContext, tests). Returns { ok, mode, provider, docs,
// totals, appended, duplicates, invalid, legacy_placeholders, text }.
export async function runDocImport(root, {
  paths = [],
  ai,
  placeholder = false,
  dryRun = false,
  resumeOnly = false,
  skip = [],
  deadline = null,
  now = new Date(),
  env = process.env,
  fetchImpl,
  context,
} = {}) {
  const projectRoot = resolve(root);
  const policy = await loadPolicy(projectRoot);
  if (!policy.ok) return policy;
  const config = normalizeDocImportConfig(policy.policy.doc_import);
  const coverage = await readDocCoverage(projectRoot);
  const files = await docFiles(projectRoot, paths, coverage, { resumeOnly, skip });

  if (placeholder || config.mode === 'placeholder') {
    const records = await importDocPlaceholders(projectRoot, files, { now });
    const added = await appendImportCandidates(projectRoot, records, { dryRun });
    if (!added.ok) return added;
    const result = { ok: true, mode: 'placeholder', dry_run: dryRun, provider: 'none', docs: files.map((path) => ({ path, state: 'placeholder' })), totals: { docs: files.length, facts: records.length }, appended: added.appended, duplicates: added.duplicates, invalid: added.invalid, legacy_placeholders: { accepted: [], candidates: [] } };
    return { ...result, text: renderDocImport(result) };
  }

  const extractor = await extractorFor(projectRoot, policy.policy, { ai: ai ?? config.ai, env, fetchImpl, context });
  const extracted = await extractDocFacts(projectRoot, files, {
    config,
    reviewer: extractor.reviewer,
    aiOff: extractor.aiOff,
    coverage,
    budget: { remaining: config.max_ai_calls_per_run },
    deadline,
    // A dry run plans: the deterministic rules run (they are free and their
    // output is what a real run would add from rules), the model is never
    // called, and the report says how many calls a real run would spend.
    plan: dryRun,
    now,
  });
  const added = await appendImportCandidates(projectRoot, extracted.records, { dryRun });
  if (!added.ok) return added;
  // A fact that fails schema or redaction checks is not a candidate, so it
  // does not count toward a doc's coverage.
  const invalidIds = new Set(added.invalid.map((item) => item.id));
  const next = { docs: { ...extracted.coverage.docs } };
  for (const path of Object.keys(extracted.entries)) {
    next.docs[path] = { ...next.docs[path], fact_ids: next.docs[path].fact_ids.filter((id) => !invalidIds.has(id)) };
  }
  if (!dryRun && Object.keys(extracted.entries).length > 0) await writeDocCoverage(projectRoot, next);
  // Placeholders whose doc is now fully covered are retired (accepted) or
  // rejected (candidates) with an auditable auto-review record.
  const retirement = await retireCoveredPlaceholders(projectRoot, { now, dryRun });
  if (!retirement.ok) return retirement;

  const result = {
    ok: true,
    mode: 'facts',
    dry_run: dryRun,
    provider: extractor.reviewer ? extractor.reviewer.provider : 'none',
    ai: extractor.reason,
    docs: extracted.docs,
    totals: extracted.totals,
    appended: added.appended,
    duplicates: added.duplicates,
    invalid: added.invalid,
    placeholders: { retired: retirement.retired, rejected: retirement.rejected, failed: retirement.failed },
    legacy_placeholders: await legacyPlaceholders(projectRoot),
  };
  return { ...result, text: renderDocImport(result) };
}

function describeDoc(doc) {
  if (doc.state === 'placeholder') return `- \`${doc.path}\`: one placeholder artifact`;
  if (doc.state === 'unchanged') return `- \`${doc.path}\`: unchanged since the last import (${doc.facts} fact(s), AI ${doc.ai})`;
  if (doc.state === 'pending' || doc.state === 'skipped') return `- \`${doc.path}\`: ${doc.state}, ${doc.reason}`;
  const ai = doc.ai;
  if (ai.state === 'planned') {
    return `- \`${doc.path}\`: ${doc.facts} fact(s) from rules; a real run would make ${ai.planned_calls} AI call(s) over ${ai.sections_total} section(s) through ${ai.provider}`;
  }
  let aiText = `AI ${ai.state}`;
  if (ai.calls > 0) aiText += `: ${ai.calls} call(s), ${ai.facts} verified, ${ai.dropped} dropped (quote not at the cited lines)${ai.malformed > 0 ? `, ${ai.malformed} malformed` : ''}${ai.failed > 0 ? `, ${ai.failed} failed call(s)` : ''}`;
  if (ai.stopped) aiText += `; stopped: ${ai.stopped}`;
  return `- \`${doc.path}\`: ${doc.facts} fact(s) (${doc.rule_facts} from rules); ${aiText}`;
}

export function renderDocImport(result) {
  const lines = [`# Doc Import${result.dry_run ? ' (dry run)' : ''}`, ''];
  if (result.mode === 'placeholder') {
    lines.push(`Placeholder mode: ${result.totals.docs} doc(s), one artifact each.`);
  } else {
    const totals = result.totals;
    const offered = totals.ai_facts + totals.ai_dropped;
    // The drop rate is the anti-hallucination gate's own measurement. A run
    // -level figure makes a provider regression visible without reading the
    // per-doc lines or the JSON (bug B18).
    const dropRate = offered > 0 ? ` ${(100 * totals.ai_dropped / offered).toFixed(1)}% of AI facts dropped by quote verification.` : '';
    lines.push(
      `${result.ai}.`,
      `${totals.docs} doc(s): ${totals.extracted} extracted, ${totals.unchanged} unchanged, ${totals.pending} pending. ${totals.facts} fact(s): ${totals.rule_facts} from rules, ${totals.ai_facts} from AI (${totals.ai_calls} call(s), ${totals.ai_dropped} dropped by quote verification, ${totals.ai_malformed} malformed).${dropRate} ${totals.elapsed_ms} ms.`,
    );
    if (result.dry_run) {
      lines.push(`Plan only: no model call was made. A real run would spend about ${totals.ai_planned_calls} AI call(s).`);
    }
  }
  lines.push('', ...result.docs.map(describeDoc), '');
  const verb = result.dry_run ? 'Would add' : 'Added';
  lines.push(`${verb} ${result.appended} candidate(s); ${result.duplicates} already in memory.`);
  for (const item of result.invalid) lines.push(`Skipped invalid candidate ${item.id}: ${item.codes.join(', ')}.`);
  if (result.totals.pending > 0 || result.totals.ai_incomplete > 0) lines.push('Run `aw-memory import docs` again (or let upkeep run) to continue where this run stopped.');
  const done = result.placeholders;
  if (done && done.retired.length + done.rejected.length > 0) {
    const verb = result.dry_run ? 'Would retire' : 'Retired';
    lines.push('', `${verb} ${done.retired.length} accepted and ${result.dry_run ? 'reject' : 'rejected'} ${done.rejected.length} candidate pre-Phase-20 placeholder record(s): their docs are fully covered by extracted facts (reviewer auto, recorded in the ledger).`);
  }
  for (const item of done?.failed ?? []) lines.push(`Could not retire placeholder ${item.id}: ${item.codes.join(', ')}.`);
  const legacy = result.legacy_placeholders;
  if (legacy.accepted.length + legacy.candidates.length > 0) {
    lines.push('', `${legacy.accepted.length + legacy.candidates.length} pre-Phase-20 placeholder doc record(s) are still in memory; they hold no facts and stay out of boot context. Each is retired automatically once its doc is fully covered by extracted facts (run \`aw-memory import docs\` until its extraction completes): ${[...legacy.candidates, ...legacy.accepted].slice(0, 20).join(', ')}${legacy.accepted.length + legacy.candidates.length > 20 ? ', ...' : ''}.`);
  }
  lines.push('');
  return lines.join('\n');
}

export function docImportPayload(result) {
  const { ok: _ok, text: _text, ...payload } = result;
  return payload;
}
