let data = null;

function render() {
  if (!data) return;
  const s = data.session;
  const where = data.domain || data.app;
  document.getElementById('msg').innerHTML =
    `<span class="pill"><span class="dot" style="background:${data.color}"></span>${UI.esc(where)} · ${UI.esc(data.category)}</span><br><br>` +
    `This is on your distraction list while you're in a ${s ? UI.esc(s.label.toLowerCase()) : 'focus'} session.`;
  document.getElementById('snooze').textContent = `Allow for ${data.snoozeMinutes} minutes`;
}

function renderRing(st) {
  const s = st && st.session;
  const el = document.getElementById('ring');
  if (!s) return (el.innerHTML = '');
  el.innerHTML = UI.ring(s.elapsed, s.total, { size: 120, thickness: 8, color: `var(--${s.type})` }) +
    `<div class="c num">${UI.clock(s.remaining)}</div>`;
}

daybook.on('blocker:data', (d) => {
  data = d;
  render();
  renderRing({ session: d.session });
});
daybook.on('state', renderRing);
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-a]');
  if (a) daybook.call('blocker:action', a.dataset.a);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || e.key === 'Enter') daybook.call('blocker:action', 'back');
});
