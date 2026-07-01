---
name: workspace:incident-postmortem
description: Use when documenting an outage, regression, or high-severity failure so the team captures impact, timeline, root cause, and concrete prevention actions.
---

# Incident Postmortem

## Goal

Document what happened clearly enough to support remediation and future prevention.

## Structure

### Summary

- incident title
- affected system or workflow
- user or business impact
- current status

### Timeline

- detection time
- major events
- mitigation time
- resolution time

### Root Cause

- immediate failure mode
- deeper contributing factors
- what made detection or recovery harder

### Remediation

- what stopped the incident
- what still needs cleanup

### Prevention

- concrete follow-up actions
- owners and priorities if known

## Guardrails

- Focus on facts and system behavior, not blame.
- Separate confirmed causes from plausible contributors.
- Prefer specific follow-up actions over vague “be more careful” conclusions.
