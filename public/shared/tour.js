/* Guided tours: highlight the real buttons on a page one by one, with a short note on each.
   Used by the roster page (/), the KUL board (/kul/) and the Plot Board (/board/).
   Start one with  opsTour.start('roster')  or open a page with ?tour=roster (the How to page links do this).

   While a tour runs, a see-through layer covers the page, so a tap cannot press a real button by mistake
   (nothing is changed by a tour). The only things a tour does to the page are in PREP below: switch a tab,
   open the phone's MORE row, open the side menu. All three are put back when the tour moves on or ends.

   A step:  { sel: 'css' or ['css', 'fallback css'], box: 'css of a parent to frame instead', title, text,
              edit: true (needs an edit login), prep: ['tab:summary' | 'more' | 'menu'], missing: 'shown when not on screen' }
   A step with no sel is a note in the middle of the screen. tests/tour.test.js checks every sel still exists in the page code. */
(function () {
  "use strict";
  var doc = document, win = window;

  var KUL_EDIT_ONLY = "Only edit logins see this box. On a view login the page shows the saved board: pick its date, then download or print it.";
  var NOT_LOADED = "This is not on screen yet. Load the roster first (pick the date and shift, then ⟳ LOAD ROSTER) and start the tour again.";

  var TOURS = {
    roster: {
      title: "Roster page",
      next: "summary",
      steps: [
        { title: "Roster page tour", text: "This shows you the main buttons, one by one. Nothing changes while the tour runs: the page is locked until you end it. Use Next and Back, or the arrow keys." },
        { sel: "#dp", title: "Date", text: "Pick the date you want to plan." },
        { sel: "#shift-group-sel", box: "div", title: "Shift group and DAY / NIGHT", text: "Pick your shift group (C or D) and DAY or NIGHT. From 4 Dec 2026: DAY 0700-1900, NIGHT 1900-0700." },
        { sel: 'button[onclick="loadRoster()"]', title: "⟳ LOAD ROSTER", text: "Reads the roster from the Google Sheet for the date and shift you picked. Do this first." },
        { sel: "#roster-sel", box: "div", title: "Saved rosters", text: "Earlier copies of the roster. 📋 opens SAVED ROSTERS to look back at them." },
        { sel: "#staff-search", box: "#searchbar", title: "Search staff", text: "Type part of a name to find someone fast." },
        { sel: "#tabs", title: "Department tabs", text: "LO, IRREG, WO and CIM show each department's staff with a headcount. SUMMARY OPS has roles, the briefing text and the SOC tables (it has its own tour)." },
        { sel: ".panel.active .card", title: "A staff card", text: "Name, designation, aircraft type and staff ID. The colour shows the status. Tap a card to step through AL/OFF → MC/EL → FLYING → CRS/PROJECT → TRANSFERRED → back to normal.", edit: true, missing: NOT_LOADED },
        { sel: '.panel.active .card button[title="Mark MC/EL"]', box: "div", title: "MC/EL and AL", text: "Quick buttons: set MC/EL or AL/OFF straight away. Tap again to undo.", edit: true, missing: NOT_LOADED },
        { sel: '.panel.active .card button[title="Edit nickname"]', title: "✎ Nickname", text: "Give someone a short name. Type EXCLUDE here to hide them from all lists, or RESTORE to bring them back.", edit: true, missing: NOT_LOADED },
        { sel: ".panel.active button[onclick^=\"openSwapModal('\"]", title: "⇄ SWAP / TRANSFER", text: "Move someone to another department for this shift, or swap two people.", edit: true, missing: NOT_LOADED },
        { sel: ".panel.active .bk-form", title: "Backup manpower", text: "Someone from another shift coming to help: type the name, pick the position, type the aircraft type, then + ADD. A time like 0800 means they report late. A range like 1900-0100 means they are only there for that window.", edit: true, missing: NOT_LOADED },
        { sel: 'button[onclick="openTowerEdit()"]', title: "Towers: ✎ EDIT", text: "Set who mans each tower. There is the same ✎ EDIT button for TRAINEES.", edit: true, missing: NOT_LOADED },
        { sel: 'button[onclick="fbLoad()"]', prep: ["more"], title: "☁ SYNC", text: "Reloads this shift's saved plan from the cloud. On a phone this and the next buttons sit behind ⋯ MORE." },
        { sel: 'button[onclick="clearDateData()"]', prep: ["more"], title: "🗑 RESET", text: "Clears everything saved for this date and shift: roles, swaps, backups, SOC/PDSC/FGS. The roster stays. It asks first and cannot be undone.", edit: true },
        { sel: 'button[onclick="openExclModal()"]', prep: ["more"], title: "🚫 HIDDEN", text: "People hidden with EXCLUDE. Bring them back from here." },
        { sel: 'button[onclick="openSnap()"]', prep: ["more"], title: "📸 SNAP", text: "Keep a copy of the roster as it is now, and look at older copies." },
        { sel: 'button[onclick="toggleActLog()"]', prep: ["more"], title: "📋 LOG", text: "Who changed what, and when. [ROSTER] lines are changes made in the sheet itself." },
        { sel: 'button[onclick="openAdpModal()"]', title: "🔖 ADP", text: "ADP expiry dates per technician, with a warning before they expire." },
        { sel: "#menuBtn", title: "Menu", text: "Opens the menu to move between pages." },
        { sel: "#side-menu", prep: ["menu"], title: "The menu", text: "Roster, KUL Board, Plot Board, ▶ TOUR THIS PAGE (this tour), ❓ HOW TO (all topics in writing), dark/light and Log out." },
        { title: "Done", text: "That's the Roster page. Next: the SUMMARY OPS tab, with roles, the briefing text, the pre-plan snapshot and the SOC tables." }
      ]
    },

    summary: {
      title: "Summary tab",
      steps: [
        { sel: "#tab-summary", prep: ["tab:summary"], title: "SUMMARY OPS", text: "Everyone available, by department and category, plus the shift's roles and lists." },
        { sel: 'button[onclick="openRolesModal()"]', prep: ["tab:summary"], title: "✎ ASSIGN ROLES", text: "Set MOC, MOJO, Wheel Crew, Runners and Towers. The app warns you if one person gets two roles.", edit: true, missing: NOT_LOADED },
        { sel: 'button[onclick^="openActingGLModal("]', prep: ["tab:summary"], title: "✎ Acting Group Leader", text: "Name the Acting GL for a group. It only applies to this day and shift.", edit: true, missing: NOT_LOADED },
        { sel: 'button[onclick="openAllocModal()"]', prep: ["tab:summary"], title: "📋 PASTE ALLOCATION", text: "Paste an allocation message, tap 🔍 PARSE & PREVIEW, check the names, then ✓ APPLY ROLES.", edit: true, missing: NOT_LOADED },
        { sel: 'button[onclick="openBriefingModal()"]', prep: ["tab:summary"], title: "📤 GENERATE TEXT", text: "Builds the WhatsApp briefing. Tap 📋 COPY and paste it in WhatsApp.", missing: NOT_LOADED },
        { sel: 'button[onclick="openPrePlanSnapshot()"]', prep: ["tab:summary"], title: "📸 PRE-PLAN SNAPSHOT", text: "A picture of the allocation, technicians and certifiers. Phone: 📤 SHARE to the WhatsApp group. PC: ⬇ DOWNLOAD, attach in WhatsApp as a Document (a photo gets blurred), and 📝 COPY TEXT for the caption.", missing: NOT_LOADED },
        { sel: 'table[data-grid="soc"]', prep: ["tab:summary"], title: "SOC table", text: "Type in it like Excel: Enter goes down, Tab goes right. Select rows to copy, cut or paste (from Excel too). Drag a row to change the order.", edit: true, missing: NOT_LOADED },
        { sel: 'table[data-grid="pdsc"]', prep: ["tab:summary"], title: "PDSC and FGS tables", text: "Work the same way as the SOC table. Everything saves by itself and shows in the LOG. The FGS list stays from day to day until you remove an aircraft, and the KUL Board writes FGS on those aircraft's rows.", edit: true, missing: NOT_LOADED },
        { title: "Done", text: "That's the Summary tab. ❓ HOW TO in the menu has all of this in writing, with a search box." }
      ]
    },

    kul: {
      title: "KUL Board",
      steps: [
        { title: "KUL Board tour", text: "Edit logins build the day's KUL movement and bay board here from the documents, as they come in (only box 2 is needed). View logins see the saved board and can download or print it." },
        { sel: "#prevMovementText", box: ".card", edit: true, missing: KUL_EDIT_ONLY, title: "1 · Previous day's plan", text: "Optional. Fills in arrivals for aircraft that landed late yesterday. If it is yesterday's last revision and came out after today's base, tick the box under it to carry yesterday's retimes onto today's board." },
        { sel: "#revText", box: ".card", edit: true, missing: KUL_EDIT_ONLY, title: "2 · Today's movement plan", text: "The base. Upload the PDF, then check the extracted text: a PDF can come out with odd spacing. A charter aircraft whose line says REQ FGS gets FGS in REMARK." },
        { sel: "#movementText", box: ".card", edit: true, missing: KUL_EDIT_ONLY, title: "3 · New revision", text: "Each new revision (A, B, C…) goes here: build again. What changed since the revision you built before turns red on the board, so with Rev B only B's changes are red. Hover a row to see what changed." },
        { sel: "#eobText", box: ".card", edit: true, missing: KUL_EDIT_ONLY, title: "4 · EOB list", text: "Optional. Fills the EOB for KUL departures, matched by flight number. Names show as on the roster (nickname, else roster name), matched by staff ID. Anyone not on the roster is flagged, and a box above the Validation Report lets you type their nickname." },
        { sel: "#socText", box: ".card", edit: true, missing: KUL_EDIT_ONLY, title: "5 · SOC from MCC", text: "Upload MCC chart screenshots and the pink SOC boxes are read into the remarks. Check the list before building. The first time it needs internet." },
        { sel: "#bayText", box: ".card", edit: true, missing: KUL_EDIT_ONLY, title: "6 · Parking bays", text: "Usually comes later. Paste it and build again to fill the BAY column." },
        { sel: "#baseDate", box: ".card", title: "Date", text: "It follows the shift you loaded on the Roster: a DAY shift opens its own day's board, a NIGHT shift opens the NEXT day's board (nights build tomorrow's plan), so a new night starts fresh. Edit login: check the date before building. View login: pick the date of the saved board you want to see." },
        { sel: "#nsLast", box: "label", edit: true, missing: KUL_EDIT_ONLY, title: "Night stops at the bottom", text: "Ticked: departures first by STD, then aircraft with no departure after their arrival, by STA. Unticked: the normal order. Build again after changing it." },
        { sel: "#buildBtn", title: "Build & Validate Board", text: "Builds the board and saves it for that date: the line under it says Saved for … or NOT saved, with the reason.", edit: true, missing: KUL_EDIT_ONLY },
        { sel: "#xlsxBtn", box: ".actions", title: "Download and print", text: "Download .xlsx or .csv, or print the board. View logins can do this too." },
        { sel: "#reportBox", box: ".card", title: "Validation Report", text: "Read this after every build. It flags anything that does not line up: a different time, a SOC on an aircraft that is not on the board, and so on." },
        { sel: "#boardCard", title: "The board", text: "The finished board. View logins see the last saved one." }
      ]
    },

    board: {
      title: "Plot Board",
      steps: [
        { title: "Plot Board tour", text: "For the handover: put the available technicians and certifiers on a photo of the office board, then share it. First open the Roster for the date and shift in this browser: the names come from there." },
        { sel: "#boardTabs", title: "Board 1 to 5", text: "Up to 5 boards. Pick one before uploading or placing names." },
        { sel: 'label[for="photoInput"]', title: "Upload photo", text: "Take or pick a photo of the board. Edit logins: it is saved for everyone on this date and shift, and removed automatically when the shift ends." },
        { sel: "#refreshBtn", title: "Refresh names", text: "Reads the names again from the Roster page. Use it if the list looks old or empty." },
        { sel: "#deptToggles", title: "Departments", text: "Show or hide each department's names in the list." },
        { sel: "#chips", title: "Names", text: "PC: drag a name onto the aircraft row. Phone: tap a name, then tap the photo where it goes, or drag it down onto the photo. Technicians white, certifiers green.", edit: true },
        { sel: "#arrChk", box: "label", title: "ARRIVAL (blue)", text: "Tick before placing a name to mark it as an arrival (blue).", edit: true },
        { sel: "#undoBtn", title: "Undo", text: "Takes back the last change.", edit: true },
        { sel: "#delBtn", box: ".bd-tools", title: "Change placed names", text: "Select a placed name, then: Delete selected, or Arrival / normal to switch its colour. Drag it to move it, or onto the 🗑 bin to remove it. Clear all names empties this board. Pinch (or A− / A+ next to Undo) makes only the selected name smaller or bigger; Size of all names changes every name on the board.", edit: true },
        { sel: "#handoverBtn", title: "Handover", text: "Sends in the right order: 1 · the briefing text, then 2 · every board picture." },
        { sel: "#dlBtn", title: "Download / Share", text: "Download or Share this board. Download all and Share all do every board that has a photo." },
        { sel: ".bd-zoombar", title: "Zoom", text: "+ and − zoom, Fit shows the whole photo. On a phone, use two fingers to zoom and move the photo." },
        { title: "Done", text: "Names and photos are saved for everyone (edit logins). The photos are removed automatically when the shift ends (DAY 1900, NIGHT 0700); the names stay." }
      ]
    }
  };

  /* ---------- the only page changes a tour makes (put back afterwards) ---------- */
  var undo = [];
  var PREP = {
    "tab:summary": function () {
      var t = doc.getElementById("tab-summary");
      if (!t || t.classList.contains("active") || typeof win.switchTab !== "function") return;
      var was = doc.querySelector("#tabs .tab.active");
      win.switchTab("summary");
      if (was && was.id) undo.push(function () { win.switchTab(was.id.replace("tab-", "")); });
    },
    "more": function () {
      var b = doc.getElementById("ctrl-more-btn"), bar = doc.getElementById("ctrlbar");
      if (!b || !bar || !visible(b) || bar.classList.contains("more-open") || typeof win.toggleCtrlMore !== "function") return;
      win.toggleCtrlMore();
      undo.push(function () { if (bar.classList.contains("more-open")) win.toggleCtrlMore(); });
    },
    "menu": function () {
      var m = doc.getElementById("side-menu");
      if (!m || m.classList.contains("open") || typeof win.toggleMenu !== "function") return;
      win.toggleMenu();
      undo.push(function () { if (typeof win.closeMenu === "function") win.closeMenu(); });
    }
  };
  function putBack() { while (undo.length) { try { undo.pop()(); } catch (e) { /* one step's clean-up failing must not stop the others */ } } }

  /* ---------- helpers ---------- */
  function visible(el) {
    if (!el || !el.getClientRects || !el.getClientRects().length) return false;
    var r = el.getBoundingClientRect(), cs = win.getComputedStyle ? win.getComputedStyle(el) : null;
    return r.width > 0 && r.height > 0 && !(cs && cs.visibility === "hidden");
  }
  function find(step) {
    var sels = [].concat(step.sel || []);
    for (var i = 0; i < sels.length; i++) {
      var all = doc.querySelectorAll(sels[i]);
      for (var j = 0; j < all.length; j++) {
        if (!visible(all[j])) continue;
        var el = all[j];
        if (step.box) { var p = el.parentElement && el.parentElement.closest ? el.parentElement.closest(step.box) : null; if (p && visible(p)) el = p; }
        return el;
      }
    }
    return null;
  }
  function mk(tag, id, cls) { var e = doc.createElement(tag); if (id) e.id = id; if (cls) e.className = cls; return e; }
  function text(el, s) { el.textContent = s; return el; }

  /* ---------- the tour itself ---------- */
  var cur = null, ui = null, waitTimer = null, startTimer = null;

  function buildUi() {
    var shade = mk("div", "tour-shade"), hole = mk("div", "tour-hole"), tip = mk("div", "tour-tip");
    tip.setAttribute("role", "dialog"); tip.setAttribute("aria-live", "polite");
    var head = mk("div", "", "tour-head"), count = mk("span", "", "tour-count"), x = mk("button", "", "tour-x");
    x.type = "button"; x.setAttribute("aria-label", "End tour"); x.textContent = "✕";
    head.appendChild(count); head.appendChild(x);
    var title = mk("div", "", "tour-title"), body = mk("div", "", "tour-text");
    var nav = mk("div", "", "tour-nav"), back = mk("button", "", "tour-btn"), next = mk("button", "", "tour-btn tour-primary");
    back.type = next.type = "button"; text(back, "‹ Back");
    nav.appendChild(back); nav.appendChild(next);
    [head, title, body, nav].forEach(function (n) { tip.appendChild(n); });
    [shade, hole, tip].forEach(function (n) { doc.body.appendChild(n); });
    x.addEventListener("click", stop);
    back.addEventListener("click", function () { go(cur.i - 1); });
    next.addEventListener("click", function () { if (cur.i < cur.tour.steps.length - 1) go(cur.i + 1); else finish(); });
    shade.addEventListener("click", function (e) { e.stopPropagation(); });   // the page underneath is locked during the tour
    return { shade: shade, hole: hole, tip: tip, count: count, title: title, body: body, back: back, next: next };
  }

  function place() {
    if (!cur || !ui) return;
    var vw = win.innerWidth, vh = win.innerHeight, pad = 6, el = cur.el;
    var w = Math.min(340, vw - 24); ui.tip.style.width = w + "px";
    if (!el) {                                                     // a note: middle of the screen, page dimmed
      ui.hole.className = "tour-hole tour-hole-none";
      ui.tip.style.left = Math.round((vw - w) / 2) + "px";
      ui.tip.style.top = Math.max(12, Math.round((vh - ui.tip.offsetHeight) / 2)) + "px";
      return;
    }
    var r = el.getBoundingClientRect();
    ui.hole.className = "tour-hole";
    ui.hole.style.left = (r.left - pad) + "px"; ui.hole.style.top = (r.top - pad) + "px";
    ui.hole.style.width = (r.width + pad * 2) + "px"; ui.hole.style.height = (r.height + pad * 2) + "px";
    var th = ui.tip.offsetHeight, gap = 12, top;
    if (r.bottom + pad + gap + th <= vh - 8) top = r.bottom + pad + gap;          // below the button
    else if (r.top - pad - gap - th >= 8) top = r.top - pad - gap - th;          // above it
    else top = vh - th - 8;                                                        // big area: bottom of the screen
    var left = Math.min(Math.max(12, r.left), vw - w - 12);
    ui.tip.style.left = Math.round(left) + "px"; ui.tip.style.top = Math.round(Math.max(8, top)) + "px";
  }

  function render(step, state) {                                   // state: "wait" (still looking), "found" or "missing"
    var n = cur.tour.steps.length, last = cur.i === n - 1;
    text(ui.count, cur.tour.title + " · " + (cur.i + 1) + " / " + n);
    ui.title.textContent = "";
    if (step.edit) text(ui.title.appendChild(mk("span", "", "tour-tag")), "EDIT");
    ui.title.appendChild(doc.createTextNode(step.title || ""));
    var msg = step.text || "";
    if (step.sel && state === "missing") msg = (step.missing || "This is not on screen right now. It may be hidden for your login or on this screen size.") + "\n\n" + msg;
    text(ui.body, msg);
    ui.back.disabled = cur.i === 0;
    text(ui.next, last ? (cur.tour.next && TOURS[cur.tour.next] ? "Next tour: " + TOURS[cur.tour.next].title + " ›" : "Finish") : "Next ›");
    place();
  }

  function go(i) {
    if (!cur) return;
    cur.i = Math.max(0, Math.min(i, cur.tour.steps.length - 1));
    var step = cur.tour.steps[cur.i], token = {};
    cur.token = token;
    putBack();
    (step.prep || []).forEach(function (p) { if (PREP[p]) PREP[p](); });
    clearTimeout(waitTimer);
    cur.el = null;
    if (!step.sel) { render(step, "none"); return; }
    render(step, "wait");                                          // show this step's text straight away, frame it when found
    var waited = 0;
    (function look() {                                             // wait a little for things that draw after a tab switch or a slow load
      if (!cur || cur.token !== token) return;
      var el = find(step);
      if (el || waited >= 2500) {
        cur.el = el;
        if (el && el.scrollIntoView) el.scrollIntoView({ block: "center", inline: "nearest" });
        render(step, el ? "found" : "missing");
        setTimeout(place, 80);
        return;
      }
      waited += 150; waitTimer = setTimeout(look, 150);
    })();
  }

  function onKey(e) {
    if (!cur) return;
    if (e.key === "Escape") { e.preventDefault(); stop(); }
    else if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); ui.next.click(); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); if (!ui.back.disabled) go(cur.i - 1); }
  }
  function onMove() { if (cur) place(); }

  function start(name) {
    var tour = TOURS[name];
    if (!tour) return false;
    stop();
    if (win.closeMenu) win.closeMenu();
    ui = buildUi();
    cur = { name: name, tour: tour, i: 0, el: null };
    doc.addEventListener("keydown", onKey, true);
    win.addEventListener("resize", onMove);
    win.addEventListener("scroll", onMove, true);
    go(0);
    return true;
  }
  function finish() {
    var nxt = cur && cur.tour.next;
    stop();
    if (nxt && TOURS[nxt]) start(nxt);
  }
  function stop() {
    clearTimeout(waitTimer); clearTimeout(startTimer);
    putBack();
    if (ui) { [ui.shade, ui.hole, ui.tip].forEach(function (n) { if (n.parentNode) n.parentNode.removeChild(n); }); }
    ui = null; cur = null;
    doc.removeEventListener("keydown", onKey, true);
    win.removeEventListener("resize", onMove);
    win.removeEventListener("scroll", onMove, true);
    try {                                                          // drop ?tour= so a refresh does not start it again
      var u = new URL(win.location.href);
      if (u.searchParams.has("tour")) { u.searchParams.delete("tour"); win.history.replaceState(null, "", u.pathname + u.search + u.hash); }
    } catch (e) { /* an odd address: the tour simply starts again on refresh */ }
  }

  /* the tour for the page you are on (used by ▶ TOUR THIS PAGE in the menu) */
  function pageTour() {
    var p = (win.location && win.location.pathname) || "/";
    if (/^\/kul(\/|$)/.test(p)) return "kul";
    if (/^\/board(\/|$)/.test(p)) return "board";
    if (/^\/(help|admin)(\/|$)/.test(p)) return null;
    var s = doc.getElementById("tab-summary");
    return s && s.classList.contains("active") ? "summary" : "roster";
  }

  win.opsTour = { start: start, stop: stop, pageTour: pageTour, tours: TOURS, running: function () { return !!cur; } };

  /* ?tour=name in the address: start once the page (and, on the roster page, the login) is ready */
  function autoStart() {
    var name = null;
    try { name = new URL(win.location.href).searchParams.get("tour"); } catch (e) { /* an odd address: no tour starts */ }
    if (!name || !TOURS[name]) return;
    var tries = 0;
    (function wait() {
      var gate = doc.getElementById("access-ov");                  // roster page login screen
      var locked = gate && visible(gate);
      if (!locked || tries > 2400) { start(name); return; }      // waits up to 20 minutes for the login
      tries++; startTimer = setTimeout(wait, 500);
    })();
  }
  if (doc.readyState === "complete") setTimeout(autoStart, 300);
  else win.addEventListener("load", function () { setTimeout(autoStart, 300); });
})();
