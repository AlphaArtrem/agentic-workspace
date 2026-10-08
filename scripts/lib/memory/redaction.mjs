const SECRET_PATTERNS = Object.freeze([
  {
    code: 'redaction.private_key',
    description: 'private key material',
    pattern: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/,
  },
  {
    code: 'redaction.aws_access_key',
    description: 'AWS access key id',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  },
  {
    code: 'redaction.openai_key',
    description: 'OpenAI API key',
    pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/,
  },
  {
    code: 'redaction.github_token',
    description: 'GitHub token',
    pattern: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/,
  },
  {
    code: 'redaction.slack_token',
    description: 'Slack token',
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/,
  },
  {
    code: 'redaction.assignment_secret',
    description: 'credential-like assignment',
    pattern: /\b(?:api[_-]?key|password|passwd|secret|token)\s*[:=]\s*['"]?[^'"\s]{8,}/i,
  },
  {
    code: 'redaction.url_userinfo',
    description: 'URL with embedded credentials',
    pattern: /[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i,
  },
  {
    code: 'redaction.url_secret_query',
    description: 'URL query credential',
    pattern: /[?&](?:api[_-]?key|apikey|password|passwd|secret|token)=([^&#\s]{8,})/i,
  },
]);

const REDACTED = '[redacted]';

// `text` with every span the patterns above match replaced, plus any long
// opaque token (a key-shaped run of 24 or more letters, digits, `_` or `-`
// that mixes letters and digits). For text that must be shown or stored even
// though it came from a provider's error output.
export function redactSecrets(text) {
  let result = String(text ?? '');
  for (const { pattern } of SECRET_PATTERNS) {
    result = result.replace(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`), REDACTED);
  }
  return result.replace(/[A-Za-z0-9_-]{24,}/g, (token) => (/[A-Za-z]/.test(token) && /\d/.test(token) ? REDACTED : token));
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function childPath(parent, child) {
  if (typeof child === 'number') return `${parent}[${child}]`;
  return parent === '$' ? `$.${child}` : `${parent}.${child}`;
}

export function findRedactionIssues(value, basePath = '$') {
  const issues = [];

  function visit(current, path) {
    if (typeof current === 'string') {
      for (const { code, description, pattern } of SECRET_PATTERNS) {
        if (pattern.test(current)) {
          issues.push({
            code,
            path,
            message: `contains ${description}; redact it before storing project memory`,
          });
        }
      }
      return;
    }

    if (Array.isArray(current)) {
      current.forEach((item, index) => visit(item, childPath(path, index)));
      return;
    }

    if (isObject(current)) {
      for (const [key, item] of Object.entries(current)) {
        visit(item, childPath(path, key));
      }
    }
  }

  visit(value, basePath);
  return issues;
}

