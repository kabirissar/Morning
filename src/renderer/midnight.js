// Midnight Manifestations: night mode for Morning.
// Lamp = DesignBookmark "Pull Cord" (rope physics, springs and light circle kept as in the original).
// Name = DesignBookmark "Goo Morph" (two words blurring into each other through an alpha threshold).
// Entries are stored on this Mac only (this window's local storage).
(() => {
  // ---------- Motion: DesignBookmark's spring engine (motion.js) ----------
  const Motion = (() => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const S = (x, k = 400, c = 30) => ({ x, v: 0, t: x, k, c });
    const tune = (s, k, c) => { s.k = k; s.c = reduce ? 2 * Math.sqrt(k) : c; };
    const step = (s, dt) => { const a = -s.k * (s.x - s.t) - s.c * s.v; s.v += a * dt; s.x += s.v * dt; };
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const timers = [];
    const comps = []; let last = performance.now();
    // The loop only runs while something moves (cord dragged, mode switched, word changing),
    // then sleeps, so the lamp costs nothing while you're not touching it.
    let running = false, awakeUntil = 0;
    function loop(now) {
      if (last < 0) last = now; // first frame after waking: start the clock here, never step backwards
      const dt = Math.max(0, Math.min((now - last) / 1000, 1 / 30)); last = now;
      for (let i = timers.length - 1; i >= 0; i--) if ((timers[i].t -= dt) <= 0) timers.splice(i, 1)[0].fn();
      for (let k = 0; k < 4; k++) comps.forEach(c => c.frame(dt / 4));
      comps.forEach(c => c.render());
      if (timers.length || now < awakeUntil) requestAnimationFrame(loop); else running = false;
    }
    // Keep animating for `sec` seconds (springs and the cord settle well within 3 s).
    const wake = (sec = 3) => {
      awakeUntil = Math.max(awakeUntil, performance.now() + sec * 1000);
      if (!running) { running = true; last = -1; requestAnimationFrame(loop); }
    };
    const after = (sec, fn) => { const t = { t: sec, fn }; timers.push(t); wake(sec + 3); return t; };
    wake();
    return { S, tune, step, clamp, after, wake, register: c => comps.push(c) };
  })();
  const { S, tune, step, clamp, after } = Motion;

  // ---------- small helpers ----------
  const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const KEY = 'mm-entries', MODE = 'mm-night';
  // Entries live in Morning's data file (daybook.sqlite), so they're kept with the rest of your
  // data. This window's local storage is only the old home (moved over once) and a fallback.
  const fromLocal = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
  let entries = null;
  const load = () => (entries || fromLocal()).slice();
  const save = list => {
    entries = list;
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {}
    daybook.call('journal:set', JSON.stringify(list)).catch(() => {});
  };
  const dayKey = d => { const x = new Date(d); return `${x.getFullYear()}-${x.getMonth() + 1}-${x.getDate()}`; };
  // a night belongs to the day it started: entries written before 5 AM count for the evening before
  const nightOf = d => { const x = new Date(d); if (x.getHours() < 5) x.setDate(x.getDate() - 1); return dayKey(x); };
  const evening = (d = new Date()) => d.getHours() >= 19 || d.getHours() < 5;
  const ICON = {
    moon: '<path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5z"/>',
    book: '<path d="M3 2.5h10v11l-5-3-5 3z"/>',
    star: '<path d="M8 1.8l1.8 3.9 4.2.4-3.2 2.8 1 4.1L8 10.9 4.2 13l1-4.1L2 6.1l4.2-.4z"/>',
    plus: '<path d="M8 3v10M3 8h10"/>',
    back: '<path d="M10 3L5 8l5 5"/>',
    next: '<path d="M6 3l5 5-5 5"/>',
    check: '<path d="M3 8.5l3.2 3L13 4.5"/>',
    x: '<path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/>',
  };
  const ic = (n, sw = 1.4) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${ICON[n]}</svg>`;
  // energy scale drawn as moon phases: new moon (none) to full moon (lots)
  const PHASE = ['', 'M12 3a9 9 0 0 1 0 18a5 9 0 0 0 0-18z', 'M12 3a9 9 0 0 1 0 18z', 'M12 3a9 9 0 0 1 0 18a5 9 0 0 1 0-18z', 'M12 3a9 9 0 0 1 0 18a9 9 0 0 1 0-18z'];
  const ENERGY = ['None', 'A little', 'Some', 'Quite a lot', 'Lots'];
  const moonIc = i => `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.4"/>${PHASE[i] ? `<path d="${PHASE[i]}" fill="currentColor"/>` : ''}</svg>`;
  const FEELINGS = ['Calm', 'Hopeful', 'Grateful', 'Peaceful', 'Loved', 'Excited', 'Tired', 'Restless', 'Anxious', 'Tender'];
  const MORE_FEELINGS = ['Proud', 'Inspired', 'Content', 'Confident', 'Dreamy', 'Lonely', 'Overwhelmed', 'Sad', 'Curious', 'Brave'];
  const STEPS = ['energy', 'feel', 'write'];

  // ---------- build the night room, the name and the lamp ----------
  document.body.insertAdjacentHTML('beforeend', `
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="mm-melt" x="-50%" y="-50%" width="200%" height="200%"><feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 255 -140"/></filter></svg>
<section class="mm-room" id="mm-room" aria-label="Midnight Manifestations">
  <div class="mm-drag"></div>
  <aside class="mm-side">
    <div class="mm-slot" id="mm-slot"></div>
    <nav class="mm-nav" id="mm-nav">
      <a data-p="tonight" class="on">${ic('moon')}Tonight</a>
      <a data-p="entries">${ic('book')}All wishes</a>
      <a data-p="entries" data-came="1">${ic('star')}Came true</a>
    </nav>
    <button class="mm-sideadd" data-add>${ic('plus', 1.6)}New manifestation</button>
    <div class="mm-foot"><i></i><div><b>Morning is still tracking</b>Pull the cord to go back</div></div>
  </aside>
  <main class="mm-main" id="mm-main">
    <div class="mm-col">
      <div class="mm-page on" id="mm-tonight"></div>
      <div class="mm-page" id="mm-entries"></div>
    </div>
  </main>
  <div class="mm-flow" id="mm-flow" aria-hidden="true"></div>
  <div class="mm-warm" id="mm-warm" aria-hidden="true"></div>
</section>
<div class="mm-name"><div class="mm-morph" id="mm-morph" role="status" aria-label="Morning"><span class="mm-w day" id="mm-wa">Morning</span><span class="mm-w" id="mm-wb" aria-hidden="true"></span></div></div>
<div class="mm-fx" id="mm-fx">
  <svg class="mm-rope" aria-hidden="true"><path id="mm-wire"/></svg>
  <div class="mm-lampbody" id="mm-lamp"><div class="mm-head" id="mm-head"><i class="mm-bulb" id="mm-bulb"></i><i class="mm-shade"></i><i class="mm-cap"></i></div></div>
  <svg class="mm-rope" aria-hidden="true"><path id="mm-cord"/></svg>
  <i class="mm-bead" id="mm-bead"></i>
  <button class="mm-grab" id="mm-grab" role="switch" aria-checked="false" aria-label="Lamp cord: switch to Midnight Manifestations"></button>
</div>`);
  const $ = id => document.getElementById(id);
  const room = $('mm-room');
  const brand = document.querySelector('.side .brand');
  if (brand) brand.classList.add('mm-hidden');

  // ---------- name: Goo Morph ----------
  const box = $('mm-morph'), A = $('mm-wa'), B = $('mm-wb');
  const WORDS = { day: 'Morning', night: 'Midnight\nManifestations' };
  const MELT = 1.05, GS = 24 / 64;            // original timing; its blur is tuned for 64px text, ours is 24px
  let gooT = 0, melting = false, curWord = 'day', nxtWord = 'day';
  const setWord = (el, k) => { el.textContent = WORDS[k]; el.className = 'mm-w ' + k; };
  function melt(to) {
    if (to === curWord && !melting) return;
    if (melting) curWord = nxtWord;
    nxtWord = to; gooT = 0; melting = true;
    Motion.wake(MELT + 3);
    setWord(A, curWord); setWord(B, nxtWord);
    box.classList.add('melting');
    box.setAttribute('aria-label', WORDS[to].replace('\n', ' '));
  }
  const look = (el, f) => { el.style.filter = f >= 1 ? 'none' : `blur(${(Math.min(8 / f - 8, 100) * GS).toFixed(2)}px)`; el.style.opacity = Math.pow(f, .4).toFixed(3); };
  const ease = x => x * x * (3 - 2 * x);
  const SLOT = S(56, 260, 24); tune(SLOT, 260, 24);   // --spring-soft
  Motion.register({
    frame(dt) {
      step(SLOT, dt);
      if (melting) { gooT += dt / MELT; if (gooT >= 1) { curWord = nxtWord; melting = false; setWord(A, curWord); B.textContent = ''; box.classList.remove('melting'); } }
    },
    render() {
      if (melting) { const f = ease(clamp(gooT, 0, 1)); look(A, 1 - f); look(B, f); } else { look(A, 1); B.style.opacity = 0; }
      $('mm-slot').style.height = SLOT.x.toFixed(1) + 'px';
      // Morning's sidebar makes the same room, so its menu never sits under the two-line name.
      if (brand) brand.style.minHeight = SLOT.x.toFixed(1) + 'px';
    },
  });

  // ---------- lamp: Pull Cord ----------
  const grab = $('mm-grab'), lampEl = $('mm-lamp'), head = $('mm-head'), bulbEl = $('mm-bulb'), wireP = $('mm-wire'), cordP = $('mm-cord'), beadEl = $('mm-bead'), warm = $('mm-warm');
  const WIRE = 56, SHADE = 36, AX = 18, AY = SHADE - 2, BULB_Y = 34;
  const N = 12, SEG = 6, L = N * SEG;
  const CLICK = 22, MAXS = 54;
  const TH = S(0, 46, 3), TUG = S(0, 300, 13), R = S(0, 120, 21), BP = S(1, 420, 13);
  tune(TH, 46, 3); tune(TUG, 300, 13); tune(R, 120, 21); tune(BP, 420, 13);
  const HX = S(0, 210, 22), HY = S(0, 210, 22);
  const K = S(1, 300, 17); tune(K, 300, 17);
  let on = false, armed = true, held = null, ghost = false, stretch = 0, lean = 0, side = 1, W = innerWidth, H = innerHeight, LX = W - 60;
  const pts = [];
  const anchor = () => { const c = Math.cos(TH.x), s = Math.sin(TH.x), y = WIRE + TUG.x + AY; return [LX + AX * c - y * s, AX * s + y * c]; };
  const bulbAt = () => { const c = Math.cos(TH.x), s = Math.sin(TH.x), y = WIRE + TUG.x + BULB_Y; return [LX - y * s, y * c]; };
  { const [ax, ay] = anchor(); for (let i = 0; i <= N; i++) pts.push({ x: ax, y: ay + i * SEG, vx: 0, vy: 0 }); }

  // warm light: tuned by hand on Nov 19 (34% at the bulb, 1000px reach, fall-off 2.2, 1.6 s fade-in)
  const LIGHT = { strength: 0.34, size: 1000, soft: 2.2 };
  function paintWarm() {
    const stops = [];
    for (let i = 0; i <= 10; i++) { const t = i / 10; stops.push(`rgba(var(--mm-warm), ${(LIGHT.strength * Math.pow(1 - t, LIGHT.soft)).toFixed(4)}) ${Math.round(LIGHT.size * t)}px`); }
    warm.style.background = `radial-gradient(circle at ${LX}px ${WIRE + BULB_Y}px, ${stops.join(', ')})`;
  }
  function measure() {
    W = innerWidth; H = innerHeight; const nx = W - 60, dx = nx - LX; LX = nx;
    pts.forEach(p => { p.x += dx; });
    lampEl.style.left = LX + 'px'; paintWarm();
  }
  measure(); addEventListener('resize', () => { measure(); Motion.wake(); });
  ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'click', 'keydown'].forEach((ev) => grab.addEventListener(ev, () => Motion.wake(), { passive: true }));

  function flip(to = !on) {
    if (to === on) return;
    on = to;
    grab.setAttribute('aria-checked', on);
    grab.setAttribute('aria-label', on ? 'Lamp cord: switch back to Morning' : 'Lamp cord: switch to Midnight Manifestations');
    BP.x = on ? 1.35 : .8; TUG.v += 150;
    const now = on;
    after(.14, () => { if (now === on) onTheme(on); });
  }
  const pin = () => held ? [held.x, held.y] : ghost ? [HX.x, HY.x] : null;
  function pull() {
    if (ghost || held) return;
    const b = pts[N];
    ghost = true; armed = true; side = -side;
    HX.x = b.x; HY.x = b.y; HX.v = b.vx; HY.v = b.vy;
    const [ax, ay] = anchor();
    HX.t = ax + side * 26; HY.t = ay + L + 64;
    after(1.1, () => { ghost = false; });
  }
  grab.addEventListener('pointerdown', e => {
    const x = e.clientX, y = e.clientY, b = pts[N];
    held = { id: e.pointerId, x: b.x, y: b.y, ox: b.x - x, oy: b.y - y, moved: 0, sx: x, sy: y, flipped: false };
    ghost = false; armed = true;
    try { grab.setPointerCapture(e.pointerId); } catch {}
    grab.classList.add('is-held');
  });
  grab.addEventListener('pointermove', e => {
    if (!held || e.pointerId !== held.id) return;
    held.x = e.clientX + held.ox; held.y = e.clientY + held.oy;
    held.moved = Math.max(held.moved, Math.hypot(e.clientX - held.sx, e.clientY - held.sy));
  });
  function drop(e) {
    if (!held || e.pointerId !== held.id) return;
    const tap = held.moved < 5 && !held.flipped && e.type === 'pointerup';
    held = null; grab.classList.remove('is-held');
    if (tap) pull();
  }
  grab.addEventListener('pointerup', drop);
  grab.addEventListener('pointercancel', drop);
  grab.addEventListener('click', e => { if (!e.detail) pull(); });

  Motion.register({
    frame(dt) {
      [TH, TUG, R, BP, HX, HY, K].forEach(s => step(s, dt));
      if (dt <= 0) return;
      const [ax, ay] = anchor(), p = pin(), b = pts[N];
      let px = 0, py = 0;
      stretch = 0; lean = 0;
      if (p) {
        const dx = p[0] - ax, dy = p[1] - ay, d = Math.hypot(dx, dy) || 1;
        const over = Math.max(0, d - L), give = MAXS * (1 - Math.exp(-over / 70)), r = Math.min(d, L) + give;
        px = ax + dx / d * r; py = ay + dy / d * r;
        stretch = give; lean = over > 0 ? dx / d : 0;
        if (over > 0) { K.x = K.t = r / L; K.v = 0; }
        if (armed && give > CLICK) { armed = false; flip(); if (held) held.flipped = true; else after(.12, () => { ghost = false; }); }
      }
      if (!p || !stretch) K.t = 1;
      const seg = SEG * Math.max(1, K.x);
      TUG.t = stretch * .22;
      TH.t = clamp(-lean * stretch / MAXS * .5, -.3, .3);
      const prev = pts.map(q => [q.x, q.y]);
      for (let i = 1; i <= N; i++) {
        const q = pts[i], k = Math.exp(-(i === N ? 1.1 : 2.4) * dt);
        q.vy += 2600 * dt; q.vx *= k; q.vy *= k;
        const sp = Math.hypot(q.vx, q.vy);
        if (sp > 2600) { q.vx *= 2600 / sp; q.vy *= 2600 / sp; }
        q.x += q.vx * dt; q.y += q.vy * dt;
      }
      for (let it = 0; it < 8; it++) {
        pts[0].x = ax; pts[0].y = ay;
        if (p) { b.x = px; b.y = py; }
        for (let i = 0; i < N; i++) {
          const a = pts[i], c = pts[i + 1], dx = c.x - a.x, dy = c.y - a.y, d = Math.hypot(dx, dy) || 1e-6, f = (d - seg) / d * .5;
          const wa = i === 0 ? 0 : 1, wc = i + 1 === N ? (p ? 0 : .3) : 1, sum = wa + wc || 1;
          a.x += dx * f * wa / sum * 2; a.y += dy * f * wa / sum * 2;
          c.x -= dx * f * wc / sum * 2; c.y -= dy * f * wc / sum * 2;
        }
      }
      pts[0].x = ax; pts[0].y = ay;
      if (p) { b.x = px; b.y = py; }
      for (let i = 1; i <= N; i++) { pts[i].vx = (pts[i].x - prev[i][0]) / dt; pts[i].vy = (pts[i].y - prev[i][1]) / dt; }
      R.t = on ? 1 : 0;
      if (on) tune(R, 120, 21); else tune(R, 170, 27);
    },
    render() {
      const th = TH.x, tug = TUG.x, b = pts[N], e = pts[N - 1];
      let d = `M${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
      for (let i = 1; i < N; i++) d += `Q${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)} ${((pts[i].x + pts[i + 1].x) / 2).toFixed(1)} ${((pts[i].y + pts[i + 1].y) / 2).toFixed(1)}`;
      d += `L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      const ang = Math.atan2(e.x - b.x, b.y - e.y), wl = WIRE + tug - 4;
      lampEl.style.transform = `rotate(${th.toFixed(4)}rad)`;
      wireP.setAttribute('d', `M${LX} -4L${(LX - Math.sin(th) * wl).toFixed(2)} ${(Math.cos(th) * wl).toFixed(2)}`);
      head.style.transform = `translateY(${(WIRE + tug).toFixed(2)}px)`;
      bulbEl.style.transform = `scale(${BP.x.toFixed(4)})`;
      cordP.setAttribute('d', d);
      beadEl.style.transform = `translate(${b.x.toFixed(2)}px,${b.y.toFixed(2)}px) rotate(${ang.toFixed(4)}rad)`;
      grab.style.transform = `translate(${b.x.toFixed(2)}px,${b.y.toFixed(2)}px)`;
      const [bx, by] = bulbAt(), far = Math.hypot(Math.max(bx, W - bx), Math.max(by, H - by)) + 24, r = Math.max(0, R.x) * far;
      room.style.visibility = r < 4 ? 'hidden' : 'visible';
      room.style.clipPath = r >= far - 1 ? 'none' : `circle(${r.toFixed(1)}px at ${bx.toFixed(1)}px ${by.toFixed(1)}px)`;
    },
  });

  // ---------- what the switch changes ----------
  function updateLamp() { document.body.classList.toggle('mm-lamp', on || evening()); }
  function onTheme(n) {
    document.body.classList.toggle('mm-night', n);
    // The two-line name needs room: make it first, then fade the name in. Going back, the name
    // fades out first and the room shrinks after.
    if (n) { SLOT.t = 84; after(0.22, () => { if (on) melt('night'); }); }
    else { melt('day'); after(MELT, () => { if (!on) SLOT.t = 56; }); }
    try { localStorage.setItem(MODE, n ? '1' : '0'); } catch {}
    if (n) { show('tonight'); } else { document.body.classList.remove('mm-writing'); }
    after(n ? 0 : 1.2, updateLamp);
  }
  updateLamp(); setInterval(updateLamp, 30000);
  // came back to the app at night with night mode left on: open straight into it
  try { if (localStorage.getItem(MODE) === '1' && evening()) { on = true; R.x = R.t = 1; grab.setAttribute('aria-checked', 'true'); onTheme(true); melting = false; curWord = 'night'; setWord(A, 'night'); SLOT.x = 84; } } catch {}

  // ---------- night pages ----------
  let page = 'tonight', cameOnly = false;
  const fmtTime = d => new Date(d).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const fmtDay = d => new Date(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const tonightKey = () => nightOf(new Date());

  function show(p, came) {
    page = p; cameOnly = !!came;
    ['tonight', 'entries'].forEach(k => $('mm-' + k).classList.toggle('on', k === p));
    document.querySelectorAll('#mm-nav a').forEach(a => a.classList.toggle('on', a.dataset.p === p && !!a.dataset.came === cameOnly));
    $('mm-main').scrollTop = 0;
    if (p === 'tonight') renderTonight();
    if (p === 'entries') renderEntries();
  }

  function entryCard(e, opts = {}) {
    const meta = [opts.day ? fmtDay(e.at) + ' · ' + fmtTime(e.at) : fmtTime(e.at)];
    const energy = e.energy != null ? `<span class="mm-e" title="Energy: ${ENERGY[e.energy]}">${moonIc(e.energy)}</span>` : '';
    const tags = (e.feelings || []).map(f => `<span class="mm-tag">${esc(f)}</span>`).join('');
    const came = `<button class="mm-came ${e.cameTrueAt ? 'on' : ''}" data-toggle="${e.id}">${ic(e.cameTrueAt ? 'check' : 'star', 1.5)}${e.cameTrueAt ? 'Came true · ' + new Date(e.cameTrueAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : 'Mark as came true'}</button>`;
    return `<article class="mm-entry"><div class="mm-entry-h"><span class="mm-when">${meta}</span>${energy}${tags}</div><p class="mm-entry-t">${esc(e.body)}</p>${came}</article>`;
  }

  function renderTonight() {
    const list = load(), now = new Date();
    const nights = new Set(list.map(e => nightOf(e.at)));
    const today = new Date(now); if (today.getHours() < 5) today.setDate(today.getDate() - 1);
    const start = new Date(today); start.setDate(today.getDate() - today.getDay());
    let week = '';
    for (let i = 0; i < 7; i++) {
      const x = new Date(start); x.setDate(start.getDate() + i);
      const k = dayKey(x), isToday = k === dayKey(today), later = x > today, done = nights.has(k);
      week += `<div class="${isToday ? 'today' : ''} ${later ? 'later' : ''} ${done ? 'done' : ''}"><span>${x.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2)}</span><b>${x.getDate()}</b></div>`;
    }
    const tk = tonightKey();
    const tonight = list.filter(e => nightOf(e.at) === tk).sort((a, b) => new Date(b.at) - new Date(a.at));
    // a wish from 25+ days ago comes back once, until you answer it
    const back = list.filter(e => !e.cameTrueAt && (now - new Date(e.at)) > 25 * 864e5 && (!e.snoozedAt || (now - new Date(e.snoozedAt)) > 30 * 864e5))
      .sort((a, b) => new Date(a.at) - new Date(b.at))[0];
    const n = tonight.length;
    $('mm-tonight').innerHTML = `
      <header class="mm-hello"><p class="mm-greet">good night.</p><div class="mm-week">${week}</div></header>
      <section class="mm-hero">
        <span class="mm-kind">Midnight Manifestation</span>
        <h3>Write what you want to come true.</h3>
        <p>${n ? `${n} written tonight. Add another whenever it comes to you.` : 'Add as many as you like, even if you wake up at 3 AM.'}</p>
        <button class="mm-pill solid" data-add>${ic('plus', 1.8)}Add</button>
      </section>
      ${n ? `<section class="mm-block"><h4>Tonight</h4><div class="mm-stack">${tonight.map(e => entryCard(e)).join('')}</div></section>` : ''}
      ${back ? `<section class="mm-block"><h4>Comes back to you</h4>
        <div class="mm-remind"><span class="mm-kind">You wrote this on ${new Date(back.at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}</span>
          <blockquote>${esc(back.body)}</blockquote>
          <p>Did it come true?</p>
          <div class="acts"><button class="mm-pill solid" data-came="${back.id}">Yes, it came true</button><button class="mm-pill" data-snooze="${back.id}">Not yet</button></div></div></section>`
      : `<section class="mm-block"><h4>Comes back to you</h4><div class="mm-remind quiet"><p>About a month after you write a wish, it comes back here so you can mark whether it came true.</p></div></section>`}`;
  }

  function renderEntries() {
    const all = load().sort((a, b) => new Date(b.at) - new Date(a.at));
    const items = cameOnly ? all.filter(e => e.cameTrueAt) : all;
    const came = all.filter(e => e.cameTrueAt).length;
    let html = `<header class="mm-pagehead"><h2>${cameOnly ? 'Came true' : 'All wishes'}</h2><p>${cameOnly ? `${items.length} ${items.length === 1 ? 'wish has' : 'wishes have'} come true` : `${all.length} written · ${came} came true`}</p></header>`;
    if (!items.length) html += `<div class="mm-remind quiet"><p>${cameOnly ? 'When a wish comes true, mark it and it will be kept here.' : 'Nothing written yet. Tap Add on Tonight to write your first wish.'}</p></div>`;
    else {
      let lastM = '', open = false;
      items.forEach(e => {
        const m = new Date(e.at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
        if (m !== lastM) { if (open) html += '</div></section>'; lastM = m; open = true; html += `<section class="mm-block"><h4>${m}</h4><div class="mm-stack">`; }
        html += entryCard(e, { day: true });
      });
      if (open) html += '</div></section>';
    }
    $('mm-entries').innerHTML = html;
  }
  const markCame = id => { const list = load(); const e = list.find(x => x.id === id); if (e) { e.cameTrueAt = e.cameTrueAt ? null : new Date().toISOString(); save(list); } };
  const snooze = id => { const list = load(); const e = list.find(x => x.id === id); if (e) { e.snoozedAt = new Date().toISOString(); save(list); } };

  // ---------- full-screen writing flow (one question per screen) ----------
  const flowEl = $('mm-flow');
  const DRAFT = 'mm-draft';
  let ix = 0, draft = null, moreFeel = false;
  const keepDraft = () => { try { localStorage.setItem(DRAFT, JSON.stringify(draft)); } catch {} };
  function openFlow() {
    try { draft = JSON.parse(localStorage.getItem(DRAFT) || 'null'); } catch { draft = null; }
    if (!draft) draft = { energy: null, feelings: [], body: '' };
    ix = draft.body ? 2 : 0; moreFeel = draft.feelings.some(f => MORE_FEELINGS.includes(f));
    document.body.classList.add('mm-writing');
    flowEl.setAttribute('aria-hidden', 'false');
    renderFlow();
  }
  function closeFlow() {
    document.body.classList.remove('mm-writing');
    flowEl.setAttribute('aria-hidden', 'true');
    if (draft && !draft.body.trim() && draft.energy == null && !draft.feelings.length) { try { localStorage.removeItem(DRAFT); } catch {} }
    show('tonight');
  }
  function renderFlow() {
    const k = STEPS[ix], last = ix === STEPS.length - 1;
    let body = '';
    if (k === 'energy') body = `<div class="mm-center"><h2 class="mm-q">How much energy do you have tonight?</h2>
      <div class="mm-scale">${ENERGY.map((l, i) => `<button class="mm-moon ${draft.energy === i ? 'on' : ''}" data-energy="${i}" aria-label="${l}" title="${l}">${moonIc(i)}</button>`).join('')}</div>
      <div class="mm-scale-l"><span>None</span><span>Lots</span></div></div>`;
    if (k === 'feel') {
      const opts = moreFeel ? FEELINGS.concat(MORE_FEELINGS) : FEELINGS;
      body = `<div class="mm-center"><h2 class="mm-q">How would you describe how you're feeling tonight?</h2>
      <div class="mm-grid">${opts.map(x => `<button class="mm-opt ${draft.feelings.includes(x) ? 'on' : ''}" data-feel="${x}">${x}</button>`).join('')}</div>
      ${moreFeel ? '' : '<button class="mm-more" data-morefeel>Show more feelings</button>'}</div>`;
    }
    if (k === 'write') body = `<div class="mm-note"><h2>What do you want to come true?</h2><textarea id="mm-text" placeholder="Start writing...">${esc(draft.body)}</textarea></div>`;
    flowEl.innerHTML = `<button class="mm-fclose" data-close aria-label="Close">${ic('x', 1.6)}</button>
      <div class="mm-fbody" data-step="${k}">${body}</div>
      <div class="mm-fbar">
        <button class="mm-round" data-prev aria-label="${ix ? 'Back' : 'Close'}">${ic('back', 1.7)}</button>
        <div class="mm-fright">${last ? '' : '<button class="mm-skip" data-skip>Skip</button>'}<button class="mm-round solid" id="mm-fnext" data-next aria-label="${last ? 'Save' : 'Next'}">${ic(last ? 'check' : 'next', 1.8)}</button></div>
      </div>`;
    const ta = $('mm-text');
    if (ta) {
      const upd = () => { draft.body = ta.value; keepDraft(); $('mm-fnext').disabled = !ta.value.trim(); };
      ta.addEventListener('input', upd); upd();
      setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 60);
    }
  }
  function nextStep() {
    if (ix < STEPS.length - 1) { ix++; renderFlow(); return; }
    if (!draft.body.trim()) return;
    const list = load();
    list.push({ id: Date.now().toString(36), at: new Date().toISOString(), kind: 'manifest', energy: draft.energy, feelings: draft.feelings, body: draft.body.trim(), cameTrueAt: null });
    save(list);
    draft = null; try { localStorage.removeItem(DRAFT); } catch {}
    closeFlow();
  }
  flowEl.addEventListener('click', e => {
    const t = e.target;
    if (t.closest('[data-close]')) return closeFlow();
    if (t.closest('[data-prev]')) { if (ix) { ix--; renderFlow(); } else closeFlow(); return; }
    if (t.closest('[data-skip]')) { ix++; return renderFlow(); }
    if (t.closest('[data-next]')) return nextStep();
    if (t.closest('[data-morefeel]')) { moreFeel = true; return renderFlow(); }
    const en = t.closest('[data-energy]');
    if (en) { const v = +en.dataset.energy; draft.energy = draft.energy === v ? null : v; keepDraft(); flowEl.querySelectorAll('.mm-moon').forEach(b => b.classList.toggle('on', +b.dataset.energy === draft.energy)); return; }
    const fe = t.closest('[data-feel]');
    if (fe) { const x = fe.dataset.feel, i = draft.feelings.indexOf(x); if (i > -1) draft.feelings.splice(i, 1); else draft.feelings.push(x); keepDraft(); fe.classList.toggle('on'); }
  });
  addEventListener('keydown', e => {
    if (!document.body.classList.contains('mm-writing')) return;
    if (e.key === 'Escape') { e.preventDefault(); closeFlow(); }
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); nextStep(); }
  });

  room.addEventListener('click', e => {
    const t = e.target;
    if (t.closest('.mm-flow')) return;
    if (t.closest('[data-add]')) return openFlow();
    const tg = t.closest('[data-toggle]'); if (tg) { markCame(tg.dataset.toggle); return page === 'tonight' ? renderTonight() : renderEntries(); }
    const cm = t.closest('[data-came]:not(a)'); if (cm) { markCame(cm.dataset.came); return renderTonight(); }
    const sz = t.closest('[data-snooze]'); if (sz) { snooze(sz.dataset.snooze); return renderTonight(); }
    const nav = t.closest('[data-p]'); if (nav) return show(nav.dataset.p, nav.dataset.came);
  });
  renderTonight();
  daybook.call('journal:get').then((v) => {
    if (v) entries = JSON.parse(v);
    else { entries = fromLocal(); if (entries.length) daybook.call('journal:set', JSON.stringify(entries)); }
    if (page === 'tonight') renderTonight(); else renderEntries();
  }).catch(() => {});
})();
