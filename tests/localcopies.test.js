// Old shift copies kept in the browser are deleted at startup; recent ones and other settings stay.
const test = require('node:test');
const assert = require('node:assert');
const { loadApp } = require('./helpers');

function fakeStore(keys) {
  const m = new Map(keys.map(k => [k, '{}']));
  return {
    get length() { return m.size; },
    key: i => [...m.keys()][i] ?? null,
    removeItem: k => m.delete(k),
    keys: () => [...m.keys()].sort(),
  };
}

test('copies older than 14 days are removed, recent ones and other keys kept', () => {
  const app = loadApp();
  const store = fakeStore([
    'ops_ls_shifts/2026-11-01_C_DAY',
    'ops_ls_shifts/2026-11-20_D_NIGHT',
    'ops_ls_shifts/2026-11-21_C_DAY',
    'ops_ls_shifts/2026-12-05_C_NIGHT',
    'ops_ls_shifts/2026-12-06_C_DAY',
    'ops_view_mode',
    'ops_board_list',
    'ops_ls_shifts/oddname',
  ]);
  const removed = app.ctx.cleanOldLocalCopies(store, new Date(2026, 11, 5, 0, 30), 14);
  assert.strictEqual(removed, 2);
  assert.deepStrictEqual(store.keys(), [
    'ops_board_list',
    'ops_ls_shifts/2026-11-21_C_DAY',
    'ops_ls_shifts/2026-12-05_C_NIGHT',
    'ops_ls_shifts/2026-12-06_C_DAY',
    'ops_ls_shifts/oddname',
    'ops_view_mode',
  ]);
});

test('a broken or missing storage does not stop the page from starting', () => {
  const app = loadApp();
  assert.strictEqual(app.ctx.cleanOldLocalCopies({ get length() { throw new Error('blocked'); } }), 0);
  assert.strictEqual(app.ctx.cleanOldLocalCopies(undefined), 0);
});

test('startup calls the clean-up', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'js', '99-main.js'), 'utf8');
  assert.match(src, /\(function init\(\)\{\s*cleanOldLocalCopies\(\);/);
});
