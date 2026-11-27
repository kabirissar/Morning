// Focus / Break / Meeting timers.
const { EventEmitter } = require('events');
const db = require('./db');

const now = () => Math.floor(Date.now() / 1000);
const LABELS = { focus: 'Focus', break: 'Break', meeting: 'Meeting' };

class Sessions extends EventEmitter {
  constructor() {
    super();
    this.current = null;
    this.interval = null;
  }

  init() {
    // Resume a session that was running when the app quit (or close it if it already finished).
    for (const s of db.openSessions()) {
      if (s.planned_end && s.planned_end > now() && !this.current) {
        this.current = { id: s.id, type: s.type, start: s.start, plannedEnd: s.planned_end, project: s.project };
      } else {
        db.endSession(s.id, Math.min(now(), s.planned_end || now()));
      }
    }
    this.interval = setInterval(() => this.tick(), 1000);
  }

  start(type, minutes, project) {
    if (!LABELS[type]) throw new Error('Unknown session type');
    if (this.current) this.stop('replaced');
    const start = now();
    const plannedEnd = start + Math.max(1, Math.round(minutes)) * 60;
    const id = db.startSession(type, start, plannedEnd, project);
    this.current = { id, type, start, plannedEnd, project: project || null };
    this.emit('started', this.current);
    this.emit('change');
    return this.current;
  }

  stop(reason = 'stopped') {
    if (!this.current) return null;
    const s = this.current;
    const end = reason === 'completed' ? s.plannedEnd : now();
    db.endSession(s.id, end);
    this.current = null;
    this.emit('ended', { ...s, end, reason });
    this.emit('change');
    return s;
  }

  extend(minutes) {
    if (!this.current) return null;
    this.current.plannedEnd = Math.max(this.current.plannedEnd, now()) + Math.round(minutes) * 60;
    db.extendSession(this.current.id, this.current.plannedEnd);
    this.emit('change');
    return this.current;
  }

  tick() {
    if (this.current && now() >= this.current.plannedEnd) this.stop('completed');
    this.emit('tick');
  }

  status() {
    if (!this.current) return null;
    const t = now();
    return {
      ...this.current,
      label: LABELS[this.current.type],
      elapsed: t - this.current.start,
      remaining: Math.max(0, this.current.plannedEnd - t),
      total: this.current.plannedEnd - this.current.start,
    };
  }
}

module.exports = new Sessions();
module.exports.LABELS = LABELS;
