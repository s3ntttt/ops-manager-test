/* Connects the Plot Board to the OPS Manager login and database. Load it before board.js: it defines window.BOARD_HOST.
   Contract (what board.js expects):
     mode            "edit" | "view"    from the login's `mode` (the same claim the OPS Manager uses)
     userName        string             shown in the save note
     loadPlot(key)   -> {labels, size, aspect, ...} or null     key = "<date>_<shift>_<group>", e.g. 2026-12-04_DAY_C
     savePlot(key, obj)                  edit logins only; a refused or failed write shows a red bar and rejects
     watchPhotos(key, cb) -> stop()     cb({b1:{d,by,at},...}) now and on every change; cb(null) if the cloud cannot be read
     savePhoto(key, n, dataUrl|null)     edit logins only; null removes board n's photo
   Paths: boardPlot/<key> (name positions) and boardPhoto/<key>/b<n> (photos; the server deletes them when the shift ends).
   Rules: FIREBASE_SECURITY.md.

   Login works exactly like the KUL page: the session token sits in sessionStorage ("ops_token"), /api/auth renews it and returns the
   Firebase config plus a sign-in token that carries edit/view. The mode is "view" unless the token says "edit". View-only is
   enforced by the database rules too. */
(function () {
  "use strict";
  var TOKEN_KEY = "ops_token";

  function readToken() { try { return window.sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; } }
  function b64urlDecode(s) {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    var bin = window.atob(s), out = "";
    for (var i = 0; i < bin.length; i++) out += "%" + ("00" + bin.charCodeAt(i).toString(16)).slice(-2);
    return decodeURIComponent(out);
  }
  function claimsOf(tok) {
    try { var o = JSON.parse(b64urlDecode(tok.split(".")[1])); return o && typeof o === "object" ? o : null; } catch (e) { return null; }
  }

  var token = readToken();
  var claims = token ? claimsOf(token) : null;
  var live = !!(claims && (!claims.exp || claims.exp * 1000 > Date.now()));
  var MODE = live && claims.mode === "edit" ? "edit" : "view";
  var NAME = live && claims.name ? String(claims.name) : "";

  function banner(msg, bad) {
    if (bad && window.opsReportError) window.opsReportError(msg, "banner");   // also to the admin's Self-check page
    try {
      var el = document.getElementById("boardHostBar");
      if (!el) {
        el = document.createElement("div");
        el.id = "boardHostBar";
        el.style.cssText = "position:sticky;top:0;z-index:9999;padding:8px 14px;font:13px/1.4 system-ui,sans-serif;text-align:center";
        document.body.insertBefore(el, document.body.firstChild);
      }
      el.style.background = bad ? "#FDE8E8" : "#FEF3C7";
      el.style.color = bad ? "#9B1C1C" : "#92400E";
      el.innerHTML = "";
      el.appendChild(document.createTextNode(msg + " "));
      var a = document.createElement("a"); a.href = "/"; a.textContent = "Open the OPS Manager"; el.appendChild(a);
    } catch (e) { /* the page is not built yet: the login message is shown by the page itself */ }
  }

  var host = { mode: MODE, userName: NAME };
  var dbPromise = null;

  function connect() {
    if (dbPromise) return dbPromise;
    dbPromise = (function () {
      if (!token || !live) {
        host.mode = "view";
        banner(token ? "Your session has expired, log in again, then use the PLOT BOARD menu item." : "You are not logged in. Log in on the OPS Manager first, then use the PLOT BOARD menu item.", true);
        return Promise.reject(new Error("not logged in"));
      }
      if (!window.firebase) return Promise.reject(new Error("Firebase did not load (internet needed)"));
      return window.fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: token }) })
        .then(function (res) {
          if (res.status === 401) { host.mode = "view"; banner("Your session has expired, log in again, then use the PLOT BOARD menu item.", true); throw new Error("session expired"); }
          if (!res.ok) throw new Error("login check failed (" + res.status + ")");
          return res.json();
        })
        .then(function (d) {
          if (d.token) { try { window.sessionStorage.setItem(TOKEN_KEY, d.token); } catch (e) { /* a private window blocks storage: the login is kept for this page only */ } }
          if (d.user) { host.mode = d.user.mode === "edit" ? "edit" : "view"; host.userName = d.user.name ? String(d.user.name) : host.userName; }
          else host.mode = "view";
          if (!window.firebase.apps.length) window.firebase.initializeApp(d.firebaseConfig);
          // sign-in kept in memory only: every page load signs in again, and iPhone Safari breaks the default IndexedDB copy
          var a = window.firebase.auth(), P = window.firebase.auth.Auth && window.firebase.auth.Auth.Persistence;
          return (a.setPersistence && P ? a.setPersistence(P.NONE).catch(function () { /* keeping the sign-in in memory is a preference: signing in works without it */ }) : Promise.resolve())
            .then(function () { return a.signInWithCustomToken(d.firebaseToken); });
        })
        .then(function () { return window.firebase.database(); });
    })();
    dbPromise.catch(function () { dbPromise = null; });
    return dbPromise;
  }

  function ref(key) { return connect().then(function (db) { return db.ref("boardPlot/" + key); }); }

  host.loadPlot = function (key) { return ref(key).then(function (r) { return r.once("value"); }).then(function (s) { return s.val(); }); };
  host.savePlot = function (key, obj) {
    if (host.mode !== "edit") return Promise.resolve();
    return ref(key).then(function (r) { return r.set(obj); }).catch(function (e) {
      banner("Could not save the names: " + ((e && (e.code || e.message)) || e), true);
      throw e;
    });
  };

  function photoRef(key) { return connect().then(function (db) { return db.ref("boardPhoto/" + key); }); }
  host.watchPhotos = function (key, cb) {
    var stopped = false, off = null;
    photoRef(key).then(function (r) {
      if (stopped) return;
      var f = function (s) { if (!stopped) cb(s.val() || {}); };
      r.on("value", f, function () { if (!stopped) cb(null); });
      off = function () { r.off("value", f); };
    }, function () { if (!stopped) cb(null); });
    return function () { stopped = true; if (off) off(); };
  };
  host.savePhoto = function (key, n, dataUrl) {
    if (host.mode !== "edit") return Promise.reject(new Error("view login"));
    return photoRef(key).then(function (r) { return r.child("b" + n).set(dataUrl ? { d: dataUrl, by: host.userName || "", at: Date.now() } : null); });
  };

  window.BOARD_HOST = host;
  if (token && live) connect().catch(function () { /* shown on first use */ });
})();
