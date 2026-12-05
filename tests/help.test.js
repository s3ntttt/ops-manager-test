const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const helpHtml = read('public/help/index.html');
const HELP_JS = read('public/help/help.js');

test('help page: uses the shared menu and its own css/js, nothing from public/js', () => {
  assert.match(helpHtml, /<link rel="stylesheet" href="\/shared\/side-menu\.css"/);
  assert.match(helpHtml, /<script src="\/shared\/side-menu\.js"><\/script>/);
  assert.match(helpHtml, /<link rel="stylesheet" href="\/help\/help\.css"/);
  assert.match(helpHtml, /<script src="\/help\/help\.js"><\/script>/);
  assert.equal((helpHtml.match(/id="menuSlot"/g) || []).length, 1);
  assert.doesNotMatch(helpHtml, /src="\/?js\//, 'the How to page must not load the roster scripts');
});

test('help page: every topic the menu links to exists, and topic ids are unique', () => {
  const ids = [...helpHtml.matchAll(/<details id="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'duplicate topic id');
  for (const id of ['roster', 'kul', 'board']) assert.ok(ids.includes(id), 'missing topic #' + id);
  assert.ok(ids.length >= 10);
});

// If a button is renamed in the app, the How to text that names it is now wrong. This test makes that rename fail
// until the How to page is updated too. Each entry: the label as written in the help page, and the file that must still show it.
test('help page: the buttons it names still exist with the same label', () => {
  const labels = [
    ['⟳ LOAD ROSTER', 'public/index.html'],
    ['SAVED ROSTERS', 'public/index.html'],
    ['⇄ SWAP / TRANSFER', 'public/js/05-render.js'],
    ['BACKUP MANPOWER', 'public/js/05-render.js'],
    ['+ ADD', 'public/js/05-render.js'],
    ['✎ TOWER STAFF', 'public/index.html'],
    ['✎ TRAINEES', 'public/index.html'],
    ['✎ ASSIGN ROLES', 'public/js/05c-summary.js'],
    ['📋 PASTE ALLOCATION', 'public/js/05c-summary.js'],
    ['🔍 PARSE &amp; PREVIEW', 'public/index.html'],
    ['✓ APPLY ROLES', 'public/js/06b-briefing-alloc.js'],
    ['📤 GENERATE TEXT', 'public/js/05c-summary.js'],
    ['📋 COPY', 'public/index.html'],
    ['📸 PRE-PLAN SNAPSHOT', 'public/js/05c-summary.js'],
    ['📤 SHARE', 'public/js/08b-preplan-image.js'],
    ['⬇ DOWNLOAD', 'public/js/08b-preplan-image.js'],
    ['📝 COPY TEXT', 'public/js/08b-preplan-image.js'],
    ['⋯ MORE', 'public/index.html'],
    ['☁ SYNC', 'public/index.html'],
    ['🗑 RESET', 'public/index.html'],
    ['🚫 HIDDEN', 'public/index.html'],
    ['📸 SNAP', 'public/index.html'],
    ['📋 LOG', 'public/index.html'],
    ['🔖 ADP', 'public/index.html'],
    ['📲 INSTALL', 'public/index.html'],
    ['🖥 DESKTOP VIEW', 'public/index.html'],
    ['Build &amp; Validate Board', 'public/kul/index.html'],
    ['Upload photo to this board', 'public/board/index.html'],
    ['Refresh names', 'public/board/index.html'],
    ['Delete selected', 'public/board/index.html'],
    ['Arrival / normal', 'public/board/index.html'],
    ['Download all', 'public/board/index.html'],
    ['ARRIVAL (blue)', 'public/board/index.html'],
  ];
  const plain = s => s.replace(/&amp;/g, '&');
  for (const [label, file] of labels) {
    assert.ok(helpHtml.includes(label), 'How to page no longer mentions: ' + label + ' (remove it from this list)');
    const src = read(file);
    assert.ok(src.includes(label) || src.includes(plain(label)), `"${plain(label)}" is not in ${file} any more: update the How to page`);
  }
});

// ── help.js in a tiny fake page ──
function runHelp(hash = '') {
  const mk = (tag, id, text) => {
    const cls = new Set();
    return { tagName: tag, id, open: false, textContent: text || '', hidden: false,
      classList: { toggle(c, on) { on ? cls.add(c) : cls.delete(c); }, contains: c => cls.has(c) }, cls };
  };
  const g1 = mk('H2', '', 'Roster'), a = mk('DETAILS', 'roster', 'Load the roster LOAD ROSTER'), b = mk('DETAILS', 'backups', 'Add backup manpower');
  const g2 = mk('H2', '', 'Other'), c = mk('DETAILS', 'board', 'Plot Board photo');
  const order = [g1, a, b, g2, c];
  order.forEach((el, i) => { el.nextElementSibling = order[i + 1] || null; });
  const box = { value: '', listeners: {}, addEventListener(t, fn) { this.listeners[t] = fn; } };
  const none = { hidden: true };
  const byId = { roster: a, backups: b, board: c, hpSearch: box, hpNone: none };
  const document = {
    getElementById: id => byId[id] || null,
    querySelectorAll: sel => (sel.includes('details') ? [a, b, c] : [g1, g2]),
  };
  const win = { location: { hash }, addEventListener() {} };
  vm.runInContext(HELP_JS, vm.createContext({ window: win, document }), { filename: 'help.js' });
  return { a, b, c, g1, g2, box, none };
}

test('help.js: a link with #topic opens that topic only', () => {
  const p = runHelp('#board');
  assert.equal(p.c.open, true);
  assert.equal(p.a.open, false);
  assert.equal(runHelp('#nope').a.open, false, 'unknown topic: nothing breaks, nothing opens');
});

test('help.js: search shows and opens matches, hides empty groups, shows "nothing matches"', () => {
  const p = runHelp();
  p.box.value = 'backup'; p.box.listeners.input();
  assert.ok(p.b.open && !p.b.cls.has('hp-hidden'));
  assert.ok(p.a.cls.has('hp-hidden') && p.c.cls.has('hp-hidden'));
  assert.ok(!p.g1.cls.has('hp-hidden') && p.g2.cls.has('hp-hidden'));
  assert.equal(p.none.hidden, true);
  p.box.value = 'zzzz'; p.box.listeners.input();
  assert.equal(p.none.hidden, false);
  p.box.value = ''; p.box.listeners.input();
  assert.ok(![p.a, p.b, p.c].some(d => d.cls.has('hp-hidden') || d.open), 'clearing the search shows all, closed');
});

test('How to and the tours are for everyone: no admin-only features (CONFIG, Self-check) are described', () => {
  const fs = require('fs'), path = require('path');
  for (const f of ['public/help/index.html', 'public/help/help.js', 'public/shared/tour.js']) {
    const s = fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    const text = s.replace(/^\s*if \(\/\^\\\/\(help\|admin\)[^\n]*$/m, '');      // the line that keeps the tour off the help/admin pages
    assert.doesNotMatch(text, /CONFIG|Config\b|Self-check|SELF-CHECK/, f);
  }
});
