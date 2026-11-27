// Planned-time reminders in the notch, in the same style as the distraction check:
//  - a few minutes before a block ends, the notch grows a little: task name + "5m left" + a ring
//  - when it ends: "Up next: <task>" with Start next / +15 min / Finished
//  - when a block starts on its own (not right after another): "Time for <task>" with Open it
//  - on the review evening (Sunday night by default): "Plan the week ahead?"
// main.js sends whatever state this emits to the notch window, like it does for the
// distraction check; the two never show at the same time.
const { EventEmitter } = require('events');

const now = () => Math.floor(Date.now() / 1000);
const ASK_SECONDS = 30;

class Planner extends EventEmitter {
  constructor({ config, db, tasks, tracker, agents, frontApp, openApp, isBusy, openLink, openTasks }) {
    super();
    Object.assign(this, { config, db, tasks, tracker, agents, frontApp, openApp, isBusy, openLink, openTasks });
    this.phase = 'idle';
    this.seen = new Set(); // "end:<id>", "start:<id>", "warn:<id>" already shown
    this.cur = null; // what the notch is showing: { type, block, next }
    this.reviewSnooze = 0;
    this.timer = null;
  }

  settings() {
    return this.config.get().tasks || {};
  }

  start() {
    clearInterval(this.interval);
    this.interval = setInterval(() => {
      try { this.tick(); } catch {}
    }, 5000);
  }

  stop() {
    clearInterval(this.interval);
    clearTimeout(this.timer);
  }

  show(state) {
    this.phase = state.phase;
    this.emit('state', { src: 'plan', ...state });
  }

  hide() {
    if (this.phase === 'idle') return;
    this.phase = 'idle';
    this.cur = null;
    clearTimeout(this.timer);
    this.emit('state', { phase: 'hidden' });
  }

  away() {
    const st = this.tracker.status();
    return st.paused || st.idle || st.locked || st.onCall;
  }

  todayBlocks(t) {
    return this.db.blocksBetween(t - 14 * 3600, t + 14 * 3600).filter((b) => b.status !== 'done');
  }

  tick() {
    if (this.phase === 'ask' || this.phase === 'result') return;
    const s = this.settings();
    const t = now();
    if (this.isBusy() || this.away()) {
      if (this.phase === 'peek') this.hide();
      return;
    }
    if (s.reminders !== false) {
      const blocks = this.todayBlocks(t);
      const warn = Math.max(1, Number(s.warnMinutes) || 5) * 60;
      // Ending soon: a quiet strip with a ring that fills up to the end.
      const cur = blocks.find((b) => b.start <= t && t < b.end);
      if (cur && cur.end - t <= warn && cur.end - cur.start > warn) {
        if (this.phase !== 'peek' || !this.cur || this.cur.block.id !== cur.id) {
          this.cur = { type: 'warn', block: cur };
          this.show({ phase: 'peek', name: cur.title, since: cur.end - warn, need: warn, end: cur.end });
        }
        return;
      }
      if (this.phase === 'peek') this.hide();
      // Just ended (in the last 3 minutes): what's next?
      const ended = blocks.find((b) => b.end <= t && t - b.end < 180 && !this.seen.has('end:' + b.id));
      if (ended) return this.askEnd(ended, blocks, t);
      // Started on its own (no block ended just before it): time for this task.
      const started = blocks.find((b) => b.start <= t && t - b.start < 120 && !this.seen.has('start:' + b.id) && !this.seen.has('next:' + b.id)
        && !blocks.some((o) => o.id !== b.id && Math.abs(o.end - b.start) <= 300));
      if (started) return this.askStart(started);
    }
    const r = this.tasks.review();
    if (r.ask && t >= this.reviewSnooze) return this.askReview();
    // An AI agent finished, or is waiting for your answer.
    const al = this.agents && this.agents.nextAlert(this.frontApp && this.frontApp());
    if (al) return this.askAgent(al);
  }

  askAgent(al, demo) {
    this.cur = { type: 'agent', agent: al, demo };
    const mins = Math.round(al.took / 60);
    this.show({
      phase: 'ask', kind: 'agent', app: al.app, name: al.project,
      right: al.state === 'ask' ? 'Needs you' : mins >= 1 ? `Done · ${mins}m` : 'Done', tone: al.state === 'ask' ? 'amber' : 'plan',
      q: al.title, buttons: [['agent-open', `Open ${al.app}`, 'go'], ['ok', 'OK']], timeout: 20,
    });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.answer('none'), 21 * 1000);
  }

  // A demo for Settings.
  previewAgent() {
    this.askAgent({ tool: 'claude', app: 'Claude', toolName: 'Claude Code', project: 'daybook', title: 'Local productivity tracker recreation', state: 'done', took: 14 * 60 }, true);
  }

  link(taskId) {
    try {
      const t = this.tasks.list().find((x) => x.id === taskId);
      return t && t.links[0] ? t.links[0].url : null;
    } catch {
      return null;
    }
  }

  askEnd(block, blocks, t) {
    this.seen.add('end:' + block.id);
    const next = blocks.find((b) => b.id !== block.id && b.start >= block.end - 60 && b.start - t < 3 * 3600);
    if (next) this.seen.add('next:' + next.id);
    this.cur = { type: 'end', block, next };
    const nextIn = next ? Math.max(0, Math.round((next.start - t) / 60)) : 0;
    this.show({
      phase: 'ask', kind: 'plan-end', name: block.title, right: "Time's up",
      q: next ? `Next: ${next.title}${nextIn > 2 ? ` · in ${nextIn}m` : ''}` : "That's the plan for now",
      buttons: next ? [['next', 'Start next', 'go'], ['more', '+15 min'], ['finished', 'Finished']] : [['more', '+15 min'], ['finished', 'Finished'], ['ok', 'OK']],
      timeout: ASK_SECONDS,
    });
    this.waitAnswer();
  }

  askStart(block) {
    this.seen.add('start:' + block.id);
    this.cur = { type: 'start', block };
    const mins = Math.round((block.end - block.start) / 60);
    this.show({
      phase: 'ask', kind: 'plan-start', name: block.title, right: `${mins}m`,
      q: 'Time for this task', buttons: [['open', 'Open it', 'go'], ['skip', 'Not now']], timeout: ASK_SECONDS,
    });
    this.waitAnswer();
  }

  askReview() {
    const n = (() => {
      try { return this.tasks.suggest().length; } catch { return 0; }
    })();
    this.cur = { type: 'review' };
    this.show({
      phase: 'ask', kind: 'plan-review', name: 'Weekly review', right: n ? `${n} to sort` : '',
      q: 'Plan the week ahead?', buttons: [['review', 'Plan now', 'go'], ['later', 'In 1 hour']], timeout: ASK_SECONDS,
    });
    this.waitAnswer();
  }

  waitAnswer() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.answer('none'), (ASK_SECONDS + 1) * 1000);
  }

  result(left, right, tone = 'work') {
    clearTimeout(this.timer);
    this.show({ phase: 'result', tone, left, right });
    this.timer = setTimeout(() => this.hide(), 3500);
  }

  answer(choice) {
    if (this.phase !== 'ask' || !this.cur) return;
    clearTimeout(this.timer);
    const c = this.cur;
    if (c.type === 'agent') {
      if (choice === 'agent-open' && !c.demo) this.openApp(c.agent.app);
      return this.hide();
    }
    if (c.demo) {
      const msg = { next: 'Started', more: 'Until +15m', finished: 'Done ✓' }[choice];
      return msg ? this.result(c.block.title, msg, choice === 'finished' ? 'focus' : 'work') : this.hide();
    }
    switch (choice) {
      case 'next': {
        const url = this.link(c.next.task_id);
        if (url) this.openLink(url);
        return this.result(c.next.title, 'Started');
      }
      case 'more': {
        // Give this task 15 more minutes; anything planned right after moves along with it.
        const add = 15 * 60;
        const t = now();
        const newEnd = Math.max(c.block.end, t) + add;
        this.db.updateBlock(c.block.id, c.block.start, newEnd);
        // Push the blocks after it along, one after another, until there's a gap big enough.
        let edge = newEnd;
        for (const b of this.todayBlocks(t).filter((x) => x.id !== c.block.id && x.start >= c.block.end - 60).sort((a, b) => a.start - b.start)) {
          if (b.start >= edge) break;
          const shift = edge - b.start;
          this.db.updateBlock(b.id, b.start + shift, b.end + shift);
          this.seen.delete('next:' + b.id);
          edge = b.end + shift;
        }
        this.seen.delete('end:' + c.block.id);
        this.emit('data');
        const d = new Date(newEnd * 1000);
        return this.result(c.block.title, `Until ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`, 'neutral');
      }
      case 'finished':
        this.db.updateTask(c.block.task_id, { status: 'done' });
        this.emit('data');
        return this.result(c.block.title, 'Done ✓', 'focus');
      case 'open': {
        const url = this.link(c.block.task_id);
        if (url) this.openLink(url);
        return this.result(c.block.title, 'Started');
      }
      case 'review':
        this.tasks.markAsked();
        this.hide();
        return this.openTasks();
      case 'later':
        this.reviewSnooze = now() + 3600;
        return this.result('Weekly review', 'In 1 hour', 'neutral');
      case 'skip':
      case 'ok':
        return this.hide();
      default: // no answer
        if (c.type === 'review') this.reviewSnooze = now() + 30 * 60;
        return this.hide();
    }
  }

  // A demo for Settings: shows the "time's up" question with your real next task if you have one.
  preview() {
    const t = now();
    const fake = { id: -1, task_id: -1, title: 'EP Moulders research', start: t - 3600, end: t };
    const next = { id: -2, task_id: -2, title: 'Sales Navigator outreach', start: t, end: t + 5400 };
    this.cur = { type: 'end', block: fake, next, demo: true };
    this.show({
      phase: 'ask', kind: 'plan-end', name: fake.title, right: "Time's up", q: `Next: ${next.title}`,
      buttons: [['next', 'Start next', 'go'], ['more', '+15 min'], ['finished', 'Finished']], timeout: ASK_SECONDS,
    });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.hide(), (ASK_SECONDS + 1) * 1000);
  }
}

module.exports = Planner;
