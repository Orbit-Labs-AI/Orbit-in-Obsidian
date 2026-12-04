"use strict";
let listStyles = false;
function ensureKitStyles(target, layer) {
  const rt = require("./kit-styles-runtime");
  if (!listStyles) {
    listStyles = true;
    rt.registerKitLayer("lists", [() => require("../styles/windowed-list.css")]);
  }
  return rt.ensureKitStyles(target, layer);
}

const PAGE = 30;
const MARGIN = 600;
const nextCount = (drawn, total, page = PAGE) => Math.min(Math.max(0, total | 0), Math.max(0, drawn | 0) + page);

function sentinel(parent, { root = null, margin = MARGIN, more, label, anchor = null } = {}) {
  const doc = parent.ownerDocument, win = doc.defaultView;
  ensureKitStyles(doc, "lists");
  const el = doc.createElement("div"); el.className = "orbit-ui-sentinel"; el.hidden = true;
  const btn = doc.createElement("button"); btn.type = "button"; btn.className = "orbit-ui-sentinel-more";
  el.appendChild(btn);
  const place = () => {
    const ref = anchor?.parentNode === parent ? anchor : null;
    if (ref ? el.nextSibling !== ref : parent.lastElementChild !== el) parent.insertBefore(el, ref);
  };
  place();
  let left = 0, busy = false, gone = false, wanted = false, arming = 0;
  const grow = async () => {
    if (gone || left <= 0 || typeof more !== "function") return;
    if (busy) { wanted = true; return; }
    busy = true; wanted = false;
    try { await more(); } finally { busy = false; }
    if (wanted && !gone && left > 0) { wanted = false; await grow(); }
  };
  btn.addEventListener("click", e => { e.stopPropagation?.(); void grow(); });
  const observer = typeof win?.IntersectionObserver === "function"
    ? new win.IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) void grow(); }, { root, rootMargin: `0px 0px ${margin}px 0px` })
    : null;
  const watch = turn => { if (!gone && turn === arming && left) observer.observe(el); };
  return {
    el,
    update(count, { after = null } = {}) {
      if (gone) return;
      left = Math.max(0, count | 0);
      el.hidden = left === 0;
      btn.textContent = left && typeof label === "function" ? String(label(left)) : "";
      place();
      if (!observer) return;
      observer.unobserve(el);
      const turn = ++arming;
      if (!left) return;
      if (typeof after?.then === "function") Promise.resolve(after).then(() => watch(turn), () => watch(turn));
      else watch(turn);
    },
    disconnect() { gone = true; observer?.disconnect(); el.remove(); },
  };
}

module.exports = { PAGE, MARGIN, nextCount, sentinel };
