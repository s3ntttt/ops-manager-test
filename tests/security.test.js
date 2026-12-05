// Security upgrade (Dec 2026): protective headers, removed passcodes lose access, login log, CSP reports, database access list.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('node:child_process');
const security = require('../lib/security');
const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

function startServer(userCodes) {
  const port = 5000 + Math.floor(Math.random() * 900);
  const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), JWT_SECRET: 'sec-test-secret', USER_CODES: userCodes, WATCH_DISABLED: '1', FIREBASE_SERVICE_ACCOUNT: '' }, stdio: 'ignore' });
  const base = `http://localhost:${port}`;
  const ready = (async () => {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/api/health')).ok) return; } catch {} await new Promise(r => setTimeout(r, 100)); }
    throw new Error('server did not start');
  })();
  return { base, proc, ready };
}
const auth = (base, body) => fetch(base + '/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const CODES = 'WILSENT:admin12345:edit;AMIR:amir123:edit;LOOK:look123:view';
let S1;
test.before(async () => { S1 = startServer(CODES); await S1.ready; });
test.after(() => S1 && S1.proc.kill());

test('every page gets the protective headers; HTTPS is enforced only behind HTTPS', async () => {
  for (const p of ['/', '/board/', '/api/health']) {
    const r = await fetch(S1.base + p);
    assert.equal(r.headers.get('x-frame-options'), 'DENY', p);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', p);
    assert.equal(r.headers.get('referrer-policy'), 'strict-origin-when-cross-origin', p);
    assert.match(r.headers.get('content-security-policy-report-only') || '', /frame-ancestors 'none'.*report-uri \/api\/csp/, p);
    assert.equal(r.headers.get('content-security-policy'), null, 'report-only for now: nothing is blocked');
    assert.equal(r.headers.get('strict-transport-security'), null, 'plain http in this test');
  }
  const s = await fetch(S1.base + '/', { headers: { 'x-forwarded-proto': 'https' } });
  assert.match(s.headers.get('strict-transport-security') || '', /max-age=\d+/);
});

test('the CSP allows what the pages really load (Firebase, the libraries) and the policy is report-only', () => {
  for (const host of ['https://www.gstatic.com', 'https://cdn.jsdelivr.net', 'https://cdnjs.cloudflare.com', 'wss://*.firebaseio.com', 'https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com'])
    assert.ok(security.CSP.includes(host), host);
});

test('a removed passcode is refused on renewal and on every API call; a mode change applies straight away', async () => {
  const amir = await (await auth(S1.base, { code: 'amir123' })).json();
  assert.equal(amir.user.mode, 'edit');
  const S2 = startServer('WILSENT:admin12345:edit;LOOK:look123:view;AMIR:amir123:view');    // AMIR changed to view
  const S3 = startServer('WILSENT:admin12345:edit;LOOK:look123:view');                       // AMIR removed
  try {
    await S2.ready; await S3.ready;
    const changed = await (await auth(S2.base, { token: amir.token })).json();
    assert.equal(changed.user.mode, 'view');
    const r = await auth(S3.base, { token: amir.token });
    assert.equal(r.status, 401);
    assert.match((await r.json()).error, /removed/);
    const api = await fetch(S3.base + '/api/sheets?sid=x&tab=y', { headers: { Authorization: 'Bearer ' + amir.token } });
    assert.equal(api.status, 401);
  } finally { S2.proc.kill(); S3.proc.kill(); }
});

test('logins are logged (right and wrong) and only the admin can read the log', async () => {
  assert.equal((await auth(S1.base, { code: 'nope-1' })).status, 401);
  const look = await (await auth(S1.base, { code: 'look123' })).json();
  const adm = await (await auth(S1.base, { code: 'admin12345' })).json();
  const l = await (await fetch(S1.base + '/api/admin/logins', { headers: { Authorization: 'Bearer ' + adm.token } })).json();
  assert.ok(l.logins.some(x => !x.ok && x.name === ''), 'wrong passcode logged, no name');
  assert.ok(l.logins.some(x => x.ok && x.name === 'LOOK' && x.mode === 'view'));
  assert.ok(l.logins.every(x => !('code' in x)), 'passcodes are never logged');
  assert.equal((await fetch(S1.base + '/api/admin/logins', { headers: { Authorization: 'Bearer ' + look.token } })).status, 403);
});

test('CSP reports are accepted without a login and show in the Self-check errors', async () => {
  const r = await fetch(S1.base + '/api/csp', { method: 'POST', headers: { 'content-type': 'application/csp-report' },
    body: JSON.stringify({ 'csp-report': { 'document-uri': 'https://x/board/', 'blocked-uri': 'https://evil.example/x.js', 'effective-directive': 'script-src-elem' } }) });
  assert.equal(r.status, 204);
  const adm = await (await auth(S1.base, { code: 'admin12345' })).json();
  const e = await (await fetch(S1.base + '/api/admin/errors', { headers: { Authorization: 'Bearer ' + adm.token } })).json();
  const c = e.errors.find(x => x.kind === 'csp');
  assert.ok(c); assert.match(c.msg, /would block https:\/\/evil\.example\/x\.js \(script-src-elem\)/); assert.equal(c.page, '/board/'); assert.equal(c.prio, 'medium');
});

test('wrong-passcode alert: 8 wrong in 10 minutes sends one phone notification, not one per attempt; IPs are shortened', () => {
  const admin = require('../lib/admin');
  const sent = [];
  admin._push().sendAll = async (t, b) => { sent.push(t); return {}; };
  const t0 = Date.now();
  for (let i = 0; i < 12; i++) admin.noteLogin({ ok: false, ip: '203.0.113.77', now: t0 + i * 1000 });
  assert.equal(sent.length, 1);
  assert.match(sent[0], /many wrong passcodes/);
  assert.equal(admin._shortIp('::ffff:203.0.113.77'), '203.0.113.x');
});

test('database access list: one entry per passcode with its role, the server sign-ins, same ids as the Firebase tokens', () => {
  const m = security.accessMap([{ name: 'WILSENT', mode: 'edit' }, { name: 'NIK NAJMIE', mode: 'edit' }, { name: 'M.AMIR', mode: 'view' }], n => n === 'WILSENT');
  assert.deepEqual(m, { 'sheet-watcher': 'edit', 'ops-server': 'view', 'ops-sheets': 'view', u_WILSENT: 'admin', u_NIK_NAJMIE: 'edit', u_M_AMIR: 'view' });
  for (const k of Object.keys(m)) assert.doesNotMatch(k, /[.#$\[\]\/]/, 'valid database key');
  assert.match(read('server.js'), /createFirebaseToken\(security\.fbUid\(user\.name\)/);
  assert.match(read('lib/watcher.js'), /createFirebaseToken\('sheet-watcher'/);
});

test('rules: every data path checks the access list (and works as before until it exists); only the server touches opsAccess', () => {
  const rules = JSON.parse(read('FIREBASE_SECURITY.md').match(/```json\n([\s\S]*?)\n```/)[1]).rules;
  const all = [];
  const walk = (o, p) => Object.entries(o).forEach(([k, v]) => { if (typeof v === 'object') walk(v, p + '/' + k); else all.push([p + '/' + k, v]); });
  walk(rules, '');
  for (const [p, v] of all) {
    if (typeof v !== 'string' || /opsAdmin|opsAccess/.test(p) || /\.validate$/.test(p)) continue;   // .validate checks the data, not who writes
    assert.match(v, /!root\.child\('opsAccess'\)\.exists\(\) \|\| root\.child\('opsAccess'\)\.child\(auth\.uid\)/, p);
  }
  assert.deepEqual(rules.opsAccess, { '.read': 'auth.token.server == true', '.write': 'auth.token.server == true' });
  assert.match(rules.settings.sheetConfigs['.write'], /val\(\) == 'admin'/);
});

test('Dependabot watches the packages', () => {
  const d = read('.github/dependabot.yml');
  assert.match(d, /package-ecosystem: npm/);
  assert.match(d, /interval: weekly/);
});

test('Self-check retries writing the access list (rules published after the server started)', () => {
  const src = read('lib/admin.js');
  assert.match(src, /if \(access\.state !== 'ok' && lastMap\) await within\(syncAccess\(lastMap\)\)/);
});

test('CSP: Firebase sign-in helpers are allowed (apis.google.com script, <project>.firebaseapp.com frame); nothing else framed', () => {
  const security = require('../lib/security');
  assert.match(security.CSP, /script-src [^;]*https:\/\/apis\.google\.com/);
  assert.match(security.CSP, /frame-src 'self' https:\/\/\*\.firebaseapp\.com https:\/\/\*\.web\.app;/);
  assert.match(security.CSP, /frame-ancestors 'none'/);          // still: no other site may show the app in a frame
});
