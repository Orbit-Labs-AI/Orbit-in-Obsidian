"use strict";

const coreWidgets = require("../orbit-core/ui/ui-widgets");
const { el, rows: kitRows, row: kitRow, cell: kitCell } = require("../orbit-core/ui/ui-kit");
const { language } = require("../orbit-core/runtime/i18n");

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function dataTable(parent, { columns = [], rows = [], sticky = true, onRow, sort, onSort, decorate } = {}) {
  const doc = parent?.doc || parent?.ownerDocument || globalThis.activeDocument || globalThis.document;
  const tracks = columns.map((column, index) => (typeof column.width === "number" ? `${column.width}px` : column.width) || (index ? "minmax(52px, 1fr)" : "minmax(0, 1.6fr)"));
  const list = kitRows(parent, { cols: tracks.join(" ") });
  list.classList.add("orbit-ui-table", "orbit-ui-data-table", "mod-compact");
  list.classList.toggle("mod-static", !sticky);
  list.setAttribute("role", "table");
  const head = el(list, "div", "orbit-ui-thead");
  head.setAttribute("role", "row");
  let data = [];
  let order = sort?.id !== undefined ? { id: sort.id, dir: /^asc/.test(sort.dir) ? "asc" : "desc" } : null;
  const numeric = column => (column.align ? column.align === "end" : data.some(row => typeof row[column.id] === "number"));
  const headers = new Map();
  for (const column of columns) {
    const cell = el(head, "div", "orbit-ui-th-cell");
    cell.setAttribute("role", "columnheader");
    const th = el(cell, "button", "orbit-ui-th");
    el(th, "span", "orbit-ui-th-label", column.label ?? "");
    th.type = "button";
    th.dataset.column = String(column.id);
    th.addEventListener("click", () => {
      const dir = order?.id === column.id ? (order.dir === "asc" ? "desc" : "asc") : numeric(column) ? "desc" : "asc";
      order = { id: column.id, dir };
      render();
      onSort?.(column.id, dir);
    });
    headers.set(column.id, { cell, th });
  }

  let collatorLang = "";
  let cachedCollator = null;
  const getCollator = () => {
    const lang = language();
    if (lang !== collatorLang || !cachedCollator) {
      collatorLang = lang;
      cachedCollator = new Intl.Collator(lang, { numeric: true, sensitivity: "base" });
    }
    return cachedCollator;
  };

  function sorted() {
    if (!order || data.length <= 1) return data;
    const sign = order.dir === "asc" ? 1 : -1;
    const id = order.id;
    let allIso = true;
    let allNum = true;
    for (let i = 0; i < data.length; i++) {
      const v = data[i][id];
      if (v === undefined || v === null || v === "") continue;
      if (typeof v === "number") { allIso = false; }
      else if (typeof v === "string" && v.length === 10 && ISO_DAY.test(v)) { allNum = false; }
      else { allIso = false; allNum = false; break; }
    }
    if (allIso) {
      let alreadySorted = true;
      for (let i = 1; i < data.length; i++) {
        const a = data[i - 1][id], b = data[i][id];
        const ae = a === undefined || a === null || a === "", be = b === undefined || b === null || b === "";
        const ok = (ae || be) ? (!ae || be) : (sign > 0 ? a <= b : a >= b);
        if (!ok) { alreadySorted = false; break; }
      }
      if (alreadySorted) return data;
    }
    const compare = (!allNum && !allIso) ? getCollator() : null;
    return data.map((row, index) => ({ row, index })).sort((a, b) => {
      const x = a.row[id], y = b.row[id];
      const xe = x === undefined || x === null || x === "", ye = y === undefined || y === null || y === "";
      if (xe || ye) return xe === ye ? a.index - b.index : xe ? 1 : -1;
      let result;
      if (typeof x === "number" && typeof y === "number") result = x - y;
      else if (allIso) result = x < y ? -1 : x > y ? 1 : 0;
      else result = compare.compare(String(x), String(y));
      return result ? result * sign : a.index - b.index;
    }).map(item => item.row);
  }

  const pool = [];
  const SENTINEL = Symbol("unset");

  function render() {
    const curLang = language();
    const numbers = columns.map(column => numeric(column));
    for (let c = 0; c < columns.length; c++) {
      const column = columns[c];
      const { cell, th } = headers.get(column.id);
      cell.classList.toggle("mod-num", numbers[c]);
      th.classList.toggle("mod-num", numbers[c]);
      if (order?.id === column.id) cell.setAttribute("aria-sort", order.dir === "asc" ? "ascending" : "descending");
      else cell.removeAttribute("aria-sort");
    }
    const items = sorted();
    const frag = items.length > pool.length && typeof doc?.createDocumentFragment === "function" ? doc.createDocumentFragment() : null;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      let rec = pool[i];
      if (!rec) {
        rec = { item, line: null, baseClass: "", cells: [], prevValues: new Array(columns.length).fill(SENTINEL), prevNum: new Array(columns.length).fill(null), lang: "" };
        const host = frag || list;
        const line = kitRow(host, { onOpen: onRow ? () => onRow(rec.item) : undefined });
        line.setAttribute("role", "row");
        rec.line = line;
        rec.baseClass = line.className;
        for (let c = 0; c < columns.length; c++) {
          const cell = kitCell(line, numbers[c] ? "mod-num" : c === 0 ? "mod-title" : "");
          cell.setAttribute("role", "cell");
          rec.cells.push(cell);
          rec.prevNum[c] = numbers[c];
        }
        pool.push(rec);
      } else {
        rec.item = item;
        if (rec.line.className !== rec.baseClass) rec.line.className = rec.baseClass;
        rec.line.removeAttribute("aria-current");
        if (!rec.line.parentNode) list.appendChild(rec.line);
      }
      for (let c = 0; c < columns.length; c++) {
        const column = columns[c];
        const cell = rec.cells[c];
        if (rec.prevNum[c] !== numbers[c]) {
          cell.classList.toggle("mod-num", numbers[c]);
          rec.prevNum[c] = numbers[c];
        }
        const value = item[column.id];
        const pureFormat = !column.format || column.format.length <= 1;
        if (pureFormat && rec.prevValues[c] === value && rec.lang === curLang) continue;
        rec.prevValues[c] = value;
        const shown = column.format
          ? column.format(value, item)
          : typeof value === "number"
            ? coreWidgets.formatNumber(value, { compact: false })
            : value;
        const isNode = Boolean(shown && (shown.nodeType || typeof shown.tagName === "string"));
        if (isNode) {
          cell.replaceChildren(shown);
        } else {
          const str = String(shown ?? "");
          if (cell.firstChild && (cell.firstChild.nodeType === 1 || typeof cell.firstChild.tagName === "string")) cell.replaceChildren();
          if (cell.textContent !== str) cell.textContent = str;
        }
        cell.classList.toggle("is-zero", value === 0);
      }
      rec.lang = curLang;
      decorate?.(rec.line, item);
    }
    if (frag) list.appendChild(frag);
    for (let i = items.length; i < pool.length; i++) {
      if (pool[i].line.parentNode) pool[i].line.remove();
    }
  }

  const set = next => { data = Array.isArray(next) ? next : []; render(); };
  set(rows);
  return { el: list, set };
}

module.exports = { ...coreWidgets, dataTable };
