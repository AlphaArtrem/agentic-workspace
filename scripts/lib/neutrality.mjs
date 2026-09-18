// Project-neutrality checks shared by the workspace tests and project-memory
// sharing. The patterns live in .aw_registry/quality/neutrality-patterns.json
// (a data file the text scans skip), so this module and its callers never
// spell out the banned names themselves.
import { readFile } from 'node:fs/promises';
import { fromRepoRoot } from './paths.mjs';

export const NEUTRALITY_PATTERNS_PATH = fromRepoRoot('.aw_registry', 'quality', 'neutrality-patterns.json');

let cached = null;

// Returns the compiled patterns. A missing or malformed data file is an error:
// silently checking nothing would defeat the check.
export async function loadNeutralityPatterns() {
  if (cached) return cached;
  let data;
  try {
    data = JSON.parse(await readFile(NEUTRALITY_PATTERNS_PATH, 'utf8'));
  } catch (error) {
    throw new Error(`cannot read neutrality patterns at ${NEUTRALITY_PATTERNS_PATH}: ${error.message}`);
  }
  if (!Array.isArray(data?.patterns) || data.patterns.length === 0) {
    throw new Error(`neutrality patterns at ${NEUTRALITY_PATTERNS_PATH} must list at least one pattern`);
  }
  cached = Object.freeze(data.patterns.map(({ source, flags }) => new RegExp(source, flags ?? '')));
  return cached;
}

// Patterns that match `text`. Callers decide whether to echo the match.
export function findNeutralityMatches(text, patterns) {
  return patterns.filter((pattern) => pattern.test(String(text ?? '')));
}
