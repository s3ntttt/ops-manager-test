// Reading SOCs from an MCC chart screenshot (KUL board). The pictures here are drawn in code, a small copy of the
// MCC layout, so no real chart has to be kept in the repo. Fixed on 5 Dec 2026: 7 of 9 KUL SOCs were skipped because
// the word SOC was misread, times were out when one red line was missed, and 9M-LCK got an older flight.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadReader() {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'kul', 'kul-board.js'), 'utf8');
  const a = js.indexOf('function socGeometry'), b = js.indexOf('/* FGS:');
  assert.ok(a > 0 && b > a);
  const ctx = vm.createContext({ Math, String, Map, Set, Uint8Array, Float32Array, Uint8ClampedArray, Array, Number });
  const st = js.slice(js.indexOf('function socStation('), js.indexOf('\n}\n', js.indexOf('function socStation(')) + 3);
  vm.runInContext('const KUL = "KUL";\n' + st + js.slice(a, b) + '\nthis.read = socReadChart; this.geo = socGeometry; this.bar = socBarRead;', ctx);
  return ctx;
}

// A chart W x 200: name column (yellow) left of x=154, grey background, grey hour lines every 30 px from x=160,
// dark-red UTC-midnight line(s), row lines at y=40 and y=120. Row 2 (y 41..119) holds the test items.
function chart({ W = 600, redX = [250], boxes = [], bars = [], step = 30, shapes = [] } = {}) {
  const H = 200, data = new Uint8ClampedArray(W * H * 4);
  const put = (x, y, [r, g, b]) => { const i = (y * W + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; };
  const rect = (x0, y0, w, h, c) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) put(x, y, c); };
  rect(0, 0, 154, H, [255, 255, 180]);
  rect(154, 0, W - 154, H, [240, 240, 240]);
  for (let x = 160; x < W; x += step) if (!redX.includes(x)) rect(x, 0, 1, H, [128, 128, 128]);
  for (const x of redX) rect(x, 0, 1, H, [83, 19, 20]);
  rect(0, 40, W, 1, [100, 100, 100]); rect(0, 120, W, 1, [100, 100, 100]);
  for (const b of bars) rect(b.x, 50, b.w, 26, b.c || [60, 130, 220]);
  for (const b of boxes) rect(b.x, b.y ?? 50, b.w, b.h ?? 27, [254, 205, 206]);
  for (const sh of shapes) rect(sh.x, sh.y, sh.w, sh.h, [254, 205, 206]);   // loose pink pieces (not a box)
  return { data, width: W, height: H };
}
const texts = r => JSON.parse(JSON.stringify(r.socs.map(s => s.text)));
// The text reader is replaced by answers chosen by crop width: (crop width - 2) * 3 + 20 px after socPrep.
const ocrBy = byWidth => async (prep) => {
  if (prep.width === 470) return '9M-LNA';          // the aircraft-name column
  return byWidth[(prep.width - 20) / 3 + 2] || '';
};

test('every pink box is an SOC, even when the word SOC is misread; times from the grid when one red line is seen', async () => {
  const c = loadReader();
  const img = chart({ boxes: [{ x: 400, w: 90 }] });
  const g = c.geo(img);
  assert.equal(g.lineX.length, 1);
  assert.equal(Math.round(g.pxPerHour), 30, 'hour width measured from the grey hour lines');
  const r = await c.read(img, ocrBy({ 90: 'MTCE (KUL) 03C DUE 05' }));
  // red line at x=250 = 08:00 KUL; 150 px later at 30 px/h = 13:00; 90 px long = 3 h
  assert.deepEqual(texts(r), ['9M-LNA SOC 1300-1600 D0']);
  assert.ok(!r.warn.some(w => /skipped/.test(w)));
});

test('a station misread close to KUL is taken as KUL; a clear outstation stays outstation', async () => {
  const c = loadReader();
  const img = chart({ boxes: [{ x: 400, w: 90 }] });
  assert.equal((await c.read(img, ocrBy({ 90: 'MTCE (KUI) SOC DUE 05' }))).socs[0].station, 'KUL');
  const out = await c.read(img, ocrBy({ 90: 'MTCE (KCH) SOC EXTRA' }));
  assert.equal(out.socs[0].station, 'KCH');
  assert.match(out.socs[0].text, /^9M-LNA \(KCH\) SOC/);
});

test('one red line missed: the earlier one is placed 24 h back from the grid, so the day and times stay right', async () => {
  const c = loadReader();
  // lines would be at 160 and 880 (24 h x 30 px); only 880 is drawn
  const img = chart({ W: 1000, redX: [880], boxes: [{ x: 400, w: 90 }] });
  const g = c.geo(img);
  assert.deepEqual([...g.lineX].map(Math.round), [160, 880]);
  const r = await c.read(img, ocrBy({ 90: 'MTCE (KUL) SOC DUE 05' }));
  // 400 is 240 px after 160 = 8 h after 08:00 KUL
  assert.deepEqual(texts(r), ['9M-LNA SOC 1600-1900 D0']);
  assert.ok(r.warn.some(w => /placed 24 h away/.test(w)));
});

test('AFTER uses the nearest flight only: no number on the chart gives "AFTER SBW" and a note, never an older flight', async () => {
  const c = loadReader();
  const img = chart({ boxes: [{ x: 400, w: 90 }], bars: [{ x: 200, w: 50 }, { x: 330, w: 60 }] });
  const r = await c.read(img, ocrBy({ 90: 'MTCE (KUL) SOC EXTRA', 60: 'SBW OD', 50: 'PEN OD 1132 KUL' }));
  assert.deepEqual(texts(r), ['9M-LNA SOC 1300-1600 D0 AFTER SBW']);
  assert.ok(r.warn.some(w => /from SBW\) has no number/.test(w)));
});

test('AFTER skips a purple MTCE box and a departure from KUL, and takes the arrival before them', async () => {
  const c = loadReader();
  const img = chart({ boxes: [{ x: 400, w: 90 }], bars: [{ x: 200, w: 50 }, { x: 270, w: 40 }, { x: 330, w: 60, c: [130, 40, 220] }] });
  const r = await c.read(img, ocrBy({ 90: 'MTCE (KUL) SOC DUE 05', 60: 'MTCE (KUL) B094480 DUE 6', 40: 'KUL OD', 50: 'PEN OD 1132 KUL' }));
  assert.deepEqual(texts(r), ['9M-LNA SOC 1300-1600 D0 AFTER OD1132']);
});

test('what a flight bar says', () => {
  const c = loadReader();
  assert.equal(c.bar('SYX OD 631 KUL').flight, 'OD631');
  assert.equal(c.bar('4SBW OD').origin, 'SBW');
  assert.equal(c.bar('KUL OD 616 PVG').departure, true);
  assert.equal(c.bar('KUL OD').departure, true);
  assert.equal(c.bar('MICE (KUL) B087667').other, true);
  assert.deepEqual({ ...c.bar('~~') }, {});
});

test('a list line "AFTER SBW" is accepted by the SOC list and matched by time (no flight number)', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'kul', 'kul-board.js'), 'utf8');
  const i = js.indexOf('function parseSocList(');
  const ctx = vm.createContext({});
  const st = js.slice(js.indexOf('function socStation('), js.indexOf('\n}\n', js.indexOf('function socStation(')) + 3);
  vm.runInContext('const KUL = "KUL";\n' + st + js.slice(i, js.indexOf('\n}\n', i) + 3) + '\nthis.p = parseSocList;', ctx);
  const [s] = ctx.p('9M-LCK SOC 0105-0350 D1 AFTER SBW');
  assert.equal(s.reg, '9M-LCK'); assert.equal(s.day, 1); assert.equal(s.after, null); assert.equal(s.start, 65);
});

test('the status line counts every outstation SOC found, not only new lines', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'kul', 'kul-board.js'), 'utf8');
  assert.match(js, /const away = lines\.filter\(/);
});

test('the chart reader puts a misread station right: (5ZB) is SZB', async () => {
  const c = loadReader();
  const r = await c.read(chart({ boxes: [{ x: 400, w: 90 }] }), ocrBy({ 90: 'MTCE (5ZB) SOC DUE 05' }));
  assert.equal(r.socs[0].station, 'SZB');
  assert.match(r.socs[0].text, /^9M-LNA \(SZB\) SOC/);
});

test('two SOCs one above the other on neighbouring rows stay two (9M-LFG over 9M-LFJ, 5 Dec 2026)', async () => {
  const c = loadReader();
  // row line at y=120: one box ends at 118, the next starts at 122
  const img = chart({ boxes: [{ x: 400, w: 90, y: 92, h: 27 }, { x: 340, w: 90, y: 122, h: 27 }] });
  assert.equal(c.geo(img).boxes.length, 2);
  const r = await c.read(img, ocrBy({ 90: 'MTCE (KUL) SOC DUE 05' }));
  assert.deepEqual(texts(r), ['9M-LNA SOC 1300-1600 D0', '9M-LNA SOC 1100-1400 D0']);
});


// 6 Dec 2026: a smaller MCC screenshot (about 25 px per hour instead of 30) had every SOC box come out just under the
// fixed minimum size, so the reader answered "No pink SOC boxes found". The limits now follow the chart's scale.
test('a smaller screenshot (25 px per hour): the SOC boxes are still found, and the times scale with it', async () => {
  const c = loadReader();
  // red line at x=260 (08:00 KUL); box 100 px later at 25 px/h = 12:00 KUL, 66 px wide = 2 h 38 min, only 20 px tall
  const img = chart({ W: 700, step: 25, redX: [260], boxes: [{ x: 360, w: 66, h: 20 }] });
  const g = c.geo(img);
  assert.equal(Math.round(g.pxPerHour), 25);
  assert.equal(g.boxes.length, 1, 'the small box is kept');
  const r = await c.read(img, async (prep) => (prep.width === 620 ? '9M-LNA' : 'MTCE (KUL) SOC DUE 6'));
  assert.deepEqual(texts(r), ['9M-LNA SOC 1200-1440 D0']);
});

test('pink that is not a solid block (the red date text in the header) is not taken for an SOC box', () => {
  const c = loadReader();
  // an L of pink, 66 x 24 overall but only half of it filled: the shape the header text leaves after cleaning up
  const img = chart({ W: 700, step: 25, redX: [260], shapes: [{ x: 360, y: 55, w: 66, h: 10 }, { x: 360, y: 65, w: 10, h: 14 }] });
  assert.equal(c.geo(img).boxes.length, 0);
});

test('a smaller screenshot is enlarged more before reading (4x instead of 3x), and S2B is read as SZB', async () => {
  const c = loadReader();
  const widths = [];
  await c.read(chart({ W: 700, step: 25, redX: [260], boxes: [{ x: 360, w: 66, h: 20 }] }), async (prep) => { widths.push(prep.width); return '9M-LNA'; });
  assert.ok(widths.includes((152 - 2) * 4 + 20), 'the name column at 4x');
  const big = [];
  await c.read(chart({ boxes: [{ x: 400, w: 90 }] }), async (prep) => { big.push(prep.width); return '9M-LNA'; });
  assert.ok(big.includes((152 - 2) * 3 + 20), 'a normal-size chart stays at 3x');
  const out = await c.read(chart({ W: 700, step: 25, redX: [260], boxes: [{ x: 360, w: 66, h: 20 }] }),
    async (prep) => (prep.width === 620 ? '9M-LNA' : 'MTCE (S2B) SOC DUE 05'));
  assert.equal(out.socs[0].station, 'SZB');
});
