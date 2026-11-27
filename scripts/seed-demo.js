// Fills a TEST database with ~2 weeks of realistic fake activity, for trying out the dashboard.
// Usage: node scripts/seed-demo.js /path/to/test-folder   (never point this at your real data folder)
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { categorize, domainOf } = require('../src/main/rules');
const { rules } = require('../src/main/defaults');

const dir = process.argv[2];
if (!dir || /Application Support\/Daybook\/?$/.test(dir)) {
  console.error('Pass a separate test folder (not your real Daybook folder).');
  process.exit(1);
}
const db = new DatabaseSync(path.join(dir, 'daybook.sqlite'));
db.exec(`CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, start INTEGER NOT NULL, end INTEGER NOT NULL, app TEXT, bundle_id TEXT, title TEXT, url TEXT, domain TEXT, category TEXT NOT NULL DEFAULT 'other', session_id INTEGER, synced INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions (id INTEGER PRIMARY KEY, type TEXT NOT NULL, start INTEGER NOT NULL, planned_end INTEGER, end INTEGER, project TEXT, note TEXT, synced INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS calls (id INTEGER PRIMARY KEY, start INTEGER NOT NULL, end INTEGER NOT NULL, app TEXT, title TEXT, synced INTEGER NOT NULL DEFAULT 0);
DELETE FROM events; DELETE FROM sessions; DELETE FROM calls;`);

const ACTS = [
  [8, 'Google Chrome', 'Q4 Campaign Plan - Google Docs', 'https://docs.google.com/document/d/1abc/edit'],
  [6, 'Figma', 'Landing page v3 – Figma', null],
  [6, 'Google Chrome', 'Inbox (12) - Gmail', 'https://mail.google.com/mail/u/0/#inbox'],
  [5, 'Slack', 'marketing-team | Slack', null],
  [4, 'Google Chrome', 'Campaigns – Google Ads', 'https://ads.google.com/aw/campaigns'],
  [4, 'Google Chrome', 'Ads Manager - Meta', 'https://adsmanager.facebook.com/adsmanager/manage'],
  [4, 'Google Chrome', 'Leads Master Sheet - Google Sheets', 'https://docs.google.com/spreadsheets/d/9xyz/edit'],
  [3, 'Google Chrome', 'Home | HubSpot', 'https://app.hubspot.com/contacts'],
  [3, 'Google Chrome', 'Reports – Analytics', 'https://analytics.google.com/analytics/web/'],
  [3, 'Claude', 'Draft LinkedIn post ideas', null],
  [3, 'Google Chrome', 'Feed | LinkedIn', 'https://www.linkedin.com/feed/'],
  [2, 'Canva', 'Instagram carousel – Canva', null],
  [2, 'zoom.us', 'Zoom Meeting', null],
  [2, 'Google Chrome', 'Weekly sync - Google Meet', 'https://meet.google.com/abc-defg-hij'],
  [2, 'Notion', 'Content calendar', null],
  [2, 'Google Chrome', 'YouTube', 'https://www.youtube.com/watch?v=x'],
  [1, 'Google Chrome', 'Instagram', 'https://www.instagram.com/'],
  [1, 'Google Chrome', 'Amazon.in: Shopping', 'https://www.amazon.in/'],
  [1, 'WhatsApp', 'WhatsApp', null],
  [1, 'Finder', 'Downloads', null],
  [1, 'Google Chrome', 'BBC News', 'https://www.bbc.com/news'],
];
const total = ACTS.reduce((a, b) => a + b[0], 0);
let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = () => {
  let r = rnd() * total;
  for (const a of ACTS) if ((r -= a[0]) < 0) return a;
  return ACTS[0];
};
const ins = db.prepare('INSERT INTO events (start, end, app, title, url, domain, category, synced) VALUES (?,?,?,?,?,?,?,0)');
const insS = db.prepare('INSERT INTO sessions (type, start, planned_end, end, project) VALUES (?,?,?,?,?)');

db.exec('BEGIN');
const nowTs = Math.floor(Date.now() / 1000);
for (let back = 13; back >= 0; back--) {
  const d = new Date();
  d.setDate(d.getDate() - back);
  if ((d.getDay() === 0 || d.getDay() === 6) && rnd() < 0.7) continue;
  d.setHours(8 + Math.floor(rnd() * 2), Math.floor(rnd() * 50), 0, 0);
  let t = Math.floor(d.getTime() / 1000);
  const end = t + (7 + rnd() * 3) * 3600;
  let lunch = false;
  while (t < end && t < nowTs) {
    const h = new Date(t * 1000).getHours();
    if (!lunch && h >= 13) { t += 45 * 60; lunch = true; continue; }
    if (rnd() < 0.07) {
      const len = [25, 50][Math.floor(rnd() * 2)] * 60;
      insS.run('focus', t, t + len, Math.min(t + len, nowTs), ['Q4 campaign brief', 'Landing page', null, 'Ad creatives'][Math.floor(rnd() * 4)]);
      const deepApps = ACTS.slice(0, 2);
      let s = t;
      while (s < t + len && s < nowTs) {
        const a = rnd() < 0.85 ? deepApps[Math.floor(rnd() * 2)] : pick();
        const dur = Math.floor((3 + rnd() * 12) * 60);
        const e = Math.min(s + dur, t + len, nowTs);
        ins.run(s, e, a[1], a[2], a[3], domainOf(a[3]), categorize({ app: a[1], title: a[2], url: a[3] }, rules));
        s = e;
      }
      t = s + 120;
      continue;
    }
    const a = pick();
    const dur = Math.floor((0.5 + rnd() * 14) * 60);
    const e = Math.min(t + dur, nowTs);
    ins.run(t, e, a[1], a[2], a[3], domainOf(a[3]), categorize({ app: a[1], title: a[2], url: a[3] }, rules));
    t = e + (rnd() < 0.1 ? Math.floor(rnd() * 600) : 0);
  }
}
// A few calls each day: WhatsApp (mostly short) and Zoom.
const insC = db.prepare('INSERT INTO calls (start, end, app, title) VALUES (?,?,?,?)');
for (let back = 13; back >= 0; back--) {
  const d = new Date();
  d.setDate(d.getDate() - back);
  d.setHours(11, 0, 0, 0);
  const base = Math.floor(d.getTime() / 1000);
  const calls = [[40 * 60, 'WhatsApp', 'Mum - WhatsApp voice call', 45], [3 * 3600 + 15 * 60, 'zoom.us', 'Zoom Meeting', 25 * 60], [5 * 3600 + 5 * 60, 'WhatsApp', 'Rahul (Agency) - WhatsApp video call', 7 * 60]];
  for (const [off, app, title, len] of calls) {
    const st = base + off + Math.floor(rnd() * 600);
    if (st + len < nowTs) insC.run(st, st + len, app, title);
  }
}
db.exec('COMMIT');
console.log('Seeded', db.prepare('SELECT COUNT(*) n FROM events').get().n, 'events,', db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 'sessions');
