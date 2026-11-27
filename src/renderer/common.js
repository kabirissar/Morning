// Shared helpers and small SVG charts for all Morning windows.
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function dur(secs, opts = {}) {
    secs = Math.max(0, Math.round(secs || 0));
    const h = Math.floor(secs / 3600);
    let m = Math.round((secs % 3600) / 60);
    if (m === 60) return `${h + 1}h`;
    if (h) return m ? `${h}h ${m}m` : `${h}h`;
    if (!m && secs > 0 && opts.seconds) return `${secs}s`;
    return `${m}m`;
  }
  function clock(secs) {
    secs = Math.max(0, Math.round(secs || 0));
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  }
  function time(ts) {
    return new Date(ts * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  const pad = (n) => String(n).padStart(2, '0');
  // A day runs from dayStart (5 AM by default) to 5 AM next morning, like the stats behind it.
  let dayStart = 5;
  function setDayStart(h) {
    const n = Number(h);
    if (Number.isFinite(n)) dayStart = Math.max(0, Math.min(12, Math.round(n)));
  }
  function dateStr(d) {
    if (!d) d = new Date(Date.now() - dayStart * 3600 * 1000);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  // The day a moment belongs to.
  function dayOf(ts) {
    return dateStr(new Date((ts - dayStart * 3600) * 1000));
  }
  function parseDate(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function addDays(s, n) {
    const d = parseDate(s);
    d.setDate(d.getDate() + n);
    return dateStr(d);
  }
  function weekStart(s) {
    const d = parseDate(s);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return dateStr(d);
  }
  function niceDate(s, opts = { weekday: 'long', day: 'numeric', month: 'long' }) {
    return parseDate(s).toLocaleDateString(undefined, opts);
  }
  function hashColor(str) {
    let h = 0;
    for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return `hsl(${h % 360} 55% 52%)`;
  }
  // Badges show the real app or website logo when this Mac has one, else the first letter.
  // src (optional): { app, domain, url }. Without it, "docs.google.com" is a site, "Slack" an app.
  const iconCache = new Map();
  function iconKey(name, src = {}) {
    const n = String(name || '');
    const domain = src.domain || (!src.app && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(n) ? n : '');
    if (domain || src.url) return `s:${domain}|${src.url || ''}`;
    const a = src.app || n;
    return a ? `a:${a}` : '';
  }
  function avatar(name, color, src) {
    const letter = (String(name || '?').replace(/^www\./, '').match(/[A-Za-z0-9]/) || ['?'])[0].toUpperCase();
    const key = iconKey(name, src);
    const ic = key ? iconCache.get(key) : null;
    const wait = key && iconCache.get(key) === undefined ? ` data-ic="${esc(key)}"` : '';
    return `<span class="avatar${ic ? ' has-ic' : ''}" style="--c:${color || hashColor(name)}"${wait}>${ic ? `<img src="${ic}" alt="">` : esc(letter)}</span>`;
  }
  function applyIcons() {
    for (const el of document.querySelectorAll('.avatar[data-ic]')) {
      const v = iconCache.get(el.dataset.ic);
      if (v === undefined) continue;
      el.removeAttribute('data-ic');
      if (v) {
        el.innerHTML = `<img src="${v}" alt="">`;
        el.classList.add('has-ic');
      }
    }
  }
  function fillIcons() {
    if (!window.daybook) return;
    const keys = [...new Set([...document.querySelectorAll('.avatar[data-ic]')].map((el) => el.dataset.ic))].filter((k) => !iconCache.has(k));
    if (!keys.length) return applyIcons();
    keys.forEach((k) => iconCache.set(k, undefined));
    window.daybook.call('icons', keys).then((r) => {
      for (const k of keys) iconCache.set(k, (r && r[k]) || null);
      applyIcons();
    }).catch(() => keys.forEach((k) => iconCache.delete(k)));
  }
  let iconTimer;
  new MutationObserver(() => {
    clearTimeout(iconTimer);
    iconTimer = setTimeout(fillIcons, 20);
  }).observe(document.documentElement, { childList: true, subtree: true });

  // ---- tooltip ----
  let tipEl;
  function tip() {
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.className = 'tip';
      document.body.appendChild(tipEl);
      document.addEventListener('mousemove', (e) => {
        const t = e.target.closest && e.target.closest('[data-tip]');
        if (!t) return tipEl.classList.remove('show');
        tipEl.innerHTML = t.getAttribute('data-tip');
        tipEl.classList.add('show');
        const r = tipEl.getBoundingClientRect();
        let x = e.clientX + 12;
        let y = e.clientY + 14;
        if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 12;
        if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 12;
        tipEl.style.left = x + 'px';
        tipEl.style.top = y + 'px';
      });
    }
  }

  // ---- charts (return SVG/HTML strings) ----
  function donut(items, { size = 168, thickness = 22, center = '', sub = '' } = {}) {
    const total = items.reduce((a, b) => a + b.value, 0);
    const r = (size - thickness) / 2;
    const c = size / 2;
    const C = 2 * Math.PI * r;
    let off = 0;
    let arcs = '';
    if (!total) {
      arcs = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="var(--panel-2)" stroke-width="${thickness}"/>`;
    } else {
      for (const it of items) {
        const len = (it.value / total) * C;
        const gap = items.length > 1 ? Math.min(2, len * 0.3) : 0;
        arcs += `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${it.color}" stroke-width="${thickness}"
          stroke-dasharray="${Math.max(0, len - gap)} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 ${c} ${c})"
          data-tip="${esc(it.label)}<br><b>${dur(it.value)}</b> · ${Math.round((it.value / total) * 100)}%"/>`;
        off += len;
      }
    }
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img">${arcs}
      <text x="${c}" y="${c - 2}" text-anchor="middle" font-size="20" font-weight="700" fill="var(--text)">${esc(center)}</text>
      <text x="${c}" y="${c + 16}" text-anchor="middle" font-size="11" fill="var(--muted)">${esc(sub)}</text></svg>`;
  }

  function ring(value, max, { size = 44, thickness = 5, color = 'var(--accent)' } = {}) {
    const r = (size - thickness) / 2;
    const C = 2 * Math.PI * r;
    const p = max ? Math.min(1, value / max) : 0;
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--panel-2)" stroke-width="${thickness}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${thickness}" stroke-linecap="round"
        stroke-dasharray="${p * C} ${C}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>`;
  }

  // Vertical stacked bars. cols: [{label, short, segments:[{value,color,label}]}]
  // Shapes are drawn in a stretchable SVG; text is HTML so it never gets squashed.
  function stackedBars(cols, { height = 200, unit = 3600, yLabel = (v) => `${Math.round(v / 3600)}h`, highlight = -1 } = {}) {
    const max = Math.max(unit, ...cols.map((c) => c.segments.reduce((a, b) => a + b.value, 0)));
    const step = Math.ceil(max / unit / 4) * unit || unit;
    const top = Math.ceil(max / step) * step;
    const padL = 36;
    const padB = 22;
    const bw = 1000 / cols.length;
    let svg = '';
    let ylab = '';
    for (let v = 0; v <= top; v += step) {
      const y = 100 - (v / top) * 100;
      svg += `<line x1="0" x2="1000" y1="${y}" y2="${y}" stroke="var(--border)" vector-effect="non-scaling-stroke" stroke-dasharray="${v ? '3 4' : ''}"/>`;
      ylab += `<span style="position:absolute;right:${'calc(100% - ' + (padL - 8) + 'px)'};top:calc(6px + (100% - ${padB + 6}px) * ${y / 100});transform:translateY(-50%);font-size:11px;color:var(--faint)">${yLabel(v)}</span>`;
    }
    let xlab = '';
    cols.forEach((col, i) => {
      const x = i * bw + bw * 0.18;
      const w = bw * 0.64;
      let y = 100;
      const total = col.segments.reduce((a, b) => a + b.value, 0);
      col.segments.forEach((s) => {
        if (!s.value) return;
        const h = (s.value / top) * 100;
        y -= h;
        svg += `<rect x="${x}" y="${y}" width="${w}" height="${Math.max(0.3, h)}" fill="${s.color}" fill-opacity="${String(s.color).startsWith('var(') ? 1 : 0.8}"
          data-tip="${esc(col.label)} · ${esc(s.label)}<br><b>${dur(s.value)}</b>"/>`;
      });
      if (!total) svg += `<rect x="${x}" y="99" width="${w}" height="1" fill="var(--panel-2)"/>`;
      const lbl = col.short != null ? col.short : col.label;
      if (lbl) xlab += `<span style="position:absolute;left:calc(${padL}px + (100% - ${padL}px) * ${(x + w / 2) / 1000});bottom:2px;transform:translateX(-50%);white-space:nowrap;font-size:11px;color:${i === highlight ? 'var(--text)' : 'var(--faint)'};font-weight:${i === highlight ? 600 : 400}">${esc(lbl)}</span>`;
    });
    return `<div style="position:relative;height:${height}px">${ylab}
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" style="position:absolute;left:${padL}px;right:0;top:6px;height:calc(100% - ${padB + 6}px);width:calc(100% - ${padL}px);overflow:visible">${svg}</svg>${xlab}</div>`;
  }

  // Horizontal day timeline. blocks: [{start,end,color,label}]
  function timeline(blocks, from, to, { height = 34, sessions = [] } = {}) {
    const span = to - from || 1;
    const W = 1000;
    let svg = `<rect x="0" y="0" width="${W}" height="100" fill="var(--panel-2)"/>`;
    for (const b of blocks) {
      const x = ((b.start - from) / span) * W;
      const w = Math.max(1.2, ((b.end - b.start) / span) * W);
      svg += `<rect x="${x}" y="0" width="${w}" height="100" fill="${b.color}" fill-opacity=".85" data-tip="${esc(b.label)}"/>`;
    }
    let sess = '';
    for (const s of sessions) {
      const l = ((s.start - from) / span) * 100;
      const w = Math.max(0.3, (((s.end || s.plannedEnd || s.start) - s.start) / span) * 100);
      sess += `<div style="position:absolute;top:2px;height:4px;border-radius:4px;left:${l}%;width:${w}%;background:var(--${s.type})" data-tip="${esc(s.label)}"></div>`;
    }
    const hours = Math.round(span / 3600);
    const every = hours > 14 ? 3 : hours > 7 ? 2 : 1;
    let labels = '';
    const d0 = new Date(from * 1000);
    d0.setMinutes(0, 0, 0);
    if (d0.getTime() / 1000 < from) d0.setHours(d0.getHours() + 1);
    for (let t = d0.getTime() / 1000; t <= to; t += 3600) {
      const h = new Date(t * 1000).getHours();
      if (h % every) continue;
      const p = ((t - from) / span) * 100;
      labels += `<span style="position:absolute;left:${p}%;top:${height + 18}px;transform:translateX(${p < 4 ? '0' : p > 96 ? '-100%' : '-50%'});font-size:11px;color:var(--faint);white-space:nowrap">${new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric' })}</span>`;
      labels += `<div style="position:absolute;left:${p}%;top:12px;height:${height}px;width:1px;background:var(--bg);opacity:.5;pointer-events:none"></div>`;
    }
    return `<div style="position:relative;height:${height + 36}px">${sess}
      <div style="position:absolute;left:0;right:0;top:12px;height:${height}px;border-radius:7px;overflow:hidden">
      <svg viewBox="0 0 ${W} 100" preserveAspectRatio="none" width="100%" height="100%" style="display:block">${svg}</svg></div>${labels}</div>`;
  }

  function barList(items, total, { max } = {}) {
    if (!items.length) return '<div class="empty">Nothing yet</div>';
    const m = max || Math.max(...items.map((i) => i.value));
    return `<div class="barlist">${items.map((it) => `
      <div class="barrow" ${it.tip ? `data-tip="${esc(it.tip)}"` : ''}>
        <div class="label">${it.icon || `<span class="dot" style="background:${it.color}"></span>`}<span class="t">${esc(it.label)}</span>
          ${it.sub ? `<span class="faint small t">${esc(it.sub)}</span>` : ''}</div>
        <div class="num muted">${dur(it.value)}${total ? ` <span class="faint">· ${Math.round((it.value / total) * 100)}%</span>` : ''}</div>
        <div class="track"><div class="fill" style="width:${m ? Math.max(1.5, (it.value / m) * 100) : 0}%;background:${it.color}"></div></div>
      </div>`).join('')}</div>`;
  }

  function sound() {
    try {
      const ctx = new AudioContext();
      [[660, 0], [880, 0.12]].forEach(([f, t]) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.5);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + t);
        o.stop(ctx.currentTime + t + 0.55);
      });
      setTimeout(() => ctx.close(), 1200);
    } catch {}
  }

  window.UI = { esc, dur, clock, time, dateStr, dayOf, setDayStart, parseDate, addDays, weekStart, niceDate, hashColor, avatar, tip, donut, ring, stackedBars, timeline, barList, sound };
})();
