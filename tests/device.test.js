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

test('phones: no zoom-in when tapping a text box, with normal-size text (iPhone/iPad only: maximum-scale=1)', () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  assert.doesNotMatch(read('public/shared/side-menu.css'), /font-size: 16px !important/, 'no forced 16px text any more');
  const css = read('public/css/style.css');
  assert.match(css, /html\.mode-phone \.tbl input\{font-size:12px/);
  // the shared menu script adds maximum-scale=1 on iOS only, never in the forced desktop layout
  const run = (ua, content, platform = '', touch = 0) => {
    const meta = { c: content, getAttribute: () => meta.c, setAttribute: (k, v) => { meta.c = v; } };
    const byId = {}, mk = () => { const el = { style: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, setAttribute() {}, appendChild: c => c }; let h = ''; Object.defineProperty(el, 'innerHTML', { get: () => h, set: v => { h = v; } }); return el; };
    const body = mk(); body.appendChild = c => { if (c.id) byId[c.id] = c; return c; };
    const document = { body, documentElement: mk(), createElement: mk, getElementById: id => byId[id] || null, addEventListener() {}, querySelector: () => meta };
    const win = { document, navigator: { userAgent: ua, platform, maxTouchPoints: touch }, location: { pathname: '/kul/' },
      localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null } };
    vm.runInContext(read('public/shared/side-menu.js'), vm.createContext({ window: win, document, JSON }));
    return meta.c;
  };
  const base = 'width=device-width, initial-scale=1';
  assert.equal(run('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', base), base + ', maximum-scale=1');
  assert.equal(run('Mozilla/5.0 (Macintosh)', base, 'MacIntel', 5), base + ', maximum-scale=1', 'iPad');
  assert.equal(run('Mozilla/5.0 (Linux; Android 14)', base), base, 'Android keeps pinch-zoom');
  assert.equal(run('Mozilla/5.0 (Windows NT 10.0)', base), base, 'PC unchanged');
  assert.equal(run('Mozilla/5.0 (iPhone)', 'width=1100, initial-scale=0.35'), 'width=1100, initial-scale=0.35', 'forced desktop view untouched');
  assert.match(read('public/js/00-device.js'), /'width=device-width, initial-scale=1\.0, viewport-fit=cover' \+ \(_isIOS\(\) \? ', maximum-scale=1' : ''\)/, 'roster page too');
  assert.match(read('public/index.html').match(/<input id="access-input"[^>]*>/)[0], /font-size:16px/);
});

