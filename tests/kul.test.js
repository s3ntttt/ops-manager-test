const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { loadApp } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

// ── files ──
test('KUL pack is in public/kul and NOT in public/js (the test sandbox loads public/js)', () => {
  for (const f of ['index.html', 'kul.css', 'kul-board.js', 'kul-host.js', 'vendor/pdf.min.js', 'vendor/pdf.worker.min.js', 'vendor/exceljs.min.js'])
    assert.ok(fs.existsSync(path.join(ROOT, 'public/kul', f)), 'missing public/kul/' + f);
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'public/js')).filter(f => /kul/i.test(f)), []);
  assert.equal(loadApp().ctx.KUL_HOST, undefined);
});

test('kul/index.html loads Firebase and kul-host.js BEFORE kul-board.js', () => {
  const h = read('public/kul/index.html');
  const i = n => h.indexOf(n);
  assert.ok(i('firebase-app-compat') > 0 && i('firebase-auth-compat') > 0 && i('firebase-database-compat') > 0);
  assert.ok(i('firebase-database-compat') < i('/kul/kul-host.js') && i('/kul/kul-host.js') < i('/kul/kul-board.js'));
});

test('both pages use the shared side menu (it links to /kul/ in the same tab, so the login session carries over)', () => {
  const js = read('public/shared/side-menu.js');
  const m = js.match(/<a class="side-item[^>]*href="\/kul\/"[^>]*>/);
  assert.ok(m, 'KUL link exists in the shared menu');
  assert.doesNotMatch(m[0], /target=/);
});

// ── kul-host.js: mode and Firebase use ──
const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tokenOf = claims => 'h.' + b64u(claims) + '.s';
const inFuture = () => Math.floor(Date.now() / 1000) + 3600;

function loadHost({ token, fetchImpl, withFirebase } = {}) {
  const calls = { sets: [], removes: [], signIn: [], init: 0, reads: [], queries: [] };
  const store = token === undefined ? {} : { ops_token: token };
  const mkRef = p => ({
    set: v => { calls.sets.push([p, v]); return Promise.resolve(); },
    remove: () => { calls.removes.push(p); return Promise.resolve(); },
    orderByKey() { const q = { p, start: null, end: null };
      return { startAt(a) { q.start = a; return { endAt(b) { q.end = b; return { once: () => { calls.queries.push(q); return Promise.resolve({ val: () => ({
        '2026-12-04_C_NIGHT': { at: 1, staff: { M10001: { n: 'AHMAD', w: 1 }, M10002: { n: 'SITI', w: 0 } } },
        '2026-12-05_D_DAY': { at: 2, staff: { M10002: { n: 'SITI OTHER' }, M10005: { n: 'KAMAL' } } } }) }); } }; } }; } }; },
    once: () => { calls.reads.push(p); return Promise.resolve({ val: () => (p === 'settings/fgs' ? { 0: { reg: '9M-LNA', remark: '' }, 2: { reg: 'lrg', remark: 'x' } } : p === 'settings/nicknames' ? { M10001: 'AMIR' } : p === 'kulBoard/index' ? { '2026-12-03': 1, '2026-12-04': 2 } : p === 'kulBoard/boards/2026-12-04' ? { v: 1 } : null) }); },
  });
  const firebase = withFirebase ? {
    apps: [],
    initializeApp() { calls.init++; this.apps.push({}); },
    auth: () => ({ signInWithCustomToken: t => { calls.signIn.push(t); return Promise.resolve(); } }),
    database: () => ({ ref: mkRef }),
  } : undefined;
  const bar = { style: {}, appendChild() {}, set innerHTML(v) {} };
  const window = {
    sessionStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } },
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    fetch: fetchImpl || (async () => { throw new Error('no network'); }),
    firebase,
  };
  const document = { getElementById: () => bar, createElement: () => ({ style: {}, appendChild() {} }), createTextNode: () => ({}), body: { insertBefore() {}, firstChild: null } };
  const ctx = vm.createContext({ window, document, console, Promise, JSON, Date, Math, Object, decodeURIComponent, String, Error });
  vm.runInContext(read('public/kul/kul-host.js'), ctx, { filename: 'kul-host.js' });
  return { host: window.KUL_HOST, calls, store };
}

test('kul-host: mode stays "view" when the login cannot be read', () => {
  assert.equal(loadHost().host.mode, 'view');                                         // no token
  assert.equal(loadHost({ token: '' }).host.mode, 'view');
  assert.equal(loadHost({ token: 'not-a-token' }).host.mode, 'view');                 // garbage
  assert.equal(loadHost({ token: 'a.%%%.c' }).host.mode, 'view');
  assert.equal(loadHost({ token: tokenOf({ name: 'X' }) }).host.mode, 'view');        // no mode claim
  assert.equal(loadHost({ token: tokenOf({ name: 'X', mode: 'EDIT', exp: inFuture() }) }).host.mode, 'view');   // only exactly "edit"
  assert.equal(loadHost({ token: tokenOf({ name: 'X', mode: 'admin', exp: inFuture() }) }).host.mode, 'view');
  assert.equal(loadHost({ token: tokenOf({ name: 'X', mode: 'edit', exp: 1 }) }).host.mode, 'view');            // expired
  assert.equal(loadHost({ token: tokenOf({ name: 'X', mode: 'view', exp: inFuture() }) }).host.mode, 'view');
});

test('kul-host: a valid edit session gives mode "edit" and the login name', () => {
  const { host } = loadHost({ token: tokenOf({ name: 'WILSENT', mode: 'edit', exp: inFuture() }) });
  assert.equal(host.mode, 'edit');
  assert.equal(host.userName, 'WILSENT');
});

test('kul-host: view login never writes, and reading without a login fails instead of guessing', async () => {
  const v = loadHost({ token: tokenOf({ name: 'AMIR', mode: 'view', exp: inFuture() }), withFirebase: true,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ token: 'new', firebaseConfig: { projectId: 'p' }, firebaseToken: 'fbt', user: { name: 'AMIR', mode: 'view' } }) }) });
  await v.host.saveBoard('2026-12-04', { v: 1 });
  await v.host.saveInputs('2026-12-04', { a: 1 });
  await v.host.forgetInputs('2026-12-04');
  assert.deepEqual(v.calls.sets, []);
  assert.deepEqual(v.calls.removes, []);
  const none = loadHost({ withFirebase: true });
  await assert.rejects(() => none.host.loadBoard('2026-12-04'), /not logged in/);
  assert.equal(none.host.mode, 'view');
});

test('kul-host: edit login signs in with the server token, saves board + date index, lists dates', async () => {
  const e = loadHost({ token: tokenOf({ name: 'WILSENT', mode: 'edit', exp: inFuture() }), withFirebase: true,
    fetchImpl: async (url, opt) => {
      assert.equal(url, '/api/auth');
      assert.ok(JSON.parse(opt.body).token, 'sends the session token for renewal');
      return { ok: true, status: 200, json: async () => ({ token: 'renewed', firebaseConfig: { projectId: 'p' }, firebaseToken: 'fbt', user: { name: 'WILSENT', mode: 'edit' } }) };
    } });
  await e.host.saveBoard('2026-12-04', { v: 1, savedAt: 123 });
  assert.deepEqual(e.calls.signIn, ['fbt']);
  assert.equal(e.calls.init, 1);
  assert.deepEqual(e.calls.sets, [['kulBoard/boards/2026-12-04', { v: 1, savedAt: 123 }], ['kulBoard/index/2026-12-04', 123]]);
  assert.equal(e.store.ops_token, 'renewed');
  assert.deepEqual(await e.host.listBoardDates(), ['2026-12-04', '2026-12-03']);
  assert.deepEqual(await e.host.loadBoard('2026-12-04'), { v: 1 });
});

test('kul-host: if the server says the session expired, the page drops to view', async () => {
  const x = loadHost({ token: tokenOf({ name: 'W', mode: 'edit', exp: inFuture() }), withFirebase: true,
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }) });
  await assert.rejects(() => x.host.loadBoard('2026-12-04'), /session expired/);
  assert.equal(x.host.mode, 'view');
});

test('kul-host: the server can downgrade an edit-looking token to view', async () => {
  const x = loadHost({ token: tokenOf({ name: 'W', mode: 'edit', exp: inFuture() }), withFirebase: true,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ token: 't', firebaseConfig: {}, firebaseToken: 'f', user: { name: 'W', mode: 'view' } }) }) });
  await x.host.loadBoard('2026-12-04');
  assert.equal(x.host.mode, 'view');
  await x.host.saveBoard('2026-12-04', { v: 1 });
  assert.deepEqual(x.calls.sets, []);
});

// ── Firebase rules text ──
test('FIREBASE_SECURITY.md rules: kulBoard readable by any signed-in login, writable by edit only; old rules unchanged', () => {
  const md = read('FIREBASE_SECURITY.md');
  const block = md.match(/```json\n([\s\S]*?)\n```/)[1];
  const rules = JSON.parse(block).rules;
  assert.equal(rules['.read'], false);
  assert.equal(rules['.write'], false);
  for (const k of ['inputs', 'boards', 'index']) {
    assert.ok(rules.kulBoard[k]['.read'].startsWith('auth.token.mode != null'), 'auth.token.mode != null');
    assert.ok(rules.kulBoard[k]['.write'].startsWith("auth.token.mode == 'edit'"), "auth.token.mode == 'edit'");
  }
  for (const k of ['shifts', 'activityLog', 'snapshots']) assert.ok(rules[k]['.write'].startsWith("auth.token.mode == 'edit'"), "auth.token.mode == 'edit'");
  assert.ok(rules.settings.$k['.write'].startsWith("auth.token.mode == 'edit'"), "auth.token.mode == 'edit'");
  assert.ok(rules.presence['.write'].startsWith('auth.token.mode != null'), 'auth.token.mode != null');
});

// ── service worker ──
test('service worker: still skips /api and other origins; cache name bumped for the new /kul/ files', () => {
  const sw = read('public/sw.js');
  assert.match(sw, /startsWith\('\/api\/'\)/);
  assert.match(sw, /url\.origin !== self\.location\.origin/);
  assert.doesNotMatch(sw, /ops-shell-v1/);
});

// ── server: /kul/ is served, /api and the catch-all still work ──
const PORT = 3800 + Math.floor(Math.random() * 300);
let proc;
test.before(async () => {
  proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT, JWT_SECRET: 'kul-test-secret', ACCESS_CODE: 'x1' }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`http://localhost:${PORT}/api/health`)).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});
test.after(() => proc && proc.kill());
const get = p => fetch(`http://localhost:${PORT}${p}`, { redirect: 'follow' });

test('server: /kul/ serves the KUL page, its files, and the catch-all/API are unaffected', async () => {
  const page = await get('/kul/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /KUL Daily Movement/);
  const noSlash = await get('/kul');
  assert.equal(noSlash.status, 200);
  assert.match(await noSlash.text(), /KUL Daily Movement/);
  for (const f of ['/shared/side-menu.js', '/shared/side-menu.css', '/kul/kul-host.js', '/kul/kul-board.js', '/kul/kul.css', '/kul/vendor/pdf.min.js', '/kul/vendor/exceljs.min.js']) assert.equal((await get(f)).status, 200, f);
  assert.match(await (await get('/some/unknown/route')).text(), /OPS MGR/);       // main app catch-all still works
  assert.equal((await get('/api/health')).status, 200);
});

test('kul-board: edit logins come back to the newest saved board; Build says whether it was saved', () => {
  const js = read('public/kul/kul-board.js');
  const start = js.slice(js.indexOf('async function startUp()'));
  assert.match(start, /else if \(dates\.length && !el\.value\)[\s\S]*?el\.dispatchEvent\(new Event\("change"\)\)/);   // edit login: opens newest date
  assert.match(start, /isViewMode\(\)\) \{[\s\S]*?showSavedBoard\(dates\[0\], false\)/);                             // view login unchanged
  assert.match(js, /" Saved for " \+ planDate/);
  assert.match(js, /" NOT saved \("/);
});

// ── EOB names → roster nicknames, matched by staff ID ──
function eobFns() {
  const js = read('public/kul/kul-board.js');
  const cut = (from, to) => { const i = js.indexOf(from); assert.ok(i >= 0, from); const j = js.indexOf(to, i); assert.ok(j > i, to); return js.slice(i, j); };
  const fn = name => { const i = js.indexOf('function ' + name + '('); assert.ok(i >= 0, name); return js.slice(i, js.indexOf('\n}\n', i) + 3); };
  const src = 'const KUL = "KUL";\n' + fn('dateISO') + cut('const EOB_LINE_RE', '/* ---------------- plan date') + fn('mergeEobIntoBoard');
  const ctx = vm.createContext({});
  vm.runInContext(src + '\nthis.parseEobList = parseEobList; this.mergeEobIntoBoard = mergeEobIntoBoard; this.nickIndex = nickIndex; this.kulShortName = kulShortName;', ctx);
  return ctx;
}
const EOB_TEXT = [
  '05 DEC 2026 LNA OD1234 KUL-PEN 0730-0830 M10001 AHMAD BIN ALI LAE B1',
  '05 DEC 2026 LNB OD2001 KUL-BKI 0900-1130 M10002 SITI BINTI OMAR LAE B1',
  '05 DEC 2026 LNC OD3003 KUL-SIN 1000-1100 M10003 ZUL BIN ABU CRS',
  '05 DEC 2026 LND OD4004 KUL-LGK 1200-1300 TBA',
].join('\n');
const boardRows = () => ['OD1234|0730', 'OD2001|0900', 'OD3003|1000', 'OD4004|1200'].map(x => { const [f, t] = x.split('|'); return { depFlt: f, std: t, depDate: { y: 2026, m: 12, d: 5 } }; });

test('EOB: the staff ID at the start of each line is kept, TBA has none', () => {
  const recs = eobFns().parseEobList(EOB_TEXT);
  assert.deepEqual(Array.from(recs, r => r.staffId), ['M10001', 'M10002', 'M10003', null]);
  assert.deepEqual(Array.from(recs, r => r.name), ['AHMAD BIN ALI', 'SITI BINTI OMAR', 'ZUL BIN ABU', 'TBA']);
});

test('EOB: a roster nickname replaces the PDF name by staff ID; no nickname and not on the roster keeps the PDF name and is flagged', () => {
  const f = eobFns(), rows = boardRows();
  const notes = f.mergeEobIntoBoard(rows, f.parseEobList(EOB_TEXT), { M10001: 'AHMAD', M10002_BK: 'SITI BK', M99999: 'NOBODY' });
  assert.deepEqual(rows.map(r => r.eob), ['AHMAD', 'SITI BK', 'ZUL BIN ABU', 'TBA']);
  assert.deepEqual({ ...notes.nicknames }, { loaded: true, available: 3, matched: 2, fromRoster: 0, people: 3, rosterLoaded: false });
  assert.deepEqual(JSON.parse(JSON.stringify(notes.unknown)), [{ id: 'M10003', name: 'ZUL BIN ABU', suggest: 'ZUL', flights: ['OD3003'] }]);
  assert.deepEqual(JSON.parse(JSON.stringify(rows.map(r => r.eobUnknown || null))), [null, null, ['ZUL BIN ABU (M10003)'], null], 'only that row is flagged; TBA never is');
});

test('EOB: no nickname but on the roster → the roster\'s short name; a nickname still wins; only people on neither are flagged', () => {
  const f = eobFns(), rows = boardRows();
  const notes = f.mergeEobIntoBoard(rows, f.parseEobList(EOB_TEXT), { M10001: 'AMAT' }, { M10001: 'AHMAD', M10002: 'SITI' });
  assert.deepEqual(rows.map(r => r.eob), ['AMAT', 'SITI', 'ZUL BIN ABU', 'TBA']);
  assert.equal(notes.nicknames.fromRoster, 1);
  assert.equal(notes.nicknames.rosterLoaded, true);
  assert.deepEqual(Array.from(notes.unknown, u => u.id), ['M10003']);
  // the same person on two flights is listed once, with both flights
  const two = EOB_TEXT + '\n05 DEC 2026 LNE OD5005 KUL-JHB 1400-1500 M10003 ZUL BIN ABU CRS';
  const rows2 = boardRows().concat([{ depFlt: 'OD5005', std: '1400', depDate: { y: 2026, m: 12, d: 5 } }]);
  const n2 = f.mergeEobIntoBoard(rows2, f.parseEobList(two), {}, {});
  const zul = Array.from(n2.unknown).find(u => u.id === 'M10003');
  assert.deepEqual(Array.from(zul.flights), ['OD3003', 'OD5005']);
});

test('EOB: the suggested nickname follows the roster\'s own short-name rule', () => {
  const f = eobFns(), app = loadApp();
  for (const n of ['MOHD AMIR SYAMIM BIN ALI', 'SITI NURUL AINA BINTI OMAR', 'ZUL BIN ABU', 'RAJ A/L KUMAR', 'MUHAMMAD', 'TENGKU FARIS @ ALI'])
    assert.equal(f.kulShortName(n), app.ctx.shortify(n), n);
});

test('EOB: the person\'s own nickname wins over one set on their backup card; blank nicknames are ignored', () => {
  const f = eobFns();
  assert.equal(f.nickIndex({ M10001_BK: 'BK NAME', M10001: 'OWN' }).get('M10001'), 'OWN');
  assert.equal(f.nickIndex({ M10001: 'OWN', M10001_BK: 'BK NAME' }).get('M10001'), 'OWN');
  assert.equal(f.nickIndex({ M10001: '  ' }).size, 0);
  const rows = boardRows();
  f.mergeEobIntoBoard(rows, f.parseEobList(EOB_TEXT), { M10001: '' });
  assert.equal(rows[0].eob, 'AHMAD BIN ALI');
});

test('EOB: without nicknames (not logged in) the board is exactly as before and the report says why', () => {
  const f = eobFns(), rows = boardRows();
  const notes = f.mergeEobIntoBoard(rows, f.parseEobList(EOB_TEXT), null);
  assert.deepEqual(rows.map(r => r.eob), ['AHMAD BIN ALI', 'SITI BINTI OMAR', 'ZUL BIN ABU', 'TBA']);
  assert.deepEqual({ ...notes.nicknames }, { loaded: false });
  assert.equal(notes.unknown.length, 0, 'without the nickname list nobody is flagged: we cannot tell');
  assert.ok(rows.every(r => !r.eobUnknown));
  const js = read('public/kul/kul-board.js');
  assert.match(js, /roster nicknames could not be loaded/);
  assert.match(js, /by nickname, \$\{nn\.fromRoster\} by their roster name/);
  assert.match(js, /EOB name\(s\) not found on the roster/);
  assert.match(js, /"EOB name not found on the roster: "/, 'the board row gets the flag too');
});

test('EOB: Build loads the nicknames first (only when there is an EOB list) and passes them to the merge', () => {
  const js = read('public/kul/kul-board.js');
  assert.match(js, /await loadFgsList\(\);\s*if \(document\.getElementById\("eobText"\)\.value\.trim\(\)\) await loadRosterNicknames\(\);[\s\S]{0,200}?try \{ runPipeline\(\); \}/);
  assert.match(js, /window\.opsBusy\(ev\.currentTarget\)/, 'Build locks and spins while it works');
  assert.match(js, /mergeEobIntoBoard\(rows, parseEobList\(eobText\), ROSTER_NICKS, ROSTER_NAMES\)/);
  assert.match(js, /HOST\.loadRosterNames\(iso\)/, 'roster names for the plan date');
  assert.match(js, /localStorage\.getItem\("ops_nicknames"\)/, 'falls back to the copy the roster page keeps in this browser');
});

test('kul-host: loadNicknames reads settings/nicknames with the same login (read only)', async () => {
  const e = loadHost({ token: tokenOf({ name: 'AMIR', mode: 'view', exp: inFuture() }), withFirebase: true,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ token: 't', firebaseConfig: { projectId: 'p' }, firebaseToken: 'fbt', user: { name: 'AMIR', mode: 'view' } }) }) });
  assert.deepEqual({ ...(await e.host.loadNicknames()) }, { M10001: 'AMIR' });
  assert.deepEqual(e.calls.reads, ['settings/nicknames']);
  assert.deepEqual(e.calls.sets, []);
});

test('kul-host: loadRosterNames reads the watcher\'s roster copies for the day before to the day after', async () => {
  const e = loadHost({ token: tokenOf({ name: 'AMIR', mode: 'view', exp: inFuture() }), withFirebase: true,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ token: 't', firebaseConfig: { projectId: 'p' }, firebaseToken: 'fbt', user: { name: 'AMIR', mode: 'view' } }) }) });
  const names = await e.host.loadRosterNames('2026-12-05');
  assert.deepEqual({ ...names }, { M10001: 'AHMAD', M10002: 'SITI', M10005: 'KAMAL' }, 'first copy found wins');
  assert.deepEqual(e.calls.queries.map(q => ({ ...q })), [{ p: 'settings/rosterSnap', start: '2026-12-04', end: '2026-12-06' }]);
  assert.equal(await e.host.loadRosterNames('bad'), null);
  assert.deepEqual(e.calls.sets, []);
});

test('kul-host: saveNickname writes only that one nickname, edit logins only', async () => {
  const ok = { ok: true, status: 200 };
  const edit = loadHost({ token: tokenOf({ name: 'AMIR', mode: 'edit', exp: inFuture() }), withFirebase: true,
    fetchImpl: async () => ({ ...ok, json: async () => ({ token: 't', firebaseConfig: { projectId: 'p' }, firebaseToken: 'fbt', user: { name: 'AMIR', mode: 'edit' } }) }) });
  await edit.host.saveNickname('m10003', ' zul ');
  assert.deepEqual(edit.calls.sets, [['settings/nicknames/M10003', 'ZUL']]);
  await assert.rejects(edit.host.saveNickname('M1/../x', 'A'), /bad staff ID/);
  await assert.rejects(edit.host.saveNickname('M10003', '  '), /empty nickname/);
  const view = loadHost({ token: tokenOf({ name: 'B', mode: 'view', exp: inFuture() }), withFirebase: true,
    fetchImpl: async () => ({ ...ok, json: async () => ({ token: 't', firebaseConfig: { projectId: 'p' }, firebaseToken: 'fbt', user: { name: 'B', mode: 'view' } }) }) });
  await assert.rejects(view.host.saveNickname('M10003', 'ZUL'), /view-only/);
  assert.deepEqual(view.calls.sets, []);
});

test('EOB names box: on the KUL page above the report, built with textContent only, hidden for a saved board', () => {
  const h = read('public/kul/index.html'), js = read('public/kul/kul-board.js');
  assert.ok(h.indexOf('id="eobNickBox"') > 0 && h.indexOf('id="eobNickBox"') < h.indexOf('id="reportBox"'));
  const fn = js.slice(js.indexOf('function renderEobNickBox('), js.indexOf('\n}\n', js.indexOf('function renderEobNickBox(')));
  assert.doesNotMatch(fn, /innerHTML/, 'names from the PDF never go into innerHTML');
  assert.match(fn, /isViewMode\(\)/, 'view logins get the list but no inputs');
  assert.match(fn, /HOST\.saveNickname\(id, nick\)/);
  assert.match(fn, /runPipeline\(\)/, 'builds again after saving');
  assert.match(js, /function showSnapshot\(snap, note\) \{\s*renderEobNickBox\(null\);/);
  assert.match(js, /renderReport\(report, allOk\);\s*renderEobNickBox\(eobNotes\);/);
});

test('roster: changing a nickname writes only that one (never the whole list, which would wipe ones added on the KUL page)', () => {
  const js = read('public/js/05-render.js');
  assert.doesNotMatch(js, /ref\('settings\/nicknames'\)\.set\(/);
  assert.match(js, /fbDb\.ref\('settings\/nicknames\/'\+id\)\.set\(S\.nicknames\[id\]\|\|null\)/);
  assert.match(js, /saveNicknames\(id\);\s*renderAll\(\);/);
});


test('nicknames stay saved for good: nothing in the app rewrites or deletes the whole nickname list', () => {
  const files = ['server.js', 'public/kul/kul-host.js', 'public/kul/kul-board.js', 'public/shared/side-menu.js', 'public/shared/tour.js']
    .concat(fs.readdirSync(path.join(ROOT, 'public/js')).map(f => 'public/js/' + f))
    .concat(fs.readdirSync(path.join(ROOT, 'lib')).filter(f => f.endsWith('.js')).map(f => 'lib/' + f));
  for (const f of files) {
    const src = read(f);
    assert.doesNotMatch(src, /ref\(\s*['"]settings\/nicknames['"]\s*\)\s*\.\s*(set|update|remove)\(/, f + ' writes the whole nickname list');
    assert.doesNotMatch(src, /ref\(\s*['"]settings['"]\s*\)\s*\.\s*(set|remove)\(/, f + ' overwrites all of settings');
  }
});

// ── FGS from the roster's FGS list ──
function fgsFns() {
  const js = read('public/kul/kul-board.js');
  const i = js.indexOf('function normFgsReg('), j = js.indexOf('function mergeEobIntoBoard(');
  const ctx = vm.createContext({});
  vm.runInContext(js.slice(i, j) + '\nthis.normFgsReg = normFgsReg; this.mergeFgsIntoBoard = mergeFgsIntoBoard;', ctx);
  return ctx;
}

test('FGS: regs typed any common way are matched', () => {
  const f = fgsFns();
  for (const [inp, out] of [['9M-LNA', '9M-LNA'], ['9m lna', '9M-LNA'], ['9MLNA', '9M-LNA'], ['lna', '9M-LNA'], ['PK-LUK', 'PK-LUK'], ['pk luk', 'PK-LUK'], ['', '']])
    assert.equal(f.normFgsReg(inp), out, inp);
});

test('FGS: every row of an FGS aircraft gets FGS (and the list\'s remark, e.g. GPU) in REMARK after any SOC, once; cancelled rows and others untouched', () => {
  const f = fgsFns();
  const rows = [{ reg: '9M-LNA', remark: '' }, { reg: '9M-LNA', remark: 'SOC 0840-1000' }, { reg: '9M-LNB', remark: '' },
    { reg: '9M-LNA', remark: 'CANCELLED', cancelled: true }, { reg: 'PK-LUK', remark: 'FGS' }];
  const n = f.mergeFgsIntoBoard(rows, [{ reg: 'lna', remark: '' }, { reg: '9M-LRG', remark: '' }, { reg: 'PK-LUK' }, { reg: '' }]);
  assert.deepEqual(rows.map(r => r.remark), ['FGS', 'SOC 0840-1000 / FGS', '', 'CANCELLED', 'FGS']);
  // the FGS list's remark goes on the board with it
  const r2 = [{ reg: '9M-LNA', remark: '' }, { reg: '9M-LNA', remark: 'SOC 0840-1000' }, { reg: 'PK-LUK', remark: 'FGS' }, { reg: '9M-LRQ', remark: '' }];
  f.mergeFgsIntoBoard(r2, [{ reg: '9M-LNA', remark: 'gpu' }, { reg: 'PK-LUK', remark: 'GPU' }, { reg: 'LRQ', remark: 'gpu' }, { reg: '9M-LRQ', remark: 'till 10 dec' }]);
  assert.deepEqual(r2.map(r => r.remark), ['FGS (GPU)', 'SOC 0840-1000 / FGS (GPU)', 'FGS (GPU)', 'FGS (GPU, TILL 10 DEC)']);
  f.mergeFgsIntoBoard(r2, [{ reg: '9M-LNA', remark: 'gpu' }]);
  assert.equal(r2[1].remark, 'SOC 0840-1000 / FGS (GPU)', 'not twice');
  assert.deepEqual(JSON.parse(JSON.stringify(n)), { listed: 3, marked: 2, aircraft: 2, notOnBoard: ['9M-LRG'] });
  f.mergeFgsIntoBoard(rows, [{ reg: '9M-LNA' }]);
  assert.equal(rows[1].remark, 'SOC 0840-1000 / FGS', 'building again does not add it twice');
});

test('FGS: Build reads the list every time, the report says how many were marked, and old callers still work', () => {
  const js = read('public/kul/kul-board.js');
  assert.match(js, /const planFgs = charterFgsRegs\(movementText\);/);
  assert.match(js, /const fgsNotes = FGS_LIST \|\| planFgs\.length \? mergeFgsIntoBoard\(rows, \(FGS_LIST \|\| \[\]\)\.concat\(planFgs\.map/);
  assert.match(js, /orderNotes, shown, dateNote, fgsNotes(, prevMerge)?\);/);
  assert.match(js, /aircraft marked on \$\{fgsNotes\.marked\} row\(s\)/);
  assert.match(js, /from the movement plan: /);
  assert.match(js, /if \(fgsNotes === null \|\| \(fgsNotes && fgsNotes\.listRead === false\)\) info\("FGS: the roster's FGS list could not be read/);
  assert.ok(js.indexOf('mergeSocIntoBoard(rows') < js.indexOf('mergeFgsIntoBoard(rows, (FGS_LIST'), 'FGS goes after the SOC in REMARK');
});

test('kul-host: loadFgsList reads settings/fgs (read only) and always returns a list', async () => {
  const e = loadHost({ token: tokenOf({ name: 'AMIR', mode: 'view', exp: inFuture() }), withFirebase: true,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ token: 't', firebaseConfig: { projectId: 'p' }, firebaseToken: 'fbt', user: { name: 'AMIR', mode: 'view' } }) }) });
  assert.deepEqual(JSON.parse(JSON.stringify(await e.host.loadFgsList())), [{ reg: '9M-LNA', remark: '' }, { reg: 'lrg', remark: 'x' }]);
  assert.deepEqual(e.calls.reads, ['settings/fgs']);
  assert.deepEqual(e.calls.sets, []);
});

test('FGS: a charter aircraft marked "REQ FGS" on its header line in the movement plan (real Dec 2026 layout)', () => {
  const js = read('public/kul/kul-board.js');
  const fn = name => { const i = js.indexOf('function ' + name + '('); return js.slice(i, js.indexOf('\n}\n', i) + 3); };
  const ctx = vm.createContext({});
  vm.runInContext(js.match(/const CHARTER_HEADER_RE = [^\n]*/)[0] + '\n' + js.match(/const FGS_ONLY_LINE_RE = [^\n]*/)[0] + '\n' + fn('findCharterStart') + fn('charterFgsRegs') + '\nthis.charterFgsRegs = charterFgsRegs;', ctx);
  const plan = [
    'KULOCCOD26338 - 04 DEC 2026', '22.07 OD100 SIN KUL 0100 0200 9M-LNA 738 150 FGS MAYBE',
    'PK-LBS/ID-B738/C12/Y150 UPDATED', 'ID 7282 CGK 040300S KUL 040510S', 'ID 7283 KUL 040605S CGK 040820S', '',
    'PK-LDK/ID-B738/C12/Y150 UPDATED', 'ID 7250 SUB 040305S KUL 040545S', '',
    'PK-LAJ/ID-A320/C12/Y144 UPDATED REQ FGS', 'ID 7264 KNO 032300S KUL 040010S', 'ID 7263 KUL 040110S KNO 040215S',
    '-------------------------------SUPER AIR JET (IU)----------------------------',
    'PK-SJC/IU-A320/Y180 UPDATED', 'IU 168 BTJ 040400S KUL 040540S',
    'PK-LJI/JT-739/Y215 UPDATED FGS', 'JT 160 PKU 040550S KUL 040655S',
  ].join('\n');
  assert.deepEqual(Array.from(ctx.charterFgsRegs(plan)), ['PK-LAJ', 'PK-LJI'], 'header line only; the 9M part of the plan is not read');
  assert.deepEqual(Array.from(ctx.charterFgsRegs('PK-LAJ/ID-A320/C12/Y144 UPDATED REQ FGS\nPK-LAJ/ID-A320 REQ FGS')), ['PK-LAJ'], 'listed once');
  assert.deepEqual(Array.from(ctx.charterFgsRegs('PK-LAJ/ID-A320/C12/Y144 UPDATED REQ FGSX')), [], 'whole word only');
  assert.deepEqual(Array.from(ctx.charterFgsRegs('')), []);
  // "REQ FGS" or "FGS" on a line of its own under the aircraft line (PDF line break), before its first flight
  const split = ['PK-LAJ/ID-A320/C12/Y144 UPDATED', 'REQ FGS', 'ID 7264 KNO 032300S KUL 040010S', '',
    'PK-LJI/JT-739/Y215 UPDATED', 'FGS', 'JT 160 PKU 040550S KUL 040655S',
    'PK-LBS/ID-B738/C12/Y150 UPDATED', 'ID 7282 CGK 040300S KUL 040510S', 'FGS',
    'PK-SJC/IU-A320/Y180 UPDATED', 'IU 168 BTJ 040400S KUL 040540S'].join('\n');
  assert.deepEqual(Array.from(ctx.charterFgsRegs(split)), ['PK-LAJ', 'PK-LJI'], 'an FGS line after a flight line does not count');
});


// ── revisions: red text for what changed since the plan built before (Rev 0 → A → B) ──
function revFns() {
  const js = read('public/kul/kul-board.js');
  const fn = name => { const i = js.indexOf('function ' + name + '('); assert.ok(i >= 0, name); return js.slice(i, js.indexOf('\n}\n', i) + 3); };
  const line = re => js.match(re)[0];
  const src = ['const KUL = "KUL";', line(/const MON3 = [^\n]*/), line(/const OUTPUT_COLUMNS = [^\n]*\n?[^\n]*\];/), fn('toUTCDate'), fn('addDays'), fn('dateISO'), fn('utcToMyt'),
    fn('compareRevisions'), fn('compareRevisionsDetailed'), js.slice(js.indexOf('const REV_CELLS = {'), js.indexOf('function markRevisionChanges(')), fn('markRevisionChanges'), fn('markRevisionChangesByFlight'), fn('rowToCells'),
    'let REV_STATE = null;', line(/const normPlan = [^\n]*/), fn('planLabel'), fn('pickRevComparison')].join('\n');
  const ctx = vm.createContext({});
  vm.runInContext(src + '\nthis.cmp = compareRevisions; this.det = compareRevisionsDetailed; this.mark = markRevisionChanges; this.pick = pickRevComparison; this.planLabel = planLabel; this.state = () => REV_STATE; this.setState = v => { REV_STATE = v; };', ctx);
  return ctx;
}
const D4 = { y: 2026, m: 12, d: 4 };
const leg = (flight, dep, arr, etd, eta, reg) => ({ flight, dep, arr, etd, eta, depDate: D4, arrDate: D4, reg });
const J = v => JSON.parse(JSON.stringify(v));

test('revision: what changed per flight; the report lists are exactly as before', () => {
  const f = revFns();
  const prev = [leg('OD100', 'SIN', 'KUL', '0100', '0200', '9M-LNA'), leg('OD101', 'KUL', 'PEN', '0300', '0345', '9M-LNA'), leg('OD300', 'SIN', 'KUL', '1000', '1100', '9M-LNC')];
  const cur = [leg('OD100', 'SIN', 'KUL', '0100', '0200', '9M-LNB'), leg('OD101', 'KUL', 'PEN', '0330', '0415', '9M-LNA'), leg('OD500', 'KUL', 'JHB', '0500', '0600', '9M-LND')];
  const d = f.det(cur, prev);
  assert.deepEqual(J(d.notes), J(f.cmp(cur, prev)));
  assert.deepEqual([...d.marks.get('arr|OD100|2026-12-04').fields], ['reg']);
  assert.deepEqual([...d.marks.get('dep|OD101|2026-12-04').fields], ['time']);
  assert.deepEqual([...d.marks.get('dep|OD500|2026-12-04').fields], ['new']);
  assert.ok(d.removed.has('arr|OD300|2026-12-04'));
  assert.equal(d.marks.has('dep|OD101|2026-12-04') && d.marks.get('dep|OD101|2026-12-04').why[0], 'time 1100→1130');
});

test('revision: only the changed cells turn red; a removed flight\'s greyed row turns red; nothing when not compared', () => {
  const f = revFns();
  const det = f.det([leg('OD100', 'SIN', 'KUL', '0100', '0200', '9M-LNB'), leg('OD101', 'KUL', 'PEN', '0330', '0415', '9M-LNA'), leg('OD500', 'KUL', 'JHB', '0500', '0600', '9M-LND')],
    [leg('OD100', 'SIN', 'KUL', '0100', '0200', '9M-LNA'), leg('OD101', 'KUL', 'PEN', '0300', '0345', '9M-LNA'), leg('OD300', 'SIN', 'KUL', '1000', '1100', '9M-LNC')]);
  const rows = [
    { reg: '9M-LNB', arrFlt: 'OD100', arrDate: D4, depFlt: null },                       // aircraft changed (arrival)
    { reg: '9M-LNA', arrFlt: null, depFlt: 'OD101', depDate: D4 },                        // retimed departure
    { reg: '9M-LND', arrFlt: null, depFlt: 'OD500', depDate: D4 },                        // new flight
    { reg: '9M-LNC', arrFlt: 'OD300', arrDate: D4, cancelled: true },                     // gone since the previous rev
    { reg: '9M-LNZ', arrFlt: 'OD900', arrDate: D4, depFlt: 'OD901', depDate: D4 },        // unchanged
  ];
  assert.equal(f.mark(rows, det, 'Rev A'), 4);
  assert.deepEqual(J(rows.map(r => r.revRed)), [[0, 1, 2, 5], [6], [3, 4, 6, 8], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], null], 'a retime reddens the time only');
  // a retime past midnight changes the date too: then the date is red as well
  const late = f.det([leg('OD101', 'KUL', 'PEN', '1700', '1745', '9M-LNA')], [leg('OD101', 'KUL', 'PEN', '1500', '1545', '9M-LNA')]);
  const r3 = [{ reg: '9M-LNA', depFlt: 'OD101', depDate: { y: 2026, m: 12, d: 5 } }];
  f.mark(r3, late, 'Rev A');
  assert.deepEqual(J(r3[0].revRed), [6, 8]);
  assert.match(rows[1].revWhy, /^Changed since Rev A: OD101: time 1100→1130$/);
  // a departure removed from an aircraft still on the board: its REG goes red, the row says what went
  const d2 = f.det([leg('ID7250', 'SUB', 'KUL', '0305', '0545', 'PK-LDK')], [leg('ID7250', 'SUB', 'KUL', '0305', '0545', 'PK-LDK'), leg('ID7251', 'KUL', 'SUB', '1100', '1345', 'PK-LDK')]);
  const r2 = [{ reg: 'PK-LDK', arrFlt: 'ID7250', arrDate: D4, depFlt: null }];
  assert.equal(f.mark(r2, d2, 'Rev A'), 1);
  assert.deepEqual(J(r2[0].revRed), [0]);
  assert.equal(r2[0].revWhy, 'Changed since Rev A: ID7251 dep removed (was 1900)');
  f.mark(rows, null, 'x');
  assert.ok(rows.every(r => r.revRed === null), 'no comparison: no red (e.g. only box 2)');
});

test('revision: Rev 0 → A compares with 0; then B compares with A (not 0); building the same plan again keeps it', () => {
  const f = revFns(), R0 = 'PLAN REV 0\nOD100', RA = 'PLAN REV A\nOD100 X', RB = 'PLAN REV B\nOD100 Y';
  assert.equal(f.pick('2026-12-04', R0, R0, '', '09:00'), null, 'first plan of the day: nothing to compare');
  assert.deepEqual(J(f.pick('2026-12-04', RA, R0, RA, '10:00')), { text: R0, label: 'Rev 0 (built 09:00)' });
  assert.deepEqual(J(f.pick('2026-12-04', RA + '  \n', R0, RA, '10:30')), { text: R0, label: 'Rev 0 (built 09:00)' }, 'same plan again (spacing only): same comparison');
  assert.deepEqual(J(f.pick('2026-12-04', RB, R0, RB, '11:00')), { text: RA + '  \n', label: 'Rev A (built 10:30)' }, 'Rev B is compared with Rev A');
  assert.deepEqual(J(f.pick('2026-12-04', RB, R0, RB, '11:05')), { text: RA + '  \n', label: 'Rev A (built 10:30)' });
  // another date starts its own chain; the first build of a day that already has a revision compares it with box 2
  assert.deepEqual(J(f.pick('2026-12-05', RA, R0, RA, '12:00')), { text: R0, label: 'Rev 0' });
  assert.equal(f.planLabel('KULOCCOD26338 REVISION: c', 'x'), 'Rev C');
  assert.equal(f.planLabel('no letter here', 'the base plan'), 'the base plan');
});

test('revision: red is saved with the board (view logins, later visits), printed, in the .xlsx; the chain is remembered per date', () => {
  const js = read('public/kul/kul-board.js'), css = read('public/kul/kul.css'), h = read('public/kul/index.html');
  assert.match(js, /cancelled: !!r\.cancelled, red: r\.revRed \|\| null \}/);
  assert.match(js, /snap\.rows\.map\(r => r\.title\), snap\.rows\.map\(r => r\.red \|\| null\)\);/);
  assert.match(js, /shown\.map\(r => r\.revRed\)\);/);
  assert.match(js, /if \(row\.red\) row\.red\.forEach\(ci => \{.*argb: "FFDC2626"/);
  assert.match(js, /o\._rev = \{ lastText:/);
  assert.match(js, /REV_STATE = o && o\._rev && o\._rev\.lastText \? \{ iso, \.\.\.o\._rev \} : \{ iso \};/);
  assert.match(js, /REV_STATE = \{ iso \};\s*\/\/ the next build starts the revision chain again/);
  assert.match(js, /change\(s\) since \$\{since\}, shown in red on the board/);
  assert.match(css, /td\.rev-chg \{ color:#DC2626/);
  assert.match(css, /@media print \{ td\.rev-chg/);
  assert.match(h, /Red text<\/span>: changed since the previous revision you built/);
});

test('revision: with "keep the base plan\'s order" ticked, the order always comes from box 2 (Rev 0), never from the revision compared with', () => {
  const js = read('public/kul/kul-board.js');
  const i = js.indexOf('const revText = newRevText.trim() && baseText.trim() ? baseText : "";');
  assert.ok(i > 0);
  const part = js.slice(i, js.indexOf('let rows = buildKulRows(allLegs);', i));
  assert.match(part, /if \(revText\.trim\(\) && document\.getElementById\("keepBaseOrder"\)\.checked\) \{\s*const pr = parseMovementPlan\(revText, baseDate\);\s*baseRows = sortBoard\(buildKulRows\(pr\.legs\.concat\(parseCharterSection\(revText, baseDate\)\)\)\);/);
  assert.doesNotMatch(part, /baseRows = [^;]*cmp/, 'the comparison plan never sets the order');
});

test('SOC follows the aircraft registration, not the flight: after a swap it stays on the same aircraft and the report says so', () => {
  const js = read('public/kul/kul-board.js');
  const fn = n => { const i = js.indexOf('function ' + n + '('); return js.slice(i, js.indexOf('\n}\n', i) + 3); };
  const ctx = vm.createContext({});
  const a = js.indexOf('function socDayMin('), b = js.indexOf('\n}\n', js.indexOf('function mergeSocIntoBoard(')) + 3; // socDayMin .. mergeSocIntoBoard, with SOC_GROUND_MIN and socSuggestions
  vm.runInContext(['const KUL = "KUL";', fn('socStation'), fn('parseSocList'), js.slice(a, b)].join('\n') + '\nthis.m = mergeSocIntoBoard; this.p = parseSocList;', ctx);
  const D = { y: 2026, m: 12, d: 4 };
  // charted on 9M-LNA after OD100; the revision moved OD100 onto 9M-LNB
  const rows = [{ reg: '9M-LNB', arrFlt: 'OD100', sta: '1000', arrDate: D, depFlt: 'OD101', std: '1500', depDate: D, remark: '' },
    { reg: '9M-LNA', arrFlt: 'OD300', sta: '1045', arrDate: D, depFlt: 'OD301', std: '1600', depDate: D, remark: '' }];
  const n = ctx.m(rows, ctx.p('9M-LNA (KUL) SOC 1100-1300 after OD100'), D);
  assert.equal(rows[0].remark, '', 'not on the new aircraft of the flight');
  assert.equal(rows[1].remark, 'SOC 1100-1300', 'on the same aircraft');
  assert.deepEqual(JSON.parse(JSON.stringify(n.fltMissing)), ['9M-LNA after OD100'], 'flagged in the report');
  // no arrival of that aircraft fits: not written anywhere, flagged
  const rows2 = [{ reg: '9M-LNB', arrFlt: 'OD100', sta: '1000', arrDate: D, depFlt: 'OD101', std: '1500', depDate: D, remark: '' },
    { reg: '9M-LNA', arrFlt: 'OD300', sta: '1800', arrDate: D, depFlt: 'OD301', std: '1900', depDate: D, remark: '' }];
  const n2 = ctx.m(rows2, ctx.p('9M-LNA (KUL) SOC 1100-1300 after OD100'), D);
  assert.ok(rows2.every(r => r.remark === ''));
  assert.equal(n2.notWritten.length, 1);
});

test('revision with the compared plan\'s rows: only the cells that differ turn red (9M-LRV OD399/OD131, 5 Dec 2026 Rev A -> B)', () => {
  const f = revFns();
  const D5 = { y: 2026, m: 12, d: 5 };
  const det = f.det([], []);
  // Rev A: 9M-LRM OD399 CGK 1215 -> OD131 LHE 1230. Rev B: 9M-LRV, OD131 retimed to 1305.
  det.prevRows = [
    { reg: '9M-LRM', arrFlt: 'OD399', arrFrom: 'CGK', sta: '1215', arrDate: D5, depFlt: 'OD131', depTo: 'LHE', std: '1230', depDate: D5 },
    { reg: '9M-LRM', arrFlt: 'OD693', arrFrom: 'CGO', sta: '0430', arrDate: D5, depFlt: 'OD398', depTo: 'CGK', std: '0645', depDate: D5 },
  ];
  const rows = [
    { reg: '9M-LRV', arrFlt: 'OD399', arrFrom: 'CGK', sta: '1215', arrDate: D5, depFlt: 'OD131', depTo: 'LHE', std: '1305', depDate: D5 },
    { reg: '9M-LRV', arrFlt: 'OD181', arrFrom: 'KTM', sta: '0605', arrDate: D5, depFlt: 'OD398', depTo: 'CGK', std: '0645', depDate: D5 },
  ];
  assert.equal(f.mark(rows, det, 'Rev A'), 2);
  assert.deepEqual(J(rows.map(r => r.revRed)), [[0, 6], [0, 1, 2, 5]], 'reg + STD only; then reg + the new arrival, departure untouched');
  assert.match(rows[0].revWhy, /REG 9M-LRM→9M-LRV, STD 1230→1305/);
});

// 6 Dec 2026: an SOC that ends up on another flight after an aircraft swap turns its REMARK cell red, like any change.
test('SOC moved to another flight by an aircraft swap: REMARK turns red and the report says where it was', () => {
  const js = read('public/kul/kul-board.js');
  const fn = n => { const i = js.indexOf('function ' + n + '('); return js.slice(i, js.indexOf('\n}\n', i) + 3); };
  const ctx = vm.createContext({});
  const a = js.indexOf('function socDayMin('), b = js.indexOf('\n}\n', js.indexOf('function mergeSocIntoBoard(')) + 3;
  const cols = js.slice(js.indexOf('const OUTPUT_COLUMNS'), js.indexOf('\n', js.indexOf('const OUTPUT_COLUMNS')) + 1);
  vm.runInContext(['const KUL = "KUL";', cols, fn('dateISO'), fn('socStation'), fn('parseSocList'), js.slice(a, b),
    fn('socRowKey'), fn('socRowName'), fn('socPlaces'), fn('markSocMoves')].join('\n') +
    '\nthis.merge = mergeSocIntoBoard; this.p = parseSocList; this.moves = markSocMoves;', ctx);
  const D = { y: 2026, m: 12, d: 5 }, REMARK = 11;
  // compared plan: 9M-LRV arrives on OD615 and leaves on OD1636. Today: 9M-LRV is swapped onto OD401 / OD402.
  const prev = [{ reg: '9M-LRV', arrFlt: 'OD615', sta: '1635', arrDate: D, depFlt: 'OD1636', std: '2000', depDate: D, remark: '' },
                { reg: '9M-LRM', arrFlt: 'OD401', sta: '1630', arrDate: D, depFlt: 'OD402', std: '2010', depDate: D, remark: '' }];
  const now = [{ reg: '9M-LRM', arrFlt: 'OD615', sta: '1635', arrDate: D, depFlt: 'OD1636', std: '2000', depDate: D, remark: '' },
               { reg: '9M-LRV', arrFlt: 'OD401', sta: '1630', arrDate: D, depFlt: 'OD402', std: '2010', depDate: D, remark: '', revRed: [0] }];
  const socs = ctx.p('9M-LRV SOC 1655-1950 D0');
  ctx.merge(now, socs, D);
  assert.equal(now[1].remark, 'SOC 1655-1950', 'the SOC stays with the aircraft');
  const moved = JSON.parse(JSON.stringify(ctx.moves(now, prev, socs, D, 'Rev A')));
  assert.deepEqual(JSON.parse(JSON.stringify(now[1].revRed)), [0, REMARK], 'REMARK red, the earlier red REG kept');
  assert.match(now[1].revWhy, /9M-LRV SOC 1655-1950 moved here from OD615 \/ OD1636/);
  assert.equal(now[0].revRed, undefined, 'the other aircraft is not touched by this');
  assert.deepEqual(moved, ['9M-LRV SOC 1655-1950: now on OD401 / OD402, was on OD615 / OD1636']);

  // same flight as before: nothing red
  const same = [{ reg: '9M-LRV', arrFlt: 'OD615', sta: '1635', arrDate: D, depFlt: 'OD1636', std: '2000', depDate: D, remark: '' }];
  ctx.merge(same, socs, D);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.moves(same, prev, socs, D, 'Rev A'))), []);
  assert.ok(!same[0].revRed);

  // the aircraft was not on the compared plan at all: the SOC is new on the board, red too
  const fresh = [{ reg: '9M-LRV', arrFlt: 'OD401', sta: '1630', arrDate: D, depFlt: 'OD402', std: '2010', depDate: D, remark: '' }];
  ctx.merge(fresh, socs, D);
  const m3 = ctx.moves(fresh, [prev[1]], socs, D, 'Rev A');
  assert.deepEqual(JSON.parse(JSON.stringify(fresh[0].revRed)), [REMARK]);
  assert.match(m3[0], /not on the board in Rev A/);
  // written in the compared plan, nowhere now: the report says where to erase it
  const gone = [{ reg: '9M-LRV', arrFlt: 'OD401', sta: '2100', arrDate: D, depFlt: 'OD402', std: '2300', depDate: D, remark: '' }];
  ctx.merge(gone, socs, D);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.moves(gone, prev, socs, D, 'Rev A'))), ['9M-LRV SOC 1655-1950: was on OD615 / OD1636 in Rev A, not written now (erase it there, place it from the SOC box)']);

  // wired into the build and the report
  assert.match(js, /if \(socNotes && revDet && revDet\.prevRows\) socNotes\.moved = markSocMoves\(shown, revDet\.prevRows, parseSocList\(socText\), baseDate, revSince\);/);
  assert.match(js, /SOC moved to another flight \(aircraft swap or retime\)/);
});
