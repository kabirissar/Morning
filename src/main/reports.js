// Builds the daily / weekly summary emails (HTML that renders well in Gmail).
const config = require('./config');
const analytics = require('./analytics');

function dur(secs) {
  secs = Math.round(secs || 0);
  const h = Math.floor(secs / 3600);
  const m = Math.round((secs % 3600) / 60);
  if (h && m === 60) return `${h + 1}h`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function niceDate(s, opts = { weekday: 'long', day: 'numeric', month: 'long' }) {
  return analytics.parseDate(s).toLocaleDateString(undefined, opts);
}
function change(cur, prev) {
  if (!prev) return '';
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (!isFinite(pct) || pct === 0) return '<span style="color:#888">same as before</span>';
  const up = pct > 0;
  return `<span style="color:${up ? '#2f9e5c' : '#d9534f'}">${up ? '▲' : '▼'} ${Math.abs(pct)}%</span>`;
}

const css = {
  wrap: 'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:#f4f4f5;padding:24px 0;margin:0;',
  card: 'max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #ebebed;border-radius:12px;padding:32px;color:#111113;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;',
  h1: 'font-size:22px;margin:0 0 4px;font-weight:700;',
  sub: 'font-size:13px;color:#777;margin:0 0 22px;',
  h2: 'font-size:14px;text-transform:uppercase;letter-spacing:.06em;color:#888;margin:26px 0 10px;font-weight:600;',
  statNum: 'font-size:24px;font-weight:700;margin:0;',
  statLbl: 'font-size:12px;color:#888;margin:2px 0 0;',
  row: 'font-size:14px;padding:5px 0;',
};

function stat(num, label, extra = '') {
  return `<td style="padding:0 12px 0 0;vertical-align:top;"><p style="${css.statNum}">${num}</p><p style="${css.statLbl}">${label}${extra ? '<br>' + extra : ''}</p></td>`;
}

function bars(items, total, cats) {
  return items
    .map((it) => {
      const c = cats[it.category || it.name] || { color: '#999', name: it.name };
      const pct = total ? Math.max(2, Math.round((it.seconds / total) * 100)) : 0;
      const label = it.label || c.name || it.name;
      return `<tr><td style="${css.row}width:42%;">${esc(label)}</td>
        <td style="${css.row}"><table width="100%" cellpadding="0" cellspacing="0"><tr>
        <td width="${pct}%" style="background:${c.color};height:10px;border-radius:5px;"></td><td></td></tr></table></td>
        <td style="${css.row}text-align:right;width:70px;color:#555;">${dur(it.seconds)}</td></tr>`;
    })
    .join('');
}

function shell(title, sub, body) {
  const name = (config.get().profile || {}).name;
  if (name) title = `${name}, here's ${title.replace(/^Your /, 'your ')}`;
  return `<!doctype html><html><body style="${css.wrap}"><div style="${css.card}">
  <p style="${css.h1}">${esc(title)}</p><p style="${css.sub}">${esc(sub)}</p>${body}
  <p style="font-size:12px;color:#aaa;margin-top:28px;">Sent by Morning from your laptop.</p></div></body></html>`;
}

function daily(dateS = analytics.dateStr()) {
  const s = config.get();
  const d = analytics.day(dateS);
  const cats = analytics.catIndex();
  const prev7 = analytics.days(analytics.addDays(dateS, -7), 7).filter((x) => x.total > 0);
  const avgTotal = prev7.length ? prev7.reduce((a, b) => a + b.total, 0) / prev7.length : 0;
  const avgFocus = prev7.length ? prev7.reduce((a, b) => a + b.focus, 0) / prev7.length : 0;
  const goalLine = d.goalFocus ? `${Math.min(100, Math.round((d.focus / d.goalFocus) * 100))}% of ${dur(d.goalFocus)} goal` : '';

  let body = `<table cellpadding="0" cellspacing="0"><tr>
    ${stat(dur(d.total), 'Work time', change(d.total, avgTotal) + (avgTotal ? ' vs 7-day avg' : ''))}
    ${stat(dur(d.focus), 'Focus time', goalLine)}
    ${stat(d.focusPercent + '%', 'Focus score')}
    ${stat(d.focusSessions, 'Focus sessions')}
  </tr></table>`;
  body += `<p style="${css.h2}">Where your time went</p><table width="100%" cellpadding="0" cellspacing="0">${bars(d.byCategory.slice(0, 7).map((c) => ({ ...c, category: c.name })), d.total, cats)}</table>`;
  if (s.email.includeNames) {
    body += `<p style="${css.h2}">Top apps</p><table width="100%" cellpadding="0" cellspacing="0">${bars(d.topApps.slice(0, 5).map((a) => ({ ...a, label: a.name })), d.total, cats)}</table>`;
    if (d.topDomains.length) body += `<p style="${css.h2}">Top websites</p><table width="100%" cellpadding="0" cellspacing="0">${bars(d.topDomains.slice(0, 5).map((a) => ({ ...a, label: a.name })), d.total, cats)}</table>`;
  }
  const extras = [];
  if (d.first) extras.push(`Started ${new Date(d.first * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, finished ${new Date(d.last * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
  if (d.longestFocus) extras.push(`Longest focus stretch: ${dur(d.longestFocus)}`);
  if (d.distracting) extras.push(`Distracting time: ${dur(d.distracting)}`);
  if (extras.length) body += `<p style="${css.h2}">Highlights</p>` + extras.map((x) => `<p style="${css.row}margin:0;">• ${esc(x)}</p>`).join('');

  const text = `Morning — ${niceDate(dateS)}\nWork time: ${dur(d.total)}\nFocus: ${dur(d.focus)} (${d.focusPercent}%)\n` +
    d.byCategory.slice(0, 7).map((c) => `- ${(cats[c.name] || {}).name || c.name}: ${dur(c.seconds)}`).join('\n');
  return {
    subject: `Your day: ${dur(d.total)} work, ${dur(d.focus)} focus (${niceDate(dateS, { weekday: 'short', day: 'numeric', month: 'short' })})`,
    html: shell('Your daily summary', niceDate(dateS), body),
    text,
    data: d,
  };
}

function weekly(startS = analytics.weekStartOf(analytics.dateStr())) {
  const s = config.get();
  const w = analytics.week(startS);
  const prev = analytics.week(analytics.addDays(w.start, -7));
  const cats = analytics.catIndex();
  const maxDay = Math.max(1, ...w.days.map((d) => d.total));

  let body = `<table cellpadding="0" cellspacing="0"><tr>
    ${stat(dur(w.total), 'Work time', change(w.total, prev.total) + (prev.total ? ' vs last week' : ''))}
    ${stat(dur(w.focus), 'Focus time', change(w.focus, prev.focus))}
    ${stat(w.focusPercent + '%', 'Focus score')}
    ${stat(dur(w.avgPerActiveDay), 'Avg per day')}
  </tr></table>`;
  body += `<p style="${css.h2}">Day by day</p><table width="100%" cellpadding="0" cellspacing="0">` +
    w.days.map((d) => {
      const pf = Math.round((d.focus / maxDay) * 100);
      const po = Math.round(((d.total - d.focus) / maxDay) * 100);
      return `<tr><td style="${css.row}width:60px;">${niceDate(d.date, { weekday: 'short' })}</td>
      <td style="${css.row}"><table width="100%" cellpadding="0" cellspacing="0"><tr>
      ${pf ? `<td width="${pf}%" style="background:#111113;height:12px;border-radius:6px 0 0 6px;"></td>` : ''}
      ${po ? `<td width="${po}%" style="background:#e4e4e7;height:12px;"></td>` : ''}<td></td></tr></table></td>
      <td style="${css.row}text-align:right;width:70px;color:#555;">${d.total ? dur(d.total) : '—'}</td></tr>`;
    }).join('') +
    `</table><p style="font-size:12px;color:#888;margin:6px 0 0;"><span style="color:#111113">■</span> focus &nbsp; <span style="color:#d4d4d8">■</span> other</p>`;
  body += `<p style="${css.h2}">Top categories</p><table width="100%" cellpadding="0" cellspacing="0">${bars(w.byCategory.slice(0, 7).map((c) => ({ ...c, category: c.name })), w.total, cats)}</table>`;
  if (s.email.includeNames) {
    body += `<p style="${css.h2}">Top apps</p><table width="100%" cellpadding="0" cellspacing="0">${bars(w.topApps.slice(0, 5).map((a) => ({ ...a, label: a.name })), w.total, cats)}</table>`;
    if (w.topDomains.length) body += `<p style="${css.h2}">Top websites</p><table width="100%" cellpadding="0" cellspacing="0">${bars(w.topDomains.slice(0, 5).map((a) => ({ ...a, label: a.name })), w.total, cats)}</table>`;
  }
  const hl = [];
  if (w.bestDay) hl.push(`Best focus day: ${niceDate(w.bestDay.date, { weekday: 'long' })} (${dur(w.bestDay.focus)})`);
  hl.push(`${w.focusSessions} focus session${w.focusSessions === 1 ? '' : 's'} completed`);
  if (w.longestFocus) hl.push(`Longest focus stretch: ${dur(w.longestFocus)}`);
  body += `<p style="${css.h2}">Highlights</p>` + hl.map((x) => `<p style="${css.row}margin:0;">• ${esc(x)}</p>`).join('');

  const range = `${niceDate(w.start, { day: 'numeric', month: 'short' })} – ${niceDate(w.end, { day: 'numeric', month: 'short' })}`;
  return {
    subject: `Your week: ${dur(w.total)} work, ${dur(w.focus)} focus (${range})`,
    html: shell('Your weekly summary', range, body),
    text: `Morning week ${range}\nWork time: ${dur(w.total)}\nFocus: ${dur(w.focus)} (${w.focusPercent}%)`,
    data: w,
  };
}

module.exports = { daily, weekly, dur };
