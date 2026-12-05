// Security helpers for server.js (Dec 2026):
//   headers()        the standard protective headers on every response, plus a Content-Security-Policy in REPORT-ONLY mode
//                    (browsers report what it would block to /api/csp; nothing is blocked yet, so nothing can break)
//   fbUid(name)      the Firebase user id of a login, the same everywhere (token and access list)
//   accessMap(...)   who may use the database right now: { uid: 'view' | 'edit' | 'admin' }. The server writes it to
//                    opsAccess on every start (Railway restarts after a USER_CODES change), and the database rules
//                    check it, so a removed passcode or an edit->view change also takes effect in the database.

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://www.gstatic.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://apis.google.com",
  // Firebase sign-in loads Google's helper script (apis.google.com) and a hidden helper frame from the project's auth domain
  // (<project>.firebaseapp.com); seen in the CSP reports on 5 Dec 2026
  "frame-src 'self' https://*.firebaseapp.com https://*.web.app",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self' blob: data: https://*.firebaseio.com wss://*.firebaseio.com https://*.firebasedatabase.app wss://*.firebasedatabase.app https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://cdn.jsdelivr.net https://tessdata.projectnaptha.com",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  'report-uri /api/csp',
].join('; ');

function headers() {
  return (req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');                       // no guessing file types
    res.set('X-Frame-Options', 'DENY');                                 // no showing the app inside another site
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin');      // page addresses do not leak to other sites
    res.set('Permissions-Policy', 'geolocation=(), microphone=(), payment=(), usb=()');
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');   // always HTTPS from now on
    res.set('Content-Security-Policy-Report-Only', CSP);
    next();
  };
}

const fbUid = name => 'u_' + String(name || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100);

function accessMap(users, isAdmin) {
  const m = { 'sheet-watcher': 'edit', 'ops-server': 'view', 'ops-sheets': 'view' };   // the server's own sign-ins
  for (const u of users) m[fbUid(u.name)] = isAdmin(u.name) ? 'admin' : (u.mode === 'view' ? 'view' : 'edit');
  return m;
}

// A CSP report (old "csp-report" or new "Reporting API" shape) as one line for the Self-check errors list
function cspLine(body) {
  const r = (body && (body['csp-report'] || (Array.isArray(body) ? (body[0] && body[0].body) : body.body))) || body || {};
  const dir = r['effective-directive'] || r.effectiveDirective || r['violated-directive'] || '?';
  const blocked = r['blocked-uri'] || r.blockedURL || '?';
  const page = r['document-uri'] || r.documentURL || '';
  return { msg: `would block ${blocked} (${dir})`, page: (() => { try { return new URL(page).pathname; } catch { return ''; } })() };
}

module.exports = { headers, fbUid, accessMap, cspLine, CSP };
