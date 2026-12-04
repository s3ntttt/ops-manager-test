const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadApp } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const TOUR_JS = read('public/shared/tour.js');
const MENU_JS = read('public/shared/side-menu.js');
const jsDir = path.join(ROOT, 'public/js');
const ROSTER_SRC = read('public/index.html') + fs.readdirSync(jsDir).filter(f => f.endsWith('.js')).map(f => read('public/js/' + f)).join('\n') + MENU_JS;
const SOURCES = { roster: ROSTER_SRC, summary: ROSTER_SRC, kul: read('public/kul/index.html') + MENU_JS, board: read('public/board/index.html') + MENU_JS };

// ── a small fake page: enough DOM for tour.js to build its bubble and step through ──
function fakePage({ pathname = '/board/', search = '', present = {} } = {}) {
  const byId = {}, listeners = {}, winListeners = {};
  const mk = (tag) => {
    const cls = new Set(), kids = [];
    const el = { tagName: tag.toUpperCase(), style: {}, attrs: {}, children: kids, parentNode: null, disabled: false, type: '',
      _text: '', get textContent() { return el._text + kids.map(k => k.textContent).join(''); }, set textContent(v) { el._text = String(v); kids.length = 0; },
      get className() { return [...cls].join(' '); }, set className(v) { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach(c => cls.add(c)); },
      classList: { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c), toggle(c, on) { (on === undefined ? !cls.has(c) : on) ? cls.add(c) : cls.delete(c); } },
      setAttribute(k, v) { el.attrs[k] = v; }, appendChild(c) { kids.push(c); c.parentNode = el; if (c.id) byId[c.id] = c; return c; },
      removeChild(c) { const i = kids.indexOf(c); if (i >= 0) kids.splice(i, 1); if (c.id && byId[c.id] === c) delete byId[c.id]; c.parentNode = null; },
      addEventListener(t, fn) { (el.on = el.on || {})[t] = fn; }, click() { el.on && el.on.click && el.on.click({ stopPropagation() {} }); },
      getClientRects: () => (el.shown ? [1] : []), getBoundingClientRect: () => ({ left: 10, top: 10, right: 110, bottom: 40, width: 100, height: 30 }),
      offsetHeight: 120, scrollIntoView() {}, closest: () => null, parentElement: null };
    let id = ''; Object.defineProperty(el, 'id', { get: () => id, set: v => { id = v; if (v) byId[v] = el; } });
    return el;
  };
  const body = mk('body');
  const found = {};
  for (const [sel, n] of Object.entries(present)) { found[sel] = []; for (let i = 0; i < n; i++) { const e = mk('button'); e.shown = true; found[sel].push(e); } }
  const document = { body, readyState: 'loading', createElement: mk, createTextNode: t => ({ textContent: t }),
    getElementById: id => byId[id] || null, querySelectorAll: sel => found[sel] || [], querySelector: () => null,
    addEventListener: (t, fn) => { listeners[t] = fn; }, removeEventListener: t => { delete listeners[t]; } };
  const replaced = [];
  const win = { document, innerWidth: 390, innerHeight: 800, location: { pathname, href: 'https://x' + pathname + search },
    history: { replaceState: (a, b, u) => { replaced.push(u); win.location.href = 'https://x' + u; } }, getComputedStyle: () => ({ visibility: 'visible' }),
    addEventListener: (t, fn) => { winListeners[t] = fn; }, removeEventListener: t => { delete winListeners[t]; } };
  const timers = [];
  const ctx = vm.createContext({ window: win, document, URL, setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout() {}, console });
  vm.runInContext(TOUR_JS, ctx, { filename: 'tour.js' });
  const flush = () => { let n = 0; while (timers.length && n++ < 200) timers.shift()(); };
  return { win, byId, body, listeners, winListeners, flush, replaced, document };
}

test('tour: every page that has a tour loads tour.js (after the menu) and tour.css', () => {
  for (const p of ['public/index.html', 'public/kul/index.html', 'public/board/index.html']) {
    const h = read(p);
    assert.match(h, /<link rel="stylesheet" href="\/shared\/tour\.css"/, p);
    assert.ok(h.indexOf('/shared/tour.js') > h.indexOf('/shared/side-menu.js') && h.includes('/shared/tour.js'), p);
  }
  assert.doesNotMatch(read('public/help/index.html'), /shared\/tour\.js/, 'the How to page only links to tours');
});

// The tour points at real buttons. When one is renamed or removed, this fails until the tour step is updated.
test('tour: every step points at something that still exists in that page\'s code', () => {
  const { tours } = fakePage().win.opsTour;
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [name, tour] of Object.entries(tours)) {
    const src = SOURCES[name];
    assert.ok(src, 'no source list for tour ' + name);
    tour.steps.forEach((st, i) => {
      for (const sel of [].concat(st.sel || [], st.box && st.box.length > 4 ? st.box : [])) {
        const where = `${name} step ${i + 1} (${st.title}): ${sel}`;
        for (const m of sel.matchAll(/#([\w-]+)/g)) assert.ok(new RegExp(`id\\s*=\\s*["']${esc(m[1])}["']`).test(src), where + ' → no element with id ' + m[1]);
        for (const m of sel.matchAll(/\[([\w-]+)\^?="([^"]+)"\]/g)) assert.ok(src.includes(`${m[1]}="${m[2]}`), where + ` → no ${m[1]}="${m[2]}…"`);
        for (const m of sel.replace(/\[[^\]]*\]/g, '').matchAll(/\.([\w-]+)/g)) assert.ok(new RegExp(`class(Name)?\\s*=\\s*["'][^"']*\\b${esc(m[1])}\\b`).test(src), where + ' → no class ' + m[1]);
      }
      for (const p of st.prep || []) assert.ok(['tab:summary', 'more', 'menu'].includes(p), where2(name, i) + ' unknown prep ' + p);
      assert.ok(st.title && st.text, `${name} step ${i + 1} needs a title and text`);
    });
  }
  function where2(n, i) { return `${n} step ${i + 1}`; }
});

test('tour: only opens tabs / the MORE row / the menu, never calls anything that changes data', () => {
  const calls = new Set([...TOUR_JS.matchAll(/\bwin\.(\w+)\s*\(/g)].map(m => m[1]));
  const allowed = new Set(['switchTab', 'toggleCtrlMore', 'toggleMenu', 'closeMenu', 'getComputedStyle', 'addEventListener', 'removeEventListener']);
  for (const c of calls) assert.ok(allowed.has(c), 'tour.js calls window.' + c);
  assert.doesNotMatch(TOUR_JS, /scheduleSave|fbDb|\.set\(|localStorage|clearDateData\(\)\s*;/);
});

test('tour: start shows step 1, Next / Back move, Esc ends it and removes everything', () => {
  const p = fakePage({ present: { '#boardTabs': 1 } });
  assert.equal(p.win.opsTour.start('nope'), false);
  assert.equal(p.win.opsTour.start('board'), true);
  p.flush();
  const tip = p.byId['tour-tip'];
  assert.ok(tip && p.byId['tour-shade'] && p.byId['tour-hole']);
  assert.match(tip.textContent, /Plot Board · 1 \/ \d+/);
  const [, , , nav] = tip.children; const [back, next] = nav.children;
  assert.equal(back.disabled, true);
  next.click(); p.flush();
  assert.match(tip.textContent, /2 \/ \d+.*Board 1 to 5/);
  assert.doesNotMatch(tip.textContent, /not on screen/, 'present element: no "missing" note');
  next.click(); p.flush();                                         // upload label is not in this fake page
  assert.match(tip.textContent, /not on screen/);
  back.click(); p.flush();
  assert.match(tip.textContent, /2 \/ /);
  p.listeners.keydown({ key: 'Escape', preventDefault() {} });
  assert.equal(p.byId['tour-tip'], undefined);
  assert.equal(p.body.children.length, 0);
  assert.equal(p.win.opsTour.running(), false);
});

test('tour: the last step of the Roster tour offers the Summary tour', () => {
  const p = fakePage({ pathname: '/' });
  p.win.opsTour.start('roster'); p.flush();
  const n = p.win.opsTour.tours.roster.steps.length;
  const next = p.byId['tour-tip'].children[3].children[1];
  for (let i = 1; i < n; i++) { next.click(); p.flush(); }
  assert.match(next.textContent, /Next tour: Summary tab/);
  next.click(); p.flush();
  assert.match(p.byId['tour-tip'].textContent, /Summary tab · 1 \//);
});

test('tour: ?tour=board in the address starts it after load, then drops the parameter', () => {
  const p = fakePage({ search: '?tour=board' });
  p.winListeners.load(); p.flush();
  assert.equal(p.win.opsTour.running(), true);
  assert.deepEqual(p.replaced, ['/board/'], 'a refresh will not start it again');
  p.win.opsTour.stop();
  assert.deepEqual(p.replaced, ['/board/']);
});

test('tour: pageTour picks the tour for the page', () => {
  assert.equal(fakePage({ pathname: '/kul/' }).win.opsTour.pageTour(), 'kul');
  assert.equal(fakePage({ pathname: '/board/' }).win.opsTour.pageTour(), 'board');
  assert.equal(fakePage({ pathname: '/' }).win.opsTour.pageTour(), 'roster');
  assert.equal(fakePage({ pathname: '/help/' }).win.opsTour.pageTour(), null);
});

test('tour: How to page buttons and "Show me" links only name tours that exist', () => {
  const { tours } = fakePage().win.opsTour;
  const links = [...read('public/help/index.html').matchAll(/href="(\/[^"]*)\?tour=(\w+)"/g)];
  assert.ok(links.length >= 10);
  const pageOf = { roster: '/', summary: '/', kul: '/kul/', board: '/board/' };
  for (const [, pg, t] of links) { assert.ok(tours[t], 'no tour ' + t); assert.equal(pg, pageOf[t], t + ' opens on the wrong page'); }
});

test('tour: view-only logins can start a tour from the menu', () => {
  const app = loadApp({});
  assert.equal(app.ctx.voAllowedHandler('opsMenuTour()'), true);
  assert.match(MENU_JS, /onclick=\\?"opsMenuTour\(\)\\?"/);
});
