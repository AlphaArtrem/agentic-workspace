# Findings Severity

Use severity labels to reflect user or system risk, not reviewer emotion.

## Suggested Levels

- `critical`: likely severe impact or unsafe-to-merge condition with strong evidence
- `high`: important defect or security risk that should block merge
- `medium`: meaningful issue that should be fixed soon or merged only with conditions
- `low`: minor issue or polish concern

## Severity Questions

- Does this break a core user or operator workflow?
- Can it cause data loss, data exposure, or broad outage impact?
- Is the failure deterministic, likely, or merely possible?
- How hard would it be to detect or recover from the issue?

## Usage Rules

- Severity should match impact, not just code smell.
- Confidence may lower merge certainty even when severity is high.
- If the issue cannot be demonstrated, consider lowering confidence before raising severity.
