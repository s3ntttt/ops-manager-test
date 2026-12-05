/* The motion every page shares (Wilsent, 5 Dec 2026).
   Until now the movement was only on the Roster page (public/js/08c-motion.js), so the KUL board, Plot Board and
   Self-check felt flat next to it. This file is loaded by all four and gives them the same two things:
     1. tap feedback: a ripple where you touch a button, card or tab
     2. cards that rise in as you scroll to them
   The Roster keeps its own page-specific motion (cards gliding to a new place, the tab bar, swipe between tabs,
   pull to refresh) in 08c-motion.js. Everything here is skipped when the phone or PC asks for reduced motion.
   The shapes and timings live in /shared/base.css. */
(function () {
  "use strict";
  var win = window, doc = document;
  if (!doc || !doc.addEventListener) return;
  var OK = !(win.matchMedia && win.matchMedia("(prefers-reduced-motion: reduce)").matches);
  if (!OK) return;

  // anything that behaves like a button on any of the pages
  var TAPPABLE = ".btn,.btn-primary,.btn-secondary,.bd-btn,.sc-btn,.card,.sc-card,.tab,.bd-tab,.bd-chip,#side-menu .side-item,.hp-show,#hpTopics summary";

  function ripple(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var host = t.closest(TAPPABLE);
    if (!host || host.disabled || host.hidden) return;
    if (host.querySelector && host.querySelector(".rip-wrap")) return;       // one at a time
    try { if (win.getComputedStyle(host).position === "static") host.style.position = "relative"; } catch (err) { return; }
    var r = host.getBoundingClientRect(), s = Math.max(r.width, r.height);
    if (!s || s > 1200) return;                                              // not on something page-sized
    var wrap = doc.createElement("span"); wrap.className = "rip-wrap";
    var d = doc.createElement("span"); d.className = "rip";
    d.style.width = d.style.height = s + "px";
    d.style.left = (e.clientX - r.left - s / 2) + "px";
    d.style.top = (e.clientY - r.top - s / 2) + "px";
    wrap.appendChild(d); host.appendChild(wrap);
    win.setTimeout(function () { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }, 550);
  }
  doc.addEventListener("pointerdown", ripple, { passive: true });

  // cards rise in as you scroll to them. Added by script only, so nothing is ever left invisible if this file fails.
  var REVEAL = ".sc-card, main > .card, .bd-stage-wrap, #hpTopics > details";
  function reveal() {
    if (typeof IntersectionObserver === "undefined" || !doc.querySelectorAll) return;
    var items = [].slice.call(doc.querySelectorAll(REVEAL)).filter(function (el) { return !el.classList.contains("rv"); });
    if (!items.length || items.length > 60) return;
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add("rv-seen"); io.unobserve(en.target); } });
    }, { threshold: 0.06 });
    items.forEach(function (el, i) { el.classList.add("rv"); el.style.transitionDelay = Math.min(i, 6) * 45 + "ms"; io.observe(el); });
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", reveal); else reveal();
  win.opsReveal = reveal;                                   // pages that build cards later can call this again
})();
