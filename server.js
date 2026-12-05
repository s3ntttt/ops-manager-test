/**
 * OPS MANAGER, Express Backend
 * Shift C · Batik Air KUL
 *
 * Run:  node server.js
 * Dev:  npm run dev   (requires nodemon)
 */

require('dotenv').config();
const express    = require('express');
const rateLimit  = require('express-rate-limit');
const jwt        = require('jsonwebtoken');
const path       = require('path');
const crypto     = require('crypto');
const { createFirebaseToken } = require('./lib/firebase-token');
const admin = require('./lib/admin');
const security = require('./lib/security');

const app  = express();
const PORT = process.env.PORT || 3000;
const TOKEN_TTL = '12h'; // each renewal restarts this clock

// ─── Middleware ───────────────────────────────────────────────────────────────

// Trust Railway's proxy so express-rate-limit can read the real client IP
// from X-Forwarded-For (required on all Railway/Heroku/Render deployments)
app.set('trust proxy', 1);

// No CORS middleware needed: the frontend is served by this same server (same origin).
app.use(security.headers());   // protective headers on every response (see lib/security.js)
app.use(express.json({ type: ['application/json', 'application/csp-report', 'application/reports+json'] }));

// Serve the frontend from the "public" subfolder (index.html lives there)
app.use(express.static(path.join(__dirname, 'public')));

// Rate limiter, protects auth endpoint from brute-force
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,                   // max 20 FAILED attempts per window
  skipSuccessfulRequests: true, // successful logins / token renewals don't count against the limit
  message: { error: 'Too many attempts, please try again later.' }
});

// Rate limiter, protects Google Sheets API quota
const sheetsLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,  // 1 minute window
  max: 30,                   // max 30 fetches per minute per IP
  message: { error: 'Too many sheet requests, please slow down.' }
});

// ─── Auth middleware ──────────────────────────────────────────────────────────
function requireAuth(req, res, next) {
  const header = req.headers['authorization'] || '';
  const token  = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing token' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  // The passcode list is checked on every request: a removed person is out at once, a changed mode applies at once.
  const cur = currentUser(req.user && req.user.name);
  if (!cur) return res.status(401).json({ error: 'This login has been removed.' });
  req.user = { ...req.user, mode: cur.mode, admin: admin.isAdmin(cur.name) || undefined };
  next();
}

// ─── Users / passcodes ────────────────────────────────────────────────────────
// USER_CODES (Railway variable) lists one passcode per person:
//     NAME:CODE:MODE ; NAME:CODE:MODE ; ...        (separate with ";" or new lines)
//     e.g.  WILSENT:abc123:edit;AMIR:xyz789:view
// MODE is "edit" (default) or "view" (can look but not change anything).
// The old single ACCESS_CODE still works as a shared "Team" login (edit) if it is set.
function loadUsers() {
  const users = [];
  const raw = process.env.USER_CODES || '';
  raw.split(/[;\n]+/).map(s => s.trim()).filter(Boolean).forEach(entry => {
    const [name, code, mode] = entry.split(':').map(s => (s || '').trim());
    if (!name || !code) { console.warn(`USER_CODES: skipped malformed entry "${entry}" (expected NAME:CODE:MODE)`); return; }
    users.push({ name: name.toUpperCase(), code: code.toUpperCase(), mode: (mode || 'edit').toLowerCase() === 'view' ? 'view' : 'edit' });
  });
  const legacy = (process.env.ACCESS_CODE || '').trim().toUpperCase();
  if (legacy) users.push({ name: 'TEAM', code: legacy, mode: 'edit' });
  const seen = new Set();
  users.forEach(u => { if (seen.has(u.code)) console.warn(`USER_CODES: duplicate passcode for ${u.name} — the first user with that code wins`); seen.add(u.code); });
  return users;
}
const USERS = loadUsers();
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const currentUser = name => USERS.find(u => u.name === String(name || '')) || null;
function findUser(code) {
  const given = sha((code || '').trim().toUpperCase());
  let found = null;
  for (const u of USERS) {            // check every user so timing does not reveal which code was close
    if (crypto.timingSafeEqual(given, sha(u.code)) && !found) found = u;
  }
  return found;
}
// Firebase sign-in token carrying the person's mode, so the database rules can allow writes for "edit" logins only.
const fbTokenFor = user => createFirebaseToken(security.fbUid(user.name), { mode: user.mode, name: user.name, ...(admin.isAdmin(user.name) ? { admin: true } : {}) });   // admin: only the admin may write the Config list (database rules)
const signFor = user => jwt.sign({ role: 'ops', name: user.name, mode: user.mode, ...(admin.isAdmin(user.name) ? { admin: true } : {}) }, process.env.JWT_SECRET, { expiresIn: TOKEN_TTL });
const publicUser = user => ({ name: user.name, mode: user.mode, ...(admin.isAdmin(user.name) ? { admin: true } : {}) });

// ─── Routes ───────────────────────────────────────────────────────────────────

/**
 * POST /api/auth
 * Body: { code: "SHIFTC2026" }
 * Returns a short-lived JWT plus the Firebase config (safe to send once authenticated)
 */
app.post('/api/auth', authLimiter, (req, res) => {
  const { code, token: existingToken } = req.body || {};

  const firebaseConfig = {
    apiKey:      process.env.FIREBASE_API_KEY,
    authDomain:  process.env.FIREBASE_AUTH_DOMAIN,
    databaseURL: process.env.FIREBASE_DATABASE_URL,
    projectId:   process.env.FIREBASE_PROJECT_ID
  };

  // Session renewal: a still-valid JWT is exchanged for a FRESH 12h token (same person, same mode),
  // so people who keep the app open (e.g. a full night shift) are never logged out mid-use.
  if (existingToken) {
    try {
      const old = jwt.verify(existingToken, process.env.JWT_SECRET);
      const user = currentUser(old.name || 'TEAM');       // still in USER_CODES? (removed: out; mode changed: the new mode)
      if (!user) return res.status(401).json({ error: 'This login has been removed. Ask the admin for a passcode.' });
      return res.json({ token: signFor(user), firebaseConfig, firebaseToken: fbTokenFor(user), user: publicUser(user) });
    } catch {
      return res.status(401).json({ error: 'Session expired. Please log in again.' });
    }
  }

  // Fresh login, validate the passcode
  if (!USERS.length) {
    console.error('No passcodes configured: set USER_CODES (or ACCESS_CODE) in the environment variables!');
    return res.status(500).json({ error: 'Server misconfiguration: no passcodes set.' });
  }
  const user = findUser(code);
  admin.noteLogin({ ok: !!user, name: user && user.name, mode: user && user.mode, ip: req.ip, ua: req.get('user-agent') });
  if (!user) return res.status(401).json({ error: 'Incorrect access code.' });
  console.log(`Login: ${user.name} (${user.mode})`);

  // Return the Firebase config so the browser can initialise the SDK
  // Safe: config is only handed out after the correct access code is provided
  res.json({ token: signFor(user), firebaseConfig, firebaseToken: fbTokenFor(user), user: publicUser(user) });
});

/**
 * GET /api/sheets?sid=SHEET_ID&tab=TAB_NAME&range=RANGE
 * Proxies Google Sheets API, the API key stays on the server
 */
let _sheetsDb = null;
const sheetAllow = require('./lib/sheet-allow').createSheetAllow({
  isConfigured: () => require('./lib/firebase-token').isConfigured() && !!(process.env.FIREBASE_API_KEY && process.env.FIREBASE_DATABASE_URL),
  fetchConfigs: () => (_sheetsDb = _sheetsDb || require('./lib/fbrest').makeClient('ops-sheets', { mode: 'view', name: 'SERVER' })).get('settings/sheetConfigs'),
});
app.get('/api/sheets', sheetsLimiter, requireAuth, async (req, res) => {
  const { sid, tab, range } = req.query;
  if (!sid || !tab) return res.status(400).json({ error: 'Missing sid or tab' });
  const allow = await sheetAllow.isAllowed(sid, req.user);
  if (!allow.ok) return res.status(allow.why === 'bad' ? 400 : 403).json({ error: allow.why === 'bad' ? 'That is not a Google sheet ID' : 'This sheet is not in the CONFIG list. Ask the admin to add it.' });

  const encodedRange = encodeURIComponent(tab + (range ? `!${range}` : ''));
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${sid}/values/${encodedRange}?key=${process.env.GOOGLE_SHEETS_API_KEY}`;

  try {
    const upstream = await fetch(url);
    const data     = await upstream.json();
    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: data.error?.message || 'Sheets API error' });
    }
    res.json(data);
  } catch (err) {
    console.error('Sheets proxy error:', err);
    res.status(502).json({ error: 'Failed to reach Google Sheets API' });
  }
});

/**
 * GET /api/health
 * Quick health check
 */
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// Self-check for the admin (ADMIN_USERS): error reports from every page + health checks. See lib/admin.js.
admin.mount(app, { requireAuth, users: USERS, watcherStatus: () => require('./lib/watcher').getStatus() });

// What the Content-Security-Policy (report-only for now) would have blocked: kept with the Self-check errors
const cspLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, message: { error: 'Too many reports' } });
app.post('/api/csp', cspLimiter, (req, res) => {
  const c = security.cspLine(req.body);
  admin.record({ kind: 'csp', msg: c.msg, page: c.page, ua: req.get('user-agent') }, { name: '(browser)', mode: '' }).catch(e => console.error('[CSP] report not kept:', e.message));
  res.status(204).end();
});

// Fallback, serve index.html for any unknown route (SPA behaviour)
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ─── Global error handler ────────────────────────────────────────────────────
// Catches any unexpected Express error not handled by individual routes.
// Returns clean JSON instead of a raw HTML crash page.
app.use((err, req, res, next) => {
  console.error('Unhandled Express error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// ─── Process-level crash guard ────────────────────────────────────────────────
// Keeps the server alive and logs clearly if something unexpected happens
// outside of Express (unhandled async errors or uncaught exceptions).
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception — server staying alive:', err);
});

// ─── Start ────────────────────────────────────────────────────────────────────
if (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'change_this_to_a_long_random_string_before_deploying') {
  console.error('FATAL: JWT_SECRET is missing or still the default value. Set a long random JWT_SECRET and restart.');
  process.exit(1);
}

app.listen(PORT, () => {
  console.log(`\n  OPS MANAGER server running`);
  console.log(`  → http://localhost:${PORT}`);
  require('./lib/watcher').start();
  setTimeout(() => admin.syncAccess(security.accessMap(USERS, admin.isAdmin)), 3000);        // who may use the database (opsAccess)
  setInterval(() => admin.syncAccess(security.accessMap(USERS, admin.isAdmin)), 30 * 60 * 1000);
  require('./lib/plot-photos').start();
  admin.startHealthWatch({ users: USERS, watcherStatus: () => require('./lib/watcher').getStatus() });   // a check that turns red notifies the admin's phone   // Plot Board photos are deleted when their shift ends
  console.log('');
});
