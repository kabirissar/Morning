// Turns raw events into the numbers shown on the dashboard, reports and emails.
const config = require('./config');
const db = require('./db');

const MERGE_GAP = 120; // seconds; activities closer than this count as one continuous block

function pad(n) {
  return String(n).padStart(2, '0');
}
// A "day" runs from dayStartHour (default 5 AM) to the same hour next morning, so work
// after midnight counts toward the day before.
function dayStartHour() {
  try {
    const h = Number(config.get().dayStartHour);
    return Number.isFinite(h) ? Math.max(0, Math.min(12, Math.round(h))) : 5;
  } catch {
    return 5;
  }
}
function dateStr(d) {
  if (!d) d = new Date(Date.now() - dayStartHour() * 3600 * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
// The day (YYYY-MM-DD) a moment belongs to.
function dayOf(ts) {
  return dateStr(new Date((ts - dayStartHour() * 3600) * 1000));
}
function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function addDays(s, n) {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return dateStr(d);
}
function dayBounds(s) {
  const h = dayStartHour();
  const at = (x) => {
    const d = parseDate(x);
    d.setHours(h, 0, 0, 0);
    return Math.floor(d.getTime() / 1000);
  };
  return [at(s), at(addDays(s, 1))];
}
// "18:00" -> 1080 minutes after midnight (def when missing or malformed). Used for work and plan hours.
function minutesOf(v, def) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : def;
}

function weekStartOf(s) {
  const d = parseDate(s);
  const dow = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - dow);
  return dateStr(d);
}

function catIndex() {
  const map = {};
  for (const c of config.get().categories) map[c.key] = c;
  return map;
}
function kindOf(cats, key) {
  return (cats[key] && cats[key].kind) || 'neutral';
}
// Personal time (travel bookings, errands, job sites) is tracked but not counted as work.
function offWork(cats, key) {
  return !!(cats[key] && cats[key].offWork);
}

function topN(obj, n, extra) {
  return Object.entries(obj)
    .map(([name, v]) => ({ name, ...(typeof v === 'number' ? { seconds: v } : v), ...(extra ? extra(name) : {}) }))
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, n);
}

function summarizeEvents(events, cats, from, to) {
  const byCategory = {};
  const byApp = {};
  const byDomain = {};
  const byTitle = {};
  const hourly = [];
  const kinds = { productive: 0, neutral: 0, distracting: 0 };
  let total = 0;
  let personal = 0;
  let first = null;
  let last = null;

  const nHours = Math.ceil((to - from) / 3600);
  for (let i = 0; i < nHours; i++) hourly.push({ productive: 0, neutral: 0, distracting: 0 });

  for (const e of events) {
    const dur = e.end - e.start;
    if (dur <= 0) continue;
    const off = offWork(cats, e.category);
    if (off) personal += dur;
    else total += dur;
    const kind = kindOf(cats, e.category);
    if (!off) kinds[kind] = (kinds[kind] || 0) + dur;
    byCategory[e.category] = (byCategory[e.category] || 0) + dur;
    const app = e.app || 'Unknown';
    if (!byApp[app]) byApp[app] = { seconds: 0, category: e.category, cats: {} };
    byApp[app].seconds += dur;
    byApp[app].cats[e.category] = (byApp[app].cats[e.category] || 0) + dur;
    if (e.domain) {
      if (!byDomain[e.domain]) byDomain[e.domain] = { seconds: 0, category: e.category };
      byDomain[e.domain].seconds += dur;
    }
    const tKey = [app, e.domain || '', e.title || ''].join('\u0001');
    if (!byTitle[tKey]) byTitle[tKey] = { app, domain: e.domain, title: e.title, url: e.url, seconds: 0, category: e.category };
    byTitle[tKey].seconds += dur;
    first = first == null ? e.start : Math.min(first, e.start);
    last = last == null ? e.end : Math.max(last, e.end);
    // Split across hour buckets.
    let s = e.start;
    while (s < e.end) {
      const h = Math.floor((s - from) / 3600);
      const hEnd = from + (h + 1) * 3600;
      const chunk = Math.min(e.end, hEnd) - s;
      if (hourly[h] && !off) hourly[h][kind] += chunk;
      s += chunk;
    }
  }
  // An app's main category = where most of its time went.
  for (const a of Object.values(byApp)) {
    a.category = Object.entries(a.cats).sort((x, y) => y[1] - x[1])[0][0];
    delete a.cats;
  }

  // Timeline blocks + longest focus streak.
  const sorted = events.filter((e) => e.end > e.start).sort((a, b) => a.start - b.start);
  const timeline = [];
  for (const e of sorted) {
    const prev = timeline[timeline.length - 1];
    if (prev && prev.category === e.category && e.start - prev.end <= MERGE_GAP) prev.end = Math.max(prev.end, e.end);
    else timeline.push({ start: e.start, end: e.end, category: e.category });
  }
  let longestFocus = 0;
  let runStart = null;
  let runEnd = null;
  for (const e of sorted) {
    if (kindOf(cats, e.category) !== 'productive') {
      if (runStart != null && e.end - e.start > MERGE_GAP) {
        longestFocus = Math.max(longestFocus, runEnd - runStart);
        runStart = null;
      }
      continue;
    }
    if (runStart == null || e.start - runEnd > MERGE_GAP) {
      if (runStart != null) longestFocus = Math.max(longestFocus, runEnd - runStart);
      runStart = e.start;
    }
    runEnd = Math.max(runEnd || 0, e.end);
  }
  if (runStart != null) longestFocus = Math.max(longestFocus, runEnd - runStart);

  return {
    total, // work time: everything except Personal
    personal,
    focus: kinds.productive,
    neutral: kinds.neutral,
    distracting: kinds.distracting,
    focusPercent: total ? Math.round((kinds.productive / total) * 100) : 0,
    byCategory: topN(byCategory, 100),
    topApps: topN(byApp, 15),
    topDomains: topN(byDomain, 15),
    topTitles: Object.values(byTitle).sort((a, b) => b.seconds - a.seconds).slice(0, 60),
    hourly,
    timeline,
    first,
    last,
    longestFocus,
  };
}

function sessionStats(sess, cats, nowTs) {
  const end = sess.end || Math.min(nowTs, sess.planned_end || nowTs);
  const evs = db.eventsBetween(sess.start, Math.max(end, sess.start + 1));
  const s = summarizeEvents(evs, cats, sess.start, Math.max(end, sess.start + 1));
  return {
    id: sess.id,
    type: sess.type,
    start: sess.start,
    end: sess.end,
    plannedEnd: sess.planned_end,
    project: sess.project,
    duration: Math.max(0, end - sess.start),
    tracked: s.total,
    focus: s.focus,
    focusPercent: s.focusPercent,
    topCategories: s.byCategory.slice(0, 3),
    distracting: s.distracting,
  };
}

function day(s = dateStr()) {
  const cats = catIndex();
  const [from, to] = dayBounds(s);
  const events = db.eventsBetween(from, to);
  const sum = summarizeEvents(events, cats, from, to);
  const nowTs = Math.floor(Date.now() / 1000);
  const sessions = db.sessionsBetween(from, to).map((x) => sessionStats(x, cats, nowTs));
  const goals = config.get().goals;
  return {
    date: s,
    from,
    to,
    ...sum,
    sessions,
    focusSessions: sessions.filter((x) => x.type === 'focus').length,
    goalFocus: Math.round((goals.dailyFocusHours || 0) * 3600),
    limit: Math.round((goals.dailyLimitHours || 0) * 3600),
  };
}

// Light per-day totals for a range, using SQL aggregation.
function days(startStr, n) {
  const cats = catIndex();
  const out = [];
  for (let i = 0; i < n; i++) {
    const s = addDays(startStr, i);
    const [from, to] = dayBounds(s);
    const byCat = db.categoryTotals(from, to);
    let total = 0;
    let personal = 0;
    let focus = 0;
    let distracting = 0;
    for (const [k, v] of Object.entries(byCat)) {
      if (offWork(cats, k)) {
        personal += v;
        continue;
      }
      total += v;
      if (kindOf(cats, k) === 'productive') focus += v;
      if (kindOf(cats, k) === 'distracting') distracting += v;
    }
    out.push({ date: s, total, personal, focus, distracting, byCategory: byCat });
  }
  return out;
}

function range(startStr, n) {
  const cats = catIndex();
  const [from] = dayBounds(startStr);
  const [, to] = dayBounds(addDays(startStr, n - 1));
  const events = db.eventsBetween(from, to);
  const sum = summarizeEvents(events, cats, from, to);
  delete sum.hourly;
  delete sum.timeline;
  const perDay = days(startStr, n);
  const active = perDay.filter((d) => d.total > 0);
  const nowTs = Math.floor(Date.now() / 1000);
  const sessions = db.sessionsBetween(from, to).map((x) => sessionStats(x, cats, nowTs));
  return {
    start: startStr,
    end: addDays(startStr, n - 1),
    days: perDay,
    ...sum,
    activeDays: active.length,
    avgPerActiveDay: active.length ? Math.round(sum.total / active.length) : 0,
    avgFocusPerActiveDay: active.length ? Math.round(sum.focus / active.length) : 0,
    bestDay: active.slice().sort((a, b) => b.focus - a.focus)[0] || null,
    focusSessions: sessions.filter((x) => x.type === 'focus').length,
    sessions,
  };
}

function week(startStr = weekStartOf(dateStr())) {
  return range(weekStartOf(startStr), 7);
}

// ---------- Calendar (auto-filled day timeline) ----------
// Strips "- Google Chrome", a trailing Chrome profile name ("- Google Chrome - Alex") and memory warnings.
const BROWSER_SUFFIX = /\s*[-–—]\s*(Google Chrome|Safari|Arc|Brave|Microsoft Edge|Firefox|Opera|Vivaldi)(\s*[-–—]\s*[^-–—]{1,40})?$/i;
const MEMORY_NOTE = /\s*[-–—]\s*High memory usage\s*[-–—]\s*[\d.]+\s*[GMK]B/i;
// Chrome adds the tab group's name: "Q4 Plan - Google Sheets - Part of group Leads - Google Chrome".
const TAB_GROUP = /\s*[-–—]\s*Part of group\b.*$/i;
const GENERIC = /^(inbox|home|feed|new tab|untitled|dashboard|search|loading|overview|messages|notifications|chats?|all mail)\b/i;

const APP_NAMES = { 'zoom.us': 'Zoom', 'Microsoft Teams': 'Teams', 'Google Chrome': 'Chrome', 'Microsoft Outlook': 'Outlook' };
function prettyApp(a) {
  return APP_NAMES[a] || a;
}
function prettyDomain(d) {
  return String(d || '').replace(/^(www|app|web|m)\./, '');
}
function titleParts(e) {
  const t = String(e.title || '').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(MEMORY_NOTE, '').replace(BROWSER_SUFFIX, '').replace(TAB_GROUP, '').replace(/\s*\(\d+\)\s*/g, ' ').replace(/^[•●]\s*/, '').trim();
  return { t, parts: t.split(/\s+[-–—|·•]\s+/).map((p) => p.trim()).filter(Boolean) };
}
// The product a window belongs to: "Q4 Plan - Google Docs" in Chrome -> "Google Docs".
function productOf(e) {
  const { parts } = titleParts(e);
  const last = parts.length > 1 ? parts[parts.length - 1] : '';
  if (e.domain && last && last.length <= 24 && /[A-Z]/.test(last)) return last;
  return e.domain ? prettyDomain(e.domain) : prettyApp(e.app || 'Unknown');
}

// "Inbox (12) - Gmail" -> "Gmail inbox", "Q4 Plan - Google Docs" -> "Q4 Plan (Google Docs)"
function cleanTitle(e) {
  const { t, parts } = titleParts(e);
  const product = productOf(e);
  if (!t || t.toLowerCase() === String(e.app || '').toLowerCase() || t.toLowerCase() === product.toLowerCase()) return product;
  let name = parts[0] || t;
  if (GENERIC.test(name) || name.length < 3) name = `${product} ${name.toLowerCase()}`;
  else name = `${name} (${product})`;
  return name.length > 70 ? name.slice(0, 67) + '…' : name;
}

function appLabel(e) {
  return productOf(e);
}

function listText(arr) {
  if (arr.length <= 1) return arr.join('');
  return arr.slice(0, -1).join(', ') + ' and ' + arr[arr.length - 1];
}

function describeChunk(items, apps, cat, cats) {
  const total = items.reduce((a, b) => a + b.seconds, 0) || 1;
  // Pick the main apps/sites by their total time, then name each by its main page
  // (or just the site, when its time is spread over many pages).
  const main = [];
  for (const a of apps) {
    if (main.length >= 2 || a.seconds / total < 0.15) break;
    const own = items.filter((i) => i.appName === a.name);
    const top = own[0];
    main.push(top && top.seconds >= a.seconds * 0.35 ? top : { title: a.name, seconds: a.seconds });
  }
  const appNames = apps.slice(0, 3).map((a) => a.name);
  const kind = cats[cat] ? cats[cat].key : cat;
  if (kind === 'meetings') return { title: `Call · ${main[0] ? main[0].title : appNames[0]}`, text: `On a call or meeting in ${listText(appNames)}.` };
  if (kind === 'email' || kind === 'messaging') {
    return { title: kind === 'email' ? 'Email' : 'Messages', text: `Catching up on ${kind === 'email' ? 'email' : 'messages'} in ${listText(appNames)}.` };
  }
  const titles = (main.length ? main : items.slice(0, 1)).map((i) => i.title);
  const title = titles.join(' · ');
  const others = apps.slice(1, 3).map((a) => a.name);
  return {
    title,
    text: `Worked on ${listText(titles.map((x) => `“${x}”`))} in ${apps[0] ? apps[0].name : 'an app'}${others.length ? `, with time in ${listText(others)}` : ''}.`,
  };
}

function buildEntries(events, cats, targetSecs) {
  const sorted = events.filter((e) => e.end > e.start).sort((a, b) => a.start - b.start);
  const chunks = [];
  let cur = null;
  const kindOfE = (e) => kindOf(cats, e.category);
  for (const e of sorted) {
    const gap = cur ? e.start - cur.end : Infinity;
    const curDur = cur ? cur.end - cur.start : 0;
    const isCall = e.category === 'meetings';
    const breakHere =
      !cur ||
      gap > 300 ||
      curDur >= targetSecs * 1.6 ||
      (curDur >= targetSecs && kindOfE(e) !== cur.kind) ||
      (isCall !== cur.isCall && (curDur >= 120 || e.end - e.start >= 120));
    if (breakHere) {
      cur = { start: e.start, end: e.end, events: [], kind: kindOfE(e), isCall };
      chunks.push(cur);
    }
    cur.events.push(e);
    cur.end = Math.max(cur.end, e.end);
  }
  // Fold tiny leftovers into the previous block when they're right next to it.
  const merged = [];
  for (const c of chunks) {
    const p = merged[merged.length - 1];
    if (p && c.end - c.start < Math.min(300, targetSecs * 0.3) && c.start - p.end <= 900 && !c.isCall && !p.isCall) {
      p.events.push(...c.events);
      p.end = c.end;
    } else merged.push(c);
  }
  return merged.filter((c) => c.isCall || c.events.reduce((a, e) => a + e.end - e.start, 0) >= 180).map((c) => {
    const byItem = {};
    const byApp = {};
    const byCat = {};
    let active = 0;
    for (const e of c.events) {
      const d = e.end - e.start;
      active += d;
      const title = cleanTitle(e);
      const ik = title + '\u0001' + appLabel(e);
      if (!byItem[ik]) byItem[ik] = { title, app: e.app, appName: appLabel(e), domain: e.domain, url: e.url || null, seconds: 0, category: e.category };
      byItem[ik].seconds += d;
      const an = appLabel(e);
      if (!byApp[an]) byApp[an] = { name: an, seconds: 0, category: e.category };
      byApp[an].seconds += d;
      byCat[e.category] = (byCat[e.category] || 0) + d;
    }
    const items = Object.values(byItem).sort((a, b) => b.seconds - a.seconds);
    const apps = Object.values(byApp).sort((a, b) => b.seconds - a.seconds);
    const category = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0][0];
    const d = describeChunk(items, apps, category, cats);
    return { start: c.start, end: c.end, active, category, title: d.title, text: d.text, items: items.slice(0, 12), apps: apps.slice(0, 8) };
  });
}

function mergeBlocks(list, keyFn, gap = 120, absorb = 0) {
  const out = [];
  for (const e of list) {
    const k = keyFn(e);
    const p = out[out.length - 1];
    // Brief switches (shorter than `absorb` seconds) are folded into the surrounding block.
    if (p && absorb && e.end - e.start < absorb && e.start - p.end <= gap) {
      p.end = Math.max(p.end, e.end);
      continue;
    }
    if (p && p.key === k && e.start - p.end <= gap) {
      p.end = Math.max(p.end, e.end);
      p.seconds += e.end - e.start;
    } else out.push({ key: k, start: e.start, end: e.end, seconds: e.end - e.start, category: e.category, app: e.app, title: e.title });
  }
  return out;
}

// Apps / Categories columns: each block is named after what took most of its time.
// The day is cut into 5-minute slots; each slot goes to its biggest app (or category),
// runs of the same winner join up, and a short detour between two runs of the same
// thing is folded in. A quick visit can no longer give its name to the next hour.
const SLOT = 300;
function dominantBlocks(sorted, keyFn) {
  const slots = new Map();
  for (const e of sorted) {
    const k = keyFn(e);
    let t = e.start;
    while (t < e.end) {
      const si = Math.floor(t / SLOT);
      const segEnd = Math.min(e.end, (si + 1) * SLOT);
      let sl = slots.get(si);
      if (!sl) slots.set(si, (sl = { keys: {}, start: t, end: segEnd, cats: {} }));
      sl.keys[k] = (sl.keys[k] || 0) + (segEnd - t);
      sl.start = Math.min(sl.start, t);
      sl.end = Math.max(sl.end, segEnd);
      const ck = k + '\u0001' + e.category;
      sl.cats[ck] = (sl.cats[ck] || 0) + (segEnd - t);
      t = segEnd;
    }
  }
  const order = [...slots.keys()].sort((a, b) => a - b);
  let runs = [];
  for (const si of order) {
    const sl = slots.get(si);
    const [key] = Object.entries(sl.keys).sort((a, b) => b[1] - a[1])[0];
    const p = runs[runs.length - 1];
    if (p && p.key === key && sl.start - p.end <= MERGE_GAP) {
      p.end = sl.end;
      p.slots.push(sl);
    } else runs.push({ key, start: sl.start, end: sl.end, slots: [sl] });
  }
  // Fold short detours (under 10 min in all, even through several apps) that sit between
  // two runs of the same thing.
  const out = [];
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    const p = out[out.length - 1];
    if (p && p.key === r.key && r.start - p.end <= MERGE_GAP) {
      p.end = r.end;
      p.slots.push(...r.slots);
      continue;
    }
    if (p) {
      let j = i;
      let detour = 0;
      let last = p.end;
      while (j < runs.length && runs[j].key !== p.key && runs[j].start - last <= MERGE_GAP) {
        detour += runs[j].end - runs[j].start;
        last = runs[j].end;
        j++;
      }
      if (j < runs.length && j > i && runs[j].key === p.key && detour < 600 && runs[j].start - last <= MERGE_GAP) {
        for (let k = i; k <= j; k++) p.slots.push(...runs[k].slots);
        p.end = runs[j].end;
        i = j;
        continue;
      }
    }
    out.push(r);
  }
  runs = out;
  return runs.map((r) => {
    let seconds = 0;
    const cats = {};
    for (const sl of r.slots) {
      seconds += sl.keys[r.key] || 0;
      for (const [ck, v] of Object.entries(sl.cats)) {
        const [k, c] = ck.split('\u0001');
        if (k === r.key) cats[c] = (cats[c] || 0) + v;
      }
    }
    const category = Object.entries(cats).sort((a, b) => b[1] - a[1])[0];
    return { key: r.key, start: r.start, end: r.end, seconds, category: category ? category[0] : 'other' };
  });
}

// What was used inside one calendar block, for the hover popover: one row per app or
// site, with its main page title underneath, longest first.
function breakdown(sorted, start, end, limit = 5) {
  const byApp = {};
  const top = (o) => Object.entries(o).sort((x, y) => y[1] - x[1]).map((x) => x[0])[0] || '';
  for (const e of sorted) {
    if (e.end <= start) continue;
    if (e.start >= end) break;
    const d = Math.min(e.end, end) - Math.max(e.start, start);
    if (d <= 0) continue;
    const name = appLabel(e);
    const a = (byApp[name] = byApp[name] || { name, seconds: 0, category: e.category, domain: e.domain, titles: {}, apps: {}, urls: {}, pages: {} });
    a.seconds += d;
    a.apps[e.app] = (a.apps[e.app] || 0) + d;
    if (e.url) a.urls[e.url] = (a.urls[e.url] || 0) + d;
    // "Marketing Activities Handover (Google Sheets)" under a "Google Sheets" heading -> drop the repeat.
    let t = cleanTitle(e);
    const tail = ` (${name})`;
    if (t.endsWith(tail)) t = t.slice(0, -tail.length);
    if (t && t.toLowerCase() === name.toLowerCase()) t = '';
    if (t) a.titles[t] = (a.titles[t] || 0) + d;
    // Each page (web address, ignoring the #part) or, for desktop apps, each window title.
    // A link clicked inside Google Docs/Sheets passes through "google.com/url?q=<real link>":
    // show the real link (the window title is still the sheet's then, so leave it out).
    const real = unwrapRedirect(e.url);
    const pu = real || e.url;
    const pk = pu ? pageKey(pu) : t;
    if (pk) {
      const pg = (a.pages[pk] = a.pages[pk] || { seconds: 0, titles: {}, urls: {} });
      pg.seconds += d;
      // A page on another site than this row's still shows the old window title for a moment.
      const offSite = a.domain && pu && hostOf(pu) && hostOf(pu) !== a.domain.replace(/^www\./, '');
      if (t && !real && !offSite && !JUNK_TITLE.test(t)) pg.titles[t] = (pg.titles[t] || 0) + d;
      if (pu) pg.urls[pu] = (pg.urls[pu] || 0) + d;
    }
  }
  const all = Object.values(byApp).sort((a, b) => b.seconds - a.seconds);
  return {
    items: all.slice(0, limit).map((a) => {
      const pages = mergePages(Object.values(a.pages).map((pg) => ({ title: top(pg.titles), url: top(pg.urls) || null, seconds: pg.seconds })));
      return {
        name: a.name, seconds: a.seconds, category: a.category, domain: a.domain,
        app: top(a.apps), url: top(a.urls) || null, title: top(a.titles),
        pages: pages.slice(0, PAGE_LIMIT), morePages: Math.max(0, pages.length - PAGE_LIMIT),
      };
    }),
    more: Math.max(0, all.length - limit),
  };
}

const PAGE_LIMIT = 4;
// Address parts that name a different page (search terms, video ids...). Everything else in
// the "?..." part, like Google Sheets' tab id, still counts as the same page.
const KEEP_PARAMS = ['q', 'query', 'search', 'keywords', 'v', 'id', 'p', 'list'];
function pageKey(url) {
  try {
    const x = new URL(url);
    const keep = KEEP_PARAMS.filter((k) => x.searchParams.has(k)).map((k) => k + '=' + x.searchParams.get(k)).join('&');
    // Apps like Apollo keep the page in "#/lists/..." - that part matters there.
    const route = /^#!?\//.test(x.hash) ? x.hash.split('?')[0] : '';
    return x.host.replace(/^www\./, '') + x.pathname.replace(/\/$/, '') + (keep ? '?' + keep : '') + route;
  } catch {
    return String(url).split('#')[0];
  }
}
// Same title on the same part of a site (e.g. many "Sales Navigator search" pages) -> one line,
// opening the address that had the most time. Longest first. Used by the hover card and Tasks.
function mergePages(pages) {
  const merged = {};
  for (const p of pages) {
    const mk = p.title ? p.title + '\u0001' + (p.url ? hostOf(p.url) + pathOf(p.url) : '') : '\u0002' + (p.url || Math.random());
    const m = merged[mk];
    if (!m) merged[mk] = { ...p, best: p.seconds };
    else {
      if (p.seconds > m.best) Object.assign(m, { url: p.url, best: p.seconds });
      m.seconds += p.seconds;
    }
  }
  return Object.values(merged).sort((x, y) => y.seconds - x.seconds).map((p) => ({ title: p.title, url: p.url, seconds: p.seconds }));
}
function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}
function pathOf(url) {
  try { return new URL(url).pathname.replace(/\/$/, ''); } catch { return ''; }
}
function unwrapRedirect(url) {
  if (!url) return null;
  try {
    const x = new URL(url);
    if (/(^|\.)google\.[a-z.]+$/.test(x.hostname) && x.pathname === '/url') {
      const q = x.searchParams.get('q') || x.searchParams.get('url');
      if (q && /^https?:\/\//.test(q)) return q;
    }
  } catch {}
  return null;
}
// Placeholder titles a page shows while loading; the address says more.
const JUNK_TITLE = /(^|\s)(redirecting|loading|untitled|new tab)(\.\.\.|…)?$/i;

function calendar(s = dateStr()) {
  const cats = catIndex();
  const [from, to] = dayBounds(s);
  const events = db.eventsBetween(from, to).filter((e) => e.end > e.start);
  const target = Math.max(10, Number(config.get().entryMinutes) || 30) * 60;
  const entries = buildEntries(events, cats, target);
  const labels = db.labelsBetween(from, to);
  for (const en of entries) {
    const lb = labels.find((l) => Math.min(l.end, en.end) - Math.max(l.start, en.start) >= (en.end - en.start) * 0.5);
    if (lb) {
      en.title = lb.title;
      en.edited = true;
    }
  }
  const sorted = events.slice().sort((a, b) => a.start - b.start);
  // Grouped by website (like Rize): Sales Navigator, the feed and search are all linkedin.com.
  const siteLabel = (e) => (e.domain ? prettyDomain(e.domain) : prettyApp(e.app || 'Unknown'));
  const apps = dominantBlocks(sorted, siteLabel).map((b) => ({ name: b.key, start: b.start, end: b.end, seconds: b.seconds, category: b.category }));
  const categories = dominantBlocks(sorted, (e) => e.category).map((b) => ({ category: b.key, start: b.start, end: b.end, seconds: b.seconds }));
  // Apps column: like Rize, the popover covers the whole stretch of work around the block
  // (the time entry it sits in), not just the one app.
  for (const b of apps) {
    const mid = (b.start + b.end) / 2;
    const en = entries.find((x) => x.start <= mid && x.end >= mid);
    b.span = en ? { start: Math.min(b.start, en.start), end: Math.max(b.end, en.end) } : { start: b.start, end: b.end };
    b.inside = breakdown(sorted, b.span.start, b.span.end);
  }
  for (const b of categories) b.inside = breakdown(sorted, b.start, b.end);
  for (const en of entries) en.inside = breakdown(sorted, en.start, en.end);
  const calls = mergeBlocks(db.callsBetween(from, to), (c) => c.app + '\u0001' + c.title, 60).map((c) => ({
    app: prettyApp(c.app), rawApp: c.app, title: c.title, start: c.start, end: c.end, seconds: Math.max(0, c.end - c.start),
  }));
  const sum = summarizeEvents(events, cats, from, to);
  return {
    date: s, from, to, first: sum.first, last: sum.last, entries, apps, categories, calls,
    summary: {
      total: sum.total, personal: sum.personal, focus: sum.focus, focusPercent: sum.focusPercent, byCategory: sum.byCategory,
      topApps: sum.topApps.slice(0, 6), topDomains: sum.topDomains.slice(0, 6),
      callSeconds: calls.reduce((a, b) => a + b.seconds, 0), callCount: calls.length,
    },
  };
}

module.exports = { day, days, range, week, sessionStats, catIndex, dateStr, dayOf, dayStartHour, addDays, dayBounds, weekStartOf, parseDate, calendar, cleanTitle, productOf, prettyDomain, pageKey, unwrapRedirect, mergePages, minutesOf };
