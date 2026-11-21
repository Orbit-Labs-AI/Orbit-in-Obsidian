"use strict";
// Windowed lists. A long list draws its first page of rows and adds the next page when the end of what is drawn comes
// near the viewport, so opening a pane or a tab never builds hundreds of rows at once. The caller owns the rows and the
// count of rows it has drawn; this module owns only the end marker:
//
//   const end = sentinel(listEl, { root: scrollEl, more: () => drawNextPage(), label: left => t("Show {count} more", { count: left }) });
//   end.update(total - drawn);   // after every draw: hides the marker when nothing is left, else keeps it last in the list
//   end.disconnect();            // when the list goes away
//
// `more` runs when the marker comes within `margin` pixels of the root's lower edge, and when its button is pressed
// (keyboard users, and hosts without IntersectionObserver, where the button is the only way). It runs once at a time; a
// promise it returns is awaited. After `more` the caller calls update() again, which re-arms the observer, so a page
// that still leaves the marker in view loads the next one. Nothing here reads layout or keeps a timer.
const { ensureKitStyles } = require("./kit-styles");

const PAGE = 30;
const MARGIN = 600;

// The number of rows to draw next: `drawn` plus one page, never above `total`.
function nextCount(drawn, total, page = PAGE) { return Math.min(Math.max(0, total | 0), Math.max(0, drawn | 0) + page); }

function sentinel(parent, { root = null, margin = MARGIN, more, label } = {}) {
  const doc = parent.ownerDocument, win = doc.defaultView;
  ensureKitStyles(doc, "lists");
  const el = doc.createElement("div"); el.className = "orbit-ui-sentinel"; el.hidden = true;
  const button = doc.createElement("button"); button.type = "button"; button.className = "orbit-ui-sentinel-more";
  el.appendChild(button); parent.appendChild(el);
  let left = 0, busy = false, gone = false;
  const grow = async () => {
    if (busy || gone || left <= 0 || typeof more !== "function") return;
    busy = true;
    try { await more(); } finally { busy = false; }
  };
  button.addEventListener("click", event => { event.stopPropagation?.(); void grow(); });
  const Observer = win?.IntersectionObserver;
  const observer = typeof Observer === "function"
    ? new Observer(entries => { if (entries.some(entry => entry.isIntersecting)) void grow(); }, { root, rootMargin: `0px 0px ${margin}px 0px` })
    : null;
  return {
    el,
    // Rows left to draw. Keeps the marker after the last row and observes it again, which reports its position anew.
    update(count) {
      if (gone) return;
      left = Math.max(0, count | 0);
      el.hidden = left === 0;
      button.textContent = left && typeof label === "function" ? String(label(left)) : "";
      if (parent.lastElementChild !== el) parent.appendChild(el);
      if (!observer) return;
      observer.unobserve(el);
      if (left) observer.observe(el);
    },
    disconnect() { gone = true; observer?.disconnect(); el.remove(); },
  };
}

module.exports = { PAGE, MARGIN, nextCount, sentinel };
