// Distraction check: a small question that drops from the notch when you drift during work hours.
// It only watches; the notch window (main.js) shows whatever state this module emits.
//
// Phases: idle -> peek (halfway: the notch grows a little and counts) -> ask (the question)
//         -> result (a short confirmation) or break (a countdown) -> idle
const { EventEmitter } = require('events');
const { minutesOf } = require('./analytics');

const NAMES = {
  'netflix.com': 'Netflix', 'primevideo.com': 'Prime Video', 'hotstar.com': 'JioHotstar', 'youtube.com': 'YouTube',
  'instagram.com': 'Instagram', 'x.com': 'X', 'twitter.com': 'X', 'reddit.com': 'Reddit', 'facebook.com': 'Facebook',
  'tiktok.com': 'TikTok', 'mail.google.com': 'Gmail', 'outlook.office.com': 'Outlook', 'outlook.live.com': 'Outlook',
};
const GAP = 45; // leaving for less than this doesn't reset the stretch
const ASK_SECONDS = 20; // how long the question stays before it counts as "no answer"
const now = () => Math.floor(Date.now() / 1000);
const stripWww = (d) => String(d || '').toLowerCase().replace(/^www\./, '');
const pretty = (d) => NAMES[d] || (d ? d.split('.')[0].replace(/^./, (c) => c.toUpperCase()) : '');

function endOfDay() {
  const d = new Date(Date.now());
  d.setHours(23, 59, 59, 0);
  return Math.floor(d / 1000);
}

class Distraction extends EventEmitter {
  constructor({ config, tracker, sessions, db, catKind }) {
    super();
    Object.assign(this, { config, tracker, sessions, db, catKind });
    this.run = null; // the current stretch: { key, kind, name, domain, url, app, title, start, last }
    this.phase = 'idle';
    this.lastAsked = 0;
    this.suppress = new Map(); // key -> until (unix seconds)
    this.workSites = new Map(); // key -> until: answered "It's work", so it counts as focus today
    this.timer = null;
  }

  // Does a tracked row (or activity) belong to this stretch's site or app?
  matchesKey(row, key) {
    if (key.startsWith('site:')) {
      const x = key.slice(5);
      const d = stripWww(row.domain);
      return !!d && (d === x || d.endsWith('.' + x));
    }
    if (key.startsWith('app:')) return row.app === key.slice(4);
    return false;
  }

  // The category to use for "It's work": Research, or the first focus category you have.
  workCategory() {
    const cats = this.config.get().categories || [];
    const r = cats.find((c) => c.key === 'research');
    return r ? r.key : (cats.find((c) => c.kind === 'productive') || {}).key || null;
  }

  hasCategory(key) {
    return (this.config.get().categories || []).some((c) => c.key === key);
  }

  // Called by the tracker for every new activity: your answers change how it's counted.
  // - During a break you took from the notch, distracting sites count as Break.
  // - A site you said is work counts as focus (Research) for the rest of the day.
  override(a) {
    if (this.phase === 'break' && this.catKind(a.category) === 'distracting' && this.hasCategory('break')) return 'break';
    const t = now();
    for (const [key, until] of this.workSites) {
      if (t > until) {
        this.workSites.delete(key);
        continue;
      }
      if (this.matchesKey(a, key)) return this.workCategory();
    }
    return null;
  }

  settings() {
    return this.config.get().distraction || {};
  }

  start() {
    clearInterval(this.interval);
    this.interval = setInterval(() => this.tick(), 5000);
  }

  stop() {
    clearInterval(this.interval);
    clearTimeout(this.timer);
  }

  inWorkHours(s, d = new Date(Date.now())) {
    if (!(s.days || []).includes(d.getDay())) return false;
    const mins = d.getHours() * 60 + d.getMinutes();
    return mins >= minutesOf(s.start, 540) && mins < minutesOf(s.end, 1080);
  }

  // What kind of drift is this activity, if any?
  classify(act, s) {
    const d = stripWww(act.domain);
    const hit = (list) => (list || []).map(stripWww).find((x) => d && (d === x || d.endsWith('.' + x)));
    let m = hit(s.maybeSites);
    if (m) return { kind: 'maybe', key: 'site:' + m, name: pretty(m) };
    m = hit(s.streamSites);
    if (m) return { kind: 'stream', key: 'site:' + m, name: pretty(m) };
    m = hit(s.emailSites);
    if (m || (s.emailApps || []).includes(act.app)) return { kind: 'email', key: 'email', name: m ? pretty(m) : act.app };
    if (this.catKind(act.category) === 'distracting') {
      return d ? { kind: 'other', key: 'site:' + d, name: pretty(d) } : { kind: 'other', key: 'app:' + act.app, name: act.app };
    }
    return null;
  }

  threshold(kind, s) {
    const min = { stream: s.streamMinutes, maybe: s.maybeMinutes, email: s.emailMinutes, other: s.otherMinutes }[kind];
    return Math.max(1, Number(min) || 6) * 60;
  }

  suppressed(key) {
    const until = this.suppress.get(key);
    if (!until) return false;
    if (now() > until) {
      this.suppress.delete(key);
      return false;
    }
    return true;
  }

  show(state) {
    this.phase = state.phase;
    this.emit('state', state);
  }

  hide() {
    if (this.phase === 'idle') return;
    this.phase = 'idle';
    clearTimeout(this.timer);
    this.emit('state', { phase: 'hidden' });
  }

  tick() {
    const s = this.settings();
    if (this.phase === 'break' || this.phase === 'result' || this.phase === 'ask') return;
    if (this.blocked && this.blocked()) return; // a planned-time reminder is in the notch
    if (!s.enabled) return this.hide();
    const t = now();
    const st = this.tracker.status();
    const act = this.tracker.lastActivity;
    const away = st.paused || st.idle || st.locked || st.onCall || !act || t - act.at > 30;
    const sess = this.sessions.current;
    if (away || (sess && sess.type === 'break') || !this.inWorkHours(s)) {
      this.run = null;
      return this.hide();
    }
    const c = this.classify(act, s);
    if (!c) {
      if (this.run && t - this.run.last > GAP) this.run = null;
      if (!this.run) this.hide();
      return;
    }
    // Same thing (or the same kind of thing, e.g. Netflix -> Instagram) keeps the stretch going.
    if (this.run && (this.run.key === c.key || this.run.kind === c.kind) && t - this.run.last <= GAP) {
      Object.assign(this.run, c, { last: t, domain: act.domain, url: act.url, app: act.app, title: act.title });
    } else {
      this.run = { ...c, start: t, last: t, domain: act.domain, url: act.url, app: act.app, title: act.title };
    }
    const r = this.run;
    if (this.suppressed(r.key) || (r.url && this.suppressed('url:' + r.url))) return this.hide();
    const cooldown = Math.max(1, Number(s.cooldownMinutes) || 20) * 60;
    if (t - this.lastAsked < cooldown) return this.hide();
    const need = this.threshold(r.kind, s);
    const elapsed = t - r.start;
    if (elapsed >= need) return this.ask();
    // Email gets no peek: being in email is normal, only long stretches matter.
    if (r.kind !== 'email' && elapsed >= need / 2) {
      this.show({ phase: 'peek', ...this.view(r), since: r.start, need });
    } else this.hide();
  }

  view(r) {
    let title = r.title || '';
    if (r.kind === 'maybe') title = title.replace(/\s*[-–—]\s*YouTube.*$/i, '').replace(/^\(\d+\)\s*/, '');
    return { kind: r.kind, name: r.name, domain: r.domain || null, url: r.url || null, app: r.app || null, title };
  }

  ask(force) {
    const r = this.run;
    if (!r) return;
    const minutes = Math.max(1, Math.round((now() - r.start) / 60));
    this.lastAsked = now();
    this.show({ phase: 'ask', ...this.view(r), minutes, timeout: ASK_SECONDS, force: !!force });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.answer('none'), (ASK_SECONDS + 1) * 1000);
  }

  // Clicking the peek strip: ask straight away.
  askNow() {
    if (this.phase === 'peek' && this.run) this.ask();
  }

  // A demo question for the Settings "Preview" button.
  preview(kind = 'stream') {
    const demo = {
      stream: { kind: 'stream', key: 'site:netflix.com', name: 'Netflix', domain: 'www.netflix.com', url: 'https://www.netflix.com/browse', title: 'Netflix' },
      maybe: { kind: 'maybe', key: 'site:youtube.com', name: 'YouTube', domain: 'www.youtube.com', url: 'https://www.youtube.com/', title: 'HubSpot workflows: full tutorial - YouTube' },
      email: { kind: 'email', key: 'email', name: 'Gmail', domain: 'mail.google.com', url: 'https://mail.google.com/mail/u/0/#inbox', title: 'Inbox' },
    }[kind] || null;
    if (!demo) return;
    const mins = { stream: 6, maybe: 7, email: 26 }[kind];
    this.run = { ...demo, start: now() - mins * 60, last: now(), demo: true };
    this.ask();
  }

  // Time you answered for ("Break", "It's work") is saved on its own, so re-sorting history by the
  // rules leaves it alone even after you rename the calendar entry around it.
  remember(start, end) {
    try {
      const list = JSON.parse(this.db.kvGet('distraction-answers') || '[]');
      list.push([start - 15, end + 5]);
      this.db.kvSet('distraction-answers', JSON.stringify(list.slice(-5000)));
    } catch {}
  }

  log(choice) {
    const r = this.run;
    if (!r || r.demo) return;
    try {
      const list = JSON.parse(this.db.kvGet('distraction-log') || '[]');
      list.push({ t: now(), kind: r.kind, name: r.name, choice, minutes: Math.round((now() - r.start) / 60) });
      this.db.kvSet('distraction-log', JSON.stringify(list.slice(-500)));
    } catch {}
  }

  result(tone, left, right, seconds = 3.5) {
    this.show({ phase: 'result', tone, left, right });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.hide(), seconds * 1000);
  }

  answer(choice, opts = {}) {
    if (this.phase !== 'ask' || !this.run) return;
    clearTimeout(this.timer);
    const s = this.settings();
    const r = this.run;
    const t = now();
    const mins = Math.max(1, Math.round((t - r.start) / 60));
    this.log(choice);
    const restart = (afterSecs) => {
      // Ask again after `afterSecs` if they're still there (skips the usual cooldown).
      this.run = { ...r, start: t - this.threshold(r.kind, s) + afterSecs, last: t };
      this.lastAsked = t - Math.max(1, Number(s.cooldownMinutes) || 20) * 60;
    };
    switch (choice) {
      case 'back':
        this.run = null;
        return this.result('focus', 'Back to it', `${mins}m logged`);
      case 'break': {
        const len = Math.max(1, Number(s.breakMinutes) || 10);
        const end = t + len * 60;
        if (!r.demo) {
          try { if (!this.sessions.current) this.sessions.start('break', len); } catch {}
          try { this.db.setLabel(r.start, end, `Break · ${r.name}`); } catch {}
          this.remember(r.start, end);
          // The time you already spent counts as a break, not a distraction.
          if (this.hasCategory('break')) {
            try { this.db.setCategoryInRange(r.start - 15, t + 5, (row) => this.catKind(row.category) === 'distracting', 'break'); } catch {}
            this.emit('data');
          }
        }
        this.breakRun = r;
        this.show({ phase: 'break', end });
        this.timer = setTimeout(() => this.endBreak(), len * 60 * 1000);
        return;
      }
      case 'work': {
        // "It's for work" / "It's work": stop asking about this for the rest of the day.
        // YouTube with "don't ask again today" unticked: only this video stops asking.
        const key = r.kind === 'maybe' && opts.remember === false && r.url ? 'url:' + r.url : r.key;
        this.suppress.set(key, endOfDay());
        if (!r.demo) {
          try { this.db.setLabel(r.start, t, `${r.kind === 'maybe' && r.title ? this.view(r).title : r.name} (work)`); } catch {}
          this.remember(r.start, t);
          // Count it as focus: the time already spent, and the rest of today on this site.
          const cat = this.workCategory();
          if (cat && r.key !== 'email') {
            try { this.db.setCategoryInRange(r.start - 15, t + 5, (row) => this.matchesKey(row, r.key), cat); } catch {}
            this.workSites.set(r.key, endOfDay());
            this.emit('data');
          }
        }
        this.run = null;
        return this.result('work', `${r.name}`, 'Counts as work', 3.5);
      }
      case 'wrap':
        restart(5 * 60);
        return this.result('neutral', 'Wrap up', 'Check in 5m');
      case 'real':
        this.suppress.set('email', t + 2 * 3600);
        this.run = null;
        return this.result('work', r.name, 'Off for 2h');
      case 'later':
        restart(30 * 60);
        return this.result('neutral', r.name, 'Ask in 30m');
      case 'distraction':
        this.run = null;
        return this.result('focus', 'Back to it', `${mins}m logged`);
      default: // 'none': no answer in time, or closed
        this.run = { ...r, start: t, last: t };
        return this.hide();
    }
  }

  endBreak(early) {
    clearTimeout(this.timer);
    const r = this.breakRun;
    this.breakRun = null;
    try {
      const sess = this.sessions.current;
      if (sess && sess.type === 'break') this.sessions.stop(early ? 'stopped' : 'completed');
    } catch {}
    this.phase = 'idle';
    // Still on the same kind of site when the break ends? Ask once more, straight away.
    const act = this.tracker.lastActivity;
    const c = act && this.settings().enabled ? this.classify(act, this.settings()) : null;
    if (!early && r && c && c.kind === r.kind && now() - act.at < 30) {
      this.run = { ...r, ...c, start: now() - this.threshold(c.kind, this.settings()), last: now(), title: act.title, url: act.url, domain: act.domain };
      return this.ask();
    }
    this.run = null;
    this.emit('state', { phase: 'hidden' });
  }
}

// [start, end] ranges of answered time: the saved list, plus labels from before it existed.
Distraction.answeredRanges = (db) => {
  let list = [];
  try { list = JSON.parse(db.kvGet('distraction-answers') || '[]'); } catch {}
  for (const l of db.labelsBetween(0, 2 ** 31)) if (/^Break · | \(work\)$/.test(l.title || '')) list.push([l.start - 15, l.end + 5]);
  return list;
};

module.exports = Distraction;
