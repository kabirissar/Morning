// Decide which category an activity belongs to.

function parseUrl(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return null;
    return { host: u.hostname.replace(/^www\./, '').toLowerCase(), path: u.pathname.toLowerCase() };
  } catch {
    return null;
  }
}

function domainOf(url) {
  const p = parseUrl(url);
  return p ? p.host : null;
}

function matchDomain(pattern, parsed) {
  if (!parsed) return false;
  const p = pattern.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '');
  const slash = p.indexOf('/');
  const host = slash === -1 ? p : p.slice(0, slash);
  const pathPart = slash === -1 ? '' : p.slice(slash);
  const hostOk = parsed.host === host || parsed.host.endsWith('.' + host);
  return hostOk && (!pathPart || parsed.path.startsWith(pathPart));
}

function matchRule(rule, activity, parsed) {
  const pat = (rule.pattern || '').trim();
  if (!pat) return false;
  switch (rule.match) {
    case 'domain':
      return matchDomain(pat, parsed);
    case 'app': {
      const app = (activity.app || '').toLowerCase();
      const p = pat.toLowerCase();
      // Exact match for short names to avoid "Code" matching "Xcode" etc.
      return app === p || (p.length > 4 && app.includes(p)) || app.startsWith(p + ' ');
    }
    case 'title':
      return (activity.title || '').toLowerCase().includes(pat.toLowerCase());
    default:
      return false;
  }
}

// Website rules first (a browser's category depends on the site), then title, then app.
const ORDER = { domain: 0, title: 1, app: 2 };

const sortedCache = new WeakMap();
function sortedRules(rules) {
  let sorted = sortedCache.get(rules);
  if (!sorted) {
    sorted = rules
      .map((r, i) => ({ r, i }))
      .sort((a, b) => (ORDER[a.r.match] ?? 9) - (ORDER[b.r.match] ?? 9) || a.i - b.i)
      .map((x) => x.r);
    sortedCache.set(rules, sorted);
  }
  return sorted;
}

function categorize(activity, rules) {
  const parsed = parseUrl(activity.url);
  for (const r of sortedRules(rules)) {
    if (matchRule(r, activity, parsed)) return r.category;
  }
  return 'other';
}

// A website no rule knows (a prospect's own site, a directory) opened in the middle of
// prospecting counts as Research: most of the previous 10 minutes went to sales tools,
// LinkedIn, spreadsheets or research. Past activity is judged by the rules alone, so one
// guess never props up the next.
const WORK_CONTEXT = new Set(['crm', 'networking', 'spreadsheets', 'research']);
const CONTEXT_SECS = 600;
const CONTEXT_CATEGORY = 'research';

// prev: [{start, end, category}] with category as the rules give it.
function contextCategory(at, prev) {
  let work = 0;
  let all = 0;
  for (const e of prev) {
    const d = Math.min(e.end, at) - Math.max(e.start, at - CONTEXT_SECS);
    if (d <= 0) continue;
    all += d;
    if (WORK_CONTEXT.has(e.category)) work += d;
  }
  return all >= 120 && work / all >= 0.5 ? CONTEXT_CATEGORY : null;
}

// Categories for a run of stored events (sorted by start), rules first, then context.
function categorizeWithContext(rows, rules) {
  const base = rows.map((r) => ({ start: r.start, end: r.end, category: categorize(r, rules) }));
  const out = [];
  rows.forEach((r, i) => {
    const d = domainOf(r.url);
    if (base[i].category !== 'other' || !d) return out.push(base[i].category);
    // Same unknown site straight after: it continues that stretch (as the live tracker does).
    const p = rows[i - 1];
    if (p && out[i - 1] !== 'other' && base[i - 1].category === 'other' && domainOf(p.url) === d && r.start - p.end <= 60) return out.push(out[i - 1]);
    const prev = [];
    for (let k = i - 1; k >= 0 && rows[k].start > r.start - CONTEXT_SECS * 3; k--) prev.push(base[k]);
    out.push(contextCategory(r.start, prev) || 'other');
  });
  return out;
}

module.exports = { categorize, categorizeWithContext, contextCategory, domainOf, parseUrl, CONTEXT_SECS };
