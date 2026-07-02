# Quality Gate Baseline

Quality gates should make release risk visible before changes ship.

## Common Gate Areas

- tests pass
- lint and type checks pass
- required coverage or risk controls remain above baseline
- performance thresholds stay within budget
- security or policy-sensitive checks remain green

## Exception Guidance

- name the reason
- name the owner
- set an expiry
- make the bypass visible in review

## Review Question

- If this gate fails, does the team know exactly what to do next?
