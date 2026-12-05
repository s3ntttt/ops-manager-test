/* Shared side menu, the same on every page: the OPS Manager (/), the KUL board (/kul/), the Plot Board (/board/), How to (/help/)
   and Self-check (/admin/). Edit it here and every page changes.
   A page only needs:  <link rel="stylesheet" href="/shared/side-menu.css">, an empty <span id="menuSlot"></span> where the
   3-line button goes, and this script at the end of <body>.
   Items: ROSTER, KUL BOARD, PLOT BOARD, TOUR THIS PAGE, HOW TO, (admin only: SELF-CHECK, CONFIG), DARK/LIGHT, LOG OUT. HOW TO opens the topic for the page you are on;
   TOUR THIS PAGE starts the guided tour from shared/tour.js (not shown on the How to page, which has no tour).  The OPS Manager page has the real CONFIG window and log-out; on the
   KUL page CONFIG opens the OPS Manager at its CONFIG window and LOG OUT clears the session and goes back to the login. */
(function () {
  "use strict";
  var doc = document, win = window;
  var path = (win.location && win.location.pathname) || "/";
  var onKul = /^\/kul(\/|$)/.test(path), onBoard = /^\/board(\/|$)/.test(path), onHelp = /^\/help(\/|$)/.test(path), onAdmin = /^\/admin(\/|$)/.test(path);
  // SELF-CHECK is listed only for the admin (the login token says admin: true). The server checks it again for every request.
  function isAdminLogin() {
    try {
      var t = win.sessionStorage.getItem("ops_token"), p = t && t.split(".")[1];
      if (!p) return false;
      var json = decodeURIComponent(escape(win.atob(p.replace(/-/g, "+").replace(/_/g, "/"))));
      return JSON.parse(json).admin === true;
    } catch (e) { return false; }
  }
  var DARK_KEY = "opsDark";

  /* ---- iPhone/iPad: Safari zooms in when a text box with small text is tapped, and stays zoomed (e.g. after logging in).
          maximum-scale=1 stops that auto-zoom; iOS still lets you pinch-zoom. Only on iOS: Android does not auto-zoom,
          and there maximum-scale would block pinch-zoom. The roster page's 00-device.js does the same when it sets
          the viewport (it rewrites it for DESKTOP VIEW). ---- */
  var isIOS = /iPhone|iPad|iPod/.test((win.navigator && win.navigator.userAgent) || "") ||
    (win.navigator && win.navigator.platform === "MacIntel" && win.navigator.maxTouchPoints > 1);
  (function () {
    var vp = doc.querySelector && doc.querySelector("meta[name=viewport]");
    if (!isIOS || !vp) return;
    var c = vp.getAttribute("content") || "";
    if (!/maximum-scale/.test(c) && !/width=1100/.test(c)) vp.setAttribute("content", c + ", maximum-scale=1");
  })();

  /* ---- dark / light (same saved choice on both pages) ---- */
  function savedDark() { try { return win.localStorage.getItem(DARK_KEY) === "1"; } catch (e) { return false; } }
  function paintDark(dark) {
    if (doc.body && doc.body.classList) doc.body.classList.toggle("dark", dark);
    var root = doc.documentElement;   // the KUL page has its own light-only colours: dark = a colour inversion of the whole page
    if (root && root.dataset && root.dataset.darkMode === "invert") root.classList.toggle("kul-dark", dark);
    var b = doc.getElementById("darkToggle");
    if (b) b.textContent = dark ? "☀ LIGHT" : "🌙 DARK";
  }
  win.opsToggleDark = function () {
    var dark = !(doc.body && doc.body.classList && doc.body.classList.contains("dark"));
    try { win.localStorage.setItem(DARK_KEY, dark ? "1" : "0"); } catch (e) { /* storage blocked */ }
    paintDark(dark);
  };

  /* ---- config and log out ---- */
  win.opsMenuConfig = function () {
    if (typeof win.openSettings === "function") win.openSettings();
    else win.location.href = "/#config";                    // KUL page: the OPS Manager opens its CONFIG window
  };
  win.opsLogout = function () {
    if (typeof win.logout === "function") { win.logout(); return; }
    if (!win.confirm("Log out?")) return;
    try { win.sessionStorage.removeItem("ops_token"); win.sessionStorage.removeItem("ops_access"); } catch (e) { /* storage blocked: signing out still ends the session */ }
    win.location.href = "/";
  };

  /* ---- guided tour of this page (shared/tour.js); without it, go to the written How to ---- */
  win.opsMenuTour = function () {
    var t = win.opsTour && win.opsTour.pageTour && win.opsTour.pageTour();
    if (t) { win.closeMenu(); win.opsTour.start(t); } else win.location.href = "/help/";
  };

  /* ---- open / close ---- */
  function setMenu(open) {
    var m = doc.getElementById("side-menu"), bg = doc.getElementById("side-bg"), b = doc.getElementById("menuBtn");
    if (!m) return;
    if (open) { m.classList.add("open"); if (bg) bg.classList.add("show"); } else { m.classList.remove("open"); if (bg) bg.classList.remove("show"); }
    m.setAttribute("aria-hidden", open ? "false" : "true");
    if (b) { b.setAttribute("aria-expanded", open ? "true" : "false"); if (b.classList) b.classList.toggle("open", !!open); }   // the 3 lines turn into an ✕
    if (open && m.querySelectorAll) {        // the items slide in one after another
      var its = m.querySelectorAll(".side-item, #darkToggle");
      for (var i = 0; i < its.length; i++) its[i].style.animationDelay = (50 + i * 40) + "ms";
    }
  }
  win.toggleMenu = function () {
    var m = doc.getElementById("side-menu"), open = !(m && m.classList.contains("open"));
    if (open) refresh();                       // the login may have changed since the page loaded (logged in / out)
    setMenu(open);
  };
  win.closeMenu = function () { setMenu(false); };

  /* ---- the menu's items: drawn when the page loads, and again whenever it opens or the login changes,
          so the admin items (SELF-CHECK, CONFIG) appear right after logging in, without a refresh ---- */
  function menuHtml() {
    var cur = function (page) { return (page === (onKul ? "kul" : onBoard ? "board" : onHelp ? "help" : onAdmin ? "admin" : "roster")) ? " side-cur" : ""; };
    var helpHref = "/help/" + (onKul ? "#kul" : onBoard ? "#board" : (onHelp || onAdmin) ? "" : "#roster");
    var admin = isAdminLogin();
    return '<div class="side-hd"><span>MENU</span><button class="side-x" onclick="closeMenu()" aria-label="Close menu">✕</button></div>' +
      '<a class="side-item' + cur("roster") + '" href="/">ROSTER</a>' +
      '<a class="side-item' + cur("kul") + '" href="/kul/" title="KUL daily movement and bay board (same login)">KUL BOARD</a>' +
      '<a class="side-item' + cur("board") + '" href="/board/" title="Put technician and certifier names on the movement board photo">PLOT BOARD</a>' +
      ((onHelp || onAdmin) ? '' : '<button class="side-item" onclick="opsMenuTour()" title="Show me the buttons on this page, one by one">▶ TOUR THIS PAGE</button>') +
      '<a class="side-item' + cur("help") + '" href="' + helpHref + '" title="How to use each part of the app">❓ HOW TO</a>' +
      (admin || onAdmin ? '<a class="side-item' + cur("admin") + (dot.on ? ' has-dot' : '') + '" href="/admin/" id="sideSelfCheck" title="' + (dot.on ? dot.why : 'Admin only: health checks and errors') + '">🛠 SELF-CHECK</a>' : '') +
      (admin ? '<button class="side-item" onclick="opsMenuConfig()" title="Admin only: the roster sheet for each month">⚙ CONFIG</button>' : '') +
      '<button id="darkToggle" onclick="opsToggleDark()">🌙 DARK</button>' +
      '<div class="side-spacer"></div>' +
      '<button id="logout-btn" class="side-item" style="display:none" onclick="opsLogout()" title="Log out">⎋ LOG OUT</button>';
  }
  // LOG OUT is shown whenever this tab has a session (on the roster page the app's own login code also keeps it up to date)
  function showLogout() {
    var lo = doc.getElementById("logout-btn"), has = false;
    try { has = !!win.sessionStorage.getItem("ops_token"); } catch (e) { /* storage blocked: treated as signed out */ }
    if (lo) lo.style.display = has ? "block" : "none";
  }
  function refresh() {
    var nav = doc.getElementById("side-menu");
    if (!nav) return;
    nav.innerHTML = menuHtml();
    paintDark(savedDark());
    showLogout();
  }
  win.opsMenuRefresh = function () { refresh(); checkDot(); }; // the roster page calls this after logging in / out

  /* ---- red dot for the admin: a failed Self-check, or an error needing a look that came in after the Self-check
          page was last opened. The server answers from a health run at most 15 min old; asked once per 5 min. ---- */
  var dot = { on: false, why: "" }, dotData = null;
  function applyDot() {
    var seen = 0;
    try { seen = Number(win.localStorage.getItem("ops_admin_seen")) || 0; } catch (e) { /* storage blocked: the red dot stays until Self-check is opened */ }
    var d = dotData, why = [];
    if (d && d.fails && d.fails.length) why.push("Failing: " + d.fails.join(", "));
    if (d && d.highLast > seen) why.push("New errors to look at");
    dot = { on: !!why.length && isAdminLogin(), why: why.join(". ") };
    var b = doc.getElementById("menuBtn"); if (b && b.classList) b.classList.toggle("has-dot", dot.on);
    var s = doc.getElementById("sideSelfCheck"); if (s && s.classList) { s.classList.toggle("has-dot", dot.on); s.title = dot.on ? dot.why : "Admin only: health checks and errors"; }
  }
  win.opsMenuDot = applyDot;
  function checkDot() {
    if (!isAdminLogin() || !win.fetch) { dotData = null; applyDot(); return; }
    try { var c = JSON.parse(win.sessionStorage.getItem("ops_admin_status") || "null"); if (c && Date.now() - c.t < 5 * 60000) { dotData = c.d; applyDot(); return; } } catch (e) { /* no copy on this device: the server is asked again below */ }
    var tok = ""; try { tok = win.sessionStorage.getItem("ops_token") || ""; } catch (e) { /* storage blocked: no login, so no red dot */ }
    win.fetch("/api/admin/status", { headers: { "Authorization": "Bearer " + tok } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { if (!d) return; dotData = d; try { win.sessionStorage.setItem("ops_admin_status", JSON.stringify({ t: Date.now(), d: d })); } catch (e) { /* storage blocked: it is fetched again next time */ } applyDot(); })
      .catch(function () { /* offline or signed out: the red dot is checked again on the next page */ });
  }

  /* ---- build the button + drawer ---- */
  function build() {
    if (doc.getElementById("side-menu")) return;
    var slot = doc.getElementById("menuSlot");
    if (slot) {
      var btn = doc.createElement("button");
      btn.id = "menuBtn"; btn.className = "menu-btn np";
      btn.setAttribute("onclick", "toggleMenu()"); btn.setAttribute("aria-label", "Open menu");
      btn.setAttribute("aria-expanded", "false"); btn.setAttribute("aria-controls", "side-menu"); btn.title = "Menu";
      btn.innerHTML = "<span></span><span></span><span></span>";
      slot.appendChild(btn);
    }
    var bg = doc.createElement("div"); bg.id = "side-bg"; bg.className = "np"; bg.setAttribute("onclick", "closeMenu()");
    var nav = doc.createElement("nav"); nav.id = "side-menu"; nav.className = "np"; nav.setAttribute("aria-label", "Menu"); nav.setAttribute("aria-hidden", "true");
    nav.innerHTML = menuHtml();
    doc.body.appendChild(bg); doc.body.appendChild(nav);
    paintDark(savedDark());
    showLogout();
  }
  build();
  checkDot();

  // tapping an item closes the menu (Esc too)
  doc.addEventListener("click", function (e) {
    var m = doc.getElementById("side-menu");
    if (m && m.classList.contains("open") && e.target && e.target.closest && e.target.closest("#side-menu .side-item, #side-menu #darkToggle")) win.closeMenu();
  });
  doc.addEventListener("keydown", function (e) { if (e.key === "Escape") win.closeMenu(); });
  /* ---- "working" feedback, used by every page for anything slow (Wilsent, 5 Dec 2026) ----
     opsBusy(btn) locks the button and puts a spinner in it; call the function it returns when the job is over.
     Before this, the KUL board's Build and the Plot Board's Download and Share gave no sign at all, so a second tap
     could start the same job twice. opsBusy(btn, promise) does the same and clears itself when the promise settles. */
  win.opsBusy = function (btn, promise) {
    if (!btn || !btn.classList) return function () {};
    if (btn.classList.contains("ops-busy")) return function () {};        // already running: a second tap does nothing
    btn.classList.add("ops-busy");
    var was = btn.disabled; btn.disabled = true;
    var done = false;
    var stop = function () { if (done) return; done = true; btn.classList.remove("ops-busy"); btn.disabled = was; };
    if (promise && typeof promise.then === "function") promise.then(stop, stop);
    return stop;
  };

  /* ---- "done" feedback for COPY / SHARE / Handover buttons: green with a tick and a small burst for a moment ---- */
  win.opsDone = function (btn, label) {
    if (!btn || !btn.classList) return;
    var old = btn.getAttribute("data-label") || btn.innerHTML;
    btn.setAttribute("data-label", old);
    btn.classList.add("ops-done"); if (label) btn.textContent = label;
    clearTimeout(btn._opsDoneT);
    btn._opsDoneT = setTimeout(function () { btn.classList.remove("ops-done"); btn.innerHTML = btn.getAttribute("data-label"); btn.removeAttribute("data-label"); }, 1400);
    var reduce = win.matchMedia && win.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || !doc.createElement) return;
    var r = btn.getBoundingClientRect(), cols = ["#059669", "#D97706", "#2563EB", "#F59E0B"];
    for (var k = 0; k < 12; k++) {
      var p = doc.createElement("i"), a = k / 12 * Math.PI * 2, d = 30 + Math.random() * 14;
      p.className = "ops-burst"; p.style.left = (r.left + r.width / 2) + "px"; p.style.top = (r.top + r.height / 2) + "px"; p.style.background = cols[k % 4];
      p.style.setProperty("--x", Math.cos(a) * d + "px"); p.style.setProperty("--y", Math.sin(a) * d + "px");
      doc.body.appendChild(p);
      setTimeout(function (q) { return function () { q.remove(); }; }(p), 650);
    }
  };
})();
