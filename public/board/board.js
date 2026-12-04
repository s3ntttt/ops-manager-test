/* Plot Board: put technician and certifier names on a photo of the movement board, then download or share the picture.
   Names come from the Roster page's Summary (it writes them to localStorage "ops_board_list"). The photo stays on this device
   (IndexedDB, per date/shift/group). Only the name positions are saved to the cloud, through window.BOARD_HOST. */
(function () {
  "use strict";
  var LIST_KEY = "ops_board_list", SHOW_KEY = "ops_board_show";
  var host = window.BOARD_HOST || { mode: "view", loadPlot: function () { return Promise.resolve(null); }, savePlot: function () { return Promise.resolve(); } };
  var $ = function (id) { return document.getElementById(id); };

  var st = { list: null, key: null, labels: [], size: 1.7, aspect: 0, sel: null, armed: null, seq: 1, dirty: null, show: {} };

  function isEdit() { return host.mode === "edit"; }
  function note(msg, bad) { var n = $("saveNote"); n.textContent = msg || ""; n.className = "bd-note" + (bad ? " bad" : ""); }
  function fmtDate(iso) { var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(iso || ""); if (!m) return iso || ""; return m[3] + " " + ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+m[2] - 1] + " " + m[1]; }

  /* ---------- the name list from the Roster page ---------- */
  function readList() { try { var o = JSON.parse(window.localStorage.getItem(LIST_KEY) || "null"); return o && o.groups ? o : null; } catch (e) { return null; } }
  function keyOf(l) { return l ? l.date + "_" + l.shift + "_" + l.group : null; }
  function loadShow() { try { st.show = JSON.parse(window.localStorage.getItem(SHOW_KEY) || "{}") || {}; } catch (e) { st.show = {}; } }
  function saveShow() { try { window.localStorage.setItem(SHOW_KEY, JSON.stringify(st.show)); } catch (e) { /* ignore */ } }
  function isShown(id) { return st.show[id] !== false; }

  function placedCount(n) { return st.labels.filter(function (l) { return l.n === n; }).length; }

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

  /* ---------- labels on the photo ---------- */
  function stageW() { return $("stage").clientWidth || 1; }
  function paintLabel(l, el) {
    el.style.left = l.x + "%"; el.style.top = l.y + "%";
    el.style.fontSize = (stageW() * st.size / 100) + "px";
    el.className = "bd-label " + (l.c || "tech") + (st.sel === l.id ? " sel" : "") + (isEdit() ? "" : " view");
  }
  function renderLabels() {
    var box = $("labels"); box.innerHTML = "";
    st.labels.forEach(function (l) {
      var el = document.createElement("div"); el.textContent = l.n; el.dataset.id = l.id; paintLabel(l, el); box.appendChild(el);
    });
    $("delBtn").disabled = !(isEdit() && st.sel);
    renderChips();
  }
  function relayout() { var els = $("labels").children; for (var i = 0; i < els.length; i++) { var l = byId(els[i].dataset.id); if (l) paintLabel(l, els[i]); } }
  function byId(id) { for (var i = 0; i < st.labels.length; i++) if (String(st.labels[i].id) === String(id)) return st.labels[i]; return null; }

  function stagePoint(cx, cy) {
    var r = $("stage").getBoundingClientRect();
    if (!r.width || cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return null;
    return { x: Math.round((cx - r.left) / r.width * 1000) / 10, y: Math.round((cy - r.top) / r.height * 1000) / 10 };
  }
  function addLabel(n, kind, pt) {
    var l = { id: st.seq++, n: n, c: kind, x: pt.x, y: pt.y };
    st.labels.push(l); st.sel = l.id; changed(); renderLabels();
  }
  function delLabel(id) { st.labels = st.labels.filter(function (l) { return String(l.id) !== String(id); }); if (String(st.sel) === String(id)) st.sel = null; changed(); renderLabels(); }

  /* ---------- saving (edit logins only; names only) ---------- */
  function payload() {
    return { labels: st.labels.map(function (l) { return { n: l.n, c: l.c, x: l.x, y: l.y }; }), size: st.size, aspect: st.aspect || 0, by: host.userName || "", savedAt: Date.now() };
  }
  function changed() {
    if (!isEdit()) return;
    if (!st.key) { note("Names are not saved: open the Roster page first so the date and shift are known.", true); return; }
    note("Saving...");
    clearTimeout(st.dirty);
    var key = st.key;
    st.dirty = setTimeout(function () { st.dirty = null; push(key); }, 600);
  }
  function push(key) {
    return Promise.resolve(host.savePlot(key, payload())).then(function () { if (key === st.key) note("Saved for " + fmtDate(st.list && st.list.date) + " " + (st.list ? st.list.shift : "") + "."); },
      function (e) { note("NOT saved (" + ((e && (e.code || e.message)) || e) + ").", true); });
  }
  function flush() { if (st.dirty) { clearTimeout(st.dirty); st.dirty = null; if (st.key) push(st.key); } }

  /* ---------- the photo (kept on this device) ---------- */
  var DB = "opsBoardPhotos";
  function idb() {
    return new Promise(function (res, rej) {
      if (!window.indexedDB) return rej(new Error("no indexedDB"));
      var rq = window.indexedDB.open(DB, 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore("p"); };
      rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { rej(rq.error); };
    });
  }
  function photoPut(key, data) { return idb().then(function (db) { return new Promise(function (res) { var t = db.transaction("p", "readwrite"); t.objectStore("p").put(data, key); t.oncomplete = function () { res(); }; t.onerror = function () { res(); }; }); }).catch(function () { /* photo just will not be remembered */ }); }
  function photoGet(key) { return idb().then(function (db) { return new Promise(function (res) { var q = db.transaction("p").objectStore("p").get(key); q.onsuccess = function () { res(q.result || null); }; q.onerror = function () { res(null); }; }); }).catch(function () { return null; }); }

  function showPhoto(dataUrl) {
    var img = $("photo");
    if (!dataUrl) { $("stage").hidden = true; $("empty").hidden = false; return; }
    img.onload = function () {
      $("stage").hidden = false; $("empty").hidden = true;
      st.photoAspect = img.naturalWidth / img.naturalHeight;
      if (st.aspect && Math.abs(st.aspect - st.photoAspect) / st.aspect > 0.04) note("This photo has a different shape from the one the names were placed on. Check every name.", true);
      if (!st.aspect) st.aspect = st.photoAspect;
      renderLabels();
    };
    img.src = dataUrl;
  }
  function downscale(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        var s = Math.min(1, 1800 / im.naturalWidth), c = document.createElement("canvas");
        c.width = Math.round(im.naturalWidth * s); c.height = Math.round(im.naturalHeight * s);
        c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL("image/jpeg", 0.9));
      };
      im.onerror = function () { URL.revokeObjectURL(url); rej(new Error("Could not read that picture")); };
      im.src = url;
    });
  }

  /* ---------- switching date / shift / group ---------- */
  function openKey(list) {
    var key = keyOf(list);
    if (key === st.key && st.list) { st.list = list; return; }
    flush();
    st.list = list; st.key = key; st.labels = []; st.sel = null; st.armed = null; st.aspect = 0; st.size = 1.7; $("sizeRange").value = 1.7;
    renderLabels(); showPhoto(null); note("");
    photoGet("photo:" + (key || "_")).then(function (d) { if (key === st.key) showPhoto(d); });
    if (key) host.loadPlot(key).then(function (p) {
      if (key !== st.key || !p) return;
      st.labels = (p.labels || []).map(function (l) { return { id: st.seq++, n: l.n, c: l.c || "tech", x: l.x, y: l.y }; });
      st.size = p.size || 1.7; st.aspect = p.aspect || st.aspect; $("sizeRange").value = st.size; renderLabels(); relayout();
    }, function () { /* the host already shows why */ });
  }
  function refreshList() { var l = readList(); st.list = l || st.list; renderInfo(); renderToggles(); if (l) openKey(l); else { renderChips(); } }

  /* ---------- drag and tap ---------- */
  function arm(name, kind) { st.armed = name ? { n: name, k: kind } : null; var a = $("armedNote"); a.hidden = !name; if (name) { a.innerHTML = ""; a.appendChild(document.createTextNode("Tap the photo to place " + name + ". ")); var b = document.createElement("button"); b.textContent = "cancel"; b.onclick = function () { arm(null); renderChips(); }; a.appendChild(b); } $("stage").classList.toggle("placing", !!name); renderChips(); }

  $("chips").addEventListener("pointerdown", function (e) {
    var c = e.target.closest && e.target.closest(".bd-chip"); if (!c || !isEdit()) return;
    var n = c.dataset.n, k = c.dataset.k, x0 = e.clientX, y0 = e.clientY, ghost = null, touch = e.pointerType === "touch";
    function move(ev) {
      if (touch) return;
      if (!ghost && Math.hypot(ev.clientX - x0, ev.clientY - y0) > 6) { ghost = document.createElement("div"); ghost.className = "bd-ghost"; ghost.textContent = n; document.body.appendChild(ghost); }
      if (ghost) { ghost.style.left = ev.clientX + "px"; ghost.style.top = ev.clientY + "px"; }
    }
    function up(ev) {
      document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", cancel);
      if (ghost) { ghost.remove(); var pt = stagePoint(ev.clientX, ev.clientY); if (pt) { arm(null); addLabel(n, k, pt); } return; }
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 10) arm(st.armed && st.armed.n === n ? null : n, k);   // a tap: pick this name, then tap the photo
    }
    function cancel() { document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", cancel); if (ghost) ghost.remove(); }
    document.addEventListener("pointermove", move); document.addEventListener("pointerup", up); document.addEventListener("pointercancel", cancel);
  });

  $("stage").addEventListener("click", function (e) {
    if (e.target.closest && e.target.closest(".bd-label")) return;
    if (st.armed && isEdit()) { var pt = stagePoint(e.clientX, e.clientY); if (pt) { var a = st.armed; arm(null); addLabel(a.n, a.k, pt); } return; }
    if (st.sel) { st.sel = null; renderLabels(); }
  });

  $("labels").addEventListener("pointerdown", function (e) {
    var el = e.target.closest && e.target.closest(".bd-label"); if (!el) return;
    var l = byId(el.dataset.id); if (!l) return;
    st.sel = l.id; $("delBtn").disabled = !isEdit();
    Array.prototype.forEach.call($("labels").children, function (x) { x.classList.toggle("sel", x === el); });
    if (!isEdit()) return;
    e.preventDefault();
    var moved = false;
    function move(ev) {
      var r = $("stage").getBoundingClientRect(); moved = true;
      l.x = Math.max(0, Math.min(100, Math.round((ev.clientX - r.left) / r.width * 1000) / 10));
      l.y = Math.max(0, Math.min(100, Math.round((ev.clientY - r.top) / r.height * 1000) / 10));
      el.style.left = l.x + "%"; el.style.top = l.y + "%";
    }
    function up() { document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); if (moved) changed(); }
    document.addEventListener("pointermove", move); document.addEventListener("pointerup", up);
  });

  document.addEventListener("keydown", function (e) {
    if ((e.key === "Delete" || e.key === "Backspace") && st.sel && isEdit() && !/INPUT|TEXTAREA/.test((e.target && e.target.tagName) || "")) { e.preventDefault(); delLabel(st.sel); }
    if (e.key === "Escape" && st.armed) arm(null);
  });

  /* ---------- buttons ---------- */
  $("photoInput").addEventListener("change", function () {
    var f = this.files && this.files[0]; this.value = ""; if (!f) return;
    downscale(f).then(function (d) { st.aspect = 0; photoPut("photo:" + (st.key || "_"), d); showPhoto(d); note(""); }, function (e) { note(e.message, true); });
  });
  $("refreshBtn").addEventListener("click", refreshList);
  $("delBtn").addEventListener("click", function () { if (st.sel) delLabel(st.sel); });
  $("clearBtn").addEventListener("click", function () { if (!isEdit() || !st.labels.length) return; if (window.confirm("Remove all names from this board?")) { st.labels = []; st.sel = null; changed(); renderLabels(); } });
  $("sizeRange").addEventListener("input", function () { st.size = parseFloat(this.value) || 1.7; relayout(); changed(); });
  window.addEventListener("resize", relayout);
  window.addEventListener("storage", function (e) { if (e.key === LIST_KEY) refreshList(); });
  window.addEventListener("pagehide", flush);

  /* ---------- the finished picture ---------- */
  function drawCanvas() {
    var img = $("photo"), W = img.naturalWidth, H = img.naturalHeight, c = document.createElement("canvas");
    c.width = W; c.height = H;
    var g = c.getContext("2d"); g.drawImage(img, 0, 0, W, H);
    var fs = W * st.size / 100; g.font = "700 " + fs + "px Arial, Helvetica, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    st.labels.forEach(function (l) {
      var w = g.measureText(l.n).width + fs * 1.1, h = fs * 1.35, x = l.x / 100 * W - w / 2, y = l.y / 100 * H - h / 2, r = h / 2;
      g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
      g.fillStyle = "#fff"; g.fill();
      if (l.c === "cert") { g.lineWidth = Math.max(2, fs * 0.1); g.strokeStyle = "#15803D"; g.stroke(); }
      g.fillStyle = "#111"; g.fillText(l.n, x + w / 2, y + h / 2 + fs * 0.04);
    });
    return c;
  }
  function toFile() {
    return new Promise(function (res, rej) {
      if ($("stage").hidden) return rej(new Error("Upload the board photo first."));
      drawCanvas().toBlob(function (b) { b ? res(new File([b], "board-" + (st.key || "plot") + ".png", { type: "image/png" })) : rej(new Error("Could not make the picture")); }, "image/png");
    });
  }
  function download(f) { var a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000); }
  $("dlBtn").addEventListener("click", function () { toFile().then(function (f) { download(f); note("Picture downloaded. Attach it in WhatsApp as a Document."); }, function (e) { note(e.message, true); }); });
  $("shareBtn").addEventListener("click", function () {
    toFile().then(function (f) {
      var text = "BOARD " + (st.list ? fmtDate(st.list.date) + " " + st.list.shift : "");
      if (navigator.canShare && navigator.canShare({ files: [f] })) return navigator.share({ files: [f], text: text }).catch(function (e) { if (e && e.name !== "AbortError") note("Share failed, use Download.", true); });
      download(f); note("Sharing is not available here. The picture was downloaded: attach it in WhatsApp as a Document.");
    }, function (e) { note(e.message, true); });
  });

  /* ---------- start ---------- */
  loadShow();
  if (!isEdit()) { $("clearBtn").hidden = true; $("delBtn").hidden = true; $("sizeRange").disabled = true; }
  var first = readList(); st.list = first;
  renderInfo(); renderToggles(); renderChips();
  if (first) openKey(first);
  if (!isEdit()) note("View login: you can look at the board, download it and share it. Names can only be placed by an edit login.");
})();
