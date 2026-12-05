// Live merge: each saved section is sent and received on its own, so two people editing different sections do not overwrite each other.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers');

const J = x => JSON.parse(JSON.stringify(x));

function setup() {
  const app = loadApp({ shift: 'DAY' });
  app.ctx.__calls = [];
  app.run(`
    fbReady = true; S.loaded = true; _user = { name: 'WILSENT', mode: 'edit' };
    const __k = fbKey(); S._fbKey = __k; _loadedKey = __k;
    fbDb = { ref: k => ({ update: v => { __calls.push(['update', k, v]); return Promise.resolve(); }, set: v => { __calls.push(['set', k, v]); return Promise.resolve(); } }) };
    renderAll = () => { globalThis.__renders = (globalThis.__renders || 0) + 1; };
    showToast = (m, t) => { (globalThis.__toasts = globalThis.__toasts || []).push(m); };
    saveLastDate = () => {}; window.scrollTo = () => {}; window.scrollX = 0; window.scrollY = 0;
    S.soc = [{ flight: 'OD1', name: 'AMIR', time: '', remark: '' }];
    S.roles = null;
  `);
  app.run('S.roles = sanitizeState({}).roles');
  app.run('_syncBase = fieldJsonMap(S)');                       // the cloud copy we know = what we have now
  return app;
}
const calls = app => J(app.ctx.__calls);

test('save sends only the sections that changed, with who changed them', async () => {
  const app = setup();
  app.run(`S.roles.mojo[0] = 'NAD'; fbSave();`);
  await new Promise(r => setTimeout(r, 5));
  const c = calls(app);
  assert.equal(c.length, 1);
  assert.equal(c[0][0], 'update');
  const keys = Object.keys(c[0][2]).filter(k => !k.startsWith('_'));
  assert.deepEqual(keys, ['roles']);                               // soc, backups, ... are not sent
  assert.equal(c[0][2]['_by/roles'].n, 'WILSENT');
  assert.equal(c[0][2].roles.mojo[0], 'NAD');
});

test('nothing changed: nothing is sent; after a send the same state is not sent again', async () => {
  const app = setup();
  app.run('fbSave();');
  assert.equal(calls(app).length, 0);
  app.run(`S.soc[0].remark = 'x'; fbSave(); fbSave();`);
  await new Promise(r => setTimeout(r, 5));
  assert.equal(calls(app).length, 1);
});

test('a failed save is sent again next time', async () => {
  const app = setup();
  app.run(`fbDb = { ref: k => ({ update: v => Promise.reject({ code: 'NETWORK' }) }) }; S.ops.ARR = 'A1'; fbSave();`);
  await new Promise(r => setTimeout(r, 5));
  app.run(`fbDb = { ref: k => ({ update: v => { __calls.push(['update', k, v]); return Promise.resolve(); } }) }; fbSave();`);
  await new Promise(r => setTimeout(r, 5));
  const c = calls(app);
  assert.equal(c.length, 1);
  assert.equal(c[0][2].ops.ARR, 'A1');
});

test("someone else's change to another section is applied; my unsaved edit in my own section stays", () => {
  const app = setup();
  app.run(`S.soc[0].remark = 'mine, not saved yet'`);            // my edit, not saved yet
  app.ctx.__raw = { roles: Object.assign(sanitizeStateRoles(), {}), _by: { roles: { n: 'NAJMIE', c: 'other', at: 1 } } };
  function sanitizeStateRoles() { const r = J(app.run('S.roles')); r.mojo[1] = 'SYED'; return r; }
  app.ctx.__raw.soc = [{ flight: 'OD1', name: 'AMIR', time: '', remark: '' }];       // the cloud still has the old SOC
  const r = J(app.run('applyRemoteData(__raw)'));
  assert.deepEqual(r.took, ['roles']);
  assert.deepEqual(r.kept, []);
  assert.equal(app.run('S.roles.mojo[1]'), 'SYED');
  assert.equal(app.run('S.soc[0].remark'), 'mine, not saved yet');
  assert.equal(app.run('fieldJsonMap(S).soc !== _syncBase.soc'), true);              // and it is still mine to save
});

test('both people changed the same section: mine is kept and a warning names the other person', () => {
  const app = setup();
  app.run(`S.roles.mojo[0] = 'ME'`);
  const theirs = J(app.run('S.roles')); theirs.mojo[0] = 'THEM';
  app.ctx.__raw = { roles: theirs, _by: { roles: { n: 'NAJMIE', c: 'other', at: 1 } } };
  const r = J(app.run('applyRemoteData(__raw)'));
  assert.deepEqual(r.kept, ['roles']);
  assert.equal(app.run('S.roles.mojo[0]'), 'ME');
  app.run('liveNotice(applyRemoteData(__raw))');
  app.ctx.__raw2 = { roles: theirs, _by: { roles: { n: 'NAJMIE', c: 'other', at: 2 } } };
  app.run('S.roles.mojo[0] = "ME"; _syncBase = fieldJsonMap(S); S.roles.mojo[0] = "ME2"; liveNotice(applyRemoteData(__raw2))');
  assert.ok(J(app.ctx.__toasts).some(t => /NAJMIE changed roles at the same time/.test(t)));
});

test('my own save coming back is not treated as someone else\'s change', () => {
  const app = setup();
  app.run(`S.ops.ARR = 'A1'`);
  const mine = J(app.run('S.ops'));
  app.ctx.__raw = { ops: mine, soc: J(app.run('S.soc')), _by: { ops: { n: 'WILSENT', c: _clientIdOf(app), at: 1 } } };
  function _clientIdOf(a) { return a.run('_myClientId'); }
  const r = J(app.run('applyRemoteData(__raw)'));
  assert.deepEqual(r.took, []);
  assert.equal(app.run('S.ops.ARR'), 'A1');
  assert.equal(app.ctx.__renders || 0, 0);                         // no re-render for nothing
});

test('the toast shows the other person\'s name as safe text', () => {
  const app = setup();
  app.run(`liveNotice({ took: ['soc'], kept: [], who: { soc: '<img src=x onerror=1>' } })`);
  const t = J(app.ctx.__toasts).join(' ');
  assert.doesNotMatch(t, /</);
  assert.match(t, /changed SOC/);
});

test('the cloud has no record yet: the first save sends every section', async () => {
  const app = setup();
  app.run(`_syncBase = {}; fbSave();`);
  await new Promise(r => setTimeout(r, 5));
  const keys = Object.keys(calls(app)[0][2]).filter(k => !k.startsWith('_'));
  for (const f of ['roles', 'soc', 'pdsc', 'ops', 'backups']) assert.ok(keys.includes(f), f);
});
