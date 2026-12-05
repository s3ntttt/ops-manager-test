const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { loadApp } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('Plot Board pack is in public/board and NOT in public/js (the test sandbox loads public/js)', () => {
  for (const f of ['index.html', 'board.css', 'board.js', 'board-host.js']) assert.ok(fs.existsSync(path.join(ROOT, 'public/board', f)), 'missing public/board/' + f);
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'public/js')).filter(f => /^board/i.test(f)), []);
  assert.equal(loadApp().ctx.BOARD_HOST, undefined);
});

test('board/index.html: Firebase and board-host.js load BEFORE board.js, shared menu is wired', () => {
  const h = read('public/board/index.html');
  const i = n => h.indexOf(n);
  assert.ok(i('firebase-database-compat') > 0 && i('firebase-database-compat') < i('/board/board-host.js') && i('/board/board-host.js') < i('/board/board.js'));
  assert.match(h, /id="menuSlot"/);
  assert.match(h, /href="\/shared\/side-menu\.css"/);
  assert.match(h, /src="\/shared\/side-menu\.js"/);
});

test('Summary publishes the lists the Plot Board shows (same people as the Summary, departments as separate groups)', () => {
  const app = loadApp({ shift: 'DAY' });
  const store = {};
  app.ctx.localStorage = { getItem: () => null, setItem: (k, v) => { store[k] = v; } };
  app.els.cs = { innerHTML: '' };
  app.els.dp.value = '2026-12-04';
  app.run(`S.staff = [
    {id:'1',shortName:'AMIR',fullName:'AMIR X',team:'LO',category:'TECH',schedVal:'DAY',acType:'A320',desig:'T',desigCode:'T',fleet:'A320'},
    {id:'2',shortName:'NAD',fullName:'NAD X',team:'IRR',category:'LAE B1',schedVal:'DAY',acType:'',desig:'',desigCode:'',fleet:''},
    {id:'3',shortName:'SYED',fullName:'SYED X',team:'WO',category:'TECH',schedVal:'AL',acType:'',desig:'',desigCode:'',fleet:''}];
    renderSummary();`);
  const p = JSON.parse(store.ops_board_list);
  assert.equal(p.date, '2026-12-04'); assert.equal(p.shift, 'DAY');
  assert.deepEqual(p.groups.map(g => g.id), ['LO', 'IRR', 'WO', 'CIM', 'LAT', 'B1', 'B2']);
  assert.deepEqual(p.groups.find(g => g.id === 'LO').names.map(n => n.n), ['AMIR']);
  assert.deepEqual(p.groups.find(g => g.id === 'B1').names.map(n => n.n), ['NAD']);
  assert.deepEqual(p.groups.find(g => g.id === 'WO').names, []);              // on leave: not listed
  assert.equal(p.groups.find(g => g.id === 'B1').kind, 'cert');
  assert.equal(p.groups.find(g => g.id === 'LO').kind, 'tech');
});

const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tokenOf = claims => 'h.' + b64u(claims) + '.s';
function loadHost({ token, withFirebase } = {}) {
  const calls = { sets: [] };
  const store = token === undefined ? {} : { ops_token: token };
  const firebase = withFirebase ? {
    apps: [], initializeApp() { this.apps.push({}); },
    auth: () => ({ signInWithCustomToken: () => Promise.resolve() }),
    database: () => ({ ref: p => ({ set: v => { calls.sets.push([p, v]); return Promise.resolve(); }, once: () => Promise.resolve({ val: () => (p === 'boardPlot/2026-12-04_DAY_C' ? { labels: [{ n: 'AMIR', x: 10, y: 20 }] } : null) }) }) }),
  } : undefined;
  const bar = { style: {}, appendChild() {}, set innerHTML(v) {} };
  const window = {
    sessionStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } },
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ token, user: { mode: 'edit', name: 'WILSENT' }, firebaseConfig: {}, firebaseToken: 'ft' }) }),
    firebase,
  };
  const document = { getElementById: () => bar, createElement: () => ({ style: {}, appendChild() {} }), createTextNode: () => ({}), body: { insertBefore() {}, firstChild: null } };
  const ctx = vm.createContext({ window, document, console, Promise, JSON, Date, Math, Object, decodeURIComponent, String, Error });
  vm.runInContext(read('public/board/board-host.js'), ctx, { filename: 'board-host.js' });
  return { host: window.BOARD_HOST, calls };
}
const inFuture = () => Math.floor(Date.now() / 1000) + 3600;

test('board-host: mode stays "view" unless the token says edit', () => {
  assert.equal(loadHost().host.mode, 'view');
  assert.equal(loadHost({ token: 'garbage' }).host.mode, 'view');
  assert.equal(loadHost({ token: tokenOf({ mode: 'edit', exp: 1 }) }).host.mode, 'view');          // expired
  assert.equal(loadHost({ token: tokenOf({ mode: 'view', exp: inFuture() }) }).host.mode, 'view');
  assert.equal(loadHost({ token: tokenOf({ mode: 'edit', exp: inFuture() }) }).host.mode, 'edit');
});

test('board-host: edit login saves to boardPlot/<key>; view login never writes; load reads the same path', async () => {
  const e = loadHost({ token: tokenOf({ mode: 'edit', name: 'W', exp: inFuture() }), withFirebase: true });
  await e.host.savePlot('2026-12-04_DAY_C', { labels: [] });
  assert.deepEqual(e.calls.sets, [['boardPlot/2026-12-04_DAY_C', { labels: [] }]]);
  assert.deepEqual((await e.host.loadPlot('2026-12-04_DAY_C')).labels[0].n, 'AMIR');
  const v = loadHost({ token: tokenOf({ mode: 'view', name: 'V', exp: inFuture() }), withFirebase: true });
  await v.host.savePlot('2026-12-04_DAY_C', { labels: [] });
  assert.deepEqual(v.calls.sets, []);
});

test('FIREBASE_SECURITY.md rules: boardPlot readable by any signed-in login, writable by edit only', () => {
  const md = read('FIREBASE_SECURITY.md');
  const rules = JSON.parse(md.match(/```json\n([\s\S]*?)\n```/)[1]).rules;
  assert.ok(rules.boardPlot['.read'].startsWith('auth.token.mode != null'), 'auth.token.mode != null');
  assert.ok(rules.boardPlot['.write'].startsWith("auth.token.mode == 'edit'"), "auth.token.mode == 'edit'");
  assert.ok(rules.kulBoard && rules.shifts);                                   // older rules still there
});

test('board.js: name positions saved without the photo, one path per board, a copy of photos in IndexedDB, view logins cannot place names', () => {
  const js = read('public/board/board.js');
  assert.match(js, /savePlot\(key \+ "\/b" \+ \(i \+ 1\), payload\(st\.boards\[i\]\)\)/);
  assert.doesNotMatch(js.slice(js.indexOf('function payload('), js.indexOf('function changed()')), /dataUrl|photo|src/i);
  assert.match(js, /indexedDB/);
  assert.match(js, /MAX_BOARDS = 5/);
  assert.match(js, /if \(!isEdit\(\)\) \{ \$\("clearBtn"\)\.hidden = true/);
});

test('board.js: technicians white, certifiers green, arrivals blue (page and downloaded picture agree)', () => {
  const js = read('public/board/board.js'), css = read('public/board/board.css');
  assert.match(js, /function colourOf\(l\) \{ return l\.a \? "arr" : \(l\.c === "cert" \? "cert" : "tech"\); \}/);
  assert.match(js, /col === "arr" \? "#1D4ED8" : col === "cert" \? "#15803D" : "#fff"/);
  assert.match(css, /\.bd-label\.cert \{ background:#15803D; color:#fff; \}/);
  assert.match(css, /\.bd-label\.arr \{ background:#1D4ED8; color:#fff; \}/);
  assert.match(read('public/board/index.html'), /id="arrChk"/);
});

const PORT = 4200 + Math.floor(Math.random() * 300);
let proc;
test.before(async () => {
  proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT, JWT_SECRET: 'board-test-secret', ACCESS_CODE: 'x1' }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`http://localhost:${PORT}/api/health`)).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});
test.after(() => proc && proc.kill());
const get = p => fetch(`http://localhost:${PORT}${p}`, { redirect: 'follow' });

test('server: /board/ and its files are served; catch-all and API unaffected', async () => {
  const page = await get('/board/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Plot Board/);
  assert.match(await (await get('/board')).text(), /Plot Board/);
  for (const f of ['/board/board.js', '/board/board-host.js', '/board/board.css', '/shared/side-menu.js']) assert.equal((await get(f)).status, 200, f);
  assert.match(await (await get('/some/unknown/route')).text(), /OPS MGR/);
  assert.equal((await get('/api/health')).status, 200);
});

test('index.html loads every script in public/js, in filename order (the sandbox loads the folder, the browser only loads what index.html lists)', () => {
  const html = read('public/index.html');
  const listed = [...html.matchAll(/<script src="js\/([^"]+\.js)"><\/script>/g)].map(m => m[1]);
  const files = fs.readdirSync(path.join(ROOT, 'public/js')).filter(f => f.endsWith('.js')).sort();
  assert.deepEqual(listed, files);
});

test('board phone use: undo, pinch/pan zoom, name floats above the finger, bigger touch area, names strip at the bottom', () => {
  const js = read('public/board/board.js'), css = read('public/board/board.css'), html = read('public/board/index.html');
  for (const id of ['undoBtn', 'zoomIn', 'zoomOut', 'zoomFit', 'view', 'zoomer']) assert.match(html, new RegExp('id="' + id + '"'));
  assert.match(js, /function undo\(\)/);
  assert.equal((js.match(/\bsnap\(\);/g) || []).length >= 4, true);           // add, delete, arrival toggle, clear all
  assert.match(js, /GHOST_DY = 64/);
  assert.match(js, /var go = touch \? \(Math\.abs\(my\) > 10 && Math\.abs\(my\) > Math\.abs\(mx\)\)/);   // sideways swipe scrolls the strip
  assert.match(js, /pin0\.s \* d \/ pin0\.d/);                                // pinch (two-finger zoom)
  assert.match(js, /l\.x = Math\.max\(0, Math\.min\(100, Math\.round\(\(lx \+ \(ev\.clientX - sx\)/);       // label moves by the finger's movement, not under it
  assert.match(css, /\.bd-label::after \{ content:""; position:absolute; inset:-22px -18px; \}/);
  assert.match(css, /@media \(max-width:800px\)[\s\S]*\.bd-side \{ position:sticky;/);
  assert.match(css, /touch-action:pan-x/);                                    // strip scrolls sideways, vertical drag starts a placement
});

test('board phone use 2: names strip sticks to the TOP, a selected name moves with a drag anywhere on the photo, two fingers zoom and pan', () => {
  const js = read('public/board/board.js'), css = read('public/board/board.css');
  assert.match(css, /\.bd-side \{ position:sticky; top:0;/);
  assert.doesNotMatch(css, /\.bd-side \{ position:fixed/);                 // nothing at the bottom edge (home swipe)
  assert.match(css, /\.bd-view\.zoomed, \.bd-view\.has-sel \{ touch-action:none; \}/);
  assert.match(js, /pan0\.drag = \{ l: sl,/);
  assert.match(js, /drag anywhere on the photo to move it/);
  assert.match(js, /z\.x = \(two\[0\]\.x \+ two\[1\]\.x\) \/ 2 - r\.left - pin0\.u \* ns/);
});

test('board on a phone: the wide names strip cannot stretch the page (grid column minmax(0,1fr), min-width:0)', () => {
  const css = read('public/board/board.css');
  assert.match(css, /@media \(max-width:800px\)[\s\S]*\.bd-grid \{ grid-template-columns:minmax\(0,1fr\); \}/);
  assert.match(css, /\.bd-side, \.bd-stage-wrap, \.bd-chips, \.bd-toggles \{ min-width:0; max-width:100%; \}/);
  assert.match(read('public/board/index.html'), /<meta name="viewport" content="width=device-width, initial-scale=1" \/>/);
});

test('plot board: a bin to drag a name onto (shown only while dragging, edit only); phone: names strip right above the photo', () => {
  const fs2 = require('node:fs'), p2 = require('node:path');
  const js = fs2.readFileSync(p2.join(__dirname, '..', 'public', 'board', 'board.js'), 'utf8');
  const html = fs2.readFileSync(p2.join(__dirname, '..', 'public', 'board', 'index.html'), 'utf8');
  assert.match(html, /<div id="bin" class="bd-bin" hidden title="Drop here to delete" aria-label="Drop here to delete">🗑<\/div>/);
  assert.match(js, /function binShow\(on\) \{ var b = \$\("bin"\); if \(!b\) return; b\.hidden = !\(on && isEdit\(\)\);/);
  // the three drags: a new name (not placed when dropped on the bin), a name moved by its own drag, a selected name moved by trackpad drag
  assert.match(js, /var binned = overBin\(ev\.clientX, ev\.clientY\); binShow\(false\); if \(binned\) return;/);
  assert.match(js, /if \(binned\) \{ l\.x = lx; l\.y = ly; delLabel\(l\.id\); return; \}/, 'goes back to its old place first, so Undo restores it there');
  assert.match(js, /if \(binned\) \{ dg\.l\.x = dg\.lx; dg\.l\.y = dg\.ly; delLabel\(dg\.l\.id\);/);
  assert.match(js, /if \(mq\.matches\) \$\("view"\)\.parentNode\.insertBefore\(side, \$\("view"\)\);/);
});

test('handover: Summary passes the briefing text to the Plot Board; text is shared first on its own, pictures after with no text', () => {
  const app = loadApp({ shift: 'DAY' });
  const store = {};
  app.ctx.localStorage = { getItem: () => null, setItem: (k, v) => { store[k] = v; } };
  app.els.cs = { innerHTML: '' };
  app.els.dp.value = '2026-12-05';
  app.run(`S.staff = [{id:'1',shortName:'AMIR',fullName:'AMIR X',team:'LO',category:'TECH',schedVal:'DAY',acType:'',desig:'',desigCode:'',fleet:''}]; renderSummary();`);
  const p = JSON.parse(store.ops_board_list);
  assert.equal(typeof p.brief, 'string');
  assert.match(p.brief, /05 DEC 2026/);
  const js = read('public/board/board.js'), html = read('public/board/index.html');
  assert.match(js, /navigator\.share\(\{ text: t \}\)/);                    // step 1: text only
  assert.match(js, /navigator\.share\(\{ files: files \}\)\.then\(function \(\) \{ hoNote\("hoPicsNote"/);   // step 2: pictures only
  assert.ok(html.indexOf('id="hoTextBtn"') < html.indexOf('id="hoPicsBtn"'));
  assert.match(html, /1 &middot; Send briefing text/);
});

test('board phone polish: one row of tools (rest behind More), full screen with its own Undo/Share/Exit, double tap zoom', () => {
  const js = read('public/board/board.js'), css = read('public/board/board.css'), html = read('public/board/index.html');
  for (const id of ['delBtn', 'arrBtn', 'rmPhotoBtn', 'clearBtn', 'dlBtn', 'dlAllBtn', 'shareAllBtn']) assert.match(html, new RegExp('id="' + id + '" class="bd-sec '));
  for (const id of ['moreBtn', 'fsBtn', 'fsBar', 'fsUndo', 'fsShare', 'fsExit']) assert.match(html, new RegExp('id="' + id + '"'));
  assert.match(css, /\.bd-tools \.bd-sec \{ display:none; \}/);
  assert.match(css, /\.bd-tools\.more-open \.bd-sec \{ display:inline-block; \}/);
  assert.match(css, /body\.bd-fs header, body\.bd-fs \.bd-bar/);
  assert.match(js, /if \(z\.s > 1\.05\) resetZoom\(\); else zoomAt\(e\.clientX - r\.left, e\.clientY - r\.top, 2\.5\);/);
  assert.match(js, /st\.armed/);                                  // a tap while placing a name is never taken as a double tap
});

test('board.js: a name\'s count on its chip is the total over all boards of the shift, not just the open board', () => {
  const js = read('public/board/board.js');
  const src = js.slice(js.indexOf('function placedCount('), js.indexOf('function renderToggles('));
  const ctx = vm.createContext({ st: { cur: 0, boards: [{ labels: [{ n: 'AMIR' }] }, { labels: [{ n: 'AMIR' }, { n: 'ZAID' }] }, { labels: [] }, { labels: [{ n: 'AMIR' }] }, { labels: [] }] } });
  vm.runInContext(src, ctx);
  assert.equal(ctx.placedCount('AMIR'), 3);
  assert.equal(ctx.placedCount('ZAID'), 1);
  assert.equal(ctx.placedCount('NOBODY'), 0);
});

test('board.css: on tablet landscape and PC the names list stays in view while scrolling the photo', () => {
  const css = read('public/board/board.css');
  assert.match(css, /@media \(min-width:801px\) \{ \.bd-side \{ position:sticky; top:8px; max-height:calc\(100vh - 16px\); overflow-y:auto;/);
});

test('board.js: one name can be made bigger or smaller (A- / A+ on the selected name), saved with the name, used in the picture', () => {
  const js = read('public/board/board.js'), html = read('public/board/index.html'), css = read('public/board/board.css');
  assert.match(html, /id="smallBtn"[^>]*hidden/); assert.match(html, /id="bigBtn"[^>]*hidden/);
  assert.match(js, /stageW\(\) \* B\(\)\.size \* \(l\.s \|\| 1\) \/ 100/);        // on screen
  assert.match(js, /var fs = base \* \(l\.s \|\| 1\);/);                           // in the downloaded picture
  assert.match(js, /if \(l\.s && l\.s !== 1\) o\.s = l\.s;/);                       // saved only when changed
  assert.match(js, /s: \+l\.s \|\| 1 \}/);                                          // loaded back
  assert.match(js, /Math\.min\(2\.5, Math\.max\(0\.5,/);
  assert.match(css, /\.bd-btn\[hidden\], \.bd-sec\[hidden\], \.bd-tools \[hidden\] \{ display:none !important; \}/);
});

test('board.js: with a name selected, two fingers resize that name (not the photo); A- / A+ sit next to Undo in the names panel', () => {
  const js = read('public/board/board.js'), html = read('public/board/index.html');
  assert.match(js, /if \(pl\) pin0\.label = \{ l: pl, s0: pl\.s \|\| 1,/);
  assert.match(js, /pl2\.s = Math\.round\(Math\.min\(2\.5, Math\.max\(0\.5, pin0\.label\.s0 \* dd \/ pin0\.d\)\) \* 100\) \/ 100/);
  assert.match(js, /pin0\.label && pin0\.label\.changed\) \{ var hh = st\.hist\[st\.cur\]; hh\.push\(pin0\.label\.before\)/);   // undo-able, saved
  const top = html.slice(html.indexOf('class="bd-toprow"'), html.indexOf('class="bd-h"'));
  assert.match(top, /id="undoBtn"[\s\S]*id="smallBtn"[\s\S]*id="bigBtn"/);
});
