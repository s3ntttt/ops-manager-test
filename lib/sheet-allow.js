// Which Google Sheets the /api/sheets proxy may read. Without this, anyone with a login could make the server read ANY
// sheet the Google key can reach (and use up its daily quota). Allowed: the sheets in the Config list
// (settings/sheetConfigs), the app's built-in default sheet, and ALLOWED_SHEET_IDS (comma separated, optional).
// The admin may read any sheet (so a new month's sheet can be tried before it is saved in Config).
// If the server cannot read the Config list (no service account, database down) the roster must still load, so it allows.
const fs = require('fs');
const path = require('path');

const SID_RE = /^[A-Za-z0-9_-]{20,100}$/;   // what a Google sheet ID looks like; anything else never reaches Google

function defaultSheetIds() {
  try {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', '02-state.js'), 'utf8');
    const m = src.match(/cfg:\s*\{[\s\S]*?sid:\s*'([^']+)'/);
    return m ? [m[1]] : [];
  } catch { return []; }
}

function createSheetAllow({ fetchConfigs, isConfigured, env = process.env, now = () => Date.now() } = {}) {
  const fixed = new Set([...defaultSheetIds(), ...String(env.ALLOWED_SHEET_IDS || '').split(',').map(s => s.trim()).filter(Boolean)]);
  let ids = null, at = 0;
  async function load() {
    const cfg = (await fetchConfigs()) || {};
    ids = new Set(Object.values(cfg).map(v => v && v.sid).filter(Boolean));
    at = now();
  }
  async function isAllowed(sid, user) {
    if (!SID_RE.test(String(sid || ''))) return { ok: false, why: 'bad' };
    if (user && user.admin) return { ok: true };
    if (fixed.has(sid)) return { ok: true };
    if (!isConfigured()) return { ok: true, why: 'unchecked' };
    try {
      if (!ids || now() - at > 5 * 60 * 1000) await load();
      if (ids.has(sid)) return { ok: true };
      if (now() - at > 30 * 1000) { await load(); if (ids.has(sid)) return { ok: true }; }   // the admin may have just added it
      return { ok: false, why: 'not-listed' };
    } catch (e) {
      console.warn('sheet allow-list unreadable, allowing:', e.message);
      return { ok: true, why: 'unchecked' };
    }
  }
  return { isAllowed };
}

module.exports = { createSheetAllow, SID_RE };
