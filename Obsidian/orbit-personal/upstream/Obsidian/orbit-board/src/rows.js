"use strict";

// Rows of the Mentions, Reviews, Decisions and Posts tabs (round Feature 12): the kit's rows on one grid, a row that
// opens on click and Enter, its kind mark, its time and its inline thread. The Tasks tab builds its rows in
// tasks-panel.js, where cells are edited in place.
const { setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");

// The rows of a tab on one grid (`cols`), compact when the tab's density says so.
function rowList(parent, { cols, compact = false, className = "" } = {}) {
  const list = kit.rows(parent, { cols });
  list.classList.add("orbit-board-rows");
  if (className) list.classList.add(className);
  list.classList.toggle("mod-compact", compact);
  return list;
}
// One row that opens on click and Enter (kit.row); ↑ and ↓ move to the previous and next row of the Board. A click in
// the row's inline thread (comment text, its links and controls) belongs to the thread and never opens the row.
const THREAD = ".orbit-board-discussion-slot";
function itemRow(list, { onOpen, focusKey = "", className = "" } = {}) {
  const open = onOpen ? event => { if (!event?.target?.closest?.(THREAD)) onOpen(event); } : undefined;
  const row = kit.row(list, { onOpen: open });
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
// What a row is: an icon (a Lucide name or an element) named for assistive technology and the tooltip.
function kindIcon(parent, icon, label = "", tone = "") {
  const box = kit.el(parent, "span", "orbit-board-kind");
  if (typeof icon === "string") setIcon(box, icon); else if (icon) box.appendChild(icon);
  if (label) { box.setAttribute("aria-label", label); box.setAttribute("role", "img"); }
  if (tone) box.dataset.tone = tone;
  return box;
}
// When: a relative time (the kit's words) with the full time as the tooltip.
function timeCell(row, at, className = "") {
  const ms = typeof at === "number" ? at : Date.parse(at || "");
  const cell = kit.cell(row, `mod-num orbit-board-cell is-time${className ? ` ${className}` : ""}`, Number.isFinite(ms) && ms > 0 ? kit.relativeTime(ms) : "");
  if (Number.isFinite(ms) && ms > 0) cell.title = new Date(ms).toLocaleString();
  return cell;
}
// A row's inline thread spans the row's grid below its cells, so it goes last.
function threadLast(row) {
  for (const slot of [...row.children].filter(node => node.classList.contains("orbit-board-discussion-slot"))) row.appendChild(slot);
}

module.exports = { rowList, itemRow, kindIcon, timeCell, threadLast };
