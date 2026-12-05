/* Plot Board: put technician and certifier names on photos of the movement board (up to 5 boards), then download or share the pictures.
   Names come from the Roster page's Summary (it writes them to localStorage "ops_board_list"). Name positions and (edit logins)
   the photos are saved to the cloud through window.BOARD_HOST, per date/shift/group/board, so every login sees them. The server
   deletes the photos when the shift ends; names stay. This device keeps a copy of each photo (IndexedDB) for when it is offline.
   Colours: technicians white, certifiers green, arrivals blue (any name can be marked ARRIVAL). */
(function () {
  "use strict";
  var LIST_KEY = "ops_board_list", SHOW_KEY = "ops_board_show", MAX_BOARDS = 5;
  var host = window.BOARD_HOST || { mode: "view", loadPlot: function () { return Promise.resolve(null); }, savePlot: function () { return Promise.resolve(); }, watchPhotos: null, savePhoto: function () { return Promise.reject(new Error("no cloud")); } };
  var $ = function (id) { return document.getElementById(id); };

  function blank() { return { photo: null, labels: [], size: 1.7, aspect: 0 }; }
  var st = { hist: [[], [], [], [], []], list: null, key: null, boards: [], cur: 0, sel: null, armed: null, seq: 1, dirty: null, dirtySet: {}, show: {} };
  for (var i = 0; i < MAX_BOARDS; i++) st.boards.push(blank());
  function B() { return st.boards[st.cur]; }
  var GHOST_DY = 64;                                   // while dragging by touch the name floats this far above the finger, so it stays visible
  var z = { s: 1, x: 0, y: 0 };                        // zoom and pan of the photo

  /* ---------- undo (per board, labels only) ---------- */
  function snap() { var h = st.hist[st.cur]; h.push(JSON.stringify(B().labels)); if (h.length > 40) h.shift(); $("undoBtn").disabled = !isEdit(); }
  function undo() {
    var h = st.hist[st.cur]; if (!isEdit() || !h.length) return;
    B().labels = JSON.parse(h.pop()); st.sel = null; changed(); renderLabels(); $("undoBtn").disabled = !h.length;
  }

  function isEdit() { return host.mode === "edit"; }
  function note(msg, bad) { var n = $("saveNote"); n.textContent = msg || ""; n.className = "bd-note" + (bad ? " bad" : ""); }
  function fmtDate(iso) { var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(iso || ""); if (!m) return iso || ""; return m[3] + " " + ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+m[2] - 1] + " " + m[1]; }
  function colourOf(l) { return l.a ? "arr" : (l.c === "cert" ? "cert" : "tech"); }

  /* ---------- the name list from the Roster page ---------- */
  function readList() { try { var o = JSON.parse(window.localStorage.getItem(LIST_KEY) || "null"); return o && o.groups ? o : null; } catch (e) { return null; } }
  function keyOf(l) { return l ? l.date + "_" + l.shift + "_" + l.group : null; }
  function loadShow() { try { st.show = JSON.parse(window.localStorage.getItem(SHOW_KEY) || "{}") || {}; } catch (e) { st.show = {}; } }
  function saveShow() { try { window.localStorage.setItem(SHOW_KEY, JSON.stringify(st.show)); } catch (e) { /* storage blocked: the department ticks reset on the next visit */ } }
  function isShown(id) { return st.show[id] !== false; }

  // how many times a name is placed, over ALL boards of this shift (Wilsent, 5 Dec 2026), so you see who is already used anywhere
  function placedCount(n) { var k = 0; st.boards.forEach(function (b) { b.labels.forEach(function (l) { if (l.n === n) k++; }); }); return k; }

  function renderToggles() {
    var box = $("deptToggles"); box.innerHTML = "";
    if (!st.list) return;
    st.list.groups.forEach(function (g) {
      var lb = document.createElement("label"), cb = document.createElement("input");
      cb.type = "checkbox"; cb.checked = isShown(g.id);
      cb.addEventListener("change", function () { st.show[g.id] = cb.checked; saveShow(); renderChips(); });
      lb.appendChild(cb); lb.appendChild(document.createTextNode(g.label + " (" + g.names.length + ")"));
      box.appendChild(lb);
    });
  }

  function renderChips() {
    var box = $("chips"); box.innerHTML = "";
    if (!st.list) { box.textContent = "Open the Roster page first, pick the date, shift and group, then come back here."; return; }
    st.list.groups.forEach(function (g) {
      if (!isShown(g.id)) return;
      var wrap = document.createElement("div"); wrap.className = "bd-group";
      var h = document.createElement("div"); h.className = "bd-group-h"; h.textContent = g.label; wrap.appendChild(h);
      if (!g.names.length) { var e = document.createElement("div"); e.textContent = "none"; e.style.opacity = ".6"; wrap.appendChild(e); }
      g.names.forEach(function (p) {
        var c = document.createElement("div");
        c.className = "bd-chip " + g.kind + (st.armed && st.armed.n === p.n ? " armed" : "");
        c.dataset.n = p.n; c.dataset.k = g.kind;
        c.appendChild(document.createTextNode(p.n));
        if (p.t) { var s = document.createElement("small"); s.textContent = " (" + p.t + ")"; c.appendChild(s); }
        var k = placedCount(p.n); if (k) { var b = document.createElement("span"); b.className = "cnt"; b.textContent = k; c.appendChild(b); }
        wrap.appendChild(c);
      });
      box.appendChild(wrap);
    });
  }

  function renderInfo() {
    var l = st.list;
    $("listInfo").textContent = l ? "Names from the Roster: " + fmtDate(l.date) + ", " + l.shift + ", shift " + l.group + " (updated " + new Date(l.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + ")" : "No name list yet. Open the Roster page first.";
  }

  function renderTabs() {
    var box = $("boardTabs"); box.innerHTML = "";
    st.boards.forEach(function (b, i) {
      var t = document.createElement("button"); t.type = "button"; t.className = "bd-tab" + (i === st.cur ? " on" : ""); t.dataset.i = i;
      t.appendChild(document.createTextNode("Board " + (i + 1)));
      if (b.photo || b.labels.length) { var d = document.createElement("span"); d.className = "dot"; t.appendChild(d); }
      t.addEventListener("click", function () { selectBoard(i); });
      box.appendChild(t);
    });
  }

  /* ---------- labels on the photo ---------- */
  // with a name selected, dragging a finger anywhere on the photo moves the name (like a trackpad), so the finger does not cover it
  function moveHint() {
    var a = $("armedNote"); if (st.armed) return;
    var l = isEdit() && st.sel ? byId(st.sel) : null;
    a.hidden = !l; if (l) a.textContent = l.n + " selected: drag anywhere on the photo to move it, pinch with two fingers to make it bigger or smaller (or A\u2212 / A+). Tap an empty spot when done.";
  }
  function stageW() { return $("stage").clientWidth || 1; }
  function paintLabel(l, el) {
    el.style.left = l.x + "%"; el.style.top = l.y + "%";
    el.style.fontSize = (stageW() * B().size * (l.s || 1) / 100) + "px";   // board size x this name's own size
    el.className = "bd-label " + colourOf(l) + (st.sel === l.id ? " sel" : "") + (isEdit() ? "" : " view");
  }
  function renderLabels() {
    var box = $("labels"); box.innerHTML = "";
    B().labels.forEach(function (l) {
      var el = document.createElement("div"); el.textContent = l.n; el.dataset.id = l.id; paintLabel(l, el); box.appendChild(el);
    });
    $("delBtn").disabled = !(isEdit() && st.sel); $("arrBtn").disabled = !(isEdit() && st.sel);
    $("smallBtn").hidden = $("bigBtn").hidden = !(isEdit() && st.sel);   // only while a name is selected (keeps the phone row short)
    $("undoBtn").disabled = !(isEdit() && st.hist[st.cur].length);
    $("view").classList.toggle("has-sel", !!(isEdit() && st.sel));
    moveHint(); renderChips(); renderTabs();
  }
  function relayout() { fitView(); var els = $("labels").children; for (var i = 0; i < els.length; i++) { var l = byId(els[i].dataset.id); if (l) paintLabel(l, els[i]); } }
  function byId(id) { var a = B().labels; for (var i = 0; i < a.length; i++) if (String(a[i].id) === String(id)) return a[i]; return null; }

  function stagePoint(cx, cy) {
    var r = $("stage").getBoundingClientRect(), v = $("view").getBoundingClientRect();
    if (!r.width || cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return null;
    if (cx < v.left || cx > v.right || cy < v.top || cy > v.bottom) return null;     // outside the visible part when zoomed in
    return { x: Math.round((cx - r.left) / r.width * 1000) / 10, y: Math.round((cy - r.top) / r.height * 1000) / 10 };
  }
  function addLabel(n, kind, pt) {
    snap();
    var l = { id: st.seq++, n: n, c: kind, a: !!$("arrChk").checked, x: pt.x, y: pt.y };
    B().labels.push(l); st.sel = l.id; changed(); renderLabels();
  }
  function delLabel(id) { snap(); var b = B(); b.labels = b.labels.filter(function (l) { return String(l.id) !== String(id); }); if (String(st.sel) === String(id)) st.sel = null; changed(); renderLabels(); }

  /* ---------- saving (edit logins only; names only; one cloud path per board) ---------- */
  function payload(b) {
    return { labels: b.labels.map(function (l) { var o = { n: l.n, c: l.c, a: l.a ? 1 : 0, x: l.x, y: l.y }; if (l.s && l.s !== 1) o.s = l.s; return o; }), size: b.size, aspect: b.aspect || 0, by: host.userName || "", savedAt: Date.now() };
  }
  function changed() {
    if (!isEdit()) return;
    if (!st.key) { note("Names are not saved: open the Roster page first so the date and shift are known.", true); return; }
    note("Saving...");
    st.dirtySet[st.cur] = st.key;
    clearTimeout(st.dirty);
    st.dirty = setTimeout(flush, 600);
  }
  function push(key, i) {
    return Promise.resolve(host.savePlot(key + "/b" + (i + 1), payload(st.boards[i]))).then(function () { if (key === st.key) note("Saved for " + fmtDate(st.list && st.list.date) + " " + (st.list ? st.list.shift : "") + ", board " + (i + 1) + "."); },
      function (e) { note("NOT saved (" + ((e && (e.code || e.message)) || e) + ").", true); });
  }
  function flush() {
    clearTimeout(st.dirty); st.dirty = null;
    var set = st.dirtySet; st.dirtySet = {};
    Object.keys(set).forEach(function (i) { push(set[i], +i); });
  }

  /* ---------- the photos (kept on this device) ---------- */
  var DB = "opsBoardPhotos";
  function idb() {
    return new Promise(function (res, rej) {
      if (!window.indexedDB) return rej(new Error("no indexedDB"));
      var rq = window.indexedDB.open(DB, 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore("p"); };
      rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { rej(rq.error); };
    });
  }
  function photoPut(key, data) { return idb().then(function (db) { return new Promise(function (res) { var t = db.transaction("p", "readwrite"); t.objectStore("p").put(data, key); t.oncomplete = function () { res(); }; t.onerror = function () { res(); }; }); }).catch(function () { /* the photo just will not be remembered */ }); }
  function photoDel(key) { return idb().then(function (db) { return new Promise(function (res) { var t = db.transaction("p", "readwrite"); t.objectStore("p").delete(key); t.oncomplete = function () { res(); }; t.onerror = function () { res(); }; }); }).catch(function () { /* the copy on this device is only a backup: the cloud copy is what counts */ }); }
  function photoGet(key) { return idb().then(function (db) { return new Promise(function (res) { var q = db.transaction("p").objectStore("p").get(key); q.onsuccess = function () { res(q.result || null); }; q.onerror = function () { res(null); }; }); }).catch(function () { return null; }); }
  function pkey(i) { return "photo:" + (st.key || "_") + ":" + (i === undefined ? st.cur : i); }

  /* ---------- the photos in the cloud (boardPhoto/<key>/b<n>) ----------
     The board is made before the shift and used during it, so the server deletes the photos when the shift ends
     (DAY 1900, NIGHT 0700 the next morning; until 3 Dec 2026 1800 / 0600). Same rule as lib/plot-photos.js. */
  function shiftEndMs(key) {
    var m = /^(\d{4}-\d{2}-\d{2})_(DAY|NIGHT)_[A-Za-z0-9]+$/.exec(String(key || "")); if (!m) return null;
    var late = m[1] >= "2026-12-04", t = Date.parse(m[1] + "T00:00:00+08:00"); if (isNaN(t)) return null;
    return t + (m[2] === "DAY" ? (late ? 19 : 18) : 24 + (late ? 7 : 6)) * 3600000;
  }
  function shiftEnded(key) { var e = shiftEndMs(key); return e !== null && Date.now() >= e; }
  // "this device has seen this shift's photos in the cloud": after that, a photo missing from the cloud was removed by someone
  function cloudSeen(key) { try { return !!window.localStorage.getItem("ops_plot_cloud:" + key); } catch (e) { return false; } }
  function markCloud(key) { try { window.localStorage.setItem("ops_plot_cloud:" + key, "1"); } catch (e) { /* storage blocked: an old photo may be offered to the cloud again, which is harmless */ } }
  function applyCloud(key, snap) {
    if (key !== st.key || snap === null) return;                 // offline or refused: keep this device's photos
    var first = !st.cloudDone; st.cloudDone = true;
    st.boards.forEach(function (b, i) {
      var c = snap["b" + (i + 1)], d = c && c.d;
      if (d) { if (b.photo !== d) { b.photo = d; photoPut(pkey(i), d); if (i === st.cur) showPhoto(); } return; }
      if (!b.photo || !isEdit()) return;                          // a view login keeps a photo it uploaded for itself
      if (first && !cloudSeen(key) && !shiftEnded(key)) { host.savePhoto(key, i + 1, b.photo).catch((window.opsQuiet ? window.opsQuiet : function () { return function () {}; })("An earlier photo could not be moved to the cloud")); return; }   // from before photos went to the cloud
      b.photo = null; photoDel(pkey(i)); if (i === st.cur) showPhoto();
    });
    markCloud(key); renderTabs();
  }

  function showPhoto() {
    var img = $("photo"), b = B();
    if (!b.photo) { $("stage").hidden = true; $("empty").hidden = false; img.removeAttribute("src"); renderLabels(); return; }
    var mine = st.cur;
    img.onload = function () {
      if (mine !== st.cur) return;
      $("stage").hidden = false; $("empty").hidden = true;
      var asp = img.naturalWidth / img.naturalHeight;
      if (b.aspect && Math.abs(b.aspect - asp) / b.aspect > 0.04) note("This photo has a different shape from the one the names were placed on. Check every name.", true);
      if (!b.aspect) b.aspect = asp;
      fitView(); renderLabels();
    };
    img.src = b.photo;
  }
  function downscale(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        var s = Math.min(1, 1600 / im.naturalWidth), c = document.createElement("canvas");
        c.width = Math.round(im.naturalWidth * s); c.height = Math.round(im.naturalHeight * s);
        c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL("image/jpeg", 0.8));
      };
      im.onerror = function () { URL.revokeObjectURL(url); rej(new Error("Could not read that picture")); };
      im.src = url;
    });
  }

  /* ---------- boards and switching date / shift / group ---------- */
  function selectBoard(i) {
    var from = st.cur;
    resetZoom(); st.cur = i; st.sel = null; st.armed = null; $("armedNote").hidden = true; $("stage").classList.remove("placing"); $("sizeRange").value = B().size; note(""); showPhoto();
    // the next board slides in from the side you moved to (smooth tabs, picked from the preview 6 Dec 2026)
    var stg = $("stage"), calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (stg && stg.animate && !calm && from !== i && from != null) stg.animate([{ opacity: 0, transform: "translateX(" + (i > from ? 18 : -18) + "px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
  }

  function openKey(list) {
    var key = keyOf(list);
    if (key === st.key && st.list) { st.list = list; return; }
    flush();
    st.list = list; st.key = key; st.boards = []; for (var i = 0; i < MAX_BOARDS; i++) st.boards.push(blank());
    st.hist = [[], [], [], [], []]; resetZoom();
    st.cur = 0; st.sel = null; st.armed = null; $("sizeRange").value = 1.7;
    showPhoto(); note("");
    if (st.unwatch) { st.unwatch(); st.unwatch = null; }
    st.cloudDone = false;
    Promise.all(st.boards.map(function (b, i) { return photoGet(pkey(i)).then(function (d) { if (key === st.key && d && !b.photo) { b.photo = d; if (i === st.cur) showPhoto(); else renderTabs(); } }); }))
      .then(function () { if (key === st.key && key && host.watchPhotos) st.unwatch = host.watchPhotos(key, function (snap) { applyCloud(key, snap); }); });
    if (key) host.loadPlot(key).then(function (p) {
      if (key !== st.key || !p) return;
      st.boards.forEach(function (b, i) {
        var o = p["b" + (i + 1)]; if (!o) return;
        b.labels = (o.labels || []).map(function (l) { return { id: st.seq++, n: l.n, c: l.c || "tech", a: !!l.a, x: l.x, y: l.y, s: +l.s || 1 }; });
        b.size = o.size || 1.7; b.aspect = o.aspect || b.aspect;
      });
      $("sizeRange").value = B().size; renderLabels(); relayout();
    }, function () { /* the host already shows why */ });
  }
  function refreshList() { var l = readList(); st.list = l || st.list; renderInfo(); renderToggles(); if (l) openKey(l); else { renderChips(); } }

  /* ---------- drag and tap ---------- */
  /* ---------- bin: drag a name onto it to delete it (Wilsent, 5 Dec 2026). Shown only while dragging, edit logins only.
     A name taken off the photo goes back to where it was first, so Undo brings it back in its old place. ---------- */
  function binShow(on) { var b = $("bin"); if (!b) return; b.hidden = !(on && isEdit()); if (!on) b.classList.remove("hot"); }
  function overBin(x, y) { var b = $("bin"); if (!b || b.hidden) return false; var r = b.getBoundingClientRect(); return x >= r.left - 12 && x <= r.right + 12 && y >= r.top - 12 && y <= r.bottom + 12; }
  function binHover(x, y) { var b = $("bin"); if (b) b.classList.toggle("hot", overBin(x, y)); }

  function arm(name, kind) { st.armed = name ? { n: name, k: kind } : null; var a = $("armedNote"); a.hidden = !name; if (name) { a.innerHTML = ""; a.appendChild(document.createTextNode("Tap the photo to place " + name + ". ")); var b = document.createElement("button"); b.textContent = "cancel"; b.onclick = function () { arm(null); renderChips(); }; a.appendChild(b); } $("stage").classList.toggle("placing", !!name); if (!name) moveHint(); renderChips(); }

  $("chips").addEventListener("pointerdown", function (e) {
    var c = e.target.closest && e.target.closest(".bd-chip"); if (!c || !isEdit()) return;
    var n = c.dataset.n, k = c.dataset.k, x0 = e.clientX, y0 = e.clientY, ghost = null, touch = e.pointerType === "touch";
    var dy = touch ? GHOST_DY : 0, gx = x0, gy = y0 - dy;
    function move(ev) {
      var mx = ev.clientX - x0, my = ev.clientY - y0;
      if (!ghost) {
        var go = touch ? (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) : Math.hypot(mx, my) > 6;   // by touch a sideways swipe scrolls the strip instead
        if (!go) return;
        ghost = document.createElement("div"); ghost.className = "bd-ghost"; ghost.textContent = n; document.body.appendChild(ghost); binShow(true);
      }
      gx = ev.clientX; gy = ev.clientY - dy; ghost.style.left = gx + "px"; ghost.style.top = gy + "px"; binHover(ev.clientX, ev.clientY);
      if (touch) ev.preventDefault();
    }
    function up(ev) {
      document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", cancel);
      if (ghost) { ghost.remove(); var binned = overBin(ev.clientX, ev.clientY); binShow(false); if (binned) return; var pt = stagePoint(gx, gy); if (pt) { arm(null); addLabel(n, k, pt); } return; }
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 10) arm(st.armed && st.armed.n === n ? null : n, k);   // a tap: pick this name, then tap the photo
    }
    function cancel() { document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", cancel); if (ghost) ghost.remove(); binShow(false); }
    document.addEventListener("pointermove", move); document.addEventListener("pointerup", up); document.addEventListener("pointercancel", cancel);
  });

  $("stage").addEventListener("click", function (e) {
    if (panned) { panned = false; return; }
    if (e.target.closest && e.target.closest(".bd-label")) return;
    if (st.armed && isEdit()) { var pt = stagePoint(e.clientX, e.clientY); if (pt) { var a = st.armed; arm(null); addLabel(a.n, a.k, pt); } return; }
    if (st.sel) { st.sel = null; renderLabels(); }
  });

  $("labels").addEventListener("pointerdown", function (e) {
    var el = e.target.closest && e.target.closest(".bd-label"); if (!el) return;
    var l = byId(el.dataset.id); if (!l) return;
    st.sel = l.id; $("delBtn").disabled = !isEdit(); $("arrBtn").disabled = !isEdit(); $("smallBtn").hidden = $("bigBtn").hidden = !isEdit(); $("view").classList.toggle("has-sel", isEdit()); moveHint();
    Array.prototype.forEach.call($("labels").children, function (x) { x.classList.toggle("sel", x === el); });
    if (!isEdit()) return;
    e.preventDefault();
    var moved = false, sx = e.clientX, sy = e.clientY, lx = l.x, ly = l.y, before = JSON.stringify(B().labels);
    function move(ev) {
      var r = $("stage").getBoundingClientRect(); if (!moved) binShow(true); moved = true;
      l.x = Math.max(0, Math.min(100, Math.round((lx + (ev.clientX - sx) / r.width * 100) * 10) / 10));
      l.y = Math.max(0, Math.min(100, Math.round((ly + (ev.clientY - sy) / r.height * 100) * 10) / 10));
      el.style.left = l.x + "%"; el.style.top = l.y + "%"; binHover(ev.clientX, ev.clientY);
    }
    function up(ev) {
      document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up);
      var binned = moved && ev && overBin(ev.clientX, ev.clientY); binShow(false);
      if (binned) { l.x = lx; l.y = ly; delLabel(l.id); return; }
      if (moved) { var h = st.hist[st.cur]; h.push(before); if (h.length > 40) h.shift(); $("undoBtn").disabled = false; changed(); }
    }
    document.addEventListener("pointermove", move); document.addEventListener("pointerup", up);
  });

  document.addEventListener("keydown", function (e) {
    if ((e.key === "Delete" || e.key === "Backspace") && st.sel && isEdit() && !/INPUT|TEXTAREA/.test((e.target && e.target.tagName) || "")) { e.preventDefault(); delLabel(st.sel); }
    if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z") && !/INPUT|TEXTAREA/.test((e.target && e.target.tagName) || "")) { e.preventDefault(); undo(); }
    if (e.key === "Escape" && st.armed) arm(null);
  });

  /* ---------- zoom and pan of the photo (pinch on a phone, Ctrl+wheel or the buttons on a PC) ---------- */
  var panned = false;
  function clampZoom() {
    var v = $("view"), w = v.clientWidth, h = v.clientHeight;
    z.s = Math.max(1, Math.min(5, z.s));
    if (z.s <= 1.001) { z.s = 1; z.x = 0; z.y = 0; return; }
    z.x = Math.min(0, Math.max(w - w * z.s, z.x)); z.y = Math.min(0, Math.max(h - h * z.s, z.y));
  }
  function applyZoom() { $("zoomer").style.transform = z.s === 1 ? "" : "translate(" + z.x + "px," + z.y + "px) scale(" + z.s + ")"; $("view").classList.toggle("zoomed", z.s > 1.001); }
  function fitView() { var h = $("stage").offsetHeight; $("view").style.height = h ? h + "px" : ""; clampZoom(); applyZoom(); }
  function resetZoom() { z.s = 1; z.x = 0; z.y = 0; applyZoom(); }
  function zoomAt(px, py, ns) {
    ns = Math.max(1, Math.min(5, ns));
    var u = (px - z.x) / z.s, w = (py - z.y) / z.s;      // the photo point under (px, py) stays under it
    z.s = ns; z.x = px - u * ns; z.y = py - w * ns; clampZoom(); applyZoom();
  }
  function zoomBy(f) { var v = $("view"); zoomAt(v.clientWidth / 2, v.clientHeight / 2, z.s * f); }
  var ptrs = {}, pan0 = null, pin0 = null;
  function twoPtrs() { var ids = Object.keys(ptrs); return ids.length >= 2 ? [ptrs[ids[0]], ptrs[ids[1]]] : null; }
  $("view").addEventListener("pointerdown", function (e) {
    if (e.target.closest && e.target.closest(".bd-label")) return;
    ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
    var two = twoPtrs();
    if (two) {
      var r0 = $("view").getBoundingClientRect(), cx0 = (two[0].x + two[1].x) / 2 - r0.left, cy0 = (two[0].y + two[1].y) / 2 - r0.top;
      pin0 = { d: Math.hypot(two[0].x - two[1].x, two[0].y - two[1].y) || 1, s: z.s, u: (cx0 - z.x) / z.s, w: (cy0 - z.y) / z.s };
      // a name is selected: two fingers resize that name instead of zooming the photo (Wilsent, 5 Dec 2026)
      var pl = isEdit() && st.sel ? byId(st.sel) : null;
      if (pl) pin0.label = { l: pl, s0: pl.s || 1, before: pan0 && pan0.drag ? pan0.drag.before : JSON.stringify(B().labels) };
      pan0 = null;
    }
    else {
      pan0 = { x: e.clientX, y: e.clientY, zx: z.x, zy: z.y, moved: false }; panned = false;
      var sl = isEdit() && st.sel ? byId(st.sel) : null;
      if (sl) pan0.drag = { l: sl, lx: sl.x, ly: sl.y, before: JSON.stringify(B().labels) };
    }
  });
  document.addEventListener("pointermove", function (e) {
    if (!ptrs[e.pointerId]) return;
    ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
    var two = twoPtrs(), r = $("view").getBoundingClientRect();
    if (pin0 && two && pin0.label) {
      var dd = Math.hypot(two[0].x - two[1].x, two[0].y - two[1].y), pl2 = pin0.label.l;
      pl2.s = Math.round(Math.min(2.5, Math.max(0.5, pin0.label.s0 * dd / pin0.d)) * 100) / 100; pin0.label.changed = true; panned = true;
      var pe = $("labels").querySelector('[data-id="' + pl2.id + '"]'); if (pe) paintLabel(pl2, pe);
    } else if (pin0 && two) {
      var d = Math.hypot(two[0].x - two[1].x, two[0].y - two[1].y);
      var ns = Math.max(1, Math.min(5, pin0.s * d / pin0.d));      // two fingers: zoom, and the photo follows the fingers' centre
      z.s = ns; z.x = (two[0].x + two[1].x) / 2 - r.left - pin0.u * ns; z.y = (two[0].y + two[1].y) / 2 - r.top - pin0.w * ns; clampZoom(); applyZoom(); panned = true;
    } else if (pan0 && pan0.drag) {
      var sr = $("stage").getBoundingClientRect(), ddx = e.clientX - pan0.x, ddy = e.clientY - pan0.y;
      if (!pan0.moved && Math.hypot(ddx, ddy) < 6) return;
      if (!pan0.moved) binShow(true);
      pan0.moved = true; panned = true; var dl = pan0.drag.l; binHover(e.clientX, e.clientY);
      dl.x = Math.max(0, Math.min(100, Math.round((pan0.drag.lx + ddx / sr.width * 100) * 10) / 10));
      dl.y = Math.max(0, Math.min(100, Math.round((pan0.drag.ly + ddy / sr.height * 100) * 10) / 10));
      var de = $("labels").querySelector('[data-id="' + dl.id + '"]'); if (de) { de.style.left = dl.x + "%"; de.style.top = dl.y + "%"; }
    } else if (pan0 && z.s > 1.001) {
      var dx = e.clientX - pan0.x, dy = e.clientY - pan0.y;
      if (!pan0.moved && Math.hypot(dx, dy) < 8) return;
      pan0.moved = true; panned = true; z.x = pan0.zx + dx; z.y = pan0.zy + dy; clampZoom(); applyZoom();
    }
  });
  var lastTap = null;      // double tap on the photo: zoom in there; double tap again: back to the whole photo
  function doubleTap(e) {
    if (e.type !== "pointerup" || !pan0 || pan0.moved || st.armed || Object.keys(ptrs).length > 1) { lastTap = null; return; }
    var t = Date.now();
    if (lastTap && t - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
      var r = $("view").getBoundingClientRect();
      if (z.s > 1.05) resetZoom(); else zoomAt(e.clientX - r.left, e.clientY - r.top, 2.5);
      panned = true; lastTap = null; return;   // panned: the click that follows does not unselect a name
    }
    lastTap = { t: t, x: e.clientX, y: e.clientY };
  }
  function endPtr(e) {
    if (ptrs[e.pointerId]) doubleTap(e);
    if (pan0 && pan0.drag && pan0.moved) {
      var binned = e.type === "pointerup" && overBin(e.clientX, e.clientY), dg = pan0.drag; binShow(false);
      if (binned) { dg.l.x = dg.lx; dg.l.y = dg.ly; delLabel(dg.l.id); pan0.drag = null; }
      else if (e.type === "pointerup") { var h = st.hist[st.cur]; h.push(dg.before); if (h.length > 40) h.shift(); $("undoBtn").disabled = false; changed(); }
    }
    delete ptrs[e.pointerId]; var n = Object.keys(ptrs).length;
    if (n < 2 && pin0 && pin0.label && pin0.label.changed) { var hh = st.hist[st.cur]; hh.push(pin0.label.before); if (hh.length > 40) hh.shift(); $("undoBtn").disabled = false; changed(); }
    if (n < 2) pin0 = null; if (!n) pan0 = null;
  }
  document.addEventListener("pointerup", endPtr); document.addEventListener("pointercancel", endPtr);
  $("view").addEventListener("wheel", function (e) { if (!e.ctrlKey) return; e.preventDefault(); var r = $("view").getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, z.s * (e.deltaY < 0 ? 1.2 : 1 / 1.2)); }, { passive: false });
  $("zoomIn").addEventListener("click", function () { zoomBy(1.4); });
  $("zoomOut").addEventListener("click", function () { zoomBy(1 / 1.4); });
  $("zoomFit").addEventListener("click", resetZoom);

  /* ---------- buttons ---------- */
  $("photoInput").addEventListener("change", function () {
    var f = this.files && this.files[0]; this.value = ""; if (!f) return;
    var i = st.cur, key = st.key;
    downscale(f).then(function (d) {
      var b = st.boards[i]; b.photo = d; b.aspect = 0; photoPut(pkey(i), d);
      if (key === st.key && i === st.cur) { note(""); showPhoto(); } else renderTabs();
      if (!isEdit()) { note("View login: this photo stays on this device only."); return; }
      note("Saving the photo for everyone…");
      host.savePhoto(key, i + 1, d).then(function () {
        markCloud(key);
        if (key === st.key) note(shiftEnded(key) ? "This shift has ended: the photo is removed from the cloud within 5 minutes." : "Photo saved for everyone on Board " + (i + 1) + ". It is removed when the shift ends.");
      }, function (e) {
        var why = (e && (e.code || e.message)) || e;
        if (key === st.key) note("Photo kept on this device only (" + why + "). Others will not see it.", true);
        if (window.opsReportError) window.opsReportError("Plot Board photo not saved for everyone (" + key + ", board " + (i + 1) + "): " + why, "notice");   // to Self-check
      });
    }, function (e) { note(e.message, true); });
  });
  $("rmPhotoBtn").addEventListener("click", function () {
    var b = B(); if (!b.photo) return;
    if (!window.confirm("Remove the photo from Board " + (st.cur + 1) + (isEdit() ? " for everyone" : "") + "? The names stay saved.")) return;
    var i = st.cur, key = st.key;
    b.photo = null; photoDel(pkey()); showPhoto();
    if (isEdit()) host.savePhoto(key, i + 1, null).catch(function (e) {
      var why = (e && (e.code || e.message)) || e;
      if (key === st.key) note("Could not remove it from the cloud (" + why + ").", true);
      if (window.opsReportError) window.opsReportError("Plot Board photo could not be removed (" + key + ", board " + (i + 1) + "): " + why, "notice");
    });
  });
  $("refreshBtn").addEventListener("click", refreshList);
  $("undoBtn").addEventListener("click", undo);
  $("delBtn").addEventListener("click", function () { if (st.sel) delLabel(st.sel); });
  $("arrBtn").addEventListener("click", function () { var l = st.sel && byId(st.sel); if (l && isEdit()) { snap(); l.a = !l.a; changed(); renderLabels(); } });
  $("clearBtn").addEventListener("click", function () { var b = B(); if (!isEdit() || !b.labels.length) return; if (window.confirm("Remove all names from Board " + (st.cur + 1) + "?")) { snap(); b.labels = []; st.sel = null; changed(); renderLabels(); } });
  // one name bigger or smaller (Wilsent, 5 Dec 2026): A- / A+ change only the selected name, from half to 2.5 times the board size
  function sizeSel(f) {
    var l = isEdit() && st.sel ? byId(st.sel) : null; if (!l) return;
    var s = Math.round(Math.min(2.5, Math.max(0.5, (l.s || 1) * f)) * 100) / 100; if (s === (l.s || 1)) return;
    snap(); l.s = s; changed(); renderLabels();
  }
  $("smallBtn").addEventListener("click", function () { sizeSel(1 / 1.15); });
  $("bigBtn").addEventListener("click", function () { sizeSel(1.15); });
  $("sizeRange").addEventListener("input", function () { B().size = parseFloat(this.value) || 1.7; relayout(); changed(); });
  window.addEventListener("resize", relayout);
  window.addEventListener("storage", function (e) { if (e.key === LIST_KEY) refreshList(); });
  window.addEventListener("pagehide", flush);

  /* ---------- the finished pictures ---------- */
  function drawCanvas(img, b) {
    var W = img.naturalWidth, H = img.naturalHeight, c = document.createElement("canvas");
    c.width = W; c.height = H;
    var g = c.getContext("2d"); g.drawImage(img, 0, 0, W, H);
    var base = W * b.size / 100; g.textAlign = "center"; g.textBaseline = "middle";
    b.labels.forEach(function (l) {
      var fs = base * (l.s || 1); g.font = "700 " + fs + "px Arial, Helvetica, sans-serif";
      var w = g.measureText(l.n).width + fs * 1.1, h = fs * 1.35, x = l.x / 100 * W - w / 2, y = l.y / 100 * H - h / 2, r = h / 2, col = colourOf(l);
      g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
      g.fillStyle = col === "arr" ? "#1D4ED8" : col === "cert" ? "#15803D" : "#fff"; g.fill();
      g.fillStyle = col === "tech" ? "#111" : "#fff"; g.fillText(l.n, x + w / 2, y + h / 2 + fs * 0.04);
    });
    return c;
  }
  function loadImg(src) { return new Promise(function (res, rej) { var im = new Image(); im.onload = function () { res(im); }; im.onerror = function () { rej(new Error("Could not read a board photo")); }; im.src = src; }); }
  function fileOf(i) {
    var b = st.boards[i];
    if (!b.photo) return Promise.reject(new Error("Board " + (i + 1) + " has no photo. Upload one first."));
    return loadImg(b.photo).then(function (im) {
      return new Promise(function (res, rej) {
        drawCanvas(im, b).toBlob(function (bl) { bl ? res(new File([bl], "board" + (i + 1) + "-" + (st.key || "plot") + ".png", { type: "image/png" })) : rej(new Error("Could not make the picture")); }, "image/png");
      });
    });
  }
  function allFiles() {
    var idx = []; st.boards.forEach(function (b, i) { if (b.photo) idx.push(i); });
    if (!idx.length) return Promise.reject(new Error("No board has a photo yet."));
    return Promise.all(idx.map(fileOf));
  }
  function download(f) { var a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000); }
  function downloadAll(files) { files.forEach(function (f, i) { setTimeout(function () { download(f); }, i * 350); }); }
  function shareText() { return "BOARD " + (st.list ? fmtDate(st.list.date) + " " + st.list.shift : ""); }
  function done(id, label) { if (window.opsDone) window.opsDone($(id), label); }   // green tick + small burst (shared menu script)
  function share(files, btnId) {
    if (navigator.canShare && navigator.canShare({ files: files })) return navigator.share({ files: files, text: shareText() }).then(function () { if (btnId) done(btnId, "✓ SHARED"); }, function (e) { if (e && e.name !== "AbortError") note("Share failed, use Download.", true); });
    downloadAll(files); note("Sharing is not available here. The picture" + (files.length > 1 ? "s were" : " was") + " downloaded: attach " + (files.length > 1 ? "them" : "it") + " in WhatsApp as a Document.");
  }
  function fail(e) { note(e.message, true); }
  // Drawing the picture from a board photo takes a moment on a phone, and used to give no sign at all: the button now
  // spins and is locked until the picture is ready, so a second tap cannot start it again (Wilsent, 5 Dec 2026).
  function busy(ev, p) { if (window.opsBusy) window.opsBusy(ev.currentTarget, p); return p; }
  $("dlBtn").addEventListener("click", function (ev) { busy(ev, fileOf(st.cur).then(function (f) { download(f); note("Picture downloaded. Attach it in WhatsApp as a Document."); }, fail)); });
  $("shareBtn").addEventListener("click", function (ev) { busy(ev, fileOf(st.cur).then(function (f) { return share([f], "shareBtn"); }, fail)); });
  $("dlAllBtn").addEventListener("click", function (ev) { busy(ev, allFiles().then(function (fs) { downloadAll(fs); note(fs.length + " picture(s) downloaded. Attach them in WhatsApp as Documents."); }, fail)); });
  $("shareAllBtn").addEventListener("click", function (ev) { busy(ev, allFiles().then(function (fs) { return share(fs, "shareAllBtn"); }, fail)); });

  /* ---------- handover: the briefing text goes FIRST, then the board pictures (two shares, in that order) ---------- */
  function briefText() { var l = readList() || st.list; return (l && l.brief) || ""; }
  function hoNote(id, msg, done) { var n = $(id); n.textContent = msg; n.className = "bd-ho-note" + (done ? " done" : ""); }
  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t);
    return new Promise(function (res, rej) { var ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta); ta.select(); var ok = false; try { ok = document.execCommand("copy"); } catch (e) { /* copying is not allowed here: the old way is tried, then sharing still works */ } ta.remove(); ok ? res() : rej(new Error("copy failed")); });
  }
  $("handoverBtn").addEventListener("click", function () {
    var t = briefText();
    $("handover").hidden = false; $("hoText").textContent = t || "(no briefing text yet)";
    hoNote("hoTextNote", t ? "" : "No briefing text yet: open the Roster page for this date and shift first.", false); hoNote("hoPicsNote", "", false);
    $("hoTextBtn").disabled = !t;
  });
  $("hoClose").addEventListener("click", function () { $("handover").hidden = true; });
  $("hoTextBtn").addEventListener("click", function () {
    var t = briefText(); if (!t) return;
    copyText(t).catch(function () { /* sharing may still work */ });          // copied as well, in case the share drops it
    if (navigator.share) {
      navigator.share({ text: t }).then(function () { hoNote("hoTextNote", "Sent. Now step 2.", true); done("hoTextBtn", "✓ SENT"); },
        function (e) { hoNote("hoTextNote", e && e.name === "AbortError" ? "Not sent." : "Could not share. The text is copied: paste it in WhatsApp.", false); });
    } else hoNote("hoTextNote", "Copied. Paste it in WhatsApp, then do step 2.", true);
  });
  $("hoPicsBtn").addEventListener("click", function (ev) {
    busy(ev, allFiles().then(function (files) {
      if (navigator.canShare && navigator.canShare({ files: files })) {
        return navigator.share({ files: files }).then(function () { hoNote("hoPicsNote", "Sent " + files.length + " picture(s).", true); done("hoPicsBtn", "✓ SENT"); },
          function (e) { hoNote("hoPicsNote", e && e.name === "AbortError" ? "Not sent." : "Share failed. Use Download all.", false); });
      }
      downloadAll(files); hoNote("hoPicsNote", files.length + " picture(s) downloaded: attach them in WhatsApp as Documents.", true);
    }, function (e) { hoNote("hoPicsNote", e.message, false); }));
  });

  /* ---------- phone: More and Full screen ---------- */
  $("moreBtn").addEventListener("click", function () { var t = document.querySelector(".bd-tools"), on = !t.classList.contains("more-open"); t.classList.toggle("more-open", on); this.setAttribute("aria-expanded", on ? "true" : "false"); this.innerHTML = on ? "&#215; Less" : "&#8943; More"; });
  function setFs(on) {
    document.body.classList.toggle("bd-fs", on); $("fsBar").hidden = !on;
    var de = document.documentElement;
    try {
      if (on && de.requestFullscreen && !document.fullscreenElement) de.requestFullscreen().catch(function () { /* not allowed here: the page view is enough */ });
      if (!on && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () { /* leaving full screen can be refused: the page works either way */ });
    } catch (e) { /* older browsers */ }
    setTimeout(relayout, 60);
  }
  $("fsBtn").addEventListener("click", function () { setFs(true); });
  $("fsExit").addEventListener("click", function () { setFs(false); });
  $("fsUndo").addEventListener("click", undo);
  $("fsShare").addEventListener("click", function () { $("shareBtn").click(); });
  document.addEventListener("fullscreenchange", function () { if (!document.fullscreenElement && document.body.classList.contains("bd-fs")) setFs(false); });

  /* ---------- start ---------- */
  loadShow();
  if (!isEdit()) { $("clearBtn").hidden = true; $("delBtn").hidden = true; $("arrBtn").hidden = true; $("undoBtn").hidden = true; $("fsUndo").hidden = true; $("arrChk").parentNode.hidden = true; $("sizeRange").disabled = true; }
  var first = readList(); st.list = first;
  renderInfo(); renderToggles(); renderChips(); renderTabs();
  if (first) openKey(first);
  if (!isEdit()) note("View login: you can look at the boards, download them and share them. Names can only be placed by an edit login.");

  /* ---------- phone: the names strip sits right above the photo (it still sticks to the top while scrolling), so a
     name is dragged a short way (Wilsent, 5 Dec 2026). On a wider screen it stays the column on the left. ---------- */
  (function () {
    var side = document.querySelector(".bd-side"), home = side && side.parentNode, next = side && side.nextSibling;
    if (!side || !window.matchMedia) return;
    var mq = window.matchMedia("(max-width:800px)");
    function place() { if (mq.matches) $("view").parentNode.insertBefore(side, $("view")); else if (side.parentNode !== home) home.insertBefore(side, next); }
    place();
    if (mq.addEventListener) mq.addEventListener("change", place); else if (mq.addListener) mq.addListener(place);
  })();
})();
