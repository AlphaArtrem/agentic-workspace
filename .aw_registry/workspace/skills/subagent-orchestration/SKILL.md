---
name: workspace:subagent-orchestration
description: Use when a large change should be planned, implemented by parallel subagents, reviewed, fixed and tested in loops until clean, while keeping memory, disk and cycle time in check.
---

# Subagent Orchestration

## Goal

Ship a large change faster by planning on the strongest model and implementing slices on cheaper parallel subagents.
Review, fix and test in rounds until no high-severity finding remains. Never exhaust the machine or any agent's context.

## Workflow

1. **Plan (orchestrator).** Read the code the change touches. Write one plan file in the scratchpad for every agent
   to read. It holds:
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
   - Run at most about 3 implementers at once, in the background.
   - Check free disk (`df -h /`) and memory (`vm_stat` or `free`) before each launch.
   - Never poll. Do independent orchestrator work meanwhile, such as building the test harness.
6. **Gate each slice as it lands.** Read its diff before trusting its report. Rerun its tests.
   - Send fixes to the same agent with SendMessage, so it keeps its context.
   - Do not spawn a fresh agent for a follow-up.
7. **Verify (orchestrator model).**
   - Run the whole suite.
   - Start one independent reviewer. Give it the code and the risk areas, not your conclusions.
   - Reproduce every finding before acting on it, in a throwaway project or a scratch copy, never the live one.
8. **Loop.** Turn the confirmed findings into a new round of slices in the same plan file, then repeat steps 2 to 7.
   Stop when no high-severity finding remains and the suite is green.
9. **Test end to end.** The orchestrator runs this, not a subagent.
   - Compare baseline and change on two identical scratch copies of the target project.
   - Use the same prompt and seeds for both, with hidden ground truth (for example, a log the agent cannot read).
   - Use headless runs with restricted tools, no MCP servers and a budget cap.
   - Force pressure where needed, for example compaction thresholds through environment variables.
10. **Commit and record.** Commit once per round, after the gates pass. Save lessons that change how you work to
    project memory.

## Output

- **Plan file:** the slices, file owners, contracts and resume point.
- **Per round:**
  - the slices launched;
  - gate results;
  - the review findings, each marked verified or plausible;
  - the fixes;
  - the test counts.
- **End-to-end comparison:** the measurements, sample size, commands, and what was not measured.
- **Commits made,** plus anything left open.

## Guardrails

- Two agents never edit the same file. Parallel runs only for disjoint files.
- A subagent's report is a claim. Check its diff and rerun its tests before building on it.
- Concurrent test runs see other slices mid-edit; attribute each failure to the slice that owns the file.
- Background agents die with the session. After a restart, check the files on disk against the plan file's resume
  point before relaunching.
- Scratch copies only for experiments; strip secrets; restrict tools; cap spend. Never point a test agent at a live
  system that moves money or data.
- Destructive commands use guarded paths (`"${DIR:?}/x"`) and never run against directories you did not create.
