// Read-only MCP overlay tools: lets MCP-only apps (for example Claude Desktop)
// use the workspace's skills, rules, advisor and hook health check.
// Tool shape is the mnema overlay contract; handlers return an MCP
// CallToolResult ({ content, structuredContent, isError? }).
import { existsSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { globToRegExp } from './docs-impact.mjs';
import { runHookHealth } from './hook-health.mjs';
import { repoRoot } from './paths.mjs';
import { compileCompactRules, loadRuleManifest } from './rules.mjs';
import { loadSearchDocs } from './skill-docs.mjs';
import { buildSkillIndex, searchSkills } from './skill-find.mjs';

const SKILL_TEXT_LIMIT = 64 * 1024;
const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,80}$/;

const ok = (text, structuredContent) => ({ content: [{ type: 'text', text }], structuredContent });
const fail = (code, message) => ({
  content: [{ type: 'text', text: `${code}: ${message}` }],
  structuredContent: { diagnostics: [{ code, message }] },
  isError: true,
});

// Expands one level of {a,b} groups (domainPaths globs use them; globToRegExp does not).
function expandBraces(glob) {
  const match = /\{([^{}]*)\}/.exec(glob);
  if (!match) return [glob];
  return match[1].split(',').flatMap((alt) => expandBraces(glob.slice(0, match.index) + alt + glob.slice(match.index + match[0].length)));
}

function validRelativePath(path) {
  return typeof path === 'string' && path.length > 0 && path.length <= 500 && !path.includes('\0') && !path.startsWith('/') && !path.split(/[\\/]/).includes('..');
}

function stripFrontmatter(text) {
  return text.replace(/^---\n[\s\S]*?\n---\n?/, '');
}

const PACKET_TEMPLATE = [
  'Decision packet (answer in this format):',
  'Options: the workable choices, one line each.',
  'Recommendation: the one to take, and why.',
  'Risks: what could go wrong with it.',
  'What would change it: the fact that would flip the recommendation.',
].join('\n');

export function createAwOverlay({ awRoot = repoRoot, env = process.env } = {}) {
  const tools = [
    {
      name: 'aw_skill_find',
      description: 'Find workspace skills and references that match a task description (same ranking as `aw-skills find`).',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', minLength: 1, maxLength: 200 },
          limit: { type: 'integer', minimum: 1, maximum: 10, default: 3 },
          type: { type: 'string', enum: ['skill', 'reference'] },
        },
        required: ['query'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      async handler(_root, args) {
        const hits = searchSkills(buildSkillIndex(await loadSearchDocs()), args.query, { limit: args.limit ?? 3, type: args.type });
        const results = hits.map((hit) => ({ slug: hit.name, title: hit.name, type: hit.type, description: hit.description, score: hit.score }));
        const text = results.length === 0 ? 'No matching skills or references.' : results.map((r) => `${r.slug} - ${r.description}`).join('\n');
        return ok(text, { results });
      },
    },
    {
      name: 'aw_skill_read',
      description: 'Read the SKILL.md text of an installed workspace skill (capped at 64 KiB).',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string', minLength: 1, maxLength: 81, pattern: SKILL_NAME.source } },
        required: ['name'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      async handler(_root, args) {
        const notFound = () => fail('skill.not_found', 'No installed skill with that name.');
        if (typeof args.name !== 'string' || !SKILL_NAME.test(args.name)) return notFound();
        const file = join(awRoot, '.agents', 'skills', args.name, 'SKILL.md');
        if (!existsSync(file)) return notFound();
        let real;
        let base;
        try {
          real = realpathSync(file);
          base = realpathSync(join(awRoot, '.agents', 'skills'));
        } catch {
          return notFound();
        }
        if (!real.startsWith(base + sep)) return notFound();
        const buffer = await readFile(real);
        const truncated = buffer.length > SKILL_TEXT_LIMIT;
        const text = buffer.subarray(0, SKILL_TEXT_LIMIT).toString('utf8');
        return ok(text, { name: args.name, truncated });
      },
    },
    {
      name: 'aw_rule_for_path',
      description: 'Engineering rules that apply to a repo-relative path: always and never rules plus every matching domain.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string', minLength: 1, maxLength: 500 } },
        required: ['path'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      async handler(_root, args) {
        if (!validRelativePath(args.path)) return fail('input.invalid', 'path must be relative, without ".." segments or NUL.');
        const manifest = await loadRuleManifest();
        const { globalSections, scoped } = compileCompactRules(manifest);
        const domains = [];
        for (const [domain, entry] of scoped) {
          const matched = entry.globs.some((glob) => expandBraces(glob).some((g) => globToRegExp(g).test(args.path)));
          if (matched) domains.push({ domain, title: entry.title, rules: entry.lines });
        }
        const text = [globalSections, ...domains.map((d) => `### ${d.title}\n\n${d.rules.join('\n')}`)].join('\n\n');
        return ok(text, { path: args.path, global: globalSections, domains });
      },
    },
    {
      name: 'aw_advisor_consult',
      description: 'Returns the advisor role, a decision-packet template and your question. Answer it yourself as the advisor; no model is called.',
      inputSchema: {
        type: 'object',
        properties: {
          question: { type: 'string', minLength: 1, maxLength: 4000 },
          context: { type: 'string', maxLength: 8000 },
        },
        required: ['question'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      async handler(_root, args) {
        let role;
        try {
          role = stripFrontmatter(await readFile(join(awRoot, '.aw_registry', 'workspace', 'agents', 'advisor.md'), 'utf8')).trim();
        } catch {
          return fail('advisor.unavailable', 'The advisor role text is not installed.');
        }
        const context = args.context ?? '';
        const text = [role, PACKET_TEMPLATE, `Question: ${args.question}`, context ? `Context: ${context}` : ''].filter(Boolean).join('\n\n');
        return ok(text, { role, template: PACKET_TEMPLATE, question: args.question, context });
      },
    },
    {
      name: 'aw_health_status',
      description: 'Read-only hook health summary: ok flag, issue codes by app and counts. Applies no fixes and returns no paths or commands.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
      async handler() {
        // An MCP client is untrusted: hook commands, config paths and process
        // lines can carry tokens or personal paths, so only codes and counts
        // leave this process. The process-list probe is skipped (no `ps`); the
        // interpreter `--version` checks of configured hooks still run, as in
        // the session-start health hook.
        const report = await runHookHealth({ env, timeBudgetMs: 2000, psRunner: () => '' });
        const issuesByApp = {};
        for (const issue of report.issues) {
          const codes = (issuesByApp[issue.app] ??= []);
          if (!codes.includes(issue.code)) codes.push(issue.code);
        }
        const { configsChecked, issueCount, noticeCount, transcriptErrorCount, activeTranscriptErrorCount } = report.summary;
        const summary = { configsChecked, issueCount, noticeCount, transcriptErrorCount, activeTranscriptErrorCount };
        const lines = [`Hook health: ${report.healthy ? 'healthy' : 'unhealthy'} (${configsChecked} config(s) checked, ${issueCount} issue(s))`];
        for (const [app, codes] of Object.entries(issuesByApp)) lines.push(`- ${app}: ${codes.join(', ')}`);
        if (issueCount > 0) lines.push('Run `aw-skills doctor hooks` in a terminal for paths and fixes.');
        return ok(lines.join('\n'), { ok: report.healthy, issuesByApp, summary });
      },
    },
  ];
  return { tools, resources: [] };
}
