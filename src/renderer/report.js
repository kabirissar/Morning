const params = new URLSearchParams(location.search);
const kind = params.get('kind') || 'daily';
const m = document.getElementById('m');
UI.tip();

function delta(cur, prev, label) {
  if (!prev) return '';
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (!isFinite(pct)) return '';
  if (pct === 0) return `<div class="d faint">same as ${label}</div>`;
  return `<div class="d ${pct > 0 ? 'up' : 'down'}">${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs ${label}</div>`;
}

function stat(v, l, extra = '') {
  return `<div class="stat"><b class="num">${v}</b><span>${l}</span>${extra}</div>`;
}

async function load() {
  const settings = await daybook.call('settings:get');
  UI.setDayStart(settings.dayStartHour);
  const cats = Object.fromEntries(settings.categories.map((c) => [c.key, c]));
  const catItems = (list, total) => list.slice(0, 8).map((c) => ({ label: (cats[c.name] || {}).name || c.name, value: c.seconds, color: (cats[c.name] || {}).color || '#999' }));
  const appItems = (list) => list.slice(0, 6).map((a) => ({ label: a.name, value: a.seconds, color: (cats[a.category] || {}).color || '#999', icon: UI.avatar(a.name, (cats[a.category] || {}).color, { app: a.name }) }));
  let html = '';

  if (kind === 'weekly') {
    const start = params.get('date') || UI.weekStart(UI.dateStr());
    const [w, prev] = await Promise.all([daybook.call('week', start), daybook.call('week', UI.addDays(UI.weekStart(start), -7))]);
    document.title = 'Weekly summary';
    const todayIdx = w.days.findIndex((d) => d.date === UI.dateStr());
    const cols = w.days.map((d) => ({
      label: UI.niceDate(d.date, { weekday: 'long', day: 'numeric', month: 'short' }),
      short: UI.niceDate(d.date, { weekday: 'short' }),
      segments: [
        { value: d.focus, color: 'var(--productive)', label: 'Focus' },
        { value: d.total - d.focus - d.distracting, color: 'var(--neutral)', label: 'Other' },
        { value: d.distracting, color: 'var(--distracting)', label: 'Distracting' },
      ],
    }));
    html += `<h1>Your week</h1><div class="sub">${UI.niceDate(w.start, { day: 'numeric', month: 'long' })} – ${UI.niceDate(w.end, { day: 'numeric', month: 'long' })}</div>
      <div class="stats">${stat(UI.dur(w.total), 'Work time', delta(w.total, prev.total, 'last week'))}
      ${stat(UI.dur(w.focus), 'Focus time', delta(w.focus, prev.focus, 'last week'))}
      ${stat(w.focusPercent + '%', 'Focus score')}${stat(UI.dur(w.avgPerActiveDay), 'Avg per day')}</div>
      <div class="card"><h3>Day by day</h3>${UI.stackedBars(cols, { height: 170, highlight: todayIdx })}</div>
      <div class="card"><h3>Where your time went</h3>${UI.barList(catItems(w.byCategory), w.total)}</div>
      <div class="two"><div class="card"><h3>Top apps</h3>${UI.barList(appItems(w.topApps))}</div>
      <div class="card"><h3>Top websites</h3>${UI.barList(appItems(w.topDomains))}</div></div>
      <div class="card"><h3>Highlights</h3><ul class="hl">
        ${w.bestDay ? `<li>Best focus day: <b>${UI.niceDate(w.bestDay.date, { weekday: 'long' })}</b> (${UI.dur(w.bestDay.focus)})</li>` : ''}
        <li><b>${w.focusSessions}</b> focus session${w.focusSessions === 1 ? '' : 's'}</li>
        ${w.longestFocus ? `<li>Longest focus stretch: <b>${UI.dur(w.longestFocus)}</b></li>` : ''}
        <li>Active on <b>${w.activeDays}</b> day${w.activeDays === 1 ? '' : 's'}</li></ul></div>`;
  } else {
    const date = params.get('date') || UI.dateStr();
    const d = await daybook.call('day', date);
    const prev = (await daybook.call('days', UI.addDays(date, -7), 7)).filter((x) => x.total > 0);
    const avgT = prev.length ? prev.reduce((a, b) => a + b.total, 0) / prev.length : 0;
    const avgF = prev.length ? prev.reduce((a, b) => a + b.focus, 0) / prev.length : 0;
    document.title = 'Daily summary';
    const blocks = d.timeline.map((b) => ({ ...b, color: (cats[b.category] || {}).color || '#999', label: `${(cats[b.category] || {}).name || b.category}<br>${UI.time(b.start)}–${UI.time(b.end)} · ${UI.dur(b.end - b.start)}` }));
    const from = d.first ? Math.floor(d.first / 3600) * 3600 : d.from + 9 * 3600;
    const to = d.last ? Math.ceil(d.last / 3600) * 3600 : d.from + 18 * 3600;
    html += `<h1>${date === UI.dateStr() ? 'Your day' : UI.niceDate(date, { weekday: 'long' })}</h1><div class="sub">${UI.niceDate(date)}</div>
      <div class="stats">${stat(UI.dur(d.total), 'Work time', delta(d.total, avgT, '7-day avg'))}
      ${stat(UI.dur(d.focus), 'Focus time', d.goalFocus ? `<div class="d faint">${Math.min(100, Math.round((d.focus / d.goalFocus) * 100))}% of ${UI.dur(d.goalFocus)} goal</div>` : delta(d.focus, avgF, '7-day avg'))}
      ${stat(d.focusPercent + '%', 'Focus score')}${stat(d.focusSessions, 'Focus sessions')}</div>
      <div class="card"><h3>Timeline</h3>${UI.timeline(blocks, from, to, { sessions: d.sessions.map((s) => ({ ...s, label: s.type })) })}</div>
      <div class="card"><h3>Where your time went</h3>${UI.barList(catItems(d.byCategory), d.total)}</div>
      <div class="two"><div class="card"><h3>Top apps</h3>${UI.barList(appItems(d.topApps))}</div>
      <div class="card"><h3>Top websites</h3>${UI.barList(appItems(d.topDomains))}</div></div>
      <div class="card"><h3>Highlights</h3><ul class="hl">
        ${d.first ? `<li>Started at <b>${UI.time(d.first)}</b>, last activity at <b>${UI.time(d.last)}</b></li>` : '<li>No activity tracked yet.</li>'}
        ${d.longestFocus ? `<li>Longest focus stretch: <b>${UI.dur(d.longestFocus)}</b></li>` : ''}
        ${d.distracting ? `<li>Distracting time: <b>${UI.dur(d.distracting)}</b></li>` : ''}</ul></div>`;
  }
  html += `<div class="acts">${settings.email.enabled ? '<button class="btn" id="email">Email this to me</button>' : ''}
    <button class="btn" id="dash">Open dashboard</button><span style="flex:1"></span><button class="btn primary" id="close">Done</button></div>`;
  m.innerHTML = html;
  const email = document.getElementById('email');
  if (email) email.onclick = async () => {
    email.disabled = true;
    email.textContent = 'Sending…';
    try {
      await daybook.call('report:email', kind, params.get('date') || undefined);
      email.textContent = 'Sent ✓';
    } catch (e) {
      email.textContent = 'Failed — check Settings';
      email.title = e.message;
    }
  };
  document.getElementById('dash').onclick = () => daybook.call('window:dashboard', kind === 'weekly' ? 'week' : 'today');
  document.getElementById('close').onclick = () => daybook.call('window:close-report');
}
load();
