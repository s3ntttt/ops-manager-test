const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadApp } = require('./helpers');

const { deviceModeFor } = loadApp().ctx;

test('deviceModeFor: phone / tablet / desktop by screen width and touch', () => {
  assert.equal(deviceModeFor(390, true, 'auto'), 'phone');
  assert.equal(deviceModeFor(640, false, 'auto'), 'phone');       // narrow desktop window also gets the phone layout
  assert.equal(deviceModeFor(768, true, 'auto'), 'tablet');
  assert.equal(deviceModeFor(1024, true, 'auto'), 'tablet');
  assert.equal(deviceModeFor(1024, false, 'auto'), 'desktop');    // mouse + 1024px = desktop
  assert.equal(deviceModeFor(1440, false, 'auto'), 'desktop');
  assert.equal(deviceModeFor(1440, true, 'auto'), 'desktop');     // big touch screen = desktop
});

test('deviceModeFor: "desktop view" preference always wins', () => {
  assert.equal(deviceModeFor(390, true, 'desktop'), 'desktop');
  assert.equal(deviceModeFor(800, true, 'desktop'), 'desktop');
});

test('installable web app: manifest, icons, service worker and page tags are wired up', () => {
  const pub = path.join(__dirname, '..', 'public');
  const mf = JSON.parse(fs.readFileSync(path.join(pub, 'manifest.webmanifest'), 'utf8'));
  assert.equal(mf.display, 'standalone');
  assert.equal(mf.start_url, '/');
  for (const ic of mf.icons) assert.ok(fs.existsSync(path.join(pub, ic.src)), 'missing icon ' + ic.src);
  assert.ok(mf.icons.some(i => i.sizes === '192x192') && mf.icons.some(i => i.sizes === '512x512'));
  const html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(html, /apple-touch-icon/);
  assert.match(html, /js\/00-device\.js/);
  assert.match(html, /id="viewModeBtn"/);
  assert.match(html, /id="ctrl-more-btn"/);
  const sw = fs.readFileSync(path.join(pub, 'sw.js'), 'utf8');
  assert.match(sw, /startsWith\('\/api\/'\)/, 'service worker must never cache /api');
  assert.match(sw, /url\.origin !== self\.location\.origin/, 'service worker must ignore other sites (Firebase, Google)');
  const main = fs.readFileSync(path.join(pub, 'js', '99-main.js'), 'utf8');
  assert.match(main, /serviceWorker\.register\('\/sw\.js'\)/);
});

test('phone CSS exists for the main parts of the page', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'style.css'), 'utf8');
  for (const sel of ['html.mode-phone #hdr', 'html.mode-phone #tabs', 'html.mode-phone .grid', 'html.mode-phone .modal', 'html.mode-phone #ctrlbar:not(.more-open) .sec-act'])
    assert.ok(css.includes(sel), 'missing phone rule: ' + sel);
});

test('phone Summary OPS rules match the inline layout strings in 05c-summary.js (and nothing forces tables wider than the screen)', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'style.css'), 'utf8');
  const js  = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', '05c-summary.js'), 'utf8');
  const block = css.slice(css.indexOf('PHONE: SUMMARY OPS tab'));
  const pats = [...block.matchAll(/#cs \[style\*="([^"]+)"\]/g)].map(m => m[1]);
  assert.ok(pats.length >= 6, 'expected the summary patterns');
  for (const p of pats) {
    if (/^repeat\([34],1fr\);gap:10px$/.test(p)) {
      // availability grid: the JS writes repeat(${cim.own.length ? 4 : 3},1fr);gap:10px
      assert.ok(js.includes('repeat(${(cim.own.length)?4:3},1fr);gap:10px'), 'availability grid string changed in 05c-summary.js');
    } else {
      assert.ok(js.includes(p), 'pattern no longer found in 05c-summary.js: ' + p);
    }
  }
  assert.ok(!/html\.mode-phone table\[data-grid\]\{min-width:\s*5/.test(css), 'data-grid tables must not have a big min-width on phones');
  assert.ok(!/min-width:\s*5\d\d px/.test(block));
});

test('phones: no zoom-in when tapping a text box (iPhone zooms on text under 16px and stays zoomed, e.g. after logging in)', () => {
  const fs = require('node:fs'), path = require('node:path');
  const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const css = read('public/shared/side-menu.css');
  assert.match(css, /@media \(pointer: coarse\) \{\s*input:not\(\[type=checkbox\]\)[^{]*select, textarea \{ font-size: 16px !important; \}/);
  for (const p of ['public/index.html', 'public/kul/index.html', 'public/board/index.html', 'public/help/index.html', 'public/admin/index.html'])
    assert.match(read(p), /href="\/shared\/side-menu\.css"/, p + ' loads the rule');
  const login = read('public/index.html').match(/<input id="access-input"[^>]*>/)[0];
  assert.match(login, /font-size:16px/, 'the passcode box itself is 16px');
});
