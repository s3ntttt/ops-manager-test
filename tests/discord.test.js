const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const discord = require('../lib/discord');
const { makePush } = require('../lib/push');

const HOOK = 'https://discord.com/api/webhooks/123456789/abcDEF_ghi-jkl';
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('discord: only a real Discord webhook link counts; without one nothing is posted', async () => {
  assert.equal(discord.configured({ DISCORD_WEBHOOK_URL: HOOK }), true);
  assert.equal(discord.configured({ DISCORD_WEBHOOK_URL: 'https://discordapp.com/api/webhooks/1/x' }), true);
  for (const bad of ['', 'http://discord.com/api/webhooks/1/x', 'https://evil.example/api/webhooks/1/x', 'https://discord.com/api/webhooks/1/x?wait=true&x=@', HOOK + '/../x'])
    assert.equal(discord.configured({ DISCORD_WEBHOOK_URL: bad }), false, bad);
  let called = 0;
  const fetchFn = async () => { called++; return { ok: true }; };
  assert.equal(await discord.send('t', 'b', '/admin/', { env: {}, fetchFn }), 'off');
  assert.equal(await discord.send('t', 'b', '/admin/', { env: { DISCORD_WEBHOOK_URL: 'nope' }, fetchFn }), 'not a Discord webhook link');
  assert.equal(called, 0);
});

test('discord: posts one box with title, text and a Self-check link; no one can be pinged from an error text', async () => {
  const posts = [];
  const fetchFn = async (u, o) => { posts.push([u, JSON.parse(o.body)]); return { ok: true }; };
  const env = { DISCORD_WEBHOOK_URL: HOOK, RAILWAY_PUBLIC_DOMAIN: 'ops.example.app' };
  assert.equal(await discord.send('OPS Manager: needs a look', '@everyone broke\nWILSENT · iPhone', '/admin/', { env, fetchFn }), 'sent');
  const [u, m] = posts[0];
  assert.equal(u, HOOK);
  assert.deepEqual(m.allowed_mentions, { parse: [] });
  assert.equal(m.embeds[0].title, 'OPS Manager: needs a look');
  assert.match(m.embeds[0].description, /WILSENT/);
  assert.equal(m.embeds[0].url, 'https://ops.example.app/admin/');
  assert.equal(m.embeds[0].color, 0xDC2626);
  assert.equal(discord.status(env).lastOk, true);
});

test('discord: a failed post is reported (status for Self-check), never thrown', async () => {
  const orig = console.error; console.error = () => {};
  const r = await discord.send('x', 'y', '/', { env: { DISCORD_WEBHOOK_URL: HOOK }, fetchFn: async () => ({ ok: false, status: 404 }) });
  console.error = orig;
  assert.match(r, /^failed: HTTP 404 \(the webhook was deleted in Discord\)/);
  assert.equal(discord.status({ DISCORD_WEBHOOK_URL: HOOK }).lastOk, false);
});

test('push: every phone alert also goes to Discord once (even with no phones), and the test shows the Discord result', async () => {
  const also = [];
  const p = makePush({ db: () => null, send: async () => {}, also: async (t, b, u) => { also.push([t, b, u]); return 'sent'; } });
  const r = await p.sendAll('OPS Manager: test', 'hello', '/admin/');
  assert.equal(r.discord, 'sent');
  assert.deepEqual(also, [['OPS Manager: test', 'hello', '/admin/']]);
  const p2 = makePush({ db: () => null, send: async () => {}, also: async () => { throw new Error('x'); } });
  assert.equal((await p2.sendAll('a', 'b')).discord, 'failed: x');
  assert.match(read('lib/admin.js'), /also: \(t, b, u\) => discord\.send\(t, b, u\)/);
  assert.match(read('lib/admin.js'), /add\('Discord'/);
  assert.match(read('public/admin/admin.js'), /" Discord: " \+ r\.discord/);
  assert.doesNotMatch(read('public/admin/admin.js') + read('public/admin/index.html'), /DISCORD_WEBHOOK_URL|discord\.com\/api\/webhooks/);   // the link never reaches the browser
});

test('push: an error that needs a look still reaches Discord when no phone has notifications on', async () => {
  const also = [];
  const p = makePush({ db: () => null, send: async () => {}, also: async (t, b) => { also.push(t); return 'sent'; } });
  await p.notifyError({ kind: 'error', msg: 'boom', user: 'W', page: '/' });
  assert.deepEqual(also, ['OPS Manager: needs a look']);
});

test('discord ping (DISCORD_PING): @everyone / @here / one user, only on red alerts, never from the error text', () => {
  const env = v => ({ DISCORD_WEBHOOK_URL: HOOK, DISCORD_PING: v });
  let m = discord.message('OPS Manager: needs a look', '@everyone hi', '/admin/', env('everyone'));
  assert.equal(m.content, '@everyone');
  assert.deepEqual(m.allowed_mentions, { parse: ['everyone'] });
  assert.equal(discord.message('OPS Manager: Database failing', 'x', '/', env('@here')).content, '@here');
  m = discord.message('OPS Manager: needs a look', 'x', '/', env('123456789012345678'));
  assert.equal(m.content, '<@123456789012345678>');
  assert.deepEqual(m.allowed_mentions, { parse: [], users: ['123456789012345678'] });
  m = discord.message('Claude: about this error', 'x', '/', env('everyone'));        // the explanation does not ping again
  assert.equal(m.content, undefined); assert.deepEqual(m.allowed_mentions, { parse: [] });
  m = discord.message('OPS Manager: test', 'x', '/', env('everyone'));               // Send a test pings too, to try it
  assert.equal(m.content, '@everyone');
  for (const v of ['', 'nobody', '<@123>', 'everyone; rm']) assert.equal(discord.pingOf({ DISCORD_PING: v }), null, v);
});

test('discord ping: a role (role:<id>) pings only that role', () => {
  const m = discord.message('OPS Manager: needs a look', '@everyone x', '/', { DISCORD_WEBHOOK_URL: HOOK, DISCORD_PING: 'role:123456789012345678' });
  assert.equal(m.content, '<@&123456789012345678>');
  assert.deepEqual(m.allowed_mentions, { parse: [], roles: ['123456789012345678'] });
  assert.equal(discord.pingOf({ DISCORD_PING: '&123456789012345678' }).text, '<@&123456789012345678>');
  assert.equal(discord.pingOf({ DISCORD_PING: 'role:12' }), null);
});
