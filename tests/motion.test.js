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
  assert.match(app.run('switchTab.toString()'), /placeTabBar\(\)/);
  app.run("switchTab('summary')");
  assert.equal(app.run('S.tab'), 'summary');
});

test('motion: everything is skipped when the device asks for reduced motion', () => {
  const js = read('public/js/08c-motion.js'), css = read('public/css/style.css');
  assert.match(js, /prefers-reduced-motion: reduce/);
  assert.match(js, /if\(!before\|\|!MOTION_OK\) return;/);
  assert.match(js, /if\(!MOTION_OK\|\|!e\.target/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\{\s*\.card-changed/);
});

test('motion: saving shows a spinner then a tick; the online chip gets a dot only when others are here; loading shows card shapes', () => {
  assert.match(read('public/js/01-core-auth-sync.js'), /el\.innerHTML='<span class="sv-spin"><\/span>Saving…'[\s\S]*?el\.innerHTML='<span class="sv-tick">✓<\/span>Saved '/);
  assert.match(read('public/js/08-tools.js'), /if\(count>1 && typeof document\.createElement==='function'\)\{ const d=document\.createElement\('span'\); d\.className='pres-dot'/);
  assert.match(read('public/js/06-actions-modals.js'), /class="skel-grid"/);
  assert.match(read('public/js/06-actions-modals.js'), /Fetching from Google Sheets\.\.\./);
});
