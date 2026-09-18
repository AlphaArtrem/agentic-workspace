# Project Memory Sharing

Project memory is local to each project. Sharing adds a separate, reviewed store
of reusable lessons that several projects, or a team, can search and later turn
into registry references. Everything here is off by default. The record contract
is in [project-memory-model](project-memory-model.md), and the policy file is in
[project-memory-policy](project-memory-policy.md).

## Boundaries

- A project's `.aw/memory/` is never written by sharing commands. Its ledger is
  read to propose one accepted record, and another project's ledger is read only
  when this project's policy lists it for federated search.
- The shared store is its own directory: `sharing.store` (relative to the
  project root), or `--store`, or the default `.aw/shared-memory/` in the AW
  workspace. It may not sit inside any `.aw/memory/` directory. It holds
  `shared-events.jsonl` (reviewed lessons) and `shared-inbox.jsonl` (candidates).
- Proposing adds a candidate only. A lesson is accepted only by review.
- Sanitization refuses. It never rewrites text on its own.
- Registry export writes drafts to a staging directory. It never writes
  `.aw_registry/` or `registry.json`.

## Policy

```json
{
  "version": 1,
  "sharing": {
    "enabled": true,
    "types": ["trap", "decision", "script"],
    "project_label": "service-a",
    "store": "../shared-memory",
    "private_terms": ["internal-codename"],
    "federated_projects": [{ "name": "service-b", "root": "../service-b" }]
  }
}
```

| Field | Default | Contract |
| --- | --- | --- |
| `enabled` | `false` | Lets this project propose lessons. |
| `types` | `[]` | Record types that may be proposed. Allowed values: `decision`, `trap`, `failure`, `invariant`, `script`, `workflow`, `result`. Operator actions, artifacts, experiments, open questions, and supersessions are never shared. |
| `project_label` | `project-<hash>` | Lowercase name used in provenance. Choose a label you are willing to show other projects. |
| `store` | AW workspace `.aw/shared-memory/` | Shared store directory. |
| `private_terms` | `[]` | Extra words that identify the project, such as codenames and customer or host names. They are matched as whole words, ignoring case. |
| `federated_projects` | `[]` | Other project roots that `search --federated` may read. |

Unknown fields and invalid values are policy errors, like the rest of the policy.

## Promotion

1. `aw-memory share propose <id>` takes an accepted, current ledger record whose
   type is in `sharing.types`.
2. It builds a shared candidate with scope `workspace`. The evidence keeps each
   entry's kind and time, and the ref becomes `<label>:<source id>#<hash>`, so
   refs and quotes stay in the source project. Provenance records the label, a
   hash of the project path, the source id and type, the source review time, a
   hash of the original statement, the evidence count, and which fields were
   reworded.
3. The candidate must pass every check below. If any check fails, nothing is
   written and each finding is reported with its field. The proposer can supply
   neutral wording with `--subject`, `--statement`, and `--tags`, which is
   checked the same way.
4. `aw-memory share review list|accept|reject <id>` reviews the candidate. Accept
   runs the checks again with the reviewer's own `private_terms` and then applies
   the project review rules: the citation lock, an append-only ledger, and the
   inbox as a work queue. Rejected lessons stay in the shared ledger for audit.

## Sanitization Checks

| Code | Refuses |
| --- | --- |
| `redaction.*` | Secrets and credential-like values. Values are never echoed. |
| `share.neutrality` | Company or product names from the workspace neutrality patterns. |
| `share.url`, `share.hostname`, `share.ip_address`, `share.email` | URLs, host names, IP addresses, and mailboxes. Documentation hosts such as `example.com` are allowed. |
| `share.absolute_path` | Machine paths such as `/home/...` or `C:\...`. |
| `share.project_path` | Paths with a directory, such as `src/app/cache.ts`. Bare file names such as `package.json` are allowed. Word pairs written with a slash are flagged too. |
| `share.private_term` | `private_terms` and a specific project directory name. |

The checks are lexical. They catch common identifiers, not every private fact.
The reviewer still decides whether a lesson is reusable.

## Federated Search

`aw-memory search "..." --federated` (MCP `aw_memory_search` with
`federated: true`) returns this project's results unchanged, followed by one
labeled section per source. The shared store comes first, then each project in
`federated_projects`. Each source returns accepted, current records only. The
status filter runs before ranking, and ranking is lexical, with no index or
cache writes. Shared results carry their source project label and source id. A
source that cannot be read is reported as `unavailable` with its diagnostic
codes, and the search still succeeds. Without the flag, nothing outside the
project is read.

## Registry Export

`aw-memory share export <dir>` writes one reference draft per accepted lesson,
plus `registry-entries.json` with the proposed entries. Each draft passes the
checks registry content gets: neutrality patterns, the rubric's banned terms and
phrases, no unresolved relative links, a level-one heading, and an entry that
fits `registry.schema.json` with an unused name and path. A lesson that fails is
skipped and reported. To adopt a draft, review it, copy it to its entry path
under `.aw_registry/`, add the entry to `registry.json`, and run the skill sync.

## Adoption Guidance

- Enable sharing per project, with the narrowest `types` that make sense.
  `trap` and `failure` are usually the most reusable.
- Put codenames and customer or host names in `private_terms` before the first
  proposal.
- Keep a team store outside any single project, in a shared checkout or
  directory the team controls. Exporting to the registry is a separate human step.
