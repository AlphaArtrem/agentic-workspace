# Registry Follow-Up: Gaps And Improvements

This note is intentionally outside the restoration roadmap. The roadmap restored the target generic registry tree; this document captures what remains worth adding or improving after comparing the restored set against the original backup.

## Scope

- Compare the restored generic registry against the original backup registry.
- Identify high-value candidates that were intentionally excluded from the roadmap but may still be worth restoring later.
- Identify improvements that would make the current skills feel closer to real engineering practice instead of static checklists.

## What Was Restored

The restoration now covers the planned reusable surfaces:

- platform core, services, design, review, SDET, frontend, and common data
- mobile core workflows, Flutter engineering patterns, mobile quality, and selective product-planning support
- shared registry metadata, mirror generation, and validation

## What The Original Backup Still Contains

The backup still has a much broader surface that was intentionally excluded from the generic workspace:

- broad `aw/*` orchestration stage skills such as planning, execution, build, test, verify, and publish routers
- deeper review orchestration systems and specialist fleets
- large mobile and product strategy libraries with business, market, and go-to-market frameworks
- vendor- or datastore-specific packs
- product- or team-specific operational helpers

Most of that should remain excluded. Some pieces are still worth selectively porting.

## Highest-Value Additions Still Missing

These are the strongest candidates for a future follow-up because they improve engineering execution directly without reintroducing private operating models.

### 1. Generic Execution Router

Source inspiration:
- original `aw-build`, `aw-execute`, `aw-test`, and `aw-verify` stage skills

Why it matters:
- The restored registry has strong domain skills, but not a single generic execution-stage skill that helps an engineer choose the right next action across plan, build, test, review, and ship.

What to restore:
- a lightweight execution router
- explicit handoff expectations between planning, implementation, testing, and review
- minimal state/proof expectations without private run-artifact machinery

### 2. Better Debugging And Diagnosis Layer

Source inspiration:
- original `aw-debug`
- original `diagnose`
- investigation and failure-artifact references

Why it matters:
- The current repo has `workspace:debugging-triage`, but the original backup had more discipline around evidence capture, narrowing, and explicit next probes.

What to restore:
- a generic diagnosis skill
- a reusable “investigation artifact” reference
- stronger decision rules for when to stop patching and gather proof instead

### 3. Architecture Improvement Skill

Source inspiration:
- original `improve-codebase-architecture`

Why it matters:
- Current skills can review architecture, but there is no generic skill focused on making architecture better in the course of normal engineering work.

What to restore:
- PR-sized refactoring heuristics
- module boundary improvement patterns
- change-locality and test-seam improvement guidance

### 4. Generic Documentation And ADR Follow-Up

Source inspiration:
- original spec, design, and ADR-heavy planning surfaces

Why it matters:
- We restored planning and architecture design, but there is still room for a dedicated generic “ADR and durable decision writing” skill.

What to restore:
- when a technical decision deserves an ADR
- how to keep ADRs short and evidence-backed
- how to connect ADRs to implementation and rollback

### 5. Integration And Contract Testing Deeper References

Source inspiration:
- original frontend and backend testing workflows
- original review and SDET references

Why it matters:
- Current testing skills are broad and practical, but light on deeper contract-test and integration-test strategy.

What to restore:
- explicit contract-test guidance
- integration seam patterns
- mock-versus-real dependency decision rules

## What Should Probably Stay Excluded

These were present in the backup but should remain out of the generic workspace unless a human asks for a very targeted port.

- broad market-sizing, GTM, pricing, and business-model frameworks
- ClickUp-specific, Jira-specific, or tracker-bound workflows
- private reviewer fleets and named internal coordinators
- private repo-management helpers and org-specific PR automation
- vendor-managed data packs and cloud-specific operational playbooks
- product-specific mobile workflows tied to one app or business area

## How To Make The Current Skills Feel More Real

These are improvements to the restored skills themselves, not new subtree restorations.

### 1. Add “Signals To Look For” Sections

Many current skills explain process but not what evidence an engineer should scan for in code or diffs.

Add short sections like:

- “Look for these signals in the diff”
- “Common regression signatures”
- “When this concern is probably a false alarm”

This would make the skills feel more like senior-engineer heuristics and less like generic templates.

### 2. Add “Proof” Examples, Not Just Process

Many skills say to gather evidence, but they rarely show the shape of strong evidence.

Good additions:

- example review findings with file and line references
- example migration validation checklists
- example test-gap summaries
- example release-readiness outcomes

### 3. Distinguish Blockers From Advisory Notes More Explicitly

The review and quality skills should more often state:

- what blocks merge or release
- what is a follow-up
- what is merely a style or maintainability preference

This matches how real engineering teams prioritize work under time pressure.

### 4. Add “When Not To Use This Skill” More Often

Some restored skills still read as though they are always useful.

Real-world engineers benefit from knowing:

- when a lighter-weight step is enough
- when another skill owns the concern
- when a concern is too small to justify the full process

### 5. Add Rollback And Recovery Thinking More Broadly

The strongest original skills had stronger operational instincts than some of the restored generic versions.

Improvements:

- add rollback questions to data, service, and release-related skills
- add “what happens if this step stops halfway through?”
- add “what evidence proves recovery is possible?”

### 6. Add Cross-Links Between Neighboring Skills

The restored registry is broad enough now that navigation matters.

Examples:

- frontend design review -> frontend accessibility -> frontend security audit
- data migration planning -> service worker patterns -> release readiness
- user stories -> test scenarios -> test planning -> code review

This would make the skill network feel more like a practical workflow system.

### 7. Add Short “Examples From Real Engineering” Sections

Not product-specific examples, but believable engineering examples:

- schema backfill with dual-write transition
- route argument refactor in a Flutter app
- cross-tenant query review
- large PR split across shared model and UI consumers

Concrete examples make the skills much easier to apply under deadline pressure.

## Most Useful Next Follow-Up

If only one follow-up is chosen, the best next investment is:

`execution-and-proof hardening`

That means:

- add a generic execution router skill
- deepen debugging and diagnosis
- strengthen proof and blocker/advisory distinctions across review and test skills

This would improve how the restored registry behaves in day-to-day engineering work more than adding another large taxonomy of skills.
