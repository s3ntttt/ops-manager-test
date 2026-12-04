// Self-check, 5 Dec 2026: errors by priority (duplicate nicknames folded away), next month's sheet from the 25th,
// and a red dot on the menu for the admin.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { priority, nextMonthCheck } = require('../lib/admin');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('priority: script errors and failed saves need a look; duplicate names are usually on purpose', () => {
  assert.equal(priority({ kind: 'error', msg: 'x is not defined' }), 'high');
  assert.equal(priority({ kind: 'load', msg: 'Could not load /x.js' }), 'high');
  assert.equal(priority({ kind: 'promise', msg: 'boom' }), 'high');
  assert.equal(priority({ kind: 'notice', msg: 'Save failed: PERMISSION_DENIED' }), 'high');
  assert.equal(priority({ kind: 'notice', msg: '⚠ Duplicate name: MEON (2 staff)' }), 'low');
  assert.equal(priority({ kind: 'notice', msg: 'Roster sheet has no column for today' }), 'medium');
  assert.equal(priority({ kind: 'console', msg: 'warn' }), 'medium');
  assert.equal(priority({ kind: 'notice', msg: 'View-only login — changes are not saved' }), 'medium', 'a view login trying to edit is expected');
});

const okRows = async () => [['x']];
const staff = n => Array.from({ length: n }, (_, i) => ({ id: 'M' + i, fullName: 'NAME ' + i, shortName: 'N' + i }));

test('next month: only from the 25th; not set up = fail; reads the 1st for each group', async () => {
  assert.equal((await nextMonthCheck('2026-12-24', {}, { getRows: okRows, parse: () => [] })).status, 'info');
  const miss = await nextMonthCheck('2026-12-25', { '1226': { sid: 'a', tab: 'KUL/1226/R0' } }, { getRows: okRows, parse: () => [] });
  assert.equal(miss.status, 'fail'); assert.match(miss.detail, /Jan 2027 is not set up yet: CONFIG → \+ ADD MONTH/);
  const seen = [];
  const ok = await nextMonthCheck('2026-12-28', { '0127': { sid: 's', tab: 'KUL/0127/R0' } }, { getRows: okRows, parse: (rows, iso, g) => { seen.push(iso + g); return staff(30); } });
  assert.equal(ok.status, 'ok'); assert.deepEqual(seen, ['2027-01-01C', '2027-01-01D']);
  assert.match(ok.detail, /Jan 2027, tab KUL\/0127\/R0: C: 30 staff · D: 30 staff/);
});

test('next month: blank names = fail (layout changed); nobody for the 1st = warn; unreadable tab = fail', async () => {
  const cfg = { '0127': { sid: 's', tab: 'T' } };
  const blank = await nextMonthCheck('2026-12-26', cfg, { getRows: okRows, parse: () => [{ id: 'M1', fullName: 'M1', shortName: '' }].concat(staff(5)) });
  assert.equal(blank.status, 'fail'); assert.match(blank.detail, /1 WITHOUT A NAME → the sheet layout may have changed/);
  assert.equal((await nextMonthCheck('2026-12-26', cfg, { getRows: okRows, parse: () => [] })).status, 'warn');
  const bad = await nextMonthCheck('2026-12-26', cfg, { getRows: async () => { throw new Error('Sheets: not found'); }, parse: () => [] });
  assert.equal(bad.status, 'fail'); assert.match(bad.detail, /Sheets: not found/);
  // November → December, same year
  assert.match((await nextMonthCheck('2026-11-25', {}, { getRows: okRows, parse: () => [] })).detail, /Dec 2026/);
});

test('Self-check page groups errors by priority; only "Needs a look" is open', () => {
  const js = read('public/admin/admin.js');
  assert.match(js, /var PRIO = \[\["high", "Needs a look", true\], \["medium", "Worth knowing", false\], \["low", "Usually on purpose/);
  assert.match(js, /sec\.open = p\[2\] && items\.length > 0;/);
  assert.match(js, /localStorage\.setItem\("ops_admin_seen"/);
  assert.match(read('lib/admin.js'), /errors: l\.errors\.map\(e => \(\{ \.\.\.e, prio: priority\(e\) \}\)\)/);
});

test('menu: red dot only for an admin, from /api/admin/status (failed checks, or new errors needing a look)', () => {
  const js = read('public/shared/side-menu.js');
  assert.match(js, /win\.fetch\("\/api\/admin\/status"/);
  assert.match(js, /if \(d && d\.highLast > seen\) why\.push\("New errors to look at"\);/);
  assert.match(js, /dot = \{ on: !!why\.length && isAdminLogin\(\)/);
  assert.match(read('lib/admin.js'), /app\.get\('\/api\/admin\/status', requireAuth, requireAdmin,/);
});

test('roster: a tab clicked while the roster is loading does not throw (no panel yet)', () => {
  const { loadApp } = require('./helpers');
  const app = loadApp();
  assert.doesNotThrow(() => app.run("switchTab('wo')"));
  assert.equal(app.run('S.tab'), 'wo', 'the choice is kept for when the panels come back');
});
