// One look across the four pages (Dec 2026): one set of colours and one set of movements, in /shared/base.css and
// /shared/motion.js. Before this each page had its own colours (three greens, two backgrounds, a blue accent on the
// KUL board) and only the Roster had any motion.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const PAGES = [
  ['public/index.html', 'css/style.css'],
  ['public/kul/index.html', '/kul/kul.css'],
  ['public/board/index.html', '/board/board.css'],
  ['public/admin/index.html', '/admin/admin.css'],
  ['public/help/index.html', '/help/help.css'],
];

test('every page loads the shared colours before its own stylesheet, and the shared motion', () => {
  for (const [page, own] of PAGES) {
    const h = read(page);
    const base = h.indexOf('/shared/base.css'), mine = h.indexOf('href="' + own + '"');
    assert.ok(base > 0, page + ': no /shared/base.css');
    assert.ok(base < mine, page + ': base.css must come before ' + own);
    assert.match(h, /<script src="\/shared\/motion\.js"><\/script>/, page + ': no /shared/motion.js');
    assert.match(h, /fonts\.googleapis\.com[^"]*Inter/, page + ': the app font is not loaded');
  }
});

test('one source of colour: no page stylesheet sets its own chrome colour', () => {
  // the only hex allowed in a page's :root is the Plot Board's name colours, which board.js also draws into the picture
  const ALLOWED = { 'public/board/board.css': ['#1D4ED8', '#15803D'] };
  for (const f of ['public/board/board.css', 'public/admin/admin.css', 'public/help/help.css', 'public/kul/kul.css']) {
    // the aliases sit on body, not :root: a variable defined on :root resolves against :root, so dark mode would never reach it
    const css = read(f), m = css.match(/\bbody\s*\{[^}]*--[\s\S]*?\}/);
    assert.ok(m, f + ': no colour block');
    assert.doesNotMatch(css, /:root\s*\{[^}]*--/, f + ': colours on :root never follow dark mode; put them on body');
    const hexes = (m[0].match(/#[0-9A-Fa-f]{3,8}\b/g) || []).filter(h => !(ALLOWED[f] || []).includes(h));
    assert.deepEqual(hexes, [], f + ': these colours should come from base.css: ' + hexes.join(', '));
    assert.doesNotMatch(css, /body\.dark\s*\{\s*--/, f + ': dark colours belong in base.css');
  }
  const style = read('public/css/style.css');
  assert.doesNotMatch(style, /^:root\{/m, 'style.css: the tokens moved to base.css');
  assert.doesNotMatch(style, /^body\.dark\{/m, 'style.css: dark mode moved to base.css');
  const base = read('public/shared/base.css');
  for (const v of ['--bg', '--surf', '--b', '--txt', '--amber', '--green', '--red', '--blue', '--r', '--ui'])
    assert.match(base, new RegExp('\\' + v + ':'), 'base.css is missing ' + v);
});

test('the KUL board keeps its own dark mode (whole-page invert), so base.css leaves its colours light', () => {
  assert.match(read('public/kul/index.html'), /data-dark-mode="invert"/);
  assert.match(read('public/kul/kul.css'), /html\.kul-dark \{ filter: invert\(1\)/);
  assert.match(read('public/shared/base.css'), /html\[data-dark-mode="invert"\] body\.dark \{/);
});

test('the Plot Board name colours still match what board.js draws into the picture', () => {
  const css = read('public/board/board.css'), js = read('public/board/board.js');
  assert.match(css, /--bd-blue:#1D4ED8/); assert.match(css, /--bd-green:#15803D/);
  assert.match(js, /col === "arr" \? "#1D4ED8" : col === "cert" \? "#15803D" : "#fff"/);
});

test('the shared motion gives every page the same tap feedback, and hides nothing if it fails to run', () => {
  const js = read('public/shared/motion.js');
  assert.match(js, /\.bd-btn,\.sc-btn/);                       // the other pages' buttons, not just the Roster's
  assert.match(js, /classList\.add\("rv"\)/);                   // "rise in" is added by script...
  assert.doesNotMatch(read('public/shared/base.css'), /^\.sc-card\s*\{[^}]*opacity:0/m);   // ...never in the stylesheet
  assert.doesNotMatch(read('public/js/08c-motion.js'), /function motionRipple/);           // no second ripple
});

test('the printed KUL board table keeps the system font, so the columns do not re-wrap', () => {
  const css = read('public/kul/kul.css');
  const t = css.slice(css.indexOf('\n  table {'), css.indexOf('\n  th, td'));
  assert.match(t, /font-family: -apple-system/);
});
