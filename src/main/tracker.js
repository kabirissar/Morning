// The activity recorder: every few seconds, look at the front app / window / tab,
// decide its category and extend or start an event in the database.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { EventEmitter } = require('events');
const { powerMonitor, systemPreferences } = require('electron');
const config = require('./config');
const db = require('./db');
const { categorize, contextCategory, domainOf, CONTEXT_SECS } = require('./rules');

const SCRIPT = fs.readFileSync(path.join(__dirname, 'frontmost.jxa.js'), 'utf8');
const now = () => Math.floor(Date.now() / 1000);

class Tracker extends EventEmitter {
  constructor() {
    super();
    this.current = null; // { id, key, start, end, app, title, url, domain, category, sessionId }
    this.pausedUntil = 0; // 0 = running, Infinity = paused indefinitely, else unix seconds
    this.idle = false;
    this.locked = false;
    this.busy = false;
    this.timer = null;
    this.streakStart = null; // start of continuous active work (for break reminders)
    this.lastActivity = null; // latest observed activity (even if not recorded)
    this.sessionProvider = () => null;
    this.categoryOverride = null; // ({ app, domain, category }) -> category | null
    this.lastError = null;
  }

  start() {
    powerMonitor.on('lock-screen', () => this.setLocked(true));
    powerMonitor.on('unlock-screen', () => this.setLocked(false));
    powerMonitor.on('suspend', () => this.setLocked(true));
    powerMonitor.on('resume', () => this.setLocked(false));
    this.schedule();
  }

  schedule() {
    clearTimeout(this.timer);
    const secs = Math.max(2, Number(config.get().pollSeconds) || 5);
    this.timer = setTimeout(async () => {
      try {
        await this.poll();
      } catch (e) {
        this.lastError = String(e && e.message ? e.message : e);
      }
      this.schedule();
    }, secs * 1000);
  }

  setLocked(v) {
    this.locked = v;
    if (v) this.closeCurrent(now());
    this.emit('change');
  }

  isPaused() {
    if (this.pausedUntil && this.pausedUntil !== Infinity && now() >= this.pausedUntil) this.pausedUntil = 0;
    return !!this.pausedUntil;
  }

  pause(minutes) {
    this.pausedUntil = minutes ? now() + minutes * 60 : Infinity;
    this.closeCurrent(now());
    this.emit('change');
  }

  resume() {
    this.pausedUntil = 0;
    this.emit('change');
  }

  hasAccessibility() {
    try {
      return systemPreferences.isTrustedAccessibilityClient(false);
    } catch {
      return false;
    }
  }

  readFrontmost() {
    const s = config.get();
    const mode = s.trackTitles && this.hasAccessibility() ? 'full' : 'basic';
    const args = ['-l', 'JavaScript', '-e', SCRIPT, mode, s.trackUrls ? 'url' : 'nourl', 'calls'];
    return new Promise((resolve) => {
      execFile('osascript', args, { timeout: 4000 }, (err, stdout) => {
        if (err) return resolve(null);
        try {
          resolve(JSON.parse(String(stdout).trim()));
        } catch {
          resolve(null);
        }
      });
    });
  }

  // Is a call going on? Checks background call windows (WhatsApp, Zoom, Teams, Slack huddles,
  // FaceTime) and a Google Meet tab in front.
  detectCall(fm) {
    if (!fm) return null;
    if (fm.calls && fm.calls.length) return fm.calls[0];
    if (fm.url && /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}/.test(fm.url)) {
      return { app: 'Google Meet', title: (fm.title || 'Google Meet').replace(/\s*[-–]\s*Google Chrome$/, ''), url: fm.url };
    }
    return null;
  }

  trackCall(call, t, pollSecs) {
    if (!call) {
      this.call = null;
      return;
    }
    const key = call.app + '\u0001' + call.title;
    if (this.call && this.call.key === key && t - this.call.end <= pollSecs * 3 + 10) {
      this.call.end = t;
      db.extendCall(this.call.id, t);
    } else {
      // Count the poll interval before we first noticed the call.
      const start = Math.max(0, t - Math.min(pollSecs, 5));
      this.call = { id: db.insertCall(start, call.app, call.title), key, end: t };
      db.extendCall(this.call.id, t);
      this.emit('call', call);
    }
  }

  closeCurrent(at) {
    if (!this.current) return;
    // Only stretch to "now" if we saw this activity very recently; otherwise keep the last seen time.
    const end = at - this.current.end <= 20 ? Math.max(this.current.start, at) : this.current.end;
    db.extendEvent(this.current.id, end);
    this.current = null;
  }

  async poll() {
    if (this.busy) return;
    this.busy = true;
    try {
      const t = now();
      const s = config.get();
      const pollSecs = Math.max(2, Number(s.pollSeconds) || 5);

      if (this.isPaused() || this.locked) {
        this.closeCurrent(t);
        this.streakStart = null;
        this.emit('change');
        return;
      }

      const idleSecs = powerMonitor.getSystemIdleTime();
      const idleLimit = Math.max(1, Number(s.idleMinutes) || 5) * 60;
      const fm = await this.readFrontmost();
      const call = this.detectCall(fm);
      this.trackCall(call, t, pollSecs);

      if (idleSecs >= idleLimit && !call) {
        if (!this.idle) {
          this.idle = true;
          // Trim the current event back to when activity actually stopped.
          if (this.current) {
            db.extendEvent(this.current.id, Math.max(this.current.start, t - idleSecs));
            this.current = null;
          }
          this.streakStart = null;
          this.emit('idle');
        }
        this.emit('change');
        return;
      }
      if (this.idle) {
        this.idle = false;
        this.emit('active');
      }

      // On a call but not touching the keyboard: the call is what you're doing.
      const onCallIdle = call && idleSecs >= idleLimit;
      const src = onCallIdle ? { app: call.app, bundleId: null, title: call.title, url: call.url || null } : fm;
      if (!src || !src.app) return;

      const t2 = now();
      const cats = s.categories;
      let title = s.trackTitles ? src.title || null : null;
      let url = s.trackUrls ? src.url || null : null;
      const activity = { app: src.app, bundleId: src.bundleId, title, url };
      const inCallApp = call && (onCallIdle || src.app === call.app || call.app === 'Google Meet');
      let category = inCallApp && s.categories.some((c) => c.key === 'meetings') ? 'meetings' : categorize(activity, s.rules);
      // Still on the same unknown site as the current stretch: keep its category, so a long read
      // that started as Research doesn't turn Uncategorised once it outweighs the earlier work.
      const sameSite = this.current && this.current.domain && this.current.domain === domainOf(url) && t2 - this.current.end <= pollSecs * 3 + 5;
      if (category === 'other' && !inCallApp && sameSite && this.current.category !== 'other') category = this.current.category;
      else if (category === 'other' && !inCallApp && domainOf(url)) {
        try {
          const prev = db.eventsBetween(t2 - CONTEXT_SECS, t2).map((e) => ({ start: e.start, end: e.end, category: categorize(e, s.rules) }));
          category = contextCategory(t2, prev) || category;
        } catch {}
      }
      if (!inCallApp && this.categoryOverride) {
        try { category = this.categoryOverride({ app: src.app, domain: domainOf(url), category }) || category; } catch {}
      }
      const cat = cats.find((c) => c.key === category);
      if (cat && cat.private) {
        title = null;
        url = null;
      }
      const domain = domainOf(url);
      const session = this.sessionProvider();
      const sessionId = session ? session.id : null;
      const key = [src.app, title, url, category, sessionId].join('\u0001');

      if (this.streakStart == null) this.streakStart = t2;

      const contiguous = this.current && t2 - this.current.end <= pollSecs * 3 + 5;
      if (this.current && contiguous && this.current.key === key) {
        this.current.end = t2;
        db.extendEvent(this.current.id, t2);
      } else {
        // Close the previous event (it ran until now if we were watching continuously).
        if (this.current && contiguous) db.extendEvent(this.current.id, t2);
        const start = t2;
        const ev = { start, end: start, app: src.app, bundleId: src.bundleId || null, title, url, domain, category, sessionId };
        ev.id = db.insertEvent(ev);
        ev.key = key;
        this.current = ev;
      }
      this.lastActivity = { app: src.app, title, url, domain, category, at: t2, call: call ? call.app : null };
      this.emit('activity', this.lastActivity);
      this.emit('change');
    } finally {
      this.busy = false;
    }
  }

  status() {
    return {
      paused: this.isPaused(),
      pausedUntil: this.pausedUntil === Infinity ? null : this.pausedUntil || null,
      idle: this.idle,
      locked: this.locked,
      current: this.lastActivity,
      streakStart: this.streakStart,
      sinceBreak: this.streakStart && !this.idle ? now() - this.streakStart : 0,
      onCall: this.call ? this.call.key.split('\u0001')[0] : null,
      accessibility: this.hasAccessibility(),
    };
  }

  stop() {
    clearTimeout(this.timer);
    this.closeCurrent(now());
  }
}

module.exports = new Tracker();
