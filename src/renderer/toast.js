const el = document.getElementById('t');
const ICONS = {
  focus: ['var(--focus)', '◎'], 'focus-end': ['var(--focus)', '✓'], break: ['var(--break)', '☕'], 'break-end': ['var(--break)', '↻'],
  meeting: ['var(--meeting)', '◷'], 'meeting-end': ['var(--meeting)', '◷'], goal: ['var(--good)', '★'], overwork: ['var(--warn)', '!'],
  error: ['var(--bad)', '!'], test: ['var(--accent)', 'D'],
};
let current = null;
daybook.on('toast:data', (t) => {
  current = t;
  const [color, icon] = ICONS[t.kind] || ['var(--accent)', '•'];
  let stats = '';
  if (t.stats && t.stats.duration) {
    stats = `<div class="stats"><div><b class="num">${UI.dur(t.stats.duration)}</b><span>duration</span></div>
      <div><b class="num">${t.stats.focusPercent}%</b><span>focused</span></div>
      <div><b class="num">${UI.dur(t.stats.focus)}</b><span>focus time</span></div></div>`;
  }
  el.innerHTML = `<div class="badge" style="background:${color}">${icon}</div>
    <div class="body"><div class="title">${UI.esc(t.title)}</div><div class="msg">${UI.esc(t.message || '')}</div>${stats}
    ${t.actions && t.actions.length ? `<div class="acts">${t.actions.map((a, i) => `<button class="btn sm ${a.primary ? 'primary' : ''}" data-i="${i}">${UI.esc(a.label)}</button>`).join('')}</div>` : ''}
    </div><button class="x" data-i="-1" title="Dismiss">✕</button>`;
  el.style.animation = 'none';
  el.offsetHeight;
  el.style.animation = '';
  requestAnimationFrame(() => daybook.call('toast:resize', el.getBoundingClientRect().height + 18));
  if (t.sounds && !t.compact) UI.sound();
});
el.addEventListener('click', (e) => {
  const b = e.target.closest('[data-i]');
  if (!b || !current) return;
  const i = Number(b.dataset.i);
  daybook.call('toast:action', current.id, i >= 0 ? current.actions[i].action : '');
});
