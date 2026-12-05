// Claude explains each error alert in the Discord channel (Wilsent, 5 Dec 2026).
// When an error that needs a look is posted to Discord, the server sends Claude the error (message, page, stack) and the lines
// of the app's own code around where it happened, and posts the short answer under the alert through the same webhook.
// Off until ANTHROPIC_API_KEY is set in Railway (a key from console.anthropic.com; usage is billed there, so set a monthly limit).
// At most AI_DAILY_LIMIT explanations a day (default 10). The model is AI_MODEL (default claude-haiku-5-5).
const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', 'public');
const state = { day: '', today: 0, total: 0, lastAt: 0, lastOk: null, lastError: '' };

const key = (env = process.env) => String(env.ANTHROPIC_API_KEY || '').trim();
const configured = (env = process.env) => !!key(env);
const limit = (env = process.env) => Math.max(0, parseInt(env.AI_DAILY_LIMIT || '10', 10) || 0);
const model = (env = process.env) => String(env.AI_MODEL || 'claude-haiku-5-5');
const status = (env = process.env) => ({ set: configured(env), limit: limit(env), model: model(env), ...state });
const dayOf = t => new Date(t + 8 * 3600000).toISOString().slice(0, 10);   // Malaysia day

// The app's own code around the line the error points at (only files under public/, never anything else).
function codeAround(src, line, span = 15) {
  try {
    if (!src || !line) return '';
    const p = decodeURIComponent(String(src).replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$/, ''));
    if (!/^\/[\w./-]+\.js$/.test(p) || p.includes('..')) return '';
    const file = path.join(PUBLIC, p);
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file)) return '';
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const from = Math.max(0, line - 1 - span), to = Math.min(lines.length, line + span);
    return `${p} (line ${line} marked >>):\n` + lines.slice(from, to).map((l, i) => (from + i + 1 === line ? '>> ' : '   ') + (from + i + 1) + ': ' + l.slice(0, 220)).join('\n');
  } catch (e) { return ''; }
}

function prompt(e) {
  return [
    'You help the person who runs OPS Manager, a web app used by aircraft maintenance shift teams at Batik Air KUL (Shift C/D):',
    'a Roster page (manpower from a Google Sheet, roles, SOC/PDSC/FGS tables), a KUL movement/bay board, a Plot Board (names on',
    'board photos) and a Self-check page. Express server on Railway, Firebase Realtime Database, plain browser JavaScript; staff use',
    'it on iPhones, Android phones and PCs. He is not a developer. An error just came in from a user\'s browser:',
    '',
    `Kind: ${e.kind}`, `Message: ${e.msg}`, `Page: ${e.page || e.url || '?'}`, `User: ${e.user} (${e.mode || '?'} login)`, `Browser: ${e.ua || '?'}`,
    e.src ? `Where: ${e.src}:${e.line || '?'}:${e.col || '?'}` : '', e.stack ? `Stack:\n${String(e.stack).slice(0, 1500)}` : '',
    codeAround(e.src, e.line) ? 'Code:\n' + codeAround(e.src, e.line) : '',
    '',
    'Reply in plain English, under 170 words, in exactly this shape:',
    'Urgency: NOW / THIS SHIFT / LATER / IGNORE (one word, then a few words why)',
    'Likely cause: ...',
    'Impact on the shift: ... (say clearly if it is harmless)',
    'Do now: ... (concrete steps for him or the user on the shift, e.g. reload the app, log in again, re-enter the SOC row; "nothing" if nothing)',
    'Paste to the developer chat:',
    '```',
    '(a short message he can paste into his coding chat with Claude, which has the code and can push: the error message, page, file:line,',
    'what the user was doing if known, your likely cause, and ask it to reproduce with a failing test before fixing)',
    '```',
    'If you are not sure, say so. Do not invent details that are not in the error or the code.',
  ].filter(s => s !== '').join('\n');
}

async function explain(e, { env = process.env, fetchFn = globalThis.fetch, now = Date.now() } = {}) {
  if (!configured(env)) return { skipped: 'off' };
  const d = dayOf(now);
  if (state.day !== d) { state.day = d; state.today = 0; }
  if (state.today >= limit(env)) return { skipped: 'daily limit' };
  state.today++; state.lastAt = now;
  try {
    const r = await fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key(env), 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: model(env), max_tokens: 600, messages: [{ role: 'user', content: prompt(e) }] }),
      signal: AbortSignal.timeout(30000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('HTTP ' + r.status + (j.error && j.error.message ? ': ' + j.error.message : ''));
    const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
    if (!text) throw new Error('empty answer');
    state.lastOk = true; state.lastError = ''; state.total++;
    return { text };
  } catch (err) {
    state.lastOk = false; state.lastError = String(err.message || err).slice(0, 200);
    console.error('[AI] could not explain the error:', state.lastError);
    return { error: state.lastError };
  }
}

// "Test Claude" on the Self-check page: one tiny request (a few tokens, not counted in the daily limit) to prove the key works.
async function ping({ env = process.env, fetchFn = globalThis.fetch, now = Date.now() } = {}) {
  if (!configured(env)) return { ok: false, error: 'ANTHROPIC_API_KEY is not set in Railway' };
  try {
    const r = await fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key(env), 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: model(env), max_tokens: 5, messages: [{ role: 'user', content: 'Reply with the word OK.' }] }),
      signal: AbortSignal.timeout(20000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('HTTP ' + r.status + (j.error && j.error.message ? ': ' + j.error.message : ''));
    state.lastAt = now; state.lastOk = true; state.lastError = '';
    return { ok: true, model: model(env), reply: (j.content || []).filter(c => c.type === 'text').map(c => c.text).join(' ').trim().slice(0, 40) };
  } catch (err) {
    state.lastAt = now; state.lastOk = false; state.lastError = String(err.message || err).slice(0, 200);
    return { ok: false, error: state.lastError };
  }
}

module.exports = { ping, configured, status, explain, prompt, codeAround, _state: state };
