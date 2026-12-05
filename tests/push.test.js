// Phone notifications for the admin (5 Dec 2026): web push when an error that needs a look comes in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makePush } = require('../lib/push');

function fakeDb() {
  const data = {};
  const at = p => p.split('/').reduce((o, k) => (o == null ? undefined : o[k]), data);
  const set = (p, v) => { const ks = p.split('/'); let o = data; ks.slice(0, -1).forEach(k => { o[k] = o[k] || {}; o = o[k]; }); if (v === null) delete o[ks.at(-1)]; else o[ks.at(-1)] = v; };
  return { data, client: { configured: () => true, get: async p => at(p) ?? null, put: async (p, v) => set(p, v), del: async p => set(p, null) } };
}
const sub = n => ({ endpoint: 'https://push.example/' + n, keys: { p256dh: 'BPk' + n, auth: 'au' + n } });

test('keys are made once and kept in the database (server only); devices are saved and removed', async () => {
  const db = fakeDb(); const sent = [];
  const p = makePush({ db: () => db.client, send: async (s, payload) => sent.push([s.endpoint, JSON.parse(payload)]) });
  const pub = await p.publicKey();
  assert.ok(pub.length > 40); assert.equal(db.data.opsAdmin.push.vapid.publicKey, pub); assert.ok(db.data.opsAdmin.push.vapid.privateKey);
  assert.equal(await makePush({ db: () => db.client }).publicKey(), pub, 'a restart reads the same keys');
  await p.subscribe(sub(1), 'WILSENT', 'iPhone');
  assert.deepEqual(await p.info(), { devices: 1, where: 'database' });
  assert.equal(Object.keys(db.data.opsAdmin.push.devices).length, 1);
  await assert.rejects(p.subscribe({ endpoint: 'http://x' }, 'W'), /not a push subscription/);
  const r = await p.sendAll('T', 'B');
  assert.deepEqual(r, { sent: 1, removed: 0, failed: [], devices: 1 }); assert.equal(sent[0][1].title, 'T');
  await p.unsubscribe(sub(1).endpoint);
  assert.equal((await p.info()).devices, 0); assert.deepEqual(db.data.opsAdmin.push.devices, {});
});

test('an error that needs a look notifies; the same message at most once an hour; at most 6 an hour; gone devices forgotten', async () => {
  const db = fakeDb(); let t = 1e12; const sent = [];
  const p = makePush({ db: () => db.client, now: () => t, send: async (s, payload) => { if (s.endpoint.endsWith('gone')) { const e = new Error('gone'); e.statusCode = 410; throw e; } sent.push(JSON.parse(payload)); } });
  assert.deepEqual(await p.notifyError({ kind: 'error', msg: 'x' }), { skipped: 'no devices' });
  await p.subscribe(sub(1), 'WILSENT'); await p.subscribe(sub('gone'), 'WILSENT');
  const r = await p.notifyError({ kind: 'error', msg: "Cannot read properties of null (reading 'classList')", user: 'STOKI', page: '/' });
  assert.deepEqual(r, { sent: 1, removed: 1, failed: [], devices: 1 });
  assert.equal(sent[0].title, 'OPS Manager: needs a look'); assert.match(sent[0].body, /classList[\s\S]*STOKI · \//); assert.equal(sent[0].url, '/admin/');
  assert.deepEqual(await p.notifyError({ kind: 'error', msg: "Cannot read properties of null (reading 'classList')" }), { skipped: 'same message within the hour' });
  t += 61 * 60000;
  assert.equal((await p.notifyError({ kind: 'error', msg: "Cannot read properties of null (reading 'classList')" })).sent, 1);
  for (let i = 0; i < 5; i++) await p.notifyError({ kind: 'error', msg: 'm' + i });
  assert.deepEqual(await p.notifyError({ kind: 'error', msg: 'one too many' }), { skipped: 'hourly limit' });
});

test('wiring: only new "needs a look" errors (and quiet ones that lose data or repeat) notify; admin-only routes; the service worker shows it and opens Self-check', () => {
  const admin = fs.readFileSync(path.join(__dirname, '..', 'lib', 'admin.js'), 'utf8');
  assert.match(admin, /const why = shouldAlert\(entry\);\s*if \(why\) \{[\s\S]*?push\.notifyError\(shown\)/);
  for (const r of ["get\\('/api/admin/push'", "post\\('/api/admin/push/subscribe'", "post\\('/api/admin/push/unsubscribe'", "post\\('/api/admin/push/test'"])
    assert.match(admin, new RegExp('app\\.' + r + ', requireAuth, requireAdmin,'));
  const sw = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  assert.match(sw, /self\.addEventListener\('push'/); assert.match(sw, /self\.addEventListener\('notificationclick'/);
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin', 'admin.js'), 'utf8');
  assert.match(page, /pushManager\.subscribe\(\{ userVisibleOnly: true, applicationServerKey:/);
  assert.match(page, /Add to Home Screen/);
});

test('a send the push service refuses is reported (status and reason), not counted as sent', async () => {
  const db = fakeDb();
  const p = makePush({ db: () => db.client, send: async () => { const e = new Error('Received unexpected response code'); e.statusCode = 403; e.body = '{"reason":"BadJwtToken"}'; throw e; } });
  await p.subscribe(sub(1), 'WILSENT');
  const r = await p.sendAll('T', 'B');
  assert.equal(r.sent, 0); assert.equal(r.devices, 1);
  assert.match(r.failed[0], /^push\.example: HTTP 403 \{"reason":"BadJwtToken"\}/);
});
