// Motion picked from the demo (Dec 2026): cards react, saving spinner/tick, online dot, touch ripple, tab bar, loading placeholders.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadApp } = require('./helpers');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('motion: renderAll and switchTab are wrapped (and still work in the sandbox)', () => {
  const app = loadApp();
  assert.match(app.run('renderAll.toString()'), /motionSnapCards\(\)/);
  assert.match(app.run('switchTab.toString()'), /placeTabBar\(\)|motionRevealSummary\(\)/);
  app.run("switchTab('summary')");
  assert.equal(app.run('S.tab'), 'summary');
});

test('motion: everything is skipped when the device asks for reduced motion', () => {
  const js = read('public/js/08c-motion.js'), css = read('public/css/style.css');
  const shared = read('public/shared/motion.js'), base = read('public/shared/base.css');
  assert.match(js, /prefers-reduced-motion: reduce/);
  assert.match(js, /function motionAnimateCards\(before\)\{\s*if\(!MOTION_OK\) return;/);
  assert.match(js, /function motionEnterCards\(\)\{\s*if\(!MOTION_OK\) return;/);
  assert.match(js, /const snap=\(MOTION_OK&&root&&window\.opsRollSnap\)/);
  assert.match(shared, /prefers-reduced-motion: reduce/);          // the shared ripple and reveal stop too
  assert.match(shared, /if \(!OK\) return;/);
  assert.match(base, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\{\s*\.card-changed/);
});

test('motion: saving shows a spinner then a tick; the online chip gets a dot only when others are here; loading shows card shapes', () => {
  assert.match(read('public/js/01-core-auth-sync.js'), /el\.innerHTML='<span class="sv-spin"><\/span>Saving…'[\s\S]*?el\.innerHTML='<span class="sv-tick">✓<\/span>Saved '/);
  assert.match(read('public/js/08-tools.js'), /if\(multi && typeof document\.createElement==='function'\)\{ const d=document\.createElement\('span'\); d\.className='pres-dot'/);
  assert.match(read('public/js/06-actions-modals.js'), /class="skel-grid"/);
  assert.match(read('public/js/06-actions-modals.js'), /Fetching from Google Sheets\.\.\./);
});

test('online chip: entries with no name are never shown as "?"; the same person on two devices counts once', () => {
  const app = loadApp();
  const chip = { style: {}, textContent: '', title: '', cls: new Set(), classList: { toggle(c, on) { on ? chip.cls.add(c) : chip.cls.delete(c); } }, insertBefore() {} };
  app.els['presence-chip'] = chip;
  app.run(`_presData = { a: { name: 'WILSENT', mode: 'edit' }, b: { sec: 'SOC', secAt: 1 }, c: { name: 'WILSENT', mode: 'edit' } }; renderPresence();`);
  assert.equal(chip.textContent, '👁 Only you');
  assert.ok(!chip.cls.has('multi'));
  app.run(`_presData = { a: { name: 'WILSENT', mode: 'edit' }, b: { sec: 'SOC', secAt: 1 }, d: { name: 'NAJMIE', mode: 'view' } }; renderPresence();`);
  assert.equal(chip.textContent, 'NAJMIE (view), WILSENT');
  assert.ok(chip.cls.has('multi'));
  assert.doesNotMatch(chip.textContent, /\?/);
});

test('presence: every write carries the name, and it is written again after the connection comes back', () => {
  const js = read('public/js/08-tools.js');
  assert.match(js, /function presenceWrite\(\)\{[\s\S]*?_presRef\.onDisconnect\(\)\.remove\(\);[\s\S]*?name:/);
  assert.doesNotMatch(js, /_presRef\.update\(/);
  assert.match(js, /fbDb\.ref\('\.info\/connected'\)\.on\('value',s=>\{ if\(s\.val\(\)===true&&_presRef\) presenceWrite\(\); \}\)/);
});

test('motion demo 2: menu ✕ + stagger, pop-open windows, badge flip, toast bar, tab bump, swipe, pull to refresh, Summary reveal, done burst', () => {
  const css = read('public/css/style.css'), menuCss = read('public/shared/side-menu.css'), menuJs = read('public/shared/side-menu.js'), js = read('public/js/08c-motion.js');
  assert.match(menuCss, /\.menu-btn\.open span:nth-child\(1\)/);
  assert.match(menuJs, /b\.classList\.toggle\("open", !!open\)/);
  assert.match(menuJs, /win\.opsDone = function/);
  assert.match(menuCss, /details::details-content\{height:0/);
  assert.match(css, /\.overlay\.show \.modal\{animation:modalPop/);
  assert.match(css, /\.badge\.badge-in/);
  assert.match(read('public/js/01-core-auth-sync.js'), /<span class="t-prog" style="animation-duration:'\+ms\+'ms"><\/span>/);
  assert.match(js, /function motionBumpCounts/);
  assert.match(js, /switchTab\(TAB_ORDER\[j\]\)/);
  assert.match(js, /loadRoster\(\)/);
  assert.match(css, /overscroll-behavior-y:contain/);
  assert.match(js, /function motionRevealSummary/);
  for (const f of ['public/js/06b-briefing-alloc.js', 'public/js/06c-roles-export.js', 'public/js/08b-preplan-image.js']) assert.match(read(f), /opsDone\(/, f);
});

test('pre-plan snapshot picture: the Summary rise-in effect is removed from the copy (nothing invisible in the picture)', () => {
  assert.match(read('public/js/08b-preplan-image.js'), /\[wrap,\.\.\.wrap\.querySelectorAll\('\.rv'\)\]\.forEach\(n=>n\.classList&&n\.classList\.remove\('rv','rv-seen'\)\)/);
});


test('motion (6 Dec 2026): living numbers roll and glow, loading shimmer, status fade, page entrance, Plot Board slide', () => {
  const js = read('public/js/08c-motion.js'), shared = read('public/shared/motion.js'), base = read('public/shared/base.css');
  assert.match(shared, /win\.opsRollSnap = function/); assert.match(shared, /win\.opsRollApply = function/); assert.match(shared, /win\.opsSkeleton = function/);
  assert.match(base, /\.num-glow \{ animation: numGlow/); assert.match(base, /\.ops-skel span \{/);
  assert.match(base, /@media \(prefers-reduced-motion: reduce\) \{ \.num-glow, \.ops-skel span \{ animation: none; \} \}/);
  assert.ok((read('public/js/05c-summary.js').match(/data-roll="/g) || []).length >= 11, 'Summary headcounts carry data-roll');
  assert.match(js, /renderSummary=function\(\)\{/);
  assert.match(js, /backgroundColor:was\.bc\.bg/);
  assert.match(read('public/kul/kul-board.js'), /window\.opsSkeleton\(box, 6\)/);
  assert.match(read('public/admin/admin.js'), /window\.opsSkeleton\(\$\("scChecks"\), 6\)/);
  assert.match(read('public/board/board.js'), /stg\.animate\(\[\{ opacity: 0, transform: "translateX\("/);
});

test('motion: opsRollApply rolls a changed number to its exact new text and glows it', () => {
  const vm = require('vm');
  const frames = [];
  const el = { t: '12', cls: new Set(), getAttribute: () => 'x', get textContent() { return this.t; }, set textContent(v) { this.t = v; },
    classList: { add(c) { el.cls.add(c); }, remove(c) { el.cls.delete(c); } }, offsetWidth: 1 };
  const root = { querySelectorAll: () => [el] };
  const win = { matchMedia: () => ({ matches: false }), setTimeout: () => {}, requestAnimationFrame: f => frames.push(f) };
  const doc = { addEventListener() {}, readyState: 'complete', querySelectorAll: () => [] };
  vm.runInNewContext(read('public/shared/motion.js'), { window: win, document: doc, performance: { now: () => 0 }, IntersectionObserver: undefined });
  const snap = win.opsRollSnap(root);
  el.t = '10.5';
  win.opsRollApply(root, snap);
  assert.ok(el.cls.has('num-glow'));
  while (frames.length) frames.shift()(1000);
  assert.equal(el.t, '10.5', 'ends on the exact new text');
});
