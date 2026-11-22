"use strict";
const { ensureKitStyles } = require("./kit-styles");

const PAGE = 30;
const MARGIN = 600;

function nextCount(drawn, total, page = PAGE) { return Math.min(Math.max(0, total | 0), Math.max(0, drawn | 0) + page); }

function sentinel(parent, { root = null, margin = MARGIN, more, label } = {}) {
  const doc = parent.ownerDocument, win = doc.defaultView;
  ensureKitStyles(doc, "lists");
  const el = doc.createElement("div"); el.className = "orbit-ui-sentinel"; el.hidden = true;
  const button = doc.createElement("button"); button.type = "button"; button.className = "orbit-ui-sentinel-more";
  el.appendChild(button); parent.appendChild(el);
  let left = 0, busy = false, gone = false, wanted = false, arming = 0;
  const grow = async () => {
    if (gone || left <= 0 || typeof more !== "function") return;
    if (busy) { wanted = true; return; }
    busy = true;
    wanted = false;
    try { await more(); } finally { busy = false; }
    if (wanted && !gone && left > 0) {
      wanted = false;
      await grow();
    }
  };
  button.addEventListener("click", event => { event.stopPropagation?.(); void grow(); });
  const Observer = win?.IntersectionObserver;
  const observer = typeof Observer === "function"
    ? new Observer(entries => { if (entries.some(entry => entry.isIntersecting)) void grow(); }, { root, rootMargin: `0px 0px ${margin}px 0px` })
    : null;
  const watch = turn => {
    if (gone || turn !== arming || !left) return;
    observer.observe(el);
  };
  return {
    el,
    update(count, { after = null } = {}) {
      if (gone) return;
      left = Math.max(0, count | 0);
      el.hidden = left === 0;
      button.textContent = left && typeof label === "function" ? String(label(left)) : "";
      if (parent.lastElementChild !== el) parent.appendChild(el);
      if (!observer) return;
      observer.unobserve(el);
      const turn = ++arming;
      if (!left) return;
      if (after && typeof after.then === "function") Promise.resolve(after).then(() => watch(turn), () => watch(turn));
      else watch(turn);
    },
    disconnect() { gone = true; observer?.disconnect(); el.remove(); },
  };
}

module.exports = { PAGE, MARGIN, nextCount, sentinel };
