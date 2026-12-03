const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadApp } = require('./helpers');

const html = fs.readFileSync(path.join(__dirname, '..', 'public/index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'public/css/style.css'), 'utf8');
const hdr = html.slice(html.indexOf('<div id="hdr">'), html.indexOf('<!-- SIDE MENU'));
const menu = html.slice(html.indexOf('<nav id="side-menu"'), html.indexOf('</nav>'));

test('menu: the 3-line button is in the header, the four items are in the side menu and no longer in the header', () => {
  assert.match(hdr, /id="menuBtn"[^>]*onclick="toggleMenu\(\)"/);
  for (const re of [/id="darkToggle"/, /id="logout-btn"/, /openSettings\(\)/, /href="\/kul\/"/]) {
    assert.match(menu, re);
    assert.doesNotMatch(hdr, re);
  }
  assert.match(hdr, /id="user-chip"/);      // name chip, ADP and install/view buttons stay at the top
  assert.match(hdr, /openAdpModal\(\)/);
  assert.equal((html.match(/id="darkToggle"/g) || []).length, 1);   // exactly one, so toggleDark keeps working
  assert.equal((html.match(/id="logout-btn"/g) || []).length, 1);
});

test('menu: KUL link stays a same-tab link (login session lives in sessionStorage)', () => {
  assert.doesNotMatch(menu.match(/<a[^>]*href="\/kul\/"[^>]*>/)[0], /target=/);
});

test('menu: functions exist, are allowed for view-only logins, and open/close the drawer', () => {
  const app = loadApp();
  assert.equal(typeof app.ctx.toggleMenu, 'function');
  assert.equal(typeof app.ctx.closeMenu, 'function');
  assert.equal(app.ctx.voAllowedHandler('toggleMenu()'), true);
  assert.equal(app.ctx.voAllowedHandler('closeMenu()'), true);
  assert.equal(app.ctx.voAllowedHandler('logout()'), true);
  assert.equal(app.ctx.voAllowedHandler('toggleDark()'), true);
  assert.equal(app.ctx.voAllowedHandler('openSettings()'), false);   // CONFIG still blocked for view logins, as before
  // drive it with small fake elements
  const mk = () => { const c = new Set(); return { classList: { add: x => c.add(x), remove: x => c.delete(x), contains: x => c.has(x) }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, c }; };
  const m = mk(), bg = mk(), b = mk();
  app.els['side-menu'] = m; app.els['side-bg'] = bg; app.els.menuBtn = b;
  app.ctx.toggleMenu();
  assert.ok(m.c.has('open') && bg.c.has('show'));
  assert.equal(m.attrs['aria-hidden'], 'false');
  assert.equal(b.attrs['aria-expanded'], 'true');
  app.ctx.toggleMenu();
  assert.ok(!m.c.has('open') && !bg.c.has('show'));
  app.ctx.toggleMenu(); app.ctx.closeMenu();
  assert.ok(!m.c.has('open'));
});

test('menu: styled, sits above the activity panel, hidden when printing', () => {
  assert.match(css, /#side-menu\{[^}]*z-index:300/);
  assert.match(css, /@media print\{#side-menu,#side-bg,#menuBtn\{display:none!important\}\}/);
});
