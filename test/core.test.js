// Checks for the parts of Morning that are easy to break and expensive when they do: the 5 AM day,
// sorting unknown sites, reading agent logs, the notch's "+15 min", what "Clear task" deletes, the
// cloud-backup delete list, and answered distraction time. Run: npm test (no app, no real data:
// everything happens in a temporary folder with made-up activity).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const Module = require('module');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'morning-test-'));
process.env.DAYBOOK_CLAUDE_DIR = path.join(DIR, 'claude');
process.env.DAYBOOK_CODEX_DIR = path.join(DIR, 'codex');
fs.mkdirSync(path.join(DIR, 'claude', 'proj'), { recursive: true });
// The app's main-process modules ask Electron for their data folder; point them at DIR.
const realLoad = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'electron') return { app: { getPath: () => DIR }, safeStorage: { isEncryptionAvailable: () => false } };
  return realLoad.call(this, req, ...rest);
};

const M = path.join(__dirname, '..', 'src', 'main');
const config = require(path.join(M, 'config'));
config.load();
const db = require(path.join(M, 'db'));
db.open();
const an = require(path.join(M, 'analytics'));
const rules = require(path.join(M, 'rules'));
const tasks = require(path.join(M, 'tasks'));
const { Agents } = require(path.join(M, 'agents'));
const Planner = require(path.join(M, 'planner'));
const Distraction = require(path.join(M, 'distraction'));
const sync = require(path.join(M, 'sync'));

const now = () => Math.floor(Date.now() / 1000);
const at = (y, m, d, h, min = 0) => Math.floor(new Date(y, m - 1, d, h, min).getTime() / 1000);
const event = (start, mins, url, extra = {}) => db.insertEvent({ start, end: start + mins * 60, app: 'Google Chrome', bundleId: null, title: extra.title || 'Page', url, domain: url && url.startsWith('http') ? new URL(url).hostname.replace(/^www\./, '') : null, category: extra.category || 'other' });

test('work after midnight counts toward the day before (5 AM day start)', () => {
  assert.equal(an.dayOf(at(2026, 11, 20, 2)), '2026-11-19');
  assert.equal(an.dayOf(at(2026, 11, 20, 6)), '2026-11-20');
  assert.equal(an.minutesOf('18:30', 0), 1110);
  assert.equal(an.minutesOf('later', 540), 540);
});

test('an unknown site read after sales work stays Research for the whole visit', () => {
  const R = [{ match: 'domain', pattern: 'apollo.io', category: 'crm' }];
  const t = at(2026, 11, 20, 10);
  const rows = [
    { start: t, end: t + 600, url: 'https://app.apollo.io/lists' },
    { start: t + 600, end: t + 900, url: 'https://prospect-co.com/about' },
    { start: t + 900, end: t + 1500, url: 'https://prospect-co.com/team' }, // would flip without the same-site rule
  ];
  assert.deepEqual(rules.categorizeWithContext(rows, R), ['crm', 'research', 'research']);
});

test('agent logs: a character split across reads stays intact, and a shrunk log is read again', async () => {
  const sid = 'aaaaaaaa-0000-0000-0000-000000000001';
  const f = path.join(DIR, 'claude', 'proj', `${sid}.jsonl`);
  const iso = (ms) => new Date(ms).toISOString();
  const t0 = Date.now() - 20 * 60e3;
  let out = JSON.stringify({ type: 'user', sessionId: sid, cwd: '/x/proj', timestamp: iso(t0), message: { role: 'user', content: 'Build it — please' } }) + '\n';
  for (let i = 0; Buffer.byteLength(out) < 4 * 1024 * 1024 + 2000; i++) {
    out += JSON.stringify({ type: 'assistant', sessionId: sid, timestamp: iso(t0 + 1000 + i * 50), message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'text', text: '“—’ ' + 'é'.repeat(300) }] } }) + '\n';
  }
  out += JSON.stringify({ type: 'assistant', sessionId: sid, timestamp: iso(t0 + 10 * 60e3), message: { role: 'assistant', stop_reason: 'end_turn', content: [] } }) + '\n';
  fs.writeFileSync(f, out);
  const ag = new Agents({ config });
  await ag.scan();
  let a = db.agentSession('claude', sid);
  assert.equal(a.state, 'done', 'the last line (end of turn) was read');
  assert.equal(a.offset, fs.statSync(f).size, 'read position matches the file exactly');
  fs.writeFileSync(f, JSON.stringify({ type: 'user', sessionId: sid, timestamp: iso(t0 + 12 * 60e3), message: { role: 'user', content: 'next' } }) + '\n');
  await ag.scan();
  a = db.agentSession('claude', sid);
  assert.equal(a.state, 'working');
  assert.equal(a.offset, fs.statSync(f).size);
});

test('"+15 min" pushes every following block along, with no overlaps', () => {
  const ids = ['A', 'B', 'C'].map((title) => tasks.add({ title }));
  const t = now();
  const A = db.insertBlock(ids[0], t - 1800, t - 30);
  db.insertBlock(ids[1], t - 30, t + 3600);
  db.insertBlock(ids[2], t + 3600, t + 7200);
  const p = new Planner({ config, db, tasks, tracker: { status: () => ({}) }, isBusy: () => false, openLink() {}, openTasks() {} });
  p.emit = () => {};
  p.phase = 'ask';
  p.cur = { type: 'end', block: db.blocksBetween(t - 4000, t + 8000).find((b) => b.id === A) };
  p.answer('more');
  clearTimeout(p.timer);
  const list = db.blocksBetween(t - 4000, t + 9000).filter((b) => ids.includes(b.task_id)).sort((x, y) => x.start - y.start);
  for (let i = 1; i < list.length; i++) assert.ok(list[i].start >= list[i - 1].end, `${list[i].title} starts after ${list[i - 1].title} ends`);
});

test('removing a link from a task stops counting that page', () => {
  const id = tasks.add({ title: 'Link test' });
  const url = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWx/edit';
  tasks.update(id, { addLink: { url } });
  assert.equal(db.getTask(id).keys.length, 1);
  tasks.update(id, { removeLink: url });
  assert.equal(db.getTask(id).keys.length, 0);
});

test('"Clear task" finds local sites (with a port) and local files', () => {
  const t = at(2026, 11, 18, 11);
  event(t, 10, 'http://localhost:3000/dashboard', { title: 'My CRM' });
  event(t + 600, 5, 'file:///Users/me/Report.pdf', { title: 'Report.pdf' });
  const id = tasks.add({ title: 'Local work', keys: [tasks.keyForUrl('http://localhost:3000/dashboard'), 'page:' + an.pageKey('file:///Users/me/Report.pdf')] });
  const p = tasks.clearPreview([id]);
  assert.equal(p.events, 2);
  assert.equal(p.seconds, 15 * 60);
});

test('cloud backup: deletions queued while a backup is sending are kept for the next run', async (ctx) => {
  const t_after = (fn) => ctx.after(fn);
  let delay = 0;
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => setTimeout(() => { res.writeHead(req.method === 'GET' ? 200 : 201); res.end(req.method === 'GET' ? '[]' : ''); }, req.method === 'DELETE' ? delay : 0));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t_after(() => { server.close(); server.closeAllConnections(); config.update({ supabase: { enabled: false } }); });
  config.update({ supabase: { enabled: true, url: `http://127.0.0.1:${server.address().port}`, keyEnc: config.encrypt('local-test-key'), level: 'full' } });
  const t = at(2026, 11, 17, 9);
  const mk = (host) => { const id = tasks.add({ title: host, keys: ['page:' + host + '/x'] }); for (let i = 0; i < 3; i++) event(t + i * 300, 4, `https://${host}/x`); return id; };
  const A = mk('alpha.example');
  const B = mk('beta.example');
  db.markSynced('events', db.eventsWhere("domain IN ('alpha.example', 'beta.example')", []).map((e) => e.id));
  tasks.clear([A], true);
  delay = 300;
  const run = sync.run();
  await new Promise((r) => setTimeout(r, 100));
  tasks.clear([B], true); // while A's deletions are on their way
  await run;
  const q = JSON.parse(db.kvGet('sync-deletes'));
  assert.equal(q.ids.length, 3, "B's three rows wait for the next backup");
  delay = 0;
  await sync.run();
  assert.equal(JSON.parse(db.kvGet('sync-deletes')).ids.length, 0, 'and are sent then');
});

test('time you answered in the distraction check stays answered after renaming the entry', () => {
  const d = new Distraction({ config, tracker: {}, sessions: {}, db, catKind: () => 'neutral' });
  const t = at(2026, 11, 16, 15, 10);
  d.remember(t, t + 900);
  db.setLabel(t - 600, t + 1200, 'Afternoon slump'); // renaming the calendar entry around it
  assert.ok(Distraction.answeredRanges(db).some(([a, b]) => a <= t && b >= t + 900));
});

test('"Delete everything before" also removes agent history and old planned blocks', () => {
  const before = at(2026, 11, 15, 5);
  db.saveAgentSession({ tool: 'claude', sid: 'old', file: null, offset: 0, cwd: '/x/secret', title: 'Old secret', prompt: 'p', state: 'done', state_ts: before - 100, turn_start: null, last_ts: before - 100, span_id: null });
  db.insertAgentSpan('claude', 'old', before - 3600, before - 100);
  db.insertBlock(tasks.add({ title: 'old plan' }), before - 7200, before - 3600);
  db.deleteBefore(before);
  assert.equal(db.agentSpansBetween(0, before).length, 0);
  assert.equal(db.blocksBetween(0, before).length, 0);
  const s = db.agentSession('claude', 'old');
  assert.equal(s.title, null);
  assert.equal(s.cwd, null);
});

test('"Delete everything before" is sent to the cloud backup too', async (ctx) => {
  const seen = [];
  const server = http.createServer((req, res) => { req.resume(); req.on('end', () => { seen.push(`${req.method} ${decodeURIComponent(req.url)}`); res.writeHead(req.method === 'GET' ? 200 : 201); res.end(req.method === 'GET' ? '[]' : ''); }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  ctx.after(() => { server.close(); server.closeAllConnections(); config.update({ supabase: { enabled: false } }); });
  config.update({ supabase: { enabled: true, url: `http://127.0.0.1:${server.address().port}`, keyEnc: config.encrypt('local-test-key'), level: 'full' } });
  const before = at(2026, 11, 1, 5);
  db.kvSet('sync-deletes', JSON.stringify({ ids: [], days: [], before }));
  await sync.run();
  const deletes = seen.filter((s) => s.startsWith('DELETE'));
  assert.ok(deletes.some((s) => s.includes('daybook_events') && s.includes('end_at=lt.')), 'activity before the date');
  assert.ok(deletes.some((s) => s.includes('daybook_daily') && s.includes('day=lt.2026-11-01')), 'daily totals before the date');
  assert.equal(JSON.parse(db.kvGet('sync-deletes')).before, undefined, 'done, so not sent again');
});
