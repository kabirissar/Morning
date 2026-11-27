// Slim always-on-top pill: time since your last break (or the running session's countdown).
const $ = (id) => document.getElementById(id);
let state = null;

function render(s) {
  state = s;
  const tr = s.tracker;
  const sess = s.session;
  let clock;
  let label;
  let color;
  if (sess) {
    clock = UI.clock(sess.remaining);
    label = `${sess.label} left`;
    color = `var(--${sess.type})`;
  } else if (tr.paused) {
    clock = '—';
    label = 'Tracking paused';
    color = 'var(--warn)';
  } else if (tr.onCall) {
    clock = UI.clock(tr.sinceBreak);
    label = `On a call · ${tr.onCall}`;
    color = 'var(--meeting)';
  } else if (tr.idle || tr.locked) {
    clock = '0:00';
    label = 'Away · on a break';
    color = '#a1a1aa';
  } else {
    clock = UI.clock(tr.sinceBreak);
    label = 'Time since last break';
    color = '#c6f432';
  }
  $('clock').textContent = clock;
  $('lbl').textContent = label;
  $('dot').style.setProperty('--c', color);
  $('pill').title = `${UI.dur(s.today.total)} tracked today · double-click to open Morning`;
}

$('dot').addEventListener('click', () => daybook.call('widget:menu'));
$('pill').addEventListener('dblclick', () => daybook.call('window:dashboard', 'calendar'));

// Optional: fade out when the mouse is over it, so you can click what's underneath.
let hoverTimer;
document.addEventListener('mouseenter', () => {
  if (!state || !state.widget.autoHide) return;
  hoverTimer = setTimeout(() => {
    document.body.classList.add('fade');
    daybook.call('widget:hover', true);
  }, 250);
});
document.addEventListener('mouseleave', () => {
  clearTimeout(hoverTimer);
  document.body.classList.remove('fade');
  daybook.call('widget:hover', false);
});

daybook.on('state', render);
daybook.call('state').then(render);
