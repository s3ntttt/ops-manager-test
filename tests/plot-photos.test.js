const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const plot = require('../lib/plot-photos');

const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const at = s => Date.parse(s);

test('plot photos: a shift\'s photos end with the shift (DAY 1900, NIGHT 0700 next morning, Malaysia time)', () => {
  assert.equal(plot.shiftEndMs('2026-12-05_DAY_C'), at('2026-12-05T19:00:00+08:00'));
  assert.equal(plot.shiftEndMs('2026-12-05_NIGHT_C'), at('2026-12-06T07:00:00+08:00'));
  assert.equal(plot.shiftEndMs('2026-12-31_NIGHT_D'), at('2027-01-01T07:00:00+08:00'));      // over the month and year end
  assert.equal(plot.shiftEndMs('2026-12-03_DAY_C'), at('2026-12-03T18:00:00+08:00'));        // old shift times
  assert.equal(plot.shiftEndMs('2026-12-03_NIGHT_C'), at('2026-12-04T06:00:00+08:00'));
  for (const bad of ['', 'x', '2026-12-05_EVENING_C', '2026-12-05_DAY_', '../2026-12-05_DAY_C']) assert.equal(plot.shiftEndMs(bad), null);
  assert.equal(plot.ended('2026-12-05_NIGHT_C', at('2026-12-06T06:59:00+08:00')), false);
  assert.equal(plot.ended('2026-12-05_NIGHT_C', at('2026-12-06T07:00:00+08:00')), true);
  assert.equal(plot.ended('nonsense', at('2030-01-01T00:00:00Z')), false);                   // never delete what cannot be read
});

test('plot photos: the sweep deletes only ended shifts, asks for the key list only (shallow)', async () => {
  const calls = [];
  const client = {
    configured: () => true,
    get: async (p, q) => { calls.push(['get', p, q]); return { '2026-12-05_DAY_C': true, '2026-12-05_NIGHT_C': true, '2026-12-04_NIGHT_D': true, odd: true }; },
    del: async p => { calls.push(['del', p]); },
  };
  const gone = await plot.sweep(client, at('2026-12-05T19:00:00+08:00'));
  assert.deepEqual(gone.sort(), ['2026-12-04_NIGHT_D', '2026-12-05_DAY_C']);
  assert.deepEqual(calls[0], ['get', 'boardPhoto', '&shallow=true']);
  assert.deepEqual(calls.filter(c => c[0] === 'del').map(c => c[1]).sort(), ['boardPhoto/2026-12-04_NIGHT_D', 'boardPhoto/2026-12-05_DAY_C']);
  assert.deepEqual(await plot.sweep({ configured: () => false }), []);
});

test('plot photos: the page uses the same end times as the server', () => {
  const js = read('public/board/board.js');
  const src = js.slice(js.indexOf('function shiftEndMs('), js.indexOf('function shiftEnded('));
  const ctx = vm.createContext({ Date, String, isNaN });
  vm.runInContext(src, ctx);
  for (const k of ['2026-12-05_DAY_C', '2026-12-05_NIGHT_D', '2026-12-03_DAY_C', '2026-12-03_NIGHT_C', 'bad'])
    assert.equal(ctx.shiftEndMs(k), plot.shiftEndMs(k), k);
});

test('server starts the photo clean-up; the server-claim client is made in lib/, never in server.js', () => {
  assert.match(read('server.js'), /require\('\.\/lib\/plot-photos'\)\.start\(\)/);
  assert.match(read('lib/plot-photos.js'), /makeClient\('ops-plot', \{ mode: 'edit', name: 'SERVER', server: true \}\)/);
});

test('FIREBASE_SECURITY.md: boardPhoto read by any login, written by edit logins or the server, pictures only, size capped', () => {
  const rules = JSON.parse(read('FIREBASE_SECURITY.md').match(/```json\n([\s\S]*?)\n```/)[1]).rules;
  const r = rules.boardPhoto;
  assert.ok(r['.read'].startsWith('auth.token.server == true || (auth.token.mode != null'));
  assert.ok(r.$key['.write'].startsWith("auth.token.server == true || (auth.token.mode == 'edit'"));
  assert.match(r.$key.$b['.validate'], /beginsWith\('data:image\/'\)/);
  assert.match(r.$key.$b['.validate'], /length < 1500000/);
  assert.equal(r['.write'], undefined);                     // no one may overwrite the whole photo tree at once
  assert.ok(rules.boardPlot && rules.kulBoard && rules.opsAccess);
});

function loadHost(mode) {
  const calls = [];
  const node = p => ({
    on: (ev, f) => { calls.push(['on', p]); f({ val: () => ({ b1: { d: 'data:image/jpeg;base64,AA' } }) }); },
    off: () => calls.push(['off', p]),
    child: c => ({ set: v => { calls.push(['set', p + '/' + c, v]); return Promise.resolve(); } }),
    set: v => { calls.push(['set', p, v]); return Promise.resolve(); },
    once: () => Promise.resolve({ val: () => null }),
  });
  const firebase = { apps: [], initializeApp() { this.apps.push({}); }, auth: () => ({ signInWithCustomToken: () => Promise.resolve() }), database: () => ({ ref: node }) };
  const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const token = 'h.' + b64u({ mode, name: 'W', exp: Math.floor(Date.now() / 1000) + 3600 }) + '.s';
  const window = {
    sessionStorage: { getItem: () => token, setItem() {} },
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ user: { mode, name: 'WILSENT' }, firebaseConfig: {}, firebaseToken: 'ft' }) }),
    firebase,
  };
  const bar = { style: {}, appendChild() {}, set innerHTML(v) {} };
  const document = { getElementById: () => bar, createElement: () => ({ style: {}, appendChild() {} }), createTextNode: () => ({}), body: { insertBefore() {}, firstChild: null } };
  vm.runInContext(read('public/board/board-host.js'), vm.createContext({ window, document, console, Promise, JSON, Date, Math, Object, decodeURIComponent, String, Error }));
  return { host: window.BOARD_HOST, calls };
}

test('board-host: photos live at boardPhoto/<key>/b<n>; edit saves and removes, view never writes; watch can be stopped', async () => {
  const e = loadHost('edit');
  await e.host.savePhoto('2026-12-05_NIGHT_C', 2, 'data:image/jpeg;base64,AA');
  await e.host.savePhoto('2026-12-05_NIGHT_C', 2, null);
  const sets = e.calls.filter(c => c[0] === 'set');
  assert.equal(sets[0][1], 'boardPhoto/2026-12-05_NIGHT_C/b2');
  assert.equal(sets[0][2].d, 'data:image/jpeg;base64,AA');
  assert.equal(sets[0][2].by, 'WILSENT');
  assert.deepEqual(sets[1], ['set', 'boardPhoto/2026-12-05_NIGHT_C/b2', null]);
  let got = null;
  const stop = e.host.watchPhotos('2026-12-05_NIGHT_C', s => { got = s; });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(got.b1.d, 'data:image/jpeg;base64,AA');
  stop();
  assert.ok(e.calls.some(c => c[0] === 'off' && c[1] === 'boardPhoto/2026-12-05_NIGHT_C'));

  const v = loadHost('view');
  await assert.rejects(v.host.savePhoto('2026-12-05_NIGHT_C', 1, 'data:image/jpeg;base64,AA'));
  assert.equal(v.calls.filter(c => c[0] === 'set').length, 0);
});

test('board.js: uploads and removals go to the cloud for edit logins; the cloud copy wins; a removal elsewhere clears this device', () => {
  const js = read('public/board/board.js');
  assert.match(js, /host\.savePhoto\(key, i \+ 1, d\)/);
  assert.match(js, /host\.savePhoto\(key, i \+ 1, null\)/);
  assert.match(js, /host\.watchPhotos\(key, function \(snap\) \{ applyCloud\(key, snap\); \}\)/);
  const ac = js.slice(js.indexOf('function applyCloud('), js.indexOf('function showPhoto('));
  assert.match(ac, /snap === null\) return/);                 // offline: keep this device's photos
  assert.match(ac, /!isEdit\(\)\) return/);                     // view logins never delete or upload
  assert.match(ac, /!shiftEnded\(key\)/);                       // an old local photo is not sent up for an ended shift
  assert.match(js, /1600 \/ im\.naturalWidth/);
  assert.match(js, /"image\/jpeg", 0\.8/);
});

test('plot photos: Self-check status records each run, removals and a refused database (rule not published)', async () => {
  const ok = { configured: () => true, get: async () => ({ '2026-12-05_DAY_C': true, '2026-12-05_NIGHT_C': true }), del: async () => {} };
  await plot.runOnce(ok, at('2026-12-05T19:10:00+08:00'));
  let s = plot.status();
  assert.equal(s.lastError, '');
  assert.deepEqual(s.lastRemoved, ['2026-12-05_DAY_C']);
  assert.equal(s.shiftsWithPhotos, 1);
  const refused = { configured: () => true, get: async () => { const e = new Error('DB GET boardPhoto: HTTP 401'); e.status = 401; throw e; }, del: async () => {} };
  const orig = console.error; console.error = () => {};
  await plot.runOnce(refused, at('2026-12-05T19:15:00+08:00'));
  console.error = orig;
  s = plot.status();
  assert.match(s.lastError, /publish the boardPhoto rule/);
  assert.equal(s.runs, 2);
  assert.match(read('lib/admin.js'), /add\('Plot Board photos'/);
});

test('board.js: a photo that cannot be saved or removed for everyone is reported to Self-check (needs a look)', () => {
  const js = read('public/board/board.js');
  assert.match(js, /opsReportError\("Plot Board photo not saved for everyone/);
  assert.match(js, /opsReportError\("Plot Board photo could not be removed/);
  const { priority } = require('../lib/admin');
  assert.equal(priority({ kind: 'notice', msg: 'Plot Board photo not saved for everyone (x, board 1): PERMISSION_DENIED' }), 'high');
  assert.equal(priority({ kind: 'notice', msg: 'Plot Board photo could not be removed (x, board 1): network' }), 'high');
});
