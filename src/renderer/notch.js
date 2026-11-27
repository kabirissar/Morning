// The distraction-check pop-up (compact v2). The background process decides what to show;
// this page draws it. Layout: a band the height of the notch (logo + name on the left of the
// camera, minutes + a countdown ring on the right), plus one row of buttons when it asks.
const { esc } = UI;
const island = document.getElementById('island');
const inner = document.getElementById('inner');
let state = { phase: 'hidden', menuH: 37 };
let tickTimer = null;

const WING = 120; // usable width each side of the camera
const ROW_H = 55;
// Geometry from macOS: the notch's width and height (0 on screens without one).
const geo = (s) => {
  const notchW = s.notchW || 0;
  const bandH = s.notchH || s.menuH || 32;
  return { notchW, bandH, width: notchW + 2 * WING };
};
const C = 37.7; // ring circumference (r = 6)
const TONES = {
  stream: { fg: '#ff4fa3', bg: '#3a1428', text: 'var(--pink-text)' },
  other: { fg: '#ff4fa3', bg: '#3a1428', text: 'var(--pink-text)' },
  maybe: { fg: '#fbbf24', bg: '#3a2e10', text: 'var(--amber-text)' },
  email: { fg: '#a78bfa', bg: '#251f3a', text: 'var(--violet-text)' },
  plan: { fg: '#c6f432', bg: '#26300f', text: 'var(--lime)' },
};
// Planned-time reminders: a small lime target instead of a site logo.
const TARGET = '<svg class="pl-ic" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#c6f432" stroke-width="1.7" aria-hidden="true"><circle cx="8" cy="8" r="6.2"/><circle cx="8" cy="8" r="2.6" fill="#c6f432" stroke="none"/></svg>';
const CHECK = '<svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="#0a0a0a" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';
const CUP = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h8v4a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6zM11 7h1.5a1.5 1.5 0 0 1 0 3H11M5 2.5v1.5M8 2.5v1.5"/></svg>';

const nowS = () => Date.now() / 1000;
const clock = (secs) => {
  secs = Math.max(0, Math.round(secs));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
};
const logo = (s) => UI.avatar(s.name, '#ff4fa3', { domain: s.domain, url: s.url, app: s.domain ? null : s.app });
const ringSvg = (tone) => `<svg class="ring" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" stroke="${tone.bg}"/><circle class="fg" id="ring" cx="8" cy="8" r="6" stroke="${tone.fg}"/></svg>`;

// Animate the ring from one fill level to another in one smooth, linear transition.
function runRing(fromFrac, toFrac, secs) {
  const el = document.getElementById('ring');
  if (!el) return;
  el.style.transition = 'none';
  el.style.strokeDashoffset = String(C * (1 - fromFrac));
  el.getBoundingClientRect();
  requestAnimationFrame(() => {
    el.style.transition = `stroke-dashoffset ${Math.max(0.1, secs)}s linear`;
    el.style.strokeDashoffset = String(C * (1 - toFrac));
  });
}

function size(w, h, big) {
  island.style.width = w + 'px';
  island.style.height = h + 'px';
  island.classList.toggle('big', !!big);
}

function band(leftHtml, rightHtml, g, extra = '') {
  return `<div class="band" style="height:${g.bandH}px;${extra}"><div class="wing l" style="width:${WING}px">${leftHtml}</div><div class="gap" style="width:${g.notchW}px"></div><div class="wing r" style="width:${WING}px">${rightHtml}</div></div>`;
}
const nameHtml = (s) => `${logo(s)}<span>${esc(s.name)}</span>`;

function questionRow(s) {
  if (s.kind === 'maybe') {
    return `<div class="row" style="width:${geo(s).width}px"><span class="q">${esc(s.title || 'Work or distraction?')}</span>
      <button class="go" data-a="work">Work</button><button class="dis" data-a="distraction">Distraction</button></div>`;
  }
  if (s.kind === 'email') {
    return `<div class="row" style="width:${geo(s).width}px"><span class="q">Long inbox stretch</span>
      <button class="go" data-a="wrap">Wrap up</button><button data-a="real">Real work</button><button data-a="later">In 30m</button></div>`;
  }
  return `<div class="row" style="width:${geo(s).width}px"><span class="q">Planned break?</span>
    <button class="go" data-a="back">Back to work</button><button class="brk" data-a="break">Break</button><button data-a="work">It's work</button></div>`;
}

// Planned-time reminders (see planner.js): same shapes as the distraction check, in lime.
function renderPlan(s, g) {
  // AI agent alerts carry the tool's app icon; "Needs you" is amber, "Done" lime.
  const tone = s.tone === 'amber' ? TONES.maybe : TONES.plan;
  const icon = s.app ? UI.avatar(s.app, '#c6f432', { app: s.app }) : TARGET;
  const name = `${icon}<span>${esc(s.name)}</span>`;
  if (s.phase === 'peek') {
    const left = () => `${Math.max(1, Math.ceil((s.end - nowS()) / 60))}m left`;
    inner.innerHTML = band(name, `<span class="num" id="mins" style="color:${tone.text}">${left()}</span>${ringSvg(tone)}`, g);
    size(g.width, g.bandH, false);
    const el = nowS() - s.since;
    runRing(Math.min(1, el / s.need), 1, s.need - el);
    tickTimer = setInterval(() => { const m = document.getElementById('mins'); if (m) m.textContent = left(); }, 5000);
  } else if (s.phase === 'ask') {
    const right = s.right ? `<span class="num" style="color:${tone.text}">${esc(s.right)}</span>` : '';
    const btns = (s.buttons || []).map(([a, label, cls]) => `<button class="${cls || ''}" data-a="${esc(a)}">${esc(label)}</button>`).join('');
    inner.innerHTML = band(name, right + ringSvg(tone), g) + `<div class="row" style="width:${g.width}px"><span class="q">${esc(s.q || '')}</span>${btns}</div>`;
    size(g.width, g.bandH + ROW_H, true);
    runRing(1, 0, s.timeout || 30);
  }
  island.classList.add('on');
}

function render() {
  clearInterval(tickTimer);
  const s = state;
  const g = geo(s);
  if (s.src === 'plan' && (s.phase === 'peek' || s.phase === 'ask')) return renderPlan(s, g);
  const tone = TONES[s.kind] || TONES.stream;

  if (s.phase === 'hidden') {
    island.classList.remove('on');
    size(g.notchW || 190, g.bandH, false);
    daybook.call('notch:mouse', false);
    setTimeout(() => { if (state.phase === 'hidden') inner.innerHTML = ''; }, 300);
    return;
  }

  if (s.phase === 'peek') {
    // The ring fills toward the moment it asks.
    const mins = () => `${Math.max(1, Math.floor((nowS() - s.since) / 60))}m`;
    inner.innerHTML = `<div class="clickable" data-a="asknow" title="Answer now">${band(nameHtml(s), `<span class="num" id="mins" style="color:${tone.text}">${mins()}</span>${ringSvg(tone)}`, g)}</div>`;
    size(g.width, g.bandH, false);
    const el = nowS() - s.since;
    const need = s.need || 360;
    runRing(Math.min(1, el / need), 1, need - el);
    tickTimer = setInterval(() => { const m = document.getElementById('mins'); if (m) m.textContent = mins(); }, 10000);
  } else if (s.phase === 'ask') {
    // The band stays where it was; a row of buttons appears under it. The ring drains while it waits.
    inner.innerHTML = band(nameHtml(s), `<span class="num" style="color:${tone.text}">${s.minutes}m</span>${ringSvg(tone)}`, g) + questionRow(s);
    size(g.width, g.bandH + ROW_H, true);
    runRing(1, 0, s.timeout || 20);
  } else if (s.phase === 'result') {
    const left = s.tone === 'focus'
      ? `<span class="tick">${CHECK}</span><span style="color:var(--lime)">${esc(s.left)}</span>`
      : `<span>${esc(s.left)}</span>`;
    const color = s.tone === 'work' ? 'var(--lime)' : s.tone === 'neutral' ? 'var(--violet-text)' : 'var(--muted)';
    inner.innerHTML = band(left, `<span style="color:${color}">${esc(s.right)}</span>`, g);
    size(g.width, g.bandH, false);
  } else if (s.phase === 'break') {
    inner.innerHTML = `<div class="clickable" data-a="endbreak" title="End break now">${band(`${CUP}<span>Break</span>`, '<span class="num" id="t"></span>', g, 'color:var(--violet-text)')}</div>`;
    size(g.width, g.bandH, false);
    const upd = () => { const t = document.getElementById('t'); if (t) t.textContent = clock(s.end - nowS()); };
    upd();
    tickTimer = setInterval(upd, 1000);
  }
  island.classList.add('on');
}

daybook.on('notch:state', (s) => {
  state = s;
  render();
});

island.addEventListener('mouseenter', () => daybook.call('notch:mouse', true));
island.addEventListener('mouseleave', () => daybook.call('notch:mouse', false));
island.addEventListener('click', (e) => {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  const a = b.dataset.a;
  if (a === 'asknow') return daybook.call('notch:askNow');
  if (a === 'endbreak') return daybook.call('notch:endBreak');
  if (state.src === 'plan') return daybook.call('notch:plan', a);
  daybook.call('notch:answer', a, {});
});
