// Self-check for the app owner: errors caught in people's browsers + health checks. Only ADMIN_USERS may see it.
//
//   POST   /api/errors         any logged-in page reports an error (public/shared/errlog.js)
//   GET    /api/admin/errors   admin only: the errors, newest first
//   DELETE /api/admin/errors   admin only: clear them
//   GET    /api/admin/health   admin only: the checks
//
// Errors are stored in Firebase at opsAdmin/errors. The rules let only the server read or write there
// (auth.token.server == true, see FIREBASE_SECURITY.md), so no login can see them, even from the browser console.
// Until those rules are published, errors are kept in the server's memory (lost on a restart/redeploy) and the
// health check says so.
//
// Env: ADMIN_USERS=WILSENT (names from USER_CODES, comma separated; default WILSENT)
const rateLimit = require('express-rate-limit');
const { makeClient } = require('./fbrest');
const firebaseToken = require('./firebase-token');

const ADMINS = () => new Set((process.env.ADMIN_USERS || 'WILSENT').split(',').map(s => s.trim().toUpperCase()).filter(Boolean));
const isAdmin = name => ADMINS().has(String(name || '').toUpperCase());

const MAX_MEM = 300, DEDUPE_MS = 10 * 60 * 1000;
const mem = [];                        // newest last: { id, at, last, count, user, mode, page, kind, msg, src, line, col, stack, ua, url }
const recent = new Map();              // dedupe: "user|page|kind|msg" → entry
let seq = 0;
let db = null;                         // Firebase client as the server (created on first use)
let dbStore = 'unknown';               // 'ok' | 'denied' | 'off' | 'error'
const server = () => (db = db || makeClient('ops-server', { mode: 'edit', name: 'SERVER', server: true }));

const cut = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, n);
function clean(body, user) {
  const b = body && typeof body === 'object' ? body : {};
  return {
    at: Date.now(), user: cut(user && user.name, 40) || '?', mode: cut(user && user.mode, 8),
    page: cut(b.page, 100), kind: cut(b.kind, 20) || 'error', msg: cut(b.msg, 500),
    src: cut(b.src, 200), line: Number.isFinite(+b.line) ? +b.line : null, col: Number.isFinite(+b.col) ? +b.col : null,
    stack: cut(b.stack, 2000), ua: cut(b.ua, 200), url: cut(b.url, 300),
  };
}

async function store(e) {
  if (!firebaseToken.isConfigured() || !server().configured()) { dbStore = 'off'; return; }
  try { const r = await server().post('opsAdmin/errors', e); e.id = r && r.name; dbStore = 'ok'; }
  catch (err) { dbStore = err.status === 401 || err.status === 403 ? 'denied' : 'error'; }
}

async function record(body, user) {
  const e = clean(body, user);
  if (!e.msg) return null;
  const k = [e.user, e.page, e.kind, e.msg].join('|');
  const prev = recent.get(k);
  if (prev && e.at - prev.last < DEDUPE_MS) {           // the same error again: count it, don't store it again
    prev.count++; prev.last = e.at;
    if (prev.id && dbStore === 'ok') server().patch('opsAdmin/errors/' + prev.id, { count: prev.count, last: prev.last }).catch(() => {});
    return prev;
  }
  const entry = { ...e, id: null, mid: ++seq, count: 1, last: e.at };
  recent.set(k, entry);
  if (recent.size > 1000) recent.delete(recent.keys().next().value);
  mem.push(entry); if (mem.length > MAX_MEM) mem.shift();
  await store(entry);
  return entry;
}

async function list() {
  if (dbStore !== 'off' && firebaseToken.isConfigured() && server().configured()) {
    try {
      const v = await server().get('opsAdmin/errors', '&orderBy="$key"&limitToLast=300');
      dbStore = 'ok';
      const out = Object.entries(v || {}).map(([id, e]) => ({ ...e, id }));
      out.sort((a, b) => (b.last || b.at) - (a.last || a.at));
      return { source: 'database', errors: out };
    } catch (err) { dbStore = err.status === 401 || err.status === 403 ? 'denied' : 'error'; }
  }
  return { source: 'memory', errors: mem.slice().sort((a, b) => b.last - a.last) };
}

async function clearAll() {
  mem.length = 0; recent.clear();
  if (dbStore === 'ok') await server().del('opsAdmin/errors').catch(() => {});
}

// ── health checks ──
const isoDay = (tz, offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offset * 86400000));
const hourIn = tz => Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false }).format(new Date()));
const within = (p, ms = 8000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timed out')), ms))]);

async function health({ users = [], watcherStatus = () => null } = {}) {
  const tz = process.env.WATCH_TZ || 'Asia/Kuala_Lumpur';
  const out = [];
  const add = (name, status, detail) => out.push({ name, status, detail });
  const today = isoDay(tz);

  const sha = (process.env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 7);
  add('Server', 'ok', `up ${Math.round(process.uptime() / 60)} min · Node ${process.version}${sha ? ' · version ' + sha : ''}`);
  add('Logins', users.length ? 'ok' : 'fail', `${users.length} passcode(s): ${users.filter(u => u.mode === 'edit').length} edit, ${users.filter(u => u.mode === 'view').length} view · admin: ${[...ADMINS()].join(', ')}` +
    ([...ADMINS()].some(a => users.some(u => u.name === a)) ? '' : ' (no login with that name!)'));
  const keyOk = firebaseToken.isConfigured();
  add('Firebase key (FIREBASE_SERVICE_ACCOUNT)', keyOk ? 'ok' : 'fail', keyOk ? 'readable' : 'missing or unreadable: logins fall back to anonymous and strict rules refuse them');
  add('Google Sheets key', process.env.GOOGLE_SHEETS_API_KEY ? 'ok' : 'fail', process.env.GOOGLE_SHEETS_API_KEY ? 'set' : 'GOOGLE_SHEETS_API_KEY missing');

  let configs = null;
  if (keyOk && server().configured()) {
    try { configs = (await within(server().get('settings/sheetConfigs'))) || {}; add('Database', 'ok', `server can sign in and read · ${Object.keys(configs).length} month sheet(s) set up`); }
    catch (e) { add('Database', 'fail', e.message); }
    try { await within(server().put('opsAdmin/ping', Date.now())); dbStore = 'ok'; add('Error store', 'ok', 'errors are kept in the database (only the server can read them)'); }
    catch (e) { dbStore = e.status === 401 || e.status === 403 ? 'denied' : 'error'; add('Error store', 'warn', e.status === 401 || e.status === 403 ? 'the opsAdmin rule is not published yet: errors are only kept until the next restart. Publish the rules from FIREBASE_SECURITY.md' : e.message); }
  } else add('Database', 'fail', 'not configured');

  // today's roster sheet: reuse the app's own month → sheet lookup
  if (configs) {
    try {
      const { loadApp } = require('./sandbox');
      const app = loadApp({});
      app.ctx.__sc = configs; app.run('S.sheetConfigs = __sc'); app.els.dp.value = today;
      const sc = app.run('getSheetConfigForDate(document.getElementById("dp").value)');
      if (!sc || !sc.sid || !sc.tab) add('Roster sheet for today', 'fail', `no sheet set up for ${today} (CONFIG → + ADD MONTH)`);
      else {
        const r = await within(fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sc.sid}/values/${encodeURIComponent(sc.tab + '!A1:C3')}?key=${process.env.GOOGLE_SHEETS_API_KEY}`));
        add('Roster sheet for today', r.ok ? 'ok' : 'fail', r.ok ? `tab ${sc.tab} readable` : `tab ${sc.tab}: HTTP ${r.status}`);
      }
    } catch (e) { add('Roster sheet for today', 'fail', e.message); }
  }

  // the watcher reads the roster every few minutes with the app's own parser: its copies show the parser works today
  const ws = watcherStatus();
  if (ws) {
    const age = ws.lastAt ? Math.round((Date.now() - ws.lastAt) / 60000) : null;
    const st = !ws.lastAt ? 'warn' : ws.lastError ? 'fail' : age > 3 * ws.everyMin + 5 ? 'warn' : 'ok';
    add('Sheet watcher', st, !ws.lastAt ? 'has not run yet (starts 15 s after the server)' : `last run ${age} min ago${ws.lastError ? ' · ERROR: ' + ws.lastError : ` · ${ws.runs} run(s) since start`}`);
  } else add('Sheet watcher', 'warn', 'off (needs FIREBASE_API_KEY, FIREBASE_DATABASE_URL, GOOGLE_SHEETS_API_KEY) or WATCH_DISABLED=1');
  if (keyOk && server().configured()) {
    const groups = (process.env.WATCH_GROUPS || 'C,D').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
    const parts = [];
    let bad = false, any = false;
    for (const g of groups) for (const sh of ['DAY', 'NIGHT']) {
      try {
        const snap = await within(server().get(`settings/rosterSnap/${today}_${g}_${sh}`));
        if (!snap || !snap.staff) { parts.push(`${g} ${sh}: no copy yet`); continue; }
        any = true;
        const staff = Object.entries(snap.staff);
        const blank = staff.filter(([id, s]) => !s || !String(s.n || '').trim() || s.n === id).length;
        const onDuty = staff.filter(([, s]) => s && s.w > 0).length;
        if (blank) bad = true;
        parts.push(`${g} ${sh}: ${staff.length} staff, ${onDuty} on duty${blank ? `, ${blank} WITHOUT A NAME` : ''}`);
      } catch (e) { parts.push(`${g} ${sh}: ${e.message}`); }
    }
    add(`Roster read for today (${today})`, bad ? 'fail' : any ? 'ok' : 'warn', parts.join(' · ') + (bad ? ' → the sheet layout may have changed' : ''));
    try {
      const k = await within(server().get('kulBoard/index/' + today));
      add('KUL board today', k ? 'ok' : (hourIn(tz) >= 10 ? 'warn' : 'info'), k ? `saved ${new Date(Number(k) || Date.now()).toLocaleTimeString('en-GB', { timeZone: tz })}` : 'not built yet today');
    } catch (e) { add('KUL board today', 'warn', e.message); }
    try { const f = await within(server().get('settings/fgs')); add('FGS list', 'info', `${(Array.isArray(f) ? f : Object.values(f || {})).filter(x => x && x.reg).length} aircraft`); }
    catch (e) { add('FGS list', 'warn', e.message); }
  }

  const { errors, source } = await list();
  const day = errors.filter(e => (e.last || e.at) > Date.now() - 86400000);
  add('Errors in the last 24 h', day.length ? 'warn' : 'ok', `${day.length} different error(s), ${day.reduce((a, e) => a + (e.count || 1), 0)} time(s) in all (${source === 'memory' ? 'kept in memory only' : 'from the database'})`);
  return out;
}

function mount(app, { requireAuth, users = [], watcherStatus } = {}) {
  const errLimiter = rateLimit({ windowMs: 60 * 1000, max: 30, message: { error: 'Too many error reports' } });
  const requireAdmin = (req, res, next) => (isAdmin(req.user && req.user.name) ? next() : res.status(403).json({ error: 'Admins only' }));
  app.post('/api/errors', errLimiter, requireAuth, async (req, res) => { await record(req.body, req.user); res.status(204).end(); });
  app.get('/api/admin/errors', requireAuth, requireAdmin, async (req, res) => res.json(await list()));
  app.delete('/api/admin/errors', requireAuth, requireAdmin, async (req, res) => { await clearAll(); res.json({ ok: true }); });
  app.get('/api/admin/health', requireAuth, requireAdmin, async (req, res) => {
    try { res.json({ at: Date.now(), checks: await health({ users, watcherStatus }) }); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });
}

module.exports = { mount, isAdmin, record, list, clearAll, health, _clean: clean };
