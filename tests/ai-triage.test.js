const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ai = require('../lib/ai-triage');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const ERR = { kind: 'error', msg: "Cannot read properties of null (reading 'value')", page: '/', user: 'WILSENT', mode: 'edit', ua: 'iPhone',
  src: 'https://ops.example.app/js/01-core-auth-sync.js?v=3', line: 20, col: 5, stack: 'TypeError: x\n at f (01-core-auth-sync.js:20:5)' };

test('ai: off without ANTHROPIC_API_KEY (no call made)', async () => {
  let called = 0;
  assert.deepEqual(await ai.explain(ERR, { env: {}, fetchFn: async () => { called++; } }), { skipped: 'off' });
  assert.equal(called, 0);
});

test('ai: sends the error and the code around the line to the Messages API; returns the answer', async () => {
  ai._state.day = ''; 
  const calls = [];
  const fetchFn = async (u, o) => { calls.push([u, o]); return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'Likely cause: x\nImpact on the shift: harmless' }] }) }; };
  const r = await ai.explain(ERR, { env: { ANTHROPIC_API_KEY: 'sk-test' }, fetchFn });
  assert.match(r.text, /Likely cause/);
  const [u, o] = calls[0];
  assert.equal(u, 'https://api.anthropic.com/v1/messages');
  assert.equal(o.headers['x-api-key'], 'sk-test');
  assert.equal(o.headers['anthropic-version'], '2023-06-01');
  const body = JSON.parse(o.body);
  assert.equal(body.model, 'claude-haiku-5-5');
  assert.match(body.messages[0].content, />> 20: /);                       // the app's own line 20 is included and marked
  assert.match(body.messages[0].content, /Cannot read properties of null/);
});

test('ai: only reads code under public/ (no server files, no ../)', () => {
  assert.equal(ai.codeAround('https://x/../server.js', 3), '');
  assert.equal(ai.codeAround('https://x/js/..%2F..%2Fserver.js', 3), '');
  assert.equal(ai.codeAround('https://x/.env', 1), '');
  assert.equal(ai.codeAround('https://x/js/nope.js', 1), '');
  assert.match(ai.codeAround('/js/01-core-auth-sync.js', 1), /^\/js\/01-core-auth-sync\.js \(line 1 marked >>\)/);
});

test('ai: at most AI_DAILY_LIMIT a day; an API error is reported, never thrown', async () => {
  ai._state.day = ''; 
  const ok = async () => ({ ok: true, json: async () => ({ content: [{ type: 'text', text: 'x' }] }) });
  const env = { ANTHROPIC_API_KEY: 'k', AI_DAILY_LIMIT: '2' };
  const now = Date.parse('2026-12-05T12:00:00+08:00');
  await ai.explain(ERR, { env, fetchFn: ok, now }); await ai.explain(ERR, { env, fetchFn: ok, now });
  assert.deepEqual(await ai.explain(ERR, { env, fetchFn: ok, now }), { skipped: 'daily limit' });
  assert.ok((await ai.explain(ERR, { env, fetchFn: ok, now: now + 86400000 })).text);          // the next day counts again
  const orig = console.error; console.error = () => {};
  const bad = await ai.explain(ERR, { env, fetchFn: async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'invalid x-api-key' } }) }), now: now + 86400000 });
  console.error = orig;
  assert.match(bad.error, /HTTP 401: invalid x-api-key/);
});

test('admin: Claude explains an alert in Discord only when it was really sent and both are set up', async () => {
  const { explainInDiscord } = require('../lib/admin');
  const posts = [];
  const dc = { configured: () => true, send: async (t, b) => { posts.push([t, b]); return 'sent'; } };
  const aiMod = { configured: () => true, explain: async () => ({ text: 'Likely cause: y' }) };
  assert.equal(await explainInDiscord(ERR, { skipped: 'same message within the hour' }, { aiMod, dc }), null);
  assert.equal(await explainInDiscord(ERR, { sent: 1 }, { aiMod: { ...aiMod, configured: () => false }, dc }), null);
  assert.equal(await explainInDiscord(ERR, { sent: 1 }, { aiMod, dc: { ...dc, configured: () => false } }), null);
  assert.equal(posts.length, 0);
  assert.equal(await explainInDiscord(ERR, { sent: 0, devices: 0, discord: 'sent' }, { aiMod, dc }), 'Likely cause: y');
  assert.equal(posts[0][0], 'Claude: about this error');
  const said = [];
  const dc2 = { configured: () => true, send: async (t, b) => { said.push(t + ' | ' + b); } };
  assert.equal(await explainInDiscord(ERR, { sent: 1 }, { aiMod: { configured: () => true, explain: async () => ({ error: 'HTTP 400: credit balance is too low' }) }, dc: dc2 }), null);
  assert.match(said[0], /Claude: no explanation this time \| Claude could not explain this error: the Anthropic API answered: HTTP 400: credit balance is too low/);
  await explainInDiscord(ERR, { sent: 1 }, { aiMod: { configured: () => true, explain: async () => ({ skipped: 'daily limit' }) }, dc: dc2 });
  assert.match(said[1], /daily limit of explanations is used up/);
  assert.match(read('lib/admin.js'), /push\.notifyError\(shown\)\.then\(r => explainInDiscord\(shown, r\)\)/);
  assert.match(read('lib/admin.js'), /add\('Claude explanations'/);
});

test('ai: the answer gives urgency, what to do now, and a ready-to-paste message for the developer chat', () => {
  const p = ai.prompt(ERR);
  assert.match(p, /Urgency: NOW \/ THIS SHIFT \/ LATER \/ IGNORE/);
  assert.match(p, /Do now:/);
  assert.match(p, /Paste to the developer chat:/);
  assert.match(p, /failing test before fixing/);
});

test('Self-check: a rejected Claude key (401/403) is red, other failures yellow', () => {
  const src = read('lib/admin.js');
  assert.match(src, /\/HTTP 40\[13\]\/\.test\(as\.lastError\) \? 'fail' : 'warn'/);
});

test('Test Claude: one tiny request proves the key; a bad or missing key says why; admin-only route', async () => {
  const calls = [];
  const ok = await ai.ping({ env: { ANTHROPIC_API_KEY: 'k' }, fetchFn: async (u, o) => { calls.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'OK' }] }) }; } });
  assert.deepEqual(ok, { ok: true, model: 'claude-haiku-5-5', reply: 'OK' });
  assert.equal(calls[0].max_tokens, 5);
  assert.deepEqual(await ai.ping({ env: {} }), { ok: false, error: 'ANTHROPIC_API_KEY is not set in Railway' });
  const bad = await ai.ping({ env: { ANTHROPIC_API_KEY: 'k' }, fetchFn: async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'invalid x-api-key' } }) }) });
  assert.equal(bad.ok, false); assert.match(bad.error, /HTTP 401: invalid x-api-key/);
  assert.match(read('lib/admin.js'), /app\.post\('\/api\/admin\/ai\/test', aiLimiter, requireAuth, requireAdmin/);
  assert.match(read('public/admin/index.html'), /id="scAiTest"/);
  assert.match(read('public/admin/admin.js'), /post\("\/api\/admin\/ai\/test"\)/);
});
