// Local SQLite database (built into Electron's Node — no extra installs).
const path = require('path');
const { app } = require('electron');
const { DatabaseSync } = require('node:sqlite');

let db;
const st = {}; // prepared statements

function open() {
  db = new DatabaseSync(path.join(app.getPath('userData'), 'daybook.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY,
      start INTEGER NOT NULL,
      end INTEGER NOT NULL,
      app TEXT, bundle_id TEXT, title TEXT, url TEXT, domain TEXT,
      category TEXT NOT NULL DEFAULT 'other',
      session_id INTEGER,
      synced INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS events_start ON events(start);
    CREATE INDEX IF NOT EXISTS events_end ON events(end);
    CREATE INDEX IF NOT EXISTS events_synced ON events(synced);
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY,
      type TEXT NOT NULL,
      start INTEGER NOT NULL,
      planned_end INTEGER,
      end INTEGER,
      project TEXT, note TEXT,
      synced INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS sessions_start ON sessions(start);
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS calls (
      id INTEGER PRIMARY KEY,
      start INTEGER NOT NULL,
      end INTEGER NOT NULL,
      app TEXT, title TEXT,
      synced INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS calls_start ON calls(start);
    CREATE TABLE IF NOT EXISTS entry_labels (
      id INTEGER PRIMARY KEY,
      start INTEGER NOT NULL,
      end INTEGER NOT NULL,
      title TEXT
    );
    -- Task backlog: what you're working on. "keys" say which tracked activity belongs to
    -- the task (a Google Sheet, a page, or a whole tool like Sales Navigator), as JSON.
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'todo',
      estimate INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      keys TEXT NOT NULL DEFAULT '[]',
      links TEXT NOT NULL DEFAULT '[]',
      position INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL,
      updated INTEGER NOT NULL
    );
    -- Time set aside for a task on Morning's own calendar.
    CREATE TABLE IF NOT EXISTS plan_blocks (
      id INTEGER PRIMARY KEY,
      task_id INTEGER NOT NULL,
      start INTEGER NOT NULL,
      end INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS plan_blocks_start ON plan_blocks(start);
    -- AI agents (Claude Code, Codex): one row per session, read from their local log files.
    -- Only the title, folder, times and state are kept, never the conversation.
    CREATE TABLE IF NOT EXISTS agent_sessions (
      tool TEXT NOT NULL,
      sid TEXT NOT NULL,
      file TEXT,
      offset INTEGER NOT NULL DEFAULT 0,
      cwd TEXT,
      title TEXT,
      prompt TEXT,
      state TEXT,
      state_ts INTEGER,
      turn_start INTEGER,
      last_ts INTEGER,
      span_id INTEGER,
      PRIMARY KEY (tool, sid)
    );
    -- Stretches of time an agent was working.
    CREATE TABLE IF NOT EXISTS agent_spans (
      id INTEGER PRIMARY KEY,
      tool TEXT NOT NULL,
      sid TEXT NOT NULL,
      start INTEGER NOT NULL,
      end INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS agent_spans_start ON agent_spans(start);
  `);
  st.insertCall = db.prepare('INSERT INTO calls (start, end, app, title) VALUES (?,?,?,?)');
  st.extendCall = db.prepare('UPDATE calls SET end = ? WHERE id = ?');
  st.callsIn = db.prepare('SELECT * FROM calls WHERE end > ? AND start < ? ORDER BY start');
  st.labelsIn = db.prepare('SELECT * FROM entry_labels WHERE end > ? AND start < ?');
  st.insertEvent = db.prepare(
    'INSERT INTO events (start, end, app, bundle_id, title, url, domain, category, session_id) VALUES (?,?,?,?,?,?,?,?,?)'
  );
  st.extendEvent = db.prepare('UPDATE events SET end = ? WHERE id = ?');
  st.overlap = db.prepare('SELECT * FROM events WHERE end > ? AND start < ? ORDER BY start');
  st.catTotals = db.prepare(
    'SELECT category, SUM(MIN(end, ?) - MAX(start, ?)) AS seconds FROM events WHERE end > ? AND start < ? GROUP BY category'
  );
  st.kvGet = db.prepare('SELECT value FROM kv WHERE key = ?');
  st.kvSet = db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  st.insertSession = db.prepare('INSERT INTO sessions (type, start, planned_end, project) VALUES (?,?,?,?)');
  st.endSession = db.prepare('UPDATE sessions SET end = ?, synced = 0 WHERE id = ?');
  st.extendSession = db.prepare('UPDATE sessions SET planned_end = ?, synced = 0 WHERE id = ?');
  st.sessionsIn = db.prepare('SELECT * FROM sessions WHERE start < ? AND COALESCE(end, planned_end, start) > ? ORDER BY start');
  st.openSessions = db.prepare('SELECT * FROM sessions WHERE end IS NULL');
  return db;
}

function insertEvent(e) {
  const r = st.insertEvent.run(e.start, e.end, e.app, e.bundleId, e.title, e.url, e.domain, e.category, e.sessionId ?? null);
  return Number(r.lastInsertRowid);
}

function extendEvent(id, end) {
  st.extendEvent.run(end, id);
}

function eventsBetween(from, to) {
  return st.overlap.all(from, to).map((e) => ({ ...e, start: Math.max(e.start, from), end: Math.min(e.end, to) }));
}

function allEventsLite() {
  return db.prepare('SELECT id, start, end, app, title, url, category FROM events ORDER BY start').all();
}

function categoryTotals(from, to) {
  const out = {};
  for (const r of st.catTotals.all(to, from, from, to)) out[r.category] = r.seconds;
  return out;
}

function kvGet(key) {
  const r = st.kvGet.get(key);
  return r ? r.value : null;
}
function kvSet(key, value) {
  st.kvSet.run(key, value == null ? null : String(value));
}

function startSession(type, start, plannedEnd, project) {
  return Number(st.insertSession.run(type, start, plannedEnd, project || null).lastInsertRowid);
}
function endSession(id, end) {
  st.endSession.run(end, id);
}
function extendSession(id, plannedEnd) {
  st.extendSession.run(plannedEnd, id);
}
function sessionsBetween(from, to) {
  return st.sessionsIn.all(to, from);
}
function openSessions() {
  return st.openSessions.all();
}
function getSession(id) {
  return db.prepare('SELECT * FROM sessions WHERE id = ?').get(id);
}

function unsynced(table, olderThan, limit = 500) {
  if (table === 'events') {
    return db.prepare('SELECT * FROM events WHERE synced = 0 AND end < ? ORDER BY id LIMIT ?').all(olderThan, limit);
  }
  return db.prepare('SELECT * FROM sessions WHERE synced = 0 AND end IS NOT NULL ORDER BY id LIMIT ?').all(limit);
}

function markSynced(table, ids) {
  if (!ids.length) return;
  const t = table === 'events' ? 'events' : 'sessions';
  const stmt = db.prepare(`UPDATE ${t} SET synced = 1 WHERE id = ?`);
  tx(() => ids.forEach((id) => stmt.run(id)));
}

function resetSynced() {
  db.exec('UPDATE events SET synced = 0; UPDATE sessions SET synced = 0;');
}

function pruneSynced(before) {
  return Number(db.prepare('DELETE FROM events WHERE synced = 1 AND end < ?').run(before).changes);
}

function deleteBefore(before) {
  const n = Number(db.prepare('DELETE FROM events WHERE end < ?').run(before).changes);
  db.prepare('DELETE FROM sessions WHERE COALESCE(end, start) < ?').run(before);
  db.prepare('DELETE FROM calls WHERE end < ?').run(before);
  db.prepare('DELETE FROM entry_labels WHERE end < ?').run(before);
  db.prepare('DELETE FROM plan_blocks WHERE end < ?').run(before);
  db.prepare('DELETE FROM agent_spans WHERE end < ?').run(before);
  // Agent sessions that ended before the date lose their name and folder; the row itself stays
  // (it remembers how far the log was read, so old activity isn't read back in).
  db.prepare('UPDATE agent_sessions SET title = NULL, prompt = NULL, cwd = NULL WHERE last_ts < ?').run(before);
  return n;
}

function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Re-run categorisation over stored history. catFn(row) -> category key.
function recategorize(catFn, filter, privateKeys) {
  const rows = db.prepare('SELECT id, start, end, app, title, url, category FROM events').all();
  const upd = db.prepare('UPDATE events SET category = ?, synced = 0 WHERE id = ?');
  const updPriv = db.prepare('UPDATE events SET category = ?, title = NULL, url = NULL, domain = NULL, synced = 0 WHERE id = ?');
  let changed = 0;
  tx(() => {
    for (const r of rows) {
      if (filter && !filter(r)) continue;
      const c = catFn(r);
      if (c && c !== r.category) {
        (privateKeys && privateKeys.has(c) ? updPriv : upd).run(c, r.id);
        changed++;
      }
    }
  });
  return changed;
}

// Move events in [start, end] that match(row) to another category (used when you answer
// the distraction check: "It's work" -> Research, "Break" -> Break).
function setCategoryInRange(start, end, match, category) {
  const rows = db.prepare('SELECT id, app, domain, category FROM events WHERE end > ? AND start < ?').all(start, end);
  const upd = db.prepare('UPDATE events SET category = ?, synced = 0 WHERE id = ?');
  let changed = 0;
  tx(() => {
    for (const r of rows) {
      if (r.category === category || !match(r)) continue;
      upd.run(category, r.id);
      changed++;
    }
  });
  return changed;
}

function insertCall(start, app, title) {
  return Number(st.insertCall.run(start, start, app, title).lastInsertRowid);
}
function extendCall(id, end) {
  st.extendCall.run(end, id);
}
function callsBetween(from, to) {
  return st.callsIn.all(from, to).map((c) => ({ ...c, start: Math.max(c.start, from), end: Math.min(c.end, to) }));
}
function labelsBetween(from, to) {
  return st.labelsIn.all(from, to);
}
// Save a hand-written title for a calendar entry (replaces any label overlapping it).
function setLabel(start, end, title) {
  tx(() => {
    db.prepare('DELETE FROM entry_labels WHERE end > ? AND start < ?').run(start + 1, end - 1);
    if (title && title.trim()) db.prepare('INSERT INTO entry_labels (start, end, title) VALUES (?,?,?)').run(start, end, title.trim());
  });
}

// ---------- tasks and planned time ----------
const parseTask = (r) => r && { ...r, keys: JSON.parse(r.keys || '[]'), links: JSON.parse(r.links || '[]') };
function listTasks() {
  return db.prepare('SELECT * FROM tasks ORDER BY position, id').all().map(parseTask);
}
function getTask(id) {
  return parseTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id));
}
function insertTask(t) {
  const now = Math.floor(Date.now() / 1000);
  const pos = Number((db.prepare('SELECT MAX(position) AS m FROM tasks').get() || {}).m || 0) + 1;
  const r = db.prepare('INSERT INTO tasks (title, status, estimate, notes, keys, links, position, created, updated) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(t.title, t.status || 'todo', t.estimate || 0, t.notes || '', JSON.stringify(t.keys || []), JSON.stringify(t.links || []), pos, now, now);
  return Number(r.lastInsertRowid);
}
const TASK_FIELDS = ['title', 'status', 'estimate', 'notes', 'keys', 'links', 'position'];
function updateTask(id, patch) {
  const sets = [];
  const vals = [];
  for (const f of TASK_FIELDS) {
    if (patch[f] === undefined) continue;
    sets.push(`${f} = ?`);
    vals.push(f === 'keys' || f === 'links' ? JSON.stringify(patch[f]) : patch[f]);
  }
  if (!sets.length) return;
  sets.push('updated = ?');
  vals.push(Math.floor(Date.now() / 1000), id);
  db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
}
function deleteTasks(ids) {
  tx(() => {
    for (const id of ids) {
      db.prepare('DELETE FROM plan_blocks WHERE task_id = ?').run(id);
      db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    }
  });
}
function blocksBetween(from, to) {
  return db.prepare('SELECT b.*, t.title, t.status FROM plan_blocks b JOIN tasks t ON t.id = b.task_id WHERE b.end > ? AND b.start < ? ORDER BY b.start').all(from, to);
}
function insertBlock(taskId, start, end) {
  return Number(db.prepare('INSERT INTO plan_blocks (task_id, start, end) VALUES (?,?,?)').run(taskId, start, end).lastInsertRowid);
}
function updateBlock(id, start, end) {
  db.prepare('UPDATE plan_blocks SET start = ?, end = ? WHERE id = ?').run(start, end, id);
}
function deleteBlock(id) {
  db.prepare('DELETE FROM plan_blocks WHERE id = ?').run(id);
}
// Remove planned blocks that haven't started yet in [from, to) (before a fresh suggestion).
function deleteFutureBlocks(from, to) {
  return Number(db.prepare('DELETE FROM plan_blocks WHERE start >= ? AND start < ?').run(from, to).changes);
}
function deleteEventIds(ids) {
  const del = db.prepare('DELETE FROM events WHERE id = ?');
  tx(() => { for (const id of ids) del.run(id); });
  return ids.length;
}

// ---------- AI agents ----------
function agentSession(tool, sid) {
  return db.prepare('SELECT * FROM agent_sessions WHERE tool = ? AND sid = ?').get(tool, sid);
}
function agentSessions() {
  return db.prepare('SELECT * FROM agent_sessions').all();
}
const AGENT_FIELDS = ['file', 'offset', 'cwd', 'title', 'prompt', 'state', 'state_ts', 'turn_start', 'last_ts', 'span_id'];
function saveAgentSession(a) {
  db.prepare(`INSERT INTO agent_sessions (tool, sid, ${AGENT_FIELDS.join(', ')}) VALUES (?, ?, ${AGENT_FIELDS.map(() => '?').join(', ')})
    ON CONFLICT(tool, sid) DO UPDATE SET ${AGENT_FIELDS.map((f) => `${f} = excluded.${f}`).join(', ')}`)
    .run(a.tool, a.sid, ...AGENT_FIELDS.map((f) => (a[f] === undefined ? null : a[f])));
}
function insertAgentSpan(tool, sid, start, end) {
  return Number(db.prepare('INSERT INTO agent_spans (tool, sid, start, end) VALUES (?,?,?,?)').run(tool, sid, start, end).lastInsertRowid);
}
function extendAgentSpan(id, end) {
  db.prepare('UPDATE agent_spans SET end = MAX(end, ?) WHERE id = ?').run(end, id);
}
function agentSpansBetween(from, to) {
  return db.prepare(`SELECT p.*, s.cwd, s.title, s.prompt, s.state FROM agent_spans p LEFT JOIN agent_sessions s ON s.tool = p.tool AND s.sid = p.sid
    WHERE p.end > ? AND p.start < ? ORDER BY p.start`).all(from, to);
}

// A category made Private: forget the titles and addresses already saved for it (synced = 0 so
// the cloud backup gets the cleaned rows too).
function scrubCategory(key) {
  return Number(db.prepare('UPDATE events SET title = NULL, url = NULL, domain = NULL, synced = 0 WHERE category = ? AND (title IS NOT NULL OR url IS NOT NULL)').run(key).changes);
}
function setCategoryAll(from, to) {
  return Number(db.prepare('UPDATE events SET category = ?, synced = 0 WHERE category = ?').run(to, from).changes);
}

// Rows matching a WHERE clause built by the caller from fixed pieces (values go in params).
function eventsWhere(where, params) {
  return db.prepare(`SELECT * FROM events WHERE ${where} ORDER BY start`).all(...params);
}
// When tracking started (uses the start index, so it's instant even with years of data).
function firstEventStart() {
  const r = db.prepare('SELECT MIN(start) AS first FROM events').get();
  return r ? r.first : null;
}

function stats() {
  const ev = db.prepare('SELECT COUNT(*) AS n, MIN(start) AS first, SUM(synced = 0) AS pending FROM events').get();
  return { events: Number(ev.n), firstEvent: ev.first, pendingSync: Number(ev.pending || 0) };
}

// The app ID (bundle id) we recorded for an app name, used to find its icon.
function bundleOf(appName) {
  try {
    const r = db.prepare('SELECT bundle_id FROM events WHERE app = ? AND bundle_id IS NOT NULL ORDER BY id DESC LIMIT 1').get(appName);
    return r ? r.bundle_id : null;
  } catch {
    return null;
  }
}

function close() {
  try {
    db.close();
  } catch {}
}

module.exports = {
  open, insertEvent, extendEvent, eventsBetween, allEventsLite, categoryTotals, kvGet, kvSet,
  startSession, endSession, extendSession, sessionsBetween, openSessions, getSession,
  unsynced, markSynced, resetSynced, pruneSynced, deleteBefore, recategorize, stats, close,
  insertCall, extendCall, callsBetween, labelsBetween, setLabel, bundleOf, setCategoryInRange,
  listTasks, getTask, insertTask, updateTask, deleteTasks, blocksBetween, insertBlock, updateBlock, deleteBlock,
  deleteFutureBlocks, deleteEventIds, eventsWhere, firstEventStart, scrubCategory, setCategoryAll,
  agentSession, agentSessions, saveAgentSession, insertAgentSpan, extendAgentSpan, agentSpansBetween, tx,
};
