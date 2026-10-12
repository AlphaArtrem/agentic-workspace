import { readFile } from 'node:fs/promises';
import { fromRepoRoot } from './paths.mjs';

export const ruleManifestPath = fromRepoRoot('.aw_rules', 'rule-manifest.json');

const KNOWN_SEVERITIES = ['MUST', 'SHOULD', 'MAY'];
export const KNOWN_DOMAINS = [
  'universal',
  'security',
  'backend',
  'api-design',
  'frontend',
  'mobile',
  'data',
  'infra',
  'qa',
];
export const DOMAIN_TITLES = {
  security: 'Security',
  backend: 'Backend',
  'api-design': 'API Design',
  frontend: 'Frontend',
  mobile: 'Mobile',
  data: 'Data',
  infra: 'Infrastructure',
  qa: 'QA',
};

export async function loadRuleManifest() {
  const manifest = JSON.parse(await readFile(ruleManifestPath, 'utf8'));
  const seenIds = new Set();

  for (const rule of manifest.rules) {
    if (!rule.id || seenIds.has(rule.id)) {
      throw new Error(`rule-manifest: missing or duplicate rule id: ${rule.id}`);
    }
    seenIds.add(rule.id);

    if (!KNOWN_SEVERITIES.includes(rule.severity)) {
      throw new Error(`rule-manifest: unknown severity "${rule.severity}" on ${rule.id}`);
    }

    if (!Array.isArray(rule.domains) || rule.domains.length === 0) {
      throw new Error(`rule-manifest: ${rule.id} must list at least one domain`);
    }

    for (const domain of rule.domains) {
      if (!KNOWN_DOMAINS.includes(domain)) {
        throw new Error(`rule-manifest: unknown domain "${domain}" on ${rule.id}`);
      }
    }

    if (typeof rule.statement !== 'string' || rule.statement.trim() === '') {
      throw new Error(`rule-manifest: ${rule.id} must have a non-empty statement`);
    }
  }

  return manifest;
}

export function validateRuleReferences(manifest, registry) {
  const referenceNames = new Set(
    registry.entries.filter((entry) => entry.type === 'reference').map((entry) => entry.name),
  );

  for (const rule of manifest.rules) {
    if (rule.reference && !referenceNames.has(rule.reference)) {
      throw new Error(`rule-manifest: ${rule.id} points at unregistered reference "${rule.reference}"`);
    }
  }
}

function referencePointer(rule, registry) {
  if (!rule.reference) return '';

  const entry = registry.entries.find(
    (candidate) => candidate.type === 'reference' && candidate.name === rule.reference,
  );
  const basename = entry.path.split('/').at(-1).replace(/\.md$/, '');
  return ` (details: \`${basename}\` in the installed references)`;
}

function renderRule(rule, registry) {
  return `- ${rule.severity}: ${rule.statement}${registry ? referencePointer(rule, registry) : ''}`;
}

// Rules grouped by their primary domain: universal rules split into
// always/never, every other domain keeps manifest order.
function groupRules(manifest) {
  const always = [];
  const never = [];
  const byDomain = new Map();

  for (const rule of manifest.rules) {
    const primaryDomain = rule.domains[0];

    if (rule.never) {
      never.push(rule);
    } else if (primaryDomain === 'universal') {
      always.push(rule);
    } else {
      if (!byDomain.has(primaryDomain)) byDomain.set(primaryDomain, []);
      byDomain.get(primaryDomain).push(rule);
    }
  }

  return { always, never, byDomain };
}

// Glob list for a path-scoped domain; empty means the domain loads globally.
export function domainGlobs(manifest, domain) {
  const globs = manifest.domainPaths?.[domain] ?? [];
  if (!Array.isArray(globs) || globs.some((glob) => typeof glob !== 'string' || glob === '')) {
    throw new Error(`rule-manifest: domainPaths.${domain} must be a list of glob strings`);
  }
  return globs;
}

// Compact rule lines (no "details" pointers) for the user-level files, split
// into global sections and path-scoped domains.
export function compileCompactRules(manifest) {
  for (const domain of Object.keys(manifest.domainPaths ?? {})) {
    if (!KNOWN_DOMAINS.includes(domain) || domain === 'universal') {
      throw new Error(`rule-manifest: domainPaths has unknown domain "${domain}"`);
    }
  }

  const { always, never, byDomain } = groupRules(manifest);
  const section = (title, rules) => [`### ${title}`, '', ...rules.map((rule) => renderRule(rule)), ''];
  const globalSections = [...section('Always', always), ...section('Never', never)];
  const scoped = new Map();

  for (const domain of KNOWN_DOMAINS) {
    if (!byDomain.has(domain)) continue;
    const rules = byDomain.get(domain);
    if (domainGlobs(manifest, domain).length > 0) {
      scoped.set(domain, { title: DOMAIN_TITLES[domain], globs: domainGlobs(manifest, domain), lines: rules.map((rule) => renderRule(rule)) });
    } else {
      globalSections.push(...section(DOMAIN_TITLES[domain], rules));
    }
  }

  return { globalSections: globalSections.join('\n').trim(), scoped };
}

export function compileRulesDigest(manifest, registry) {
  validateRuleReferences(manifest, registry);

  const { always, never, byDomain } = groupRules(manifest);

  const sections = [
    '## Engineering Rules',
    '',
    'These rules apply to all work in this workspace without needing to be requested.',
    'MUST rules are required for merge or release readiness. SHOULD rules are the default; exceptions need a stated reason.',
    '',
    '### Always',
    '',
    ...always.map((rule) => renderRule(rule, registry)),
    '',
    '### Never',
    '',
    ...never.map((rule) => renderRule(rule, registry)),
  ];

  for (const domain of KNOWN_DOMAINS) {
    if (!byDomain.has(domain)) continue;
    sections.push('', `### ${DOMAIN_TITLES[domain]}`, '');
    sections.push(...byDomain.get(domain).map((rule) => renderRule(rule, registry)));
  }

  return `${sections.join('\n')}\n`;
}
