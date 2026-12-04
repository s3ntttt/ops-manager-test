// SOCs the rules cannot place, or that do not fit (an SOC needs 2h40 on the ground): the board offers the places
// they could go, to pick from (Wilsent, 5 Dec 2026).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'kul', 'kul-board.js'), 'utf8');
const fn = n => { const i = js.indexOf('function ' + n + '('); assert.ok(i >= 0, n); return js.slice(i, js.indexOf('\n}\n', i) + 3); };
function load() {
  const ctx = vm.createContext({});
  // socDayMin .. mergeSocIntoBoard sit together (with SOC_GROUND_MIN between them)
  const a = js.indexOf('function socDayMin('), b = js.indexOf('\n}\n', js.indexOf('function mergeSocIntoBoard(')) + 3;
  vm.runInContext(['const KUL = "KUL";', fn('socStation'), fn('parseSocList'), js.slice(a, b)].join('\n') + '\nthis.m = mergeSocIntoBoard; this.p = parseSocList;', ctx);
  return ctx;
}
const plain = v => JSON.parse(JSON.stringify(v));
const D5 = { y: 2026, m: 12, d: 5 }, D6 = { y: 2026, m: 12, d: 6 };
const row = (o) => Object.assign({ remark: '', cancelled: false, arrFlt: null, depFlt: null, sta: null, std: null, arrDate: null, depDate: null }, o);

test('SOC_GROUND_MIN is 2h40', () => { assert.match(js, /const SOC_GROUND_MIN = 160;/); });

test('an SOC with no arrival to follow gets the aircraft\'s ground stops, 2h40 or more first', () => {
  const c = load();
  // 9M-LNC: lands 1150 dep 1245; lands 1920 dep 2120; then leaves for PEN (no return). SOC charted 2300.
  const rows = [
    row({ reg: '9M-LNC', arrFlt: 'OD1633', depFlt: 'OD1004', sta: '1150', std: '1245', arrDate: D5, depDate: D5 }),
    row({ reg: '9M-LNC', arrFlt: 'OD1005', depFlt: 'OD2106', sta: '1500', std: '2120', arrDate: D5, depDate: D5 }),
  ];
  const n = c.m(rows, c.p('9M-LNC SOC 2300-0140 D0'), D5);
  assert.equal(n.attached, 0);
  const pk = plain(n.pick);
  assert.equal(pk.length, 1); assert.equal(pk[0].raw, '9M-LNC SOC 2300-0140 D0');
  assert.equal(pk[0].why, 'no arrival on the board for it to follow');
  // first: the 1500-2120 stop (6h20), SOC put to end at the departure as late as possible near the charted 2300
  assert.deepEqual(pk[0].options.map(o => [o.line, o.fits]), [
    ['9M-LNC SOC 1840-2120 D0 AFTER OD1005', true],
    ['9M-LNC SOC 1150-1430 D0 AFTER OD1633', false],
  ]);
  assert.match(pk[0].options[1].label, /0h55 on ground, less than 2h40/);
});

test('an SOC that runs past the departure is written, and the other places are offered', () => {
  const c = load();
  const rows = [
    row({ reg: '9M-LRK', arrFlt: 'OD178', depFlt: 'OD177', sta: '1510', std: '1735', arrDate: D5, depDate: D5 }),
    row({ reg: '9M-LRK', arrFlt: 'OD158', sta: '2200', arrDate: D5 }),
  ];
  const n = c.m(rows, c.p('9M-LRK SOC 1600-1910 D0 AFTER OD178'), D5);
  assert.equal(n.attached, 1);
  const pk = plain(n.pick);
  assert.equal(pk[0].why, 'runs past the departure');
  assert.deepEqual(pk[0].options.map(o => o.line), ['9M-LRK SOC 2200-0040 D0 AFTER OD158', '9M-LRK SOC 1510-1750 D0 AFTER OD178']);
});

test('a written SOC on a stop shorter than 2h40 is flagged with places to move it', () => {
  const c = load();
  const rows = [row({ reg: '9M-LDP', arrFlt: 'OD541', depFlt: 'OD805', sta: '1600', std: '1800', arrDate: D5, depDate: D5 })];
  const n = c.m(rows, c.p('9M-LDP SOC 1600-1730 D0 AFTER OD541'), D5);
  assert.equal(n.attached, 1);
  assert.ok(plain(n.offGround).some(s => /only 120 min on the ground, an SOC needs 2h40/.test(s)));
  assert.equal(plain(n.pick)[0].why, 'only 120 min on the ground, an SOC needs 2h40');
});

test('an SOC that fits gets no choices; an aircraft not on the board gets none to pick', () => {
  const c = load();
  const rows = [row({ reg: '9M-LDP', arrFlt: 'OD541', depFlt: 'OD805', sta: '1600', std: '1920', arrDate: D5, depDate: D5 })];
  assert.equal(c.m(rows, c.p('9M-LDP SOC 1610-1900 D0 AFTER OD541'), D5).pick.length, 0);
  const n = c.m(rows, c.p('9M-LCK SOC 0105-0350 D1'), D5);
  assert.deepEqual(plain(n.pick), [{ reg: '9M-LCK', raw: '9M-LCK SOC 0105-0350 D1', why: "this aircraft is not on today's KUL board", options: [] }]);
});

test('an arrival carried over from yesterday (*) counts as landed; next-day stops are marked D1', () => {
  const c = load();
  const rows = [
    row({ reg: '9M-LRV', depFlt: 'OD614', std: '0820', depDate: D5, arrCarried: true, carriedArrFlt: 'OD181', carriedSta: '0605', carriedArrDate: D5 }),
    row({ reg: '9M-LRV', arrFlt: 'OD617', sta: '0935', arrDate: D6 }),
  ];
  const n = c.m(rows, c.p('9M-LRV SOC 2300-0140 D0'), D5);
  const o = plain(n.pick[0].options);
  assert.deepEqual(o.map(x => x.line), ['9M-LRV SOC 0935-1215 D1 AFTER OD617', '9M-LRV SOC 0605-0845 D0']);
  assert.match(o[1].label, /after OD181 lands 0605, OD614 departs 0820 \(2h15 on ground, less than 2h40\)/);
});

test('page: picking a place replaces that SOC\'s line in the list and builds again', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'kul', 'index.html'), 'utf8');
  assert.match(html, /<div id="socPickBox" class="eob-nick" hidden><\/div>/);
  const r = fn('renderSocPickBox');
  assert.match(r, /const i = lines\.findIndex\(l => l\.trim\(\) === p\.raw\);\s*if \(i >= 0\) lines\[i\] = o\.line; else lines\.push\(o\.line\);/);
  assert.match(r, /runPipeline\(\);/);
  assert.match(r, /const edit = !isViewMode\(\);/);
  assert.match(js, /renderEobNickBox\(eobNotes\);\s*renderSocPickBox\(socNotes\);/);
});

test('a misread station is put right: (5ZB) is SZB and stays off the KUL board; (KUI) is KUL', () => {
  const c = load();
  const rows = [row({ reg: '9M-LNC', arrFlt: 'OD679', depFlt: 'OD801', sta: '0445', std: '0815', arrDate: D5, depDate: D5 })];
  const n = c.m(rows, c.p('9M-LNC (5ZB) SOC 0625-0925 D1\n9M-LNC (KUI) SOC 0500-0740 D0'), D5);
  assert.equal(n.otherStation, 1); assert.equal(n.kulTotal, 1); assert.equal(n.pick.length, 0);
  assert.deepEqual(plain(c.p('9M-LNC (5ZB) SOC 0625-0925 D1').map(x => x.station)), ['SZB']);
});
