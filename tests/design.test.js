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

test('the KUL board has real dark colours (no whole-page invert) and prints light', () => {
  assert.doesNotMatch(read('public/kul/index.html'), /data-dark-mode="invert"/);
  assert.doesNotMatch(read('public/kul/kul.css'), /filter: invert/);
  assert.match(read('public/kul/kul.css'), /@media screen \{\s*body\.dark/);
  assert.match(read('public/kul/kul.css'), /body\.dark tr\.hl-amber td \{ background: #3A2C12/);
  assert.match(read('public/shared/base.css'), /@media print \{\s*body\.dark \{/);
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

test('one tap size: every page\'s buttons reach 44px on a phone or tablet (small in-card buttons stay smaller)', () => {
  const base = read('public/shared/base.css');
  const touch = base.slice(base.indexOf('@media (pointer: coarse)'));
  for (const cls of ['.bd-btn', '.sc-btn', '.btn-primary', '.btn-secondary', '.hp-show', '.bd-tab', '.menu-btn'])
    assert.ok(touch.includes(cls), 'not sized for a finger: ' + cls);
  // the menu button is three stacked lines: centring them like the other buttons collapses them to nothing
  assert.doesNotMatch(base.match(/body \.bd-btn[^{]*\{[^}]*align-items: center[^}]*\}/)[0], /\.menu-btn/);
  assert.match(touch, /min-height: 44px/);
  assert.match(touch, /html\.mode-phone body \.btn \{ min-height: 44px; \}/);
  assert.match(touch, /\.btn-sm[^}]*min-height: 36px/);                      // inside a staff card: left small on purpose
  assert.match(base, /body \.bd-btn, body \.sc-btn, body \.hp-show \{ font-size: 13px; \}/);
});

test('one "working" state: opsBusy locks a button, spins, and a second tap does nothing', () => {
  const menu = read('public/shared/side-menu.js');
  assert.match(menu, /win\.opsBusy = function \(btn, promise\)/);
  assert.match(menu, /if \(btn\.classList\.contains\("ops-busy"\)\) return function \(\) \{\};/);
  assert.match(read('public/shared/base.css'), /\.ops-busy \{[^}]*pointer-events: none/);
  // wired into every slow action
  assert.match(read('public/kul/kul-board.js'), /window\.opsBusy\(ev\.currentTarget\)/);          // Build
  assert.match(read('public/board/board.js'), /function busy\(ev, p\) \{ if \(window\.opsBusy\)/); // Download / Share / Handover
  assert.match(read('public/admin/admin.js'), /window\.opsBusy\(\$\("scRun"\)\)/);                 // Run checks
  assert.match(read('public/index.html'), /opsBusy\(this, loadRoster\(\)\)/);                      // Load roster
});

test('KUL: the boxes fold after a build, with a way back to them and to the board', () => {
  const js = read('public/kul/kul-board.js'), css = read('public/kul/kul.css'), html = read('public/kul/index.html');
  assert.match(js, /foldInputs\(true\);/);
  assert.match(js, /closest\("\.input-card > h2"\)/);                        // a heading opens its own box again
  assert.match(css, /\.input-card\.folded > \*:not\(h2\) \{ display: none; \}/);
  assert.match(html, /id="jumpBtn"/); assert.match(html, /id="openInputsBtn"/);
});

test('KUL board on a phone or tablet: the header row and the REG column stay in view, and printing is untouched', () => {
  const css = read('public/kul/kul.css');
  const touch = css.slice(css.indexOf('@media (pointer: coarse)'), css.indexOf('/* a validation line'));
  assert.match(touch, /\.table-scroll thead th \{ position: sticky; top: 0;/);
  assert.match(touch, /\.table-scroll th:first-child, \.table-scroll td:first-child \{ position: sticky; left: 0;/);
  assert.match(touch, /tbody td:first-child \{ background: var\(--card\); \}/);   // not see-through while scrolling
  const print = css.slice(css.indexOf('@media print'));
  assert.match(print, /\.table-scroll th, \.table-scroll td \{ position: static !important; \}/);
});

test('KUL: a validation line finds its flight or registration, and ordinary words are not mistaken for one', () => {
  const js = read('public/kul/kul-board.js');
  const src = js.slice(js.indexOf('const REPORT_WORDS'), js.indexOf('function boardRowFor'));
  const ctx = { Set };
  new Function('ctx', 'with (ctx) { ' + src + '; ctx.reportToken = reportToken; }')(ctx);
  assert.equal(ctx.reportToken('1 negative turnaround(s): OD643'), 'OD643');
  assert.equal(ctx.reportToken('9M-LRV has no departure'), '9M-LRV');
  assert.equal(ctx.reportToken('PK-LAJ charter'), 'PK-LAJ');
  assert.equal(ctx.reportToken('LFG and LFJ SOC were not plotted'), 'LFG');
  assert.equal(ctx.reportToken('MY 5003 arrives late'), 'MY5003');
  assert.equal(ctx.reportToken('Data checks: all 4 passed'), '');            // nothing to jump to
  assert.equal(ctx.reportToken('BAY not loaded yet'), '');
  // a word like OPS can still slip through the three-letter guess, so a line only becomes tappable when
  // boardRowFor() finds the aircraft on the board (it needs a "-" in front for a three-letter token)
  const js2 = read('public/kul/kul-board.js');
  assert.match(js2, /const needle = \/\^\[A-Z\]\{3\}\$\/\.test\(t\) \? "-" \+ t : t;/);
  assert.match(js2, /l\.classList\.toggle\("report-link", on\)/);
  assert.match(js2, /linkReport\(\);\s*foldInputs\(true\);/);
});

test('readable in daylight: amber buttons carry black text and status green is dark enough (both pass 4.5:1)', () => {
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const L = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
  const ratio = (a, b) => (Math.max(L(a), L(b)) + 0.05) / (Math.min(L(a), L(b)) + 0.05);
  const base = read('public/shared/base.css');
  const green = base.match(/:root \{[\s\S]*?--green:(#[0-9A-Fa-f]{6})/)[1];
  const amber = base.match(/:root \{[\s\S]*?--amber:(#[0-9A-Fa-f]{6})/)[1];
  assert.ok(ratio(green, '#FFFFFF') >= 4.5, 'green text on white: ' + ratio(green, '#FFFFFF').toFixed(2));
  assert.ok(ratio('#000000', amber) >= 4.5);
  for (const [f, sel] of [['public/board/board.css', '.bd-primary'], ['public/board/board.css', '.bd-tab.on'], ['public/board/board.css', '.bd-chip.armed'],
                          ['public/admin/admin.css', '.sc-primary'], ['public/help/help.css', '.hp-tour, .hp-show'], ['public/kul/kul.css', '.btn-primary']]) {
    const css = read(f), i = css.indexOf(sel + ' {'), rule = css.slice(i, css.indexOf('}', i));
    assert.ok(i >= 0, f + ' ' + sel);
    assert.match(rule, /color: ?#000/, f + ' ' + sel + ' should use black text on amber');
  }
});

// 6 Dec 2026: the SOC reader found no boxes in a chart picture and nothing told anyone, because nothing crashed.
test('glitches (a step that silently produced nothing) reach Self-check as "needs a look"', () => {
  const log = read('public/shared/errlog.js');
  assert.match(log, /win\.opsGlitch = function \(what, details\) \{ report\("glitch", what, \{ stack: text\(details\) \}\); \};/);
  const { priority } = require('../lib/admin');
  assert.equal(priority({ kind: 'glitch', msg: 'SOC reader found no SOC in a chart picture' }), 'high');
  const kul = read('public/kul/kul-board.js');
  assert.match(kul, /opsGlitch\("SOC reader found no SOC in a chart picture"/);
  assert.match(kul, /opsGlitch\("SOC reader could not read an aircraft name"/);
  assert.match(kul, /opsGlitch\("SOC reader could not read a chart picture"/);
  assert.match(kul, /opsGlitch\("A PDF could not be read"/);
  assert.match(kul, /opsGlitch\("A PDF gave no text"/);
  assert.match(kul, /opsGlitch\("Movement plan read but no flights found"/);
  assert.match(kul, /async function extractPdfText\(file\) \{\s*let text;\s*try \{ text = await extractPdfTextRaw\(file\); \}/);
  const roster = read('public/js/04-roster-parse.js');
  assert.match(roster, /opsGlitch\('Roster read but no staff found'/);
  assert.match(roster, /opsGlitch\('Roster has staff without a name'/);
  // the message stays the same each time (no file names in it), so a repeat is counted instead of alerting again
  for (const m of kul.matchAll(/opsGlitch\("([^"]+)"/g)) assert.doesNotMatch(m[1], /\$\{/);
});

test('design: hidden buttons stay hidden (the tap-size rule must not override the hidden attribute)', () => {
  const css = require('fs').readFileSync(require('path').join(__dirname, '../public/shared/base.css'), 'utf8');
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
});
