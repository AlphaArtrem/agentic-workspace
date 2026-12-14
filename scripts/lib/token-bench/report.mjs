const DEFAULT_CAPS = [150_000, 200_000, 300_000, 400_000];
const HEADLESS_ENTRYPOINTS = new Set(['sdk-cli', 'sdk-ts', 'sdk', 'headless', 'claude-headless', 'exec', 'codex_exec']);
const INTERACTIVE_ENTRYPOINTS = new Set(['cli', 'claude-code', 'vscode', 'claude-vscode', 'ide', 'codex_cli_rs', 'antigravity', 'antigravity-cli', 'antigravity-ide']);

export function computeStats(values) {
  if (!Array.isArray(values) || values.length === 0) {
    return { count: 0, p50: 0, p90: 0, p95: 0, max: 0, mean: 0, total: 0 };
  }
  const sorted = values.slice().sort((a, b) => a - b);
  const total = sorted.reduce((acc, v) => acc + v, 0);
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
  return {
    count: sorted.length,
    p50: at(0.5),
    p90: at(0.9),
    p95: at(0.95),
    max: sorted[sorted.length - 1],
    mean: Math.round(total / sorted.length),
    total,
  };
}

function classifyEntrypoint(entrypoint) {
  if (typeof entrypoint !== 'string' || !entrypoint || entrypoint === 'unknown') return 'unknown';
  if (HEADLESS_ENTRYPOINTS.has(entrypoint)) return 'headless';
  if (INTERACTIVE_ENTRYPOINTS.has(entrypoint)) return 'interactive';
  if (entrypoint.includes('headless') || entrypoint.includes('sdk')) return 'headless';
  return 'interactive';
}

function summarizeEntrypoints(allSessions, totalCtx) {
  const byEntrypoint = {};
  const interactiveVsHeadless = {
    interactive: { sessions: 0, requests: 0, totalCtx: 0 },
    headless: { sessions: 0, requests: 0, totalCtx: 0 },
    unknown: { sessions: 0, requests: 0, totalCtx: 0 },
  };
  const requestBuckets = { '<=2': 0, '3-20': 0, '>20': 0 };

  for (const session of allSessions) {
    const reqs = session.requests || [];
    const reqCount = reqs.length;
    if (reqCount <= 2) requestBuckets['<=2'] += 1;
    else if (reqCount <= 20) requestBuckets['3-20'] += 1;
    else requestBuckets['>20'] += 1;

    const ep = typeof session.entrypoint === 'string' && session.entrypoint ? session.entrypoint : 'unknown';
    if (!byEntrypoint[ep]) {
      byEntrypoint[ep] = { sessions: 0, requests: 0, totalCtx: 0, pctTotalCtx: 0 };
    }
    const sessCtx = reqs.reduce((acc, r) => acc + (r.ctxTokens || 0), 0);
    byEntrypoint[ep].sessions += 1;
    byEntrypoint[ep].requests += reqCount;
    byEntrypoint[ep].totalCtx += sessCtx;

    const kind = classifyEntrypoint(ep);
    interactiveVsHeadless[kind].sessions += 1;
    interactiveVsHeadless[kind].requests += reqCount;
    interactiveVsHeadless[kind].totalCtx += sessCtx;
  }

  for (const entry of Object.values(byEntrypoint)) {
    entry.pctTotalCtx = totalCtx > 0 ? Number(((entry.totalCtx / totalCtx) * 100).toFixed(2)) : 0;
  }

  return { byEntrypoint, interactiveVsHeadless, requestBuckets };
}

function summarizeHookContext(hookContextMap) {
  if (!hookContextMap || typeof hookContextMap !== 'object') return undefined;
  const out = {};
  for (const [key, lengths] of Object.entries(hookContextMap)) {
    const s = computeStats(lengths);
    out[key] = {
      count: s.count,
      totalChars: s.total,
      p50Chars: s.p50,
      p95Chars: s.p95,
    };
  }
  return out;
}

function summarizeSkillListings(samples) {
  if (!Array.isArray(samples)) return undefined;
  const totals = [];
  const byPrefix = {
    'aw-': { count: 0, chars: 0 },
    'anthropic-skills:': { count: 0, chars: 0 },
    other: { count: 0, chars: 0 },
  };
  for (const sample of samples) {
    totals.push(sample.totalChars || 0);
    for (const prefix of ['aw-', 'anthropic-skills:', 'other']) {
      byPrefix[prefix].count += sample.byPrefix?.[prefix]?.count || 0;
      byPrefix[prefix].chars += sample.byPrefix?.[prefix]?.chars || 0;
    }
  }
  return {
    samples: samples.length,
    totalChars: computeStats(totals),
    byPrefix,
  };
}

function summarizeBashToolResults(lengths) {
  if (!Array.isArray(lengths)) return undefined;
  const s = computeStats(lengths);
  return {
    count: s.count,
    p50Chars: s.p50,
    p90Chars: s.p90,
    p95Chars: s.p95,
    maxChars: s.max,
    over20kCount: lengths.filter((len) => len > 20_000).length,
  };
}

export function simulateCompactionCaps(sessions, caps = DEFAULT_CAPS) {
  const activeSessions = (sessions || []).filter((s) => Array.isArray(s.requests) && s.requests.length > 0);
  let uncappedTotalCtx = 0;
  for (const session of activeSessions) {
    for (const req of session.requests) {
      uncappedTotalCtx += req.ctxTokens || 0;
    }
  }

  const capsResult = {};
  for (const cap of caps) {
    let triggeredCompactions = 0;
    let sessionsAffected = 0;
    let simulatedTotalCtx = 0;

    for (const session of activeSessions) {
      const reqs = session.requests;
      const firstCtx = reqs[0].ctxTokens || 0;
      const baselineCtx = Math.min(firstCtx, Math.round(cap * 0.25));
      let simCtx = firstCtx;
      let affected = false;

      if (simCtx > cap) {
        triggeredCompactions += 1;
        affected = true;
        simCtx = baselineCtx;
      }
      simulatedTotalCtx += simCtx;

      for (let i = 1; i < reqs.length; i += 1) {
        const delta = Math.max(0, (reqs[i].ctxTokens || 0) - (reqs[i - 1].ctxTokens || 0));
        simCtx += delta;
        if (simCtx > cap) {
          triggeredCompactions += 1;
          affected = true;
          simCtx = baselineCtx;
        }
        simulatedTotalCtx += simCtx;
      }

      if (affected) sessionsAffected += 1;
    }

    const deltaVsUncappedPct = uncappedTotalCtx > 0
      ? Number((((simulatedTotalCtx - uncappedTotalCtx) / uncappedTotalCtx) * 100).toFixed(2))
      : 0;

    capsResult[String(cap)] = {
      cap,
      triggeredCompactions,
      sessionsAffected,
      simulatedTotalCtx,
      deltaVsUncappedPct,
    };
  }

  const c300 = capsResult['300000'] ?? { triggeredCompactions: 0, simulatedTotalCtx: 0 };
  const c400 = capsResult['400000'] ?? { triggeredCompactions: 0, simulatedTotalCtx: 0 };
  const savingsTokens = c400.simulatedTotalCtx - c300.simulatedTotalCtx;
  const savingsPct = c400.simulatedTotalCtx > 0
    ? Number(((savingsTokens / c400.simulatedTotalCtx) * 100).toFixed(2))
    : 0;

  return {
    model: 'restart_cap',
    sessionCount: activeSessions.length,
    uncappedTotalCtx,
    caps: capsResult,
    cap300kVs400k: {
      compactions300k: c300.triggeredCompactions,
      compactions400k: c400.triggeredCompactions,
      ctx300k: c300.simulatedTotalCtx,
      ctx400k: c400.simulatedTotalCtx,
      savingsTokens,
      savingsPct,
    },
  };
}

function summarizeApp(raw) {
  const mainSessions = raw.sessions || [];
  const subagentSessions = raw.subagentSessions || [];
  const allSessions = [...mainSessions, ...subagentSessions];
  const requests = raw.requests || [];

  let totalCtx = 0;
  let totalUncachedInput = 0;
  let totalCacheRead = 0;
  let totalCacheCreation = 0;
  let totalOutput = 0;
  const allReqCtx = [];

  for (const r of requests) {
    totalCtx += r.ctxTokens || 0;
    totalUncachedInput += r.uncachedInputTokens || 0;
    totalCacheRead += r.cacheReadTokens || 0;
    totalCacheCreation += r.cacheCreationTokens || 0;
    totalOutput += r.outputTokens || 0;
    allReqCtx.push(r.ctxTokens || 0);
  }

  const firstReqCtx = [];
  const lastReqCtx = [];
  let sessionsWithCompaction = 0;

  for (const s of allSessions) {
    if (s.compactions > 0) sessionsWithCompaction += 1;
    if (s.requests && s.requests.length > 0) {
      firstReqCtx.push(s.requests[0].ctxTokens || 0);
      lastReqCtx.push(s.requests[s.requests.length - 1].ctxTokens || 0);
    }
  }

  const subagents = subagentSessions.length > 0
    ? {
        sessionCount: subagentSessions.length,
        turns: computeStats(subagentSessions.map((s) => (s.requests || []).length)),
        lastRequestCtx: computeStats(
          subagentSessions
            .filter((s) => s.requests && s.requests.length > 0)
            .map((s) => s.requests[s.requests.length - 1].ctxTokens || 0),
        ),
        totalCtx: computeStats(
          subagentSessions.map((s) => (s.requests || []).reduce((a, r) => a + (r.ctxTokens || 0), 0)),
        ),
      }
    : null;

  const summary = {
    status: raw.status,
    ...(raw.reason ? { reason: raw.reason } : {}),
    rootsFound: raw.rootsFound || [],
    rootsMissing: raw.rootsMissing || [],
    filesScanned: raw.filesScanned || 0,
    malformedLines: raw.malformedLines || 0,
    sessions: {
      total: allSessions.length,
      main: mainSessions.length,
      subagent: subagentSessions.length,
    },
    requests: {
      total: requests.length,
      main: requests.filter((r) => !r.isSubagent).length,
      subagent: requests.filter((r) => r.isSubagent).length,
    },
    tokens: {
      totalCtx,
      totalUncachedInput,
      totalCacheRead,
      totalCacheCreation,
      totalOutput,
    },
    context: {
      firstRequest: computeStats(firstReqCtx),
      allRequests: computeStats(allReqCtx),
      sessionLastRequest: computeStats(lastReqCtx),
    },
    compactions: {
      count: (raw.compactions || []).length,
      sessionsWithCompaction,
    },
    subagents,
    entrypoints: summarizeEntrypoints(allSessions, totalCtx),
  };

  if (raw.app === 'claude') {
    summary.hookContext = summarizeHookContext(raw.hookContext);
    summary.skillListings = summarizeSkillListings(raw.skillListings);
    summary.bashToolResults = summarizeBashToolResults(raw.bashToolResults);
  }

  return summary;
}

export function buildReport({ appResults, days, generatedAt = new Date().toISOString() }) {
  const apps = {};
  const rawByApp = {};
  for (const res of appResults) {
    rawByApp[res.app] = res;
    apps[res.app] = summarizeApp(res);
  }

  const capSimulation = {};
  for (const appName of ['claude', 'codex', 'antigravity', 'copilot']) {
    if (rawByApp[appName]) {
      capSimulation[appName] = simulateCompactionCaps(rawByApp[appName].sessions || []);
    }
  }

  return {
    schemaVersion: 1,
    generatedAt,
    days,
    apps,
    capSimulation,
  };
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US');
}

export function formatHumanReport(report) {
  const lines = [];
  lines.push(`Token Bench Report (last ${report.days} days, generated ${report.generatedAt})`);
  lines.push('');
  lines.push('App          Status           Sessions  Requests      Total Ctx   AllReq p50/p95  Compactions');
  lines.push('-----------  ---------------  --------  --------  -------------  ---------------  -----------');

  for (const [appName, app] of Object.entries(report.apps)) {
    const sessStr = String(app.sessions.total).padStart(8);
    const reqStr = String(app.requests.total).padStart(8);
    const ctxStr = fmtNum(app.tokens.totalCtx).padStart(13);
    const pctStr = `${fmtNum(app.context.allRequests.p50)}/${fmtNum(app.context.allRequests.p95)}`.padStart(15);
    const compStr = String(app.compactions.count).padStart(11);
    lines.push(
      `${appName.padEnd(11)}  ${app.status.padEnd(15)}  ${sessStr}  ${reqStr}  ${ctxStr}  ${pctStr}  ${compStr}`,
    );
  }

  const claude = report.apps.claude;
  if (claude && claude.status === 'ok') {
    lines.push('');
    lines.push('Claude Details:');
    if (claude.subagents) {
      lines.push(
        `  Subagents: ${claude.subagents.sessionCount} sessions, turns p50/p95=${claude.subagents.turns.p50}/${claude.subagents.turns.p95}, lastCtx p50/p95=${fmtNum(claude.subagents.lastRequestCtx.p50)}/${fmtNum(claude.subagents.lastRequestCtx.p95)}`,
      );
    }
    if (claude.bashToolResults) {
      lines.push(
        `  Bash tool_results: ${claude.bashToolResults.count} results, p50/p95=${fmtNum(claude.bashToolResults.p50Chars)}/${fmtNum(claude.bashToolResults.p95Chars)} chars, >20k=${claude.bashToolResults.over20kCount}`,
      );
    }
    if (claude.skillListings) {
      const p = claude.skillListings.byPrefix;
      lines.push(
        `  Skill listings: ${claude.skillListings.samples} samples, totalChars p50=${fmtNum(claude.skillListings.totalChars.p50)}, prefixes aw-=${p['aw-'].count}, anthropic-skills=${p['anthropic-skills:'].count}, other=${p.other.count}`,
      );
    }
    const hooks = Object.entries(claude.hookContext || {});
    if (hooks.length > 0) {
      const hookSummary = hooks
        .map(([k, v]) => `${k}(n=${v.count},p95=${fmtNum(v.p95Chars)})`)
        .join(', ');
      lines.push(`  Hook context: ${hookSummary}`);
    }
  }

  if (report.capSimulation?.claude) {
    const sim = report.capSimulation.claude;
    const cmp = sim.cap300kVs400k;
    lines.push('');
    lines.push('Claude Cap Simulation (restart_cap):');
    for (const c of Object.values(sim.caps)) {
      lines.push(
        `  cap=${fmtNum(c.cap)}: compactions=${c.triggeredCompactions}, affected=${c.sessionsAffected}, totalCtx=${fmtNum(c.simulatedTotalCtx)} (${c.deltaVsUncappedPct}%)`,
      );
    }
    lines.push(
      `  300k vs 400k: savings=${fmtNum(cmp.savingsTokens)} tokens (${cmp.savingsPct}%), compactions ${cmp.compactions300k} vs ${cmp.compactions400k}`,
    );
  }

  return `${lines.join('\n')}\n`;
}
