const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadApp } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const mainHtml = read('public/index.html');
const kulHtml = read('public/kul/index.html');
const SHARED_JS = read('public/shared/side-menu.js');
const SHARED_CSS = read('public/shared/side-menu.css');

// ── a tiny fake page, enough to run the shared script ──
function runMenu({ pathname = '/', dark = false, withSlot = true, token = '', settings = false, logoutFn = false, invertRoot = false, confirmAns = true } = {}) {
  const byId = {}, store = { opsDark: dark ? '1' : '0' }, session = token ? { ops_token: token, ops_access: 'OK' } : {};
  const mkEl = (tag) => {
    const cls = new Set();
    const el = { tag, id: '', style: {}, attrs: {}, children: [], textContent: '', title: '', className: '',
      classList: { add: x => cls.add(x), remove: x => cls.delete(x), contains: x => cls.has(x), toggle(x, on) { (on === undefined ? !cls.has(x) : on) ? cls.add(x) : cls.delete(x); } },
      setAttribute(k, v) { el.attrs[k] = v; }, appendChild(c) { el.children.push(c); if (c.id) byId[c.id] = c; return c; } };
    el.cls = cls;
    // like a real page: setting innerHTML makes the elements that have an id findable
    let html = '';
    Object.defineProperty(el, 'innerHTML', { get: () => html, set: v => {
      html = v;
      for (const m of String(v).matchAll(/<(\w+)([^>]*?)\sid="([^"]+)"([^>]*)>/g)) {
        const child = mkEl(m[1]); child.id = m[3];
        if (/display:none/.test(m[2] + m[4])) child.style.display = 'none';
        byId[m[3]] = child;
      }
    } });
    return el;
  };
  if (withSlot) byId.menuSlot = mkEl('span');
  const body = mkEl('body'); body.appendChild = c => { body.children.push(c); if (c.id) byId[c.id] = c; return c; };
  const root = mkEl('html'); root.dataset = invertRoot ? { darkMode: 'invert' } : {};
  const listeners = {};
  const document = { body, documentElement: root, createElement: mkEl, getElementById: id => byId[id] || null, addEventListener: (t, fn) => { listeners[t] = fn; } };
  const location = { pathname, href: pathname };
  const win = { document, location, confirm: () => confirmAns,
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } },
    sessionStorage: { getItem: k => (k in session ? session[k] : null), removeItem: k => { delete session[k]; } } };
  if (settings) win.openSettings = () => { win.opened = true; };
  if (logoutFn) win.logout = () => { win.loggedOut = true; };
  const ctx = vm.createContext({ window: win, document, console });
  vm.runInContext(SHARED_JS, ctx, { filename: 'side-menu.js' });
  return { win, byId, store, session, root, body, location, listeners };
}

// ── both pages are wired to the same menu ──
test('menu: both pages load the shared css + script and have a menu slot; the menu itself is not copied into either page', () => {
  for (const [name, html] of [['main', mainHtml], ['kul', kulHtml]]) {
    assert.match(html, /<link rel="stylesheet" href="\/shared\/side-menu\.css"/, name + ' css');
    assert.match(html, /<script src="\/shared\/side-menu\.js"><\/script>/, name + ' script');
    assert.equal((html.match(/id="menuSlot"/g) || []).length, 1, name + ' slot');
    assert.doesNotMatch(html, /id="side-menu"/, name + ': drawer markup comes only from the shared script');
    assert.doesNotMatch(html, /id="darkToggle"|id="logout-btn"/, name);
  }
  // main app: shared script loads before the app scripts (they look for #darkToggle / #logout-btn at start-up)
  assert.ok(mainHtml.indexOf('/shared/side-menu.js') < mainHtml.indexOf('js/00-device.js'));
  // the top row of the main app no longer carries the moved items
  const hdr = mainHtml.slice(mainHtml.indexOf('<div id="hdr">'), mainHtml.indexOf('<!-- CONTROL BAR -->'));
  assert.doesNotMatch(hdr, /openSettings\(\)|toggleDark\(\)|logout\(\)|href="\/kul\/"/);
  assert.match(hdr, /id="user-chip"/);
  assert.match(hdr, /openAdpModal\(\)/);
});

test('menu: identical items on the roster page and the KUL page; only the highlighted page differs', () => {
  const a = runMenu({ pathname: '/' }), b = runMenu({ pathname: '/kul/' });
  const strip = h => h.replace(/ side-cur/g, '').replace(/href="\/help\/[^"]*"/, 'href="/help/"');   // HOW TO opens the current page's topic
  assert.equal(strip(a.byId['side-menu'].innerHTML), strip(b.byId['side-menu'].innerHTML));
  for (const re of [/>ROSTER</, /href="\/kul\/"/, /id="darkToggle"/, /id="logout-btn"/]) assert.match(a.byId['side-menu'].innerHTML, re);
  assert.doesNotMatch(a.byId['side-menu'].innerHTML, /opsMenuConfig\(\)/, 'CONFIG is for the admin only');
  assert.equal((a.byId['side-menu'].innerHTML.match(/id="darkToggle"/g) || []).length, 1);
  assert.match(a.byId['side-menu'].innerHTML, /side-item side-cur" href="\/">ROSTER/);
  assert.match(b.byId['side-menu'].innerHTML, /side-item side-cur" href="\/kul\/"/);
  assert.ok(a.byId.menuBtn && b.byId.menuBtn, 'button in the slot');
});

test('menu: PLOT BOARD item on every page, highlighted only on /board/', () => {
  const a = runMenu({ pathname: '/' }), k = runMenu({ pathname: '/kul/' }), p = runMenu({ pathname: '/board/' });
  const strip = h => h.replace(/ side-cur/g, '').replace(/href="\/help\/[^"]*"/, 'href="/help/"');   // HOW TO opens the current page's topic
  assert.equal(strip(a.byId['side-menu'].innerHTML), strip(p.byId['side-menu'].innerHTML));
  assert.match(p.byId['side-menu'].innerHTML, /side-item side-cur" href="\/board\/"/);
  assert.doesNotMatch(p.byId['side-menu'].innerHTML, /side-cur" href="\/(kul\/)?"/);
  assert.doesNotMatch(a.byId['side-menu'].innerHTML, /side-cur" href="\/board\/"/);
  assert.doesNotMatch(k.byId['side-menu'].innerHTML, /side-cur" href="\/board\/"/);
  assert.match(a.byId['side-menu'].innerHTML, />PLOT BOARD</);
});

test('menu: open / close, Esc and tapping an item close it', () => {
  const p = runMenu();
  const m = p.byId['side-menu'], bg = p.byId['side-bg'], btn = p.byId.menuBtn;
  p.win.toggleMenu();
  assert.ok(m.cls.has('open') && bg.cls.has('show'));
  assert.equal(m.attrs['aria-hidden'], 'false'); assert.equal(btn.attrs['aria-expanded'], 'true');
  p.listeners.keydown({ key: 'Escape' });
  assert.ok(!m.cls.has('open') && !bg.cls.has('show'));
  p.win.toggleMenu();
  p.listeners.click({ target: { closest: sel => (/side-item/.test(sel) ? {} : null) } });
  assert.ok(!m.cls.has('open'));
  p.win.toggleMenu(); p.win.closeMenu();
  assert.ok(!m.cls.has('open'));
});

test('menu: dark/light is one saved choice (opsDark) used by both pages', () => {
  const p = runMenu({ dark: true });
  assert.ok(p.body.cls.has('dark'), 'saved dark choice applied at load');
  assert.equal(p.byId.darkToggle.textContent, '☀ LIGHT');
  p.win.opsToggleDark();
  assert.equal(p.store.opsDark, '0'); assert.ok(!p.body.cls.has('dark'));
  assert.equal(p.byId.darkToggle.textContent, '🌙 DARK');
  p.win.opsToggleDark();
  assert.equal(p.store.opsDark, '1');
  // KUL page: dark = colour inversion on <html>
  const k = runMenu({ pathname: '/kul/', invertRoot: true });
  assert.ok(!k.root.cls.has('kul-dark'));
  k.win.opsToggleDark();
  assert.ok(k.root.cls.has('kul-dark'));
  k.win.opsToggleDark();
  assert.ok(!k.root.cls.has('kul-dark'));
  assert.match(kulHtml, /<html[^>]*data-dark-mode="invert"/);
  assert.match(read('public/kul/kul.css'), /html\.kul-dark\s*\{\s*filter:\s*invert/);
  assert.match(read('public/kul/kul.css'), /@media print \{ html\.kul-dark \{ filter: none; \} \}/);
});

test('menu: CONFIG opens the real window on the roster page, and goes to the roster page on KUL', () => {
  const r = runMenu({ settings: true });
  r.win.opsMenuConfig();
  assert.equal(r.win.opened, true);
  const k = runMenu({ pathname: '/kul/' });
  k.win.opsMenuConfig();
  assert.equal(k.location.href, '/#config');
  // the roster page opens CONFIG when it arrives with #config (not for view-only logins)
  const main = read('public/js/99-main.js');
  assert.match(main, /location\.hash==='#config'[\s\S]*?!isViewOnly\(\)\) openSettings\(\)/);
});

test('menu: LOG OUT uses the roster page logout, or clears the session on KUL; only shown when logged in', () => {
  const r = runMenu({ logoutFn: true });
  r.win.opsLogout();
  assert.equal(r.win.loggedOut, true);
  const k = runMenu({ pathname: '/kul/', token: 'tok' });
  assert.equal(k.byId['logout-btn'].style.display, 'block');
  k.win.opsLogout();
  assert.deepEqual(k.session, {});
  assert.equal(k.location.href, '/');
  const stay = runMenu({ pathname: '/kul/', token: 'tok', confirmAns: false });
  stay.win.opsLogout();
  assert.equal(stay.session.ops_token, 'tok');                // cancelled: still logged in
  const out = runMenu({ pathname: '/kul/' });
  assert.notEqual(out.byId['logout-btn'].style.display, 'block');   // no session: no LOG OUT item
  // roster page: shown at once when the tab has a session (not only after the login check finishes); hidden without one
  assert.equal(runMenu({ pathname: '/', token: 'tok' }).byId['logout-btn'].style.display, 'block');
  assert.notEqual(runMenu({ pathname: '/' }).byId['logout-btn'].style.display, 'block');
  // an expired session hides it again
  assert.match(read('public/js/01-core-auth-sync.js'), /function showSessionExpired\(\)\{[\s\S]*?getElementById\('logout-btn'\)[\s\S]*?display='none'/);
});

test('menu: view-only logins can open the menu, switch dark/light and log out; CONFIG stays blocked', () => {
  const { voAllowedHandler } = loadApp().ctx;
  for (const h of ['toggleMenu()', 'closeMenu()', 'opsToggleDark()', 'opsLogout()', 'toggleDark()', 'logout()']) assert.equal(voAllowedHandler(h), true, h);
  assert.equal(voAllowedHandler('opsMenuConfig()'), false);
});

test('menu: styles sit above the activity panel, work without the app variables, and are hidden when printing', () => {
  assert.match(SHARED_CSS, /#side-menu\{[^}]*z-index:300/);
  assert.match(SHARED_CSS, /var\(--surf,#fff\)/);
  assert.match(SHARED_CSS, /@media print\{#side-menu,#side-bg,\.menu-btn\{display:none!important\}\}/);
  assert.doesNotMatch(read('public/css/style.css'), /#side-menu/);   // one copy only
});

test('menu: the shared files are served', async () => {
  for (const f of ['public/shared/side-menu.js', 'public/shared/side-menu.css']) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
});

test('no login-screen flash when coming back to the roster page with a valid session', () => {
  // the login overlay is hidden straight away when this tab already has a session…
  const at = mainHtml.indexOf('id="access-ov"');
  const script = mainHtml.indexOf("getItem('ops_token')", at);
  assert.ok(script > at && script < mainHtml.indexOf('<!-- MAIN APP -->') + 600, 'inline hide script sits right after the overlay');
  assert.match(mainHtml.slice(script - 40, script + 220), /ops_access'\)==='OK'\) document\.getElementById\('access-ov'\)\.style\.display='none'/);
  // …and is shown again if the session check fails or the server cannot be reached
  const main = read('public/js/99-main.js');
  assert.equal((main.match(/getElementById\('access-ov'\)\.style\.display='flex'/g) || []).length, 2);
});

test('the SETUP window is closed by default (it used to show for a moment on every page load)', () => {
  assert.match(mainHtml, /<div class="overlay" id="setup-ov">/);
  assert.doesNotMatch(mainHtml, /class="overlay show"/);
});

test('menu: HOW TO on every page opens the topic for that page, highlighted only on /help/', () => {
  const want = { '/': '/help/#roster', '/kul/': '/help/#kul', '/board/': '/help/#board', '/help/': '/help/' };
  for (const [page, href] of Object.entries(want)) {
    const html = runMenu({ pathname: page }).byId['side-menu'].innerHTML;
    assert.match(html, new RegExp('href="' + href.replace(/[/#]/g, '\\$&') + '"[^>]*>❓ HOW TO<'), page);
    assert.equal(/side-cur" href="\/help\//.test(html), page === '/help/', page + ' highlight');
  }
});

