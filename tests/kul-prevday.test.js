// Box 1 (previous day) ticked as newer than today's base. Real case, 5 Dec 2026: the 5 Dec base came out before
// 4 Dec rev K. Rev K moved OD643 from 9M-LNZ (04.12) to 9M-LCW (05.12), retimed OD642 past midnight and OD216 later;
// LNZ went to PER on OD191 instead.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'kul', 'kul-board.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'kul', 'index.html'), 'utf8');
const fn = n => { const i = js.indexOf('function ' + n + '('); assert.ok(i >= 0, n); return js.slice(i, js.indexOf('\n}\n', i) + 3); };
function load() {
  const ctx = vm.createContext({});
  vm.runInContext(['const KUL = "KUL";', 'const MON3 = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];',
    fn('toUTCDate'), fn('addDays'), fn('dateISO'), fn('utcToMyt'), fn('legDtMs'),
    fn('mergePrevDayLegs'), fn('prevDayLocationBreaks'), fn('markPrevDayRows')].join('\n') +
    '\nthis.merge = mergePrevDayLegs; this.breaks = prevDayLocationBreaks; this.mark = markPrevDayRows;', ctx);
  return ctx;
}
const plain = v => JSON.parse(JSON.stringify(v));
const D4 = { y: 2026, m: 12, d: 4 }, D5 = { y: 2026, m: 12, d: 5 }, D6 = { y: 2026, m: 12, d: 6 };
// a leg as parseMovementPlan gives it (UTC)
const leg = (date, flight, dep, arr, etd, eta, reg) => {
  const arrDate = parseInt(eta, 10) < parseInt(etd, 10) ? (date === D4 ? D5 : D6) : date;
  return { reg, flight, dep, arr, etd, eta, depDate: date, arrDate, source: 'movement', remarks: '', rawLine: `${flight} ${reg}` };
};

// today's base (5 Dec), the parts that matter
const today = () => [
  leg(D4, 'OD192', 'PER', 'DPS', '2325', '0310', '9M-LCW'),
  leg(D5, 'OD192', 'DPS', 'KUL', '0410', '0720', '9M-LCW'),
  leg(D5, 'OD205', 'KUL', 'DEL', '1005', '1535', '9M-LCW'),
  leg(D4, 'OD216', 'BOM', 'KUL', '1905', '0010', '9M-LDG'),
  leg(D5, 'OD522', 'KUL', 'DMK', '0155', '0405', '9M-LDG'),
  leg(D4, 'OD643', 'CSX', 'KUL', '1850', '2340', '9M-LNZ'),
  leg(D5, 'OD1900', 'KUL', 'TWU', '0145', '0445', '9M-LNZ'),
  leg(D4, 'OD128', 'MEL', 'KUL', '1930', '0415', '9M-LFC'),
];
// yesterday's last revision (4 Dec rev K)
const prevK = () => [
  leg(D4, 'OD806', 'SIN', 'KUL', '1400', '1500', '9M-LCW'),
  leg(D4, 'OD642', 'KUL', 'CSX', '2315', '0405', '9M-LCW'),
  leg(D5, 'OD643', 'CSX', 'KUL', '0505', '0955', '9M-LCW'),
  leg(D4, 'OD216', 'BOM', 'KUL', '2040', '0145', '9M-LDG'),
  leg(D4, 'OD191', 'KUL', 'PER', '1605', '2150', '9M-LNZ'),
  leg(D4, 'OD128', 'MEL', 'KUL', '1930', '0415', '9M-LFC'),     // same in both files: untouched
  leg(D4, 'OD693', 'CGO', 'KUL', '1500', '2030', '9M-LRM'),     // a plain arrival from yesterday: left to the carry-over (*)
];

test('flights yesterday\'s last revision changed replace today\'s stale copies; a retimed departure is added', () => {
  const c = load();
  const { legs, notes } = c.merge(today(), prevK(), D5);
  const by = f => plain(legs.filter(l => l.flight === f));
  assert.deepEqual(by('OD643').map(l => [l.reg, l.etd, l.prevDay]), [['9M-LCW', '0505', 'SWAP']], 'OD643 moved to LCW, LNZ\'s copy gone');
  assert.deepEqual(by('OD216').map(l => [l.reg, l.eta, l.prevDay]), [['9M-LDG', '0145', 'RTM']]);
  assert.deepEqual(by('OD642').map(l => [l.reg, l.etd, l.prevDay]), [['9M-LCW', '2315', 'ADDED']]);
  assert.equal(by('OD128')[0].prevDay, undefined, 'unchanged flight left alone');
  assert.equal(by('OD693').length, 0, 'plain arrivals from yesterday stay with the * carry-over');
  assert.equal(by('OD191').length, 0, 'departs 00:05 MYT on the board date: before 04:00, not added');
  assert.equal(notes.replaced.length, 2); assert.equal(notes.added.length, 1);
  // LCW's flights in time order after the merge, so the board pairs arrivals and departures right
  assert.deepEqual(plain(legs.filter(l => l.reg === '9M-LCW').map(l => l.flight)), ['OD642', 'OD192', 'OD192', 'OD643', 'OD205']);
});

test('the aircraft broken by the swap are flagged, nothing else is moved', () => {
  const c = load();
  const { legs } = c.merge(today(), prevK(), D5);
  const w = plain(c.breaks(legs, prevK()));
  assert.ok(w.some(x => /^CHECK 9M-LNZ: location break — OD191 in the previous day's last revision arrives PER but OD1900 departs KUL/.test(x)));
  assert.ok(!w.some(x => /9M-LCW|9M-LDG|9M-LFC/.test(x)), 'their first flight today follows on from yesterday');
  assert.deepEqual(plain(legs.filter(l => l.reg === '9M-LNZ').map(l => l.flight)), ['OD1900'], 'OD1900 keeps 9M-LNZ: no guess about who flies it');
});

test('a flight both files date today: yesterday\'s file wins only when ticked; a same-day flight is matched before a guess', () => {
  const c = load();
  const t = [leg(D5, 'OD805', 'KUL', 'SIN', '1120', '1220', '9M-LDP')];
  const p = [leg(D5, 'OD805', 'KUL', 'SIN', '1200', '1300', '9M-LDP')];
  const { legs } = c.merge(t, p, D5);
  assert.deepEqual(plain(legs.map(l => [l.etd, l.prevDay])), [['1200', 'RTM']]);
});

test('rows get "RTM / SWAP / ADDED per 04 DEC rev" in REMARK and a reason on the orange bar', () => {
  const c = load();
  const rows = [
    { reg: '9M-LDG', arrFlt: 'OD216', depFlt: 'OD522', remark: '', flags: [] },
    { reg: '9M-LCW', arrFlt: 'OD643', depFlt: 'OD205', remark: 'SOC 0105-0350', flags: [] },
    { reg: '9M-LCW', arrFlt: null, depFlt: 'OD642', remark: '', flags: [] },
  ];
  const { notes } = c.merge(today(), prevK(), D5);
  assert.equal(c.mark(rows, notes.changed, D4), 3);
  assert.deepEqual(plain(rows.map(r => r.remark)), ['RTM per 04 DEC rev', 'SOC 0105-0350 / SWAP per 04 DEC rev', 'ADDED per 04 DEC rev']);
  assert.match(rows[1].flags[0], /OD643 taken from the previous day's last revision \(box 1\): aircraft changed/);
});

test('page: the tick is off by default, used only while box 3 is empty, and saved with the day', () => {
  assert.match(html, /<input type="checkbox" id="prevIsNewer" \/>/);
  assert.match(js, /if \(document\.getElementById\("prevIsNewer"\)\.checked && prevForMerge\.trim\(\)\) \{\s*if \(newRevText\.trim\(\)\) prevMerge = \{ skipped: true \};/);
  assert.match(js, /o\._prevNewer = document\.getElementById\("prevIsNewer"\)\.checked;/);
  assert.match(js, /allIndependentLegs = mergePrevDayLegs\(allIndependentLegs, pl, baseDate\)\.legs;/, '"plan read twice" compares the same merged plan');
  // the merge happens before the sequence check, so the 10-minute turns and location breaks are found
  assert.ok(js.indexOf('prevMerge = m.notes;') < js.indexOf('warnings.push(...checkSequenceAnomalies(allLegs));'));
});
