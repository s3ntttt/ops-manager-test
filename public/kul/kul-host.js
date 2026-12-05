/* KUL board <-> OPS Manager glue. Loaded BEFORE kul-board.js; it defines window.KUL_HOST.
   Contract (what kul-board.js expects), all methods may be async:
     mode            "edit" | "view"   from the login's `mode` (the same claim the OPS Manager uses)
     userName        string            shown on the saved board
     loadInputs(iso) / saveInputs(iso, obj)      the six input boxes for a plan date (iso "YYYY-MM-DD")
     loadBoard(iso)  / saveBoard(iso, snapshot)  the BUILT board for that date (plain JSON)
     listBoardDates()                            iso dates that have a saved board, newest first
     forgetInputs(iso)
   Paths: kulBoard/inputs/<iso>, kulBoard/boards/<iso> and kulBoard/index/<iso> (list of saved dates)  (rules: FIREBASE_SECURITY.md).

   Login: the OPS Manager keeps its session token in sessionStorage ("ops_token"). This page reads it, asks /api/auth to
   renew it (the server checks it and returns the Firebase config + a sign-in token that carries edit/view), then signs in.
   The mode is "view" unless the token says "edit", no token, bad token, expired token or a failed check all mean view.
   View-only is enforced by the database rules too; this file just keeps the page honest and shows what went wrong. */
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
  function claimsOf(tok) {            // reads the token's contents (the server signs it; the database does the real check)
    try { var o = JSON.parse(b64urlDecode(tok.split(".")[1])); return o && typeof o === "object" ? o : null; } catch (e) { return null; }
  }

  var token = readToken();
  var claims = token ? claimsOf(token) : null;
  var live = !!(claims && (!claims.exp || claims.exp * 1000 > Date.now()));
  var MODE = live && claims.mode === "edit" ? "edit" : "view";   // safe default: view-only
  var NAME = live && claims.name ? String(claims.name) : "";

  /* ---- a small bar at the top of the page for login / save problems ---- */
  function banner(msg, bad) {
    if (bad && window.opsReportError) window.opsReportError(msg, "banner");   // also to the admin's Self-check page
    try {
      var el = document.getElementById("kulHostBar");
      if (!el) {
        el = document.createElement("div");
        el.id = "kulHostBar";
        el.style.cssText = "position:sticky;top:0;z-index:9999;padding:8px 14px;font:13px/1.4 system-ui,sans-serif;text-align:center";
        document.body.insertBefore(el, document.body.firstChild);
      }
      el.style.background = bad ? "var(--rbg, #FDE8E8)" : "var(--ybg, #FEF3C7)";   // page colours, so it follows dark mode
      el.style.color = bad ? "var(--red, #9B1C1C)" : "var(--amber, #92400E)";
      el.innerHTML = "";
      el.appendChild(document.createTextNode(msg + " "));
      var a = document.createElement("a"); a.href = "/"; a.textContent = "Open the OPS Manager"; a.style.color = "inherit"; a.style.fontWeight = "600"; el.appendChild(a);
    } catch (e) { /* the page is not built yet: the login message is shown by the page itself */ }
  }

  var host = { mode: MODE, userName: NAME };
  var dbPromise = null;

  function connect() {              // once: renew the session, start Firebase, sign in
    if (dbPromise) return dbPromise;
    dbPromise = (function () {
      if (!token || !live) {
        host.mode = "view";
        banner(token ? "Your session has expired — log in again, then use the KUL BOARD link." : "You are not logged in — log in on the OPS Manager first, then use the KUL BOARD link.", true);
        return Promise.reject(new Error("not logged in"));
      }
      if (!window.firebase) return Promise.reject(new Error("Firebase did not load (internet needed)"));
      return window.fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: token }) })
        .then(function (res) {
          if (res.status === 401) { host.mode = "view"; banner("Your session has expired — log in again, then use the KUL BOARD link.", true); throw new Error("session expired"); }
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
    dbPromise.catch(function () { dbPromise = null; });   // allow a retry on the next call
    return dbPromise;
  }

  function ref(path) { return connect().then(function (db) { return db.ref("kulBoard/" + path); }); }
  function write(label, fn) {       // edit logins only; a refused/failed write is shown, not swallowed
    if (host.mode !== "edit") return Promise.resolve();
    return fn().catch(function (e) {
      banner("Could not save " + label + ": " + ((e && (e.code || e.message)) || e), true);
      throw e;
    });
  }

  host.loadInputs   = function (iso) { return ref("inputs/" + iso).then(function (r) { return r.once("value"); }).then(function (s) { return s.val(); }); };
  host.saveInputs   = function (iso, o) { return write("the inputs", function () { return ref("inputs/" + iso).then(function (r) { return r.set(o); }); }); };
  host.forgetInputs = function (iso) { return write("the inputs", function () { return ref("inputs/" + iso).then(function (r) { return r.remove(); }); }); };
  host.loadBoard    = function (iso) { return ref("boards/" + iso).then(function (r) { return r.once("value"); }).then(function (s) { return s.val(); }); };
  host.saveBoard    = function (iso, o) {   // the board, then a tiny index entry so the date list never has to download whole boards
    return write("the board", function () {
      return ref("boards/" + iso).then(function (r) { return r.set(o); })
        .then(function () { return ref("index/" + iso); }).then(function (r) { return r.set(o && o.savedAt ? o.savedAt : true); });
    });
  };
  host.listBoardDates = function () {
    return ref("index").then(function (r) { return r.once("value"); }).then(function (s) { var v = s.val() || {}; return Object.keys(v).sort().reverse(); });
  };

  // the roster's nicknames (settings/nicknames, keyed by Staff ID): the EOB column shows them instead of the PDF's names
  host.loadNicknames = function () {
    return connect().then(function (db) { return db.ref("settings/nicknames").once("value"); }).then(function (s) { return s.val() || {}; });
  };

  // who is on the roster around a date: the server's watcher keeps a copy of each day's roster in settings/rosterSnap/
  // <date>_<group>_<shift> = { staff: { staffId: { n: short name, ... } } }. Reads the day before, the day and the day after.
  function isoShift(iso, days) { var d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
  host.loadRosterNames = function (iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""))) return Promise.resolve(null);
    return connect().then(function (db) {
      return db.ref("settings/rosterSnap").orderByKey().startAt(isoShift(iso, -1)).endAt(isoShift(iso, 1) + "\uf8ff").once("value");
    }).then(function (s) {
      var v = s.val() || {}, out = {};
      Object.keys(v).forEach(function (k) {
        var staff = (v[k] && v[k].staff) || {};
        Object.keys(staff).forEach(function (id) { if (staff[id] && staff[id].n && !out[id]) out[id] = String(staff[id].n); });
      });
      return out;
    });
  };

  // the roster's FGS list (settings/fgs, the same for every date): [{ reg, remark }]. An empty list is [], not null.
  host.loadFgsList = function () {
    return connect().then(function (db) { return db.ref("settings/fgs").once("value"); }).then(function (s) {
      var v = s.val();
      return Array.isArray(v) ? v.filter(Boolean) : (v && typeof v === "object" ? Object.keys(v).map(function (k) { return v[k]; }) : []);
    });
  };

  // add one nickname to the roster's list (only that one entry is written, so nothing else in the list is touched)
  host.saveNickname = function (id, nick) {
    id = String(id || "").toUpperCase(); nick = String(nick || "").trim().toUpperCase();
    if (host.mode !== "edit") return Promise.reject(new Error("view-only login"));
    if (!/^[A-Z0-9_]{2,20}$/.test(id) || !nick) return Promise.reject(new Error("bad staff ID or empty nickname"));
    return connect().then(function (db) { return db.ref("settings/nicknames/" + id).set(nick); });
  };

  window.KUL_HOST = host;
  if (token && live) connect().catch(function () { /* shown on first use */ });   // starts the login check early so `mode` is confirmed
})();
