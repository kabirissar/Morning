// Collapsible panels for Morning (and Midnight Manifestations).
// - Sidebar: a toggle next to the window buttons hides/shows the left sidebar (remembered).
// - Calendar summary: a toggle in the header tools hides/shows the right summary panel (remembered).
(() => {
  const KEY_SIDE = 'mm-side-off', KEY_CAL = 'mm-calside-off';
  const get = k => { try { return localStorage.getItem(k) === '1'; } catch { return false; } };
  const set = (k, v) => { try { localStorage.setItem(k, v ? '1' : '0'); } catch {} };
  const body = document.body;

  const PANEL_L = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2.5"/><path d="M6 3v10"/></svg>';
  const PANEL_R = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2.5"/><path d="M10 3v10"/></svg>';

  // ---------- left sidebar ----------
  body.classList.toggle('side-off', get(KEY_SIDE));
  const sideBtn = document.createElement('button');
  sideBtn.className = 'ly-sidebtn';
  sideBtn.innerHTML = PANEL_L;
  const label = () => { const off = body.classList.contains('side-off'); sideBtn.title = off ? 'Show sidebar' : 'Hide sidebar'; sideBtn.setAttribute('aria-pressed', String(!off)); };
  const toggleSide = (v = !body.classList.contains('side-off')) => { body.classList.toggle('side-off', v); set(KEY_SIDE, v); label(); };
  sideBtn.addEventListener('click', () => toggleSide());
  label();
  body.appendChild(sideBtn);
  // Cmd/Ctrl + \ toggles the sidebar, like most Mac apps
  addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); toggleSide(); } });
  window.MorningLayout = { toggleSide };

  // ---------- calendar summary panel ----------
  body.classList.toggle('calside-off', get(KEY_CAL));
  const tools = document.getElementById('tools');
  function addCalBtn() {
    if (!tools || !document.querySelector('#page .cal') || tools.querySelector('.ly-calbtn')) return;
    const b = document.createElement('button');
    b.className = 'btn sm ly-calbtn';
    b.innerHTML = PANEL_R;
    const lab = () => { const off = body.classList.contains('calside-off'); b.title = off ? 'Show summary' : 'Hide summary'; b.setAttribute('aria-pressed', String(!off)); };
    b.addEventListener('click', () => { const v = !body.classList.contains('calside-off'); body.classList.toggle('calside-off', v); set(KEY_CAL, v); lab(); });
    lab();
    tools.appendChild(b);
  }
  const page = document.getElementById('page');
  // a hover popover from the calendar must not survive a page change (it used to stay stuck on screen)
  const dropPop = () => { const p = document.getElementById('calpop'); if (p) p.remove(); document.querySelectorAll('.blk.lift').forEach(b => b.classList.remove('lift')); };
  const mo = new MutationObserver(muts => { if (muts.some(m => m.target === page)) dropPop(); addCalBtn(); });
  addEventListener('blur', dropPop);
  if (tools) mo.observe(tools, { childList: true });
  if (page) mo.observe(page, { childList: true });
  addCalBtn();
})();
