// Morning — background process: windows, menu bar, reminders, blocker, reports, sync.
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const {
  app, BrowserWindow, Tray, Menu, ipcMain, screen, shell, dialog, globalShortcut, nativeTheme, powerMonitor,
} = require('electron');

const config = require('./config');
const db = require('./db');
const tracker = require('./tracker');
const sessions = require('./sessions');
const analytics = require('./analytics');
const icons = require('./icons');
const Distraction = require('./distraction');
const Planner = require('./planner');
const tasks = require('./tasks');
const { Agents } = require('./agents');
const agents = new Agents({ config });
const reports = require('./reports');
const mailer = require('./mailer');
const sync = require('./sync');
const { categorizeWithContext } = require('./rules');
const { trayIcon } = require('./icon');

// The app is called Morning (it was Daybook). Existing installs keep their data folder
// (~/Library/Application Support/Daybook); new ones use .../Morning. DAYBOOK_USER_DATA points
// a test copy at a separate folder.
app.setName('Morning');
{
  const legacy = path.join(app.getPath('appData'), 'Daybook');
  app.setPath('userData', process.env.DAYBOOK_USER_DATA || (fs.existsSync(legacy) ? legacy : path.join(app.getPath('appData'), 'Morning')));
}
// Testing aid: automatic screenshots of every screen.
const SHOTS = process.env.DAYBOOK_SHOTS || null;

const RENDERER = path.join(__dirname, '..', 'renderer');
const PRELOAD = path.join(__dirname, '..', 'preload.js');
// Morning's own pages (src/renderer). Windows may show only these, and only these may give orders.
const OWN_PAGES = require('url').pathToFileURL(RENDERER + path.sep).href;
const isOwnPage = (url) => typeof url === 'string' && url.startsWith(OWN_PAGES);
const now = () => Math.floor(Date.now() / 1000);
const dur = reports.dur;

let tray = null;
let quitting = false;
const win = { dashboard: null, widget: null, quick: null, report: null, toast: null, notch: null, blockers: [] };
let todayCache = { at: 0, date: null, total: 0, focus: 0 };
let blockerSnoozedUntil = 0;
let lastGoodBundle = null;
let breakToastAt = 0;
let lastSyncAttempt = 0;
const toastQueue = [];
let toastTimer = null;
let currentToast = null;

// ---------- helpers ----------
function webPrefs(extra) {
  return { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, ...extra };
}
function load(w, page, query) {
  w.loadFile(path.join(RENDERER, page), query ? { query } : undefined);
}
function alive(w) {
  return w && !w.isDestroyed();
}
function allWindows() {
  return [win.dashboard, win.widget, win.quick, win.report, win.toast, ...win.blockers].filter(alive);
}
function broadcast(event, payload) {
  for (const w of allWindows()) w.webContents.send(event, payload);
}
function catOf(key) {
  return config.get().categories.find((c) => c.key === key) || { key, name: key, color: '#999', kind: 'neutral' };
}

function today() {
  const d = analytics.dateStr();
  if (todayCache.date !== d || Date.now() - todayCache.at > 10000) {
    const [x] = analytics.days(d, 1);
    todayCache = { at: Date.now(), date: d, total: x.total, focus: x.focus, distracting: x.distracting };
  }
  return todayCache;
}

function buildState() {
  const s = config.get();
  const t = today();
  const tr = tracker.status();
  if (tr.current) tr.current = { ...tr.current, categoryName: catOf(tr.current.category).name, color: catOf(tr.current.category).color };
  return {
    session: sessions.status(),
    tracker: tr,
    today: { total: t.total, focus: t.focus, distracting: t.distracting, goal: Math.round(s.goals.dailyFocusHours * 3600) },
    durations: s.durations,
    widget: s.widget,
    theme: s.theme,
    sounds: s.sounds,
    blockerSnoozedUntil,
  };
}

// ---------- windows ----------
function showDashboard(tab) {
  if (!alive(win.dashboard)) {
    win.dashboard = new BrowserWindow({
      width: 1200, height: 800, minWidth: 900, minHeight: 600, show: false, title: 'Morning',
      titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 12 },
      // The main window may rest while it's hidden: animations pause and the 1-minute refresh
      // skips (document.hidden works). The notch and widget keep running in the background.
      backgroundColor: '#0a0a0a', webPreferences: webPrefs({ backgroundThrottling: true }),
    });
    if (config.get().onboarded) load(win.dashboard, 'dashboard.html', tab ? { tab } : undefined);
    else load(win.dashboard, 'onboarding.html');
    win.dashboard.once('ready-to-show', () => win.dashboard.show());
    win.dashboard.on('close', (e) => {
      if (!quitting) {
        e.preventDefault();
        win.dashboard.hide();
      }
    });
    win.dashboard.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
  } else {
    if (tab && config.get().onboarded) win.dashboard.webContents.send('navigate', tab);
    win.dashboard.show();
  }
  win.dashboard.focus();
  app.focus({ steal: true });
}

function widgetDefaultPos() {
  const wa = screen.getPrimaryDisplay().workArea;
  return { x: wa.x + wa.width - 250, y: wa.y + 8 };
}

function ensureWidget() {
  const s = config.get();
  if (!s.widget.enabled || !s.onboarded) {
    if (alive(win.widget)) win.widget.destroy();
    win.widget = null;
    return;
  }
  if (alive(win.widget)) return;
  let { x, y } = s.widget;
  const onScreen = x != null && screen.getAllDisplays().some((d) => {
    const b = d.workArea;
    return x >= b.x - 200 && x <= b.x + b.width - 40 && y >= b.y - 10 && y <= b.y + b.height - 40;
  });
  if (!onScreen) ({ x, y } = widgetDefaultPos());
  win.widget = new BrowserWindow({
    width: 236, height: 52, x, y, frame: false, transparent: true, resizable: false, maximizable: false,
    minimizable: false, fullscreenable: false, skipTaskbar: true, hasShadow: true, show: false,
    alwaysOnTop: true, focusable: true, webPreferences: webPrefs(),
  });
  win.widget.setAlwaysOnTop(true, 'floating');
  win.widget.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  load(win.widget, 'widget.html');
  win.widget.once('ready-to-show', () => win.widget.showInactive());
  let moveTimer;
  win.widget.on('moved', () => {
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => {
      if (!alive(win.widget)) return;
      const [nx, ny] = win.widget.getPosition();
      config.update({ widget: { x: nx, y: ny } });
    }, 400);
  });
}

function showQuick() {
  if (!alive(win.quick)) {
    win.quick = new BrowserWindow({
      width: 440, height: 380, frame: false, transparent: true, resizable: false, show: false, skipTaskbar: true,
      alwaysOnTop: true, fullscreenable: false, webPreferences: webPrefs(),
    });
    win.quick.setAlwaysOnTop(true, 'pop-up-menu');
    win.quick.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    load(win.quick, 'quick.html');
    win.quick.on('blur', () => alive(win.quick) && win.quick.hide());
    win.quick.once('ready-to-show', () => {
      centerOnCursorDisplay(win.quick);
      win.quick.show();
    });
    return;
  }
  if (win.quick.isVisible()) return win.quick.hide();
  centerOnCursorDisplay(win.quick);
  win.quick.show();
  win.quick.focus();
  win.quick.webContents.send('navigate', 'reset');
}

function centerOnCursorDisplay(w) {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const [ww, wh] = w.getSize();
  w.setPosition(Math.round(d.x + (d.width - ww) / 2), Math.round(d.y + d.height * 0.22));
}

function showReport(kind, date) {
  if (alive(win.report)) win.report.destroy();
  win.report = new BrowserWindow({
    width: 560, height: 720, show: false, title: kind === 'weekly' ? 'Weekly summary' : 'Daily summary',
    titleBarStyle: 'hiddenInset', resizable: true, minWidth: 460,
    backgroundColor: '#0a0a0a', webPreferences: webPrefs(),
  });
  load(win.report, 'report.html', { kind, date: date || '' });
  win.report.once('ready-to-show', () => {
    win.report.show();
    win.report.focus();
  });
}

// ---------- toasts (our own notification pop-ups) ----------
function toast(t) {
  // Silent mode: only show errors and things you asked to see.
  if (config.get().silent && !['error', 'test'].includes(t.kind)) return;
  toastQueue.push({ id: Math.random().toString(36).slice(2), timeout: 15, ...t });
  if (!currentToast) nextToast();
}

function nextToast() {
  clearTimeout(toastTimer);
  currentToast = toastQueue.shift() || null;
  if (!currentToast) {
    if (alive(win.toast)) win.toast.hide();
    return;
  }
  const wa = screen.getPrimaryDisplay().workArea;
  const send = () => {
    win.toast.webContents.send('toast:data', { ...currentToast, sounds: config.get().sounds });
    win.toast.setPosition(wa.x + wa.width - 380, wa.y + 10);
    win.toast.showInactive();
  };
  if (!alive(win.toast)) {
    win.toast = new BrowserWindow({
      width: 368, height: 190, frame: false, transparent: true, resizable: false, show: false, skipTaskbar: true,
      alwaysOnTop: true, focusable: false, fullscreenable: false, hasShadow: false, webPreferences: webPrefs(),
    });
    win.toast.setAlwaysOnTop(true, 'screen-saver');
    win.toast.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    load(win.toast, 'toast.html');
    win.toast.webContents.once('did-finish-load', send);
  } else send();
  if (currentToast.timeout) toastTimer = setTimeout(() => nextToast(), currentToast.timeout * 1000);
}

function toastAction(id, action) {
  if (!currentToast || currentToast.id !== id) return;
  const t = currentToast;
  nextToast();
  runAction(action, t);
}

function runAction(action) {
  if (!action) return;
  const [verb, a, b] = action.split(':');
  if (verb === 'start') sessions.start(a, Number(b) || config.get().durations[a]);
  else if (verb === 'extend') sessions.extend(Number(a) || 5);
  else if (verb === 'stop') sessions.stop();
  else if (verb === 'dashboard') showDashboard(a);
  else if (verb === 'report') showReport(a);
  else if (verb === 'snooze-break') breakToastAt = now() - (config.get().breaks.everyMinutes - (Number(a) || 15)) * 60;
}

// ---------- blocker ----------
function blockerApplies() {
  const s = config.get();
  const sess = sessions.current;
  if (s.silent || !s.blocker.enabled || !sess) return false;
  if (now() < blockerSnoozedUntil) return false;
  return (sess.type === 'focus' && s.blocker.inFocus) || (sess.type === 'meeting' && s.blocker.inMeeting) || (sess.type === 'break' && s.blocker.inBreak);
}

function onActivity(act) {
  const cat = catOf(act.category);
  const blocked = !!cat.block;
  if (!blocked && act.app && act.app !== 'Morning' && act.app !== 'Daybook' && act.app !== 'Electron') {
    lastGoodBundle = tracker.current ? tracker.current.bundleId : lastGoodBundle;
  }
  if (blocked && blockerApplies()) showBlocker(act, cat);
  else if (!blocked && win.blockers.length) hideBlocker();
}

function showBlocker(act, cat) {
  const payload = {
    app: act.app, domain: act.domain, category: cat.name, color: cat.color,
    session: sessions.status(), snoozeMinutes: config.get().blocker.snoozeMinutes,
  };
  if (win.blockers.length) {
    win.blockers.forEach((w) => alive(w) && w.webContents.send('blocker:data', payload));
    return;
  }
  for (const d of screen.getAllDisplays()) {
    const w = new BrowserWindow({
      ...d.bounds, frame: false, transparent: true, resizable: false, movable: false, show: false, skipTaskbar: true,
      alwaysOnTop: true, fullscreenable: false, hasShadow: false, webPreferences: webPrefs(),
    });
    w.setAlwaysOnTop(true, 'screen-saver');
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    load(w, 'blocker.html');
    w.webContents.once('did-finish-load', () => {
      w.webContents.send('blocker:data', payload);
      w.show();
      if (d.id === screen.getPrimaryDisplay().id) w.focus();
    });
    win.blockers.push(w);
  }
}

function hideBlocker() {
  win.blockers.forEach((w) => alive(w) && w.destroy());
  win.blockers = [];
}

function blockerAction(action) {
  hideBlocker();
  if (action === 'snooze') blockerSnoozedUntil = now() + config.get().blocker.snoozeMinutes * 60;
  if (action === 'end') sessions.stop();
  if (action === 'back' && lastGoodBundle) execFile('open', ['-b', lastGoodBundle], () => {});
}

// ---------- menu bar ----------
function fmtClock(secs) {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

function updateTrayTitle() {
  if (!tray || tray.isDestroyed()) return;
  const sess = sessions.status();
  if (sess) {
    tray.setImage(trayIcon(1 - sess.remaining / sess.total || 0.0001));
    tray.setTitle(` ${fmtClock(sess.remaining)}`, { fontType: 'monospacedDigit' });
    tray.setToolTip(`${sess.label} — ${fmtClock(sess.remaining)} left`);
  } else {
    tray.setImage(trayIcon(0));
    const t = today();
    const st = tracker.status();
    const showTotal = !config.get().silent && t.total >= 60;
    tray.setTitle(st.paused ? ' Paused' : showTotal ? ` ${dur(t.total)}` : '', { fontType: 'monospacedDigit' });
    tray.setToolTip(`Morning — ${dur(t.total)} tracked today`);
  }
}

function buildTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const s = config.get();
  if (!s.onboarded) {
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Finish setting up Morning…', click: () => showDashboard() },
      { type: 'separator' },
      { label: 'Quit Morning', accelerator: 'Command+Q', click: () => app.quit() },
    ]));
    return;
  }
  const t = today();
  const sess = sessions.status();
  const st = tracker.status();
  const items = [];
  items.push({ label: `Today: ${dur(t.total)} tracked · ${dur(t.focus)} focus`, enabled: false });
  if (st.paused) items.push({ label: st.pausedUntil ? `Paused until ${new Date(st.pausedUntil * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Paused', enabled: false });
  else if (st.idle) items.push({ label: 'Away', enabled: false });
  else if (st.current) items.push({ label: `Now: ${st.current.domain || st.current.app} — ${catOf(st.current.category).name}`, enabled: false });
  items.push({ type: 'separator' });
  items.push({ label: 'Open Morning', click: () => showDashboard('calendar') });
  if (!s.silent) {
    const durItems = (type, list) => list.map((m) => ({
      label: m >= 60 ? `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`,
      click: () => sessions.start(type, m),
    }));
    if (sess) {
      items.push({ label: `${sess.label} · ${fmtClock(sess.remaining)} left`, enabled: false });
      items.push({ label: 'Add 5 minutes', click: () => sessions.extend(5) });
      items.push({ label: `Stop ${sess.label}`, click: () => sessions.stop() });
    } else {
      items.push({ label: 'Start Focus for…', submenu: durItems('focus', [15, 25, 45, 60, 90, 120]) });
      items.push({ label: 'Start Break for…', submenu: durItems('break', [5, 10, 15, 30, 60]) });
    }
  }
  if (st.paused) items.push({ label: 'Resume Tracking', click: () => tracker.resume() });
  else {
    items.push({
      label: 'Pause Tracking',
      submenu: [
        { label: 'For 15 minutes', click: () => tracker.pause(15) },
        { label: 'For 1 hour', click: () => tracker.pause(60) },
        { label: 'Until I resume', click: () => tracker.pause(null) },
      ],
    });
  }
  items.push({ label: 'Show Widget', type: 'checkbox', checked: !!s.widget.enabled, click: (m) => saveSettings({ widget: { enabled: m.checked } }) });
  items.push({ type: 'separator' });
  items.push({ label: 'Settings…', click: () => showDashboard('settings') });
  items.push({ label: 'Quit Morning', accelerator: 'Command+Q', click: () => app.quit() });
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

// ---------- settings with side effects ----------
function applySettingsEffects(prev) {
  const s = config.get();
  nativeTheme.themeSource = 'dark'; // Morning's Volt look is always dark
  if (prev ? prev.launchAtLogin !== s.launchAtLogin : s.launchAtLogin) {
    try {
      app.setLoginItemSettings({ openAtLogin: !!s.launchAtLogin });
    } catch {}
  }
  if (process.platform === 'darwin' && app.dock) {
    if (s.hideDock) app.dock.hide();
    else app.dock.show();
  }
  if (!prev || prev.shortcut !== s.shortcut || prev.silent !== s.silent) registerShortcut();
  if (prev && !prev.silent && s.silent) {
    hideBlocker();
    if (sessions.current) sessions.stop('replaced');
  }
  ensureWidget();
  buildTrayMenu();
}

function registerShortcut() {
  globalShortcut.unregisterAll();
  const acc = config.get().shortcut;
  if (!acc || config.get().silent) return true;
  try {
    return globalShortcut.register(acc, () => showQuick());
  } catch {
    return false;
  }
}

function saveSettings(patch) {
  const prev = structuredClone(config.get());
  patch = structuredClone(patch || {});
  if (patch.email && 'appPassword' in patch.email) {
    patch.email.appPasswordEnc = config.encrypt(String(patch.email.appPassword || '').trim());
    delete patch.email.appPassword;
  }
  if (patch.supabase && 'key' in patch.supabase) {
    patch.supabase.keyEnc = config.encrypt(String(patch.supabase.key || '').trim());
    delete patch.supabase.key;
  }
  delete patch.deviceId;
  config.update(patch);
  if (patch.categories) {
    const now = new Set(config.get().categories.map((c) => c.key));
    // A deleted category's past activity moves to Uncategorised, as the delete dialog says.
    for (const c of prev.categories) if (!now.has(c.key)) db.setCategoryAll(c.key, 'other');
    // A category newly marked Private: its saved titles and addresses go too.
    for (const c of config.get().categories) if (c.private && !(prev.categories.find((p) => p.key === c.key) || {}).private) db.scrubCategory(c.key);
  }
  todayCache.at = 0;
  applySettingsEffects(prev);
  const pub = config.publicView();
  broadcast('settings', pub);
  return pub;
}

function recategorizeAll(filter) {
  const s = config.get();
  const rows = db.allEventsLite();
  const next = categorizeWithContext(rows, s.rules);
  const byId = new Map(rows.map((r, i) => [r.id, next[i]]));
  // Time you labelled yourself in the distraction check ("Break · Netflix", "YouTube (work)")
  // keeps the category your answer gave it.
  const answered = Distraction.answeredRanges(db);
  const mine = (r) => answered.some(([a, b]) => r.start >= a && r.end <= b);
  // Rows moved into a Private category lose their title and address, like new private activity.
  const priv = new Set(s.categories.filter((c) => c.private).map((c) => c.key));
  const n = db.recategorize((r) => byId.get(r.id), (r) => !mine(r) && (!filter || filter(r)), priv);
  todayCache.at = 0;
  broadcast('data-changed', {});
  return n;
}

// ---------- reminders & schedules (checked every 30 s) ----------
function hhmmToday(hhmm) {
  const [h, m] = String(hhmm || '18:00').split(':').map(Number);
  const d = new Date();
  d.setHours(h || 0, m || 0, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

async function sendReportEmail(kind, date) {
  const r = kind === 'weekly' ? reports.weekly(date) : reports.daily(date);
  await mailer.send(r);
  return r.subject;
}

async function checkSchedules() {
  const s = config.get();
  if (!s.onboarded) return;
  const t = now();
  const td = analytics.dateStr();
  const day = today();

  // Break reminder after long stretches without a pause.
  const st = tracker.status();
  if (s.breaks.enabled && !sessions.current && st.streakStart && !st.idle && !st.paused) {
    const every = s.breaks.everyMinutes * 60;
    if (t - st.streakStart >= every && t - breakToastAt >= every) {
      breakToastAt = t;
      toast({
        kind: 'break', title: 'Time for a short break',
        message: `You've been working for ${dur(t - st.streakStart)} without a pause.`,
        actions: [{ label: `Take a ${s.durations.break}-min break`, action: `start:break:${s.durations.break}`, primary: true }, { label: 'In 15 min', action: 'snooze-break:15' }],
        timeout: 30,
      });
    }
  }
  if (!st.streakStart) breakToastAt = 0;

  // Daily goal reached / overworking.
  if (s.goals.dailyFocusHours && day.focus >= s.goals.dailyFocusHours * 3600 && db.kvGet('goal-toast') !== td) {
    db.kvSet('goal-toast', td);
    toast({ kind: 'goal', title: 'Daily focus goal reached 🎉', message: `${dur(day.focus)} of focused work today. Nice.`, actions: [{ label: "See today's summary", action: 'report:daily', primary: true }] });
  }
  if (s.goals.dailyLimitHours && day.total >= s.goals.dailyLimitHours * 3600 && db.kvGet('overwork-toast') !== td) {
    db.kvSet('overwork-toast', td);
    toast({ kind: 'overwork', title: "You're overworking", message: `${dur(day.total)} at the computer today — consider wrapping up.`, actions: [{ label: "See today's summary", action: 'report:daily', primary: true }], timeout: 30 });
  }

  // Daily report (popup + optional email). Catch up on yesterday if the laptop was asleep.
  const lastDaily = s.reports.lastDaily;
  if (t >= hhmmToday(s.reports.dailyTime) && lastDaily !== td && day.total >= 600) {
    config.update({ reports: { lastDaily: td } });
    if (s.reports.popup) showReport('daily', td);
    if (s.email.enabled && s.email.daily) sendReportEmail('daily', td).catch((e) => toast({ kind: 'error', title: "Couldn't send your daily email", message: e.message }));
  } else {
    const yd = analytics.addDays(td, -1);
    if (lastDaily && lastDaily < yd && s.email.enabled && s.email.daily) {
      const [y] = analytics.days(yd, 1);
      config.update({ reports: { lastDaily: yd } });
      if (y.total >= 600) sendReportEmail('daily', yd).catch(() => {});
    }
  }

  // Weekly report.
  const ws = analytics.weekStartOf(td);
  const weeklyDay = Number(s.reports.weeklyDay); // 0 = Sunday … 6 = Saturday
  const dow = new Date().getDay();
  const dueThisWeek = (dow === 0 ? 7 : dow) > (weeklyDay === 0 ? 7 : weeklyDay) || (dow === weeklyDay && t >= hhmmToday(s.reports.weeklyTime));
  if (dueThisWeek && s.reports.lastWeekly !== ws) {
    config.update({ reports: { lastWeekly: ws } });
    if (s.reports.popup) showReport('weekly', ws);
    if (s.email.enabled && s.email.weekly) sendReportEmail('weekly', ws).catch((e) => toast({ kind: 'error', title: "Couldn't send your weekly email", message: e.message }));
  } else if (!dueThisWeek) {
    const pws = analytics.addDays(ws, -7);
    if ((!s.reports.lastWeekly || s.reports.lastWeekly < pws) && s.reports.lastWeekly) {
      config.update({ reports: { lastWeekly: pws } });
      if (s.email.enabled && s.email.weekly) sendReportEmail('weekly', pws).catch(() => {});
    }
  }

  // Cloud backup.
  if (s.supabase.enabled && t - lastSyncAttempt >= Math.max(5, s.supabase.intervalMinutes) * 60) {
    lastSyncAttempt = t;
    sync.run().catch(() => {});
  }
}

// ---------- session events ----------
function onSessionStarted(sess) {
  const label = sessions.LABELS[sess.type];
  const mins = Math.round((sess.plannedEnd - sess.start) / 60);
  toast({ kind: sess.type, title: `${label} started`, message: `${mins} minutes${sess.type === 'focus' ? ' — distracting sites will be blocked.' : '.'}`, timeout: 4, compact: true });
}

function onSessionEnded(sess) {
  if (sess.reason === 'replaced') return;
  hideBlocker();
  const s = config.get();
  const stats = analytics.sessionStats({ id: sess.id, type: sess.type, start: sess.start, end: sess.end, planned_end: sess.plannedEnd, project: sess.project }, analytics.catIndex(), now());
  if (stats.duration < 60) {
    toast({ kind: sess.type, title: `${sessions.LABELS[sess.type]} cancelled`, message: 'Stopped within the first minute.', timeout: 4, compact: true });
    return;
  }
  if (sess.type === 'focus') {
    const top = stats.topCategories.map((c) => catOf(c.name).name).join(', ');
    toast({
      kind: 'focus-end', title: sess.reason === 'completed' ? 'Focus session complete' : 'Focus session ended',
      message: `${dur(stats.duration)} · ${stats.focusPercent}% focused${top ? ` · ${top}` : ''}`,
      stats,
      actions: [{ label: `Take a ${s.durations.break}-min break`, action: `start:break:${s.durations.break}`, primary: true }, { label: 'Done', action: '' }],
      timeout: 60,
    });
  } else if (sess.type === 'break') {
    breakToastAt = now();
    tracker.streakStart = null;
    toast({ kind: 'break-end', title: "Break's over", message: 'Ready to get back into it?', actions: [{ label: `Start ${s.durations.focus}-min focus`, action: `start:focus:${s.durations.focus}`, primary: true }, { label: 'Not now', action: '' }], timeout: 60 });
  } else {
    toast({ kind: 'meeting-end', title: 'Meeting time is up', message: `${dur(stats.duration)} in this meeting.`, actions: [{ label: 'Add 15 min', action: 'extend:15' }, { label: 'Done', action: '', primary: true }], timeout: 30 });
  }
}

// ---------- CSV export ----------
async function exportCsv(fromDate, toDate) {
  const [from] = analytics.dayBounds(fromDate);
  const [, to] = analytics.dayBounds(toDate);
  const res = await dialog.showSaveDialog(alive(win.dashboard) ? win.dashboard : undefined, {
    title: 'Export activity', defaultPath: path.join(app.getPath('downloads'), `daybook-${fromDate}-to-${toDate}.csv`),
    filters: [{ name: 'CSV', extensions: ['csv'] }],
  });
  if (res.canceled || !res.filePath) return null;
  // Titles come from websites; one starting with = + - @ must stay text in Excel/Sheets, not a formula.
  const q = (v) => { const x = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(x) ? "'" + x : x).replace(/"/g, '""')}"`; };
  const lines = ['start,end,minutes,app,category,website,title,url'];
  for (const e of db.eventsBetween(from, to)) {
    if (e.end <= e.start) continue;
    lines.push([
      new Date(e.start * 1000).toISOString(), new Date(e.end * 1000).toISOString(), ((e.end - e.start) / 60).toFixed(1),
      q(e.app), q(catOf(e.category).name), q(e.domain), q(e.title), q(e.url),
    ].join(','));
  }
  fs.writeFileSync(res.filePath, lines.join('\n'));
  shell.showItemInFolder(res.filePath);
  return res.filePath;
}

// ---------- onboarding ----------
let trackingStarted = false;
function startTracking() {
  if (trackingStarted) return;
  trackingStarted = true;
  tracker.start();
  distraction.start();
  planner.start();
  agents.start();
  measureNotch();
  screen.on('display-added', measureNotch);
  screen.on('display-removed', measureNotch);
  screen.on('display-metrics-changed', measureNotch);
}

// ---------- distraction check (the notch pop-up) ----------
const distraction = new Distraction({ config, tracker, sessions, db, catKind: (k) => catOf(k).kind });
// Planned-time reminders share the notch with the distraction check, one at a time.
const planner = new Planner({
  config, db, tasks, tracker, agents,
  frontApp: () => (tracker.lastActivity ? tracker.lastActivity.app : null),
  openApp: (name) => require('child_process').execFile('open', ['-a', String(name)], () => {}),
  isBusy: () => distraction.phase !== 'idle',
  openLink: (url) => /^https?:\/\//.test(url) && shell.openExternal(url),
  openTasks: () => showDashboard('tasks'),
});
distraction.blocked = () => planner.phase !== 'idle';
const NOTCH_W = 560;
const NOTCH_H = 300;
let notchReady = false;
let pendingNotch = null;

// The camera notch's real size, straight from macOS (NSScreen's areas either side of it).
// Measured once and again when screens change; until then we assume no notch.
let notchInfo = []; // [{ x, w, notchW, notchH }]
const NOTCH_SCRIPT = `ObjC.import("AppKit"); const out = []; const scr = $.NSScreen.screens;
for (let i = 0; i < scr.count; i++) { const s = scr.objectAtIndex(i); const f = s.frame;
  const l = s.auxiliaryTopLeftArea; const r = s.auxiliaryTopRightArea;
  const nw = l.size.width > 0 ? f.size.width - l.size.width - r.size.width : 0;
  out.push({ x: f.origin.x, w: f.size.width, notchW: Math.max(0, Math.round(nw)), notchH: Math.round(s.safeAreaInsets.top || 0) }); }
JSON.stringify(out)`;
function measureNotch() {
  execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', NOTCH_SCRIPT], { timeout: 5000 }, (err, out) => {
    if (err) return;
    try { notchInfo = JSON.parse(String(out).trim()); } catch {}
  });
}

function notchGeometry() {
  const d = screen.getPrimaryDisplay();
  const menuH = Math.max(0, d.workArea.y - d.bounds.y) || 24;
  const m = notchInfo.find((n) => Math.abs(n.x - d.bounds.x) < 2 && Math.abs(n.w - d.bounds.width) < 2);
  const notchW = m ? m.notchW : 0;
  const notchH = m && m.notchW ? Math.max(m.notchH, 24) : 0;
  return { d, menuH, hasNotch: notchW > 0, notchW, notchH };
}

function notchBounds() {
  const { d } = notchGeometry();
  return { x: Math.round(d.bounds.x + (d.bounds.width - NOTCH_W) / 2), y: d.bounds.y, width: NOTCH_W, height: NOTCH_H };
}

function ensureNotch() {
  if (alive(win.notch)) return win.notch;
  notchReady = false;
  win.notch = new BrowserWindow({
    ...notchBounds(), type: 'panel', frame: false, transparent: true, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, show: false, skipTaskbar: true, hasShadow: false,
    alwaysOnTop: true, enableLargerThanScreen: true, webPreferences: webPrefs(),
  });
  win.notch.setAlwaysOnTop(true, 'screen-saver');
  win.notch.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // The window is mostly transparent: clicks go through to whatever is underneath,
  // except while the mouse is over the pop-up itself (the page tells us).
  win.notch.setIgnoreMouseEvents(true, { forward: true });
  load(win.notch, 'notch.html');
  win.notch.webContents.once('did-finish-load', () => {
    notchReady = true;
    if (pendingNotch) sendNotch(pendingNotch);
    pendingNotch = null;
  });
  return win.notch;
}

function sendNotch(state) {
  const w = ensureNotch();
  const g = notchGeometry();
  const payload = { ...state, menuH: g.menuH, hasNotch: g.hasNotch, notchW: g.notchW, notchH: g.notchH };
  if (!notchReady) {
    pendingNotch = state;
    return;
  }
  if (state.phase === 'hidden') {
    w.webContents.send('notch:state', payload);
    w.setIgnoreMouseEvents(true, { forward: true });
    setTimeout(() => alive(w) && distraction.phase === 'idle' && planner.phase === 'idle' && w.hide(), 450);
    return;
  }
  w.setBounds(notchBounds());
  w.webContents.send('notch:state', payload);
  if (!w.isVisible()) w.showInactive();
}
distraction.on('state', sendNotch);
planner.on('state', sendNotch);
planner.on('data', () => broadcast('data-changed'));
distraction.on('data', () => {
  todayCache.at = 0;
  broadcast('data-changed');
});
tracker.categoryOverride = (a) => distraction.override(a);

// Bundle ids of browsers Morning can read the current tab from.
const BROWSERS = {
  'com.google.Chrome': 'Google Chrome', 'com.apple.Safari': 'Safari', 'company.thebrowser.Browser': 'Arc',
  'com.brave.Browser': 'Brave', 'com.microsoft.edgemac': 'Microsoft Edge', 'com.vivaldi.Vivaldi': 'Vivaldi',
  'com.operasoftware.Opera': 'Opera', 'company.thebrowser.dia': 'Dia',
};

function runOsa(script, timeout = 4000) {
  return new Promise((resolve) => {
    execFile('osascript', ['-e', script], { timeout }, (err, stdout, stderr) => resolve({ err, out: String(stdout || ''), errText: String(stderr || '') }));
  });
}

async function runningBrowsers() {
  const r = await runOsa('tell application "System Events" to get bundle identifier of every process whose background only is false');
  const ids = r.out.split(',').map((x) => x.trim());
  return Object.keys(BROWSERS).filter((id) => ids.includes(id));
}

// Asking each open browser for its current tab makes macOS show the "allow Morning to control…" prompt.
async function testBrowsers() {
  const out = [];
  for (const id of await runningBrowsers()) {
    const script = id === 'com.apple.Safari'
      ? `tell application id "${id}" to get URL of front document`
      : `tell application id "${id}" to get URL of active tab of front window`;
    const r = await runOsa(script, 60000);
    let status = 'allowed';
    if (r.err) status = /-1743|not allowed|not authori[sz]ed/i.test(r.errText) ? 'denied' : /-1728|-1719|Can.t get/i.test(r.errText) ? 'allowed' : 'unknown';
    out.push({ id, name: BROWSERS[id], status });
  }
  return out;
}

// Roles that live on LinkedIn get networking counted as focus time.
const NETWORKING_ROLES = ['Marketing', 'Sales', 'Founder', 'Recruiting'];

function finishOnboarding(p) {
  const s = config.get();
  const profile = { name: String(p.name || '').trim().slice(0, 60), role: String(p.role || '').trim().slice(0, 60) };
  const categories = s.categories.map((c) => (c.key === 'networking' ? { ...c, kind: NETWORKING_ROLES.includes(profile.role) ? 'productive' : 'neutral' } : c));
  saveSettings({ onboarded: true, profile, categories, launchAtLogin: !!p.launchAtLogin, widget: { enabled: !!p.widget } });
  startTracking();
  if (alive(win.dashboard)) load(win.dashboard, 'dashboard.html', { tab: 'calendar' });
  return true;
}

// ---------- IPC ----------
function handle(name, fn) {
  ipcMain.handle('db:' + name, async (e, ...args) => {
    // Only Morning's own pages may read your data or change settings.
    if (!isOwnPage(e.senderFrame && e.senderFrame.url)) throw new Error('Not allowed');
    return fn(...args);
  });
}

function registerIpc() {
  handle('icons', (keys) => icons.lookup(keys));
  handle('notch:answer', (choice, opts) => distraction.answer(String(choice || ''), opts && typeof opts === 'object' ? opts : {}));
  handle('notch:mouse', (inside) => alive(win.notch) && win.notch.setIgnoreMouseEvents(!inside, { forward: true }));
  handle('notch:askNow', () => distraction.askNow());
  handle('notch:plan', (choice) => planner.answer(String(choice || '')));
  // Night-mode journal entries (Midnight Manifestations), kept in the data file.
  handle('journal:get', () => db.kvGet('mm-entries'));
  handle('journal:set', (json) => {
    const list = JSON.parse(String(json));
    if (!Array.isArray(list)) throw new Error('Journal must be a list');
    db.kvSet('mm-entries', JSON.stringify(list));
    return true;
  });
  handle('plan:preview', () => planner.preview());
  handle('agents:preview', () => planner.previewAgent());
  handle('agents:status', () => ({ sessions: db.agentSessions().filter((a) => a.state !== 'helper').length, newest: Math.max(0, ...db.agentSessions().map((a) => a.last_ts || 0)) }));
  // Task backlog + weekly plan
  const changed = (r) => { broadcast('data-changed'); return r; };
  handle('tasks:list', () => ({ tasks: tasks.list(), review: tasks.review(), week: analytics.weekStartOf(analytics.dateStr()) }));
  handle('tasks:suggest', (days) => tasks.suggest(Math.max(1, Math.min(31, Number(days) || 7))));
  handle('tasks:add', (t) => changed(tasks.add(t || {})));
  handle('tasks:update', (id, patch) => changed(tasks.update(Number(id), patch || {})));
  handle('tasks:merge', (id, sug) => changed(tasks.merge(Number(id), sug || {})));
  handle('tasks:dismiss', (key) => tasks.dismiss(String(key)));
  handle('tasks:clear-preview', (ids) => tasks.clearPreview(ids || []));
  handle('tasks:clear', (ids, wipe) => {
    const r = tasks.clear(ids || [], !!wipe);
    if (r.events) todayCache.at = 0;
    if (r.cloud && config.get().supabase.enabled) sync.run().catch(() => {});
    return changed(r);
  });
  handle('tasks:reviewed', () => tasks.markReviewed());
  handle('plan:suggest', (ws) => changed(tasks.suggestPlan(ws)));
  handle('plan:week', (ws) => tasks.weekBlocks(ws));
  handle('plan:set', (id, start, end) => changed(tasks.setBlock(Number(id), start, end)));
  handle('plan:add', (taskId, start, end) => changed(tasks.addBlock(taskId, Number(start), Number(end))));
  handle('plan:delete', (id) => changed(db.deleteBlock(Number(id))));
  handle('notch:endBreak', () => distraction.phase === 'break' && distraction.endBreak(true));
  handle('distraction:preview', (kind) => distraction.preview(String(kind || 'stream')));
  handle('state', () => buildState());
  handle('settings:get', () => config.publicView());
  handle('settings:save', (patch) => saveSettings(patch));
  handle('day', (d) => analytics.day(d || analytics.dateStr()));
  handle('week', (d) => analytics.week(d || analytics.dateStr()));
  handle('range', (d, n) => analytics.range(d, Math.max(1, Math.min(366, n))));
  handle('days', (d, n) => analytics.days(d, Math.max(1, Math.min(366, n))));
  handle('calendar', (d) => {
    const c = analytics.calendar(d || analytics.dateStr());
    c.plan = db.blocksBetween(c.from, c.to);
    c.agents = config.get().agents && config.get().agents.enabled === false ? [] : agents.blocks(c.from, c.to);
    return c;
  });
  handle('entry:label', (start, end, title) => {
    db.setLabel(Number(start), Number(end), String(title || '').slice(0, 200));
    return true;
  });
  handle('events', (d) => {
    // Chronological activity for one day, merging back-to-back repeats of the same thing.
    const [from, to] = analytics.dayBounds(d || analytics.dateStr());
    const out = [];
    for (const e of db.eventsBetween(from, to)) {
      if (e.end <= e.start) continue;
      const p = out[out.length - 1];
      if (p && p.app === e.app && p.title === e.title && p.domain === e.domain && p.category === e.category && e.start - p.end <= 60) p.end = e.end;
      else out.push({ start: e.start, end: e.end, app: e.app, title: e.title, name: analytics.cleanTitle(e), url: e.url, domain: e.domain, category: e.category });
    }
    return out.reverse();
  });
  handle('session:start', (type, minutes, project) => sessions.start(type, minutes, project));
  handle('session:stop', () => sessions.stop());
  handle('session:extend', (m) => sessions.extend(m));
  handle('tracking:pause', (m) => tracker.pause(m || null));
  handle('tracking:resume', () => tracker.resume());
  handle('rules:add', (rule, applyToPast = true) => {
    const s = config.get();
    const rules = [rule, ...s.rules.filter((r) => !(r.match === rule.match && r.pattern.toLowerCase() === rule.pattern.toLowerCase()))];
    saveSettings({ rules });
    return applyToPast ? recategorizeAll() : 0;
  });
  handle('rules:reapply', () => recategorizeAll());
  handle('rules:reset', () => {
    const d = require('./defaults');
    saveSettings({ rules: structuredClone(d.rules), categories: structuredClone(d.categories) });
    return recategorizeAll();
  });
  handle('report:open', (kind, date) => showReport(kind, date));
  handle('report:email', async (kind, date) => sendReportEmail(kind, date));
  handle('email:test', async () => {
    await mailer.verify();
    return sendReportEmail('daily', analytics.dateStr());
  });
  handle('supabase:test', async () => sync.test());
  handle('supabase:sync', async () => sync.run());
  handle('supabase:resync', async () => {
    db.resetSynced();
    return sync.run();
  });
  handle('perm:accessibility', () => {
    const { systemPreferences } = require('electron');
    const ok = systemPreferences.isTrustedAccessibilityClient(true);
    if (!ok) shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
    return ok;
  });
  handle('perm:status', async () => ({ accessibility: tracker.hasAccessibility(), browsers: (await runningBrowsers()).map((id) => ({ id, name: BROWSERS[id] })) }));
  handle('perm:test-browsers', () => testBrowsers());
  handle('onboarding:finish', (p) => finishOnboarding(p || {}));
  handle('perm:automation', () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Automation'));
  handle('data:export', (from, to) => exportCsv(from, to));
  handle('data:stats', () => ({ ...db.stats(), file: path.join(app.getPath('userData'), 'daybook.sqlite') }));
  handle('data:delete-before', (date) => {
    const [from] = analytics.dayBounds(date);
    const n = db.deleteBefore(from);
    // Anything already in the cloud backup before that date is deleted there on its next run.
    if (config.get().supabase.lastSync) {
      const q = JSON.parse(db.kvGet('sync-deletes') || '{"ids":[],"days":[]}');
      q.before = Math.max(q.before || 0, from);
      db.kvSet('sync-deletes', JSON.stringify(q));
      if (config.get().supabase.enabled) sync.run().catch(() => {});
    }
    todayCache.at = 0;
    broadcast('data-changed', {});
    return n;
  });
  handle('data:reveal', () => shell.showItemInFolder(path.join(app.getPath('userData'), 'daybook.sqlite')));
  handle('window:dashboard', (tab) => showDashboard(tab));
  handle('window:quick', () => showQuick());
  handle('window:hide-quick', () => alive(win.quick) && win.quick.hide());
  handle('window:close-report', () => alive(win.report) && win.report.close());
  handle('widget:hover', (over) => {
    if (!alive(win.widget)) return;
    const fade = over && config.get().widget.autoHide;
    win.widget.setIgnoreMouseEvents(!!fade, { forward: true });
  });
  handle('widget:menu', () => {
    if (!tray) return;
    buildTrayMenu();
    tray.popUpContextMenu();
  });
  handle('toast:action', (id, action) => toastAction(id, action));
  handle('toast:resize', (h) => alive(win.toast) && win.toast.setSize(368, Math.max(80, Math.min(420, Math.round(h)))));
  handle('blocker:action', (a) => blockerAction(a));
  handle('open:external', (url) => /^https?:\/\//.test(url) && shell.openExternal(url));
  handle('test:toast', () => toast({ kind: 'test', title: 'This is how reminders look', message: 'They appear here, top-right, and fade away on their own.', actions: [{ label: 'Nice', action: '', primary: true }] }));
}

// ---------- test screenshots ----------
async function takeShots() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  fs.mkdirSync(SHOTS, { recursive: true });
  const snap = async (w, name) => {
    if (!alive(w)) return console.log('SHOT_MISSING', name);
    let img;
    for (let i = 0; i < 4 && !img; i++) {
      try {
        img = await w.webContents.capturePage();
      } catch {
        await wait(800);
      }
    }
    if (!img) return console.log('SHOT_FAILED', name);
    fs.writeFileSync(path.join(SHOTS, name + '.png'), img.toPNG());
    console.log('SHOT', name);
  };
  const logErrors = (w, name) => w.webContents.on('console-message', (e) => {
    if (e.level === 'error' || e.level === 3) console.log('CONSOLE_ERR', name, e.message);
  });
  await wait(2500);
  logErrors(win.dashboard, 'dashboard');
  if (!config.get().onboarded) {
    // Walk through the set-up screens.
    const js = (code) => win.dashboard.webContents.executeJavaScript(code);
    await snap(win.dashboard, 'onboard-1-name');
    await js(`const i=document.getElementById('name'); i.value='Sam'; i.dispatchEvent(new Event('input')); document.querySelector('[data-a=next]').click()`);
    await wait(700);
    await js(`document.querySelector('[data-role="Marketing"]').click()`);
    await wait(300);
    await snap(win.dashboard, 'onboard-2-role');
    await js(`document.querySelector('[data-a=next]').click()`);
    await wait(700);
    await snap(win.dashboard, 'onboard-3-tracking');
    await js(`document.querySelector('[data-a=next]').click()`);
    await wait(2500);
    await snap(win.dashboard, 'onboard-4-access');
    await js(`document.querySelector('[data-a=next]').click()`);
    await wait(2500);
    console.log('ONBOARDED', config.get().onboarded, JSON.stringify(config.get().profile), 'tracking:', trackingStarted);
  }
  if (process.env.DAYBOOK_SHOT_DATE) {
    await win.dashboard.webContents.executeJavaScript(`S.date='${process.env.DAYBOOK_SHOT_DATE}'; S.week=UI.weekStart(S.date);`);
  }
  for (const tab of (process.env.DAYBOOK_TABS || 'calendar,apps,eventlog,week,reports,categories,settings').split(',')) {
    win.dashboard.webContents.send('navigate', tab);
    await wait(1600);
    await snap(win.dashboard, 'dash-' + tab);
  }
  // Calendar entry details panel
  win.dashboard.webContents.send('navigate', 'calendar');
  await wait(1500);
  await win.dashboard.webContents.executeJavaScript("(document.querySelector('[data-entry]')||{click(){}}).click()");
  await wait(800);
  await snap(win.dashboard, 'dash-calendar-entry');
  if (alive(win.widget)) await snap(win.widget, 'widget');
  if (process.env.DAYBOOK_SHOTS_FULL) {
    showReport('daily');
    await wait(2000);
    logErrors(win.report, 'report');
    await snap(win.report, 'report-daily');
    showQuick();
    await wait(1500);
    await snap(win.quick, 'quick');
    win.quick.hide();
  }
  if (process.env.DAYBOOK_EMAIL_PREVIEW) {
    fs.writeFileSync(path.join(SHOTS, 'email-daily.html'), reports.daily().html);
    fs.writeFileSync(path.join(SHOTS, 'email-weekly.html'), reports.weekly().html);
    for (const n of ['email-daily', 'email-weekly']) {
      const w = new BrowserWindow({ width: 640, height: 1400, show: false, webPreferences: { sandbox: true, javascript: false } });
      await w.loadFile(path.join(SHOTS, n + '.html'));
      await wait(500);
      await snap(w, n);
      w.destroy();
    }
  }
}

// ---------- startup ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showDashboard('calendar'));
  // An unexpected error must never freeze tracking behind an error dialog: note it in
  // error.log (in the data folder) and keep going.
  const logError = (kind, err) => {
    try {
      const line = `${new Date().toISOString()} ${kind}: ${(err && err.stack) || err}\n`;
      fs.appendFileSync(path.join(app.getPath('userData'), 'error.log'), line);
    } catch {}
  };
  process.on('uncaughtException', (err) => logError('uncaught', err));
  process.on('unhandledRejection', (err) => logError('unhandled', err));
  // After a crash or force-quit, macOS can show a "reopen windows?" alert on the next launch.
  // For a background tracker that alert is often hidden on another desktop and freezes the app,
  // so tracking silently stops. Tell macOS not to ask (takes effect from the next launch).
  try {
    const { systemPreferences } = require('electron');
    systemPreferences.setUserDefault('ApplePersistenceIgnoreState', 'boolean', true);
    systemPreferences.setUserDefault('NSQuitAlwaysKeepsWindows', 'boolean', false);
  } catch {}

  // No window may leave Morning's own pages: a link or file dragged onto a window, or any other
  // page change, is refused (a website loaded there would get Morning's controls). Real links
  // open in your browser instead.
  app.on('web-contents-created', (_e, wc) => {
    const stay = (ev, url) => { if (!isOwnPage(url)) ev.preventDefault(); };
    wc.on('will-navigate', stay);
    wc.on('will-redirect', stay);
    wc.on('will-attach-webview', (ev) => ev.preventDefault());
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
  });

  app.whenReady().then(() => {
    config.load();
    db.open();
    // New rules arrived with an update: sort past "Uncategorised" time with them (once).
    // Only Uncategorised rows are touched, so answers you gave the distraction check stay.
    if (config.get().needsRecategorize) {
      try { recategorizeAll((r) => r.category === 'other'); } catch (e) { logError('recategorize', e); }
      config.update({ needsRecategorize: false });
    }
    registerIpc();
    sessions.init();
    tracker.sessionProvider = () => sessions.current;
    tracker.on('activity', onActivity);
    tracker.on('change', () => buildTrayMenu());
    if (config.get().onboarded) startTracking();
    sessions.on('started', onSessionStarted);
    sessions.on('ended', onSessionEnded);
    sessions.on('change', () => {
      todayCache.at = 0;
      buildTrayMenu();
      broadcast('state', buildState());
    });

    tray = new Tray(trayIcon(0));
    applySettingsEffects(null);

    setInterval(() => {
      updateTrayTitle();
      broadcast('state', buildState());
    }, 1000);
    setInterval(buildTrayMenu, 30000);
    setInterval(() => checkSchedules().catch(() => {}), 30000);
    setTimeout(() => checkSchedules().catch(() => {}), 5000);
    powerMonitor.on('resume', () => setTimeout(() => checkSchedules().catch(() => {}), 5000));
    screen.on('display-removed', () => ensureWidget());

    let atLogin = false;
    try {
      atLogin = app.getLoginItemSettings().wasOpenedAtLogin || process.argv.includes('--hidden');
    } catch {}
    if (!config.get().onboarded) showDashboard();
    else if (!atLogin) showDashboard('calendar');
    if (SHOTS) takeShots().catch((e) => console.error('SHOTS_FAIL', e)).finally(() => app.quit());
  });

  app.on('activate', () => showDashboard('calendar'));
  app.on('window-all-closed', (e) => e.preventDefault());

  // Quitting: save the current activity, close the data file, then exit straight away.
  // We don't wait for windows to close one by one: a hidden window on another desktop
  // (Space) can stall a normal close forever, which left the app stuck half-quit.
  const finishQuit = () => {
    db.close();
    for (const w of BrowserWindow.getAllWindows()) {
      try { w.destroy(); } catch {}
    }
    try { if (tray) tray.destroy(); } catch {}
    app.exit(0);
  };
  app.on('before-quit', (e) => {
    e.preventDefault();
    if (quitting) return;
    quitting = true;
    try { tracker.stop(); } catch (err) { console.error('tracker stop failed', err); }
    try { globalShortcut.unregisterAll(); } catch {}
    setTimeout(() => app.exit(0), 8000).unref(); // safety net: never hang on quit
    if (config.get().supabase.enabled) {
      Promise.race([sync.run().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]).finally(finishQuit);
    } else {
      setImmediate(finishQuit);
    }
  });
  // "Quit" sent from the command line or by macOS at log-out goes through the same path.
  process.on('SIGTERM', () => app.quit());
  process.on('SIGINT', () => app.quit());
}
