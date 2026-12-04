/* How to page: opens the topic named in the link (/help/#board) and filters topics as you type in the search box.
   The topics themselves are plain <details> blocks in index.html, so they open and close with no script at all. */
(function () {
  "use strict";
  var doc = document;
  var topics = Array.prototype.slice.call(doc.querySelectorAll("#hpTopics details"));

  function openFromHash() {
    var id = (window.location.hash || "").slice(1);
    var d = id && doc.getElementById(id);
    if (!d || d.tagName !== "DETAILS") return;
    d.open = true;
    if (d.scrollIntoView) d.scrollIntoView({ block: "start" });
  }

  function filter(q) {
    q = (q || "").trim().toLowerCase();
    var shown = 0;
    topics.forEach(function (d) {
      var hit = !q || d.textContent.toLowerCase().indexOf(q) !== -1;
      d.classList.toggle("hp-hidden", !hit);
      if (hit) shown++;
      d.open = !!q && hit;                          // while searching, open every match; clearing the box closes them again
    });
    // hide a group heading when none of its topics are left
    Array.prototype.forEach.call(doc.querySelectorAll("#hpTopics .hp-group"), function (h) {
      var el = h.nextElementSibling, any = false;
      while (el && el.tagName === "DETAILS") { if (!el.classList.contains("hp-hidden")) any = true; el = el.nextElementSibling; }
      h.classList.toggle("hp-hidden", !any);
    });
    var none = doc.getElementById("hpNone");
    if (none) none.hidden = shown > 0;
  }

  var box = doc.getElementById("hpSearch");
  if (box) box.addEventListener("input", function () { filter(box.value); });
  window.addEventListener("hashchange", openFromHash);
  openFromHash();
})();
