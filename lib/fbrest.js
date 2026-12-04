// A tiny Firebase Realtime Database client over REST for the server, signed in with its own custom token and claims.
// (lib/watcher.js has its own copy for the sheet watcher; this one is used by lib/admin.js.)
const { createFirebaseToken } = require('./firebase-token');

function makeClient(uid, claims, env = process.env) {
  const key = env.FIREBASE_API_KEY, db = (env.FIREBASE_DATABASE_URL || '').replace(/\/$/, '');
  let idToken = null, refreshToken = null, tokenExp = 0;

  async function token() {
    if (idToken && Date.now() < tokenExp - 60000) return idToken;
    if (refreshToken) {
      const r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${key}`, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}` });
      const j = await r.json();
      if (r.ok) { idToken = j.id_token; refreshToken = j.refresh_token; tokenExp = Date.now() + Number(j.expires_in) * 1000; return idToken; }
    }
    const custom = createFirebaseToken(uid, claims);
    if (!custom) throw new Error('FIREBASE_SERVICE_ACCOUNT is not set');
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${key}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: custom, returnSecureToken: true }) });
    const j = await r.json();
    if (!r.ok) throw new Error('Firebase sign-in failed: ' + (j.error && j.error.message));
    idToken = j.idToken; refreshToken = j.refreshToken; tokenExp = Date.now() + Number(j.expiresIn) * 1000;
    return idToken;
  }
  async function call(method, p, body, query = '') {
    if (!key || !db) throw new Error('FIREBASE_API_KEY / FIREBASE_DATABASE_URL not set');
    const r = await fetch(`${db}/${p}.json?auth=${await token()}${query}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) { const e = new Error(`DB ${method} ${p}: HTTP ${r.status}`); e.status = r.status; throw e; }
    return r.json();
  }
  return {
    configured: () => !!(key && db),
    get: (p, query) => call('GET', p, undefined, query),
    put: (p, v) => call('PUT', p, v),
    post: (p, v) => call('POST', p, v),
    patch: (p, v) => call('PATCH', p, v),
    del: p => call('DELETE', p),
  };
}

module.exports = { makeClient };
