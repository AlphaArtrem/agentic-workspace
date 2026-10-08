---
title: Changelog
description: Notable changes to the workspace, grouped by milestone, newest first, with the commits that made them.
keywords: [changelog, history, release notes, milestones]
---

# Changelog

Notable changes, newest first. Each milestone lists the commits that made it (`git show <hash>` has the details). The repository has no version tags; dates are commit dates. The full history is in `git log`.

## 2026-10-08: Memory adopts a running project fast and stays trustworthy (Phase 34)

A pilot adopting memory on a running project hit correctness bugs: a valid record file was rejected with usage text, and a proposed record could not be checked against the ledger it would join. This phase fixes what the pilot hit.

- **`aw-memory validate --file` and stdin accept JSONL.** Input is one JSON object, a JSON array, or JSONL (blank lines skipped), through one parser shared with `append`. A multi-line JSONL file used to fail with "Unexpected non-whitespace character" and the usage text; a bad line is now reported by line number (`ledger.malformed_jsonl records.jsonl:3`) with a non-zero exit and no usage text. `validate --stdin` checks piped records the same way.
- **A record file can supersede records already in the ledger.** `validate --file` resolves `supersedes` and `superseded_by` against the file plus the project ledger (read-only, never written) and does not ask the existing record to link back, since the file is not applied yet. A link to an id that exists nowhere still fails with `ledger.supersession_missing`. A file record with the id of a ledger record replaces it, so an edited copy of `events.jsonl` still validates as before; ids repeated inside the file and links between records of the same file must still be consistent.
- **Memory finds the Claude Code the desktop app installed.** The desktop app keeps Claude Code at `claude-code/<version>/<build-hash>/claude.app/...`, one directory deeper than discovery looked, so `aw-memory ai status` reported Claude as not found and Codex was the only reviewer. Discovery now walks the build-hash level: newest version first, within a version a `.verified` hash before an unverified one, then the newest binary. The older `<version>/claude.app` layout is still tried, and unreadable directories are skipped.
- **A provider that runs out stops being called.** A Codex plan hit its usage limit and four later `import docs` runs each made 60 failing calls, recorded nothing, and burned the next window's quota; one `review auto` round waited 48 minutes on 25 CLI timeouts. A failed call is now classified (`quota`, `auth`, `timeout`, `failing`, `other`) from the error and the CLI's error output. A provider that is out of quota or signed out, or whose CLI exits non-zero twice in a row, is recorded in `.aw/memory/cache/ai-health.json` until its stated reset time ("try again in 2 hours", a timestamp, "resets 3pm"), else for `auto_review.ai.cooldown_minutes` (new, default 60; 15 minutes for a CLI that only fails). While it lasts, no AI caller (auto-review, doc extraction, freshness recheck, reconcile, the semantic check) makes a call: an exhausted provider costs one call per run, two when it only fails. They defer instead of deciding, so nothing is escalated, retired, or marked done for want of an answer, and work that needs no AI carries on. `aw-memory ai status` shows `unavailable until <time> (<cause>)`, `aw-memory ai reset [<provider>]` clears the note so the next run asks again, run summaries carry `ai_calls`, `ai_failures`, and `ai_unavailable`, and `import docs` says "AI extraction stopped: ... unavailable until ..." with the number of chunks skipped. An old "AI reviewer failed" escalation is reviewed once more on the next run with a working provider, without `--retry-escalated`. Falling back to another provider is not part of this change.
- **`auto` moves on to another provider when one runs out.** The pilot's only reachable reviewer was a small Codex plan while a Claude CLI sat installed, and when Codex ran out everything stopped. Under `auto`, a provider recorded as unavailable is skipped when the reviewer is chosen (every one unavailable still resolves to the first, so callers defer), and a provider that runs out mid-run is left once for the next available one, which retries the same request on its own model. Run summaries add `ai_providers` and `ai_switch` and print `AI: codex-cli unavailable until <time>; continued on claude-cli`; `ai status` shows `auto → claude-cli (codex-cli unavailable until <time> (quota))`. A provider pinned in the policy, `AW_MEMORY_AI_PROVIDER`, or the user config never falls back.
- **An agent's "leave it for a human" now sticks.** In the pilot, one session left two candidates for a human, then a second session was offered the same two and accepted them as `agent`. In-session review offers are now project-wide: a candidate is offered to one session only, and when that session stops again whatever it did not review becomes `left` (one `hook.log` line names them), which agents can no longer review (`review.left_for_human`) and the MCP queue listing omits and counts; a person uses `--reviewer human`. The CLI no longer assumes an `agent` reviewer: `review accept|reject|supersede|merge` without `--reviewer` is human at an interactive terminal and refused otherwise (`review.reviewer_required`, nothing written). Headless AI reviewers run with `AW_MEMORY_HEADLESS_REVIEWER=1`, and the CLI writes (`review` decisions, `append`, `record`, `close-session`) and MCP write tools refuse there (`review.headless_refused`); Codex has no flag to turn off its MCP servers, so this variable is the guard.

See [Adopting Project Memory](./project-memory/project-memory-adoption.md), [AI Providers](./project-memory/ai-providers.mdx), [Troubleshooting](./project-memory/troubleshooting.md), [Hooks And The Guard](./project-memory/hooks-and-guard.md), [Maintenance](./project-memory/project-memory-maintenance.md), [Memory configuration](./reference/memory-config.md).

## 2026-10-08: The skill mirror leaves the desktop app's synced skills alone

The Claude desktop app syncs organization skills into `.agents/skills/synced/`. `sync-skills --check`, the generic-workspace test and the pre-commit hook all counted those files as mirror drift, so every commit in a checkout opened by the desktop app failed. `sync-skills` would also have deleted the folder when it regenerated the mirror.

- **`synced/` is outside the mirror.** The check and the test skip it, and regenerating the mirror keeps it.

See [generated outputs](./reference/generated-outputs.md).

## 2026-09-28: The instruction patch leaves cited rules alone and replaces a passage whole

Run against a real project's `AGENTS.md`, `aw-memory instructions propose` produced a patch that would have silently deleted a method rule and kept the very sentence it existed to replace.

- **A rule that cites a doc is not a context instruction.** "**Pre-register before reading.** … read once at the count (`docs/analysis-guide.md` §5)" matched because the passage had a read verb, a doc path, and "first" somewhere in it. A passage now matches only when one sentence names the doc *and* asks to read it (or follows it with "Read it."), and a doc cited in parentheses or after "see" never counts. `instructions status` stops reporting such rules as passages still to replace.
- **The replacement covers the whole passage.** A start-of-session paragraph ending "Also load memory (see Project Memory Protocol); memory is seeded from these docs and the docs remain authoritative until the owner says otherwise" kept that sentence beside the new "load project context from memory". A later sentence in the passage that restates where context comes from now goes with the doc clauses.
- **A bold rule title is its own sentence**, so "**Check limits first.** The pool is described in `docs/venues.md`" no longer pairs the title's verb with the body's reference.

See [the scaffold template](./catalog/references/workspace/project-memory-scaffold-template.md).

## 2026-09-28: A correction can be rejected, and memory knows which day a fact is about (Phase 33)

The pilot's owner checked their live memory against the box config and found the corrections themselves were the problem. `review reject` failed on every one of the nine filed candidates, so a false correction could not be cleared — including one labelling a record that was right. All nine were false: each paired two statements that are both true about different subjects or different days. And a value lifted out of a dated analysis section was being answered as the live value, fifteen times off, because the documents mark eras and memory did not.

- **A correction can now be rejected.** A reconciliation candidate names the record it corrects in `supersedes`, and that link is what labels the record `PENDING CORRECTION` everywhere. Rejecting it used to append the rejected record to the ledger with the link still on it, which the ledger refuses: it requires both directions, and the record it named must never link back to a rejected claim. A rejection now drops the claim, the label goes with it, and the record stays current and unlabelled. `review accept` on such a candidate writes the links instead of failing (only `review supersede` worked before), and both merge paths were fixed with it.
- **A dispute needs the same subject, not the same numbers.** Two records are disputed only when they write the same configuration key as code, or the words their subjects share cover most of the shorter subject — and a subject term that is only a number no longer counts, which is what let two dated readings share "2026". Two `script` records that each cite a file the other does not are two tools, not a disagreement. On a copy of the pilot's store the three disputed pairs it was reporting drop to none, with nothing newly disputed, and the shape the detector exists for still fires when injected into all 3,002 of its current facts.
- **A fact the document dates carries that day.** Extracted from a change-log row, a dated heading, or a "written &lt;date&gt;" block, a fact now stores `as_of` and reads as `AS OF 2026-09-16: ...` everywhere. It follows the undated facts in "what is live or configured now", a current fact about the same setting is read before it, and two statements about different days never contradict each other. Words that mark currency rather than an era — "verified", "live since", a bare "since &lt;date&gt;" — are not era markers, so a live-config section verified this morning is still the present state. Facts already in memory keep no `as_of`; where their own subject or quoted row names a day, that day is used, so an existing store is protected without a re-import.
- **A deployed change outranks a pending line.** A dated entry recording a change as applied, deployed, landed, shipped, or released now outranks a line elsewhere marked pending, staged, planned, or scheduled, whichever is newer — the pilot's live-config table read PENDING DEPLOY for a change its change log had recorded DEPLOYED nine days earlier. It decides what reconciliation supersedes and which of the two a reader sees first, and both vocabularies are policy (`reconcile.applied_words`, `reconcile.pending_words`).
- **Measured on a copy of the pilot's store**, read-only, no model call: reconciliation findings 10 → 4 over 651 citing facts, with all nine of the owner's candidates gone and the one remaining being the case the check exists for (an undated live-config line with a later dated change about the same key); the three `quote gone` retirements unchanged; 30 sampled facts rendering byte-identical; 55 of 3,002 facts (1.8%) gaining an `AS OF` day, and they are the right ones.

See [Maintain project memory](./project-memory/project-memory-maintenance.md#facts-about-one-day) and [Memory configuration](./reference/memory-config.md#reconcile).

## 2026-09-23: Memory asks whether the documents still say it, and says when it has nothing (Phase 31)

Phase 30 caught a value that moved to another line of its own document. What it could not catch is the case the pilot's third verification called blocking: the value moved to a *different* document, in different words, and the sentence that corrects it restates the old number beside the new one. Every lexical test that reached that case also retired good facts — measured, 3 of 5 — so the question is now asked in language, and the answer is acted on only with evidence a machine verified.

- **`aw-memory reconcile` now checks live values against the documents.** For the current-value facts an agent acts on — a configured limit, a version, a roster, what is staged — it shows a model the lines the fact cites and the passages of the documents that best match it, and asks one question: do the documents still state this value, or do they now state a different one? A `superseded` answer changes memory only when the model returns a quote found verbatim in the current file at the lines it names, those lines carry every number and date of the replacement, and the replacement states a value the record does not. Then the usual supersession: a `retired` record, reviewer `auto`, citing both sides, with the replacement extracted from the quoted lines when memory does not already hold it. A claim without a verifiable quote, an unclear answer, and a malformed reply all escalate, and nothing is written — a model's word is not evidence.
- **It is bounded and it does not repeat itself.** One fact is one call, 25 per run (`reconcile.max_checks_per_run`), highest risk first. A fact confirmed as current is fingerprinted against the exact text it was judged on and costs nothing again until a document changes, so the next run moves on to the next facts instead of re-asking. `--fact <id>` checks one value now, `--ai off` (or `reconcile.ai: off`) leaves the deterministic checks alone, and a project with no AI provider gets a no-op that says so.
- **Memory says when it has nothing on a topic.** The same pass records every part of a "current state" section — a table row, a list item, a paragraph — that no accepted fact cites, and extracts from a few of them each run. Session start and search then add one line when your topic matches one: memory holds no accepted fact from that part of that document, so say so rather than answering from an older record.
- **Measured on a copy of the pilot's real store.** Read-only copies of its 4,382-record store, the pilot's own provider (`claude-cli`), 76 model calls at about 33 s each. Two of the five live values the third verification named are corrected — the startup floor, superseded by the 4.45 fact that was already sitting unreviewed in the inbox, and the landing arm shares, superseded by a replacement extracted in the same run. A third is confirmed rather than corrected, and two are coverage gaps memory has no fact for. On 28 live-value facts untouched by any of them: 20 confirmed, 5 escalated, 3 left alone, and **nothing superseded or disputed that should not have been**. The first version of the pass superseded three of those 28 wrongly; the three arithmetic rules that took them out are what shipped, each with a test built from the case that produced it.

See [Maintain project memory](./project-memory/project-memory-maintenance.md#the-live-state-pass) and [Memory configuration](./reference/memory-config.md#reconcile).

## 2026-09-23: Memory notices when a document moves past what it remembers (Phase 30)

A third independent check of the pilot measured 68% recall at agent defaults, 5% missing, and nothing contradicting the docs across three verifications — and still said "do not switch yet", for one reason: five current values were served as current days after the documents had moved past them. Editing a document so a value moves to a *different* line leaves the old record's citation verbatim, so the freshness check called all 2,114 accepted records fresh while memory answered with the old number.

- **`aw-memory reconcile` asks whether the document still says it.** For every accepted fact that cites a document: is the quote still anywhere in it, does a current fact of that document give a different value for the same labelled quantity, and does the document date a later line about the same setting. A quote that is gone, or a contradiction where exactly one current fact of the document states the same subject, is retired or superseded automatically — a `retired` record with reviewer `auto` citing both the old and the new evidence. Everything else, and every record a human or an agent reviewed, is filed as a review candidate that labels the record `PENDING CORRECTION` wherever it appears and keeps it out of session-start context. It runs at the end of `import docs`, so the nightly upkeep does it, and a re-import can now use the replacement it just extracted.
- **The contradiction detector no longer loses a subject as memory grows.** It used to skip any subject word naming more than 1% of accepted memory, so the more a project recorded about one subject, the less able it was to see that subject — on the pilot a live-ticket pair disagreeing by 15× left `doctor` between one doc re-import and the next. The ceiling no longer shrinks with the ledger, every qualifying pair is reported in a stable order by record id, and `doctor` and `report` print the first 20 and count the rest. The same narrow false-positive rules apply.
- **The session-start briefing stops tying on the import date.** A fact's date no longer counts when the importer read the file — the same day for every fact of one run — and ties break on whether the project has finished with the work (closed, retired, rolled back), which sorts last in "what is live now" and nowhere else, then on whether the record is the newest fact from its own document. `boot --explain` names both new signals. On a copy of the pilot's store a study closed two weeks earlier fell from rank 3 to rank 133 in "Current State".
- **Extraction may not claim more than it cites.** A faithful quote under a widened statement ("…for all 8 hosts, since 2026-08-18", where the cited lines say neither) passed every check, because the quote is genuinely there. Every number and date in a statement must now appear in the lines the fact cites, and the run report counts the facts dropped for it. On a copy of the pilot's store that is 6.4% of its accepted extracted facts, checked against the lines each quote sits on today.

See [Maintain project memory](./project-memory/project-memory-maintenance.md#document-reconciliation) and [Adopt project memory](./project-memory/project-memory-adoption.md).

## 2026-09-23: Memory ranks the answer first, and says when two records disagree (Phase 28)

A second independent check of the pilot found coverage was no longer what held memory back. Recall at agent defaults had gone from 29% to 55% while the ledger grew four and a half times, and eight of the twelve remaining misses were facts memory already held and simply did not rank for the way a person asks — three of them had been answered correctly when memory was smaller. Ranking was getting worse as memory got better.

- **Search ranks by what is rare, not by what is long.** The lexical scorer is now BM25F: a word is worth how rare it is in this project's memory, so an identifier decides the answer and "what", "is" and "the" decide nothing; long records no longer win by being long; the subject and tags count for more than the statement; and query words that sit next to each other in a record add a bonus. Identifiers split at `camelCase`, underscores, hyphens, dots and slashes and stay searchable whole or by part, and word forms fold together. A retired record scores half, so it is returned as the warning it is and never above the current tool. Measured against a read-only copy of the pilot's real store, recall@5 went from 0.68 to 0.97 and MRR from 0.58 to 0.83, and every one of the eight named misses came back. A new 324-record evaluation corpus, built so that ordinary words are useless for finding the answer, keeps it that way.
- **Two accepted records that disagree now say so.** The pilot served one wallet's live ticket as 0.30 and as 0.02 in the same result, both accepted, both unlabelled. A numeric disagreement between two current records is now found, labelled `DISPUTED` wherever either appears, and listed by `doctor` and `report` with the quantity and the two values. Search reads the newer, better-evidenced one first and still returns the other, so the disagreement is never hidden.
- **The session-start briefing picks better facts, and explains itself.** A date in the future is no longer read as freshness, so a retention setting expiring in December stops leading "what is live" and a SQL filter bounded at 2027 stops leading the traps. The standing operator boundary has to name who acts, so a one-off checklist item that happens to contain the word "never" no longer takes its place. A fact cited from a handoff, status, or changelog document counts as a handoff fact whatever its subject says. New: `aw-memory boot --explain` reports how many records each section had to choose from, the signals behind each pick, what it nearly chose instead, and why a section is empty.
- **`aw-memory import docs` with no paths stays inside the project.** It reads the project's tracked doc set — `context.human_docs`, docs already imported, and the root project docs — and never enters a nested checkout, a worktree, or a tool, build, archive, or output directory, or anything version control ignores. On the pilot the old default walked three other agent sessions' worktrees and imported 341 "docs" for a project with 16. New `--include` and `--exclude` globs, a dry run that lists exactly which files it would read, and `doc_import.max_new_docs` (50), which stops a run that would take on an unusual number of unseen docs with an error naming them.
- **A script is retired only when it says so.** The importer used to mark a script retired whenever the words "retired", "deprecated" or "legacy" appeared anywhere in the file, which caught thirteen of the pilot's most load-bearing tools by their own vocabulary and kept them out of `tool find` and off the free review path. Retirement now has to be declared in the script's own header comment, and the record quotes the line it acted on. Recording a retired tool by hand with the `retired-tool` tag still works.
- **`review auto --retry-escalated` makes progress.** It used to re-queue the same head of the list forever: five runs on the pilot returned byte-identical results for the same 25 items while 194 behind them were counted as "retried" and never reached. Each escalation is now retried once per unchanged input, and the summary says how many were re-run and how many still wait.

See [How agents use memory and docs](./project-memory/memory-and-docs.md), [Maintain project memory](./project-memory/project-memory-maintenance.md), [Adopt project memory](./project-memory/project-memory-adoption.md), and [Memory configuration](./reference/memory-config.md).

## 2026-09-21: Session start says what is live, and tool lookup says what a script does (Phase 26)

Draining the pilot's review backlog left two things standing: the session-start briefing had the right shape and picked the wrong facts, and the one review path that costs nothing could not be reached.

- **The briefing answers in order.** Session start now leads with what is live or configured now, then the operator boundary and the worst active traps, then what changed recently, then the invariants most likely to be broken, under headings that say what each section is for. An operator boundary is always shown when memory holds one, and a standing rule ("every `--send` is the operator's") comes before a one-off task.
- **Newer evidence wins, specifics win.** Records rank by the newest date they carry — on the record, on its evidence, or inside the text they quote — rather than by when they were written down, then by how specific the statement is. Near-identical statements collapse to one, so a topic repeated by four documents no longer fills the briefing.
- **`aw-memory review auto` sweeps the free work first.** Imported script inventory and commit artifacts are decided on machine-verified evidence with no reviewer call, so they now run before anything that costs one and get their own allowance of `--limit`. A re-imported script record that replaces nothing but an old placeholder is no longer treated as a risky supersession. On the pilot these candidates sat behind about 1,400 measurements and were never reached.
- **`tool find` says what the script is for.** Where a match still carries the importer's "Review imported script command ..." text, the purpose is read from the script's own header comment and shown in its place, labelled as read from the file. Nothing is written; the record still needs review.

See [How Agents Use Memory And Docs](./project-memory/memory-and-docs.md) and [Maintain project memory](./project-memory/project-memory-maintenance.md).

## 2026-09-21: Memory answers more of what it already knows (Phase 24)

An independent check of the pilot found memory accurate but hard to reach: it answered 29% of questions at agent defaults and 74% when unreviewed candidates were included, with nothing hallucinated. Most of the gap was one bug. These changes fix it and the defects around it.

- **Citations follow the text.** When a doc is edited, the line numbers a candidate cites go stale while its quote does not. Auto-review now moves each citation to where its quote is before checking it, following file renames, so the reviewer reads the right lines instead of whatever moved into them. A quote that is nowhere in the file is still reported as contradicted. `aw-memory review auto --retry-escalated` re-runs the escalations the old behaviour caused; escalations waiting on a real judgement call are left alone.
- **Fewer false escalations.** A high-risk fact the reviewer supports is accepted at 0.6 confidence when every citation was machine-verified, and at 0.7 otherwise, instead of a flat 0.8 (`auto_review.verified_evidence_min_confidence`, `auto_review.high_risk_min_confidence`). A quote that runs past its last cited line is no longer shown to the reviewer cut in half.
- **A pending retirement is visible.** An accepted record that an unreviewed candidate retires or contradicts is labelled "PENDING CORRECTION ... treat as disputed" everywhere it appears, counted by `doctor` and `report` as stale, and the candidate correcting it is reviewed before everything else.
- **Session start reads like a briefing.** It leads with the handoff, the operator boundary, and the newest trap, fills the rest evenly across sections so a long trap list cannot crowd out the invariants, orders by recency rather than record id, and leaves out facts about documents and records with a pending correction.
- **`tool find` returns tools.** Real entry points rank above tests, fixtures, and records still carrying the importer's placeholder text, and re-importing scripts now replaces those placeholders instead of skipping them.
- **`aw-memory import docs --dry-run` costs nothing.** It plans: the rules run, the model is never called, and the report says how many AI calls a real run would spend. Runs also report the share of AI facts dropped by the quote check, and `review auto` and the digest report escalations by cause.

See [Maintain project memory](./project-memory/project-memory-maintenance.md) and [Memory configuration](./reference/memory-config.md).

## 2026-09-19: Docs change with the code (Phase 22)

- New check, `node scripts/docs-impact.mjs`: a change to scripts, hooks, CI, or canonical sources must also update one of the docs pages that describe it and this changelog, unless it only touches tests, fixtures, or whitespace, or the commit says `Docs-Impact: none — <reason>`. It lists the pages to update. A new `commit-msg` Git hook runs it on every commit, and CI runs it on every pull request and push to `main`. The map from code to pages is `.aw_registry/quality/docs-impact-map.json`. See [Writing docs](./contributing/writing-docs.md).
- `node scripts/docs-impact.mjs --references`, in the pre-commit hook and CI, fails when a hand-written page names a script, option, `aw-memory` command, or repository path that no longer exists, or when a script is missing from the [Scripts](./reference/scripts.md) page.
- Claude Code and Codex sessions in this repository get a Stop hook (`.claude/settings.json`, `.codex/hooks.json`) that asks the agent once per session to update the listed docs before it finishes.
- The engineering rule on documentation now reads: any change to code, scripts, hooks, CI, configuration, or canonical sources updates the matching human docs and the changelog in the same change, with docs written for humans.
- New page: [Writing docs](./contributing/writing-docs.md), the style guide for these docs. The pull request template asks for docs and a changelog entry.
- `./.githooks/install.sh` now also works in a linked Git worktree.

## 2026-09-19: Agents take project context from memory (Phase 21)

- New global rule, Project Context, in every generated instruction file: in a project with memory, facts, state, traps, decisions, and handoff come from memory; `AGENTS.md` and `CLAUDE.md` govern how to work; docs are for humans and read only when the user asks, or to update them; a behaviour change updates the related docs and memory. See [How Agents Use Memory And Docs](./project-memory/memory-and-docs.md).
- `aw-memory instructions propose|apply|status`: a patch that replaces only the passages in `AGENTS.md` or `CLAUDE.md` that tell agents to read docs first, and adds the protocol section. `apply --yes` backs files up and refuses any file changed since the proposal. The scaffold writes the same proposal.
- Hooks: `context.docs_access` (`off`, `warn`, `block`; the scaffold writes `warn`) notes or refuses reads of human docs the user did not ask for, with reads allowed after an explicit request or while updating a doc (`aw-memory docs intent <path>`). A new `UserPromptSubmit` hook and `Read|Grep|Glob` matcher come with `aw-memory hooks install`. At stop, the agent is asked once to update docs that describe files it changed.
- Boot context lists handoff, traps, invariants, operator actions, and recent decisions first, ends with a memory coverage line, and no longer shows doc placeholder records, which `import docs` now retires automatically once their doc is fully covered.

## 2026-09-19: Project memory holds the facts from your docs (Phase 20)

- `aw-memory import docs` now imports typed facts (traps, invariants, decisions, operator actions, commands and workflows, open questions, results, failed approaches), each citing its lines with a verbatim quote, instead of one placeholder per file. Rules run always; AI extraction runs through the same AI as auto-review, and a fact whose quote is not at its cited lines is dropped. Runs are capped and resume where they stopped; `.aw/memory/doc-coverage.json` records what each doc contributed. `--placeholder` keeps the old import. See [Import docs as facts](./project-memory/project-memory-adoption.md#import-docs-as-facts).
- Auto-review takes the most valuable candidates first (`auto_review.priority`) and accepts verified script and commit inventory without a reviewer call (`auto_review.inventory_without_ai`).
- Fixes from the first pilot: the guard sees commands behind `env`, `time`, `nohup`, `sudo`, `xargs`, `bash -c`, `ssh host '...'`, and `$(...)`; README subjects no longer collide; `doctor` counts inbox candidates; each review records its own time and duration; a run's time box defers instead of escalating and leaves time for embeddings; the nightly job survives a Homebrew node upgrade and logs to `.aw/memory/cache/schedule.log`; hooks in a Git worktree never write the main checkout's memory; session start names a command that works (`.aw/bin/aw-memory`); the scaffold excludes the cache locally; and the test-file count skips nested worktrees.

## 2026-09-19: Superseding keeps the record type

- `aw-memory review supersede` now keeps the candidate's own type instead of storing it as `supersession`. Re-recording a stale trap and superseding the old one, as the review digest advises, leaves a trap the guard still warns on. The [quickstart](./project-memory/quickstart.mdx) no longer needs a separate `supersession` record for this.

## 2026-09-19: Installers keep your files

- The installers no longer delete what is already at the eight user-level paths. A link that already points into the clone is left unchanged, so re-runs are idempotent; anything else (your own `~/.claude/CLAUDE.md`, a skills folder, a link elsewhere) is renamed to `<path>.aw-backup-<UTC timestamp>` and reported. The uninstallers list those backups with the command to restore each ([Restore your previous files](./getting-started/uninstall.mdx#restore-your-previous-files)).

## 2026-09-19: Docusaurus docs site

The documentation moved from a Hugo site to the Docusaurus 3 site in `website/`, built from the same canonical sources as everything else.

- Docs site skeleton beside the old site: pinned Docusaurus 3.10.2, offline search, Mermaid, strict broken-link checks, and site URLs from `DOCS_SITE_URL`, `DOCS_BASE_URL`, and `DOCS_REPO_URL` (`3470a9b`).
- Existing pages moved into `website/docs/` with their Git history, and the Hugo site removed (`c80f5ba`, `8b3dbea`).
- Generated catalog: one page per skill and reference, category and phase pages, the engineering rules, the memory CLI, and the memory MCP tools, from `node scripts/sync-docs.mjs` with a `--check` mode in CI and the pre-commit hook (`c2079c8`).
- Getting Started, Concepts, and per-agent Guides (`302e3ff`).
- The Project Memory section: overview, quickstart, hooks and the guard, MCP server, maintenance, AI providers, federation, and troubleshooting (`a15f261`).
- Reference and Contributing sections, this changelog, and a test that every page is in a sidebar and that the memory configuration defaults match the code (`295d04d`).
- GitHub Pages deployment workflow, off until the repository variable `DOCS_DEPLOY_ENABLED` is `true` ([Deployment](./contributing/docs-site.md#deployment)). The skill eval runner now names a missing expected file instead of crashing, and the installability smoke test checks for the current home directory and clone path instead of one hardcoded user path.

## 2026-09-19: Project memory

A local, cited, reviewable memory of a project's decisions, traps, scripts, and open questions, driven by `node scripts/aw-memory.mjs` and an MCP server. Built in phases; the design is in the [system plan](./project-memory/design/project-memory-system-plan.md).

- Phases 0 to 11: the append-only ledger and schema validation, redaction, the SQLite full-text index, boot context, search, tool lookup and projections, candidate-only importers and the review queue, the MCP server, the pre-action guard with a project policy, session close, docs marker blocks and drift checks, retrieval adapters, the health report, export and import, opt-in cross-project sharing, the scaffold command, and five workspace skills (`4655ebc`).
- Phase 12: automatic Claude Code, Codex, and Git hooks (`a7d0d0f`).
- Phase 13: evidence verification and automatic review (`f206bd3`).
- Phase 14: evidence freshness and automatic recheck (`2b9df33`).
- Phase 15: meaning-based retrieval and AI judgement (`e6222f5`).
- Phase 16: scheduled nightly upkeep (`ae89568`).
- Phase 17: safe concurrent writes and self-repair (`1059f59`).
- Phase 18: the owner's own AI with no mandatory API keys: a configured endpoint, the Claude Code CLI, or the Codex CLI (`de22af9`).

## 2026-09-17: Answer shape

- Agent instructions now require the full technical answer followed by a short plain-language summary (`33f3b37`).

## 2026-09-03 to 2026-09-04: Skill naming and phases

- Mirrored skills are named `aw-<category>-<slug>`, the registry gained the `phases` field, and the mirror publishes a catalog by category and task phase (`5ea65fb`, `b9657c8`).
- The installer also links the mirror into `~/.cursor` (`9dc297d`).
- New `project-docs-scaffold` workspace skill (`5a3d39c`).
- Four generic team rituals moved from the mobile domain into `workspace` (`2c38fc7`).
- CI generates the mirror before checking it (`1030981`).

## 2026-07-14: Compiled rules

- Engineering rules moved into `.aw_rules/rule-manifest.json` and are compiled into every generated instruction file, so agents follow them without loading them (`b6d3dd8`, `6b0451c`).
- The simplification ladder became one canonical reference plus an always-on rule (`b9165f5`).
- Overlapping skills merged: platform and mobile pull request flows, test scenarios and test data, the rules skill into repository rule generation, and review skills pointed at shared security and performance checklists (`54ded1c`, `9560321`, `fe14a7f`, `68ca5a4`, `61cd7a1`).
- Stricter skill quality checks: banned phrase patterns, description length, duplicate descriptions, and repeated-line detection across skills; 19 skill descriptions rewritten as a trigger plus a concrete scope (`7ac8c53`).

## 2026-07-02 to 2026-07-03: Generic workspace and validation

- The initial project-neutral workspace (`b4e77f3`).
- Registry restored domain by domain from a backup workspace in portable form: workspace, platform core, services, design, review, SDET, frontend, and data, and mobile workflow, Flutter, quality, and product (`b81568b` to `c3e2441`, `88601fc`), then further portable skill waves (`57cc1a2`, `b1833f6`, `8b54645`, `14b0957`, `970621a`) and framework skills for FastAPI, Next.js, and React (`8f5193b`).
- Validation foundation: shared registry validation, source-of-truth registry docs and tests, the skill quality rubric, deterministic evals, the installability smoke test, reports, and lifecycle metadata (`c843ad7`, `64f3e76`, `6f747da`, `1a21fc1`, `8975cf6`, `1a37361`, `2212310`).
- Universal authoring principles as rules (`2e5645a`) and simplification defaults across skills (`fad34ef`).
- The source-only install flow: generated files are no longer committed, and the installers generate and link them (`8159615`).

## Adding an entry

Add a bullet to the top milestone, or a new `## <date>: <milestone>` heading above it, in the same pull request as any change a user or contributor would notice: a new or removed skill, reference, or rule, a changed command, configuration key, or default, or a new docs section. Say what changed from the reader's side, and add the commit hash once it exists (or leave it out, as in the latest entry). Routine fixes and internal refactors do not need an entry.
