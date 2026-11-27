// Settings stored as JSON in the app's data folder. Secrets (Gmail app password,
// Supabase key) are encrypted with the macOS Keychain via Electron safeStorage.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, safeStorage } = require('electron');
const defaults = require('./defaults');

let file;
let data;
const listeners = new Set();

function isPlainObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

// Deep-merge saved values over defaults so new settings appear after updates.
function merge(base, over) {
  if (!isPlainObject(base) || !isPlainObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = merge(base[k], over[k]);
  return out;
}

function load() {
  file = path.join(app.getPath('userData'), 'settings.json');
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    saved = {};
  }
  data = merge(structuredClone(defaults.settings), saved);
  if (!data.deviceId) data.deviceId = crypto.randomUUID();
  // "Volt" redesign: move existing installs to the black + neon look once, recolouring
  // any category that still has its original default colour.
  if ((saved.designVersion || 1) < 3) {
    const OLD = { design: '#e0679b', writing: '#5b8def', spreadsheets: '#3fb27f', marketing: '#f29d38', crm: '#c9a227', analytics: '#16a3b8', ai: '#8b6cf0', code: '#4c6ef5', research: '#2bb3a3', planning: '#7c9a3d', email: '#d9534f', messaging: '#a66bd6', meetings: '#e8743b', calendar: '#6f8fa8', networking: '#2e74b5', utilities: '#8a8f98', social: '#ff6f61', entertainment: '#e04f8a', news: '#b07d62', shopping: '#d4880f', personal: '#5f6670', other: '#9aa0a8' };
    const fresh = Object.fromEntries(defaults.settings.categories.map((c) => [c.key, c.color]));
    data.categories = data.categories.map((c) => (OLD[c.key] && c.color === OLD[c.key] && fresh[c.key] ? { ...c, color: fresh[c.key] } : c));
    data.theme = 'dark';
    data.designVersion = 3;
  }
  // Breaks you take from the distraction check get their own category (added 2026-11).
  if (!data.categories.some((c) => c.key === 'break')) {
    const brk = defaults.settings.categories.find((c) => c.key === 'break');
    const at = data.categories.findIndex((c) => c.key === 'personal');
    if (brk) data.categories.splice(at < 0 ? data.categories.length : at, 0, { ...brk });
  }
  // Personal category + lead-research and personal-errand rules (added 2026-11-19). Added once,
  // so anything you delete later stays deleted.
  if ((saved.rulesVersion || 1) < 2) {
    if (!data.categories.some((c) => c.key === 'life')) {
      const life = defaults.settings.categories.find((c) => c.key === 'life');
      const at = data.categories.findIndex((c) => c.key === 'break');
      if (life) data.categories.splice(at < 0 ? data.categories.length - 1 : at, 0, { ...life });
    }
    const has = new Set(data.rules.map((r) => r.match + '\u0001' + String(r.pattern).toLowerCase()));
    const add = defaults.rulesV2.filter((r) => !has.has(r.match + '\u0001' + r.pattern.toLowerCase()));
    data.rules = [...add.map((r) => ({ ...r })), ...data.rules];
    data.rulesVersion = 2;
    data.needsRecategorize = true;
  }
  // The app was renamed Morning (2026-11-26): its own window time counts as Utilities.
  if ((data.rulesVersion || 1) < 3) {
    if (!data.rules.some((r) => r.match === 'app' && String(r.pattern).toLowerCase() === 'morning')) data.rules.push({ match: 'app', pattern: 'Morning', category: 'utilities' });
    data.rulesVersion = 3;
  }
  persist();
  return data;
}

function persist() {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function get() {
  return data;
}

function update(patch) {
  data = merge(data, patch);
  // Arrays (categories, rules) are replaced wholesale by merge(); nothing else to do.
  persist();
  for (const fn of listeners) fn(data, patch);
  return data;
}

function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function encrypt(plain) {
  if (!plain) return '';
  if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(plain).toString('base64');
  return 'raw:' + Buffer.from(plain, 'utf8').toString('base64');
}

function decrypt(stored) {
  if (!stored) return '';
  try {
    if (stored.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
    if (stored.startsWith('raw:')) return Buffer.from(stored.slice(4), 'base64').toString('utf8');
  } catch {
    return '';
  }
  return '';
}

// Settings safe to send to the windows (no secrets, just "is it set").
function publicView() {
  const s = structuredClone(data);
  s.email.hasPassword = !!s.email.appPasswordEnc;
  delete s.email.appPasswordEnc;
  s.supabase.hasKey = !!s.supabase.keyEnc;
  delete s.supabase.keyEnc;
  return s;
}

module.exports = { load, get, update, onChange, encrypt, decrypt, publicView, file: () => file };
