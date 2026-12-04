// Whiteboard lists on the KUL board page (5 Dec 2026): "SOC dd/mm" and the aircraft whose last flight ends away from KUL.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'kul', 'kul-board.js'), 'utf8');
const fn = n => { const i = js.indexOf('function ' + n + '('); assert.ok(i >= 0, n); return js.slice(i, js.indexOf('\n}\n', i) + 3); };
const ctx = vm.createContext({});
vm.runInContext(['const KUL = "KUL";', fn('legDtMs'), 'function shortReg(reg) { return /^9M-/.test(reg) ? reg.slice(3) : reg; }', fn('fleetRank'), fn('whiteboardLists')].join('\n') + '\nthis.wb = whiteboardLists;', ctx);
const D4 = { y: 2026, m: 12, d: 4 }, D5 = { y: 2026, m: 12, d: 5 }, D6 = { y: 2026, m: 12, d: 6 };
const leg = (reg, flight, dep, arr, depDate, etd, arrDate, eta, source = 'movement') => ({ reg, flight, dep, arr, depDate, etd, arrDate, eta, source });

test('SOC list: short reg, "- STN" when away from KUL, each aircraft once, dated by the board', () => {
  const w = JSON.parse(JSON.stringify(ctx.wb([
    { reg: '9M-LNV', station: 'KUL' }, { reg: '9M-LNC', station: 'PEN' }, { reg: '9M-LCM', station: 'SZB' }, { reg: '9M-LNV', station: 'KUL' },
  ], [], D5)));
  assert.equal(w.date, '05/12');
  assert.deepEqual(w.soc, ['LNV', 'LNC - PEN', 'LCM - SZB']);
});

test('not back to KUL: the last flight of each aircraft decides; charters (PK-) are left out', () => {
  const w = JSON.parse(JSON.stringify(ctx.wb([], [
    leg('9M-LDP', 'OD806', 'SIN', 'KUL', D5, '1320', D5, '1420'),
    leg('9M-LDP', 'OD191', 'KUL', 'PER', D5, '1605', D5, '2150'),       // ends in PER
    leg('9M-LFJ', 'OD701', 'KUL', 'JED', D5, '0825', D5, '1820'),
    leg('9M-LFJ', 'OD702', 'JED', 'KUL', D5, '2020', D6, '0600'),       // back at KUL
    leg('9M-LCK', 'OD1133', 'SBW', 'SZB', D5, '1150', D5, '1355'),      // never at KUL
    leg('PK-TBA', 'ID7283', 'KUL', 'CGK', D5, '0605', D5, '0820', 'charter'),
    leg('9M-LNZ', 'OD191', 'KUL', 'PER', D4, '1605', D4, '2150'),
  ], D5)));
  assert.deepEqual(w.away, ['LDP - PER', 'LCK - SZB', 'LNZ - PER']);
  const f = JSON.parse(JSON.stringify(ctx.wb([], [
    leg('9M-LFG', 'OD872', 'KUL', 'NRT', D5, '1610', D5, '2325'),
    leg('9M-LRK', 'OD177', 'DPS', 'MEL', D5, '1345', D5, '1930'),
    leg('9M-LDP', 'OD191', 'KUL', 'PER', D5, '1605', D5, '2150'),
  ], D5)));
  assert.deepEqual(f.away, ['LDP - PER', 'LRK - MEL', 'LFG - NRT'], 'fleet order: 737-800, 737-8, A330');
});

test('page: the lists are shown after the summary and kept with the saved board', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'kul', 'index.html'), 'utf8');
  assert.match(html, /<div id="whiteboardBox" class="wb">/);
  assert.match(js, /snap\.wb = wb;/);
  assert.match(js, /renderWhiteboard\(snap\.wb \|\| null\);/);
});

test('SOC list in fleet order: 737-800, then 737-8, then A330 (by registration, else the plan\'s type code)', () => {
  const w = JSON.parse(JSON.stringify(ctx.wb([
    { reg: '9M-LFH', station: 'KUL' }, { reg: '9M-LRJ', station: 'KUL' }, { reg: '9M-LNV', station: 'KUL' },
    { reg: '9M-XAB', station: 'KUL' }, { reg: '9M-LRK', station: 'KUL' }, { reg: '9M-LCM', station: 'SZB' }, { reg: '9M-LFG', station: 'KUL' },
  ], [{ reg: '9M-XAB', ac: 'M7G8', source: 'movement', arr: 'KUL', arrDate: D5, eta: '1000' }], D5)));
  assert.deepEqual(w.soc, ['LNV', 'LCM - SZB', 'LRJ', 'XAB', 'LRK', 'LFH', 'LFG']);
});

test('aircraft change shows on the arrival side (REG, IN, FROM, STA), the departure columns stay as they were', () => {
  assert.match(js, /arr: \{ new: \[1, 2, 5, 7\], reg: \[0, 1, 2, 5\],/);
  assert.match(js, /dep: \{ new: \[3, 4, 6, 8\], reg: \[0\], time: \[6\], date: \[8\], route: \[3\] \}/);
  assert.match(js, /revDet\.prevRows = pr;/, 'with the compared plan, red is a cell-by-cell compare');
});

test('"not back to KUL": entries changed since the compared plan are red, aircraft now back are named', () => {
  assert.match(js, /wb\.awayRed = wb\.away\.filter\(t => !before\.includes\(t\)\);/);
  assert.match(js, /wb\.backNow = before\.filter\(/);
  assert.match(js, /if \(red && red\.includes\(t\)\) li\.className = "wb-red";/);
});

test('KUL board opens on the roster page\'s date (same tab): the roster writes it, the board reads it first', () => {
  const roster = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', '04-roster-parse.js'), 'utf8');
  assert.match(roster, /async function loadRoster\(\)\{[\s\S]{0,1200}sessionStorage\.setItem\('ops_date', kulBoardDateFor\(d, sh\)\)/);
  const { loadApp } = require('./helpers');
  const app = loadApp();
  assert.equal(app.run("kulBoardDateFor('2026-12-04','NIGHT')"), '2026-12-05', '4 Dec night builds the 5 Dec board');
  assert.equal(app.run("kulBoardDateFor('2026-12-05','DAY')"), '2026-12-05', '5 Dec day uses the 5 Dec board');
  assert.equal(app.run("kulBoardDateFor('2026-12-05','NIGHT')"), '2026-12-06', '5 Dec night starts a fresh 6 Dec board');
  assert.equal(app.run("kulBoardDateFor('2026-12-31','NIGHT')"), '2027-01-01');
  assert.match(js, /rosterDate = sessionStorage\.getItem\("ops_date"\)/);
  assert.match(js, /if \(\/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(rosterDate\) && !el\.value\) \{\s*el\.value = rosterDate;/);
  assert.match(js, /if \(v\) \{ sessionStorage\.setItem\("ops_date", v\);/, 'a date picked on the board is kept too');
});

test('KUL board switch "night stops at the bottom": departures by STD first, then arrivals with no departure by STA', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'kul', 'index.html'), 'utf8');
  assert.match(html, /<input type="checkbox" id="nsLast" \/> Night stops at the bottom/);
  const c = vm.createContext({});
  const src = js.slice(js.indexOf('let NS_LAST = false;'), js.indexOf('\n}\n', js.indexOf('function sortBoard(')) + 3);
  vm.runInContext(fn('dateISO') + src + '\nthis.sort = sortBoard; this.set = v => { NS_LAST = v; };', c);
  const D = { y: 2026, m: 12, d: 5 };
  const rows = [
    { reg: 'A', depDate: D, std: '0900' }, { reg: 'NS1', arrDate: D, sta: '0800' },
    { reg: 'B', arrDate: D, sta: '0600', depDate: D, std: '1000' }, { reg: 'NS2', arrDate: D, sta: '0700' },
  ];
  assert.deepEqual(JSON.parse(JSON.stringify(c.sort(rows).map(r => r.reg))), ['NS2', 'NS1', 'A', 'B'], 'off: one list by time, as before');
  c.set(true);
  assert.deepEqual(JSON.parse(JSON.stringify(c.sort(rows).map(r => r.reg))), ['A', 'B', 'NS2', 'NS1'], 'on: departures by STD, then night stops by STA');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'public', 'kul', 'kul.css'), 'utf8'), /body\.view-only \.edit-only \{ display: none !important; \}/);
});

test('bay text: the email signature is not read as aircraft status (PK-LHY "Best Regards", phone, address, 5 Dec 2026)', () => {
  const c = vm.createContext({});
  const i = js.indexOf('const BAY_SIGNOFF_RE'), e = js.indexOf('\n}\n', js.indexOf('function parseBayAllotment(')) + 3;
  const pre = ['const KUL = "KUL";', js.match(/const DASH_RULE_RE = [^\n]*/)[0]].concat((js.match(/const BAY_[A-Z_]+_RE = [^\n]*/g) || []).filter(l => !/SIGNOFF|CONTACT/.test(l))).join('\n');
  vm.runInContext(pre + '\n' + js.slice(i, e) + '\nthis.p = parseBayAllotment;', c);
  const text = ['9M-LRY', 'ENG LLP', 'PK-LHY', 'ARR JT156 DEP JT157 -B12', 'Best Regards', 'ADAM', 'Crew Dispatch Centre (CDC KUL)',
    'T L1 : +603 8776 3328', 'Email : oc.kul@batikair.com.my', 'N1 Level 4, Main Terminal Building,', 'Malaysia', '9M-LXX', 'AOG'].join('\n');
  const r = JSON.parse(JSON.stringify(c.p(text, [])));
  assert.deepEqual(r.filter(x => x.status).map(x => x.reg + ' ' + x.status), ['9M-LRY ENG LLP'], 'only real status lines; nothing after the sign-off');
  assert.equal(r.filter(x => x.reg === 'PK-LHY').length, 1);
  // no sign-off, but contact lines on their own are skipped too
  const r2 = JSON.parse(JSON.stringify(c.p('9M-LFD\nAOG\nFAX : +603 8776 3329\nwww.malindoair.com\n64000 Sepang Selangor,', [])));
  assert.deepEqual(r2.map(x => x.status), ['AOG']);
});
