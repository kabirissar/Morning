// Morning dashboard: Today, Week, Activity, Sessions, Reports, Categories, Settings.
const { esc, dur } = UI;
const $ = (id) => document.getElementById(id);
UI.tip();

const ICON = {
  calendar: '<rect x="3" y="4" width="14" height="13" rx="2"/><path d="M3 8h14M7 2.5v3M13 2.5v3M6.5 11h3M6.5 14h6"/>',
  tasks: '<path d="M3.5 5.5l1.5 1.5 2.5-3M3.5 11.5l1.5 1.5 2.5-3M10 5.5h6.5M10 11.5h6.5M10 16h4"/>',
  apps: '<circle cx="10" cy="10" r="7"/><path d="M3 10h14M10 3c2 2.2 2 11.8 0 14M10 3c-2 2.2-2 11.8 0 14"/>',
  today: '<path d="M3 10a7 7 0 1 0 14 0 7 7 0 0 0-14 0z"/><path d="M10 6v4l2.5 2"/>',
  week: '<rect x="3" y="4" width="14" height="13" rx="2"/><path d="M3 8h14M7 2.5v3M13 2.5v3"/>',
  activity: '<path d="M3 5h14M3 10h10M3 15h7"/>',
  sessions: '<circle cx="10" cy="11" r="6.5"/><path d="M10 8v3l2 1.5M8 2.5h4"/>',
  reports: '<path d="M4 16V9M8.5 16V4M13 16v-5M17 16H3"/>',
  categories: '<path d="M3.5 3.5h5v5h-5zM11.5 3.5h5v5h-5zM3.5 11.5h5v5h-5zM11.5 11.5h5v5h-5z"/>',
  settings: '<circle cx="10" cy="10" r="2.5"/><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4"/>',
  welcome: '<path d="M10 3l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L2.8 8.3l5-.7z"/>',
};
const NAV_ALL = [
  ['calendar', 'Calendar'], ['tasks', 'Tasks'], ['apps', 'Apps & Websites'], ['week', 'Week'], ['reports', 'Reports'], ['sessions', 'Focus', 'focusOnly'],
  { section: 'Manage' }, ['categories', 'Categories'], ['settings', 'Settings'],
];
const TITLES = { calendar: 'Calendar', tasks: 'Tasks', apps: 'Apps & Websites', eventlog: 'Apps & Websites', week: 'This week', sessions: 'Focus', reports: 'Reports', categories: 'Categories & rules', settings: 'Settings', welcome: 'Welcome to Morning' };
const ALIAS = { today: 'apps', activity: 'eventlog' };
const NAV_OF = { eventlog: 'apps' };

const S = {
  tab: new URLSearchParams(location.search).get('tab') || 'calendar',
  date: UI.dateStr(),
  week: UI.weekStart(UI.dateStr()),
  settings: null,
  live: null,
  activityView: 'items',
  activityQuery: '',
  sessType: 'focus',
  sessMin: null,
};
const cats = () => Object.fromEntries(S.settings.categories.map((c) => [c.key, c]));
const catName = (k) => (cats()[k] || {}).name || k;
const catColor = (k) => (cats()[k] || {}).color || '#9aa0a8';

function flash(msg) {
  const f = $('flash');
  f.textContent = msg;
  f.classList.add('show');
  clearTimeout(flash.t);
  flash.t = setTimeout(() => f.classList.remove('show'), 2200);
}

function deltaHtml(cur, prev, label) {
  if (!prev) return '';
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (!isFinite(pct)) return '';
  if (pct === 0) return `<div class="d faint">same as ${label}</div>`;
  return `<div class="d ${pct > 0 ? 'up' : 'down'}" title="vs ${label}">${pct > 0 ? '↑' : '↓'} ${Math.abs(pct)}% <span style="opacity:.7">vs ${label.replace('7-day avg', 'avg')}</span></div>`;
}
function statCard(value, label, { extra = '', icon = '' } = {}) {
  return `<div class="stat">${icon}<div><div class="v num">${value}</div><div class="l">${label}</div>${extra}</div></div>`;
}

// ---------- shell ----------
const CHEVRON = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8l4 4 4-4"/></svg>';
function sectionClosed(name) {
  try { return localStorage.getItem('nav-closed:' + name) === '1'; } catch { return false; }
}
function renderNav() {
  const NAV = NAV_ALL.filter((n) => n.section || !n[2] || !(S.settings && S.settings.silent));
  const active = NAV_OF[S.tab] || S.tab;
  let inSec = false;
  $('nav').innerHTML = NAV.map((n) => {
    if (n.section) {
      inSec = true;
      return `<div class="sec ${sectionClosed(n.section) ? 'closed' : ''}" data-sec="${n.section}">${n.section}${CHEVRON}</div>`;
    }
    return `<a data-tab="${n[0]}" class="${active === n[0] ? 'on' : ''} ${inSec ? 'in-sec' : ''}">
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICON[n[0]]}</svg>${n[1]}</a>`;
  }).join('');
}
$('nav').addEventListener('click', (e) => {
  const sec = e.target.closest('[data-sec]');
  if (sec) {
    const closed = sec.classList.toggle('closed');
    try { localStorage.setItem('nav-closed:' + sec.dataset.sec, closed ? '1' : '0'); } catch {}
    return;
  }
  const a = e.target.closest('[data-tab]');
  if (a) go(a.dataset.tab);
});
// Like macOS: the selected item dims when the window isn't in front.
window.addEventListener('blur', () => document.body.classList.add('blurred'));
window.addEventListener('focus', () => document.body.classList.remove('blurred'));

function go(tab) {
  tab = ALIAS[tab] || tab;
  S.tab = TITLES[tab] ? tab : 'calendar';
  renderNav();
  render();
}

function renderStatus() {
  const s = S.live;
  if (!s) return;
  const el = $('status');
  const sess = s.session;
  const tr = s.tracker;
  if (sess) {
    el.innerHTML = `<div class="card"><div class="row1"><span class="dot" style="background:var(--${sess.type})"></span>${sess.label}${sess.project ? ` · <span class="muted" style="font-weight:400">${esc(sess.project)}</span>` : ''}</div>
      <div class="clock num">${UI.clock(sess.remaining)}</div>
      <div style="height:5px;background:var(--border);border-radius:5px;overflow:hidden"><div style="height:100%;width:${(sess.elapsed / sess.total) * 100}%;background:var(--${sess.type})"></div></div>
      <div class="acts"><button class="btn sm" data-live="extend">+5 min</button><button class="btn sm" data-live="stop">Stop</button></div></div>`;
  } else {
    const nowLine = tr.paused ? (tr.pausedUntil ? `Until ${UI.time(tr.pausedUntil)}` : 'Not recording') : tr.onCall ? `On a call · ${esc(tr.onCall)}` : tr.idle ? 'Away (idle)' : tr.locked ? 'Screen locked' : tr.current ? `${esc(tr.current.domain || tr.current.app)}` : 'Waiting for activity…';
    const pauseIcon = tr.paused
      ? '<svg viewBox="0 0 20 20" fill="currentColor"><path d="M6.5 4.5v11l9-5.5z"/></svg>'
      : '<svg viewBox="0 0 20 20" fill="currentColor"><rect x="5.5" y="4.5" width="3" height="11" rx="1"/><rect x="11.5" y="4.5" width="3" height="11" rx="1"/></svg>';
    el.innerHTML = `${S.settings && !S.settings.silent ? `<button class="btn primary sm" style="width:100%;margin-bottom:6px" data-live="focus">Focus ${s.durations.focus}m</button>` : ''}
      <div class="mini">${tr.paused ? '<span class="dot" style="background:var(--warn)"></span>' : '<span class="pulse"></span>'}
      <span class="txt"><b>${tr.paused ? 'Paused' : 'Tracking'}</b><span class="now">${nowLine}</span></span>
      <button class="icon-btn" data-live="${tr.paused ? 'resume' : 'pause'}" data-tip="${tr.paused ? 'Resume tracking' : 'Pause tracking'}">${pauseIcon}</button></div>`;
  }
}
$('status').addEventListener('click', (e) => {
  const b = e.target.closest('[data-live]');
  if (!b) return;
  const a = b.dataset.live;
  if (a === 'focus') daybook.call('session:start', 'focus', S.live.durations.focus);
  if (a === 'stop') daybook.call('session:stop');
  if (a === 'extend') daybook.call('session:extend', 5);
  if (a === 'pause') daybook.call('tracking:pause', null);
  if (a === 'resume') daybook.call('tracking:resume');
});

function dateNav(label, kind) {
  return `<div class="datenav"><button class="btn ghost sm" data-nav="${kind}:-1">‹</button><span class="lbl">${label}</span>
    <button class="btn ghost sm" data-nav="${kind}:1">›</button></div>`;
}
$('tools').addEventListener('click', (e) => {
  const b = e.target.closest('[data-nav]');
  if (b) {
    const [kind, step] = b.dataset.nav.split(':');
    if (kind === 'day') S.date = UI.addDays(S.date, Number(step));
    if (kind === 'week') S.week = UI.addDays(S.week, 7 * Number(step));
    if (kind === 'today') { S.date = UI.dateStr(); S.week = UI.weekStart(S.date); }
    return render();
  }
  const r = e.target.closest('[data-report]');
  if (r) daybook.call('report:open', r.dataset.report, r.dataset.date);
});

let renderSeq = 0;
async function render() {
  if (S.settings) UI.setDayStart(S.settings.dayStartHour);
  const seq = ++renderSeq;
  $('title').textContent = TITLES[S.tab];
  $('subtitle').textContent = '';
  $('tools').innerHTML = '';
  const page = $('page');
  try {
    const html = await PAGES[S.tab]();
    if (seq !== renderSeq) return;
    if (html != null) page.innerHTML = html;
    if (AFTER[S.tab]) AFTER[S.tab]();
  } catch (e) {
    page.innerHTML = `<div class="banner warn">Something went wrong: ${esc(e.message)}</div>`;
  }
}

// ---------- pages ----------
const PAGES = {};
const AFTER = {};

PAGES.apps = async () => {
  const isToday = S.date === UI.dateStr();
  $('subtitle').textContent = UI.niceDate(S.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('tools').innerHTML = `${!isToday ? '<button class="btn sm" data-nav="today:0">Today</button>' : ''}
    ${dateNav(isToday ? 'Today' : UI.niceDate(S.date, { weekday: 'short', day: 'numeric', month: 'short' }), 'day')}`;
  const [d, prev] = await Promise.all([daybook.call('day', S.date), daybook.call('days', UI.addDays(S.date, -7), 7)]);
  const prevActive = prev.filter((x) => x.total > 0);
  const avg = (k) => (prevActive.length ? prevActive.reduce((a, b) => a + b[k], 0) / prevActive.length : 0);
  let html = subTabs('apps');
  if (S.live && !S.live.tracker.accessibility && S.settings.trackTitles) {
    html += `<div class="banner warn"><div class="grow"><b>Window titles are off.</b> <span class="muted">Morning can see which app you use, but needs Accessibility permission to see document and tab names.</span></div>
      <button class="btn primary sm" data-act="perm-ax">Allow access</button></div>`;
  }
  const goal = d.goalFocus;
  html += `<div class="stats">
    ${statCard(dur(d.total), 'Work time', { extra: deltaHtml(d.total, avg('total'), '7-day avg') + (d.personal >= 60 ? `<div class="faint small">+ ${dur(d.personal)} personal</div>` : '') })}
    ${statCard(dur(d.focus), goal ? `Focus · goal ${dur(goal)}` : 'Focus time', { icon: goal ? UI.ring(d.focus, goal, { size: 40 }) : '', extra: deltaHtml(d.focus, avg('focus'), '7-day avg') })}
    ${statCard(d.focusPercent + '%', 'Focus score')}
    ${statCard(dur(d.distracting), 'Distracting')}
    ${statCard(d.longestFocus ? dur(d.longestFocus) : '—', 'Longest focus stretch')}
  </div>`;
  if (!d.total) {
    html += `<div class="card"><div class="empty">${isToday ? 'Nothing tracked yet today. Keep Morning running — your day will fill in here automatically.' : 'No activity recorded on this day.'}</div></div>`;
    return html;
  }
  const from = Math.floor(d.first / 3600) * 3600;
  const to = Math.max(from + 3600 * 4, Math.ceil(d.last / 3600) * 3600);
  const blocks = d.timeline.map((b) => ({ ...b, color: catColor(b.category), label: `<b>${esc(catName(b.category))}</b><br>${UI.time(b.start)} – ${UI.time(b.end)} · ${dur(b.end - b.start, { seconds: true })}` }));
  const sessLabels = d.sessions.map((s) => ({ ...s, label: `<b>${s.type[0].toUpperCase() + s.type.slice(1)} session</b>${s.project ? ' · ' + esc(s.project) : ''}<br>${UI.time(s.start)} · ${dur(s.duration)} · ${s.focusPercent}% focused` }));
  html += `<div class="card"><h3>Timeline <span class="right muted small">${UI.time(d.first)} – ${UI.time(d.last)}</span></h3>
    ${UI.timeline(blocks, from, to, { sessions: sessLabels })}</div>`;

  const catItems = d.byCategory.map((c) => ({ label: catName(c.name), value: c.seconds, color: catColor(c.name) }));
  const hStart = Math.max(0, Math.min(8, Math.floor((d.first - d.from) / 3600)));
  const hEnd = Math.min(24, Math.max(18, Math.ceil((d.last - d.from) / 3600)));
  const curHour = isToday ? Math.floor((Date.now() / 1000 - d.from) / 3600) - hStart : -1;
  const cols = d.hourly.slice(hStart, hEnd).map((h, i) => {
    const hr = new Date((d.from + (hStart + i) * 3600) * 1000);
    const lbl = hr.toLocaleTimeString([], { hour: 'numeric' });
    return { label: lbl, short: (hStart + i) % 2 ? '' : lbl.replace(' ', '').toLowerCase(), segments: [
      { value: h.productive, color: 'var(--productive)', label: 'Focus' },
      { value: h.neutral, color: 'var(--neutral)', label: 'Neutral' },
      { value: h.distracting, color: 'var(--distracting)', label: 'Distracting' }] };
  });
  html += `<div class="grid g2">
    <div class="card"><h3>Categories <span class="right muted small">${dur(d.total + (d.personal || 0))} tracked</span></h3>
      <div class="stackbar" style="margin:0 0 18px">${catItems.map((c) => `<i style="width:${(c.value / (d.total + (d.personal || 0) || 1)) * 100}%;background:${c.color}" data-tip="${esc(c.label)} · ${dur(c.value)}"></i>`).join('')}</div>
      ${UI.barList(catItems.slice(0, 8), d.total + (d.personal || 0))}</div>
    <div class="card"><h3>By hour</h3>${UI.stackedBars(cols, { height: 210, unit: 900, yLabel: (v) => `${Math.round(v / 60)}m`, highlight: curHour })}
      <div class="legend"><span><i class="dot" style="background:var(--productive)"></i>Focus</span><span><i class="dot" style="background:var(--neutral)"></i>Neutral</span><span><i class="dot" style="background:var(--distracting)"></i>Distracting</span></div></div>
  </div>`;
  html += `<div class="grid g2">
    <div class="card"><h3>Top apps</h3>${UI.barList(d.topApps.slice(0, 8).map((a) => ({ label: a.name, value: a.seconds, color: catColor(a.category), icon: UI.avatar(a.name, catColor(a.category), { app: a.name }), tip: esc(catName(a.category)) })), d.total)}</div>
    <div class="card"><h3>Top websites</h3>${d.topDomains.length ? UI.barList(d.topDomains.slice(0, 8).map((a) => ({ label: a.name, value: a.seconds, color: catColor(a.category), icon: UI.avatar(a.name, catColor(a.category)), tip: esc(catName(a.category)) })), d.total) : '<div class="empty">No websites yet. If you use a browser, allow Morning to read tab addresses when macOS asks.</div>'}</div>
  </div>`;
  if (d.sessions.length) html += `<div class="card"><h3>Sessions</h3>${sessionRows(d.sessions)}</div>`;
  return html;
};

function sessionRows(list, withDate) {
  return `<div class="list">${list.map((s) => `<div class="sess">
    <span class="dot" style="background:var(--${s.type})"></span>
    <div style="min-width:0"><div class="main-t">${s.type[0].toUpperCase() + s.type.slice(1)}${s.project ? ` · ${esc(s.project)}` : ''}</div>
      <div class="faint small">${withDate ? UI.niceDate(UI.dateStr(new Date(s.start * 1000)), { weekday: 'short', day: 'numeric', month: 'short' }) + ' · ' : ''}${UI.time(s.start)}${s.end ? ' – ' + UI.time(s.end) : ' · in progress'}
      ${s.topCategories.length ? ' · ' + s.topCategories.map((c) => esc(catName(c.name))).join(', ') : ''}</div></div>
    ${s.type === 'focus' ? `<div class="bar" data-tip="${s.focusPercent}% of this session was focused work"><i style="width:${s.focusPercent}%"></i></div><span class="small muted num">${s.focusPercent}%</span>` : '<span></span><span></span>'}
    <span class="dur">${dur(s.duration)}</span></div>`).join('')}</div>`;
}

PAGES.week = async () => {
  const thisWeek = UI.weekStart(UI.dateStr());
  const end = UI.addDays(S.week, 6);
  $('title').textContent = S.week === thisWeek ? 'This week' : 'Week';
  $('subtitle').textContent = `${UI.niceDate(S.week, { day: 'numeric', month: 'short' })} – ${UI.niceDate(end, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  $('tools').innerHTML = `${S.week !== thisWeek ? '<button class="btn sm" data-nav="today:0">This week</button>' : ''}
    ${dateNav(`${UI.niceDate(S.week, { day: 'numeric', month: 'short' })} – ${UI.niceDate(end, { day: 'numeric', month: 'short' })}`, 'week')}
    <button class="btn sm" data-report="weekly" data-date="${S.week}">Summary</button>`;
  const [w, p] = await Promise.all([daybook.call('week', S.week), daybook.call('week', UI.addDays(S.week, -7))]);
  let html = `<div class="stats">
    ${statCard(dur(w.total), 'Work time', { extra: deltaHtml(w.total, p.total, 'last week') })}
    ${statCard(dur(w.focus), 'Focus time', { extra: deltaHtml(w.focus, p.focus, 'last week') })}
    ${statCard(w.focusPercent + '%', 'Focus score')}
    ${statCard(dur(w.avgPerActiveDay), 'Average per day')}
    ${statCard(w.focusSessions, 'Focus sessions')}
  </div>`;
  const topCats = w.byCategory.slice(0, 7).map((c) => c.name);
  const todayIdx = w.days.findIndex((d) => d.date === UI.dateStr());
  const cols = w.days.map((d) => {
    const segs = topCats.map((k) => ({ value: d.byCategory[k] || 0, color: catColor(k), label: catName(k) }));
    const other = Object.entries(d.byCategory).filter(([k]) => !topCats.includes(k)).reduce((a, [, v]) => a + v, 0);
    segs.push({ value: other, color: 'var(--neutral)', label: 'Other' });
    return { label: UI.niceDate(d.date, { weekday: 'long', day: 'numeric', month: 'short' }), short: UI.niceDate(d.date, { weekday: 'short', day: 'numeric' }), segments: segs };
  });
  html += `<div class="card"><h3>Day by day</h3>${UI.stackedBars(cols, { height: 240, highlight: todayIdx })}
    <div class="legend">${topCats.map((k) => `<span><i class="dot" style="background:${catColor(k)}"></i>${esc(catName(k))}</span>`).join('')}<span><i class="dot" style="background:var(--neutral)"></i>Other</span></div></div>`;
  const focusCols = w.days.map((d) => ({ label: UI.niceDate(d.date, { weekday: 'long' }), short: UI.niceDate(d.date, { weekday: 'short' }), segments: [{ value: d.focus, color: 'var(--productive)', label: 'Focus' }] }));
  html += `<div class="grid g-side">
    <div class="card"><h3>Categories</h3>${UI.barList(w.byCategory.slice(0, 10).map((c) => ({ label: catName(c.name), value: c.seconds, color: catColor(c.name) })), w.total)}</div>
    <div class="card"><h3>Focus per day <span class="right small muted">goal ${dur(S.settings.goals.dailyFocusHours * 3600)}</span></h3>${UI.stackedBars(focusCols, { height: 200, highlight: todayIdx })}</div>
  </div>
  <div class="grid g2">
    <div class="card"><h3>Top apps</h3>${UI.barList(w.topApps.slice(0, 10).map((a) => ({ label: a.name, value: a.seconds, color: catColor(a.category), icon: UI.avatar(a.name, catColor(a.category), { app: a.name }) })), w.total)}</div>
    <div class="card"><h3>Top websites</h3>${UI.barList(w.topDomains.slice(0, 10).map((a) => ({ label: a.name, value: a.seconds, color: catColor(a.category), icon: UI.avatar(a.name, catColor(a.category)) })), w.total)}</div>
  </div>`;
  return html;
};

function subTabs(on) {
  return `<div class="seg" style="margin-bottom:2px"><button data-goto="apps" class="${on === 'apps' ? 'on' : ''}">Overview</button><button data-goto="eventlog" class="${on === 'eventlog' ? 'on' : ''}">Event log</button></div>`;
}

PAGES.eventlog = async () => {
  const isToday = S.date === UI.dateStr();
  if (S._evDate !== S.date) { S.evAll = false; S._evDate = S.date; } // "Show all" is per day
  $('subtitle').textContent = UI.niceDate(S.date, { weekday: 'long', day: 'numeric', month: 'long' }) + ' · click a category to change it';
  if (S.activityView === 'items' && !S._evViewSet) { S.activityView = 'timeline'; S._evViewSet = true; }
  $('tools').innerHTML = `${!isToday ? '<button class="btn sm" data-nav="today:0">Today</button>' : ''}
    ${dateNav(isToday ? 'Today' : UI.niceDate(S.date, { weekday: 'short', day: 'numeric', month: 'short' }), 'day')}`;
  const [d, events] = await Promise.all([daybook.call('day', S.date), daybook.call('events', S.date)]);
  S._activity = { d, events };
  return `${subTabs('eventlog')}<div style="display:flex;gap:10px;align-items:center">
      <div class="seg" id="aview"><button data-v="timeline" class="${S.activityView === 'timeline' ? 'on' : ''}">In order</button><button data-v="items" class="${S.activityView === 'items' ? 'on' : ''}">Grouped</button></div>
      <input class="input" id="aq" placeholder="Search apps, sites, titles…" style="width:280px" value="${esc(S.activityQuery)}">
      <span class="muted small" style="margin-left:auto">${dur(d.total)} work</span></div>
    <div class="card" style="padding:6px 14px"><div id="alist"></div></div>`;
};
AFTER.eventlog = () => {
  const draw = () => {
    const q = S.activityQuery.toLowerCase();
    const { d, events } = S._activity;
    const match = (x) => !q || [x.app, x.title, x.domain, catName(x.category)].some((v) => (v || '').toLowerCase().includes(q));
    const rows = S.activityView === 'items' ? d.topTitles.filter(match) : events.filter(match);
    // Busy days have thousands of switches: show 400 at first, the rest on request.
    const shown = S.evAll ? rows : rows.slice(0, 400);
    $('alist').innerHTML = rows.length ? `<div class="list">${shown.map((x, i) => `
      <div class="item">${UI.avatar(x.domain || x.app, catColor(x.category), { app: x.app, domain: x.domain, url: x.url })}
        <div style="min-width:0"><div class="main-t" title="${esc(x.title || '')}">${esc(x.name || x.title || x.domain || x.app)}</div>
        <div class="sub-t">${S.activityView === 'timeline' ? UI.time(x.start) + ' – ' + UI.time(x.end) + ' · ' : ''}${esc(x.app)}${x.domain ? ' · ' + esc(x.domain) : ''}</div></div>
        <span class="pill" data-recat="${i}"><span class="dot" style="background:${catColor(x.category)}"></span>${esc(catName(x.category))}</span>
        <span class="dur">${dur((x.seconds ?? x.end - x.start), { seconds: true })}</span></div>`).join('')}</div>${rows.length > shown.length ? `<div class="empty small" style="padding:14px">Showing the latest ${shown.length} of ${rows.length.toLocaleString()}. <button class="btn sm" id="evall">Show all</button></div>` : ''}` : '<div class="empty">No matching activity.</div>';
    const more = $('evall');
    if (more) more.onclick = () => { S.evAll = true; draw(); };
    S._rows = rows;
  };
  draw();
  $('aq').addEventListener('input', (e) => { S.activityQuery = e.target.value; draw(); });
  $('aview').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    S.activityView = b.dataset.v;
    $('aview').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    draw();
  });
  $('alist').addEventListener('click', (e) => {
    const p = e.target.closest('[data-recat]');
    if (p) recatPopover(p, S._rows[Number(p.dataset.recat)]);
  });
};

function closePop() {
  document.querySelectorAll('.pop').forEach((p) => p.remove());
}
function recatPopover(anchor, row) {
  closePop();
  const pop = document.createElement('div');
  pop.className = 'pop';
  const titleWord = (row.title || '').split(/\s[-–—|·]\s/)[0].slice(0, 40);
  pop.innerHTML = `<div class="opts">${S.settings.categories.map((c) => `<div class="opt ${c.key === row.category ? 'cur' : ''}" data-cat="${c.key}"><span class="dot" style="background:${c.color}"></span>${esc(c.name)}</div>`).join('')}</div>
    <div class="scope">Apply to:
      ${row.domain ? `<label><input type="radio" name="sc" value="domain" checked> Everything on <b>${esc(row.domain)}</b></label>` : ''}
      <label><input type="radio" name="sc" value="app" ${row.domain ? '' : 'checked'}> Everything in <b>${esc(row.app)}</b></label>
      ${row.title ? `<label><input type="radio" name="sc" value="title"> Titles containing <input class="input" id="tword" value="${esc(titleWord)}" style="height:24px;flex:1"></label>` : ''}
    </div>`;
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.min(innerWidth - 300, r.left - 120) + 'px';
  pop.style.top = (r.bottom + 6 + 360 > innerHeight ? Math.max(10, r.top - 370) : r.bottom + 6) + 'px';
  pop.addEventListener('click', async (e) => {
    const o = e.target.closest('[data-cat]');
    if (!o) return;
    const sc = pop.querySelector('input[name=sc]:checked').value;
    const pattern = sc === 'domain' ? row.domain : sc === 'app' ? row.app : pop.querySelector('#tword').value.trim();
    if (!pattern) return;
    closePop();
    const n = await daybook.call('rules:add', { match: sc, pattern, category: o.dataset.cat }, true);
    S.settings = await daybook.call('settings:get');
    flash(`Saved. ${n} past ${n === 1 ? 'entry' : 'entries'} updated.`);
    render();
  });
  setTimeout(() => document.addEventListener('mousedown', function h(e) {
    if (!pop.contains(e.target)) { closePop(); document.removeEventListener('mousedown', h); }
  }), 0);
}

PAGES.sessions = async () => {
  $('subtitle').textContent = 'Timed focus, break and meeting blocks';
  const start = UI.addDays(UI.dateStr(), -29);
  const r = await daybook.call('range', start, 30);
  const list = r.sessions.slice().reverse();
  const focusList = r.sessions.filter((s) => s.type === 'focus');
  const focusSecs = focusList.reduce((a, b) => a + b.duration, 0);
  const avgPct = focusList.length ? Math.round(focusList.reduce((a, b) => a + b.focusPercent, 0) / focusList.length) : 0;
  return `<div class="grid g-side" style="align-items:start">
    <div class="card"><h3>Last 30 days</h3>
      <div class="stats" style="margin-bottom:14px">${statCard(focusList.length, 'Focus sessions')}${statCard(dur(focusSecs), 'In focus sessions')}${statCard(avgPct + '%', 'Avg. focused')}</div>
      ${list.length ? sessionRows(list, true) : '<div class="empty">No sessions yet. Start one on the right, from the menu bar, or with the shortcut.</div>'}</div>
    <div class="card startcard" id="startcard"></div></div>`;
};
AFTER.sessions = () => drawStartCard();
function drawStartCard() {
  const el = $('startcard');
  if (!el) return;
  const T = { focus: [15, 25, 45, 50, 60, 90, 120], break: [5, 10, 15, 30, 60], meeting: [15, 30, 45, 60, 90] };
  if (S.sessMin == null) S.sessMin = S.settings.durations[S.sessType];
  const label = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m`);
  const live = S.live && S.live.session;
  el.innerHTML = `<h3>Start a session ${live ? '<span class="right small muted">replaces the current one</span>' : ''}</h3>
    <div class="types">${['focus', 'break', 'meeting'].map((t) => `<button class="type ${S.sessType === t ? 'on' : ''}" style="--c:var(--${t})" data-st="${t}"><b><span class="dot" style="background:var(--${t})"></span>${t[0].toUpperCase() + t.slice(1)}</b></button>`).join('')}</div>
    <div class="durs">${T[S.sessType].map((m) => `<button class="chip ${m === S.sessMin ? 'on' : ''}" data-sm="${m}">${label(m)}</button>`).join('')}</div>
    ${S.sessType !== 'break' ? '<input class="input" id="sproj" placeholder="What are you working on? (optional)" style="width:100%;margin-bottom:12px">' : ''}
    <button class="btn primary" style="width:100%;height:36px" id="sgo">Start ${S.sessType} · ${label(S.sessMin)}</button>
    <p class="faint small" style="margin:10px 0 0">Tip: press <span class="code">${esc(prettyAcc(S.settings.shortcut))}</span> anywhere to start one.</p>`;
  el.onclick = (e) => {
    const t = e.target.closest('[data-st]');
    if (t) { S.sessType = t.dataset.st; S.sessMin = S.settings.durations[S.sessType]; return drawStartCard(); }
    const m = e.target.closest('[data-sm]');
    if (m) { S.sessMin = Number(m.dataset.sm); return drawStartCard(); }
    if (e.target.id === 'sgo') {
      const p = $('sproj');
      daybook.call('session:start', S.sessType, S.sessMin, p && p.value.trim() ? p.value.trim() : null);
      flash(`${S.sessType[0].toUpperCase() + S.sessType.slice(1)} started`);
      setTimeout(render, 400);
    }
  };
}
function prettyAcc(a) {
  return (a || '').replace('CommandOrControl', '⌘').replace('Command', '⌘').replace('Shift', '⇧').replace('Alt', '⌥').replace('Option', '⌥').replace('Control', '⌃').replace(/\+/g, '');
}

PAGES.reports = async () => {
  $('subtitle').textContent = 'Daily and weekly summaries — in the app and by email';
  const s = S.settings;
  const start = UI.addDays(UI.dateStr(), -29);
  const days = await daybook.call('days', start, 30);
  const cols = days.map((d) => ({ label: UI.niceDate(d.date, { weekday: 'short', day: 'numeric', month: 'short' }), short: UI.parseDate(d.date).getDate() % 5 === 1 ? UI.niceDate(d.date, { day: 'numeric', month: 'short' }) : '',
    segments: [{ value: d.focus, color: 'var(--productive)', label: 'Focus' }, { value: d.total - d.focus - d.distracting, color: 'var(--neutral)', label: 'Other' }, { value: d.distracting, color: 'var(--distracting)', label: 'Distracting' }] }));
  const tot = days.reduce((a, b) => a + b.total, 0);
  const foc = days.reduce((a, b) => a + b.focus, 0);
  const active = days.filter((d) => d.total > 0).length;
  const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return `<div class="grid g2">
    <div class="card"><h3>Daily summary</h3><p class="muted" style="margin-top:-6px">Pops up at <b>${esc(s.reports.dailyTime)}</b> each day${s.email.enabled && s.email.daily ? ' and is emailed to you' : ''}.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" data-rep="daily">Open today's</button><button class="btn" data-rep="daily" data-d="${UI.addDays(UI.dateStr(), -1)}">Yesterday's</button>
      <button class="btn" data-email="daily" ${s.email.enabled ? '' : 'disabled title="Set up email in Settings first"'}>Email today's now</button></div></div>
    <div class="card"><h3>Weekly summary</h3><p class="muted" style="margin-top:-6px">Pops up every <b>${WD[s.reports.weeklyDay]}</b> at <b>${esc(s.reports.weeklyTime)}</b>${s.email.enabled && s.email.weekly ? ' and is emailed to you' : ''}.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" data-rep="weekly">Open this week's</button><button class="btn" data-rep="weekly" data-d="${UI.addDays(UI.weekStart(UI.dateStr()), -7)}">Last week's</button>
      <button class="btn" data-email="weekly" ${s.email.enabled ? '' : 'disabled title="Set up email in Settings first"'}>Email this week's now</button></div></div>
  </div>
  ${!s.email.enabled ? '<div class="banner"><div class="grow"><b>Get these in your inbox.</b> <span class="muted">Connect Gmail in Settings to receive daily and weekly summaries by email.</span></div><button class="btn primary sm" data-goto="settings">Set up email</button></div>' : ''}
  <div class="card"><h3>Last 30 days <span class="right small muted">${dur(tot)} tracked · ${dur(foc)} focus · ${active} active days</span></h3>
    ${UI.stackedBars(cols, { height: 220, highlight: 29 })}
    <div class="legend"><span><i class="dot" style="background:var(--productive)"></i>Focus</span><span><i class="dot" style="background:var(--neutral)"></i>Other</span><span><i class="dot" style="background:var(--distracting)"></i>Distracting</span></div></div>`;
};
AFTER.reports = () => {
  $('page').onclick = async (e) => {
    const r = e.target.closest('[data-rep]');
    if (r) return daybook.call('report:open', r.dataset.rep, r.dataset.d);
    const g = e.target.closest('[data-goto]');
    if (g) return go(g.dataset.goto);
    const m = e.target.closest('[data-email]');
    if (m) {
      m.disabled = true;
      const old = m.textContent;
      m.textContent = 'Sending…';
      try {
        await daybook.call('report:email', m.dataset.email);
        flash('Email sent');
      } catch (err) {
        flash('Could not send: ' + err.message.replace(/^Error invoking remote method[^:]*: (Error: )?/, ''));
      }
      m.textContent = old;
      m.disabled = false;
    }
  };
};

PAGES.categories = async () => {
  $('subtitle').textContent = 'How activities are sorted. Top-most matching rule wins; websites are checked before apps.';
  $('tools').innerHTML = `<button class="btn sm" data-cat-act="reapply">Re-apply rules to history</button><button class="btn sm" data-cat-act="reset">Reset to defaults</button>`;
  return `<div class="grid" style="grid-template-columns:minmax(0,1fr);max-width:980px">
    <div class="card"><h3>Categories <span class="right"><button class="btn sm" id="addcat">+ Add</button></span></h3>
      <p class="muted small" style="margin-top:-8px"><b>Focus</b> counts toward focus time. <b>Block</b> shows the blocker during focus sessions. <b>Private</b> hides titles and websites. <b>Work time</b> off keeps it out of your work hours (like Personal).</p>
      <div class="scroll-y" style="max-height:420px"><table class="t" id="cattable"></table></div></div>
    <div class="card"><h3>Rules <span class="right"><input class="input" id="rq" placeholder="Search rules…" style="width:180px;height:26px"></span></h3>
      <div style="display:flex;gap:6px;margin-bottom:10px">
        <select class="input" id="nr-match" style="width:120px"><option value="domain">Website</option><option value="app">App name</option><option value="title">Title has</option></select>
        <input class="input" id="nr-pattern" placeholder="e.g. figma.com" style="flex:1">
        <select class="input" id="nr-cat" style="width:170px">${S.settings.categories.map((c) => `<option value="${c.key}">${esc(c.name)}</option>`).join('')}</select>
        <button class="btn primary" id="nr-add">Add</button></div>
      <div class="scroll-y"><table class="t" id="ruletable"></table></div></div></div>`;
};
AFTER.categories = () => {
  let s = structuredClone(S.settings);
  let rq = '';
  let saveT;
  const save = (what) => {
    clearTimeout(saveT);
    saveT = setTimeout(async () => {
      S.settings = await daybook.call('settings:save', what === 'cats' ? { categories: s.categories } : { rules: s.rules });
      flash('Saved');
    }, 350);
  };
  const KIND = { productive: 'Focus', neutral: 'Neutral', distracting: 'Distracting' };
  const drawCats = () => {
    $('cattable').innerHTML = `<tr><th></th><th>Name</th><th>Type</th><th style="text-align:center">Block</th><th style="text-align:center">Private</th><th style="text-align:center" title="Off = tracked, but not counted in your work hours (like Personal)">Work time</th><th></th></tr>` +
      s.categories.map((c, i) => `<tr>
        <td><input type="color" value="${c.color}" data-ci="${i}" data-f="color" style="width:24px;height:24px;border:none;background:none;padding:0;cursor:pointer"></td>
        <td style="min-width:120px"><input class="input" value="${esc(c.name)}" data-ci="${i}" data-f="name"></td>
        <td style="width:118px"><select class="input" data-ci="${i}" data-f="kind" style="width:110px">${Object.entries(KIND).map(([k, v]) => `<option value="${k}" ${c.kind === k ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
        <td style="text-align:center"><label class="switch"><input type="checkbox" data-ci="${i}" data-f="block" ${c.block ? 'checked' : ''}><span></span></label></td>
        <td style="text-align:center"><label class="switch"><input type="checkbox" data-ci="${i}" data-f="private" ${c.private ? 'checked' : ''}><span></span></label></td>
        <td style="text-align:center"><label class="switch"><input type="checkbox" data-ci="${i}" data-f="work" ${c.offWork ? '' : 'checked'}><span></span></label></td>
        <td>${c.key === 'other' ? '' : `<button class="btn ghost sm" data-delcat="${i}" title="Delete">✕</button>`}</td></tr>`).join('');
  };
  const drawRules = () => {
    const q = rq.toLowerCase();
    const L = { domain: 'Website', app: 'App', title: 'Title has' };
    $('ruletable').innerHTML = `<tr><th style="width:74px">Match</th><th>Pattern</th><th style="width:156px">Category</th><th style="width:34px"></th></tr>` +
      s.rules.map((r, i) => ({ r, i })).filter(({ r }) => !q || r.pattern.toLowerCase().includes(q) || catName(r.category).toLowerCase().includes(q)).slice(0, 400).map(({ r, i }) => `<tr>
        <td class="muted">${L[r.match] || r.match}</td>
        <td><input class="input" value="${esc(r.pattern)}" data-ri="${i}" data-f="pattern" title="${esc(r.pattern)}"></td>
        <td><select class="input" data-ri="${i}" data-f="category" style="width:150px">${s.categories.map((c) => `<option value="${c.key}" ${c.key === r.category ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></td>
        <td><button class="btn ghost sm" data-delrule="${i}" title="Delete">✕</button></td></tr>`).join('');
  };
  drawCats();
  drawRules();
  $('cattable').addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.ci == null) return;
    const c = s.categories[Number(t.dataset.ci)];
    if (t.dataset.f === 'work') c.offWork = !t.checked;
    else c[t.dataset.f] = t.type === 'checkbox' ? t.checked : t.value;
    save('cats');
  });
  $('cattable').addEventListener('input', (e) => {
    if (e.target.type === 'color') { s.categories[Number(e.target.dataset.ci)].color = e.target.value; save('cats'); }
  });
  $('cattable').addEventListener('click', (e) => {
    const d = e.target.closest('[data-delcat]');
    if (!d) return;
    const c = s.categories[Number(d.dataset.delcat)];
    if (!confirm(`Delete "${c.name}"? Rules using it will move to Uncategorised.`)) return;
    s.categories.splice(Number(d.dataset.delcat), 1);
    s.rules.forEach((r) => { if (r.category === c.key) r.category = 'other'; });
    daybook.call('settings:save', { categories: s.categories, rules: s.rules }).then((x) => { S.settings = x; render(); });
  });
  $('addcat').onclick = () => {
    const name = prompt('Name of the new category');
    if (!name) return;
    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') + '_' + Date.now().toString(36).slice(-3);
    s.categories.splice(s.categories.length - 1, 0, { key, name, color: UI.hashColor(name), kind: 'productive' });
    daybook.call('settings:save', { categories: s.categories }).then((x) => { S.settings = x; render(); });
  };
  $('ruletable').addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.ri == null) return;
    s.rules[Number(t.dataset.ri)][t.dataset.f] = t.value.trim();
    save('rules');
  });
  $('ruletable').addEventListener('click', (e) => {
    const d = e.target.closest('[data-delrule]');
    if (!d) return;
    s.rules.splice(Number(d.dataset.delrule), 1);
    drawRules();
    save('rules');
  });
  $('rq').addEventListener('input', (e) => { rq = e.target.value; drawRules(); });
  $('nr-add').onclick = async () => {
    const pattern = $('nr-pattern').value.trim();
    if (!pattern) return $('nr-pattern').focus();
    const n = await daybook.call('rules:add', { match: $('nr-match').value, pattern, category: $('nr-cat').value }, true);
    S.settings = await daybook.call('settings:get');
    flash(`Rule added. ${n} past ${n === 1 ? 'entry' : 'entries'} updated.`);
    render();
  };
  $('tools').onclick = async (e) => {
    const b = e.target.closest('[data-cat-act]');
    if (!b) return;
    if (b.dataset.catAct === 'reset' && !confirm('Reset all categories and rules to the defaults? Your custom rules will be removed.')) return;
    const n = await daybook.call(b.dataset.catAct === 'reset' ? 'rules:reset' : 'rules:reapply');
    S.settings = await daybook.call('settings:get');
    flash(`${n} past ${n === 1 ? 'entry' : 'entries'} re-sorted`);
    render();
  };
};

// ---------- Calendar (auto-filled day timeline) ----------
const ZOOMS = { 5: 216, 15: 96, 30: 64, 60: 44 }; // minutes per row -> pixels per hour
PAGES.calendar = async () => {
  const isToday = S.date === UI.dateStr();
  const nm = S.settings.profile && S.settings.profile.name;
  const hr = new Date().getHours();
  $('title').textContent = isToday && nm ? `Good ${hr < 12 ? 'morning' : hr < 17 ? 'afternoon' : 'evening'}, ${nm}` : 'Calendar';
  $('subtitle').textContent = UI.niceDate(S.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const zoom = S.settings.calendarZoom || 15;
  $('tools').innerHTML = `${!isToday ? '<button class="btn sm" data-nav="today:0">Today</button>' : ''}
    ${dateNav(isToday ? 'Today' : UI.niceDate(S.date, { weekday: 'short', day: 'numeric', month: 'short' }), 'day')}
    <select class="input" id="calzoom" style="height:30px;width:auto" title="Zoom">${Object.keys(ZOOMS).map((z) => `<option value="${z}" ${Number(z) === zoom ? 'selected' : ''}>${z} min</option>`).join('')}</select>`;
  const c = await daybook.call('calendar', S.date);
  S._cal = c;
  S.calSel = null;
  return `<div class="cal">
    <div class="cal-main">
      <div class="cal-head"><div class="gut"></div>
        <div class="col-h" data-col="0">Apps</div><div class="col-h" data-col="1">Time entries</div><div class="col-h" data-col="2">Categories</div><div class="col-h" data-col="3">Calls</div><div class="col-h" data-col="4">Plan</div><div class="col-h" data-col="5">Agents</div></div>
      <div class="cal-scroll" id="calscroll"><div class="cal-grid" id="calgrid"></div></div>
    </div>
    <aside class="cal-side" id="calside"></aside>
  </div>`;
};
AFTER.calendar = () => {
  const c = S._cal;
  const zoom = S.settings.calendarZoom || 15;
  const pph = ZOOMS[zoom] || 96;
  const grid = $('calgrid');
  const H = 24 * pph;
  const y = (t) => ((t - c.from) / 3600) * pph;
  const hgt = (a, b) => Math.max(3, ((b - a) / 3600) * pph - 1);
  let html = `<div class="gut">`;
  for (let h = 0; h < 24; h++) {
    const d = new Date((c.from + h * 3600) * 1000);
    html += `<span style="top:${h * pph}px">${h ? d.toLocaleTimeString([], { hour: 'numeric' }) : ''}</span>`;
  }
  html += `</div><div class="lines" style="height:${H}px">`;
  const rows = 60 / zoom;
  for (let h = 0; h < 24; h++) for (let r = 0; r < rows; r++) html += `<i class="${r ? 'minor' : ''}" style="top:${h * pph + (r * pph) / rows}px"></i>`;
  html += `</div>`;
  // Each block always carries its name and time; CSS hides what doesn't fit and shows it
  // again when the block is hovered and expands (Rize-style).
  const size = (h) => (h < 16 ? 'h-xs' : h < 34 ? 'h-s' : '');
  const span = (b) => `${UI.time(b.start)} – ${UI.time(b.end)}`;
  const short = (sec) => (sec < 60 ? '<1m' : dur(sec));
  // Whole description lines that fit between the title and the time, so a line is never cut in half.
  // 44 = padding, borders, title and time lines, gaps and a little room at the bottom (measured); 15.5 = one 11.5px line.
  const descLines = (h) => Math.max(0, Math.min(3, Math.floor((h - 44) / 15.5)));
  // Apps column
  html += `<div class="ccol" data-col="0" style="height:${H}px">` + c.apps.map((b, i) => {
    const h = hgt(b.start, b.end);
    return `<div class="blk app ${size(h)}" data-kind="apps" data-i="${i}" style="top:${y(b.start)}px;height:${h}px;--h:${h}px;--c:${catColor(b.category)}">
      <div class="l1"><b>${esc(b.name)}</b> <span>· ${short(b.seconds)}</span></div><div class="t">${span(b)}</div></div>`;
  }).join('') + `</div>`;
  // Time entries column
  html += `<div class="ccol entries" data-col="1" style="height:${H}px">` + c.entries.map((e, i) => {
    const h = hgt(e.start, e.end);
    return `<div class="blk entry ${size(h)} ${h < 20 ? 'tiny' : ''}" data-entry="${i}" data-kind="entries" data-i="${i}" style="top:${y(e.start)}px;height:${h}px;--h:${h}px;--c:${catColor(e.category)}">
      <div class="l1"><b>${esc(e.title)}${e.edited ? ' <span class="faint">✎</span>' : ''}</b></div>
      ${e.text && h >= 34 ? `<div class="d${descLines(h) ? '' : ' off'}" style="-webkit-line-clamp:${descLines(h) || 3}">${esc(e.text)}</div>` : ''}
      <div class="t">${span(e)} · ${dur(e.active)}</div></div>`;
  }).join('') + `</div>`;
  // Categories column
  html += `<div class="ccol" data-col="2" style="height:${H}px">` + c.categories.map((b, i) => {
    const h = hgt(b.start, b.end);
    return `<div class="blk cat ${size(h)}" data-kind="categories" data-i="${i}" style="top:${y(b.start)}px;height:${h}px;--h:${h}px;--c:${catColor(b.category)}">
      <div class="l1"><b>${esc(catName(b.category))}</b> <span>· ${short(b.seconds)}</span></div><div class="t">${span(b)}</div></div>`;
  }).join('') + `</div>`;
  // Calls column
  html += `<div class="ccol" data-col="3" style="height:${H}px">` + c.calls.map((b, i) => {
    const h = Math.max(18, hgt(b.start, b.end));
    return `<div class="blk call ${size(h)}" data-kind="calls" data-i="${i}" style="top:${y(b.start)}px;height:${h}px;--h:${h}px">
      <div class="l1"><b>${esc(b.app)}</b> <span>· ${short(b.seconds)}</span></div><div class="t">${esc(b.title)}</div></div>`;
  }).join('') + `</div>`;
  // Plan column: time set aside for tasks (Tasks page). Click to edit there.
  html += `<div class="ccol" data-col="4" style="height:${H}px">` + (c.plan || []).map((b, i) => {
    const h = hgt(b.start, b.end);
    return `<div class="blk plan ${size(h)} ${b.status === 'done' ? 'done' : ''}" data-kind="plan" data-i="${i}" data-plan="1" style="top:${y(b.start)}px;height:${h}px;--h:${h}px">
      <div class="l1"><b>${esc(b.title)}</b></div><div class="t">${span(b)}</div></div>`;
  }).join('') + `</div>`;
  // Agents column: when your AI agents (Claude Code, Codex) were working. Overlapping
  // sessions sit side by side.
  html += `<div class="ccol" data-col="5" style="height:${H}px">` + (c.agents || []).map((b, i) => {
    const h = hgt(b.start, b.end);
    const w = `calc((100% - 10px) / ${b.lanes || 1})`;
    return `<div class="blk agent ${size(h)}" data-kind="agents" data-i="${i}" style="top:${y(b.start)}px;height:${h}px;--h:${h}px;left:calc(5px + ${w} * ${b.lane || 0});right:auto;width:calc(${w} - 3px)">
      <div class="l1"><b>${esc(b.project)}</b></div><div class="t">${esc(b.title)}</div></div>`;
  }).join('') + `</div>`;
  html += `<div class="hovline" id="hovline"><span></span></div>`;
  if (c.date === UI.dateStr()) html += `<div class="nowline" style="top:${y(Math.floor(Date.now() / 1000))}px"><span>${UI.time(Math.floor(Date.now() / 1000))}</span></div>`;
  grid.style.height = H + 'px';
  grid.innerHTML = html;
  // Scroll to the start of the day's activity (or a couple of hours before now).
  const focusT = c.first ? c.first - 1800 : c.date === UI.dateStr() ? Date.now() / 1000 - 3 * 3600 : c.from + 8 * 3600;
  // Refreshing the same day keeps your scroll position; a new day starts at its first activity.
  $('calscroll').scrollTop = S.calScroll && S.calScroll.date === c.date ? S.calScroll.top : Math.max(0, y(focusT));
  S.calScroll = { date: c.date, top: $('calscroll').scrollTop };
  drawCalSide();
  grid.onclick = (e) => {
    if (e.target.closest('[data-plan]')) { hideCalPop(); return go('tasks'); }
    const b = e.target.closest('[data-entry]');
    if (!b) return;
    S.calSel = Number(b.dataset.entry);
    grid.querySelectorAll('.entry').forEach((x) => x.classList.toggle('sel', x === b));
    drawCalSide();
  };
  calHover(grid, y, pph);
  $('calzoom').onchange = async (e) => {
    S.settings = await daybook.call('settings:save', { calendarZoom: Number(e.target.value) });
    render();
  };
};

// Rize-style hover: the column under the mouse lights up, a time marker follows the mouse
// in the hour gutter, and hovering a block expands it and opens a "what's inside" popover.
function calHover(grid, y, pph) {
  const c = S._cal;
  const line = $('hovline');
  const heads = document.querySelectorAll('.cal-head [data-col]');
  let col = null;
  const setCol = (n) => {
    if (n === col) return;
    col = n;
    grid.querySelectorAll('.ccol').forEach((x) => x.classList.toggle('hov', x.dataset.col === n));
    heads.forEach((x) => x.classList.toggle('hov', x.dataset.col === n));
  };
  grid.onmousemove = (e) => {
    // Heading for the open card through empty space between the block and the card: keep it open.
    const pop = $('calpop');
    if (pop && calHover.cur && !e.target.closest('.blk[data-kind]')) {
      const br = calHover.cur.getBoundingClientRect();
      const pr = pop.getBoundingClientRect();
      const inX = pop.classList.contains('beak-l') ? e.clientX >= br.left && e.clientX <= pr.left : e.clientX <= br.right && e.clientX >= pr.right;
      if (inX && e.clientY >= pr.top && e.clientY <= pr.bottom) {
        clearTimeout(calHover.t);
        calHover.t = setTimeout(hideCalPop, 450);
      }
    }
    const cc = e.target.closest('.ccol');
    setCol(cc ? cc.dataset.col : null);
    if (!cc) return (line.style.display = 'none');
    const gr = grid.getBoundingClientRect();
    const top = e.clientY - gr.top;
    const t = c.from + Math.round(((top / pph) * 3600) / 60) * 60;
    const cr = cc.getBoundingClientRect();
    line.style.display = 'block';
    line.style.top = top + 'px';
    line.style.width = cr.right - gr.left - 64 + 'px';
    line.firstChild.textContent = UI.time(t);
  };
  const intoPop = (t) => !!(t && t.closest && t.closest('#calpop'));
  grid.onmouseleave = (e) => {
    setCol(null);
    line.style.display = 'none';
    if (!intoPop(e.relatedTarget)) hideCalPopSoon();
  };
  const open = (b) => {
    hideCalPop();
    calHover.cur = b;
    b.classList.add('lift');
    showCalPop(b, c[b.dataset.kind][Number(b.dataset.i)], b.dataset.kind);
  };
  grid.onmouseover = (e) => {
    const b = e.target.closest('.blk[data-kind]');
    if (!b) return;
    clearTimeout(calHover.t);
    if (b === calHover.cur) return;
    // While a card is open, wait a moment before switching: the mouse may just be
    // crossing other blocks on its way to the card.
    if (calHover.cur) calHover.t = setTimeout(() => open(b), CARD_DELAY);
    else open(b);
  };
  grid.onmouseout = (e) => {
    const b = e.target.closest('.blk[data-kind]');
    if (b && !b.contains(e.relatedTarget) && !intoPop(e.relatedTarget)) hideCalPopSoon();
  };
  $('calscroll').onscroll = (e) => {
    hideCalPop();
    S.calScroll = { date: c.date, top: e.target.scrollTop };
  };
}
// "https://www.linkedin.com/in/joseph-healy/" -> "linkedin.com/in/joseph-healy";
// long document ids (Google Sheets etc.) are shortened to "…".
// Random document ids ("1XNdH8ufRXdi5ZF5lk1t-uSW...", "6b040a69bd7586001cb0d71d") - not names like "brian-goodpasture-290a7411".
const isIdCode = (seg) => /^[\w-]{20,}$/.test(seg) && ((/[A-Z]/.test(seg) && /[a-z]/.test(seg) && /\d/.test(seg)) || /^[0-9a-f]{16,}$/i.test(seg));
function shortUrl(u) {
  try {
    const x = new URL(u);
    let path = x.pathname;
    try { path = decodeURIComponent(path); } catch {}
    path = path.replace(/\/$/, '').split('/').map((seg) => (isIdCode(seg) ? '…' : seg)).join('/');
    const route = /^#!?\//.test(x.hash) ? x.hash.replace(/^#!?/, '#').split('?')[0].split('/').map((seg) => (isIdCode(seg) ? '…' : seg)).join('/') : '';
    return x.hostname.replace(/^www\./, '') + path + route;
  } catch {
    return String(u);
  }
}
const CARD_DELAY = 180;
function hideCalPopSoon() {
  clearTimeout(calHover.t);
  calHover.t = setTimeout(hideCalPop, CARD_DELAY);
}
function hideCalPop() {
  clearTimeout(calHover.t);
  if (calHover.cur) calHover.cur.classList.remove('lift');
  calHover.cur = null;
  const p = $('calpop');
  if (p) p.remove();
}
function showCalPop(b, d, kind) {
  if (!d) return;
  const short = (sec) => (sec < 60 ? '<1m' : dur(sec));
  let body;
  if (kind === 'agents') {
    body = `<div class="cp-row">${UI.avatar(d.app, 'var(--lime)', { app: d.app })}<div class="cp-n"><b>${esc(d.toolName)}</b><div class="cp-s">Folder: ${esc(d.project)}</div></div><span class="cp-d">${short(d.active)}</span></div>
      <div class="cp-more" style="padding-top:2px">Working about ${dur(d.active)} in this stretch. Agent time isn't counted in your work hours.</div>`;
  } else if (kind === 'plan') {
    const left = d.end - Date.now() / 1000;
    body = `<div class="cp-more" style="padding-top:0">${d.status === 'done' ? 'Task finished' : left > 0 && d.start <= Date.now() / 1000 ? `Planned · ${dur(left)} left` : `Planned · ${dur(d.end - d.start)}`}<br>Click to change it on the Tasks page.</div>`;
  } else if (kind === 'calls') {
    body = `<div class="cp-row"><span class="cp-ic call">${UI.avatar(d.app, 'var(--pink)', { app: d.rawApp || d.app })}</span><div class="cp-n"><b>${esc(d.app)}</b><div class="cp-s">${esc(d.title)}</div></div><span class="cp-d">${short(d.seconds)}</span></div>`;
  } else {
    const ins = d.inside || { items: [], more: 0 };
    // Each app/site row lists the pages it covered; pages with a web address open in the browser.
    const page = (pg) => {
      const link = pg.url ? shortUrl(pg.url) : '';
      const name = pg.title || link;
      const inner = `<div class="cp-pn"><span>${esc(name)}</span>${link && link !== name ? `<span class="cp-u">${esc(link)}</span>` : ''}</div><span class="cp-pd">${short(pg.seconds)}</span>`;
      return pg.url ? `<a class="cp-pg" data-ext="${esc(pg.url)}" title="Open ${esc(pg.url)}">${inner}</a>` : `<div class="cp-pg">${inner}</div>`;
    };
    body = ins.items.map((it) => {
      const pages = it.pages || [];
      const plain = pages.length === 1 && !pages[0].url;
      const sub = plain ? `<div class="cp-s">${esc(pages[0].title)}</div>` : '';
      const list = !plain && pages.length ? `<div class="cp-pages">${pages.map(page).join('')}${it.morePages ? `<div class="cp-pm">+${it.morePages} more page${it.morePages > 1 ? 's' : ''}</div>` : ''}</div>` : '';
      return `<div class="cp-row">${UI.avatar(it.domain || it.name, catColor(it.category), { app: it.app, domain: it.domain, url: it.url })}<div class="cp-n"><b>${esc(it.name)}</b>${sub}</div><span class="cp-d">${short(it.seconds)}</span>${list}</div>`;
    }).join('')
      + (ins.more ? `<div class="cp-more">+${ins.more} more</div>` : '');
  }
  const head = kind === 'entries' || kind === 'plan' || kind === 'agents' ? `<div class="cp-t">${esc(d.title)}</div>` : kind === 'categories' ? `<div class="cp-t"><span class="dot" style="background:${catColor(d.category)}"></span>${esc(catName(d.category))}</div>` : '';
  const p = document.createElement('div');
  p.id = 'calpop';
  p.className = 'calpop';
  const sp = d.span || d;
  p.innerHTML = `<div class="cp-bridge"></div><div class="cp-h">${UI.time(sp.start)} – ${UI.time(sp.end)}</div>${head}<div class="cp-list">${body}</div>`;
  // The card stays open while the mouse is on it, so its links can be clicked.
  p.onmouseenter = () => clearTimeout(calHover.t);
  p.onmouseleave = (e) => {
    if (!(calHover.cur && calHover.cur.contains(e.relatedTarget))) hideCalPopSoon();
  };
  p.onclick = (e) => {
    if (e.target.closest('[data-ext]')) setTimeout(hideCalPop, 0);
  };
  document.body.appendChild(p);
  const r = b.getBoundingClientRect();
  const pw = p.offsetWidth;
  const ph = p.offsetHeight;
  const right = r.right + 12 + pw < window.innerWidth - 8;
  p.style.left = (right ? r.right + 12 : r.left - pw - 12) + 'px';
  const top = Math.min(Math.max(8, r.top - 6), window.innerHeight - ph - 8);
  p.style.top = top + 'px';
  p.classList.add(right ? 'beak-l' : 'beak-r');
  p.style.setProperty('--beak', Math.min(Math.max(14, r.top + Math.min(r.height, 40) / 2 - top), ph - 14) + 'px');
}

function drawCalSide() {
  const c = S._cal;
  const side = $('calside');
  if (!side) return;
  if (S.calSel != null && c.entries[S.calSel]) {
    const e = c.entries[S.calSel];
    side.innerHTML = `<div class="side-h"><button class="btn ghost sm" id="calback">‹ Summary</button><span class="muted small">${S.calSel + 1} of ${c.entries.length}</span></div>
      <div class="side-sec"><div class="big num">${UI.time(e.start)} – ${UI.time(e.end)}</div><div class="muted small">${dur(e.end - e.start)} · ${dur(e.active)} active</div></div>
      <div class="side-sec"><label class="muted small">What you worked on</label>
        <input class="input" id="entitle" value="${esc(e.title)}" style="width:100%;margin-top:4px">
        <p class="muted small" style="margin:8px 0 0">${esc(e.text)}</p></div>
      <div class="side-sec"><label class="muted small">Category</label><div style="margin-top:6px"><span class="pill"><span class="dot" style="background:${catColor(e.category)}"></span>${esc(catName(e.category))}</span></div></div>
      <div class="side-sec"><label class="muted small">Apps & windows in this block</label>
        <div class="list" style="margin-top:4px">${e.items.map((it, i) => `<div class="item" style="grid-template-columns:22px minmax(0,1fr) auto">
          ${UI.avatar(it.domain || it.app, catColor(it.category), { app: it.app, domain: it.domain, url: it.url })}
          <div style="min-width:0"><div class="main-t">${esc(it.title)}</div><div class="sub-t">${esc(it.app)}${it.domain ? ' · ' + esc(it.domain) : ''} · <a data-ricat="${i}">${esc(catName(it.category))}</a></div></div>
          <span class="dur">${it.seconds < 60 ? '<1m' : dur(it.seconds)}</span></div>`).join('')}</div></div>
      ${c.calls.filter((k) => k.end > e.start && k.start < e.end).map((k) => `<div class="side-sec"><span class="pill">📞 ${esc(k.app)} · ${esc(k.title)} · ${k.seconds < 60 ? '<1m' : dur(k.seconds)}</span></div>`).join('')}`;
    $('calback').onclick = () => {
      S.calSel = null;
      document.querySelectorAll('.entry.sel').forEach((x) => x.classList.remove('sel'));
      drawCalSide();
    };
    $('entitle').onchange = async (ev) => {
      await daybook.call('entry:label', e.start, e.end, ev.target.value);
      e.title = ev.target.value || e.title;
      flash('Saved');
      const blk = document.querySelector(`[data-entry="${S.calSel}"] b`);
      if (blk) blk.textContent = e.title;
    };
    side.querySelectorAll('[data-ricat]').forEach((a) => (a.onclick = () => recatPopover(a, e.items[Number(a.dataset.ricat)])));
    return;
  }
  const sm = c.summary;
  const all = sm.total + (sm.personal || 0);
  const tot = all || 1;
  side.innerHTML = `<div class="side-h"><b>Summary · ${c.date === UI.dateStr() ? 'Today' : UI.niceDate(c.date, { weekday: 'short', day: 'numeric', month: 'short' })}</b></div>
    <div class="side-sec"><div class="muted small">Work hours</div><div class="big num">${dur(sm.total)}</div>
      <div class="muted small">${dur(sm.focus)} focus · ${sm.focusPercent}% focused${sm.personal >= 60 ? ` · ${dur(sm.personal)} personal (not counted)` : ''}${c.first ? ` · ${UI.time(c.first)} – ${UI.time(c.last)}` : ''}</div>
      <div class="stackbar">${sm.byCategory.map((x) => `<i style="width:${(x.seconds / tot) * 100}%;background:${catColor(x.name)}" data-tip="${esc(catName(x.name))} · ${dur(x.seconds)}"></i>`).join('')}</div></div>
    <div class="side-sec"><div class="muted small" style="margin-bottom:8px">Categories</div>
      ${UI.barList(sm.byCategory.slice(0, 7).map((x) => ({ label: catName(x.name), value: x.seconds, color: catColor(x.name) })), all)}</div>
    <div class="side-sec"><div class="muted small" style="margin-bottom:8px">Top apps & sites</div>
      ${UI.barList(sm.topApps.slice(0, 5).map((a) => ({ label: a.name, value: a.seconds, color: catColor(a.category), icon: UI.avatar(a.name, catColor(a.category), { app: a.name }) })))}</div>
    <div class="side-sec"><div class="muted small">Calls</div><div><b>${sm.callCount}</b> call${sm.callCount === 1 ? '' : 's'} · ${dur(sm.callSeconds, { seconds: true })}</div></div>
    <p class="faint small" style="padding:0 16px">Click a time entry to see what's inside it or rename it.</p>`;
}

// ---------- settings ----------
const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
function setPath(p, v) {
  const out = {};
  const keys = p.split('.');
  let cur = out;
  keys.slice(0, -1).forEach((k) => (cur = cur[k] = {}));
  cur[keys[keys.length - 1]] = v;
  return out;
}
function tog(path, label, help) {
  return `<div class="field"><label>${label}${help ? `<span class="h">${help}</span>` : ''}</label>
    <label class="switch"><input type="checkbox" data-path="${path}" ${getPath(S.settings, path) ? 'checked' : ''}><span></span></label></div>`;
}
function num(path, label, help, { min = 0, max = 999, step = 1, suffix = '' } = {}) {
  return `<div class="field"><label>${label}${help ? `<span class="h">${help}</span>` : ''}</label>
    <span><input class="input w-s" type="number" min="${min}" max="${max}" step="${step}" data-path="${path}" data-type="number" value="${getPath(S.settings, path)}"> <span class="muted">${suffix}</span></span></div>`;
}
function txt(path, label, help, attrs = '') {
  return `<div class="field"><label>${label}${help ? `<span class="h">${help}</span>` : ''}</label>
    <input class="input w-l" data-path="${path}" value="${esc(getPath(S.settings, path) || '')}" ${attrs}></div>`;
}
function sel(path, label, opts, help) {
  const v = String(getPath(S.settings, path));
  return `<div class="field"><label>${label}${help ? `<span class="h">${help}</span>` : ''}</label>
    <select class="input" data-path="${path}" ${typeof opts[0][0] === 'number' ? 'data-type="number"' : ''}>${opts.map(([k, l]) => `<option value="${k}" ${String(k) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`;
}
function distractionSection(s) {
  const d = s.distraction || {};
  const DAYS = [[1, 'M', 'Monday'], [2, 'T', 'Tuesday'], [3, 'W', 'Wednesday'], [4, 'T', 'Thursday'], [5, 'F', 'Friday'], [6, 'S', 'Saturday'], [0, 'S', 'Sunday']];
  const on = new Set(d.days || []);
  const list = (path, label, help) => `<div class="field" style="align-items:flex-start"><label>${label}<span class="h">${help}</span></label>
    <textarea class="input w-l" rows="2" data-list="${path}" style="height:auto;padding:8px 10px;resize:vertical">${esc((getPath(s, path) || []).join(', '))}</textarea></div>`;
  return sec('Distraction check', 'A small question drops from the notch when you drift during work hours. It\'s the only pop-up Morning shows in Silent mode.', `
    ${tog('distraction.enabled', 'Ask me when I drift', 'Streaming, social, YouTube, or long stretches in email. Never during calls or breaks.')}
    <div class="field"><label>Work days</label><span class="daypick">${DAYS.map(([n, l, full]) => `<button class="${on.has(n) ? 'on' : ''}" data-day="${n}" data-days="distraction.days" aria-pressed="${on.has(n)}" aria-label="${full}">${l}</button>`).join('')}</span></div>
    <div class="field"><label>Work hours</label><span><input class="input w-s" type="time" data-path="distraction.start" value="${esc(d.start || '09:00')}" style="width:132px"> <span class="muted">to</span> <input class="input w-s" type="time" data-path="distraction.end" value="${esc(d.end || '18:00')}" style="width:132px"></span></div>
    ${num('distraction.streamMinutes', 'Streaming &amp; social: ask after', 'The notch peeks halfway there first.', { min: 1, max: 120, suffix: 'min' })}
    ${num('distraction.maybeMinutes', 'YouTube (could be work): ask after', '', { min: 1, max: 120, suffix: 'min' })}
    ${num('distraction.emailMinutes', 'Email without a break: ask after', '', { min: 5, max: 240, suffix: 'min' })}
    ${num('distraction.otherMinutes', 'Anything else marked Distracting: ask after', 'Uses your Categories page.', { min: 1, max: 120, suffix: 'min' })}
    ${num('distraction.breakMinutes', '"Taking a break" lasts', '', { min: 1, max: 60, suffix: 'min' })}
    ${num('distraction.cooldownMinutes', 'At most one question every', '', { min: 1, max: 240, suffix: 'min' })}
    ${list('distraction.streamSites', 'Streaming &amp; social sites', 'Separate with commas, e.g. netflix.com, instagram.com')}
    ${list('distraction.maybeSites', 'Could-be-work sites', 'Asks "work or distraction?" instead.')}
    <div class="field"><label>See what it looks like<span class="h">Shows a sample question from the notch.</span></label>
      <span style="display:flex;gap:6px"><button class="btn sm" data-act="dc-preview" data-kind="stream">Streaming</button><button class="btn sm" data-act="dc-preview" data-kind="maybe">YouTube</button><button class="btn sm" data-act="dc-preview" data-kind="email">Email</button></span></div>`);
}
function tasksSection(s) {
  const t = s.tasks || {};
  const DAYS = [[1, 'M', 'Monday'], [2, 'T', 'Tuesday'], [3, 'W', 'Wednesday'], [4, 'T', 'Thursday'], [5, 'F', 'Friday'], [6, 'S', 'Saturday'], [0, 'S', 'Sunday']];
  const on = new Set(t.days || []);
  const time = (path, v) => `<input class="input w-s" type="time" data-path="${path}" value="${esc(v)}" style="width:132px">`;
  return sec('Tasks &amp; planning', 'Your backlog on the Tasks page, and the time Morning sets aside for it. Reminders come from the notch, even in Silent mode.', `
    ${tog('tasks.reminders', 'Remind me when planned time ends', 'The notch shows how long is left, then what\'s next.')}
    ${num('tasks.warnMinutes', 'Heads-up before a block ends', '', { min: 1, max: 30, suffix: 'min' })}
    <div class="field"><label>Days to plan</label><span class="daypick">${DAYS.map(([n, l, full]) => `<button class="${on.has(n) ? 'on' : ''}" data-day="${n}" data-days="tasks.days" aria-pressed="${on.has(n)}" aria-label="${full}">${l}</button>`).join('')}</span></div>
    <div class="field"><label>Plan between</label><span>${time('tasks.start', t.start || '10:00')} <span class="muted">and</span> ${time('tasks.end', t.end || '18:00')}</span></div>
    <div class="field"><label>Lunch<span class="h">Kept free. Set the length to 0 to plan through it.</span></label><span>${time('tasks.lunch', t.lunch || '13:00')} <span class="muted">for</span> <input class="input w-s" type="number" min="0" max="180" step="15" data-path="tasks.lunchMinutes" data-type="number" value="${t.lunchMinutes ?? 60}"> <span class="muted">min</span></span></div>
    ${num('tasks.hoursPerDay', 'Plan at most', 'Leaves the rest of the day for email, calls and surprises.', { min: 0.5, max: 12, step: 0.5, suffix: 'hours a day' })}
    ${num('tasks.blockMinutes', 'Longest block for one task', '', { min: 15, max: 240, step: 15, suffix: 'min' })}
    ${sel('tasks.reviewDay', 'Weekly review', [[0, 'Sunday'], [1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday']], 'The notch asks once to sort last week\'s work into tasks. Starts after your first full week.')}
    <div class="field"><label>Review time</label>${time('tasks.reviewTime', t.reviewTime || '20:00')}</div>
    <div class="field"><label>See what it looks like<span class="h">Shows a sample "time's up" reminder from the notch.</span></label><button class="btn sm" data-act="plan-preview">Preview</button></div>`);
}
function agentsSection(s, st) {
  const when = st && st.newest ? new Date(st.newest * 1000).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : null;
  return sec('AI agents', 'When your Claude Code and Codex agents were working, read from the logs they keep on this Mac. Only the session name, folder and times are kept, never the conversation.', `
    ${tog('agents.enabled', 'Track my AI agents', st ? `${st.sessions} session${st.sessions === 1 ? '' : 's'} found${when ? ` · last activity ${esc(when)}` : ''}. Shown in the Agents column on the Calendar, and not counted in your work hours.` : '')}
    ${tog('agents.claude', 'Claude Code', 'Sessions in the Claude app\'s Code tab or the terminal.')}
    ${tog('agents.codex', 'Codex', 'Threads in the Codex app or CLI. Codex cloud tasks run on OpenAI\'s servers, so they can\'t be seen here.')}
    ${tog('agents.alerts', 'Tell me when an agent finishes or needs me', 'From the notch, unless you\'re already in that app.')}
    ${num('agents.minTurnMinutes', 'Only for work that took at least', 'Quick replies don\'t need an alert.', { min: 0, max: 60, suffix: 'min' })}
    <div class="field"><label>See what it looks like</label><button class="btn sm" data-act="agent-preview">Preview</button></div>`);
}
function sec(title, desc, body) {
  return `<div class="set-sec"><div><h2>${title}</h2><div class="desc">${desc}</div></div><div class="fields">${body}</div></div>`;
}

PAGES.settings = async () => {
  const s = S.settings;
  const [st, ags] = await Promise.all([daybook.call('data:stats'), daybook.call('agents:status').catch(() => null)]);
  const ax = S.live && S.live.tracker.accessibility;
  $('subtitle').textContent = 'Everything is saved on this laptop automatically';
  const WD = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']];
  const sb = s.supabase;
  return `<div class="card" style="padding:4px 24px">
  ${sec('Profile', 'Shown in the app and in your report emails.', `
    ${txt('profile.name', 'Your name', '', 'maxlength="60"')}
    ${txt('profile.role', 'Your role', '', 'maxlength="60"')}`)}
  ${sec('Silent mode', 'Morning records quietly in the background and never interrupts you.', `
    ${tog('silent', 'Silent mode', 'Turns off focus timers, break nudges, the distraction blocker and pop-ups. Daily/weekly emails still go out.')}
    ${num('entryMinutes', 'Calendar entry length', 'Roughly how long each auto-filled block on the Calendar is.', { min: 10, max: 120, step: 5, suffix: 'min' })}`)}
  ${distractionSection(s)}
  ${tasksSection(s)}
  ${agentsSection(s, ags)}
  ${sec('Tracking', 'What Morning records while you work.', `
    <div class="field"><label>Window titles (Accessibility)<span class="h">Lets Morning see document, email and tab names.</span></label>
      ${ax ? '<span class="okmsg">✓ Allowed</span>' : '<button class="btn primary sm" data-act="perm-ax">Allow access</button>'}</div>
    <div class="field"><label>Browser websites (Automation)<span class="h">macOS asks once per browser — click OK. Manage it here if you clicked "Don't allow".</span></label>
      <button class="btn sm" data-act="perm-auto">Open settings</button></div>
    ${tog('trackTitles', 'Record window titles')}
    ${tog('trackUrls', 'Record website addresses')}
    ${num('idleMinutes', 'Count me as away after', 'No mouse or keyboard for this long pauses tracking.', { min: 1, max: 60, suffix: 'min' })}
    ${num('pollSeconds', 'Check activity every', 'Lower is more precise, higher uses less battery.', { min: 2, max: 30, suffix: 'sec' })}`)}
  ${sec('Goals', 'Used for progress rings, reminders and reports.', `
    ${num('goals.dailyFocusHours', 'Daily focus goal', 'Time in "Focus" categories.', { min: 0, max: 16, step: 0.5, suffix: 'hours' })}
    ${num('dayStartHour', 'A new day starts at', 'Work after midnight counts toward the day before, until this hour.', { min: 0, max: 12, suffix: 'AM' })}
    ${s.silent ? '' : num('goals.dailyLimitHours', 'Overworking alert after', 'Total tracked time in a day. 0 turns it off.', { min: 0, max: 24, step: 0.5, suffix: 'hours' })}`)}
  ${s.silent ? '' : sec('Sessions & breaks', 'Defaults for focus, break and meeting timers.', `
    ${num('durations.focus', 'Default focus length', '', { min: 5, max: 240, suffix: 'min' })}
    ${num('durations.break', 'Default break length', '', { min: 1, max: 120, suffix: 'min' })}
    ${num('durations.meeting', 'Default meeting length', '', { min: 5, max: 240, suffix: 'min' })}
    ${tog('breaks.enabled', 'Remind me to take breaks')}
    ${num('breaks.everyMinutes', 'Remind me after working for', '', { min: 15, max: 300, suffix: 'min' })}
    <div class="field"><label>Shortcut to open Quick Start<span class="h">e.g. CommandOrControl+Shift+E</span></label><input class="input" data-path="shortcut" value="${esc(s.shortcut)}"></div>`)}
  ${s.silent ? '' : sec('Distraction blocker', 'Covers the screen when you open something in a "Block" category.', `
    ${tog('blocker.enabled', 'Turn on the blocker')}
    ${tog('blocker.inFocus', 'During focus sessions')}
    ${tog('blocker.inMeeting', 'During meetings')}
    ${tog('blocker.inBreak', 'During breaks')}
    ${num('blocker.snoozeMinutes', '"Allow for a bit" lasts', '', { min: 1, max: 60, suffix: 'min' })}
    <div class="field"><label>Choose what gets blocked</label><button class="btn sm" data-goto="categories">Edit categories</button></div>`)}
  ${sec('Widget', 'The small "time since last break" pill.', `
    ${tog('widget.enabled', 'Show the floating pill')}
    ${tog('widget.autoHide', 'Fade the widget when the mouse is over it', 'Lets you click things underneath it.')}
    ${s.silent ? '' : `${tog('sounds', 'Play a sound with reminders')}
    <div class="field"><label>Preview a reminder</label><button class="btn sm" data-act="test-toast">Show one</button></div>`}`)}
  ${sec('Startup', '', `${tog('launchAtLogin', 'Start Morning when I log in', 'It starts quietly in the background — no window opens.')}${tog('hideDock', 'Hide from the Dock', 'Morning stays in the menu bar.')}`)}
  ${sec('Reports', 'Summary pop-ups inside the app.', `
    ${tog('reports.popup', 'Show the summary pop-up automatically')}
    <div class="field"><label>Daily summary at</label><input class="input w-s" type="time" data-path="reports.dailyTime" value="${esc(s.reports.dailyTime)}"></div>
    ${sel('reports.weeklyDay', 'Weekly summary on', WD)}
    <div class="field"><label>Weekly summary at</label><input class="input w-s" type="time" data-path="reports.weeklyTime" value="${esc(s.reports.weeklyTime)}"></div>`)}
  ${sec('Email reports (Gmail)', 'Morning sends the daily and weekly summary from your Gmail to your inbox.', `
    ${tog('email.enabled', 'Email me my reports')}
    ${txt('email.gmailUser', 'Your Gmail address', '', 'placeholder="you@gmail.com" type="email"')}
    <div class="field"><label>Gmail App Password<span class="h">${s.email.hasPassword ? 'Saved ✓ (encrypted in your Keychain). Type a new one to replace it.' : 'Not your normal password — see the steps below.'}</span></label>
      <input class="input w-l" type="password" data-secret="email.appPassword" placeholder="${s.email.hasPassword ? '•••• •••• •••• ••••' : 'xxxx xxxx xxxx xxxx'}"></div>
    ${txt('email.to', 'Send to', 'Leave empty to send to the same Gmail address.', 'placeholder="(same as above)" type="email"')}
    ${tog('email.daily', 'Daily email')}${tog('email.weekly', 'Weekly email')}
    ${tog('email.includeNames', 'Include app and website names', 'Off = only category totals.')}
    <div class="field"><label>Check it works</label><span><span id="emailmsg" class="small"></span> <button class="btn sm" data-act="test-email">Send test email</button></span></div>
    <div class="desc"><b>How to get an App Password:</b><ol class="steps">
      <li>Open <a data-ext="https://myaccount.google.com/security">myaccount.google.com/security</a> and make sure <b>2-Step Verification</b> is on.</li>
      <li>Open <a data-ext="https://myaccount.google.com/apppasswords">myaccount.google.com/apppasswords</a>, type "Morning" and click <b>Create</b>.</li>
      <li>Copy the 16-letter password into the box above.</li></ol></div>`)}
  ${sec('Cloud backup (Supabase)', 'Optional copy of your data in your own Supabase project.', `
    ${tog('supabase.enabled', 'Back up to Supabase')}
    ${txt('supabase.url', 'Project URL', 'Supabase → Project Settings → API.', 'placeholder="https://abcd1234.supabase.co"')}
    <div class="field"><label>Secret key<span class="h">${sb.hasKey ? 'Saved ✓ (encrypted). Type a new one to replace it.' : 'Use the "secret" / service_role key.'}</span></label>
      <input class="input w-l" type="password" data-secret="supabase.key" placeholder="${sb.hasKey ? '••••••••••••' : 'sb_secret_… or eyJ…'}"></div>
    ${sel('supabase.level', 'What to back up', [['full', 'Everything (titles & websites)'], ['totals', 'Daily totals only']])}
    ${num('supabase.intervalMinutes', 'Back up every', '', { min: 5, max: 1440, suffix: 'min' })}
    ${num('supabase.pruneLocalAfterDays', 'Free up laptop space: keep only the last', 'Older backed-up details are removed from this laptop (0 = keep everything). Totals stay accurate only for kept days.', { min: 0, max: 3650, suffix: 'days' })}
    <div class="field"><label>Status<span class="h">${sb.lastSync ? 'Last backup ' + new Date(sb.lastSync).toLocaleString() : 'Never backed up'}${sb.lastError ? ` · <span class="errmsg">${esc(sb.lastError)}</span>` : ''}</span></label>
      <span><span id="sbmsg" class="small"></span> <button class="btn sm" data-act="sb-test">Test</button> <button class="btn sm" data-act="sb-sync">Back up now</button></span></div>
    <div class="desc"><b>First-time setup:</b><ol class="steps">
      <li>In Supabase, open your project → <b>SQL Editor</b> → <b>New query</b>.</li>
      <li>Paste the contents of <span class="code">supabase/schema.sql</span> (in the Morning folder) and click <b>Run</b>.</li>
      <li>Copy the Project URL and secret key from <b>Project Settings → API</b> into the boxes above, then click <b>Test</b>.</li></ol></div>`)}
  ${sec('Your data', `Stored at <span class="code" style="user-select:text">${esc(st.file)}</span>`, `
    <div class="field"><label>${st.events.toLocaleString()} activities recorded<span class="h">${st.firstEvent ? 'Since ' + new Date(st.firstEvent * 1000).toLocaleDateString() : ''}${s.supabase.enabled ? ` · ${st.pendingSync.toLocaleString()} waiting for backup` : ''}</span></label>
      <button class="btn sm" data-act="reveal">Show in Finder</button></div>
    <div class="field"><label>Export to a spreadsheet (CSV)</label><span><input class="input w-s" type="date" id="exfrom" value="${UI.addDays(UI.dateStr(), -29)}" style="width:140px"> to
      <input class="input w-s" type="date" id="exto" value="${UI.dateStr()}" style="width:140px"> <button class="btn sm" data-act="export">Export</button></span></div>
    <div class="field"><label>Delete everything before<span class="h">Cannot be undone.</span></label><span><input class="input" type="date" id="delbefore" style="width:140px"> <button class="btn sm danger" data-act="delete">Delete</button></span></div>`)}
  </div>`;
};

AFTER.settings = () => {
  const page = $('page');
  page.onchange = async (e) => {
    const t = e.target;
    if (t.dataset.path) {
      let v = t.type === 'checkbox' ? t.checked : t.value;
      if (t.dataset.type === 'number') v = Number(v);
      if (t.dataset.path === 'shortcut' && !v) v = '';
      S.settings = await daybook.call('settings:save', setPath(t.dataset.path, v));
      flash('Saved');
      if (t.dataset.path === 'silent') { renderNav(); render(); }
    } else if (t.dataset.list) {
      const v = t.value.split(/[\s,]+/).map((x) => x.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')).filter(Boolean);
      S.settings = await daybook.call('settings:save', setPath(t.dataset.list, [...new Set(v)]));
      t.value = getPath(S.settings, t.dataset.list).join(', ');
      flash('Saved');
    } else if (t.dataset.secret) {
      if (!t.value.trim()) return;
      S.settings = await daybook.call('settings:save', setPath(t.dataset.secret, t.value.trim()));
      t.value = '';
      t.placeholder = '•••• saved';
      flash('Saved securely');
    }
  };
};

// Shared click actions (all pages)
document.addEventListener('click', async (e) => {
  const ext = e.target.closest('[data-ext]');
  if (ext) return daybook.call('open:external', ext.dataset.ext);
  const g = e.target.closest('[data-goto]');
  if (g && S.tab !== 'reports') {
    if (g.dataset.goto === 'eventlog' || g.dataset.goto === 'apps') S._evViewSet = false;
    return go(g.dataset.goto);
  }
  // Weekday pickers (distraction check, task planning): the button names the setting it changes.
  const day = e.target.closest('[data-day]');
  if (day) {
    const path = day.dataset.days || 'distraction.days';
    const days = new Set(getPath(S.settings, path) || []);
    const n = Number(day.dataset.day);
    if (days.has(n)) days.delete(n); else days.add(n);
    S.settings = await daybook.call('settings:save', setPath(path, [...days].sort()));
    day.classList.toggle('on', days.has(n));
    day.setAttribute('aria-pressed', String(days.has(n)));
    return flash('Saved');
  }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const a = b.dataset.act;
  const msg = (id, text, ok) => { const el = $(id); if (el) { el.className = ok ? 'okmsg' : 'errmsg'; el.textContent = text; } };
  const clean = (err) => String(err.message || err).replace(/^Error invoking remote method[^:]*: (Error: )?/, '');
  if (a === 'perm-ax') {
    const ok = await daybook.call('perm:accessibility');
    flash(ok ? 'Access already allowed' : 'Turn on Morning in the list, then come back');
  }
  if (a === 'perm-auto') daybook.call('perm:automation');
  if (a === 'dc-preview') daybook.call('distraction:preview', b.dataset.kind);
  if (a === 'plan-preview') daybook.call('plan:preview');
  if (a === 'agent-preview') daybook.call('agents:preview');
  if (a === 'test-toast') daybook.call('test:toast');
  if (a === 'reveal') daybook.call('data:reveal');
  if (a === 'test-email') {
    msg('emailmsg', 'Sending…', true);
    try { await daybook.call('email:test'); msg('emailmsg', '✓ Sent — check your inbox', true); } catch (err) { msg('emailmsg', clean(err), false); }
  }
  if (a === 'sb-test') {
    msg('sbmsg', 'Checking…', true);
    try { await daybook.call('supabase:test'); msg('sbmsg', '✓ Connected', true); } catch (err) { msg('sbmsg', clean(err), false); }
  }
  if (a === 'sb-sync') {
    msg('sbmsg', 'Backing up…', true);
    try {
      const r = await daybook.call('supabase:sync');
      msg('sbmsg', `✓ ${r.events} activities, ${r.days} days, ${r.sessions} sessions`, true);
      S.settings = await daybook.call('settings:get');
    } catch (err) { msg('sbmsg', clean(err), false); }
  }
  if (a === 'export') {
    const p = await daybook.call('data:export', $('exfrom').value, $('exto').value);
    if (p) flash('Exported');
  }
  if (a === 'delete') {
    const d = $('delbefore').value;
    if (!d) return flash('Pick a date first');
    if (!confirm(`Permanently delete all activity before ${UI.niceDate(d)}? This cannot be undone.`)) return;
    const n = await daybook.call('data:delete-before', d);
    flash(`${n.toLocaleString()} activities deleted`);
    render();
  }
  if (a === 'finish-welcome') {
    S.settings = await daybook.call('settings:save', { onboarded: true });
    go('calendar');
  }
  if (a === 'open-quick') daybook.call('window:quick');
});

PAGES.welcome = async () => {
  $('title').textContent = 'Welcome to Morning';
  $('subtitle').textContent = 'Your private, on-device productivity tracker';
  const ax = S.live && S.live.tracker.accessibility;
  return `<div class="welcome">
    <h2>Let's get you set up</h2>
    <p class="lead">Morning quietly records which apps and websites you use, sorts them into categories, and shows you where your day went. Everything stays on this laptop unless you turn on email or backup.</p>
    <div class="grid" style="gap:12px">
      <div class="card stepcard"><span class="stepnum">1</span><div class="grow"><h4>Allow window titles</h4><p>So Morning can tell "Q4 plan.docx" from "Netflix". macOS will open System Settings — switch on <b>Morning</b> (or <b>Electron</b> while testing).</p></div>
        ${ax ? '<span class="okmsg">✓ Done</span>' : '<button class="btn primary" data-act="perm-ax">Allow</button>'}</div>
      <div class="card stepcard"><span class="stepnum">2</span><div class="grow"><h4>Allow websites</h4><p>The first time you use Chrome, Safari, Arc, Edge or Brave, macOS asks if Morning can control it. Click <b>OK</b> — this only reads the address of the current tab.</p></div></div>
      <div class="card stepcard"><span class="stepnum">3</span><div class="grow"><h4>Then forget about it</h4><p>Morning runs silently. Your Calendar fills itself in as you work — including WhatsApp, Zoom and Teams calls. Open it from the menu bar icon whenever you want to look back.</p></div></div>
      <div class="card stepcard"><span class="stepnum">4</span><div class="grow"><h4>Optional: email reports & cloud backup</h4><p>Get daily and weekly summaries in Gmail, or back up to your Supabase project.</p></div>
        <button class="btn" data-goto="settings">Open settings</button></div>
    </div>
    <div style="margin-top:20px"><button class="btn primary" style="height:38px;padding:0 20px" data-act="finish-welcome">Start using Morning</button></div></div>`;
};

// ---------- live updates ----------
let lastLiveKey = '';
daybook.on('state', (s) => {
  const prevAx = S.live && S.live.tracker.accessibility;
  S.live = s;
  renderStatus();
  if (S.tab === 'sessions') {
    const key = !!s.session;
    if (key !== lastLiveKey) { lastLiveKey = key; drawStartCard(); }
  }
  if (prevAx === false && s.tracker.accessibility && ['apps', 'calendar', 'welcome', 'settings'].includes(S.tab)) render();
});
daybook.on('settings', (st) => { const was = S.settings && S.settings.silent; S.settings = st; if (was !== st.silent) renderNav(); });
daybook.on('navigate', (tab) => go(tab));
daybook.on('data-changed', () => { if (['calendar', 'apps', 'week', 'eventlog'].includes(S.tab)) render(); });

// Refresh the live pages every minute so numbers keep moving.
setInterval(() => {
  if (document.hidden) return;
  if (document.querySelector('.pop') || document.activeElement.tagName === 'INPUT') return;
  if (S.tab === 'calendar' && S.date === UI.dateStr() && !S.calSel && !$('calpop')) render();
  else if ((S.tab === 'apps' && S.date === UI.dateStr()) || S.tab === 'week') render();
}, 60000);

(async function init() {
  [S.settings, S.live] = await Promise.all([daybook.call('settings:get'), daybook.call('state')]);
  renderNav();
  renderStatus();
  render();
})();
