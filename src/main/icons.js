// Real logos for apps and websites, found on this Mac only (nothing is fetched online).
// - Apps: macOS hands over the app's own icon, found via the app ID we already record.
// - Websites: Chrome-family browsers keep every visited site's icon in a "Favicons" file in
//   each profile. We read a temporary copy of it (the browser may have the original open).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { nativeImage } = require('electron');
const { DatabaseSync } = require('node:sqlite');
const db = require('./db');

const BROWSER_DIRS = ['Google/Chrome', 'Google/Chrome Beta', 'BraveSoftware/Brave-Browser', 'Microsoft Edge', 'Arc/User Data', 'Vivaldi', 'Chromium'];
const APP_DIRS = ['/Applications', '/Applications/Utilities', '/System/Applications', '/System/Applications/Utilities', path.join(os.homedir(), 'Applications')];
const REFRESH_MS = 30 * 60 * 1000;

const appCache = new Map(); // app name -> data URL or null
let sites = null; // { byPage: Map(url -> dataURL), byHost: Map(host -> dataURL), at }

const pageKey = (u) => String(u || '').split('#')[0];
const hostOf = (u) => {
  try { return new URL(u).hostname.toLowerCase(); } catch { return ''; }
};

// ---- websites ----
function loadSiteIcons() {
  const byPage = new Map();
  const hostVotes = new Map(); // host -> Map(dataURL -> count)
  const base = path.join(os.homedir(), 'Library', 'Application Support');
  for (const b of BROWSER_DIRS) {
    let profiles = [];
    try {
      profiles = fs.readdirSync(path.join(base, b)).filter((n) => n === 'Default' || /^Profile \d+$/.test(n));
    } catch { continue; }
    for (const p of profiles) {
      const src = path.join(base, b, p, 'Favicons');
      if (!fs.existsSync(src)) continue;
      const tmp = path.join(os.tmpdir(), `daybook-icons-${process.pid}-${Date.now()}.db`);
      try {
        fs.copyFileSync(src, tmp);
        const d = new DatabaseSync(tmp, { readOnly: true });
        const rows = d.prepare('SELECT m.page_url AS page, b.image_data AS img, b.width AS w FROM icon_mapping m JOIN favicon_bitmaps b ON b.icon_id = m.icon_id WHERE b.image_data IS NOT NULL').all();
        d.close();
        // Best size per page: 32px is ideal for our 20px badges on a Retina screen.
        const best = new Map();
        for (const r of rows) {
          const k = pageKey(r.page);
          const score = Math.abs((r.w || 16) - 32) + ((r.w || 16) < 32 ? 8 : 0);
          const cur = best.get(k);
          if (!cur || score < cur.score) best.set(k, { score, img: r.img });
        }
        const intern = new Map();
        for (const [k, v] of best) {
          let url = 'data:image/png;base64,' + Buffer.from(v.img).toString('base64');
          url = intern.get(url) || (intern.set(url, url), url);
          if (!byPage.has(k)) byPage.set(k, url);
          const h = hostOf(k);
          if (!h) continue;
          const votes = hostVotes.get(h) || new Map();
          votes.set(url, (votes.get(url) || 0) + 1);
          hostVotes.set(h, votes);
        }
      } catch (err) {
        console.error('icon index', b, p, err.message);
      } finally {
        try { fs.unlinkSync(tmp); } catch {}
      }
    }
  }
  const byHost = new Map();
  for (const [h, votes] of hostVotes) byHost.set(h, [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0]);
  sites = { byPage, byHost, at: Date.now() };
}

function siteIcon(domain, url) {
  if (!sites || Date.now() - sites.at > REFRESH_MS) loadSiteIcons();
  if (url) {
    const exact = sites.byPage.get(pageKey(url)) || sites.byPage.get(pageKey(url).split('?')[0]);
    if (exact) return exact;
  }
  let h = String(domain || hostOf(url)).toLowerCase().replace(/^www\./, '');
  for (const cand of [h, 'www.' + h]) if (sites.byHost.has(cand)) return sites.byHost.get(cand);
  // Fall back to the parent site: mail.google.com -> google.com
  while (h.split('.').length > 2) {
    h = h.slice(h.indexOf('.') + 1);
    for (const cand of [h, 'www.' + h]) if (sites.byHost.has(cand)) return sites.byHost.get(cand);
  }
  return null;
}

// ---- apps ----
function mdfind(query) {
  return new Promise((resolve) => {
    execFile('/usr/bin/mdfind', [query], { timeout: 4000 }, (err, out) => {
      if (err) return resolve(null);
      resolve(String(out).split('\n').find((l) => l.endsWith('.app')) || null);
    });
  });
}

async function findAppPath(name) {
  const bundle = db.bundleOf(name);
  if (bundle && /^[\w.-]+$/.test(bundle)) {
    const p = await mdfind(`kMDItemCFBundleIdentifier == "${bundle}"`);
    if (p) return p;
  }
  for (const dir of APP_DIRS) {
    const p = path.join(dir, `${name}.app`);
    if (fs.existsSync(p)) return p;
  }
  if (/^[\w .&'-]+$/.test(name)) return mdfind(`kMDItemFSName == "${name}.app"`);
  return null;
}

async function appIcon(name) {
  if (!name) return null;
  if (appCache.has(name)) return appCache.get(name);
  let url = null;
  try {
    const p = await findAppPath(name);
    if (p) {
      // (app.getFileIcon crashes Electron 45 on this macOS version; the thumbnail call is safe.)
      const img = await nativeImage.createThumbnailFromPath(p, { width: 64, height: 64 });
      if (!img.isEmpty()) url = img.toDataURL();
    }
  } catch {}
  appCache.set(name, url);
  return url;
}

// Keys come from the windows: "a:<app name>" or "s:<domain>|<page address>".
async function lookup(keys) {
  const out = {};
  for (const k of (Array.isArray(keys) ? keys : []).slice(0, 200)) {
    if (typeof k !== 'string') continue;
    if (k.startsWith('a:')) out[k] = await appIcon(k.slice(2));
    else if (k.startsWith('s:')) {
      const [domain, url] = k.slice(2).split('|');
      try { out[k] = siteIcon(domain, url); } catch { out[k] = null; }
    }
  }
  return out;
}

module.exports = { lookup };
