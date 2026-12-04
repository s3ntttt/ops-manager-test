// The FGS list is ONE list for every date, shift and group: an aircraft keyed in stays until someone removes it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadApp } = require('./helpers');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

// the real app code, with a tiny fake database
function withDb({ view = false } = {}) {
  const app = loadApp({});
  const db = { sets: [], listener: null };
  app.ctx.__db = db;
  app.run(`fbReady=true; isViewOnly=()=>${view};
    fbDb={ ref:p=>({ set:v=>{ __db.sets.push([p, v==null?null:JSON.parse(JSON.stringify(v))]); return Promise.resolve(); },
                     on:(t,fn)=>{ __db.listener=fn; } }) };`);
  const push = v => db.listener({ val: () => v, exists: () => v != null });
  return { app, db, push, fgs: () => JSON.parse(app.run('JSON.stringify(S.fgs)')), sets: () => JSON.parse(JSON.stringify(db.sets)) };
}

test('FGS: not saved per shift any more, and a new date / RESET does not empty it', () => {
  const core = read('public/js/01-core-auth-sync.js');
  const fields = core.match(/const SAVE_FIELDS=\[([^\]]*)\]/)[1];
  assert.doesNotMatch(fields, /'fgs'/);
  assert.match(core, /function fbSave\(\)\{[^}]*\}\s*saveFgsIfChanged\(\);/);
  const reset = core.slice(core.indexOf('async function clearDateData'), core.indexOf('S.roles      = {', core.indexOf('async function clearDateData')));
  assert.doesNotMatch(reset, /S\.fgs\s*=/, 'RESET keeps the FGS list');
  assert.match(reset, /The FGS list is kept/);
  assert.doesNotMatch(read('public/js/04-roster-parse.js'), /S\.fgs\s*=\s*\[/, 'loading a roster keeps the FGS list');
  assert.match(core, /loadFgsList\(\);/);
});

test('FGS: loads the saved list, saves only when it changed, and never before the list was read', () => {
  const t = withDb();
  t.app.run("S.fgs=[{reg:'9M-LNA',remark:''}]; saveFgsIfChanged()");
  assert.deepEqual(t.sets(), [], 'not read yet: no write (a blank page must not overwrite the list)');
  t.app.run('loadFgsList()');
  t.push([{ reg: '9m-lnb', remark: 'till 10 dec' }, { reg: '', remark: '' }]);
  assert.deepEqual(t.fgs(), [{ reg: '9M-LNB', remark: 'till 10 dec' }]);
  t.app.run('saveFgsIfChanged()');
  assert.deepEqual(t.sets(), [], 'unchanged: nothing written');
  t.app.run("S.fgs.push({reg:'9m-lrg',remark:''}); saveFgsIfChanged()");
  assert.deepEqual(t.sets(), [['settings/fgs', [{ reg: '9M-LNB', remark: 'till 10 dec' }, { reg: '9M-LRG', remark: '' }]]]);
  t.push([{ reg: '9M-LNB', remark: 'till 10 dec' }, { reg: '9M-LRG', remark: '' }]);   // our own save coming back
  assert.equal(t.fgs().length, 2);
  t.app.run("S.fgs=[{reg:'',remark:''}]; saveFgsIfChanged()");
  assert.deepEqual(t.sets()[1], ['settings/fgs', null], 'removing the last aircraft clears the list');
});

test('FGS: a change made on another device shows here (unless we are in the middle of our own edit)', () => {
  const t = withDb();
  t.app.run('loadFgsList()');
  t.push([{ reg: '9M-LNA', remark: '' }]);
  t.push([{ reg: '9M-LNA', remark: '' }, { reg: '9M-LNC', remark: '' }]);
  assert.deepEqual(t.fgs().map(f => f.reg), ['9M-LNA', '9M-LNC']);
  t.app.run("S.fgs[0].remark='typing'");                  // unsaved local edit
  t.push([{ reg: '9M-LND', remark: '' }]);
  assert.equal(t.fgs()[0].remark, 'typing', 'our edit is kept; it is saved next');
});

test('FGS: the first time, the rows already typed in a shift become the shared list', () => {
  const t = withDb();
  t.app.run('loadFgsList()');
  t.push(null);                                            // nothing saved in settings/fgs yet
  t.app.run("adoptLegacyFgs({fgs:[{reg:'9M-LRQ',remark:'old'}]})");
  assert.deepEqual(t.fgs(), [{ reg: '9M-LRQ', remark: 'old' }]);
  assert.deepEqual(t.sets(), [['settings/fgs', [{ reg: '9M-LRQ', remark: 'old' }]]]);
  t.app.run("adoptLegacyFgs({fgs:[{reg:'9M-XXX',remark:''}]})");
  assert.deepEqual(t.fgs().map(f => f.reg), ['9M-LRQ'], 'only once');
});

test('FGS: a view-only login sees the list but never writes it', () => {
  const t = withDb({ view: true });
  t.app.run('loadFgsList()');
  t.push([{ reg: '9M-LNA', remark: '' }]);
  t.app.run("S.fgs.push({reg:'9M-LNB',remark:''}); saveFgsIfChanged(); adoptLegacyFgs({fgs:[{reg:'9M-Z',remark:''}]})");
  assert.deepEqual(t.sets(), []);
});
