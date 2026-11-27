// Tasks: a backlog built from what you actually worked on, plus a weekly plan.
//  - "Review last week": Morning suggests tasks from the past 7 days of activity (sheets,
//    tools, articles). Keep, rename, fold into another task, or skip each one.
//  - Each task keeps its status, hours left, notes and links; time spent updates by itself.
//  - "This week's plan": time set aside on Morning's own calendar. Edit any block.
//  - Clearing a task deletes it for good; deleting the tracked activity behind it is optional.
// Uses the dashboard's shared helpers (S, PAGES, AFTER, $, esc, dur, flash, render).

const STATUS = [['doing', 'In progress'], ['todo', 'To do'], ['waiting', 'Waiting'], ['done', 'Done']];
const STATUS_NAME = Object.fromEntries(STATUS);
const LENGTHS = [15, 30, 45, 60, 75, 90, 120, 150, 180, 240];
const ESTIMATES = [0, 30, 60, 90, 120, 180, 240, 300, 360, 480, 600, 900, 1200];
const T = { open: new Set(), review: null, sug: null, data: null, blocks: [] };

const hrs = (mins) => (!mins ? '—' : mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ''}`);
const shortDay = (d) => UI.niceDate(d, { weekday: 'short' });
const hhmm = (ts) => { const d = new Date(ts * 1000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const atTime = (date, v) => { const [h, m] = v.split(':').map(Number); const d = UI.parseDate(date); d.setHours(h, m, 0, 0); return Math.floor(d / 1000); };
const linkIcon = (l, color = 'var(--lime)') => {
  let domain = '';
  try { domain = new URL(l.url).hostname; } catch {}
  return UI.avatar(domain || l.title || '?', color, { domain, url: l.url });
};
const linkRow = (l, { remove } = {}) => `<div class="tk-link">
  <a data-ext="${esc(l.url)}" title="Open ${esc(l.url)}">${linkIcon(l)}<span class="tk-lt">${esc(l.title || shortUrl(l.url))}</span><span class="tk-lu">${esc(shortUrl(l.url))}</span></a>
  <span class="faint small num">${l.seconds ? dur(l.seconds) : ''}</span>
  ${remove ? `<button class="icon-x" data-tk="unlink" data-url="${esc(l.url)}" title="Remove link">×</button>` : ''}</div>`;
const estSelect = (val, attrs) => `<select class="input tk-est" ${attrs}>${[...new Set([...ESTIMATES, val])].sort((a, b) => a - b).map((m) => `<option value="${m}" ${m === val ? 'selected' : ''}>${m ? hrs(m) : 'Not set'}</option>`).join('')}</select>`;

PAGES.tasks = async () => {
  const ws = UI.weekStart(UI.dateStr());
  $('subtitle').textContent = `What you're working on · week of ${UI.niceDate(ws, { day: 'numeric', month: 'short' })}`;
  $('tools').innerHTML = `<button class="btn sm" data-tk="review">Review last week</button><button class="btn primary sm" data-tk="new">+ New task</button>`;
  const [data, blocks] = await Promise.all([daybook.call('tasks:list'), daybook.call('plan:week', ws)]);
  T.data = data;
  T.blocks = blocks;
  // The weekly review opens by itself while it's due (from Sunday night until you finish it).
  if (T.review == null) T.review = data.review.due;
  if (T.review && !T.sug) T.sug = await daybook.call('tasks:suggest', 7);
  return `<div class="tk">
    <div class="tk-main">${T.review ? reviewHtml(data) : data.review.due ? '<div class="banner tk-due"><div class="grow"><b>Your weekly review is ready.</b> <span class="muted">Sort last week\'s work into tasks and plan the week ahead.</span></div><button class="btn primary sm" data-tk="review">Start review</button></div>' : ''}${!data.review.enough && !data.tasks.length ? firstWeekHtml(data) : ''}${listHtml(data.tasks)}</div>
    <aside class="tk-side">${planHtml(data.tasks, blocks, ws)}</aside>
  </div>`;
};

function firstWeekHtml(d) {
  const since = d.review.firstEvent ? UI.niceDate(UI.dayOf(d.review.firstEvent), { weekday: 'long', day: 'numeric', month: 'short' }) : 'today';
  return `<div class="banner"><div class="grow"><b>Your first week is for tracking.</b> <span class="muted">Morning has been recording since ${esc(since)}. After a full week it will suggest tasks from what you worked on, on Sunday evening. You can add tasks by hand any time.</span></div></div>`;
}

// ---------- review ----------
// "Mon, Tue, Thu" for a few days; "6 days, last Tue" when there are more.
function daysText(days) {
  if (days.length <= 4) return days.map(shortDay).join(', ');
  return `${days.length} days, last ${shortDay(days[days.length - 1])}`;
}
// Up to 3 of the suggestion's pages, labelled by page name (or address when the name repeats).
function chips(s) {
  const seen = new Set();
  const out = [];
  for (const l of s.links) {
    let label = l.title && l.title !== s.title ? l.title : shortUrl(l.url);
    if (seen.has(label)) label = shortUrl(l.url);
    if (seen.has(label)) continue;
    seen.add(label);
    out.push(`<a class="tk-chip" data-ext="${esc(l.url)}" title="${esc(l.url)}">${esc(label)}</a>`);
    if (out.length === 3) break;
  }
  return out.join('');
}
function reviewHtml(d) {
  const sug = T.sug || [];
  const open = d.tasks.filter((t) => t.status !== 'done');
  const rows = sug.map((s, i) => `<div class="tk-sug" data-i="${i}">
      ${s.kind === 'agent' ? UI.avatar(s.app, 'var(--violet)', { app: s.app }) : UI.avatar(s.domain || s.product, catColor(s.category), { domain: s.domain, url: s.url, app: s.domain ? null : s.app })}
      <div class="tk-sug-b">
        <input class="tk-title-in" data-sug-title="${i}" value="${esc(s.title)}" aria-label="Task name">
        <div class="muted small">${s.kind === 'agent'
          ? `${esc(s.product)} · ${dur(s.seconds)} of agent work · ${s.sessions} session${s.sessions === 1 ? '' : 's'} · ${daysText(s.days)}`
          : `${esc(s.kind === 'tool' ? catName(s.category) : s.product)} · ${dur(s.seconds)} · ${daysText(s.days)}${s.kind === 'page' ? ' · reading' : ''}`}</div>
        <div class="tk-chips">${s.kind === 'agent' ? `<span class="tk-chip tk-folder" title="${esc(s.folder)}">${esc(s.folder.replace(/^\/Users\/[^/]+/, '~'))}</span>` : chips(s)}</div>
      </div>
      <div class="tk-sug-a">
        <label class="faint small">Hours left ${estSelect(s.estimate, `data-sug-est="${i}"`)}</label>
        <div class="tk-btns">
          <button class="btn primary sm" data-tk="keep" data-i="${i}">Add task</button>
          ${open.length ? `<select class="input tk-merge" data-tk-merge="${i}"><option value="">Add to…</option>${open.map((t) => `<option value="${t.id}">${esc(t.title)}</option>`).join('')}</select>` : ''}
          <button class="btn ghost sm" data-tk="skip" data-i="${i}">Skip</button>
        </div>
      </div></div>`).join('');
  return `<div class="card tk-review">
    <h3>Last week's work <span class="right muted small">${sug.length ? `${sug.length} found` : ''}</span></h3>
    <div class="muted small" style="margin:-8px 0 12px">From your activity over the past 7 days. Keep the ones that are real tasks, so you can find them (and their sheets) later.</div>
    ${sug.length ? rows : '<div class="empty">Nothing new to sort. Everything you worked on is already a task, or skipped.</div>'}
    <div class="tk-review-f">
      ${sug.length > 1 ? '<button class="btn sm" data-tk="keep-all">Add all as tasks</button>' : ''}
      <span class="grow"></span>
      <button class="btn sm" data-tk="review-done">Done reviewing</button>
    </div></div>`;
}

// ---------- task list ----------
function listHtml(tasks) {
  if (!tasks.length) {
    return `<div class="card"><div class="empty">No tasks yet.<br><span class="small">Use <b>Review last week</b> to turn what you worked on into tasks, or <b>+ New task</b>.</span></div></div>`;
  }
  return STATUS.map(([st, name]) => {
    const list = tasks.filter((t) => t.status === st);
    if (!list.length) return '';
    const closed = st === 'done' && !T.showDone;
    return `<div class="tk-group">
      <div class="tk-gh"><span class="tk-dot s-${st}"></span>${name} <span class="faint">${list.length}</span>
        ${st === 'done' ? `<span class="grow"></span><button class="btn ghost sm" data-tk="toggle-done">${closed ? 'Show' : 'Hide'}</button><button class="btn ghost sm danger" data-tk="clear-done">Clear done tasks…</button>` : ''}</div>
      ${closed ? '' : list.map(taskHtml).join('')}</div>`;
  }).join('');
}

function taskHtml(t) {
  const open = T.open.has(t.id);
  const main = t.links[0];
  const last = t.last ? (UI.dayOf(t.last) === UI.dateStr() ? 'today' : UI.niceDate(UI.dayOf(t.last), { weekday: 'short', day: 'numeric', month: 'short' })) : null;
  const meta = [
    t.total ? `${dur(t.total)} spent` : t.agentTotal ? '' : 'No tracked time yet',
    t.agentWeek ? `${dur(t.agentWeek)} agent this week` : t.agentTotal ? `${dur(t.agentTotal)} agent` : '',
    t.week ? `${dur(t.week)} this week` : '',
    t.planned ? `${dur(t.planned)} planned` : '',
    last ? `last worked ${last}` : '',
  ].filter(Boolean).join(' · ');
  return `<div class="tk-task ${open ? 'open' : ''} ${t.status === 'done' ? 'is-done' : ''}" data-id="${t.id}">
    <div class="tk-row">
      <select class="tk-status s-${t.status}" data-tk-status="${t.id}" aria-label="Status">${STATUS.map(([k, n]) => `<option value="${k}" ${k === t.status ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <button class="tk-name" data-tk="expand" data-id="${t.id}"><b>${esc(t.title)}</b><span class="muted small">${meta}</span></button>
      <span class="tk-left" title="Hours left">${estSelect(t.estimate, `data-tk-est="${t.id}"`)}</span>
      ${main ? `<a class="btn ghost sm" data-ext="${esc(main.url)}" title="Open ${esc(main.url)}">Open</a>` : '<span></span>'}
    </div>
    ${open ? `<div class="tk-detail">
      <label class="faint small">Name</label><input class="input" data-tk-title="${t.id}" value="${esc(t.title)}">
      <label class="faint small">Notes</label><textarea class="input" rows="3" data-tk-notes="${t.id}" placeholder="Status, who's waiting on it, next step…">${esc(t.notes)}</textarea>
      <label class="faint small">Links${t.days.length ? ` · worked on ${daysText(t.days)}` : ''}</label>
      <div class="tk-links">${t.links.length ? t.links.map((l) => linkRow(l, { remove: l.manual })).join('') : '<div class="faint small">No links yet.</div>'}
        ${(t.folders || []).map((f) => `<div class="tk-link"><span class="tk-agentf">${UI.avatar('Claude', 'var(--violet)', { app: 'Claude' })}<span class="tk-lt">AI agents</span><span class="tk-lu">${esc(f.replace(/^\/Users\/[^/]+/, '~'))}</span></span><span class="faint small num">${t.agentTotal ? dur(t.agentTotal) : ''}</span><span></span></div>`).join('')}</div>
      <div class="tk-addlink"><input class="input" placeholder="Paste a link (a sheet, doc or page) — its time counts toward this task" data-tk-link="${t.id}"><button class="btn sm" data-tk="addlink" data-id="${t.id}">Add link</button></div>
      <div class="tk-detail-f"><button class="btn sm" data-tk="plan-one" data-id="${t.id}">+ Block time</button><span class="grow"></span><button class="btn ghost sm danger" data-tk="clear" data-id="${t.id}">Clear task…</button></div>
    </div>` : ''}
  </div>`;
}

// ---------- weekly plan ----------
function planHtml(tasks, blocks, ws) {
  const s = S.settings.tasks || {};
  const now = Date.now() / 1000;
  const openTasks = tasks.filter((t) => t.status !== 'done');
  const todayStr = UI.dateStr();
  let body = '';
  if (!blocks.length) {
    body = `<div class="empty" style="padding:18px 6px">${openTasks.length ? `Nothing blocked yet.<br><span class="small">Morning can set aside time for your open tasks between ${esc(s.start || '10:00')}–${esc(s.end || '18:00')}, up to ${s.hoursPerDay || 4}h a day. You can change every block.</span>` : 'Add some tasks first, then Morning can plan time for them.'}</div>
      ${openTasks.length ? '<button class="btn primary sm" style="width:100%" data-tk="plan">Block time for my tasks</button>' : ''}`;
  } else {
    for (let i = 0; i < 7; i++) {
      const date = UI.addDays(ws, i);
      const day = blocks.filter((b) => UI.dayOf(b.start) === date);
      if (!day.length && date < todayStr) continue;
      if (!day.length && !(s.days || [1, 2, 3, 4, 5]).includes(UI.parseDate(date).getDay())) continue;
      const total = day.reduce((n, b) => n + b.end - b.start, 0);
      body += `<div class="pl-day ${date === todayStr ? 'today' : ''} ${date < todayStr ? 'past' : ''}">
        <div class="pl-dh">${date === todayStr ? 'Today' : UI.niceDate(date, { weekday: 'long' })} <span class="faint">${UI.niceDate(date, { day: 'numeric', month: 'short' })}</span><span class="grow"></span><span class="faint small num">${total ? dur(total) : ''}</span></div>
        ${day.map((b) => {
          const past = b.end <= now;
          const len = Math.round((b.end - b.start) / 60);
          return `<div class="pl-b ${past ? 'past' : ''} ${b.start <= now && now < b.end ? 'now' : ''} ${b.status === 'done' ? 'done' : ''}" data-b="${b.id}">
            <input type="time" class="input pl-t" value="${hhmm(b.start)}" data-pl-start="${b.id}" ${past ? 'disabled' : ''} aria-label="Start time">
            <select class="input pl-len" data-pl-len="${b.id}" ${past ? 'disabled' : ''} aria-label="Length">${[...new Set([...LENGTHS, len])].sort((a, c) => a - c).map((m) => `<option value="${m}" ${m === len ? 'selected' : ''}>${m < 60 ? m + 'm' : `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}`}</option>`).join('')}</select>
            <span class="pl-n" title="${esc(b.title)}">${esc(b.title)}</span>
            <button class="icon-x" data-tk="unplan" data-b="${b.id}" title="Remove this block">×</button></div>`;
        }).join('')}
        ${date >= todayStr && openTasks.length ? `<button class="pl-add" data-tk="add-block" data-date="${date}">+ Add block</button>` : ''}
      </div>`;
    }
    body += `<div class="pl-f"><button class="btn sm" data-tk="plan">Re-plan the rest of the week</button></div>`;
  }
  return `<div class="card pl"><h3>This week's plan <span class="right muted small">on Morning's calendar</span></h3>
    <div class="muted small" style="margin:-8px 0 10px">${S.settings.tasks && S.settings.tasks.reminders === false ? 'Reminders are off (Settings → Tasks &amp; planning).' : `The notch lets you know ${s.warnMinutes || 5} minutes before a block ends, and what's next.`}</div>
    ${body}</div>`;
}

// ---------- dialogs ----------
function modal(html) {
  closeModal();
  const m = document.createElement('div');
  m.className = 'tk-modal';
  m.id = 'tkmodal';
  m.innerHTML = `<div class="tk-dlg" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(m);
  m.addEventListener('mousedown', (e) => { if (e.target === m) closeModal(); });
  const f = m.querySelector('input, select, button.primary');
  if (f) f.focus();
  return m;
}
function closeModal() {
  const m = $('tkmodal');
  if (m) m.remove();
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

async function clearDialog(ids, label) {
  const m = modal(`<h3>Clear ${esc(label)}?</h3>
    <p class="muted">The task${ids.length > 1 ? 's' : ''}, notes, links and planned time will be deleted for good.</p>
    <label class="tk-wipe"><input type="checkbox" id="tkwipe"> <span>Also delete the tracked activity behind ${ids.length > 1 ? 'them' : 'it'}<span class="faint small" id="tkwipeinfo">Checking…</span></span></label>
    <div class="tk-dlg-f"><button class="btn sm" data-m="cancel">Cancel</button><button class="btn sm danger-fill" data-m="ok">Clear</button></div>`);
  const info = m.querySelector('#tkwipeinfo');
  daybook.call('tasks:clear-preview', ids).then((p) => {
    if (!info.isConnected) return;
    info.textContent = p.events
      ? `${dur(p.seconds)} of activity${p.from ? `, ${UI.niceDate(p.from, { day: 'numeric', month: 'short' })}${p.to !== p.from ? ` – ${UI.niceDate(p.to, { day: 'numeric', month: 'short' })}` : ''}` : ''}. Your work time on those days goes down. This can't be undone.`
      : 'No tracked activity is linked to this.';
    if (!p.events) m.querySelector('#tkwipe').disabled = true;
  });
  m.onclick = async (e) => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    if (b.dataset.m === 'cancel') return closeModal();
    const wipe = m.querySelector('#tkwipe').checked;
    const r = await daybook.call('tasks:clear', ids, wipe);
    closeModal();
    ids.forEach((id) => T.open.delete(id));
    flash(`Cleared ${r.tasks} task${r.tasks === 1 ? '' : 's'}${r.events ? ' and its activity' : ''}`);
    render();
  };
}

function newTaskDialog() {
  const m = modal(`<h3>New task</h3>
    <label class="faint small">Name</label><input class="input" id="nt-title" placeholder="e.g. Build EP Moulders lead list">
    <label class="faint small">Link (optional)</label><input class="input" id="nt-link" placeholder="Paste the sheet, doc or page you'll work in">
    <label class="faint small">Hours left</label>${estSelect(120, 'id="nt-est"')}
    <div class="tk-dlg-f"><button class="btn sm" data-m="cancel">Cancel</button><button class="btn primary sm" data-m="ok">Add task</button></div>`);
  const save = async () => {
    const title = m.querySelector('#nt-title').value.trim();
    if (!title) return m.querySelector('#nt-title').focus();
    const id = await daybook.call('tasks:add', { title, estimate: Number(m.querySelector('#nt-est').value) });
    const link = m.querySelector('#nt-link').value.trim();
    if (link) await daybook.call('tasks:update', id, { addLink: { url: /^https?:\/\//.test(link) ? link : 'https://' + link } });
    closeModal();
    render();
  };
  m.onclick = (e) => {
    const b = e.target.closest('[data-m]');
    if (b) return b.dataset.m === 'cancel' ? closeModal() : save();
  };
  m.onkeydown = (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') save(); };
}

function addBlockDialog(date, taskId) {
  const open = T.data.tasks.filter((t) => t.status !== 'done');
  const s = S.settings.tasks || {};
  const now = new Date();
  const start = date === UI.dateStr() ? `${String(Math.min(22, now.getHours() + 1)).padStart(2, '0')}:00` : s.start || '10:00';
  const m = modal(`<h3>Block time</h3>
    <label class="faint small">Task</label><select class="input" id="ab-task">${open.map((t) => `<option value="${t.id}" ${t.id === taskId ? 'selected' : ''}>${esc(t.title)}</option>`).join('')}</select>
    <label class="faint small">Day</label><input class="input" type="date" id="ab-date" value="${date}">
    <div style="display:flex;gap:10px"><div style="flex:1"><label class="faint small">Starts</label><input class="input" type="time" id="ab-start" value="${start}"></div>
      <div style="flex:1"><label class="faint small">Length</label><select class="input" id="ab-len">${LENGTHS.map((x) => `<option value="${x}" ${x === 60 ? 'selected' : ''}>${hrs(x)}</option>`).join('')}</select></div></div>
    <div class="tk-dlg-f"><button class="btn sm" data-m="cancel">Cancel</button><button class="btn primary sm" data-m="ok">Add to plan</button></div>`);
  m.onclick = async (e) => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    if (b.dataset.m === 'cancel') return closeModal();
    const st = atTime(m.querySelector('#ab-date').value, m.querySelector('#ab-start').value);
    await daybook.call('plan:add', Number(m.querySelector('#ab-task').value), st, st + Number(m.querySelector('#ab-len').value) * 60);
    closeModal();
    render();
  };
}

async function suggestPlan() {
  const future = T.blocks.filter((b) => b.start > Date.now() / 1000);
  if (future.length && !confirm('Replace the upcoming blocks this week with a fresh plan? Blocks that already started stay.')) return;
  const n = await daybook.call('plan:suggest');
  flash(n ? `Planned ${n} block${n === 1 ? '' : 's'} — change any of them on the right` : 'No time left this week, or no hours left on your tasks');
  render();
}

// ---------- events ----------
AFTER.tasks = () => {
  const page = $('page');
  page.onclick = async (e) => {
    const b = e.target.closest('[data-tk]');
    if (!b) return;
    const a = b.dataset.tk;
    const id = Number(b.dataset.id);
    const sug = () => T.sug[Number(b.dataset.i)];
    const sugTitle = (i) => (page.querySelector(`[data-sug-title="${i}"]`) || {}).value;
    const sugEst = (i) => Number((page.querySelector(`[data-sug-est="${i}"]`) || {}).value || 0);
    if (a === 'expand') {
      if (T.open.has(id)) T.open.delete(id); else T.open.add(id);
      return render();
    }
    if (a === 'keep') {
      const i = Number(b.dataset.i);
      await daybook.call('tasks:add', { ...sug(), title: sugTitle(i) || sug().title, estimate: sugEst(i) });
      T.sug.splice(i, 1);
      return render();
    }
    if (a === 'keep-all') {
      for (let i = 0; i < T.sug.length; i++) await daybook.call('tasks:add', { ...T.sug[i], title: sugTitle(i) || T.sug[i].title, estimate: sugEst(i) });
      T.sug = [];
      return render();
    }
    if (a === 'skip') {
      await daybook.call('tasks:dismiss', sug().key);
      T.sug.splice(Number(b.dataset.i), 1);
      return render();
    }
    if (a === 'review') {
      T.review = true;
      T.sug = await daybook.call('tasks:suggest', 7);
      return render();
    }
    if (a === 'review-done') {
      await daybook.call('tasks:reviewed');
      T.review = false;
      T.sug = null;
      await render();
      const open = T.data.tasks.filter((t) => t.status !== 'done' && t.estimate > 0);
      if (open.length && !T.blocks.some((x) => x.start > Date.now() / 1000)) {
        const m = modal(`<h3>Block time for these this week?</h3>
          <p class="muted">Morning will set aside time for your ${open.length} open task${open.length === 1 ? '' : 's'} on its own calendar, between ${esc(S.settings.tasks.start)}–${esc(S.settings.tasks.end)}, up to ${S.settings.tasks.hoursPerDay}h a day. You can change every block, and the notch will tell you when one is ending.</p>
          <div class="tk-dlg-f"><button class="btn sm" data-m="cancel">Not now</button><button class="btn primary sm" data-m="ok">Block time</button></div>`);
        m.onclick = async (ev) => {
          const x = ev.target.closest('[data-m]');
          if (!x) return;
          closeModal();
          if (x.dataset.m === 'ok') suggestPlan();
        };
      }
      return;
    }
    if (a === 'new') return newTaskDialog();
    if (a === 'clear') return clearDialog([id], `“${T.data.tasks.find((t) => t.id === id).title}”`);
    if (a === 'clear-done') {
      const done = T.data.tasks.filter((t) => t.status === 'done');
      return clearDialog(done.map((t) => t.id), `${done.length} done task${done.length === 1 ? '' : 's'}`);
    }
    if (a === 'toggle-done') {
      T.showDone = !T.showDone;
      return render();
    }
    if (a === 'addlink') {
      const inp = page.querySelector(`[data-tk-link="${id}"]`);
      const v = inp.value.trim();
      if (!v) return inp.focus();
      await daybook.call('tasks:update', id, { addLink: { url: /^https?:\/\//.test(v) ? v : 'https://' + v } });
      return render();
    }
    if (a === 'unlink') {
      const task = b.closest('[data-id]');
      await daybook.call('tasks:update', Number(task.dataset.id), { removeLink: b.dataset.url });
      return render();
    }
    if (a === 'plan') return suggestPlan();
    if (a === 'plan-one') return addBlockDialog(UI.dateStr(), id);
    if (a === 'add-block') return addBlockDialog(b.dataset.date);
    if (a === 'unplan') {
      await daybook.call('plan:delete', Number(b.dataset.b));
      return render();
    }
  };
  // The header buttons (Review last week, + New task) live outside the page area.
  $('tools').onclick = (e) => (S.tab === 'tasks' && e.target.closest('[data-tk]') ? page.onclick(e) : undefined);
  page.onchange = async (e) => {
    const t = e.target;
    const d = t.dataset;
    if (d.tkStatus) {
      await daybook.call('tasks:update', Number(d.tkStatus), { status: t.value });
      return render();
    }
    if (d.tkEst) {
      await daybook.call('tasks:update', Number(d.tkEst), { estimate: Number(t.value) });
      return flash('Saved');
    }
    if (d.tkTitle) {
      if (!t.value.trim()) return;
      await daybook.call('tasks:update', Number(d.tkTitle), { title: t.value.trim() });
      return render();
    }
    if (d.tkNotes) {
      await daybook.call('tasks:update', Number(d.tkNotes), { notes: t.value });
      return flash('Saved');
    }
    if (d.tkMerge) {
      if (!t.value) return;
      const i = Number(d.tkMerge);
      await daybook.call('tasks:merge', Number(t.value), T.sug[i]);
      flash(`Added to “${t.options[t.selectedIndex].text}”`);
      T.sug.splice(i, 1);
      return render();
    }
    if (d.plStart || d.plLen) {
      const row = t.closest('[data-b]');
      const blk = T.blocks.find((x) => x.id === Number(row.dataset.b));
      // The block's calendar date (not the 5 AM "work day"), so a 1 AM block stays on its own night.
      const start = atTime(UI.dateStr(new Date(blk.start * 1000)), row.querySelector('[data-pl-start]').value);
      const len = Number(row.querySelector('[data-pl-len]').value) * 60;
      await daybook.call('plan:set', blk.id, start, start + len);
      return render();
    }
  };
};

// Refresh when something changes elsewhere (e.g. "Finished" from the notch).
daybook.on('data-changed', () => {
  if (S.tab === 'tasks' && !$('tkmodal') && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) render();
});
