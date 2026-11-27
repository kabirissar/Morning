// Optional backup to your own Supabase project (off by default).
// level "full": every activity incl. window titles + websites; "totals": daily totals only.
const config = require('./config');
const db = require('./db');
const analytics = require('./analytics');

const now = () => Math.floor(Date.now() / 1000);
const iso = (t) => (t == null ? null : new Date(t * 1000).toISOString());

function creds() {
  const s = config.get().supabase;
  const key = config.decrypt(s.keyEnc);
  const url = (s.url || '').trim().replace(/\/+$/, '');
  if (!url || !key) throw new Error('Add your Supabase project URL and key in Settings → Cloud backup first.');
  return { url, key };
}

function headers(key) {
  const h = { apikey: key, 'Content-Type': 'application/json' };
  if (key.startsWith('eyJ')) h.Authorization = `Bearer ${key}`; // legacy JWT-style keys
  return h;
}

async function request(path, { method = 'GET', body, prefer } = {}) {
  const { url, key } = creds();
  const h = headers(key);
  if (prefer) h.Prefer = prefer;
  const res = await fetch(`${url}/rest/v1/${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const j = await res.json();
      msg = j.message || j.hint || msg;
      if (j.code === '42P01' || /does not exist|schema cache/i.test(msg)) {
        msg = 'Morning\'s tables are missing in Supabase. Run supabase/schema.sql in the Supabase SQL Editor.';
      }
    } catch {}
    throw new Error(msg);
  }
  return res;
}

async function upsert(table, rows, conflict) {
  if (!rows.length) return;
  for (let i = 0; i < rows.length; i += 500) {
    await request(`${table}?on_conflict=${conflict}`, {
      method: 'POST',
      body: rows.slice(i, i + 500),
      prefer: 'resolution=merge-duplicates,return=minimal',
    });
  }
}

async function test() {
  await request('daybook_daily?select=day&limit=1');
  return true;
}

// Activity you deleted on this Mac (Tasks → Clear task → also delete the tracked activity) is
// deleted from the backup too, and those days' totals are sent again.
// One "totals for this day" row for the backup.
function dayRow(device, d) {
  const [x] = analytics.days(d, 1);
  return { device_id: device, day: d, total_seconds: x.total, focus_seconds: x.focus, distracting_seconds: x.distracting, by_category: x.byCategory, updated_at: new Date().toISOString() };
}

async function sendDeletes(device, level) {
  const read = () => JSON.parse(db.kvGet('sync-deletes') || '{"ids":[],"days":[]}');
  // Each save re-reads the list and removes only what was just sent, so items queued while a
  // request was on its way (you cleared another task meanwhile) stay for the next run.
  const drop = (ids, days, before) => {
    const q = read();
    q.ids = q.ids.filter((id) => !ids.has(id));
    q.days = q.days.filter((d) => !days.has(d));
    if (before && q.before === before) delete q.before;
    db.kvSet('sync-deletes', JSON.stringify(q));
  };
  const q = read();
  if (!q.ids.length && !q.days.length && !q.before) return;
  // Settings → Delete everything before: everything older than that goes from the backup too.
  if (q.before) {
    const dev = encodeURIComponent(device);
    if (level === 'full') await request(`daybook_events?device_id=eq.${dev}&end_at=lt.${encodeURIComponent(iso(q.before))}`, { method: 'DELETE', prefer: 'return=minimal' });
    await request(`daybook_daily?device_id=eq.${dev}&day=lt.${analytics.dayOf(q.before)}`, { method: 'DELETE', prefer: 'return=minimal' });
    await request(`daybook_sessions?device_id=eq.${dev}&start_at=lt.${encodeURIComponent(iso(q.before))}`, { method: 'DELETE', prefer: 'return=minimal' });
    drop(new Set(), new Set(), q.before);
  }
  if (level === 'full') {
    for (let i = 0; i < q.ids.length; i += 200) {
      const part = q.ids.slice(i, i + 200).map(Number);
      await request(`daybook_events?device_id=eq.${encodeURIComponent(device)}&local_id=in.(${part.join(',')})`, { method: 'DELETE', prefer: 'return=minimal' });
      drop(new Set(part), new Set());
    }
  } else drop(new Set(q.ids), new Set());
  await upsert('daybook_daily', q.days.map((d) => dayRow(device, d)), 'device_id,day');
  drop(new Set(), new Set(q.days));
}

let running = false;

async function run() {
  if (running) return { skipped: true };
  running = true;
  const s = config.get();
  const device = s.deviceId;
  const level = s.supabase.level;
  const result = { events: 0, days: 0, sessions: 0, pruned: 0 };
  try {
    await sendDeletes(device, level);
    const cutoff = now() - 60; // only finished activities
    const days = new Set([analytics.dateStr()]);
    for (let batch = 0; batch < 40; batch++) {
      const pending = db.unsynced('events', cutoff, 1000);
      if (!pending.length) break;
      for (const e of pending) days.add(analytics.dayOf(e.start));
      if (level === 'full') {
        await upsert(
          'daybook_events',
          pending.map((e) => ({
            device_id: device, local_id: e.id, start_at: iso(e.start), end_at: iso(e.end), seconds: e.end - e.start,
            app: e.app, bundle_id: e.bundle_id, title: e.title, url: e.url, domain: e.domain, category: e.category,
            session_id: e.session_id,
          })),
          'device_id,local_id'
        );
      }
      // Daily totals for the days touched by this batch (recomputed fully, so re-sends are safe).
      const dayRows = [...days].map((d) => dayRow(device, d));
      await upsert('daybook_daily', dayRows, 'device_id,day');
      result.days += dayRows.length;
      days.clear();
      db.markSynced('events', pending.map((e) => e.id));
      result.events += pending.length;
    }
    if (days.size) {
      const dayRows = [...days].map((d) => dayRow(device, d));
      await upsert('daybook_daily', dayRows, 'device_id,day');
      result.days += dayRows.length;
    }
    const sess = db.unsynced('sessions', cutoff, 1000);
    await upsert(
      'daybook_sessions',
      sess.map((x) => ({
        device_id: device, local_id: x.id, type: x.type, start_at: iso(x.start), end_at: iso(x.end),
        planned_end_at: iso(x.planned_end), project: x.project,
      })),
      'device_id,local_id'
    );
    db.markSynced('sessions', sess.map((x) => x.id));
    result.sessions = sess.length;

    const keepDays = Number(s.supabase.pruneLocalAfterDays) || 0;
    if (keepDays > 0 && level === 'full') result.pruned = db.pruneSynced(now() - keepDays * 86400);

    config.update({ supabase: { lastSync: new Date().toISOString(), lastError: null } });
    return result;
  } catch (e) {
    config.update({ supabase: { lastError: String(e.message || e) } });
    throw e;
  } finally {
    running = false;
  }
}

module.exports = { run, test };
