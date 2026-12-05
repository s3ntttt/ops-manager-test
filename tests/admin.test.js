// Self-check: only the admin (ADMIN_USERS, default WILSENT) sees the errors and health checks; any login can report errors.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const PORT = 3800 + Math.floor(Math.random() * 500);
let proc;
const url = p => `http://localhost:${PORT}${p}`;
const login = async code => (await (await fetch(url('/api/auth'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })).json()).token;
const call = (method, p, token, body) => fetch(url(p), { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });

test.before(async () => {
  proc = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, PORT, JWT_SECRET: 'admin-test-secret', USER_CODES: 'WILSENT:aaa:edit;AMIR:bbb:view;ZUL:ccc:edit',
      WATCH_DISABLED: '1', FIREBASE_SERVICE_ACCOUNT: '', FIREBASE_API_KEY: '', FIREBASE_DATABASE_URL: '', ADMIN_USERS: '' },
  });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(url('/api/health'))).ok) return; } catch {} await new Promise(r => setTimeout(r, 100)); }
  throw new Error('server did not start');
});
test.after(() => proc && proc.kill());

test('admin pages: no login → 401, any other login (even edit) → 403, WILSENT → allowed', async () => {
  const [w, a, z] = [await login('aaa'), await login('bbb'), await login('ccc')];
  for (const p of ['/api/admin/errors', '/api/admin/health', '/api/admin/status', '/api/admin/push']) {
    assert.equal((await call('GET', p)).status, 401, p);
    assert.equal((await call('GET', p, a)).status, 403, p + ' view login');
    assert.equal((await call('GET', p, z)).status, 403, p + ' edit login');
  }
  assert.equal((await call('DELETE', '/api/admin/errors', z)).status, 403);
  assert.equal((await call('GET', '/api/admin/errors', w)).status, 200);
});

test('errors: any login can report; the admin sees who/where/what; the same error is counted, not repeated; fields are cut short', async () => {
  const [w, a] = [await login('aaa'), await login('bbb')];
  assert.equal((await call('POST', '/api/errors', null, { msg: 'x' })).status, 401, 'no login: not accepted');
  assert.equal((await call('POST', '/api/errors', a, { kind: 'error', msg: 'S.fgs is undefined', page: '/', src: '/js/05c-summary.js', line: 12, ua: 'iPhone', stack: 'x'.repeat(5000) })).status, 204);
  await call('POST', '/api/errors', a, { kind: 'error', msg: 'S.fgs is undefined', page: '/' });
  await call('POST', '/api/errors', w, { kind: 'notice', msg: 'Save failed: PERMISSION_DENIED', page: '/kul/' });
  const d = await (await call('GET', '/api/admin/errors', w)).json();
  assert.equal(d.source, 'memory', 'no database configured in this test');
  const fgs = d.errors.find(e => e.msg === 'S.fgs is undefined');
  assert.equal(fgs.user, 'AMIR'); assert.equal(fgs.mode, 'view'); assert.equal(fgs.page, '/'); assert.equal(fgs.line, 12);
  assert.equal(fgs.count, 2, 'counted twice, stored once');
  assert.equal(fgs.stack.length, 2000);
  assert.equal(d.errors.filter(e => e.msg === 'S.fgs is undefined').length, 1);
  assert.ok(d.errors.some(e => e.kind === 'notice' && e.page === '/kul/'));
  assert.equal((await call('DELETE', '/api/admin/errors', w)).status, 200);
  assert.equal((await (await call('GET', '/api/admin/errors', w)).json()).errors.length, 0);
});

test('health: a list of named checks; says what is missing in plain words', async () => {
  const w = await login('aaa');
  const d = await (await call('GET', '/api/admin/health', w)).json();
  const by = Object.fromEntries(d.checks.map(c => [c.name, c]));
  for (const n of ['Server', 'Logins', 'Firebase key (FIREBASE_SERVICE_ACCOUNT)', 'Google Sheets key', 'Database', 'Sheet watcher', 'Errors in the last 24 h']) assert.ok(by[n], 'missing check ' + n);
  assert.equal(by['Firebase key (FIREBASE_SERVICE_ACCOUNT)'].status, 'fail');
  assert.match(by.Logins.detail, /3 passcode\(s\): 2 edit, 1 view · admin: WILSENT/);
  assert.ok(d.checks.every(c => ['ok', 'warn', 'fail', 'info'].includes(c.status)));
});

test('ADMIN_USERS chooses the admins (case-insensitive); default WILSENT', () => {
  const { isAdmin } = require('../lib/admin');
  const old = process.env.ADMIN_USERS;
  delete process.env.ADMIN_USERS; assert.equal(isAdmin('wilsent'), true); assert.equal(isAdmin('AMIR'), false); assert.equal(isAdmin(''), false);
  process.env.ADMIN_USERS = 'wilsent, Amir'; assert.equal(isAdmin('AMIR'), true);
  if (old === undefined) delete process.env.ADMIN_USERS; else process.env.ADMIN_USERS = old;
});

test('database rules: only the server can read or write opsAdmin', () => {
  const rules = JSON.parse(read('FIREBASE_SECURITY.md').match(/```json\n([\s\S]*?)```/)[1]);
  assert.deepEqual(rules.rules.opsAdmin, { '.read': 'auth.token.server == true', '.write': 'auth.token.server == true' });
  assert.match(read('lib/admin.js'), /makeClient\('ops-server', \{ mode: 'edit', name: 'SERVER', server: true \}\)/);
  assert.doesNotMatch(read('server.js'), /server: true/, 'browser logins never get the server claim');
});

// ── the catcher in each page ──
function runCatcher({ token = 'T', ua = 'test' } = {}) {
  const listeners = {}, posts = [], timers = [];
  const store = token ? { ops_token: token } : {};
  const win = { location: { pathname: '/kul/', href: 'https://x/kul/?a#b' }, navigator: { userAgent: ua },
    sessionStorage: { getItem: k => (k in store ? store[k] : null) },
    addEventListener: (t, fn) => { listeners[t] = fn; },
    fetch: (u, o) => { posts.push({ u, auth: o.headers.Authorization, body: JSON.parse(o.body) }); return Promise.resolve({}); },
    console: { error() {} } };
  vm.runInContext(read('public/shared/errlog.js'), vm.createContext({ window: win, document: {}, setInterval: fn => timers.push(fn), JSON, Date, Error }));
  return { win, listeners, posts, timers, store };
}

test('catcher: script errors, failed files, promises, console.error and red notices are sent with the login', () => {
  const c = runCatcher();
  c.listeners.error({ message: 'boom', filename: '/kul/kul-board.js', lineno: 5, colno: 2, error: { stack: 'at x' }, target: c.win });
  c.listeners.error({ target: { src: '/kul/vendor/pdf.min.js' } });
  c.listeners.unhandledrejection({ reason: { message: 'PERMISSION_DENIED', stack: 's' } });
  c.win.console.error('fbSave:', { code: 'x' });
  c.win.showToast = () => 'shown'; c.listeners.load();
  assert.equal(c.win.showToast('Save failed: x', 'err'), 'shown'); c.win.showToast('Saved', 'ok');
  assert.deepEqual(c.posts.map(p => [p.u, p.auth, p.body.kind, p.body.msg]), [
    ['/api/errors', 'Bearer T', 'error', 'boom'], ['/api/errors', 'Bearer T', 'load', 'Could not load /kul/vendor/pdf.min.js'],
    ['/api/errors', 'Bearer T', 'promise', 'PERMISSION_DENIED'], ['/api/errors', 'Bearer T', 'console', 'fbSave: {"code":"x"}'],
    ['/api/errors', 'Bearer T', 'notice', 'Save failed: x']]);
  assert.equal(c.posts[0].body.page, '/kul/'); assert.equal(c.posts[0].body.line, 5); assert.equal(c.posts[0].body.url, 'https://x/kul/?a');
});

test('catcher: the same error once a minute, at most 25 a visit, and it waits for a login', () => {
  const c = runCatcher();
  for (let i = 0; i < 3; i++) c.listeners.error({ message: 'same', target: c.win });
  assert.equal(c.posts.length, 1);
  for (let i = 0; i < 40; i++) c.listeners.error({ message: 'e' + i, target: c.win });
  assert.equal(c.posts.length, 25);
  const n = runCatcher({ token: '' });
  n.listeners.error({ message: 'before login', target: n.win });
  assert.equal(n.posts.length, 0);
  n.store.ops_token = 'LATER'; n.timers[0]();
  assert.deepEqual(n.posts.map(p => [p.auth, p.body.msg]), [['Bearer LATER', 'before login']]);
});

test('catcher is the first script on every page; the KUL and Plot Board warning banners report too', () => {
  for (const p of ['public/index.html', 'public/kul/index.html', 'public/board/index.html', 'public/admin/index.html']) {
    const h = read(p), i = h.indexOf('<script');
    assert.equal(h.indexOf('<script src="/shared/errlog.js"></script>'), i, p);
    assert.ok(i < h.indexOf('</head>'), p);
  }
  for (const p of ['public/kul/kul-host.js', 'public/board/board-host.js']) assert.match(read(p), /if \(bad && window\.opsReportError\) window\.opsReportError\(msg, "banner"\);/);
});

test('menu: SELF-CHECK only for an admin login; the page shows server data only, with textContent', () => {
  const js = read('public/shared/side-menu.js');
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '');
  const run = (token, pathname = '/') => {
    const byId = {}, mk = () => { const el = { style: {}, attrs: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, setAttribute(k, v) { el.attrs[k] = v; }, appendChild(c) { return c; } };
      let h = ''; Object.defineProperty(el, 'innerHTML', { get: () => h, set: v => { h = v; } }); return el; };
    const body = mk(); body.appendChild = c => { if (c.id) byId[c.id] = c; return c; };
    const document = { body, documentElement: mk(), createElement: mk, getElementById: id => byId[id] || null, addEventListener() {} };
    const win = { document, location: { pathname }, localStorage: { getItem: () => null, setItem() {} }, atob: s => Buffer.from(s, 'base64').toString('binary'),
      sessionStorage: { getItem: k => (k === 'ops_token' && token ? token : null) } };
    vm.runInContext(js, vm.createContext({ window: win, document, escape, decodeURIComponent, JSON }));
    return byId['side-menu'].innerHTML;
  };
  assert.match(run('h.' + b64({ name: 'WILSENT', admin: true }) + '.s'), /href="\/admin\/"[^>]*>🛠 SELF-CHECK</);
  assert.doesNotMatch(run('h.' + b64({ name: 'AMIR', mode: 'edit' }) + '.s'), /SELF-CHECK/);
  assert.doesNotMatch(run(null), /SELF-CHECK/);
  assert.doesNotMatch(run('h.' + b64({ name: 'WILSENT', admin: true }) + '.s', '/admin/'), /TOUR THIS PAGE/);
  assert.match(run('h.' + b64({ name: 'WILSENT', admin: true }) + '.s'), /opsMenuConfig\(\)[^>]*>⚙ CONFIG</, 'admin sees CONFIG');
  assert.doesNotMatch(run('h.' + b64({ name: 'ZUL', mode: 'edit' }) + '.s'), /CONFIG/, 'an edit login does not');
  const page = read('public/admin/admin.js');
  assert.doesNotMatch(page, /innerHTML/, 'error text from browsers is never put in as HTML');
  assert.match(page, /\/api\/admin\/health/); assert.match(page, /\/api\/admin\/errors/);
});

test('CONFIG: only the admin can open it in the app (menu, #config link and the roster error screen)', () => {
  const { loadApp } = require('./helpers');
  const app = loadApp({});
  const cls = new Set();
  Object.assign(app.els, { 'cfg-sid': { value: '' }, 'cfg-tab': { value: '' }, 'cfg-ov': { classList: { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c) } } });
  app.run('renderSheetConfigs = () => {}');
  const opened = () => cls.has('show');
  app.run("applyUser({name:'ZUL',mode:'edit'}); __toasts=[]; showToast=(m)=>__toasts.push(m); openSettings()");
  assert.equal(opened(), false);
  assert.match(app.run('__toasts[0]'), /Only the admin can change the CONFIG/);
  app.run("applyUser({name:'WILSENT',mode:'edit',admin:true}); openSettings()");
  assert.equal(opened(), true);
  const err = read('public/js/06-actions-modals.js');
  assert.match(err, /\$\{isAdminUser\(\)\?'<button class="btn btn-ghost" onclick="openSettings\(\)">⚙ OPEN CONFIG<\/button>':'[^']*ask the admin/);
});


test('menu: logging in AFTER the page loaded shows the admin items as soon as the menu opens (no refresh); logging out hides them', () => {
  const js = read('public/shared/side-menu.js');
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '');
  const byId = {}, store = {};
  const mk = () => { const cls = new Set(), el = { style: {}, attrs: {}, classList: { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c), toggle() {} }, setAttribute(k, v) { el.attrs[k] = v; }, appendChild(c) { return c; } };
    let h = ''; Object.defineProperty(el, 'innerHTML', { get: () => h, set: v => { h = v; for (const m of String(v).matchAll(/id="([^"]+)"/g)) byId[m[1]] = byId[m[1]] || { style: {} }; } }); return el; };
  const body = mk(); body.appendChild = c => { if (c.id) byId[c.id] = c; return c; };
  const document = { body, documentElement: mk(), createElement: mk, getElementById: id => byId[id] || null, addEventListener() {} };
  const win = { document, location: { pathname: '/' }, localStorage: { getItem: () => null, setItem() {} }, atob: s => Buffer.from(s, 'base64').toString('binary'),
    sessionStorage: { getItem: k => (k in store ? store[k] : null) } };
  vm.runInContext(js, vm.createContext({ window: win, document, escape, decodeURIComponent, JSON }));
  const menu = () => byId['side-menu'].innerHTML;
  assert.doesNotMatch(menu(), /SELF-CHECK/, 'login screen: no admin items');
  store.ops_token = 'h.' + b64({ name: 'WILSENT', admin: true }) + '.s';     // logs in on the same page
  win.toggleMenu();
  assert.match(menu(), /🛠 SELF-CHECK/); assert.match(menu(), /⚙ CONFIG/);
  win.closeMenu(); delete store.ops_token;                                     // logs out
  win.opsMenuRefresh();
  assert.doesNotMatch(menu(), /SELF-CHECK|CONFIG/);
  assert.match(read('public/js/01-core-auth-sync.js'), /window\.opsMenuRefresh==='function'\) window\.opsMenuRefresh\(\);/, 'the roster page redraws it after login');
});

test('no page uses class or id names that ad blockers hide (ad-..., adXyz): the Self-check page was blank on a PC with a blocker', () => {
  const fs = require('fs'), path = require('path');
  const bad = [];
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'vendor') walk(p); return; }
    if (!/\.(html|css|js)$/.test(e.name)) return;
    const s = fs.readFileSync(p, 'utf8');
    for (const m of s.matchAll(/(?:class(?:Name)?\s*=\s*["'][^"']*\b|id\s*=\s*["']|getElementById\(\s*["']|\$\(\s*["']|[.#])(ad(?:-[a-z]|[A-Z])[\w-]*)/g)) bad.push(path.relative(process.cwd(), p) + ': ' + m[1]);
  });
  walk(path.join(__dirname, '..', 'public'));
  assert.deepEqual(bad, []);
});

test('Self-check: iPhone Safari dropping its database connection while asleep is low priority, not "needs a look"', () => {
  const { priority } = require('../lib/admin');
  assert.equal(priority({ kind: 'promise', msg: 'Attempt to get records from database without an in-progress transaction' }), 'low');
  assert.equal(priority({ kind: 'error', msg: 'Connection to Indexed Database server lost. Refresh the page to try again' }), 'low');
  assert.equal(priority({ kind: 'promise', msg: 'Something else broke' }), 'high');
});

test('every page keeps the Firebase sign-in in memory (NONE): no IndexedDB for iPhone Safari to break', () => {
  assert.match(read('public/js/01-core-auth-sync.js'), /fbAuth\.setPersistence\(firebase\.auth\.Auth\.Persistence\.NONE\)/);
  for (const f of ['public/kul/kul-host.js', 'public/board/board-host.js']) {
    const s = read(f);
    assert.match(s, /a\.setPersistence\(P\.NONE\)/, f);
    assert.ok(s.indexOf('setPersistence') < s.indexOf('signInWithCustomToken(d.firebaseToken)'), f + ': before signing in');
  }
});

test('background health watch: a check that turns red notifies once, again only after it was fine in between', async () => {
  const { watchHealth } = require('../lib/admin');
  const sent = [];
  const send = async (t, b) => { sent.push([t, b]); };
  const runWith = checks => async () => ({ at: Date.now(), checks });
  await watchHealth({}, runWith([{ name: 'Database', status: 'ok', detail: '' }]), send);
  assert.equal(sent.length, 0);
  assert.deepEqual(await watchHealth({}, runWith([{ name: 'Sheet watcher', status: 'fail', detail: 'ERROR: x' }, { name: 'Logins', status: 'warn', detail: '' }]), send), ['Sheet watcher']);
  assert.equal(sent[0][0], 'OPS Manager: Sheet watcher failing');
  assert.match(sent[0][1], /ERROR: x/);
  await watchHealth({}, runWith([{ name: 'Sheet watcher', status: 'fail', detail: 'ERROR: x' }]), send);
  assert.equal(sent.length, 1);                                           // still failing: no second notification
  await watchHealth({}, runWith([{ name: 'Sheet watcher', status: 'ok', detail: '' }]), send);
  await watchHealth({}, runWith([{ name: 'Sheet watcher', status: 'fail', detail: 'again' }]), send);
  assert.equal(sent.length, 2);                                           // fine in between, then red again: notifies
  const orig = console.error; console.error = () => {};
  assert.deepEqual(await watchHealth({}, async () => { throw new Error('boom'); }, send), []);   // never throws
  console.error = orig;
  assert.match(read('server.js'), /admin\.startHealthWatch\(/);
});
