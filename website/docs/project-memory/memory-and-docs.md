---
title: How Agents Use Memory And Docs
description: In a project with memory, agents take project context from memory and leave the docs to humans. What that means, how the hooks enforce it, and how to switch it on or tighten it.
sidebar_label: Memory And Docs
sidebar_position: 3
---

# How Agents Use Memory And Docs

In a project with AW project memory, `.aw/memory/` is the sole operational source of truth for project context: agents read memory first, then confirm each fact in the source file memory names. When code and memory (or docs) disagree, the code wins and the agent reports which record or doc looks stale; when memory is silent, the agent searches the code, not internal docs.

| Source | What agents use it for |
| --- | --- |
| Memory: session-start boot context, `aw-memory search`, `aw-memory tool find`, the guard | Project facts, current state, traps, decisions, and handoff (SSOT) |
| `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` | How to work: style, output format, validation, and safety rules |
| Internal human docs (`human_docs`: `docs/` without a built doc framework, `HANDOFF*.md`, `TRACKER*.md`, `TODO*.md`) | For humans only: read or write ONLY when the user explicitly asks in the current turn |
| Built documentation frameworks (`product_docs`: Docusaurus, Astro Starlight, Fumadocs, Nextra, VitePress, MkDocs, Sphinx/Breathe, mdBook, Antora, DocFX, Sandcastle, Mintlify, Fern, TypeDoc, Doxygen, OpenAPI/Swagger/Redoc/Scalar, Storybook, Widgetbook, and inline source comments) | Product artifacts: read and update normally alongside behavior changes, and capture durable learnings in memory |
| Claude Code's auto memory (`~/.claude/projects/<folder>/memory/`) | Disabled on install (`autoMemoryEnabled: false`) and imported into `.aw/memory/` via `aw-memory import claude-auto` so the two stores never diverge |
| Codex or Antigravity harness memory, when enabled | User preferences and working habits. AW remains the source for facts and decisions about projects with AW memory. |

Do not dual-write between memory and internal human docs: durable choices, traps, and findings go into memory (`aw-memory record` / `aw-memory close-session`; the global instructions ask agents to save verified learnings this way after material work, and Release Step 7 asks for them with every release), while built product/API documentation (`product_docs`) is updated normally alongside code changes.

The rule is in the workspace's global instructions, so every agent that loads them follows it. Two mechanisms enforce it in each project: automatic instruction upgrades (`ensureSsotMigration`) and the symmetric read+write `docs_access` hook guard (`product_docs` exempted).

## What Agents See At Session Start

Boot context answers, in this order, the four things an agent cannot start without:

1. **Current State (what is live or configured now)** — the newest records that describe the present configuration, roster, or limits.
2. **Operator Boundary (the operator does this, not you)** — always shown when memory holds any operator action, and a standing boundary ("every `--send` is the operator's") comes before a one-off task.
3. **Traps (known ways this project bites)** — the most severe active trap first, not merely the newest.
4. **Handoff And Next Steps (what changed recently)**, then **Invariants (rules that must keep holding)**, recent decisions, and everything else.

Records are ranked by the newest date they carry — on the record, on its evidence, or inside the text they quote, ignoring dates in the future, which are expiries and range bounds rather than freshness — then by how specific the statement is (numbers, names, paths), so a vague restatement never outranks the fact with the figures in it. Near-identical statements collapse to one inside a section, so a single topic repeated by four documents cannot fill the budget, and each section keeps its turn, so a long trap list cannot crowd out the rest. A fact cited from a handoff, status, or changelog document counts as a handoff fact whatever its subject says. Facts *about* documents, placeholder records, and anything an unreviewed candidate disputes are left out. The result is deterministic and fits the budget.

When the briefing picks something surprising, ask it why:

```bash
aw-memory boot --explain
```

It reports how many records each section had to choose from, the ranking signals behind every record it showed (the newest date it is about, whether the wording is severe, whether it reads as a standing boundary, how specific it is, how strong its evidence is), what each section nearly chose instead, and why a section is empty.

In SSOT mode (`doc_import.upkeep: false` by default, and `doc-coverage.json` marked `retired_from_loop: true` by `ensureSsotMigration`), session-start cards and boot briefings no longer nag about `0/N docs current` or unimported/changed internal docs. If pending `doc-fact` candidates remain in `inbox.jsonl`, boot adds a one-line count (`N doc fact(s) await review.`). When you explicitly opt into `doc_import.upkeep: true` and have not run SSOT migration, `boot` still reports doc-coverage gaps and each `import docs` run reconciles re-read docs against accepted facts ([Document Reconciliation](./project-memory-maintenance.md#document-reconciliation)).

Reconciliation also records the parts of a document's "current state" sections that no accepted fact comes from, and session start and search add a second line when the task or the query matches one:

```text
Coverage gap for this topic: memory holds no accepted fact from `docs/live.md` "landing arms" (Live > 1. Current state, lines 72-73). If the question is about what is current there, say memory has nothing on it rather than answering from an older record.
```

That is the honest answer, and it is better than the nearest older record: say memory has nothing, and ask whether to read the document.

## How Search Orders Answers

`aw-memory search` and a boot with a task answer a question, so they order records by what is true now, not by word overlap alone. A project that has gone through many versions of a strategy can have a dozen records that share more of a question's words with the old versions than with the current one; relevance alone filled the limit with history. Search now takes a pool of five times the limit (at least 25, at most 200), reorders it, and only then cuts to the limit.

1. **Query intent.** The question is read as *present* ("current", "now", "still", "latest", or a present-tense question), *past* (an explicit date such as `2025-11`, or "was", "before", "used to", "history"), or *neutral*. A date beats a present word; otherwise a present word wins. "In v12" counts as past only beside a past word.
2. **Supersede chains.** A superseded record never ranks above the record that replaced it. `--historical` shows both, with the newer one first.
3. **Score multipliers** on the fused relevance score. They apply in full to a present question, at half strength to a neutral one, and not at all to a past one, so "worker pool size in 2025-11" still returns the dated record first. They stack:

   | Record | Multiplier |
   |---|---|
   | Trusted live-state fact | ×1.3 |
   | Era fact (has an `as_of`, its subject or quoted row names a day, its only evidence is a commit, or it says "since &lt;date&gt;" and another record about the same thing states a newer day) | ×0.6 |
   | Evidence is only dated rows, with no `as_of` | ×0.7 |
   | Archive chunk | ×0.5 |
   | Imported inventory: a script record from the scripts importer, a commit record from the git importer, or an archive chunk of a code file kept as text (`run.sh.txt`, `eval.py`) | ×0.6, in full for a present or neutral question (not halved), not for a past one |
| A plan whose results are also candidates: its doc title reads as a plan (pre-registration, proposal, plan) and a record from another doc titled as its result (results, verdict, findings, PASS, FAIL) on the same topic is in the pool | ×0.5, in full for every question, past ones included, unless the question asks for the plan |

   Inventory is one record per repo script (`Script \`node scripts/x.mjs\`: <one-line purpose>`) and one per imported commit. Both match the words of nearly any natural-language question about the project, so on a store with hundreds of them they filled the top of the list and pushed down the accepted rule that answered ("Which RPC do the analysis scripts use?" listed six script records before the invariant that names the provider). The multiplier steps them back, and does not apply when the question is plausibly asking for the item itself: it names a path or a file ("scripts/x.mjs", "check.sh"), starts with "run" or "how do I run" followed by a script-like name, or, for commit records, contains the word "commit" or "commits". Hand-recorded scripts and commits, and retired scripts (which are warnings), are never demoted.

4. **Pairwise currency.** Where two records in the pool are about one setting, an applied change comes before a pending line and a current fact before an era fact. This step is skipped for a past question, which asked for the older fact.

   Currency comes from a stamp or from being the newest statement. A commit message is history, true about the day of the commit, so a commit-only record is an era fact on that day. A record that says "since 2026-09-23" counts as current only while no other record about the same thing states a newer day (a newer "since", a newer trusted `verified_at`, a newer era); otherwise it is an era fact on its own date, and the newer record is read first. This is judged on the pool at search time and is not stored. See [Facts About One Day](./project-memory-maintenance.md#facts-about-one-day).

**One answer per idea.** The last step before the limit moves two kinds of result below the cut, without removing them: a record that cites lines overlapping those of a record already above it (one passage said twice; neighbouring lines are separate facts), and a fourth or later result from the same source file (`retrieval.diversity.per_source`, default 3). `--explain` lists each one, for example `demoted by diversity: same lines as mem_…`.

Archive chunks are embedded like records. `aw-memory embeddings warm` (and `upkeep`) embeds every chunk of the archive index into the same vector cache and drops the vectors of chunks that left the index, and the semantic adapter scores the chunks that have a vector (`retrieval.adapters.embeddings.archive`, on by default). At query time chunks are read from the cache only, never embedded, so a chunk that has not been warmed is ranked lexically alone. Without this vote a chunk that matched a question best by words still lost under rank fusion to any record that appeared in both the word and the meaning list.

Question words ("did", "does", "do", "is", "was", "can", "would", "what", "which", "who", "where", "when", "why", "how", "whether") carry no weight in a query: they are dropped when other words remain, including the forms the stemmer would otherwise turn into a new word ("does" into "doe").

A long record that bundles many facts (a table rendered as one line, a multi-sentence summary) is not penalised for its length: its statement scores as the better of the whole text and its best part (a sentence, a `;` clause or a table cell, at most 40 parts of three words or more, weighted 0.9), so one clause that answers a short question can lead the record to the top.

**Optional rerank.** Fusion knows how well a record matches the words of a question, not whether it answers it. On a benchmark store, 15 of 18 missed questions had their answer in memory at ranks 4 to 42 after lexical and embedding fusion. `retrieval.rerank` adds one relevance judgement from a model on the top candidates. It is off by default and runs only for `aw-memory search` and a boot with a task, never in a hook, the guard, reconcile, review, or any cache-only path.

- **How it works.** After the pool is fused and superseded records are dropped, the top `top_n` (default 20) are sent in one chat completion as numbered one-line items (`[n] (type, AS OF date | current | archive) subject: statement`, cut at 300 characters) with an instruction to treat item text as data. The model returns `{"ranking":[n,...]}`, best first. Each of those records then gets `weight / (rrf_k + position)` added to its fused score (default weight 2), and the currency multipliers, supersede chains and the limit run as before. So a model cannot lift an older era's record over the current one for a present question, and records beyond `top_n` are unchanged. Item numbers the model does not mention follow the mentioned ones in their old order; unknown and duplicate numbers are ignored.
- **The boost is a nudge, not an override.** With the default weight, the best-ranked record passes a lexical rank-1 record only when the model also places that record a few positions down (about position 4 or lower for a gap of five ranks). Raise `weight` (up to 10) to let the model decide more.
- **Enable it with a local model.** `{"retrieval": {"rerank": {"enabled": true}}}` uses `provider: "auto-local"`: it asks a loopback LM Studio (`127.0.0.1:1234`) and then Ollama (`127.0.0.1:11434`, or `OLLAMA_HOST` when that is a loopback address) which models they list and picks the first one that is not an embedding or reranker model. It never contacts another machine. Set `model` to choose one. Use `provider: "openai-compatible"` with `base_url` and `model` for a hosted endpoint; a key is sent only under the same rule as the AI reviewer (an origin the owner chose, never one only the project names) and is never logged. Use `provider: "command"` with an argv that reads `{"version":1,"query","items":[{"n","id","text"}]}` on stdin and writes `{"ranking":[...]}`.
- **Latency.** One search then waits for one model call, typically 1 to 10 seconds for a small local chat model with 20 items (`timeout_ms`, unset means 20 s, 1 to 300 s; see the next paragraphs for `ai`). `--explain` shows the provider, model, latency in milliseconds, and each record's rerank position. Pass `--no-rerank` (CLI) or `no_rerank` (MCP) for a fast search.
- **If it fails**, the order is unchanged and the output says `rerank: <provider> failed (<reason>); results not reranked`. After two failures in a row the rerank is skipped for 60 seconds (per process), so a stopped local server costs two slow searches, not all of them.
- **Use the Claude CLI as the reranker, spending few calls.** `{"retrieval": {"rerank": {"enabled": true, "provider": "ai", "model": "opus"}}}` runs the rerank through the project's AI reviewer (`auto_review.ai`, [Which AI It Uses](./ai-providers.mdx)): the Claude Code CLI on your login when that is what the reviewer resolves to, with `model` (here `opus`) used for this call in place of the reviewer's configured model, and no model set means the reviewer's own. It shares the reviewer's provider choice, health check, quota cooldown and `auto` fallback, so a plan that is out of quota is left alone for search too ([When A Provider Runs Out](./ai-providers.mdx#when-a-provider-runs-out)). Its prompt sends at most 40 candidates (`top_n`), each cut at 220 characters, with the model asked for the best 5 item numbers only. The next three settings apply to every provider.
- **Only when unsure (`when`).** With the default `ambiguous`, a search that is already clear makes no call: fewer than 4 candidates, a question that names an exact id (`mem_...`) or a file path, a fused #1 that scores at least 1.5 times the #2, or a fused #1 that is also #1 in every adapter that returned results when at least two did (lexical and embeddings agree). Otherwise the model is asked. `--explain` says which rule applied either way (`rerank skipped: confident (...)`). `"when": "always"` asks every time.
- **Never twice (`cache_days`).** The ranking is kept in `.aw/memory/cache/rerank-cache.json`, keyed by the provider, model, question (lowercased, spaces collapsed) and the candidate ids with a hash of each one's subject and statement. The same question over unchanged records reuses it (`--explain` says `rerank: cached`); a changed statement, a different candidate set, or a different model asks again. Rankings are kept 30 days by default, at most 2000; `0` turns the cache off. The file holds hashes and item numbers, not memory text, and a damaged file is ignored and rebuilt.
- **A daily cap (`max_calls_per_day`).** At most 40 real provider calls per UTC day by default. Past it a search runs without the rerank and says `rerank: daily cap reached (40)`; cached rankings still apply. `0` means cache only. Searches that were skipped as confident, answered from the cache, or met an unavailable provider cost nothing against the cap. `aw-memory ai status` has a Rerank section with the provider and model, `when`, today's calls against the cap, cache hits, searches skipped as confident, and the cache size.
- **Timeout.** A headless CLI session is slower than a local server, and a call that times out still spends credit, so with `provider: "ai"` an unset `timeout_ms` resolves to 120 s (20 s for the other providers). Set `timeout_ms` (1 s to 300 s) to change either.

The values are `retrieval.currency` in the policy ([Memory Config](../reference/memory-config.md#retrievalcurrency)). `aw-memory search --explain` shows the intent and the multiplier behind each result, and with `--json` adds `rank_reasons` to each record, including `commit-era <day>` and `since-superseded by <id> (<date>)` when those moved it.

## Update The Instruction Files

Many `AGENTS.md` and `CLAUDE.md` files tell agents to read docs first ("at the start of a session, read `docs/handoff.md`, then `docs/traps.md`"). The instruction patch replaces only those passages with a pointer to memory and adds the Project Memory Protocol section, which tells agents to take facts from memory first and confirm each in the source file memory names. Every other line stays as it was.

```bash
aw-memory instructions status              # protocol state and passages that still load docs
aw-memory instructions propose             # writes the proposal and prints the diff
aw-memory instructions apply --yes         # applies it, with a backup of each file
```

For example:

```diff
-Check the host clock, then read `docs/handoff.md`, then
-`docs/traps.md`, then `docs/tracker.md` — current state and invariants.
+Check the host clock, then load project context from memory, not the docs (see Project Memory Protocol).
```

A passage is replaced whole: a later sentence in it that restates where context comes from ("also load memory; the docs remain authoritative") goes too, so the result never says both. A rule that only cites a doc for its method, such as "Pre-register before reading … (`docs/analysis-guide.md` §5)", is a reference rather than an instruction to load context, and is left alone; a doc in parentheses or after "see" never makes a passage match.

`apply` refuses to touch anything if a file changed after the proposal was made; run `propose` again and review the new diff. Backups from manual `instructions apply` go to `.aw/memory/proposals/backups/`, while `ensureSsotMigration` automatically upgrades legacy `AGENTS.md` and `CLAUDE.md` files on the next visit (backing up originals to `.aw/memory/cache/instructions-pre-ssot-<ts>/`). The scaffold writes the same proposal for existing instruction files and never applies it by itself.

## Docs Access In The Hooks

`context.docs_access` in `.aw/memory/policy.yaml` defaults to `"block"` and enforces a **symmetric read and write** boundary on internal `human_docs` when the user did not explicitly ask for them in the current session, while exempting built documentation frameworks (`product_docs` + `detectBuiltDocSurfaces`):

| Mode | Effect on internal `human_docs` (reads AND edits) |
| --- | --- |
| `off` | Nothing. |
| `warn` | Both reads and edits proceed with a short note, at most once per doc per session. |
| `block` (default) | Both reads and edits are refused (exit `2` on project/blocking hooks; downgraded to `warn` on advisory user-level hooks) unless `session.asked_at` is set. |

Access to an internal human doc goes ahead only when:

- the user explicitly asked for docs in the current session (`UserPromptSubmit` `detectDocsRequest`): the prompt names an existing human doc (`docs/runbook.md`, or `runbook.md`), or uses a phrase such as "use the docs", "read docs/...", "update the docs", "according to the documentation", or "check the documentation". Negated phrases ("don't read the docs") do not count.

There is **no edit-intent self-authorization** (`aw-memory docs intent` is deprecated): an agent cannot unlock an internal doc for itself by starting to edit it or calling a CLI flag.

The symmetric check covers reads (`Read`, `Grep`, `Glob`, `read_file`, `view_file`, `grep_search`, `find_by_name`, and shell reads such as `cat`, `head`, `tail`, `less`, `more`, `bat`, `nl`, `grep`, `rg`, and `sed -n`), edits (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`, `StrReplace`, `EditNotebook`, `write_file`, `edit_file`, `write_to_file`, `replace_file_content`, `multi_replace_file_content`, `apply_patch`), and shell writes (`>`, `>>`, `tee`, `cp`, `mv`, `rm`, `sed -i`, `truncate`, `dd of=`).

Internal human docs are `docs/**` (when not part of a built doc framework) plus any other globs in `context.human_docs` and docs previously imported into `doc-coverage.json`. `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, READMEs outside `docs/`, tool directories, source code, and built documentation surfaces (`product_docs`) are never blocked. Memory's own evidence checks read files directly in-process and are never affected.

### Built Doc Exemptions And Overrides

`packages/mnema/lib/memory/doc-surfaces.mjs` (`detectBuiltDocSurfaces`) automatically detects built documentation frameworks up to depth 3 (Docusaurus, Astro Starlight, Fumadocs, Nextra, VitePress, MkDocs, Sphinx/Breathe, mdBook, Antora, DocFX, Sandcastle, Mintlify, Fern, TypeDoc, Doxygen, OpenAPI/Swagger/Redoc/Scalar, Storybook, and Widgetbook) and merges their globs with `context.product_docs`:

```json
{
  "context": {
    "docs_access": "block",
    "human_docs": ["docs/**", "HANDOFF.md"],
    "product_docs": ["website/docs/**", "api-docs/**"]
  }
}
```

If a repo hosts a built doc directory alongside a separate internal human-doc subdirectory (for example `docs/internal/**` inside a repo with `docs/**` product docs), `docs-access` keeps guarding the non-product subdirectory while exempting the product docs.

## Explicit-Only Doc Sync And Marker Blocks

`Stop` and `SessionEnd` hooks no longer prompt agents to update internal human docs (`planDocUpdate` is retired unconditionally, and `ensureSsotMigration` sets `doc_sync_mode: "explicit-only"`). When a person explicitly asks to generate or refresh prose summaries from accepted memory, use `aw-memory project docs --sync-blocks <doc...>`, and `upkeep` (`doc-blocks`) refreshes only files that already carry `<!-- aw-memory:begin <name> -->` or `<!-- mnema:begin <name> -->` marker blocks, rewriting only the block body between the markers.
