"use strict";

const { frameScheduler, reportUncaught } = require("../runtime/frame");
const { placeRow, focusedWithin, refocus } = require("./keyed-list");

const VIRTUAL_ROWS_OVERSCAN_ROWS = 6;
const LIST_ITEM_ROLES = new Set(["listitem", "option", "row", "treeitem", "article"]);

function isElement(value) {
  return Boolean(value) && typeof value === "object" && value.nodeType === 1;
}

function padTagFor(container) {
  const tag = String(container.tagName || "").toUpperCase();
  if (tag === "UL" || tag === "OL") return "li";
  if (tag === "TABLE" || tag === "TBODY" || tag === "THEAD" || tag === "TFOOT") return "tr";
  return "div";
}

function makePad(container, tag) {
  const pad = container.ownerDocument.createElement(tag);
  pad.className = "orbit-ui-virtual-pad";
  pad.setAttribute("aria-hidden", "true");
  pad.style.flexShrink = "0";
  if (tag === "li") pad.style.listStyle = "none";
  pad.style.height = "0px";
  return pad;
}

function setPad(pad, heightPx) {
  const value = `${Math.max(0, heightPx)}px`;
  if (pad.style.height !== value) pad.style.height = value;
}

function setAttribute(node, name, value) {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}

function virtualRows(container, options = {}) {
  if (!isElement(container)) throw new TypeError("virtualRows needs a container element");
  const {
    rowHeight,
    overscan = VIRTUAL_ROWS_OVERSCAN_ROWS,
    create,
    update = null,
    key: keyOf,
    sig: sigOf = null,
    root = null,
  } = options;
  const rowHeightPx = Number(rowHeight);
  if (!Number.isFinite(rowHeightPx) || rowHeightPx <= 0) throw new TypeError("virtualRows needs a positive rowHeight in pixels");
  if (typeof create !== "function" || typeof keyOf !== "function") throw new TypeError("virtualRows needs key and create functions");
  const overscanRows = Math.max(0, Math.floor(Number(overscan) || 0));
  const win = container.ownerDocument?.defaultView || null;
  const scroller = isElement(root) ? root : container;
  const scheduler = frameScheduler(win);
  const padTag = padTagFor(container);
  const head = makePad(container, padTag);
  const tail = makePad(container, padTag);
  container.appendChild(head);
  container.appendChild(tail);
  const drawn = new Map();
  const waiting = [];
  let items = [];
  let keys = [];
  let indexOf = new Map();
  let view = null;
  let cancelRead = null;
  let cancelWrite = null;
  let scrollTarget = null;
  let disposed = false;

  const report = error => reportUncaught(win, error);
  const signatureOf = item => {
    if (typeof sigOf !== "function") return item;
    try {
      return String(sigOf(item));
    } catch (error) {
      report(error);
      return {};
    }
  };

  function schedule() {
    if (disposed || cancelRead) return;
    cancelRead = scheduler.read(measure);
  }

  function measure() {
    cancelRead = null;
    if (disposed) return;
    const scrollerBox = scroller.getBoundingClientRect();
    const headBox = head.getBoundingClientRect();
    const scrollTop = scroller.scrollTop;
    const height = scroller.clientHeight;
    const listTop = headBox.top - scrollerBox.top - (scroller.clientTop || 0) + scrollTop;
    view = { scrollTop, height, listTop, scrollTo: null };
    if (scrollTarget !== null) planScroll();
    if (!cancelWrite) cancelWrite = scheduler.write(render);
  }

  function planScroll() {
    const index = indexOf.get(scrollTarget);
    if (index === undefined) return;
    const rowTop = view.listTop + index * rowHeightPx;
    const rowBottom = rowTop + rowHeightPx;
    if (rowTop < view.scrollTop) view.scrollTo = Math.max(0, rowTop);
    else if (rowBottom > view.scrollTop + view.height) view.scrollTo = Math.max(0, rowBottom - view.height);
  }

  function placeholder() {
    const node = makePad(container, padTag);
    node.style.height = `${rowHeightPx}px`;
    return node;
  }

  function buildRow(item, key, index) {
    try {
      const node = create(item, { key, index });
      if (isElement(node)) {
        if (node.dataset && node.dataset.key !== key) node.dataset.key = key;
        return node;
      }
      report(new TypeError(`virtualRows create() returned no element for "${key}"`));
    } catch (error) {
      report(error);
    }
    return null;
  }

  function swapRow(row, fresh) {
    if (row.node.parentNode === container) {
      container.insertBefore(fresh, row.node);
      row.node.remove();
    }
    row.node = fresh;
    row.listRole = LIST_ITEM_ROLES.has(fresh.getAttribute("role"));
  }

  function refreshRow(row, item, key, index, sig) {
    if (row.placeholder) {
      const node = buildRow(item, key, index);
      if (node) {
        swapRow(row, node);
        row.placeholder = false;
      }
    } else {
      try {
        const fresh = typeof update === "function" ? update(row.node, item, { key, index }) : create(item, { key, index });
        if (isElement(fresh) && fresh !== row.node) {
          if (fresh.dataset && fresh.dataset.key !== key) fresh.dataset.key = key;
          swapRow(row, fresh);
        }
      } catch (error) {
        report(error);
      }
    }
    row.item = item;
    row.sig = sig;
  }

  function rowAt(index, total) {
    const key = keys[index];
    const item = items[index];
    let row = drawn.get(key);
    if (!row) {
      const node = buildRow(item, key, index);
      row = { node: node || placeholder(), placeholder: !node, item, sig: signatureOf(item), listRole: false };
      row.listRole = !row.placeholder && LIST_ITEM_ROLES.has(row.node.getAttribute("role"));
      drawn.set(key, row);
    } else if (row.item !== item) {
      const sig = signatureOf(item);
      if (sig !== row.sig) refreshRow(row, item, key, index, sig);
      else row.item = item;
    }
    if (row.listRole) {
      setAttribute(row.node, "aria-posinset", String(index + 1));
      setAttribute(row.node, "aria-setsize", String(total));
    }
    return row;
  }

  function settleScroll() {
    if (scrollTarget === null) return;
    const found = drawn.has(scrollTarget);
    scrollTarget = null;
    for (const resolve of waiting.splice(0)) resolve(found);
  }

  function render() {
    cancelWrite = null;
    if (disposed || !view) return;
    if (view.scrollTo !== null) {
      scroller.scrollTop = view.scrollTo;
      view.scrollTop = view.scrollTo;
      view.scrollTo = null;
    }
    const total = items.length;
    const contentHeight = total * rowHeightPx;
    let start = view.scrollTop - view.listTop;
    if (start >= contentHeight) start = Math.max(0, contentHeight - view.height);
    const end = start + view.height;
    const first = Math.min(total, Math.max(0, Math.floor(start / rowHeightPx) - overscanRows));
    const last = Math.max(first, Math.min(total, Math.ceil(end / rowHeightPx) + overscanRows));
    const held = focusedWithin(container);
    let pinnedKey = null;
    if (held) {
      for (const [key, row] of drawn) {
        if (row.node === held || row.node.contains(held)) {
          pinnedKey = key;
          break;
        }
      }
    }
    const pinnedIndex = pinnedKey === null ? -1 : (indexOf.get(pinnedKey) ?? -1);
    const pinnedAbove = pinnedIndex >= 0 && pinnedIndex < first;
    const pinnedBelow = pinnedIndex >= last;
    for (const [key, row] of drawn) {
      const index = indexOf.get(key);
      const inside = index !== undefined && index >= first && index < last;
      if (inside || ((pinnedAbove || pinnedBelow) && key === pinnedKey)) continue;
      row.node.remove();
      drawn.delete(key);
    }
    const sequence = [];
    if (pinnedAbove) sequence.push(pinnedIndex);
    for (let index = first; index < last; index += 1) sequence.push(index);
    if (pinnedBelow) sequence.push(pinnedIndex);
    let previous = head;
    for (const index of sequence) {
      const row = rowAt(index, total);
      const next = previous.nextSibling;
      if (next !== row.node) placeRow(container, row.node, next);
      previous = row.node;
    }
    setPad(head, (first - (pinnedAbove ? 1 : 0)) * rowHeightPx);
    setPad(tail, (total - last - (pinnedBelow ? 1 : 0)) * rowHeightPx);
    refocus(container, held);
    settleScroll();
  }

  function set(next) {
    if (disposed) return;
    const nextItems = [];
    const nextKeys = [];
    const nextIndex = new Map();
    for (const item of next ?? []) {
      let key = null;
      try {
        key = String(keyOf(item));
      } catch (error) {
        report(error);
        continue;
      }
      if (nextIndex.has(key)) continue;
      nextIndex.set(key, nextItems.length);
      nextItems.push(item);
      nextKeys.push(key);
    }
    items = nextItems;
    keys = nextKeys;
    indexOf = nextIndex;
    schedule();
  }

  function scrollToKey(key) {
    if (disposed) return Promise.resolve(false);
    const wanted = String(key);
    if (!indexOf.has(wanted)) return Promise.resolve(false);
    scrollTarget = wanted;
    return new Promise(resolve => {
      waiting.push(resolve);
      schedule();
    });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelRead?.();
    cancelRead = null;
    cancelWrite?.();
    cancelWrite = null;
    scroller.removeEventListener("scroll", schedule);
    resizer?.disconnect();
    for (const row of drawn.values()) row.node.remove();
    drawn.clear();
    head.remove();
    tail.remove();
    scrollTarget = null;
    for (const resolve of waiting.splice(0)) resolve(false);
  }

  scroller.addEventListener("scroll", schedule, { passive: true });
  const Resize = win?.ResizeObserver;
  const resizer = typeof Resize === "function" ? new Resize(() => schedule()) : null;
  resizer?.observe(scroller);

  return { set, scrollToKey, dispose };
}

module.exports = { VIRTUAL_ROWS_OVERSCAN_ROWS, virtualRows };
