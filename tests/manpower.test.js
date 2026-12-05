const test = require('node:test');
const assert = require('node:assert/strict');
const mp = require('../lib/manpower');
const { runOnce } = require('../lib/watcher');
const { loadApp } = require('../lib/sandbox');

const snap = (people, tech, alloc = []) => ({ staff: Object.fromEntries(people.map(([id, n, w, v]) => [id, { n, w, v }])), tech, alloc });
const L = 'Shift C NIGHT 6 Dec';

test('manpower: first copy is a baseline; a change waits one more check; a change that goes back sends nothing', () => {
  const a = snap([['1', 'AMIR', 1, 'NIGHT'], ['2', 'HAFIZ', 0, 'OFF']], 12, [['AMIR', ['SOC 9M-LRM']]]);
  const b = snap([['1', 'AMIR', 0, 'MC'], ['2', 'HAFIZ', 0, 'OFF']], 11, [['AMIR', ['SOC 9M-LRM']]]);
  let r = mp.step(null, a, L); assert.equal(r.msg, null);
  r = mp.step(r.state, b, L); assert.equal(r.msg, null, 'first sight: wait');
  const back = mp.step(r.state, a, L); assert.equal(back.msg, null, 're-typed and changed back: nothing');
  assert.equal(back.state.pending, null);
  r = mp.step(r.state, b, L);
  assert.ok(r.msg, 'seen twice: posted');
  assert.match(r.msg.title, /Shift C NIGHT 6 Dec: allocated staff off/);
  assert.match(r.msg.body, /AMIR\*\*: NIGHT → MC\. Was on SOC 9M-LRM/);
  assert.equal(r.msg.ping, true, 'someone in the plan went off: pings the shift role');
  assert.equal(mp.step(r.state, b, L).msg, null, 'posted once only');
});

test('manpower: a swap shows out and in; one unallocated change stays in the log only', () => {
  const a = snap([['1', 'AMIR', 1, 'NIGHT'], ['2', 'HAFIZ', 0, 'OFF'], ['3', 'ALI', 1, 'NIGHT']], 12);
  const swap = snap([['1', 'AMIR', 0, 'MC'], ['2', 'HAFIZ', 1, 'NIGHT'], ['3', 'ALI', 1, 'NIGHT']], 12);
  let r = mp.step(mp.step({ base: a }, swap, L).state, swap, L);
  assert.match(r.msg.title, /swap/);
  assert.match(r.msg.body, /Out: AMIR \(NIGHT → MC\)/);
  assert.match(r.msg.body, /In: HAFIZ \(OFF → NIGHT\)/);
  assert.equal(r.msg.ping, false, 'a swap of people not in the plan does not ping');
  const one = snap([['1', 'AMIR', 1, 'NIGHT'], ['2', 'HAFIZ', 0, 'OFF'], ['3', 'ALI', 0, 'AL']], 12);
  r = mp.step(mp.step({ base: a }, one, L).state, one, L);
  assert.equal(r.msg, null, 'ALI on AL, not allocated, technicians still 12: no post');
});

test('manpower: a sudden change of 2 or more posts', () => {
  const a = snap([['1', 'A', 1, 'NIGHT'], ['2', 'B', 1, 'NIGHT'], ['3', 'C', 1, 'NIGHT']], 14);
  const b = snap([['1', 'A', 0, 'MC'], ['2', 'B', 0, 'MC'], ['3', 'C', 1, 'NIGHT']], 14);
  const r = mp.step(mp.step({ base: a }, b, L).state, b, L);
  assert.match(r.msg.title, /sudden change/);
  assert.match(r.msg.body, /On duty -2 at once/);
});

test('manpower: Line Ops technicians below 11 posts red, again when lower, once when back', () => {
  const p = [['1', 'A', 1, 'NIGHT']];
  const go = (from, to) => { const r = mp.step({ base: snap(p, from) }, snap(p, to), L); return mp.step(r.state, snap(p, to), L).msg; };
  let m = go(11, 10.83);
  assert.ok(m.red); assert.match(m.body, /Line Ops technicians 10\.83\*\* \(below 11, was 11\)/);
  m = go(10.83, 9); assert.ok(m.red, 'drops further');
  m = go(9, 9.5); assert.equal(m, null, 'still low but better: no repeat');
  m = go(9.5, 11); assert.ok(!m.red); assert.match(m.body, /back to 11/);
  assert.equal(go(13, 12), null, 'above 11: nothing');
});

test('manpower: C and D channels, either one alone serves both; off with none', () => {
  const C = 'https://discord.com/api/webhooks/1/c', D = 'https://discord.com/api/webhooks/2/d';
  assert.equal(mp.hookFor('C', { DISCORD_MANPOWER_C_WEBHOOK_URL: C, DISCORD_MANPOWER_D_WEBHOOK_URL: D }), C);
  assert.equal(mp.hookFor('D', { DISCORD_MANPOWER_C_WEBHOOK_URL: C, DISCORD_MANPOWER_D_WEBHOOK_URL: D }), D);
  assert.equal(mp.hookFor('D', { DISCORD_MANPOWER_C_WEBHOOK_URL: C }), C);
  assert.equal(mp.enabled({}), false);
  assert.equal(mp.enabled({ DISCORD_MANPOWER_D_WEBHOOK_URL: 'nope' }), false);
  assert.equal(mp.status({ DISCORD_MANPOWER_C_WEBHOOK_URL: C }).D, 'shares the other channel');
});

test('manpower: ended shifts are skipped (DAY after 19:00, NIGHT after 07:00 next day)', () => {
  assert.equal(mp.ended('2026-12-06', 'DAY', '2026-12-06', 18), false);
  assert.equal(mp.ended('2026-12-06', 'DAY', '2026-12-06', 19), true);
  assert.equal(mp.ended('2026-12-05', 'NIGHT', '2026-12-06', 6), false);
  assert.equal(mp.ended('2026-12-05', 'NIGHT', '2026-12-06', 7), true);
  assert.equal(mp.ended('2026-12-07', 'NIGHT', '2026-12-06', 3), false);
});

test('manpower: Discord post without a ping role does not @-ping, is capped per day, and names the manpower sender', async () => {
  const env = { DISCORD_MANPOWER_C_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/c', DISCORD_PING: 'role:157877271915423744' };
  const sent = [];
  const fetchFn = async (u, o) => { sent.push(JSON.parse(o.body)); return { ok: true, status: 204 }; };
  assert.equal(await mp.post('C', { title: 'Shift C: LO technicians low', body: 'x', red: true }, { env, fetchFn, day: 'T1' }), 'sent');
  assert.equal(sent[0].content, undefined);
  assert.deepEqual(sent[0].allowed_mentions, { parse: [] });
  assert.equal(sent[0].username, 'OPS Manager · Manpower');
  for (let i = 1; i < mp.DAILY_CAP; i++) await mp.post('C', { title: 't', body: 'b' }, { env, fetchFn, day: 'T1' });
  assert.equal(await mp.post('C', { title: 't', body: 'b' }, { env, fetchFn, day: 'T1' }), 'daily limit');
});

test('manpower: the app counts Line Ops technicians (fractions, manual backups) and lists the allocation', () => {
  const app = loadApp({ shift: 'NIGHT', group: 'C' });
  app.run(`S.staff = [
    {id:'1', shortName:'A', team:'LO', category:'TECH', schedVal:'NIGHT', avail:{st:'WORKING'}},
    {id:'2', shortName:'B', team:'LO', category:'TECH', schedVal:'NIGHT', avail:{st:'WORKING'}},
    {id:'3', shortName:'C', team:'LO', category:'LAE B1', schedVal:'NIGHT', avail:{st:'WORKING'}},
    {id:'4', shortName:'D', team:'IRR', category:'TECH', schedVal:'NIGHT', avail:{st:'WORKING'}},
    {id:'5', shortName:'E', team:'LO', category:'TECH', schedVal:'MC', avail:{st:'ABSENT'}}];
    S.backups.lo = [{name:'X', pos:'TECH', time:'0100-0700'}];
    S.roles.mojo = ['A','',''];
    S.soc = [{flight:'OD132', name:'B', time:'', remark:''}];`);
  assert.equal(app.run('loTechCount("NIGHT")'), 3, 'A + B + manual backup X (the Summary HEADCOUNT counts a manual backup as 1)');
  app.run(`S.transfers = [{id:'2', toDept:'IRR'}]; S.actingGL.lo = 'X';`);
  assert.equal(app.run('loTechCount("NIGHT")'), 1, 'B moved to IRR, X is acting GL: both off the L/O figure');
  assert.deepEqual(JSON.parse(app.run('JSON.stringify(loTechTransfersOut())')), ['B → IRR']);
  app.run(`S.transfers = []; S.actingGL.lo = ''; S.backups.lo = [];`);
  const alloc = JSON.parse(app.run('JSON.stringify([...allocationOf()])'));
  assert.deepEqual(Object.fromEntries(alloc), { A: ['MOJO'], B: ['SOC OD132'] });
  app.run(`S.staff.push({id:'6', shortName:'F', team:'LO', category:'TECH', schedVal:'(1/2) NIGHT', avail:{st:'WORKING', half:true}})`);
  assert.equal(app.run('loTechCount("NIGHT")'), 2.5, 'half shift 0.5, as on the Summary tab');
});

const HEAD = ['Team', 'Staff ID', 'Staff Name', 'Designation', 'Aircraft', 'Desig Code', 'Type', 'Team', 'Shift', '30 Apr 2026', '01 May 2026', '02 May 2026'];
const row = (id, name, sched) => ['', id, name, 'AIRCRAFT TECHNICIAN', 'A320', 'TECH', '', 'LO', 'C', 'DAY', 'DAY', sched];
const sheet = scheds => [[''], HEAD, ['LINE OPERATIONS SHIFT C'], ...scheds.map((s, i) => row('M1' + String(i).padStart(4, '0'), 'TECH ' + String.fromCharCode(65 + i) + ' BIN X', s))];

test('manpower: the sheet watcher posts once a roster change hits an allocated technician and the count drops below 11', async () => {
  const db = { 'shifts/2026-05-02_C_NIGHT': { roles: { mojo: ['TECH A', '', ''] } } };
  let rows = sheet(Array(11).fill('NIGHT'));
  const posts = [], realFetch = global.fetch;
  global.fetch = async (url, opt = {}) => {
    const u = String(url), ok = body => ({ ok: true, status: 200, json: async () => body });
    if (u.includes('discord.com')) { posts.push(JSON.parse(opt.body)); return { ok: true, status: 204 }; }
    if (u.includes('identitytoolkit')) return ok({ idToken: 't', refreshToken: 'r', expiresIn: '3600' });
    if (u.includes('sheets.googleapis')) return ok({ values: rows });
    const p = decodeURIComponent(u.split('.json')[0].split('/').slice(3).join('/'));
    if (opt.method === 'PUT') { db[p] = JSON.parse(opt.body); return ok(null); }
    return ok(db[p] ?? null);
  };
  process.env.DISCORD_MANPOWER_C_WEBHOOK_URL = 'https://discord.com/api/webhooks/1/c';
  const cfg = { key: 'k', db: 'https://db.test', sheetsKey: 's', groups: ['C'], tz: 'UTC', dates: ['2026-05-02'], nowIso: '2026-05-02', nowHour: 3, manpower: true };
  const quiet = { log() {}, warn: process.env.DBG ? console.warn : () => {} };
  try {
    await runOnce(cfg, quiet);
    assert.equal(db['settings/manpowerSnap/2026-05-02_C_NIGHT'].base.tech, 11);
    rows = sheet(['MC', ...Array(10).fill('NIGHT')]);
    await runOnce(cfg, quiet);
    assert.equal(posts.length, 0, 'first sight: waits a check');
    await runOnce(cfg, quiet);
    assert.equal(posts.length, 1, posts.map(p => p.embeds[0].title).join(' | '));
    const e = posts[0].embeds[0];
    assert.match(e.title, /Shift C NIGHT 2 May: allocated staff off, LO technicians low/);
    assert.match(e.description, /TECH A\*\*: NIGHT → MC\. Was on MOJO/);
    assert.match(e.description, /Line Ops technicians 10\*\* \(below 11, was 11\)/);
    await runOnce(cfg, quiet);
    assert.equal(posts.length, 1, 'no repeat');
  } finally { global.fetch = realFetch; delete process.env.DISCORD_MANPOWER_C_WEBHOOK_URL; }
});

test('manpower: only shifts the group works are watched (read from the roster, any rotation)', () => {
  const on = n => Array.from({ length: n }, (_, i) => ({ id: String(i), avail: { st: 'WORKING' } }));
  assert.equal(mp.groupWorks(on(10)), true);
  assert.equal(mp.groupWorks(on(6)), false, 'STBY day with 6 called in: still not their shift');
  assert.equal(mp.groupWorks([...on(3), ...on(4).map(s => ({ ...s, isBackup: true }))]), false, 'off day: only backups called in');
  assert.equal(mp.groupWorks([...on(2), { id: 'x', avail: { st: 'OFF' } }]), false);
});

test('manpower (in the app): a transfer LO → IRR that takes Line Ops technicians below 11 posts, with the transfer as the reason', () => {
  const app = loadApp({ shift: 'NIGHT', group: 'C' });
  app.run(`S.staff = Array.from({length:11}, (_,i)=>({id:'t'+i, shortName:'T'+i, team:'LO', category:'TECH', schedVal:'NIGHT', avail:{st:'WORKING'}}));`);
  const snapOf = () => ({ staff: {}, tech: app.run('loTechCount("NIGHT")'), alloc: [], xfer: JSON.parse(app.run('JSON.stringify(loTechTransfersOut())')) });
  const before = snapOf();
  assert.equal(before.tech, 11);
  app.run(`S.transfers = [{id:'t3', toDept:'IRR'}]`);
  const after = snapOf();
  assert.equal(after.tech, 10);
  const r = mp.step(mp.step({ base: before }, after, L).state, after, L);
  assert.ok(r.msg && r.msg.red);
  assert.match(r.msg.body, /Line Ops technicians 10\*\* \(below 11, was 11\)/);
  assert.match(r.msg.body, /Transfer: T3 → IRR/);
  const t2 = { ...after, tech: 12, xfer: ['T3 → IRR'] };
  assert.equal(mp.step(mp.step({ base: { ...before, tech: 13 } }, t2, L).state, t2, L).msg, null, 'a transfer that leaves 11 or more: no post');
});

test('manpower: a transfer from Line Ops to IRR that takes technicians below 11 posts and names the transfer', () => {
  const p = [['1', 'A', 1, 'NIGHT']];
  const a = { ...snap(p, 11), xfer: [] }, b = { ...snap(p, 10), xfer: ['AMIR → IRR'] };
  const m = mp.step(mp.step({ base: a }, b, L).state, b, L).msg;
  assert.ok(m.red);
  assert.match(m.body, /Line Ops technicians 10\*\* \(below 11, was 11\)\nTransfer: AMIR → IRR/);
});

test('manpower: only the red "below 11" post @-pings, each shift its own role', async () => {
  const env = { DISCORD_MANPOWER_C_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/c',
    DISCORD_MANPOWER_C_PING: 'role:111111111111111111', DISCORD_MANPOWER_D_PING: 'role:222222222222222222' };
  const sent = [], fetchFn = async (u, o) => { sent.push(JSON.parse(o.body)); return { ok: true, status: 204 }; };
  await mp.post('C', { title: 'low', body: 'x', red: true }, { env, fetchFn, day: 'P1' });
  await mp.post('D', { title: 'low', body: 'x', red: true }, { env, fetchFn, day: 'P1' });
  await mp.post('C', { title: 'swap', body: 'x' }, { env, fetchFn, day: 'P1' });
  await mp.post('C', { title: 'allocated off', body: 'x', ping: true }, { env, fetchFn, day: 'P1' });
  assert.equal(sent[0].content, '<@&111111111111111111>');
  assert.deepEqual(sent[0].allowed_mentions, { parse: [], roles: ['111111111111111111'] });
  assert.equal(sent[1].content, '<@&222222222222222222>', 'Shift D pings its own role (on the shared channel too)');
  assert.equal(sent[2].content, undefined, 'a swap does not ping');
  assert.equal(sent[3].content, '<@&111111111111111111>', 'allocated staff off pings');
  const st = mp.status(env);
  assert.match(st.pingC, /pings role:1/); assert.match(mp.status({ DISCORD_MANPOWER_D_PING: 'bob' }).pingD, /not understood/);
});

test('manpower: Self-check test posts a red sample to each channel with its role ping, outside the daily limit', async () => {
  const env = { DISCORD_MANPOWER_C_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/c', DISCORD_MANPOWER_C_PING: 'role:111111111111111111' };
  const sent = [], fetchFn = async (u, o) => { sent.push([u, JSON.parse(o.body)]); return { ok: true, status: 204 }; };
  const r = await mp.sendTest({ env, fetchFn });
  assert.equal(r.C, 'sent'); assert.equal(r.Cping, 'with the role ping');
  assert.equal(r.D, 'sent', 'D shares the C channel'); assert.equal(r.Dping, 'no ping role set');
  assert.equal(sent[0][1].content, '<@&111111111111111111>');
  assert.match(sent[0][1].embeds[0].title, /Shift C: TEST/);
  assert.match(sent[1][1].embeds[0].description, /posts here/);
  assert.equal((await mp.sendTest({ env: {}, fetchFn })).C, 'off (no webhook set)');
  const fail = await mp.sendTest({ env, fetchFn: async () => ({ ok: false, status: 404 }) });
  assert.match(fail.C, /failed: HTTP 404 \(the webhook was deleted/);
  assert.match(require('fs').readFileSync(require('path').join(__dirname, '../public/admin/index.html'), 'utf8'), /id="scMpTest"/);
  assert.match(require('fs').readFileSync(require('path').join(__dirname, '../lib/admin.js'), 'utf8'), /\/api\/admin\/manpower\/test', aiLimiter, requireAuth, requireAdmin/);
});

test('manpower: people swapped or transferred in the app are in the plan, so an MC or course for them pings', () => {
  const app = loadApp({ shift: 'NIGHT', group: 'C' });
  app.run(`S.staff = [
    {id:'1', shortName:'TINA', team:'LO', category:'TECH', schedVal:'NIGHT', avail:{st:'WORKING'}},
    {id:'2', shortName:'ROY', team:'IRR', category:'TECH', schedVal:'NIGHT', avail:{st:'WORKING'}},
    {id:'3', shortName:'SAM', team:'LO', category:'TECH', schedVal:'NIGHT', avail:{st:'WORKING'}}];
    S.swaps = [{id1:'1', id2:'2'}]; S.transfers = [{id:'3', toDept:'IRR'}];`);
  const alloc = Object.fromEntries(JSON.parse(app.run('JSON.stringify([...allocationOf()])')));
  assert.deepEqual(alloc.TINA, ['swap with ROY (LO→IRR)']);
  assert.deepEqual(alloc.ROY, ['swap with TINA (IRR→LO)']);
  assert.deepEqual(alloc.SAM, ['transfer LO→IRR']);
  const a = snap([['2', 'ROY', 1, 'NIGHT']], 12, [...Object.entries(alloc)]);
  const b = snap([['2', 'ROY', 0, '(C1)']], 12, [...Object.entries(alloc)]);
  const m = mp.step(mp.step({ base: a }, b, L).state, b, L).msg;
  assert.match(m.body, /ROY\*\*: NIGHT → \(C1\)\. Was on swap with TINA \(IRR→LO\)/);
  assert.equal(m.ping, true);
});
