/* Self-check page: asks the server (admin only) for the health checks and the errors caught on every page.
   Everything shown comes from /api/admin/*; the server refuses anyone who is not in ADMIN_USERS. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var all = [];

  function token() { try { return sessionStorage.getItem("ops_token"); } catch (e) { return null; } }
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function api(method, path) {
    return fetch(path, { method: method, headers: { "Authorization": "Bearer " + token() } }).then(function (r) {
      if (r.status === 401) throw { gate: "Your login has run out. Log in on the OPS Manager again, then come back here." };
      if (r.status === 403) throw { gate: "This page is only for the admin." };
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }
  function gate(msg) { $("scGate").textContent = msg; $("scGate").hidden = false; $("scBody").hidden = true; }
  function when(ms) {
    var d = new Date(ms), now = Date.now(), min = Math.round((now - ms) / 60000);
    var rel = min < 1 ? "just now" : min < 60 ? min + " min ago" : min < 1440 ? Math.round(min / 60) + " h ago" : Math.round(min / 1440) + " day(s) ago";
    return d.toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " (" + rel + ")";
  }
  function device(ua) {
    ua = String(ua || "");
    if (/iPhone|iPad/.test(ua)) return "iPhone/iPad"; if (/Android/.test(ua)) return "Android";
    if (/Windows/.test(ua)) return "Windows PC"; if (/Mac OS/.test(ua)) return "Mac"; return ua ? "other" : "?";
  }

  function runChecks() {
    $("scChecks").textContent = ""; if (window.opsSkeleton) window.opsSkeleton($("scChecks"), 6); else $("scChecks").appendChild(el("p", "sc-muted", "Running…"));
    var stopBusy = window.opsBusy ? window.opsBusy($("scRun")) : function () {};      // the same spinner as every other page
    $("scRun").disabled = true;
    return api("GET", "/api/admin/health").then(function (d) {
      var box = $("scChecks"); box.textContent = "";
      d.checks.forEach(function (c) {
        var row = el("div", "sc-check sc-" + c.status);
        row.appendChild(el("span", "sc-dot")); row.appendChild(el("span", "sc-name", c.name)); row.appendChild(el("span", "sc-detail", c.detail));
        row.title = c.status.toUpperCase();
        box.appendChild(row);
      });
      $("scCheckedAt").textContent = "checked " + new Date(d.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }).catch(function (e) { if (e && e.gate) gate(e.gate); else { $("scChecks").textContent = "Could not run the checks: " + (e.message || e); } })
      .then(function () { stopBusy(); $("scRun").disabled = false; });
  }

  // Errors are grouped by how much they matter (the server says: high, medium, low), then the same message from
  // anyone is one line with a count. "Needs a look" is open; the other two stay folded (duplicate nicknames are
  // often on purpose, Wilsent 5 Dec 2026).
  var PRIO = [["high", "Needs a look", true], ["medium", "Worth knowing", false], ["low", "Usually on purpose (e.g. duplicate nicknames)", false]];
  function uniq(a) { var o = []; a.forEach(function (x) { if (x && o.indexOf(x) < 0) o.push(x); }); return o; }
  function occurrence(e) {
    var item = el("div", "sc-occ"), top = el("div", "sc-err-top");
    top.appendChild(el("span", null, when(e.last || e.at)));
    top.appendChild(el("span", null, (e.user || "?") + (e.mode ? " (" + e.mode + ")" : "")));
    top.appendChild(el("span", null, e.page || "?"));
    top.appendChild(el("span", null, device(e.ua)));
    if ((e.count || 1) > 1) top.appendChild(el("span", "sc-count", "×" + e.count));
    item.appendChild(top);
    var extra = [e.src ? e.src + (e.line ? ":" + e.line + (e.col ? ":" + e.col : "") : "") : "", e.stack || "", e.url ? "Page: " + e.url : "", e.ua ? "Browser: " + e.ua : "",
      e.count > 1 ? "First seen: " + new Date(e.at).toLocaleString() : ""].filter(Boolean).join("\n");
    if (extra) { var d = el("details", "sc-more"); d.appendChild(el("summary", null, "details")); d.appendChild(el("pre", null, extra)); item.appendChild(d); }
    return item;
  }
  function showErrors() {
    var f = $("scFilter").value, list = all.filter(function (e) { return !f || e.page === f; }), box = $("scErrors");
    box.textContent = "";
    $("scErrCount").textContent = "(" + list.length + ")";
    if (!list.length) { box.appendChild(el("p", "sc-muted", "No errors. 🎉")); return; }
    PRIO.forEach(function (p) {
      var items = list.filter(function (e) { return (e.prio || "high") === p[0]; });
      var groups = {}, order = [];
      items.forEach(function (e) { var k = (e.kind || "error") + "|" + e.msg; if (!groups[k]) { groups[k] = []; order.push(k); } groups[k].push(e); });
      var times = items.reduce(function (a, e) { return a + (e.count || 1); }, 0);
      var sec = el("details", "sc-sec sc-sec-" + p[0]);
      sec.open = p[2] && items.length > 0;
      sec.appendChild(el("summary", null, p[1] + ": " + order.length + " message(s), " + times + " time(s)"));
      if (!items.length) sec.appendChild(el("p", "sc-muted", "None."));
      order.forEach(function (k) {
        var g = groups[k], e0 = g[0], n = g.reduce(function (a, e) { return a + (e.count || 1); }, 0);
        var last = g.reduce(function (m, e) { return Math.max(m, e.last || e.at || 0); }, 0);
        var item = el("div", "sc-err"), top = el("div", "sc-err-top");
        top.appendChild(el("span", "sc-kind", e0.kind || "error"));
        top.appendChild(el("span", "sc-count", "×" + n));
        top.appendChild(el("span", null, "last " + when(last)));
        top.appendChild(el("span", null, uniq(g.map(function (e) { return e.user; })).join(", ")));
        top.appendChild(el("span", null, uniq(g.map(function (e) { return device(e.ua); })).join(", ")));
        item.appendChild(top);
        item.appendChild(el("div", "sc-err-msg", e0.msg));
        var d = el("details", "sc-more"); d.appendChild(el("summary", null, g.length + " report(s)"));
        g.forEach(function (e) { d.appendChild(occurrence(e)); });
        item.appendChild(d);
        sec.appendChild(item);
      });
      box.appendChild(sec);
    });
  }
  function loadErrors() {
    return api("GET", "/api/admin/errors").then(function (d) {
      all = d.errors || [];
      $("scSource").textContent = d.source === "memory"
        ? "Kept in the server's memory only (lost on the next restart): publish the database rules from FIREBASE_SECURITY.md to keep them."
        : "Kept in the database. Only the server can read them.";
      var pages = {}; all.forEach(function (e) { if (e.page) pages[e.page] = 1; });
      var sel = $("scFilter"), keep = sel.value; sel.length = 1;
      Object.keys(pages).sort().forEach(function (p) { var o = el("option", null, p); o.value = p; sel.appendChild(o); });
      sel.value = pages[keep] ? keep : "";
      showErrors();
      try { localStorage.setItem("ops_admin_seen", String(Date.now())); } catch (e) { /* the menu's red dot just stays */ }
      if (window.opsMenuDot) window.opsMenuDot();
    }).catch(function (e) { if (e && e.gate) gate(e.gate); else $("scSource").textContent = "Could not load the errors: " + (e.message || e); });
  }

  if (!token()) { gate("Log in on the OPS Manager first (same browser tab), then open the Self-check from the menu."); return; }
  $("scBody").hidden = false;
  $("scRun").addEventListener("click", runChecks);
  $("scRefresh").addEventListener("click", loadErrors);
  $("scFilter").addEventListener("change", showErrors);
  $("scClear").addEventListener("click", function () {
    if (!window.confirm("Clear all errors? They are deleted for good.")) return;
    api("DELETE", "/api/admin/errors").then(loadErrors).catch(function (e) { if (e && e.gate) gate(e.gate); });
  });
  /* ---------- logins: every passcode login, right or wrong ---------- */
  var loginRows = [];
  function showLogins() {
    var box = $("scLogins"), bad = $("scLoginBad").checked; box.textContent = "";
    var rows = loginRows.filter(function (l) { return !bad || !l.ok; }).slice(0, 100);
    var wrong = loginRows.filter(function (l) { return !l.ok && l.at > Date.now() - 86400000; }).length;
    $("scLoginCount").textContent = "(" + loginRows.length + (wrong ? ", " + wrong + " wrong in 24 h" : "") + ")";
    if (!rows.length) { box.appendChild(el("p", "sc-muted", bad ? "No wrong passcodes." : "No logins yet.")); return; }
    rows.forEach(function (l) {
      var r = el("div", "sc-login" + (l.ok ? "" : " sc-bad"));
      r.appendChild(el("span", null, when(l.at)));
      r.appendChild(el("span", null, l.ok ? (l.name || "?") + (l.mode ? " (" + l.mode + ")" : "") : "✗ wrong passcode"));
      r.appendChild(el("span", null, device(l.ua)));
      r.appendChild(el("span", "sc-muted", l.ip || ""));
      r.title = l.ua || "";
      box.appendChild(r);
    });
  }
  function loadLogins() {
    return api("GET", "/api/admin/logins").then(function (d) {
      loginRows = d.logins || [];
      $("scLoginSource").textContent = d.source === "memory" ? "Kept since the server last started (publish the rules to keep them in the database)." : "";
      showLogins();
    }).catch(function (e) { if (e && e.gate) gate(e.gate); else $("scLoginSource").textContent = "Could not load the logins: " + (e.message || e); });
  }
  $("scLoginRefresh").addEventListener("click", loadLogins);
  $("scLoginBad").addEventListener("change", showLogins);

  runChecks(); loadErrors(); loadLogins();
  setInterval(loadErrors, 60000);

  /* ---------- phone notifications: this device subscribes to web push through the service worker ---------- */
  function post(path, body) {
    return fetch(path, { method: "POST", headers: { "Authorization": "Bearer " + token(), "Content-Type": "application/json" }, body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ("HTTP " + r.status)); return j; }); });
  }
  function b64ToBytes(b64) {
    var s = (b64 + "===".slice((b64.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/"), raw = atob(s), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function pushSay(t) { $("scPushState").textContent = t; }
  function pushButtons(on) { $("scPushOn").hidden = on; $("scPushTest").hidden = !on; $("scPushOff").hidden = !on; }
  function pushSupport() {
    var ios = /iPhone|iPad/.test(navigator.userAgent), standalone = window.navigator.standalone === true || (window.matchMedia && matchMedia("(display-mode: standalone)").matches);
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      return ios && !standalone ? "On iPhone: Share → Add to Home Screen, open OPS Manager from that icon, then come back here (iOS 16.4 or newer)."
                                : "This browser can't receive notifications.";
    }
    return "";
  }
  function pushReg() { return navigator.serviceWorker.register("/sw.js").then(function () { return navigator.serviceWorker.ready; }); }
  function pushInit() {
    var why = pushSupport();
    if (why) { pushSay(why); $("scPushOn").hidden = true; return; }
    pushReg().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      pushButtons(!!sub);
      if (sub) pushSay("On for this device. A notification comes when an error that needs a look comes in (the same message at most once an hour).");
    }).catch(function () { /* leave the button */ });
  }
  $("scPushOn").addEventListener("click", function () {
    pushSay("Asking for permission…");
    Notification.requestPermission().then(function (perm) {
      if (perm !== "granted") throw new Error("Notifications are blocked for this site. Allow them in the phone's settings, then try again.");
      return Promise.all([pushReg(), api("GET", "/api/admin/push")]);
    }).then(function (r) {
      return r[0].pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(r[1].publicKey) });
    }).then(function (sub) { return post("/api/admin/push/subscribe", { subscription: sub.toJSON() }); })
      .then(function (i) { pushButtons(true); pushSay("On. " + i.devices + " device(s) get notifications. Tap \"Send a test\" to check."); })
      .catch(function (e) { pushSay("Not turned on: " + (e.message || e)); });
  });
  $("scAiTest").addEventListener("click", function () {
    var b = $("scAiTest"), stopAi = window.opsBusy ? window.opsBusy(b) : function () {};
    b.disabled = true; $("scAiState").textContent = "Asking Claude…";
    post("/api/admin/ai/test").then(function (r) {
      $("scAiState").textContent = r.ok ? "Key works: " + r.model + " answered \u201c" + (r.reply || "") + "\u201d." : "Not working: " + r.error;
      runChecks();
    }).catch(function (e) { $("scAiState").textContent = "Test failed: " + e.message; })
      .then(function () { stopAi(); b.disabled = false; });
  });
  $("scMpTest").addEventListener("click", function () {
    var b = $("scMpTest"), stopMp = window.opsBusy ? window.opsBusy(b) : function () {};
    b.disabled = true; $("scMpState").textContent = "Posting…";
    post("/api/admin/manpower/test").then(function (r) {
      $("scMpState").textContent = ["C", "D"].map(function (g) {
        return "Shift " + g + ": " + r[g] + (r[g] === "sent" ? " (" + r[g + "ping"] + ")" : "");
      }).join(" · ") + ". Check both Discord channels.";
      runChecks();
    }).catch(function (e) { $("scMpState").textContent = "Test failed: " + e.message; })
      .then(function () { stopMp(); b.disabled = false; });
  });
  $("scPushTest").addEventListener("click", function (ev) {
    var stopPt = window.opsBusy ? window.opsBusy(ev.currentTarget) : function () {};
    post("/api/admin/push/test").then(function (r) {
      stopPt();
      if (!r.devices) { pushSay("The server has no device turned on. Tap \"Turn off for this device\", then \"Turn on for this device\" again."); pushButtons(false); return; }
      pushSay("Test sent to " + r.sent + " of " + r.devices + " device(s)" + (r.removed ? ", " + r.removed + " old one(s) removed" : "") +
        (r.failed && r.failed.length ? ". Failed: " + r.failed.join(" | ") : ". It should arrive in a few seconds.") +
        (r.discord && r.discord !== "off" ? " Discord: " + r.discord + "." : ""));
    })
      .catch(function (e) { stopPt(); pushSay("Test failed: " + e.message); });
  });
  $("scPushOff").addEventListener("click", function () {
    pushReg().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return null;
      var ep = sub.endpoint;
      return sub.unsubscribe().then(function () { return post("/api/admin/push/unsubscribe", { endpoint: ep }); });
    }).then(function () { pushButtons(false); pushSay("Off for this device."); })
      .catch(function (e) { pushSay("Could not turn off: " + e.message); });
  });
  pushInit();
})();
