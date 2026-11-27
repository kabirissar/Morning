// Task backlog + weekly plan.
//
// Morning looks at what you worked on (a Google Sheet, a tool like Sales Navigator, an article)
// and suggests tasks. You keep, rename, merge or skip them. Each task remembers which tracked
// activity belongs to it ("keys"), so its time and links stay up to date on their own.
// Then Morning can set aside time for open tasks on its own calendar (plan blocks) and the
// notch tells you when a block is ending and what's next (see planner.js).
const db = require('./db');
const config = require('./config');
const an = require('./analytics');
const agentsMod = require('./agents');

const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;

// Categories that are never a task on their own: inboxes, chats, meetings, tools for everything.
const NEVER = new Set(['email', 'messaging', 'meetings', 'calendar', 'utilities', 'ai', 'personal', 'break', 'life']);
// Whole-tool suggestions ("Sales Navigator") only for real work categories.
const TOOL_SKIP = new Set([...NEVER, 'other', 'news', 'research']);
const NOT_TOOLS = new Set(['Google Search', 'Chrome', 'Safari', 'Arc', 'Finder', 'Morning', 'Daybook', 'Electron', 'Claude', 'ChatGPT', 'loginwindow', 'System Settings', 'google.com', 'bing.com', 'duckduckgo.com']);

const MIN_DOC = 10 * 60; // a document you spent 10+ minutes in
const MIN_PAGE = 8 * 60; // an article/page you read for 8+ minutes
const MIN_TOOL = 30 * 60; // a tool you used for 30+ minutes in the week

// Documents: the address up to the document's id, so all its tabs and views count as one.
const DOC_RE = [
  /^(docs\.google\.com\/(?:spreadsheets|document|presentation|forms)\/d\/[\w-]+)/,
  /^(notion\.so\/[^/?#]+(?:\/[^/?#]+)?)/,
  /^(figma\.com\/(?:file|design|board|proto)\/\w+)/,
  /^(canva\.com\/design\/[\w-]+)/,
  /^(airtable\.com\/app\w+)/,
  /^(miro\.com\/app\/board\/[\w=-]+)/,
];
const DOC_NAMES = [[/\/spreadsheets\//, 'Google Sheets'], [/\/document\//, 'Google Docs'], [/\/presentation\//, 'Google Slides'], [/\/forms\//, 'Google Forms'], [/^doc:notion/, 'Notion'], [/^doc:figma/, 'Figma'], [/^doc:canva/, 'Canva'], [/^doc:airtable/, 'Airtable'], [/^doc:miro/, 'Miro']];
function docKey(pk) {
  for (const re of DOC_RE) {
    const m = re.exec(pk);
    if (m) return m[1];
  }
  return null;
}

// Everything an activity row can belong to: its document, its exact page, and its tool.
function eventKeys(e) {
  const out = [];
  const url = an.unwrapRedirect(e.url) || e.url;
  if (url) {
    const pk = an.pageKey(url);
    const dk = docKey(pk);
    if (dk) out.push('doc:' + dk);
    out.push('page:' + pk);
  }
  out.push('tool:' + an.productOf(e));
  return out;
}

const JUNK = /^(redirecting|loading|untitled|new tab|inbox|home|feed|dashboard|search)\b/i;
// "EP Moulders research (Google Sheets)" -> "EP Moulders research"
function niceTitle(e) {
  const product = an.productOf(e);
  let t = an.cleanTitle(e);
  const tail = ` (${product})`;
  if (t.endsWith(tail)) t = t.slice(0, -tail.length);
  return t && t.toLowerCase() !== product.toLowerCase() && !JUNK.test(t) ? t : '';
}

const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map((x) => x[0])[0] || '';
const dismissed = () => new Set(JSON.parse(db.kvGet('tasks-dismissed') || '[]'));

// ---------- suggestions from the past week ----------
function suggest(days = 7) {
  const cats = an.catIndex();
  const to = now();
  const from = to - days * DAY;
  const taken = new Set(db.listTasks().flatMap((t) => t.keys));
  const skip = dismissed();
  const groups = {};
  const add = (key, kind, e, d, extra) => {
    const g = (groups[key] = groups[key] || { key, kind, seconds: 0, days: {}, titles: {}, pages: {}, cats: {}, domain: e.domain || null, app: e.app, last: 0, ...extra });
    g.seconds += d;
    g.days[an.dayOf(e.start)] = 1;
    g.cats[e.category] = (g.cats[e.category] || 0) + d;
    g.last = Math.max(g.last, e.end);
    const t = niceTitle(e);
    if (t) g.titles[t] = (g.titles[t] || 0) + d;
    const url = an.unwrapRedirect(e.url) || e.url;
    if (url) {
      const pk = an.pageKey(url);
      const p = (g.pages[pk] = g.pages[pk] || { url, title: {}, seconds: 0 });
      p.seconds += d;
      if (t) p.title[t] = (p.title[t] || 0) + d;
    }
    return g;
  };
  for (const e of db.eventsBetween(from, to)) {
    const d = Math.min(e.end, to) - Math.max(e.start, from);
    if (d <= 0) continue;
    const cat = cats[e.category] || {};
    if (cat.offWork || NEVER.has(e.category)) continue;
    const product = an.productOf(e);
    const keys = eventKeys(e);
    const doc = keys.find((k) => k.startsWith('doc:'));
    const page = keys.find((k) => k.startsWith('page:'));
    if (doc) add(doc, 'doc', e, d, { product });
    else if (page && (cat.kind !== 'distracting' || e.category === 'news')) add(page, 'page', e, d, { product });
    if (!TOOL_SKIP.has(e.category) && cat.kind !== 'distracting' && !NOT_TOOLS.has(product)) {
      const g = add('tool:' + product, 'tool', e, d, { product });
      if (doc) g.inDocs = (g.inDocs || 0) + d;
    }
  }
  const toolKeys = new Set(Object.values(groups).filter((g) => g.kind === 'tool' && g.seconds >= MIN_TOOL && (g.inDocs || 0) / g.seconds < 0.6).map((g) => g.product));
  const out = [];
  for (const g of Object.values(groups)) {
    if (taken.has(g.key) || skip.has(g.key)) continue;
    if (g.kind === 'doc' && g.seconds < MIN_DOC) continue;
    if (g.kind === 'tool' && !toolKeys.has(g.product)) continue;
    if (g.kind === 'page') {
      const path = g.key.slice(5).split('?')[0];
      // Articles only: not a site's home page, not a search, not part of a tool already suggested.
      if (g.seconds < MIN_PAGE || toolKeys.has(g.product) || !/\/[^/]+/.test(path.replace(/^[^/]+/, '')) || /\/search\b/.test(path)) continue;
    }
    const title = g.kind === 'tool' ? g.product : top(g.titles);
    if (!title) continue;
    // A page named after its own site ("Probe42") is a tool's screen, not an article.
    const flat = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (g.kind === 'page' && flat(g.product).includes(flat(title))) continue;
    // "linkedin.com" next to "LinkedIn"/"Sales Navigator" on the same site: same thing, untitled.
    if (g.kind === 'tool' && g.product.includes('.') && Object.values(groups).some((o) => o !== g && o.kind === 'tool' && toolKeys.has(o.product) && !o.product.includes('.') && o.domain && g.domain && o.domain === g.domain)) continue;
    const product = g.kind === 'doc' ? DOC_NAMES.find(([re]) => re.test(g.key))?.[1] || g.product : g.product;
    const links = Object.values(g.pages).sort((a, b) => b.seconds - a.seconds).slice(0, 5)
      .map((p) => ({ url: p.url, title: top(p.title), seconds: p.seconds }));
    out.push({
      key: g.key, kind: g.kind, title, product, seconds: g.seconds, last: g.last,
      days: Object.keys(g.days).sort(), category: top(g.cats), domain: g.domain, app: g.app,
      url: links[0] ? links[0].url : null, links,
      estimate: suggestedEstimate(g.seconds),
    });
  }
  // Projects your AI agents (Claude Code, Codex) worked on, by folder.
  const MIN_AGENT = 30 * 60;
  for (const f of Object.values(agentsMod.byFolder(from, to))) {
    const key = 'agent:' + f.cwd;
    if (f.seconds < MIN_AGENT || taken.has(key) || skip.has(key) || f.project === 'Claude workspace') continue;
    const tools = Object.keys(f.tools);
    out.push({
      key, kind: 'agent', title: f.project, product: tools.join(' + '), seconds: f.seconds, last: f.last,
      days: [...new Set(f.starts.map((x) => an.dayOf(x)))].sort(), category: 'ai', domain: null,
      app: tools[0] === 'Codex' ? 'Codex' : 'Claude', url: null, links: [], sessions: f.sessions.size, folder: f.cwd,
      estimate: suggestedEstimate(f.seconds),
    });
  }
  return out.sort((a, b) => b.seconds - a.seconds).slice(0, 15);
}

// A first guess at the hours left: about half of last week's time, 1–4 h, in half hours.
function suggestedEstimate(seconds) {
  const half = seconds / 2 / 60;
  return Math.max(60, Math.min(240, Math.round(half / 30) * 30));
}

function dismiss(key) {
  const s = dismissed();
  s.add(key);
  db.kvSet('tasks-dismissed', JSON.stringify([...s].slice(-500)));
}

// ---------- tasks ----------
function add(t) {
  const id = db.insertTask({
    title: String(t.title || 'Untitled task').slice(0, 200),
    status: t.status || 'todo',
    estimate: Math.max(0, Math.round(Number(t.estimate) || 0)),
    notes: String(t.notes || ''),
    keys: (t.keys || (t.key ? [t.key] : [])).filter(Boolean),
    // Links you typed in. A suggestion's pages don't need storing: they come from the activity.
    links: t.key ? [] : (t.links || []).slice(0, 8).map((l) => ({ url: l.url, title: l.title || '', ...(l.key ? { key: l.key } : {}) })),
  });
  return id;
}

// A link you paste on a task also tracks time on that document/page from then on.
function keyForUrl(url) {
  try {
    const pk = an.pageKey(url);
    const dk = docKey(pk);
    return dk ? 'doc:' + dk : 'page:' + pk;
  } catch {
    return null;
  }
}

function update(id, patch) {
  const p = {};
  if (patch.title != null) p.title = String(patch.title).slice(0, 200);
  if (patch.status && ['todo', 'doing', 'waiting', 'done'].includes(patch.status)) p.status = patch.status;
  if (patch.estimate != null) p.estimate = Math.max(0, Math.round(Number(patch.estimate) || 0));
  if (patch.notes != null) p.notes = String(patch.notes).slice(0, 5000);
  if (patch.position != null) p.position = Number(patch.position) || 0;
  if (patch.addLink) {
    const t = db.getTask(id);
    const url = String(patch.addLink.url || '').trim();
    if (t && /^https?:\/\//.test(url)) {
      const k = keyForUrl(url);
      const added = !!k && !t.keys.includes(k);
      // A link that started tracking a page remembers its key, so removing the link stops it.
      p.links = [...t.links.filter((l) => l.url !== url), { url, title: String(patch.addLink.title || ''), ...(added ? { key: k } : {}) }];
      if (added) p.keys = [...t.keys, k];
    }
  }
  if (patch.removeLink) {
    const t = db.getTask(id);
    if (t) {
      const gone = t.links.find((l) => l.url === patch.removeLink);
      p.links = t.links.filter((l) => l.url !== patch.removeLink);
      if (gone && gone.key && !p.links.some((l) => l.key === gone.key)) p.keys = t.keys.filter((k) => k !== gone.key);
    }
  }
  db.updateTask(id, p);
}

// Fold a suggestion (or another task) into a task: its activity and links now count there.
function merge(id, s) {
  const t = db.getTask(id);
  if (!t) return;
  const keys = [...new Set([...t.keys, ...(s.keys || [s.key])].filter(Boolean))];
  db.updateTask(id, { keys });
}

// Time spent on each task (this week and overall), the days it was worked on, and its
// busiest pages, from the tracked activity.
function list() {
  const tasks = db.listTasks();
  if (!tasks.length) return [];
  const t = now();
  const [weekFrom] = an.dayBounds(an.weekStartOf(an.dateStr()));
  const from = Math.min(...tasks.map((x) => x.created)) - 14 * DAY;
  const sets = tasks.map((x) => new Set(x.keys));
  const acc = tasks.map(() => ({ total: 0, week: 0, last: 0, days: {}, pages: {} }));
  // Only rows that could belong to a task, not every activity since the oldest task (audit 13).
  for (const e of candidates(new Set(tasks.flatMap((x) => x.keys)), from, t)) {
    const d = e.end - e.start;
    if (d <= 0) continue;
    let keys = null;
    for (let i = 0; i < tasks.length; i++) {
      if (!sets[i].size) continue;
      keys = keys || eventKeys(e);
      if (!keys.some((k) => sets[i].has(k))) continue;
      const a = acc[i];
      a.total += d;
      if (e.end > weekFrom) a.week += Math.min(d, e.end - weekFrom);
      a.last = Math.max(a.last, e.end);
      a.days[an.dayOf(e.start)] = 1;
      const url = an.unwrapRedirect(e.url) || e.url;
      if (url) {
        const pk = an.pageKey(url);
        const p = (a.pages[pk] = a.pages[pk] || { url, titles: {}, seconds: 0 });
        p.seconds += d;
        const nt = niceTitle(e);
        if (nt) p.titles[nt] = (p.titles[nt] || 0) + d;
      }
    }
  }
  const blocks = db.blocksBetween(weekFrom, weekFrom + 8 * DAY);
  // Agent time for tasks that follow a project folder ("agent:<folder>" keys).
  const agentAll = agentsMod.byFolder(from, t);
  const agentWeek = agentsMod.byFolder(weekFrom, t);
  const agentSecs = (x, m) => x.keys.filter((k) => k.startsWith('agent:')).reduce((n, k) => n + ((m[k.slice(6)] || {}).seconds || 0), 0);
  return tasks.map((x, i) => {
    const a = acc[i];
    const pages = an.mergePages(Object.values(a.pages).map((p) => ({ title: top(p.titles), url: p.url, seconds: p.seconds }))).slice(0, 6);
    // Links you added by hand first, then the pages the time went to.
    const links = [...x.links.map((l) => ({ ...l, manual: true, seconds: (pages.find((p) => p.url === l.url) || {}).seconds || 0 }))];
    for (const p of pages) if (!links.some((l) => an.pageKey(l.url) === an.pageKey(p.url))) links.push(p);
    const mine = blocks.filter((b) => b.task_id === x.id);
    return {
      id: x.id, title: x.title, status: x.status, estimate: x.estimate, notes: x.notes, keys: x.keys, position: x.position,
      created: x.created, updated: x.updated, total: a.total, week: a.week, last: a.last || null, days: Object.keys(a.days).sort(),
      links: links.slice(0, 8), planned: mine.reduce((s, b) => s + b.end - b.start, 0),
      agentTotal: agentSecs(x, agentAll), agentWeek: agentSecs(x, agentWeek),
      folders: x.keys.filter((k) => k.startsWith('agent:')).map((k) => k.slice(6)),
    };
  });
}

// A quick SQL filter for rows that could belong to these keys (same site, a local file, or the
// tool's name in the title/app). The exact key check (eventKeys) still decides.
function candidates(keys, from = 0, to = now() + DAY) {
  const where = [];
  const params = [];
  let files = false;
  for (const k of keys) {
    const i = k.indexOf(':');
    const kind = k.slice(0, i);
    const v = k.slice(i + 1);
    if (kind === 'doc' || kind === 'page') {
      // Saved websites have no port and no "www." (rules.parseUrl); a file page has no website.
      const host = v.split(/[/?#]/)[0].split(':')[0];
      if (host) { where.push('domain = ?'); params.push(host); } else files = true;
    } else if (kind === 'tool') {
      where.push('title LIKE ? OR domain LIKE ? OR app = ? OR app LIKE ?');
      params.push(`%${v}%`, `%${v.toLowerCase()}%`, v, `%${v}%`);
    }
  }
  if (!where.length && !files) return [];
  if (files) where.push("url LIKE 'file:%'");
  // Links clicked inside Google Docs/Sheets go through google.com/url?q=<real link>.
  where.push("domain LIKE '%google.%'");
  return db.eventsWhere(`(${where.map((w) => `(${w})`).join(' OR ')}) AND end > ? AND start < ?`, [...params, from, to]);
}

// Events that belong to these tasks (for "also delete the tracked activity").
function matchingEvents(ids) {
  const tasks = ids.map((id) => db.getTask(id)).filter(Boolean);
  const keys = new Set(tasks.flatMap((t) => t.keys));
  if (!keys.size) return [];
  return candidates(keys).filter((e) => eventKeys(e).some((k) => keys.has(k)));
}

function clearPreview(ids) {
  const ev = matchingEvents((ids || []).map(Number));
  const days = [...new Set(ev.map((e) => an.dayOf(e.start)))].sort();
  return { events: ev.length, seconds: ev.reduce((s, e) => s + e.end - e.start, 0), from: days[0] || null, to: days[days.length - 1] || null };
}

function clear(ids, wipeActivity) {
  ids = (ids || []).map(Number).filter(Boolean);
  let removed = 0;
  let cloud = false;
  if (wipeActivity) {
    const ev = matchingEvents(ids);
    // Rows already copied to the cloud backup are deleted there too, on its next run.
    const synced = ev.filter((e) => e.synced);
    if (synced.length) {
      cloud = true;
      const q = JSON.parse(db.kvGet('sync-deletes') || '{"ids":[],"days":[]}');
      q.ids.push(...synced.map((e) => e.id));
      q.days = [...new Set([...q.days, ...synced.map((e) => an.dayOf(e.start))])];
      db.kvSet('sync-deletes', JSON.stringify(q));
    }
    removed = db.deleteEventIds(ev.map((e) => e.id));
  }
  db.deleteTasks(ids);
  return { tasks: ids.length, events: removed, cloud };
}

// ---------- the weekly plan ----------
function settings() {
  return config.get().tasks || {};
}
const hm = an.minutesOf;
function at(date, mins) {
  const d = an.parseDate(date);
  d.setHours(0, mins, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

// Set aside time for open tasks over the rest of the week, between your planning hours.
// Blocks that already started are kept; everything later is replaced with a fresh suggestion.
function suggestPlan(weekStart) {
  const s = settings();
  const ws = weekStart || an.weekStartOf(an.dateStr());
  const t = now();
  const startM = hm(s.start, 600);
  const endM = hm(s.end, 1080);
  const lunchM = hm(s.lunch, 780);
  const lunchLen = Math.max(0, Number(s.lunchMinutes) || 0) * 60;
  const blockLen = Math.max(15, Number(s.blockMinutes) || 90) * 60;
  const perDay = Math.max(0.5, Number(s.hoursPerDay) || 4) * 3600;
  const gap = 15 * 60;
  const workDays = s.days || [1, 2, 3, 4, 5];
  const weekFrom = at(ws, 0);
  const weekTo = at(an.addDays(ws, 7), 0);
  const from = Math.max(weekFrom, Math.ceil((t + 5 * 60) / 900) * 900);
  db.deleteFutureBlocks(from, weekTo);
  const existing = db.blocksBetween(weekFrom, weekTo);
  const order = { doing: 0, todo: 1 };
  const open = db.listTasks().filter((x) => x.status in order && x.estimate > 0)
    .sort((a, b) => order[a.status] - order[b.status] || a.position - b.position);
  const left = new Map(open.map((x) => [x.id, x.estimate * 60 - existing.filter((b) => b.task_id === x.id).reduce((n, b) => n + b.end - b.start, 0)]));
  const made = [];
  for (let i = 0; i < 7; i++) {
    const date = an.addDays(ws, i);
    if (!workDays.includes(an.parseDate(date).getDay())) continue;
    let cursor = Math.max(at(date, startM), from);
    const dayEnd = at(date, endM);
    const lunch = [at(date, lunchM), at(date, lunchM) + lunchLen];
    let budget = perDay - existing.filter((b) => an.dayOf(b.start) === date).reduce((n, b) => n + b.end - b.start, 0);
    const taken = existing.filter((b) => b.end > cursor && b.start < dayEnd).map((b) => [b.start, b.end]);
    if (lunchLen) taken.push(lunch);
    let progress = true;
    while (budget >= 15 * 60 && progress) {
      progress = false;
      for (const task of open) {
        const rem = left.get(task.id);
        if (rem < 15 * 60 || budget < 15 * 60) continue;
        let len = Math.min(rem, blockLen, budget);
        len = Math.max(15 * 60, Math.round(len / 900) * 900);
        // Find the next free stretch long enough for this block.
        let st0 = cursor;
        for (let guard = 0; guard < 20; guard++) {
          const clash = taken.find(([a, b]) => st0 < b && st0 + len > a);
          if (!clash) break;
          st0 = clash[1];
        }
        if (st0 + len > dayEnd) continue;
        db.insertBlock(task.id, st0, st0 + len);
        made.push({ task_id: task.id, start: st0, end: st0 + len });
        taken.push([st0, st0 + len]);
        cursor = st0 + len + gap;
        budget -= len;
        left.set(task.id, rem - len);
        progress = true;
      }
    }
  }
  return made.length;
}

function weekBlocks(weekStart) {
  const ws = weekStart || an.weekStartOf(an.dateStr());
  return db.blocksBetween(at(ws, 0), at(an.addDays(ws, 7), 0));
}

function setBlock(id, start, end) {
  start = Math.round(Number(start));
  end = Math.round(Number(end));
  if (!(end > start) || end - start > 12 * 3600) return false;
  db.updateBlock(id, start, end);
  return true;
}

function addBlock(taskId, start, end) {
  if (!(end > start)) return null;
  return db.insertBlock(Number(taskId), Math.round(start), Math.round(end));
}

// ---------- the Sunday review ----------
// Due on the review day/time each week, once Morning has at least a week of activity
// (a new user's first week only tracks, so they can see how it works first).
function review() {
  const s = settings();
  const t = now();
  const first = db.firstEventStart();
  const enough = !!first && t - first >= 7 * DAY;
  const d = new Date(t * 1000);
  const back = (d.getDay() - (Number(s.reviewDay) || 0) + 7) % 7;
  const rd = new Date(d);
  rd.setDate(d.getDate() - back);
  const mins = hm(s.reviewTime, 1200);
  rd.setHours(0, mins, 0, 0);
  if (rd.getTime() / 1000 > t) rd.setDate(rd.getDate() - 7);
  const dueAt = Math.floor(rd.getTime() / 1000);
  const id = an.dateStr(rd);
  return {
    enough, firstEvent: first, dueAt, id,
    done: db.kvGet('tasks-reviewed') === id,
    due: enough && db.kvGet('tasks-reviewed') !== id,
    // The notch asks once, in the first 16 hours after it's due (e.g. Sunday 8 PM – Monday noon).
    ask: enough && db.kvGet('tasks-reviewed') !== id && db.kvGet('tasks-review-asked') !== id && t - dueAt < 16 * 3600,
  };
}
function markReviewed() {
  db.kvSet('tasks-reviewed', review().id);
}
function markAsked() {
  db.kvSet('tasks-review-asked', review().id);
}

module.exports = {
  suggest, dismiss, add, update, merge, list, clear, clearPreview, suggestPlan, weekBlocks, setBlock, addBlock,
  review, markReviewed, markAsked, eventKeys, keyForUrl,
};
