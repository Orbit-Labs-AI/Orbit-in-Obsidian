"use strict";
const { scanLineProtection } = require("../../../../orbit-core/markdown/fences");
const { splitFrontmatter } = require("../../../../orbit-core/markdown/frontmatter");
const { t } = require("../../../../orbit-core/runtime/i18n");

const TITLE_LIMIT = 300;
const BOX = /\[[^\]]\]/, HIDES_TEXT = /```|~~~|\$\$|<!--|%%/;
const LINE = /^((?:\s{0,3}>)*\s*(?:[-*+]|\d+[.)])\s+\[)([^\]])(\]\s+)(.*?)(\r?)$/;
const ANCHOR = /(?:^|\s)\^([A-Za-z0-9-]+)$/, ORBIT_ANCHOR = /^orbit-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const MARKER = /<!--\s*orbit-(?:id:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})|status:[a-z-]+)\s*-->$/;
const oneLine = text => String(text ?? "").replace(/[\r\n\0]+/g, " ").trim();
const shownTitle = text => oneLine(text).slice(0, TITLE_LIMIT).replace(/[\uD800-\uDBFF]$/, "").trim();

function checkboxOf(line) {
  const match = LINE.exec(line);
  if (!match) return null;
  const text = match[4].trimEnd(), anchor = ANCHOR.exec(text)?.[1] || "";
  let title = anchor ? text.slice(0, -anchor.length - 1).trimEnd() : text, id = ORBIT_ANCHOR.exec(anchor)?.[1] || "";
  const seed = id ? title : text;
  for (let marker = MARKER.exec(title); marker; marker = MARKER.exec(title)) {
    id ||= marker[1] || "";
    title = title.slice(0, marker.index).trimEnd();
  }
  return title ? { mark: match[2], title, tail: text.slice(title.length), id, seed, anchor } : null;
}

function checkboxesIn(raw) {
  if (!BOX.test(raw)) return [];
  const { body, offset } = splitFrontmatter(raw, null), lines = body.split("\n"), boxes = [];
  const flags = HIDES_TEXT.test(body) ? scanLineProtection(lines) : null;
  lines.forEach((text, index) => {
    const box = flags?.[index].protected ? null : checkboxOf(text);
    if (box) boxes.push({ ...box, line: index + offset, text });
  });
  return boxes;
}

const sameBox = (box, id, title) => (box.id ? box.id === id : shownTitle(box.title) === title);
function findCheckbox(raw, { id, title }, place = 0, count = 1) {
  const boxes = checkboxesIn(raw), named = boxes.filter(box => box.id === id);
  if (named.length) return named.length === 1 ? named[0] : null;
  const alike = boxes.filter(box => sameBox(box, id, title));
  return alike.length === count ? alike[place] || null : null;
}

const isDone = mark => mark.toLowerCase() === "x";
function repeatingRows(line, mark, tasks, path) {
  const { mark: former, title } = checkboxOf(line);
  if (mark === null || isDone(former) === isDone(mark) || former === "-" || mark === "-") return null;
  if (typeof tasks?.executeToggleTaskDoneCommand !== "function") {
    if (title.includes("🔁") && isDone(mark)) throw new Error(t("Enable Tasks 7.2+ or toggle this recurring task in its source; Orbit will not approximate recurrence."));
    return null;
  }
  const result = tasks.executeToggleTaskDoneCommand(line, path), rows = typeof result === "string" ? result.split(/\r?\n/) : [];
  const at = rows.findIndex(row => LINE.exec(row)?.[2].toLowerCase() === mark);
  return at < 0 ? null : { rows, at };
}

function editCheckbox(raw, box, { mark = null, title = null }, { tasks = null, path = "" } = {}) {
  const lines = raw.split("\n"), [, before, former, behind, text, ending] = LINE.exec(lines[box.line]);
  if (title !== null && oneLine(box.title).length > TITLE_LIMIT) throw new Error(t("This checkbox is longer than its title shows. Edit it in its note."));
  const named = title === null ? text : title + box.tail;
  const ticked = repeatingRows(before + former + behind + named, mark, tasks, path);
  const rows = ticked ? ticked.rows : [before + (mark ?? former) + behind + named];
  lines.splice(box.line, 1, ...rows.map(row => row + ending));
  return { raw: lines.join("\n"), line: box.line + (ticked?.at || 0) };
}

module.exports = { TITLE_LIMIT, oneLine, shownTitle, checkboxesIn, findCheckbox, editCheckbox };
