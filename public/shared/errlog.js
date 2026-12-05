/* Error catcher for every page: sends script errors, failed loads, console errors and red error notices to the server
   (POST /api/errors), where only the admin sees them on the Self-check page (/admin/). Load it FIRST in <head>.
   It sends the same error at most once a minute and at most 25 per page visit. Without a login it sends nothing:
   errors wait in this tab until someone logs in. The user never sees any of this. */
(function () {
  "use strict";
  var win = window, doc = document;
  var MAX = 25, sent = 0, seen = {}, queue = [], inPost = false;

  function token() { try { return win.sessionStorage.getItem("ops_token"); } catch (e) { return null; } }
  function text(v) {
    if (v == null) return "";
    if (typeof v === "string") return v;
    if (v instanceof Error) return v.message || String(v);
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  }
  function post(item) {
    var t = token();
    if (!t || !win.fetch) { if (queue.length < MAX) queue.push(item); return; }
    inPost = true;                                                   // only while calling fetch: anything it logs is not re-reported
    try {
      win.fetch("/api/errors", { method: "POST", keepalive: true,
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + t }, body: JSON.stringify(item) })
        .catch(function () { /* the report itself failed: say nothing */ });
    } catch (e) { /* the report itself failed: say nothing, never report a report */ }
    inPost = false;
  }
  function report(kind, msg, extra) {
    msg = text(msg).slice(0, 500);
    if (!msg || inPost) return;                                      // never report our own sending
    var key = kind + "|" + msg, now = Date.now();
    if (seen[key] && now - seen[key] < 60000) return;
    seen[key] = now;
    if (sent >= MAX) return;
    sent++;
    var e = extra || {};
    post({ kind: kind, msg: msg, page: (win.location && win.location.pathname) || "", url: String((win.location && win.location.href) || "").split("#")[0],
      src: e.src || "", line: e.line || null, col: e.col || null, stack: text(e.stack).slice(0, 2000),
      ua: (win.navigator && win.navigator.userAgent) || "", at: now });
  }

  // script errors, and files that failed to load (a <script>/<link>/<img> error does not bubble, so listen while capturing)
  win.addEventListener("error", function (ev) {
    var t = ev && ev.target;
    if (t && t !== win && (t.src || t.href)) { report("load", "Could not load " + (t.src || t.href)); return; }
    report("error", (ev && ev.message) || "Script error", { src: ev && ev.filename, line: ev && ev.lineno, col: ev && ev.colno, stack: ev && ev.error && ev.error.stack });
  }, true);
  win.addEventListener("unhandledrejection", function (ev) {
    var r = ev && ev.reason;
    report("promise", r && r.message ? r.message : text(r) || "Promise rejected", { stack: r && r.stack });
  });
  // console.error: the app logs failed saves/loads this way
  if (win.console && typeof win.console.error === "function") {
    var orig = win.console.error;
    win.console.error = function () {
      try { report("console", Array.prototype.map.call(arguments, text).join(" "), { stack: (arguments[1] && arguments[1].stack) || "" }); } catch (e) { /* reporting must never break the page */ }
      return orig.apply(this, arguments);
    };
  }
  // the roster page's red notices (showToast(msg, 'err')): what the user actually saw go wrong
  function wrapToast() {
    if (typeof win.showToast !== "function" || win.showToast.__errlog) return;
    var t = win.showToast;
    win.showToast = function (msg, type) { if (type === "err") report("notice", msg); return t.apply(this, arguments); };
    win.showToast.__errlog = true;
  }
  // send what waited for a login, and wrap showToast once the app defines it
  function tick() {
    wrapToast();
    if (queue.length && token()) { var q = queue.splice(0); q.forEach(post); }
  }
  win.addEventListener("load", tick);
  setInterval(tick, 15000);

  win.opsReportError = function (msg, kind) { report(kind || "app", msg); };
  // A glitch: nothing crashed, but a step that should have produced something produced nothing. The first one
  // (6 Dec 2026): the SOC reader found no boxes in a chart picture, which no error ever showed. Self-check lists it
  // under "Needs a look" and alerts like an error. Keep `what` the same each time so repeats are counted, not sent
  // again; `details` (sizes, counts, the step's own notes) shows under it and goes to Claude's explanation.
  win.opsGlitch = function (what, details) { report("glitch", what, { stack: text(details) }); };
  // A background step that failed quietly: the page carried on (a fallback, a retry), but something was lost or not
  // saved, such as an activity-log entry or the last page. opsQuiet(what) returns a handler for .catch() or a catch
  // block; it reports under "Worth knowing" (no alert), with the error's own text as the details.
  win.opsQuiet = function (what) {
    return function (err) {
      try { report("quiet", what, { stack: text((err && (err.code || err.message)) || err) }); } catch (e) { /* reporting must never break the page */ }
    };
  };
})();
