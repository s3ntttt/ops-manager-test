// Plot Board photos in the cloud: boardPhoto/<date>_<shift>_<group>/b1..b5 = { d: "data:image/jpeg;base64,...", by, at }.
// The board is made before the shift starts and used during it (Wilsent, 5 Dec 2026), so the server deletes a shift's photos
// when that shift ends: DAY at 1900, NIGHT at 0700 the next morning (Malaysia time; up to 4 Dec 2026 the shifts ended 1800 / 0600).
// The name positions (boardPlot/...) are kept: they are tiny.
const NEW_TIMES_FROM = '2026-12-04';

function shiftEndMs(key) {
  const m = /^(\d{4}-\d{2}-\d{2})_(DAY|NIGHT)_[A-Za-z0-9]+$/.exec(String(key || ''));
  if (!m) return null;
  const late = m[1] >= NEW_TIMES_FROM;
  const midnight = Date.parse(m[1] + 'T00:00:00+08:00');
  if (isNaN(midnight)) return null;
  const hours = m[2] === 'DAY' ? (late ? 19 : 18) : 24 + (late ? 7 : 6);
  return midnight + hours * 3600000;
}
const ended = (key, now = Date.now()) => { const e = shiftEndMs(key); return e !== null && now >= e; };

// Deletes the photos of every shift that has ended. Keys it cannot read are left alone.
async function sweep(client, now = Date.now()) {
  if (!client || !client.configured()) return [];
  const keys = Object.keys((await client.get('boardPhoto', '&shallow=true')) || {});
  const gone = [];
  for (const k of keys) if (ended(k, now)) { await client.del('boardPhoto/' + k); gone.push(k); }
  if (gone.length) console.log('[PLOT] removed the board photos of ended shifts: ' + gone.join(', '));
  return gone;
}

function start(client = require('./fbrest').makeClient('ops-plot', { mode: 'edit', name: 'SERVER', server: true }), everyMin = 5) {
  const run = () => sweep(client).catch(e => console.error('[PLOT] photo clean-up failed:', e.message));
  const t = setTimeout(run, 15000); if (t.unref) t.unref();
  const i = setInterval(run, everyMin * 60000); if (i.unref) i.unref();
}

module.exports = { shiftEndMs, ended, sweep, start };
