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
  function gate(msg) { $("adGate").textContent = msg; $("adGate").hidden = false; $("adBody").hidden = true; }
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
    $("adChecks").textContent = ""; $("adChecks").appendChild(el("p", "ad-muted", "Running…"));
    $("adRun").disabled = true;
    return api("GET", "/api/admin/health").then(function (d) {
      var box = $("adChecks"); box.textContent = "";
      d.checks.forEach(function (c) {
        var row = el("div", "ad-check ad-" + c.status);
        row.appendChild(el("span", "ad-dot")); row.appendChild(el("span", "ad-name", c.name)); row.appendChild(el("span", "ad-detail", c.detail));
        row.title = c.status.toUpperCase();
        box.appendChild(row);
      });
      $("adCheckedAt").textContent = "checked " + new Date(d.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }).catch(function (e) { if (e && e.gate) gate(e.gate); else { $("adChecks").textContent = "Could not run the checks: " + (e.message || e); } })
      .then(function () { $("adRun").disabled = false; });
  }

  function showErrors() {
    var f = $("adFilter").value, list = all.filter(function (e) { return !f || e.page === f; }), box = $("adErrors");
    box.textContent = "";
    $("adErrCount").textContent = "(" + list.length + ")";
    if (!list.length) { box.appendChild(el("p", "ad-muted", "No errors. 🎉")); return; }
    list.forEach(function (e) {
      var item = el("div", "ad-err"), top = el("div", "ad-err-top");
      top.appendChild(el("span", "ad-kind", e.kind || "error"));
      top.appendChild(el("span", null, when(e.last || e.at)));
      top.appendChild(el("span", null, (e.user || "?") + (e.mode ? " (" + e.mode + ")" : "")));
      top.appendChild(el("span", null, e.page || "?"));
      top.appendChild(el("span", null, device(e.ua)));
      if ((e.count || 1) > 1) top.appendChild(el("span", "ad-count", "×" + e.count));
      item.appendChild(top);
      item.appendChild(el("div", "ad-err-msg", e.msg));
      var extra = [e.src ? e.src + (e.line ? ":" + e.line + (e.col ? ":" + e.col : "") : "") : "", e.stack || "", e.url ? "Page: " + e.url : "", e.ua ? "Browser: " + e.ua : "",
        e.count > 1 ? "First seen: " + new Date(e.at).toLocaleString() : ""].filter(Boolean).join("\n");
      if (extra) { var d = el("details", "ad-more"); d.appendChild(el("summary", null, "details")); d.appendChild(el("pre", null, extra)); item.appendChild(d); }
      box.appendChild(item);
    });
  }
  function loadErrors() {
    return api("GET", "/api/admin/errors").then(function (d) {
      all = d.errors || [];
      $("adSource").textContent = d.source === "memory"
        ? "Kept in the server's memory only (lost on the next restart): publish the database rules from FIREBASE_SECURITY.md to keep them."
        : "Kept in the database. Only the server can read them.";
      var pages = {}; all.forEach(function (e) { if (e.page) pages[e.page] = 1; });
      var sel = $("adFilter"), keep = sel.value; sel.length = 1;
      Object.keys(pages).sort().forEach(function (p) { var o = el("option", null, p); o.value = p; sel.appendChild(o); });
      sel.value = pages[keep] ? keep : "";
      showErrors();
    }).catch(function (e) { if (e && e.gate) gate(e.gate); else $("adSource").textContent = "Could not load the errors: " + (e.message || e); });
  }

  if (!token()) { gate("Log in on the OPS Manager first (same browser tab), then open the Self-check from the menu."); return; }
  $("adBody").hidden = false;
  $("adRun").addEventListener("click", runChecks);
  $("adRefresh").addEventListener("click", loadErrors);
  $("adFilter").addEventListener("change", showErrors);
  $("adClear").addEventListener("click", function () {
    if (!window.confirm("Clear all errors? They are deleted for good.")) return;
    api("DELETE", "/api/admin/errors").then(loadErrors).catch(function (e) { if (e && e.gate) gate(e.gate); });
  });
  runChecks(); loadErrors();
  setInterval(loadErrors, 60000);
})();
