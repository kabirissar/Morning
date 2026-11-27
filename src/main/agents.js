// AI agents: when your Claude Code and Codex agents were working, on which project, and
// whether one just finished or is waiting for you.
//
// Both tools write a log file per session on this Mac (Claude: ~/.claude/projects/<folder>/<id>.jsonl,
// Codex: ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl). Morning reads only what's new in each file
// since last time, and keeps just the session's title, folder, times and state, never the
// conversation itself. Codex cloud tasks run on OpenAI's servers, so they leave nothing here.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { EventEmitter } = require('events');
const db = require('./db');

const HOME = os.homedir();
const ROOTS = {
  claude: process.env.DAYBOOK_CLAUDE_DIR || path.join(HOME, '.claude', 'projects'),
  codex: process.env.DAYBOOK_CODEX_DIR || path.join(HOME, '.codex', 'sessions'),
};
const CODEX_INDEX = path.join(path.dirname(ROOTS.codex), 'session_index.jsonl');
const NAMES = { claude: 'Claude Code', codex: 'Codex' };
const APPS = { claude: 'Claude', codex: 'Codex' };
const GAP = 180; // activity this close together counts as one stretch of work
const BACKFILL_DAYS = 21; // on first run, read this far back
const CHUNK = 4 * 1024 * 1024;
const MAX_LINE = 3 * 1024 * 1024; // giant lines (request copies) carry nothing we need
const ASK_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);

const toTs = (iso) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
};
const now = () => Math.floor(Date.now() / 1000);

// "/Users/me/Projects/reverse-engineering/daybook" -> "daybook"
function projectName(cwd) {
  if (!cwd) return 'Unknown folder';
  if (/Application Support\/Claude\/scratch-workspaces/.test(cwd)) return 'Claude workspace';
  return path.basename(cwd) || cwd;
}

// What one log line means for us: { ts, kind: prompt|work|ask|end, cwd, title, prompt }.
function readClaude(d) {
  const out = {};
  if (d.type === 'custom-title' && d.customTitle) out.title = String(d.customTitle).slice(0, 120);
  if (d.type === 'relocated' && d.relocatedCwd) out.cwd = d.relocatedCwd;
  if (d.cwd) out.cwdSeen = d.cwd;
  const ts = d.timestamp ? toTs(d.timestamp) : null;
  if (!ts) return out;
  const m = d.message && typeof d.message === 'object' ? d.message : null;
  if (d.type === 'user' && m) {
    const c = m.content;
    const text = typeof c === 'string' ? c : Array.isArray(c) ? (c.find((x) => x && x.type === 'text') || {}).text : null;
    const isTool = Array.isArray(c) && c.some((x) => x && x.type === 'tool_result');
    if (!isTool && text && !d.isMeta && !d.isSidechain && !d.isCompactSummary && !/^\s*</.test(text)) {
      out.kind = 'prompt';
      out.prompt = text.replace(/\s+/g, ' ').trim().slice(0, 90);
    } else out.kind = 'work';
    out.ts = ts;
  } else if (d.type === 'assistant' && m) {
    out.ts = ts;
    const uses = Array.isArray(m.content) ? m.content.filter((x) => x && x.type === 'tool_use') : [];
    if (!d.isSidechain && m.stop_reason === 'end_turn') out.kind = 'end';
    else if (!d.isSidechain && uses.some((u) => ASK_TOOLS.has(u.name))) out.kind = 'ask';
    else out.kind = 'work';
  }
  return out;
}

function readCodex(d) {
  const out = {};
  const p = d.payload && typeof d.payload === 'object' ? d.payload : {};
  if (d.type === 'session_meta') {
    if (p.cwd) out.cwd = p.cwd;
    if (p.id) out.codexId = p.id;
    // Codex's own background helpers (e.g. its safety reviewer) aren't your agents.
    if (p.source && typeof p.source === 'object') out.helper = true;
  }
  if (d.type === 'turn_context' && p.cwd) out.cwdSeen = p.cwd;
  const ts = d.timestamp ? toTs(d.timestamp) : null;
  if (!ts || d.type === 'session_meta') return out;
  out.ts = ts;
  const t = String(p.type || '');
  if (d.type === 'event_msg' && t === 'task_started') out.kind = 'prompt';
  else if (d.type === 'event_msg' && (t === 'task_complete' || t === 'turn_aborted')) out.kind = 'end';
  else if (/approval/i.test(t)) out.kind = 'ask';
  else if (d.type === 'response_item' && p.type === 'message' && p.role === 'user') out.kind = 'work';
  else out.kind = 'work';
  if (d.type === 'response_item' && p.type === 'message' && p.role === 'user' && Array.isArray(p.content)) {
    const text = (p.content.find((x) => x && x.type === 'input_text') || {}).text;
    if (text && !/^\s*</.test(text) && !/^# (AGENTS|Files mentioned)/.test(text)) out.prompt = text.replace(/\s+/g, ' ').trim().slice(0, 90);
  }
  return out;
}

// Seconds of agent work per folder in a time range (for Tasks).
function byFolder(from, to) {
  const out = {};
  for (const p of db.agentSpansBetween(from, to)) {
    if (!p.cwd || p.state === 'helper') continue;
    const d = Math.min(Math.max(p.end, p.start + 30), to) - Math.max(p.start, from);
    if (d <= 0) continue;
    const o = (out[p.cwd] = out[p.cwd] || { cwd: p.cwd, project: projectName(p.cwd), seconds: 0, tools: {}, sessions: new Set(), last: 0, starts: [] });
    o.seconds += d;
    o.tools[NAMES[p.tool]] = 1;
    o.sessions.add(p.tool + ':' + p.sid);
    o.last = Math.max(o.last, p.end);
    o.starts.push(p.start);
  }
  return out;
}

class Agents extends EventEmitter {
  constructor({ config }) {
    super();
    this.config = config;
    this.busy = false;
    this.started = now();
    this.alerted = new Set();
    this.codexNames = {};
  }

  settings() {
    return this.config.get().agents || {};
  }

  start() {
    clearInterval(this.interval);
    const run = () => this.scan().catch(() => {});
    this.interval = setInterval(run, 15000);
    setTimeout(run, 4000);
  }

  stop() {
    clearInterval(this.interval);
  }

  // Every log file worth reading, with its size and last change.
  list(tool) {
    const root = ROOTS[tool];
    const out = [];
    const since = Date.now() - BACKFILL_DAYS * 86400e3;
    const add = (f) => {
      try {
        const st = fs.statSync(f);
        if (st.mtimeMs >= since) out.push({ file: f, size: st.size, mtime: st.mtimeMs });
      } catch {}
    };
    try {
      if (tool === 'claude') {
        for (const dir of fs.readdirSync(root)) {
          let names = [];
          try { names = fs.readdirSync(path.join(root, dir)); } catch { continue; }
          for (const n of names) if (n.endsWith('.jsonl')) add(path.join(root, dir, n));
        }
      } else {
        const walk = (d, depth) => {
          for (const n of fs.readdirSync(d)) {
            const f = path.join(d, n);
            if (depth < 3) { try { if (fs.statSync(f).isDirectory()) walk(f, depth + 1); } catch {} }
            else if (n.endsWith('.jsonl')) add(f);
          }
        };
        walk(root, 0);
      }
    } catch {}
    return out;
  }

  loadCodexNames() {
    try {
      for (const line of fs.readFileSync(CODEX_INDEX, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        const d = JSON.parse(line);
        if (d.id && d.thread_name) this.codexNames[d.id] = String(d.thread_name).slice(0, 120);
      }
    } catch {}
  }

  async scan() {
    if (this.busy) return;
    const s = this.settings();
    if (s.enabled === false) return;
    this.busy = true;
    let changed = false;
    try {
      const known = new Map(db.agentSessions().map((a) => [a.file, a]));
      for (const tool of ['claude', 'codex']) {
        if (s[tool] === false) continue;
        if (tool === 'codex') this.loadCodexNames();
        for (const f of this.list(tool)) {
          const prev = known.get(f.file);
          // A log that got shorter was rewritten: read it again from the start. Activity we
          // already have is skipped (it's older than the session's last_ts), new activity is added.
          if (prev && prev.offset > f.size) prev.offset = 0;
          if (prev && prev.offset >= f.size) {
            if (tool === 'codex' && prev.sid && this.codexNames[prev.sid] && prev.title !== this.codexNames[prev.sid]) {
              db.saveAgentSession({ ...prev, title: this.codexNames[prev.sid] });
            }
            continue;
          }
          if (await this.readFile(tool, f, prev)) changed = true;
        }
      }
    } finally {
      this.busy = false;
    }
    if (changed) this.emit('data');
  }

  // Read what's new in one log file and fold it into the session's state and work stretches.
  async readFile(tool, f, prev) {
    const sid0 = tool === 'claude' ? path.basename(f.file, '.jsonl') : null;
    const a = prev ? { ...prev } : { tool, sid: sid0, file: f.file, offset: 0, cwd: null, title: null, prompt: null, state: null, state_ts: null, turn_start: null, last_ts: null, span_id: null };
    const cutoff = now() - BACKFILL_DAYS * 86400;
    let fd;
    try {
      fd = await fs.promises.open(f.file, 'r');
    } catch {
      return false;
    }
    let pos = a.offset;
    let carry = Buffer.alloc(0); // bytes after the last newline, waiting for the rest of their line
    let skipping = false; // inside a giant line we don't need: drop bytes until its newline
    let touched = false;
    let helper = false;
    try {
      while (pos < f.size) {
        const len = Math.min(CHUNK, f.size - pos);
        const buf = Buffer.alloc(len);
        const { bytesRead } = await fd.read(buf, 0, len, pos);
        if (!bytesRead) break;
        pos += bytesRead;
        let data = buf.subarray(0, bytesRead);
        if (skipping) {
          const nl = data.indexOf(10);
          if (nl < 0) continue;
          data = data.subarray(nl + 1);
          skipping = false;
        }
        data = carry.length ? Buffer.concat([carry, data]) : data;
        // Only whole lines are decoded, so a character split across two chunks stays intact.
        const last = data.lastIndexOf(10);
        const whole = last >= 0 ? data.subarray(0, last) : Buffer.alloc(0);
        carry = Buffer.from(last >= 0 ? data.subarray(last + 1) : data);
        if (carry.length > MAX_LINE) {
          carry = Buffer.alloc(0);
          skipping = true;
        }
        const lines = whole.length ? whole.toString('utf8').split('\n').filter((l) => l && l.length < MAX_LINE) : [];
        this.apply(tool, a, lines, cutoff, (h) => { helper = helper || h; });
        touched = true;
        await new Promise((r) => setImmediate(r)); // stay responsive while catching up
      }
    } finally {
      await fd.close();
    }
    // Only move past complete lines; a half-written last line is read again next time.
    a.offset = skipping ? pos : pos - carry.length;
    if (!a.sid) return false;
    if (helper || (prev && prev.state === 'helper')) a.state = 'helper';
    if (tool === 'codex' && this.codexNames[a.sid]) a.title = this.codexNames[a.sid];
    db.saveAgentSession(a);
    return touched;
  }

  apply(tool, a, lines, cutoff, onHelper) {
    if (!lines.length) return;
    db.tx(() => {
      for (const line of lines) {
        let d;
        try { d = JSON.parse(line); } catch { continue; }
        // A side-question ("btw") session starts with a copy of the session it branched from;
        // those copied lines carry the other session's id and were already counted there.
        if (tool === 'claude' && d.sessionId && d.sessionId !== a.sid) continue;
        const r = tool === 'claude' ? readClaude(d) : readCodex(d);
        if (r.helper) onHelper(true);
        if (r.codexId && !a.sid) a.sid = r.codexId;
        if (r.title) a.title = r.title;
        if (r.cwd) a.cwd = r.cwd;
        else if (r.cwdSeen && !a.cwd) a.cwd = r.cwdSeen;
        if (!r.ts || !r.kind || !a.sid) continue;
        if (r.prompt && !a.prompt) a.prompt = r.prompt;
        if (r.ts < cutoff) {
          a.last_ts = Math.max(a.last_ts || 0, r.ts);
          continue;
        }
        // Work stretches: activity within GAP seconds of the last one extends it.
        if (a.span_id && a.last_ts && r.ts - a.last_ts <= GAP && r.ts >= a.last_ts - 5) db.extendAgentSpan(a.span_id, r.ts);
        else if (!a.last_ts || r.ts >= a.last_ts - 5) a.span_id = db.insertAgentSpan(tool, a.sid, r.ts, r.ts);
        a.last_ts = Math.max(a.last_ts || 0, r.ts);
        if (r.kind === 'prompt') {
          a.turn_start = r.ts;
          a.state = 'working';
        } else if (r.kind === 'end') a.state = 'done';
        else if (r.kind === 'ask') a.state = 'ask';
        else if (a.state !== 'working') {
          if (!a.turn_start || a.state === 'done') a.turn_start = r.ts;
          a.state = 'working';
        }
        a.state_ts = r.ts;
      }
    });
  }

  // ---------- for the Calendar and Tasks ----------
  // One block per session, with nearby stretches (under 10 min apart) joined. Overlapping
  // sessions get side-by-side lanes.
  blocks(from, to) {
    const spans = db.agentSpansBetween(from, to).filter((p) => p.state !== 'helper');
    const bySess = {};
    for (const p of spans) (bySess[p.tool + ':' + p.sid] = bySess[p.tool + ':' + p.sid] || []).push(p);
    const blocks = [];
    for (const list of Object.values(bySess)) {
      let cur = null;
      for (const p of list) {
        const st = Math.max(p.start, from);
        const en = Math.min(Math.max(p.end, p.start + 30), to);
        if (cur && st - cur.end <= 600) {
          cur.end = Math.max(cur.end, en);
          cur.active += en - st;
        } else {
          if (cur) blocks.push(cur);
          cur = { tool: p.tool, sid: p.sid, toolName: NAMES[p.tool], app: APPS[p.tool], project: projectName(p.cwd), cwd: p.cwd, title: p.title || p.prompt || 'Untitled session', start: st, end: en, active: en - st };
        }
      }
      if (cur) blocks.push(cur);
    }
    const out = blocks.filter((b) => b.active >= 90).sort((a, b) => a.start - b.start);
    // Lanes: each block takes the first lane that's free; a group of overlapping blocks
    // shares the column width.
    const laneEnds = [];
    let group = [];
    let groupEnd = 0;
    const close = () => {
      const n = Math.max(1, ...group.map((b) => b.lane + 1));
      group.forEach((b) => (b.lanes = n));
      group = [];
      laneEnds.length = 0;
    };
    for (const b of out) {
      if (group.length && b.start >= groupEnd) close();
      let lane = laneEnds.findIndex((e) => e <= b.start);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = b.end;
      b.lane = lane;
      group.push(b);
      groupEnd = Math.max(groupEnd, b.end);
    }
    if (group.length) close();
    return out;
  }

  byFolder(from, to) {
    return byFolder(from, to);
  }

  // ---------- notch alerts ----------
  // An agent that just finished a turn (that took at least a minute) or is waiting on you.
  // Skipped while you're already looking at that tool.
  nextAlert(frontApp) {
    const s = this.settings();
    if (s.enabled === false || s.alerts === false) return null;
    const t = now();
    const minTurn = Math.max(0, Number(s.minTurnMinutes) || 1) * 60;
    for (const a of db.agentSessions()) {
      if (!a.state_ts || a.state === 'helper' || (a.state !== 'done' && a.state !== 'ask')) continue;
      if (a.state_ts < this.started || t - a.state_ts > 180 || t - a.state_ts < 8) continue;
      const key = `${a.tool}:${a.sid}:${a.state}:${a.state_ts}`;
      if (this.alerted.has(key)) continue;
      if (a.state === 'done' && a.turn_start && a.state_ts - a.turn_start < minTurn) continue;
      if (s[a.tool] === false) continue;
      if (frontApp && frontApp === APPS[a.tool]) continue;
      this.alerted.add(key);
      if (this.alerted.size > 300) this.alerted = new Set([...this.alerted].slice(-100)); // keep it small
      return {
        tool: a.tool, app: APPS[a.tool], toolName: NAMES[a.tool], project: projectName(a.cwd),
        title: a.title || a.prompt || 'Untitled session', state: a.state,
        took: a.turn_start ? a.state_ts - a.turn_start : 0,
      };
    }
    return null;
  }
}

module.exports = { Agents, projectName, byFolder, NAMES, APPS };
