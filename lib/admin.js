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

// An alert (phone, Discord, Claude) that failed to go out. It is kept as a quiet error, so it shows in Self-check under
// "Worth knowing" and never alerts itself: a broken alert path cannot set off more alerts.
function alertFailed(err) {
  const msg = 'An alert could not be sent (phone, Discord or Claude)';
  console.error('[ALERT] ' + msg + ':', err && err.message);
  try { record({ kind: 'quiet', msg, stack: String((err && err.message) || err || '').slice(0, 500), page: '(server)' }, { name: 'SERVER', mode: '' }).catch(e => console.error('[ALERT] not kept either:', e.message)); }
  catch (e) { console.error('[ALERT] not kept either:', e.message); }
}

async function record(body, user) {
  const e = clean(body, user);
  if (!e.msg) return null;
  const k = [e.user, e.page, e.kind, e.msg].join('|');
  const prev = recent.get(k);
  if (prev && e.at - prev.last < DEDUPE_MS) {           // the same error again: count it, don't store it again
    prev.count++; prev.last = e.at;
    if (prev.id && dbStore === 'ok') server().patch('opsAdmin/errors/' + prev.id, { count: prev.count, last: prev.last }).catch(e => console.error('[ADMIN] error count not saved:', e.message));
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
  if (dbStore === 'ok') await server().del('opsAdmin/errors').catch(e => console.error('[ADMIN] errors not cleared in the database:', e.message));
}

// ── health checks ──
const isoDay = (tz, offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offset * 86400000));
const hourIn = tz => Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false }).format(new Date()));
const within = (p, ms = 8000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timed out')), ms))]);

// How much an error matters, for grouping on the Self-check page and for the red dot on the menu.
// high: script errors, failed loads, app errors, and red notices about saving or loading;
// low: red notices that are often on purpose (a duplicate nickname, Wilsent 5 Dec 2026); medium: the rest,
// including "View-only login: changes are not saved" (a view login trying to edit).
const LOW_NOTICES = [/duplicate name/i];
const SAFARI_IDB = /without an in-progress transaction|Indexed ?Database server lost|database connection is closing/i;
function priority(e) {
  const kind = (e && e.kind) || 'error', msg = String((e && e.msg) || '');
  if (kind === 'notice') {
    if (/view-only/i.test(msg)) return 'medium';             // a view login tried to change something: expected, not broken
    if (/save failed|not saved|permission|denied|cloud load failed|could not|failed/i.test(msg)) return 'high';
    if (LOW_NOTICES.some(r => r.test(msg))) return 'low';
    return 'medium';
  }
  if (SAFARI_IDB.test(msg)) return 'low';                       // iPhone Safari dropping a database connection while asleep: harmless
  if (kind === 'console' || kind === 'csp' || kind === 'quiet') return 'medium';   // quiet: a background step failed, the page carried on     // csp: what the report-only security policy would block
  return 'high';
}

// When an error should reach the admin's phone and Discord.
// high: the first time. quiet (a background step failed, the page carried on): at once when data was lost,
// otherwise when the same one comes back REPEAT_N times within an hour, from anyone (Wilsent 6 Dec 2026: "silent
// errors should notify me so I can settle them"). One dropped 4G signal stays in Self-check; a real bug pings.
const REPEAT_N = 3, REPEAT_MS = 3600000;
const DATA_LOST = /roster change was not written|activity log entry was not saved|photo could not be moved to the cloud/i;   // a record is gone, not just late
const quietHits = new Map();
function shouldAlert(entry, t = Date.now()) {
  if (!entry) return null;
  const p = priority(entry);
  if (p === 'high') return entry.count === 1 ? 'new' : null;
  if (entry.kind !== 'quiet') return null;
  if (entry.count === 1 && DATA_LOST.test(entry.msg)) return 'data lost';
  const times = (quietHits.get(entry.msg) || []).filter(x => t - x < REPEAT_MS);
  times.push(t); quietHits.set(entry.msg, times);
  if (quietHits.size > 500) quietHits.delete(quietHits.keys().next().value);
  return times.length === REPEAT_N ? 'repeating' : null;
}

// Next month's roster sheet, from the 25th: set up in CONFIG, and the 1st of the month reads with names.
// getRows(sid, tab) -> rows; parse(rows, iso, group) -> staff (the app's own buildStaff). Injected for tests.
async function nextMonthCheck(today, configs, { getRows, parse, groups = ['C', 'D'] }) {
  const [y, m, d] = today.split('-').map(Number);
  const nm = m === 12 ? 1 : m + 1, ny = m === 12 ? y + 1 : y, pad = n => String(n).padStart(2, '0');
  const label = `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][nm - 1]} ${ny}`;
  if (d < 25) return { status: 'info', detail: `checked from the 25th (${label})` };
  const sc = (configs || {})[pad(nm) + String(ny).slice(2)];
  if (!sc || !sc.sid || !sc.tab) return { status: 'fail', detail: `${label} is not set up yet: CONFIG → + ADD MONTH` };
  let rows;
  try { rows = await getRows(sc.sid, sc.tab); } catch (e) { return { status: 'fail', detail: `${label}, tab ${sc.tab}: ${e.message}` }; }
  const first = `${ny}-${pad(nm)}-01`, parts = [];
  let bad = false, empty = 0;
  for (const g of groups) {
    let staff = [];
    try { staff = parse(rows, first, g) || []; } catch (e) { parts.push(`${g}: ${e.message}`); bad = true; continue; }
    if (!staff.length) { empty++; parts.push(`${g}: nobody found for the 1st`); continue; }
    const blank = staff.filter(s => !String(s.shortName || s.fullName || '').trim() || s.fullName === s.id).length;
    if (blank) bad = true;
    parts.push(`${g}: ${staff.length} staff${blank ? `, ${blank} WITHOUT A NAME` : ''}`);
  }
  return { status: bad ? 'fail' : empty ? 'warn' : 'ok', detail: `${label}, tab ${sc.tab}: ${parts.join(' · ')}` + (bad ? ' → the sheet layout may have changed' : empty ? ' → is the 1st on this tab yet?' : '') };
}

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

  if (configs) {
    try {
      const { loadApp } = require('./sandbox');
      const r = await within(nextMonthCheck(today, configs, {
        getRows: async (sid, tab) => {
          const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sid}/values/${encodeURIComponent(tab)}?key=${process.env.GOOGLE_SHEETS_API_KEY}`);
          const j = await res.json();
          if (!res.ok) throw new Error('Sheets: ' + ((j.error && j.error.message) || res.status));
          return j.values || [];
        },
        parse: (rows, iso, g) => { const app = loadApp({ shift: 'DAY', group: g }); app.ctx.__rows = rows; return app.run(`buildStaff(__rows, fmtDate(${JSON.stringify(iso)}), "DAY", ${JSON.stringify(g)})`); },
        groups: (process.env.WATCH_GROUPS || 'C,D').split(',').map(x => x.trim().toUpperCase()).filter(Boolean),
      }));
      add("Next month's roster sheet", r.status, r.detail);
    } catch (e) { add("Next month's roster sheet", 'warn', e.message); }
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

  if (access.state !== 'ok' && lastMap) await within(syncAccess(lastMap)).catch(() => { /* the Database access list line below shows the result */ });   // e.g. the rules were published after the server started: try again now
  add('Database access list', access.state === 'ok' ? 'ok' : access.state === 'off' ? 'info' : 'warn',
    access.state === 'ok' ? `${access.count} sign-in(s) allowed, written ${Math.round((Date.now() - access.at) / 60000)} min ago (removed passcodes lose database access)`
      : access.state === 'denied' ? 'the server may not write opsAccess yet: publish the rules in FIREBASE_SECURITY.md'
      : access.state === 'off' ? 'needs FIREBASE_SERVICE_ACCOUNT' : access.state === 'not yet' ? 'written a few seconds after the server starts' : 'could not write it: ' + (access.msg || '?'));
  { const day = logins.filter(l => l.at > Date.now() - 86400000), bad = day.filter(l => !l.ok);
    add('Logins in the last 24 h', bad.length >= 8 ? 'warn' : 'ok', `${day.length - bad.length} login(s), ${bad.length} wrong passcode(s)` + (bad.length >= 8 ? ' → someone may be guessing: see Logins below' : '') + ' (since the server started)'); }

  const dc = discord.status();
  add('Discord', !dc.set ? 'info' : !dc.valid ? 'fail' : dc.lastOk === false ? 'fail' : 'ok',
    !dc.set ? 'off: set DISCORD_WEBHOOK_URL in Railway to get the alerts in a Discord channel too'
      : !dc.valid ? 'DISCORD_WEBHOOK_URL is not a Discord webhook link (copy it again: Edit Channel → Integrations → Webhooks)'
      : dc.lastOk === false ? 'last post failed: ' + dc.lastError
      : dc.sent ? `${dc.sent} alert(s) posted since the server started` : 'set · nothing posted yet (Send a test below)');
  const mps = require('./manpower').status();
  add('Manpower alerts', !mps.on ? 'info' : (mps.C === 'not a Discord webhook link' || mps.D === 'not a Discord webhook link' || /not understood/.test(mps.pingC + mps.pingD) || mps.lastError) ? 'fail' : 'ok',
    !mps.on ? 'off: set DISCORD_MANPOWER_C_WEBHOOK_URL and DISCORD_MANPOWER_D_WEBHOOK_URL in Railway to get roster changes that hit the plan in Discord'
      : `Shift C channel: ${mps.C} (${mps.pingC}) · Shift D channel: ${mps.D} (${mps.pingD})` + (mps.lastError ? ' · last post failed: ' + mps.lastError : mps.sent ? ` · ${mps.sent} posted since the server started` : ' · nothing posted yet (posts only when a change hits the plan)') + (mps.skipped ? ` · ${mps.skipped} held back by the daily limit` : ''));
  const as = ai.status();
  add('Claude explanations', !as.set ? 'info' : as.lastOk === false ? (/HTTP 40[13]/.test(as.lastError) ? 'fail' : 'warn') : 'ok',   // a rejected key is red: the 30-min check notifies
    !as.set ? 'off: set ANTHROPIC_API_KEY in Railway (and DISCORD_WEBHOOK_URL) to have Claude explain each error in Discord'
      : !discord.configured() ? 'key set, but DISCORD_WEBHOOK_URL is not: explanations go to Discord only'
      : as.lastOk === false ? 'last one failed: ' + as.lastError + (/HTTP 40[13]/.test(as.lastError) ? ' (the key was rejected: make a new one in the Claude Console and replace ANTHROPIC_API_KEY in Railway)' : '')
      : `${as.today || 0} of ${as.limit} today · ${as.total} since the server started · model ${as.model}`);
  const pp = require('./plot-photos').status();
  if (!pp.started) add('Plot Board photos', 'warn', 'clean-up off (needs FIREBASE_API_KEY and FIREBASE_DATABASE_URL): photos of ended shifts are not deleted');
  else {
    const age = pp.lastAt ? Math.round((Date.now() - pp.lastAt) / 60000) : null;
    const st = !pp.lastAt ? 'warn' : pp.lastError ? 'fail' : age > 3 * pp.everyMin + 5 ? 'warn' : 'ok';
    add('Plot Board photos', st, !pp.lastAt ? 'clean-up has not run yet (starts 15 s after the server)'
      : `clean-up ran ${age} min ago${pp.lastError ? ' · ERROR: ' + pp.lastError : ''} · ${pp.shiftsWithPhotos} shift(s) with photos now · ${pp.removed} removed since the server started`);
  }
  const { errors, source } = await list();
  const day = errors.filter(e => (e.last || e.at) > Date.now() - 86400000);
  try { const pi = await within(push.info()); add('Phone notifications', pi.devices ? 'ok' : 'info', pi.devices ? `${pi.devices} device(s) get a notification for errors that need a look and for checks that turn red (checked every 30 min)` + (pi.where === 'memory' ? ' (kept in memory only: turn on again after a restart)' : '') : 'off: turn on below on your phone'); } catch (e) { /* the notification list could not be read: that line is left out this time */ }
  const dayHigh = day.filter(e => priority(e) === 'high');
  add('Errors in the last 24 h', dayHigh.length ? 'warn' : 'ok', `${dayHigh.length} needing a look · ` + `${day.length} different error(s), ${day.reduce((a, e) => a + (e.count || 1), 0)} time(s) in all (${source === 'memory' ? 'kept in memory only' : 'from the database'})`);
  return out;
}

// ── logins (Dec 2026): every passcode login, right or wrong, for the Self-check "Logins" list ──
// Kept in opsAdmin/logins (server-only) or, without the database, in memory. IP addresses are shortened (last part hidden).
const logins = [];                      // newest last
const failTimes = [];                   // wrong passcodes, for the alert
let lastFailAlert = 0, loginStore = 'unknown';
const shortIp = ip => { const v = String(ip || '').replace(/^::ffff:/, ''); if (/^\d+\.\d+\.\d+\.\d+$/.test(v)) return v.replace(/\.\d+$/, '.x'); const p = v.split(':'); return p.length > 2 ? p.slice(0, 3).join(':') + ':…' : v; };
function noteLogin({ ok, name, mode, ip, ua, now = Date.now() } = {}) {
  const e = { at: now, ok: !!ok, name: ok ? cut(name, 40) : '', mode: ok ? cut(mode, 8) : '', ip: shortIp(ip), ua: cut(ua, 200) };
  logins.push(e); if (logins.length > 300) logins.shift();
  if (firebaseToken.isConfigured() && server().configured()) server().post('opsAdmin/logins', e).then(() => { loginStore = 'ok'; }, err => { loginStore = err.status === 401 || err.status === 403 ? 'denied' : 'error'; });
  if (!ok) {
    failTimes.push(now); while (failTimes.length && failTimes[0] < now - 10 * 60000) failTimes.shift();
    if (failTimes.length >= 8 && now - lastFailAlert > 60 * 60000) {          // many wrong passcodes: someone may be guessing
      lastFailAlert = now;
      push.sendAll('OPS Manager: many wrong passcodes', `${failTimes.length} wrong passcodes in the last 10 minutes (last from ${e.ip || '?'}).`, '/admin/').catch(alertFailed);
    }
  }
  return e;
}
async function listLogins() {
  if (loginStore !== 'denied' && firebaseToken.isConfigured() && server().configured()) {
    try {
      const v = await server().get('opsAdmin/logins', '&orderBy="$key"&limitToLast=200');
      return { source: 'database', logins: Object.values(v || {}).sort((a, b) => b.at - a.at) };
    } catch (err) { loginStore = err.status === 401 || err.status === 403 ? 'denied' : 'error'; }
  }
  return { source: 'memory', logins: logins.slice().reverse() };
}

// ── who may use the database (opsAccess): written by the server, checked by the rules ──
let access = { state: 'not yet', at: 0, count: 0 }, lastMap = null;
async function syncAccess(map) {
  lastMap = map;
  if (!firebaseToken.isConfigured() || !server().configured()) { access = { state: 'off', at: Date.now(), count: 0 }; return access; }
  try { await server().put('opsAccess', map); access = { state: 'ok', at: Date.now(), count: Object.keys(map).length }; }
  catch (e) { access = { state: e.status === 401 || e.status === 403 ? 'denied' : 'error', at: Date.now(), count: 0, msg: e.message }; }
  return access;
}

// The last health run, kept for the menu's red dot (running every check on every page load would be slow).
let lastHealth = null;

// After an alert went out (not skipped as a repeat), Claude explains it under the alert in Discord (when both are set up).
async function explainInDiscord(entry, sent, { aiMod = ai, dc = discord } = {}) {
  if (!sent || sent.skipped || !dc.configured() || !aiMod.configured()) return null;
  const r = await aiMod.explain(entry);
  if (!r.text) {
    // never silent (Wilsent, 6 Dec 2026: "why claude no input"): say in the channel why there is no explanation
    const why = r.skipped === 'daily limit' ? 'the daily limit of explanations is used up (AI_DAILY_LIMIT in Railway); it starts again tomorrow'
      : r.error ? 'the Anthropic API answered: ' + String(r.error).slice(0, 160) + '. Self-check → Claude explanations → Test Claude'
      : 'it was skipped (' + (r.skipped || 'no answer') + ')';
    await dc.send('Claude: no explanation this time', 'Claude could not explain this error: ' + why + '.', '/admin/').catch(alertFailed);
    if (r.error) record({ kind: 'quiet', msg: 'Claude could not explain an error', stack: String(r.error).slice(0, 300), page: '/admin/', user: 'server' });
    return null;
  }
  await dc.send('Claude: about this error', r.text + '\n\n_(' + String(entry.msg).slice(0, 80) + ')_', '/admin/');
  return r.text;
}
async function runHealth(opts) { const checks = await health(opts); lastHealth = { at: Date.now(), checks }; return lastHealth; }

// Background health watch (5 Dec 2026): the checks also run every 30 min on their own, and a check that turns red (fail)
// sends one notification to the admin's phone. It sends again only after that check was fine in between.
let lastFails = new Set();
async function watchHealth(opts, run = runHealth, send = (t, b, u) => push.sendAll(t, b, u)) {
  try {
    const h = await run(opts);
    const fails = h.checks.filter(c => c.status === 'fail');
    const fresh = fails.filter(c => !lastFails.has(c.name));
    lastFails = new Set(fails.map(c => c.name));
    if (fresh.length) {
      const title = 'OPS Manager: ' + (fresh.length === 1 ? fresh[0].name + ' failing' : fresh.length + ' checks failing');
      await send(title, fresh.map(c => c.name + ': ' + c.detail).join(' · ').slice(0, 300), '/admin/').catch(alertFailed);
    }
    return fresh.map(c => c.name);
  } catch (e) { console.error('[HEALTH] background check failed:', e.message); return []; }
}
function startHealthWatch(opts, everyMin = 30) {
  const t = setTimeout(() => watchHealth(opts), 2 * 60000); if (t.unref) t.unref();
  const i = setInterval(() => watchHealth(opts), everyMin * 60000); if (i.unref) i.unref();
}

const { makePush } = require('./push');
const discord = require('./discord');
const ai = require('./ai-triage');
const push = makePush({ db: () => (firebaseToken.isConfigured() ? server() : null), also: (t, b, u) => discord.send(t, b, u) });

function mount(app, { requireAuth, users = [], watcherStatus } = {}) {
  const errLimiter = rateLimit({ windowMs: 60 * 1000, max: 30, message: { error: 'Too many error reports' } });
  const requireAdmin = (req, res, next) => (isAdmin(req.user && req.user.name) ? next() : res.status(403).json({ error: 'Admins only' }));
  app.post('/api/errors', errLimiter, requireAuth, async (req, res) => {
    const entry = await record(req.body, req.user);
    res.status(204).end();
    // a new error that needs a look: a notification to the admin's phone(s)
    // a new error that needs a look, or a quiet one that lost data or keeps coming back
    const why = shouldAlert(entry);
    if (why) {
      const shown = why === 'new' ? entry : { ...entry, msg: (why === 'repeating' ? `Keeps failing (${REPEAT_N}× in an hour): ` : 'Data not saved: ') + entry.msg };
      push.notifyError(shown).then(r => explainInDiscord(shown, r)).catch(alertFailed);
    }
  });
  // phone notifications (admin only): the public key, turn on / off for a device, and a test
  app.get('/api/admin/push', requireAuth, requireAdmin, async (req, res) => {
    try { res.json({ publicKey: await push.publicKey(), ...(await push.info()) }); } catch (e) { res.status(500).json({ error: e.message }); }
  });
  app.post('/api/admin/push/subscribe', requireAuth, requireAdmin, async (req, res) => {
    try { await push.subscribe(req.body && req.body.subscription, req.user && req.user.name, req.get('user-agent')); res.json(await push.info()); }
    catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.post('/api/admin/push/unsubscribe', requireAuth, requireAdmin, async (req, res) => {
    try { await push.unsubscribe(req.body && req.body.endpoint); res.json(await push.info()); } catch (e) { res.status(400).json({ error: e.message }); }
  });
  app.post('/api/admin/push/test', requireAuth, requireAdmin, async (req, res) => {
    try { res.json(await push.sendAll('OPS Manager: test', 'Notifications work on this device.', '/admin/')); } catch (e) { res.status(500).json({ error: e.message }); }
  });
  const aiLimiter = rateLimit({ windowMs: 60 * 1000, max: 5, message: { error: 'Too many tests, wait a minute' } });
  app.post('/api/admin/manpower/test', aiLimiter, requireAuth, requireAdmin, async (req, res) => { res.json(await require('./manpower').sendTest()); });
  app.post('/api/admin/ai/test', aiLimiter, requireAuth, requireAdmin, async (req, res) => { res.json(await ai.ping()); });
  app.get('/api/admin/logins', requireAuth, requireAdmin, async (req, res) => { res.json(await listLogins()); });
  app.get('/api/admin/errors', requireAuth, requireAdmin, async (req, res) => {
    const l = await list();
    res.json({ ...l, errors: l.errors.map(e => ({ ...e, prio: priority(e) })) });
  });
  // for the red dot on the menu: failed checks (from a run at most 15 min old) and the newest error needing a look
  app.get('/api/admin/status', requireAuth, requireAdmin, async (req, res) => {
    try {
      const h = lastHealth && Date.now() - lastHealth.at < 15 * 60000 ? lastHealth : await runHealth({ users, watcherStatus });
      const { errors } = await list();
      const high = errors.filter(e => priority(e) === 'high');
      res.json({ at: h.at, fails: h.checks.filter(c => c.status === 'fail').map(c => c.name), highLast: high.reduce((m, e) => Math.max(m, e.last || e.at || 0), 0) });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });
  app.delete('/api/admin/errors', requireAuth, requireAdmin, async (req, res) => { await clearAll(); res.json({ ok: true }); });
  app.get('/api/admin/health', requireAuth, requireAdmin, async (req, res) => {
    try { res.json(await runHealth({ users, watcherStatus })); }
    catch (e) { res.status(500).json({ error: e.message }); }
  });
}

module.exports = { shouldAlert, explainInDiscord, watchHealth, startHealthWatch, mount, isAdmin, record, list, clearAll, health, priority, nextMonthCheck, noteLogin, listLogins, syncAccess, _clean: clean, _shortIp: shortIp, _push: () => push };
