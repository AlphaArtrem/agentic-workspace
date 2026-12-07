---
name: workspace:subagent-orchestration
description: Use when a change needs research before editing, edits more than five files, or changes ~200+ lines even in one file: plan, build, review and test with subagents. Not for questions or small edits.
---

# Subagent Orchestration

## Goal

Ship a large, deep or research-heavy change by planning on the strongest model and handing research, building and
testing to cheaper subagents.
Review, fix and test in rounds until no high-severity finding remains. Never exhaust the machine or any agent's context.

## Workflow

First check fit. Orchestrate when any one of these holds:

- **Research first:** deciding the approach means reading many files, docs or outside sources.
- **Wide:** the change edits more than five files.
- **Deep:** the change is about 200 lines or more, even if it sits in one or two files.

Answer questions, write summaries, review code, and make small edits directly, without this skill. In Claude Code or
Antigravity a hook may tell you mid-task that one of these lines was crossed; run this check then.

Use the installed `scout` role for read-only research, `runner` for test and build evidence, and
`implementer` for a file-owned change. These assignments are part of the workflow when the fit check
passes, even when the user describes only the engineering goal. Select the named role through the
harness's role or subagent type selector (`scout`, `runner`, `implementer`) when available. If the harness only lets
you name a task, name the task for the role and include its responsibilities in the brief.

Then pick the shape. Steps 1 and 6 to 10 apply to every shape; steps 2 to 5 change:

- **Research first:** send read-only research agents out in parallel, one question each, and fold their findings
  into the plan before choosing a build shape.
- **Wide:** parallel implementers, one per disjoint set of files (steps 2 to 5 as written).
- **Deep:** one implementer, or the orchestrator, builds the concentrated change in stages; two agents never edit the
  same file. The plan, gates, independent review and test loops are what pay off here.

1. **Plan (orchestrator).** Read the code the change touches. Write one plan file in a shared gitignored scratch
   location inside the workspace (not a conversation-private artifact directory that subagents cannot read) for every
   agent to read. It holds:
   - the evidence and findings being fixed;
   - the slices;
   - the shared rules;
   - a resume point.
2. **Slice by file ownership.** Each slice owns a disjoint set of files and its own new test file.
   - Size each slice as one coherent area: a few hundred lines plus tests. That is big enough to be worth an agent,
     and small enough that the agent never compacts its own context.
   - Small glue (a two-line fix, wiring between slices) is done by the orchestrator, not by a new agent.
   - Shared files such as the CLI entrypoint, the changelog and the docs get exactly one owner, or a later slice.
3. **Define contracts up front.** When slices meet, the plan states the exact interface: function names, return
   shapes, warnings arrays. Each side then codes against it without waiting for the other.
4. **Brief each implementer.** The brief points at the plan file and its slice, and says:
   - the files it owns and that other agents are editing other files right now;
   - to write failing tests first;
   - never to commit, stash, checkout or reset;
   - the done-when commands, including the full test suite;
   - to report in under 400 words, naming failures caused by other slices instead of fixing them.
5. **Launch with limits.**
   - Run at most three implementers at once. Launch them asynchronously and use the harness wait tool when no independent work remains.
   - Check free disk (`df -h /`) and memory (`vm_stat` or `free`) before each launch.
   - Never poll. Do independent orchestrator work meanwhile, such as building the test harness.
6. **Gate each slice as it lands.** Read its diff before trusting its report. Rerun its tests.
   - Send fixes to the same agent using the harness tool for a message or follow-up, so it keeps its context.
   - Do not spawn a fresh agent for a follow-up.
7. **Verify (orchestrator model).**
   - Run the whole suite.
   - Start one independent reviewer. Give it the code and the risk areas, not your conclusions.
   - Reproduce every finding before acting on it, in a throwaway project or a scratch copy, never the live one.
8. **Loop.** Turn the confirmed findings into a new round of slices in the same plan file, then repeat steps 2 to 7.
   Stop when no high-severity finding remains and the suite is green.
9. **Test end to end.** The orchestrator designs and judges; cheaper runners execute (see Test roles below).
   - Before any run, write measurable pass criteria into the plan: thresholds, sample sizes, and the screens or
     responses that count as success.
   - Compare baseline and change on two identical scratch copies of the target project.
   - Use the same prompt and seeds for both, with hidden ground truth (for example, a log the runner cannot read).
     The orchestrator scores against it; the runner never sees it.
   - Use headless runs with restricted tools, no MCP servers and a budget cap.
   - Force pressure where needed, for example compaction thresholds through environment variables.
   - Read the runners' evidence, spot-check it, and make the pass or fail call yourself.
10. **Commit and record.** Commit once per round, after the gates pass. Save lessons that change how you work to
    project memory.

### Test roles

Pick the cheapest model that can do each part of testing well, and judge on cost per finished task, not per request.

| Test work | Who runs it |
| --- | --- |
| Run the suite written for the change and report failures | smallest model (a runner agent) |
| Walk a web or mobile app like a user, in a browser or simulator | mid-tier model |
| Run a proof of concept against external services or APIs, locally or on a server, and collect data | mid-tier model |
| Decide whether a dependency is good enough for the stated goal | orchestrator |
| Diagnose a flaky or unexplained failure | orchestrator |

Brief each runner with:

- the pass criteria from the plan, so it checks against them instead of interpreting the goal;
- to return evidence (logs, screenshots, raw data files, exact commands), not a verdict;
- to stop and report when a result is outside the criteria or it is stuck after two retries, without fixing code;
- the least access it needs: test credentials, a spend cap and a time limit.

Before handing a judgment call to a cheaper model, try it once on the orchestrator's model at low effort; that is
often cheaper than a weaker model that needs retries.

## Output

- **Plan file:** the slices, file owners, contracts and resume point.
- **Per round:**
  - the slices launched;
  - gate results;
  - the review findings, each marked verified or plausible;
  - the fixes;
  - the test counts.
- **End-to-end comparison:** the pass criteria, the measurements, sample size, commands, which model ran each part,
  and what was not measured.
- **Commits made,** plus anything left open.

## Guardrails

- Two agents never edit the same file. Parallel runs only for disjoint files.
- A subagent's report is a claim. Check its diff and rerun its tests before building on it.
- A test runner never sets or relaxes its own pass criteria, and never sees hidden ground truth.
- Concurrent test runs see other slices mid-edit; attribute each failure to the slice that owns the file.
- After a session restart, check surviving agents and the files on disk against the plan file's resume
  point before relaunching work.
- Scratch copies only for experiments; strip secrets; restrict tools; cap spend. Never point a test agent at a live
  system that moves money or data.
- Destructive commands use guarded paths (`"${DIR:?}/x"`) and never run against directories you did not create.
