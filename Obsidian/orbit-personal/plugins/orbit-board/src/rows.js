"use strict";

const { setIcon } = require("obsidian");
const kit = require("../../../../orbit-core/ui/ui-kit");

function rowList(parent, { cols, compact = false, className = "" } = {}) {
  const list = kit.rows(parent, { cols });
  list.classList.add("orbit-board-rows");
  if (className) list.classList.add(className);
  list.classList.toggle("mod-compact", compact);
  return list;
}
function itemRow(list, { onOpen, focusKey = "", className = "" } = {}) {
  const row = kit.row(list, { onOpen });
  row.classList.add("orbit-board-row");
  if (className) for (const name of className.split(" ")) row.classList.add(name);
  if (focusKey) row.dataset.focusKey = focusKey;
  row.addEventListener("keydown", event => {
    if (event.target !== row || event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const rows = [...(row.closest(".orbit-board-columns") || list).querySelectorAll(".orbit-board-row")].filter(node => node.getClientRects?.().length !== 0);
    rows[rows.indexOf(row) + (event.key === 'ArrowUp' ? -1 : 1)]?.focus();
  });
  return row;
}
function kindIcon(parent, icon, label = "", tone = "") {
  const box = kit.el(parent, "span", "orbit-board-kind");
  if (typeof icon === "string") setIcon(box, icon); else if (icon) box.appendChild(icon);
  if (label) { box.setAttribute("aria-label", label); box.setAttribute("role", "img"); }
  if (tone) box.dataset.tone = tone;
  return box;
}
function timeCell(row, at, className = "") {
  const ms = typeof at === "number" ? at : Date.parse(at || "");
  const cell = kit.cell(row, `mod-num orbit-board-cell is-time${className ? ` ${className}` : ""}`, Number.isFinite(ms) && ms > 0 ? kit.relativeTime(ms) : "");
  if (Number.isFinite(ms) && ms > 0) cell.title = new Date(ms).toLocaleString();
  return cell;
}

module.exports = { rowList, itemRow, kindIcon, timeCell };
