const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createSheetAllow } = require('../lib/sheet-allow');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const A = '1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', B = '1bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', DEF = read('public/js/02-state.js').match(/sid:'([^']+)'/)[1];

function mk({ configs = { '1226': { sid: A, tab: 'KUL/1226/R0' } }, configured = true, fail = false } = {}) {
  let t = 0, reads = 0;
  const allow = createSheetAllow({ isConfigured: () => configured, env: {}, now: () => t,
    fetchConfigs: async () => { reads++; if (fail) throw new Error('db down'); return configs; } });
  return { allow, tick: ms => { t += ms; }, reads: () => reads, configs };
}

test('sheet reader: sheets in the CONFIG list and the built-in default are allowed; others refused', async () => {
  const x = mk();
  assert.equal((await x.allow.isAllowed(A, { mode: 'edit' })).ok, true);
  assert.equal((await x.allow.isAllowed(DEF, { mode: 'view' })).ok, true);
  const r = await x.allow.isAllowed(B, { mode: 'edit' });
  assert.equal(r.ok, false); assert.equal(r.why, 'not-listed');
});

test('sheet reader: the admin may read any sheet (to try a new month before saving it)', async () => {
  assert.equal((await mk().allow.isAllowed(B, { mode: 'edit', admin: true })).ok, true);
});

test('sheet reader: anything that is not a sheet ID is refused before it reaches Google', async () => {
  for (const bad of ['', '../x', 'abc', A + '/values', A + '?key=1'])
    assert.equal((await mk().allow.isAllowed(bad, { admin: true })).why, 'bad', bad);
});

test('sheet reader: a sheet the admin just added is picked up; the list is cached', async () => {
  const x = mk();
  await x.allow.isAllowed(A, {});
  x.configs['0127'] = { sid: B, tab: 'KUL/0127/R0' };
  x.tick(60 * 1000);
  assert.equal((await x.allow.isAllowed(B, {})).ok, true);
  const n = x.reads();
  await x.allow.isAllowed(A, {});
  assert.equal(x.reads(), n);                                   // no extra database read for a listed sheet
});

test('sheet reader: if the CONFIG list cannot be read, the roster still loads', async () => {
  assert.equal((await mk({ configured: false }).allow.isAllowed(B, {})).ok, true);
  assert.equal((await mk({ fail: true }).allow.isAllowed(B, {})).ok, true);
});

test('server uses the allow-list; database rules: only the admin may write the CONFIG list', () => {
  assert.match(read('server.js'), /const allow = await sheetAllow\.isAllowed\(sid, req\.user\);/);
  const rules = JSON.parse(read('FIREBASE_SECURITY.md').match(/```json\n([\s\S]*?)```/)[1]).rules;
  assert.ok(rules.settings.sheetConfigs['.write'].startsWith('auth.token.admin == true'), 'auth.token.admin == true');
  assert.equal(rules.settings['.write'], undefined);             // a write rule on the parent would override the child
  assert.ok(rules.settings['.read'].startsWith('auth.token.mode != null'), 'auth.token.mode != null');
});
