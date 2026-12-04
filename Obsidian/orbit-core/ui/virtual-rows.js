"use strict";

const { frameScheduler, reportUncaught } = require("../runtime/frame");
const { placeRow, focusedWithin, refocus } = require("./keyed-list");

const VIRTUAL_ROWS_OVERSCAN_ROWS = 6;
const ROLES = new Set(["listitem", "option", "row", "treeitem", "article"]);
const isEl = v => Boolean(v) && typeof v === "object" && v.nodeType === 1;

function padTag(el) {
  const tag = String(el.tagName || "").toUpperCase();
  return tag === "UL" || tag === "OL" ? "li" : tag === "TABLE" || tag === "TBODY" || tag === "THEAD" || tag === "TFOOT" ? "tr" : "div";
}

function makePad(container, tag, h = 0) {
  const pad = container.ownerDocument.createElement(tag);
  pad.className = "orbit-ui-virtual-pad";
  pad.setAttribute("aria-hidden", "true");
  pad.style.flexShrink = "0";
  if (tag === "li") pad.style.listStyle = "none";
  pad.style.height = `${h}px`;
  return pad;
}

function virtualRows(container, { rowHeight, overscan = VIRTUAL_ROWS_OVERSCAN_ROWS, create, update = null, key: keyOf, sig: sigOf = null, root = null } = {}) {
  if (!isEl(container)) throw new TypeError("virtualRows needs a container element");
  const rowPx = Number(rowHeight);
  if (!Number.isFinite(rowPx) || rowPx <= 0) throw new TypeError("virtualRows needs a positive rowHeight in pixels");
  if (typeof create !== "function" || typeof keyOf !== "function") throw new TypeError("virtualRows needs key and create functions");
  const extra = Math.max(0, Math.floor(Number(overscan) || 0));
  const win = container.ownerDocument?.defaultView || null;
  const scroller = isEl(root) ? root : container;
  const sched = frameScheduler(win);
  const tag = padTag(container);
  const head = container.appendChild(makePad(container, tag));
  const tail = container.appendChild(makePad(container, tag));
  const drawn = new Map(), waiting = [];
  let items = [], keys = [], indexOf = new Map(), view = null, cancelRead = null, cancelWrite = null, scrollTarget = null, disposed = false;

  const report = err => reportUncaught(win, err);
  const sigItem = item => { if (typeof sigOf !== "function") return item; try { return String(sigOf(item)); } catch (err) { report(err); return {}; } };
  const setPad = (p, h) => { const v = `${Math.max(0, h)}px`; if (p.style.height !== v) p.style.height = v; };
  const setAttr = (n, k, v) => { if (n.getAttribute(k) !== v) n.setAttribute(k, v); };
  const schedule = () => { if (!disposed && !cancelRead) cancelRead = sched.read(measure); };

  function measure() {
    cancelRead = null;
    if (disposed) return;
    const sBox = scroller.getBoundingClientRect(), hBox = head.getBoundingClientRect();
    const scrollTop = scroller.scrollTop, height = scroller.clientHeight;
    const listTop = hBox.top - sBox.top - (scroller.clientTop || 0) + scrollTop;
    let scrollTo = null;
    if (scrollTarget !== null) {
      const idx = indexOf.get(scrollTarget);
      if (idx !== undefined) {
        const top = listTop + idx * rowPx, bot = top + rowPx;
        if (top < scrollTop) scrollTo = Math.max(0, top);
        else if (bot > scrollTop + height) scrollTo = Math.max(0, bot - height);
      }
    }
    view = { scrollTop, height, listTop, scrollTo };
    if (!cancelWrite) cancelWrite = sched.write(render);
  }

  function buildRow(item, key, index) {
    try {
      const n = create(item, { key, index });
      if (isEl(n)) { if (n.dataset && n.dataset.key !== key) n.dataset.key = key; return n; }
      report(new TypeError(`virtualRows create() returned no element for "${key}"`));
    } catch (err) { report(err); }
    return null;
  }

  function swapRow(row, fresh) {
    if (row.node.parentNode === container) { container.insertBefore(fresh, row.node); row.node.remove(); }
    row.node = fresh;
    row.listRole = ROLES.has(fresh.getAttribute("role"));
  }

  function rowAt(index, total) {
    const key = keys[index], item = items[index];
    let row = drawn.get(key);
    if (!row) {
      const node = buildRow(item, key, index);
      row = { node: node || makePad(container, tag, rowPx), placeholder: !node, item, sig: sigItem(item), listRole: false };
      row.listRole = !row.placeholder && ROLES.has(row.node.getAttribute("role"));
      drawn.set(key, row);
    } else if (row.item !== item) {
      const sig = sigItem(item);
      if (sig !== row.sig) {
        if (row.placeholder) {
          const n = buildRow(item, key, index);
          if (n) { swapRow(row, n); row.placeholder = false; }
        } else {
          try {
            const fresh = typeof update === "function" ? update(row.node, item, { key, index }) : create(item, { key, index });
            if (isEl(fresh) && fresh !== row.node) { if (fresh.dataset && fresh.dataset.key !== key) fresh.dataset.key = key; swapRow(row, fresh); }
          } catch (err) { report(err); }
        }
        row.sig = sig;
      }
      row.item = item;
    }
    if (row.listRole) { setAttr(row.node, "aria-posinset", String(index + 1)); setAttr(row.node, "aria-setsize", String(total)); }
    return row;
  }

  function render() {
    cancelWrite = null;
    if (disposed || !view) return;
    if (view.scrollTo !== null) { scroller.scrollTop = view.scrollTop = view.scrollTo; view.scrollTo = null; }
    const total = items.length, contentH = total * rowPx;
    let start = view.scrollTop - view.listTop;
    if (start >= contentH) start = Math.max(0, contentH - view.height);
    const first = Math.min(total, Math.max(0, Math.floor(start / rowPx) - extra));
    const last = Math.max(first, Math.min(total, Math.ceil((start + view.height) / rowPx) + extra));
    const held = focusedWithin(container);
    let pinnedKey = null;
    if (held) for (const [k, r] of drawn) if (r.node === held || r.node.contains(held)) { pinnedKey = k; break; }
    const pinnedIdx = pinnedKey === null ? -1 : (indexOf.get(pinnedKey) ?? -1);
    const above = pinnedIdx >= 0 && pinnedIdx < first, below = pinnedIdx >= last;
    for (const [k, r] of drawn) {
      const i = indexOf.get(k);
      if ((i !== undefined && i >= first && i < last) || ((above || below) && k === pinnedKey)) continue;
      r.node.remove(); drawn.delete(k);
    }
    const seq = [];
    if (above) seq.push(pinnedIdx);
    for (let i = first; i < last; i++) seq.push(i);
    if (below) seq.push(pinnedIdx);
    let prev = head;
    for (const i of seq) {
      const row = rowAt(i, total);
      if (prev.nextSibling !== row.node) placeRow(container, row.node, prev.nextSibling);
      prev = row.node;
    }
    setPad(head, (first - (above ? 1 : 0)) * rowPx);
    setPad(tail, (total - last - (below ? 1 : 0)) * rowPx);
    refocus(container, held);
    if (scrollTarget !== null) { const ok = drawn.has(scrollTarget); scrollTarget = null; for (const fn of waiting.splice(0)) fn(ok); }
  }

  scroller.addEventListener("scroll", schedule, { passive: true });
  const resizer = typeof win?.ResizeObserver === "function" ? new win.ResizeObserver(schedule) : null;
  resizer?.observe(scroller);

  return {
    set(next) {
      if (disposed) return;
      const ni = [], nk = [], nIdx = new Map();
      for (const item of next ?? []) {
        let k;
        try { k = String(keyOf(item)); } catch (err) { report(err); continue; }
        if (nIdx.has(k)) continue;
        nIdx.set(k, ni.length); ni.push(item); nk.push(k);
      }
      items = ni; keys = nk; indexOf = nIdx;
      schedule();
    },
    scrollToKey(key) {
      if (disposed || !indexOf.has(String(key))) return Promise.resolve(false);
      scrollTarget = String(key);
      return new Promise(resolve => { waiting.push(resolve); schedule(); });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelRead?.(); cancelWrite?.(); cancelRead = cancelWrite = null;
      scroller.removeEventListener("scroll", schedule);
      resizer?.disconnect();
      for (const r of drawn.values()) r.node.remove();
      drawn.clear(); head.remove(); tail.remove(); scrollTarget = null;
      for (const fn of waiting.splice(0)) fn(false);
    },
  };
}

module.exports = { VIRTUAL_ROWS_OVERSCAN_ROWS, virtualRows };
