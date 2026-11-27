// First-run setup: name → role → how tracking works → preferences → what's inside → access. Tracking starts only after "Start Morning".
const { esc } = UI;
const card = document.getElementById('card');
const STEPS = ['About you', 'Your role', 'How tracking works', 'Preferences', "What's inside", 'Access'];
const ACCESS = STEPS.length - 1; // the permissions step is always last
const ROLES = ['Marketing', 'Sales', 'Design', 'Engineering', 'Product', 'Founder', 'Operations', 'Recruiting', 'Other'].map((r) => [r, r]);
const I = (d) => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  Marketing: I('<path d="M3 8v4l9 4V4L3 8z"/><path d="M12 7h2a3 3 0 0 1 0 6h-2M5.5 12.5 7 17"/>'),
  Sales: I('<path d="M3 15l5-5 3 3 6-6"/><path d="M13 7h4v4"/>'),
  Design: I('<path d="M12 3l5 5-8.5 8.5L3 17l.5-5.5L12 3z"/><path d="M10 5l5 5"/>'),
  Engineering: I('<path d="M7 6l-4 4 4 4M13 6l4 4-4 4M11 4l-2 12"/>'),
  Product: I('<path d="M10 2.5l7 4v7l-7 4-7-4v-7l7-4z"/><path d="M3 6.5l7 4 7-4M10 10.5v7"/>'),
  Founder: I('<path d="M10 2.5l2.3 4.7 5.2.8-3.8 3.7.9 5.1L10 14.4l-4.6 2.4.9-5.1L2.5 8l5.2-.8L10 2.5z"/>'),
  Operations: I('<circle cx="10" cy="10" r="2.5"/><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4"/>'),
  Recruiting: I('<circle cx="8" cy="7" r="3"/><path d="M2.5 17c.8-3 3-4.5 5.5-4.5s4.7 1.5 5.5 4.5M15 6v5M12.5 8.5h5"/>'),
  Other: I('<circle cx="5" cy="10" r="1"/><circle cx="10" cy="10" r="1"/><circle cx="15" cy="10" r="1"/>'),
  pause: I('<path d="M7 4.5v11M13 4.5v11"/>'),
  phone: I('<path d="M5 3h3l1.5 4-2 1.2a9 9 0 0 0 4.3 4.3l1.2-2 4 1.5v3a2 2 0 0 1-2 2A13 13 0 0 1 3 5a2 2 0 0 1 2-2z"/>'),
  lock: I('<rect x="4" y="9" width="12" height="8.5" rx="2"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/>'),
  quiet: I('<path d="M6.5 15.5h7M8.5 17.5h3M5 13.5l1-1.5V8a4 4 0 0 1 7.2-2.4M15 8v4l1 1.5H8M3 3l14 14"/>'),
  window: I('<rect x="2.5" y="3.5" width="15" height="13" rx="2"/><path d="M2.5 7h15M5 5.2h.01M7 5.2h.01"/>'),
  globe: I('<circle cx="10" cy="10" r="7.5"/><path d="M2.5 10h15M10 2.5c2.2 2.3 2.2 12.7 0 15M10 2.5c-2.2 2.3-2.2 12.7 0 15"/>'),
  calendar: I('<rect x="3" y="4" width="14" height="13" rx="2"/><path d="M3 8h14M7 2.5v3M13 2.5v3M6.5 11h3M6.5 14h6"/>'),
  tasks: I('<path d="M3.5 5.5l1.5 1.5 2.5-3M3.5 11.5l1.5 1.5 2.5-3M10 5.5h6.5M10 11.5h6.5M10 16h4"/>'),
  notch: I('<rect x="2.5" y="3" width="15" height="11" rx="2"/><path d="M7 3v1.5a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1V3M7 17h6"/>'),
  agent: I('<path d="M10 2.5l1.6 4.4 4.4 1.6-4.4 1.6L10 14.5l-1.6-4.4L4 8.5l4.4-1.6L10 2.5z"/><path d="M15.5 13.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z"/>'),
  moon: I('<path d="M15.5 12.5A6.5 6.5 0 0 1 7.5 4.5a6.5 6.5 0 1 0 8 8z"/>'),
};
const S = { step: 0, name: '', role: '', launchAtLogin: true, widget: true, perm: null, browsers: null, testing: false };
let pollTimer = null;

const eyebrow = () => `<div class="eyebrow">Step ${S.step + 1} of ${STEPS.length}</div>`;

function go(step) {
  S.step = step;
  clearInterval(pollTimer);
  card.style.animation = 'none';
  card.offsetHeight;
  card.style.animation = '';
  [stepName, stepRole, stepTracking, stepPrefs, stepTour, stepAccess][step]();
}

// Bottom bar, as in Midnight Manifestations: a round back button on the left, a round lime
// "next" on the right, and a wide lime pill for the final "Start Morning".
const ARROW = (d) => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
function actions(nextLabel, { back = true, disabled = false } = {}) {
  const last = S.step === ACCESS;
  return `<div class="ob-actions">${back ? `<button class="ob-round" data-a="back" aria-label="Back">${ARROW('M12 4.5 6.5 10l5.5 5.5')}</button>` : '<span></span>'}
    ${last
      ? `<button class="ob-pill" data-a="next" ${disabled ? 'disabled' : ''}>${nextLabel}</button>`
      : `<button class="ob-round solid" data-a="next" aria-label="${nextLabel}" ${disabled ? 'disabled' : ''}>${ARROW('M8 4.5 13.5 10 8 15.5')}</button>`}</div>`;
}

// 1. Name
function stepName() {
  card.innerHTML = `<h1>Let's set up Morning</h1>
    <p class="lead">First, what should we call you?</p>
    <input class="input big-input" id="name" placeholder="Your first name" maxlength="60" value="${esc(S.name)}" autocomplete="given-name">
    ${actions('Continue', { back: false, disabled: !S.name.trim() })}`;
  const inp = document.getElementById('name');
  inp.focus();
  inp.addEventListener('input', () => {
    S.name = inp.value;
    card.querySelector('[data-a=next]').disabled = !S.name.trim();
  });
}

// 2. Role
function stepRole() {
  const known = ROLES.some(([, r]) => r === S.role);
  card.innerHTML = `${eyebrow()}<h1>Nice to meet you, ${esc(S.name.trim())}. What do you do?</h1>
    <p class="lead">This sets sensible defaults, like counting LinkedIn as work for marketing and sales. You can change it later.</p>
    <div class="roles">${ROLES.map(([e, r]) => `<button class="role ${S.role === r || (r === 'Other' && S.role && !known) ? 'on' : ''}" data-role="${esc(r)}"><span class="e">${ICONS[r]}</span><b>${esc(r)}</b></button>`).join('')}</div>
    <input class="input big-input ${S.role && !known ? '' : 'hidden'}" id="other" placeholder="Your role" value="${known ? '' : esc(S.role)}">
    ${actions('Continue', { disabled: !S.role.trim() })}`;
  const other = document.getElementById('other');
  other.addEventListener('input', () => {
    S.role = other.value;
    card.querySelector('[data-a=next]').disabled = !S.role.trim();
  });
}

// 3. How tracking works
function stepTracking() {
  const B = (c, t, cls = '') => `<div class="pv-b ${cls}" style="--c:${c}">${t}</div>`;
  card.innerHTML = `${eyebrow()}<h1>Your day, filled in automatically</h1>
    <p class="lead">Nothing to start or stop. Morning notes which app, website and window you're using and builds your calendar from it.</p>
    <div class="preview"><div class="pv-grid">
      <span></span><span class="h">Apps</span><span class="h">Time entries</span><span class="h">Calls</span>
      <span class="pv-time">9:00</span>${B('#a78bfa', 'Google Docs')}${B('#a78bfa', '<b>Q4 Campaign Plan</b><span>Worked on “Q4 Campaign Plan” with time in Slack</span>', 'e')}<span></span>
      <span class="pv-time">9:45</span>${B('#ff4fa3', 'Figma')}${B('#ff4fa3', '<b>Landing page v3</b><span>Design work in Figma</span>', 'e')}<span></span>
      <span class="pv-time">10:30</span>${B('#4de8ff', 'WhatsApp')}${B('#ff4fa3', '<b>Call · Weekly sync</b><span>On a call in Zoom</span>', 'e')}${B('#ff4fa3', 'Zoom · 25m', 'call')}
    </div></div>
    <div class="facts">
      <div><span class="ic">${ICONS.pause}</span><span><b>Pauses when away</b>5 idle minutes is a break.</span></div>
      <div><span class="ic">${ICONS.phone}</span><span><b>Calls included</b>WhatsApp, Zoom, Teams, Meet.</span></div>
      <div><span class="ic">${ICONS.lock}</span><span><b>Stays on this Mac</b>Nothing is uploaded.</span></div>
      <div><span class="ic">${ICONS.quiet}</span><span><b>Never interrupts</b>No pop-ups.</span></div>
    </div>
    ${actions('Continue')}`;
}

// 4. Two switches, on their own screen
function stepPrefs() {
  card.innerHTML = `${eyebrow()}<h1>A couple of preferences</h1>
    <p class="lead">You can change these any time in Settings.</p>
    <div class="opts">
      <label class="opt"><span>Start Morning when I log in<span class="h">Recommended, so every day is tracked.</span></span>
        <span class="switch"><input type="checkbox" id="login" ${S.launchAtLogin ? 'checked' : ''}><span></span></span></label>
      <label class="opt"><span>Show the “time since last break” pill<span class="h">A small timer in the top-right corner.</span></span>
        <span class="switch"><input type="checkbox" id="widget" ${S.widget ? 'checked' : ''}><span></span></span></label>
    </div>
    ${actions('Continue')}`;
  document.getElementById('login').onchange = (e) => (S.launchAtLogin = e.target.checked);
  document.getElementById('widget').onchange = (e) => (S.widget = e.target.checked);
}

// 5. What's inside: a short tour of everything beyond the calendar.
function stepTour() {
  const F = (ic, title, text) => `<div><span class="ic">${ICONS[ic]}</span><span><b>${title}</b>${text}</span></div>`;
  card.innerHTML = `${eyebrow()}<h1>What's inside</h1>
    <p class="lead">The calendar fills in on its own. The rest is there when you want it.</p>
    <div class="facts tour">
      ${F('calendar', 'Calendar', 'Hover a block to see the pages inside it.')}
      ${F('tasks', 'Tasks', 'Suggested every Sunday from what you worked on.')}
      ${F('notch', 'Notch reminders', 'A short note at the top of the screen when planned time ends.')}
      ${F('agent', 'AI agents', 'See when Claude Code or Codex worked, and when they finish.')}
      ${F('moon', 'Night mode', 'Pull the lamp cord for Midnight Manifestations.')}
      ${F('lock', 'All on this Mac', 'Nothing leaves this laptop unless you turn on backup.')}
    </div>
    ${actions('Continue')}`;
}

// 6. Access
async function refreshPerm() {
  const before = JSON.stringify(S.perm);
  try {
    S.perm = await daybook.call('perm:status');
  } catch {
    S.perm = { accessibility: false, browsers: [] };
  }
  // Redraw only when a permission actually changed, so a click never lands mid-redraw.
  if (S.step === ACCESS && JSON.stringify(S.perm) !== before) drawAccess();
}

function stepAccess() {
  drawAccess();
  refreshPerm();
  pollTimer = setInterval(refreshPerm, 1500);
}

function drawAccess() {
  const ax = S.perm && S.perm.accessibility;
  const open = (S.perm && S.perm.browsers) || [];
  const tested = S.browsers || [];
  const statusOf = (id) => (tested.find((b) => b.id === id) || {}).status;
  card.innerHTML = `${eyebrow()}<h1>Give Morning access</h1>
    <p class="lead">macOS asks you to approve two things. Morning reads names and addresses only, never what you type or see.</p>
    <div class="perm"><span class="ic">${ICONS.window}</span><div class="grow"><h4>Window titles</h4>
      <p>So Morning can tell “Q4 Plan.docx” from “Netflix”.</p>
      ${ax ? '' : `<ol><li>Click <b>Open settings</b>.</li><li>Switch on <b>Morning</b> in the list (it's called <b>Electron</b> if you run Morning from code).</li><li>Come back here — this updates by itself.</li></ol>`}</div>
      ${ax ? '<span class="status ok">✓ Allowed</span>' : '<button class="btn primary sm" data-a="ax">Open settings</button>'}</div>
    <div class="perm"><span class="ic">${ICONS.globe}</span><div class="grow"><h4>Websites in your browser</h4>
      <p>Reads only the address of the tab you're looking at, so your time is sorted by website.</p>
      ${open.length ? `<div class="blist">${open.map((b) => {
        const st = statusOf(b.id);
        return `<span class="pill">${esc(b.name)} ${st === 'allowed' ? '<span class="status ok">✓</span>' : st === 'denied' ? '<span class="status bad">not allowed</span>' : ''}</span>`;
      }).join('')}</div>` : '<p style="margin-top:8px">No browser is open right now. The first time you use Chrome, Safari or Arc, macOS will ask — just click <b>OK</b>.</p>'}
      ${tested.some((b) => b.status === 'denied') ? '<div class="warnbox">One was blocked. Open <b>System Settings → Privacy & Security → Automation</b>, find Morning and switch the browser on. <a data-a="auto">Open it</a></div>' : ''}</div>
      ${open.length ? `<button class="btn ${tested.length ? '' : 'primary'} sm" data-a="browsers" ${S.testing ? 'disabled' : ''}>${S.testing ? 'Waiting for you…' : tested.length ? 'Check again' : 'Allow browsers'}</button>` : ''}</div>
    ${ax ? '' : '<div class="warnbox">Without window titles Morning still tracks which apps you use, but your calendar will be much less detailed. You can allow it later in Settings.</div>'}
    ${actions('Start Morning')}`;
}

card.addEventListener('click', async (e) => {
  const r = e.target.closest('[data-role]');
  if (r) {
    const role = r.dataset.role;
    card.querySelectorAll('.role').forEach((x) => x.classList.toggle('on', x === r));
    const other = document.getElementById('other');
    if (role === 'Other') {
      other.classList.remove('hidden');
      other.focus();
      S.role = other.value;
    } else {
      other.classList.add('hidden');
      S.role = role;
    }
    card.querySelector('[data-a=next]').disabled = !S.role.trim();
    return;
  }
  const b = e.target.closest('[data-a]');
  if (!b) return;
  const a = b.dataset.a;
  if (a === 'back') return go(S.step - 1);
  if (a === 'next') {
    if (S.step < ACCESS) return go(S.step + 1);
    b.disabled = true;
    b.textContent = 'Starting…';
    clearInterval(pollTimer);
    return daybook.call('onboarding:finish', { name: S.name, role: S.role, launchAtLogin: S.launchAtLogin, widget: S.widget });
  }
  if (a === 'ax') {
    await daybook.call('perm:accessibility');
    return;
  }
  if (a === 'auto') return daybook.call('perm:automation');
  if (a === 'browsers') {
    S.testing = true;
    drawAccess();
    try {
      S.browsers = await daybook.call('perm:test-browsers');
    } catch {
      S.browsers = [];
    }
    S.testing = false;
    drawAccess();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || S.step === ACCESS) return;
  const next = card.querySelector('[data-a=next]');
  if (next && !next.disabled) next.click();
});

(async function init() {
  try {
    const s = await daybook.call('settings:get');
    S.name = (s.profile && s.profile.name) || '';
    S.role = (s.profile && s.profile.role) || '';
    S.launchAtLogin = s.launchAtLogin || true;
    S.widget = s.widget ? s.widget.enabled !== false : true;
  } catch {}
  go(0);
})();
