const q = document.getElementById('q');
const TYPES = [
  { key: 'focus', name: 'Focus', c: 'var(--focus)', durs: [15, 25, 45, 50, 60, 90, 120] },
  { key: 'break', name: 'Break', c: 'var(--break)', durs: [5, 10, 15, 20, 30, 60] },
  { key: 'meeting', name: 'Meeting', c: 'var(--meeting)', durs: [15, 30, 45, 60, 90] },
];
let state = null;
let type = 'focus';
let minutes = null;
let project = '';
let mode = null;

const label = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m`);

function renderPicker() {
  mode = 'picker';
  const t = TYPES.find((x) => x.key === type);
  if (minutes == null) minutes = state ? state.durations[type] : t.durs[1];
  q.innerHTML = `
    <div class="head"><b>Start a session</b><span class="faint small">Esc to close</span></div>
    <div class="types">${TYPES.map((x, i) => `<button class="type ${x.key === type ? 'on' : ''}" style="--c:${x.c}" data-type="${x.key}">
      <div class="n"><span class="dot" style="background:${x.c}"></span>${x.name}</div><div class="k">Press ${i + 1}</div></button>`).join('')}</div>
    <div class="durs">${t.durs.map((m) => `<button class="chip ${m === minutes ? 'on' : ''}" data-min="${m}">${label(m)}</button>`).join('')}
      <input class="input" id="custom" type="number" min="1" max="720" placeholder="min" style="width:70px;height:28px" value="${t.durs.includes(minutes) ? '' : minutes}"></div>
    ${type !== 'break' ? `<div class="row" style="margin-bottom:12px"><input class="input" id="project" placeholder="What are you working on? (optional)" value="${UI.esc(project)}"></div>` : ''}
    <button class="btn primary" style="width:100%;height:38px;font-size:14px" id="go">Start ${t.name.toLowerCase()} · ${label(minutes)}</button>
    <div class="foot"><a data-act="dashboard">Open dashboard</a>
      <a data-act="${state && state.tracker.paused ? 'resume' : 'pause'}">${state && state.tracker.paused ? 'Resume tracking' : 'Pause tracking 30 min'}</a></div>`;
  const p = document.getElementById('project');
  if (p) p.addEventListener('input', () => (project = p.value));
  const c = document.getElementById('custom');
  c.addEventListener('input', () => {
    const v = parseInt(c.value, 10);
    if (v > 0) {
      minutes = Math.min(720, v);
      document.getElementById('go').textContent = `Start ${t.name.toLowerCase()} · ${label(minutes)}`;
      q.querySelectorAll('[data-min]').forEach((b) => b.classList.remove('on'));
    }
  });
  requestAnimationFrame(() => (p || document.getElementById('go')).focus());
}

function renderLive() {
  mode = 'live';
  const s = state.session;
  q.innerHTML = `
    <div class="head"><b>${s.label} in progress</b><span class="faint small">Esc to close</span></div>
    <div class="live"><div>${UI.ring(s.elapsed, s.total, { size: 64, thickness: 6, color: `var(--${s.type})` })}</div>
      <div class="big num" id="clock">${UI.clock(s.remaining)}</div>
      <div class="muted">${s.project ? UI.esc(s.project) + ' · ' : ''}ends at ${UI.time(s.plannedEnd)}</div></div>
    <div class="row" style="margin-top:14px">
      <button class="btn" data-act="extend5" style="flex:1">+5 min</button>
      <button class="btn" data-act="extend15" style="flex:1">+15 min</button>
      <button class="btn danger" data-act="stop" style="flex:1">Stop</button></div>
    <div class="foot"><a data-act="dashboard">Open dashboard</a><a data-act="new">Start something else</a></div>`;
}

function render() {
  if (state && state.session && mode !== 'picker-forced') renderLive();
  else renderPicker();
}

function start() {
  daybook.call('session:start', type, minutes, type === 'break' ? null : project.trim() || null);
  project = '';
  daybook.call('window:hide-quick');
}

q.addEventListener('click', (e) => {
  const t = e.target.closest('[data-type]');
  if (t) {
    type = t.dataset.type;
    minutes = state ? state.durations[type] : null;
    return renderPicker();
  }
  const m = e.target.closest('[data-min]');
  if (m) {
    minutes = Number(m.dataset.min);
    return renderPicker();
  }
  if (e.target.id === 'go') return start();
  const a = e.target.closest('[data-act]');
  if (!a) return;
  const act = a.dataset.act;
  if (act === 'dashboard') daybook.call('window:dashboard', 'today');
  if (act === 'pause') daybook.call('tracking:pause', 30);
  if (act === 'resume') daybook.call('tracking:resume');
  if (act === 'extend5') daybook.call('session:extend', 5);
  if (act === 'extend15') daybook.call('session:extend', 15);
  if (act === 'stop') daybook.call('session:stop');
  if (act === 'new') {
    mode = 'picker-forced';
    return renderPicker();
  }
  daybook.call('window:hide-quick');
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return daybook.call('window:hide-quick');
  if (mode !== 'live' && document.activeElement.tagName !== 'INPUT' && ['1', '2', '3'].includes(e.key)) {
    type = TYPES[Number(e.key) - 1].key;
    minutes = state ? state.durations[type] : null;
    renderPicker();
  }
  if (e.key === 'Enter' && mode !== 'live') start();
});

daybook.on('state', (s) => {
  const had = state && !!state.session;
  state = s;
  if (mode === 'live' && s.session) {
    const c = document.getElementById('clock');
    if (c) c.textContent = UI.clock(s.session.remaining);
  } else if (had !== !!s.session && mode !== 'picker-forced') render();
});
daybook.on('navigate', () => {
  mode = null;
  minutes = state ? state.durations[type] : null;
  render();
});
daybook.call('state').then((s) => {
  state = s;
  render();
});
