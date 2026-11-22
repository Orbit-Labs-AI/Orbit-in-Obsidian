"use strict";
const { setIcon } = require("obsidian");
const { t, registerCatalogs } = require("../runtime/i18n");
const { wordRanges } = require("./diff");
const kit = require("./ui-kit");
const diffViewCatalog = require("../locales/shared/diff-view");

const PATCH_MAX_CHARS = 2097152;
const DIFF_FIRST_PAINT_ROWS = 160;
const DIFF_PAGE_ROWS = 1000;
const DIFF_SPLIT_MIN_PX = 900;
const DIFF_LINE_MAX_CHARS = 5000;
const DIFF_WORD_PAIR_MAX_LINES = 40;
const DIFF_WORD_MAX_EDITS = 400;
const DIFF_STAT_BLOCKS = 5;
const DIFF_REGISTRY_KEY = Symbol.for("orbit.diff-view.v1");

const MINUS_SIGN = "−";
const NULL_PATH = "/dev/null";
const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: ?(.*))?$/;
const STATUS_NAMES = Object.freeze({
  added: "added", deleted: "deleted", removed: "deleted", modified: "modified", changed: "modified", unchanged: "modified",
  renamed: "renamed", copied: "copied",
});
const QUOTED_ESCAPES = Object.freeze({ a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, "\"": 34, "\\": 92 });
const MODES = new Set(["unified", "split", "auto"]);
const DIFF_NUMBER_COLUMNS = Object.freeze(["one", "both"]);
const DATA_FIELDS = Object.freeze(["patch", "files", "hunks", "path", "oldPath", "status", "binary"]);

function decodeUtf8(bytes) {
  return new TextDecoder().decode(Uint8Array.from(bytes));
}

function quotedToken(text, from) {
  const bytes = [], encoder = new TextEncoder();
  let index = from + 1;
  while (index < text.length) {
    const char = text[index];
    if (char === "\"") return { value: decodeUtf8(bytes), end: index + 1 };
    if (char === "\\" && index + 1 < text.length) {
      let digits = 0, code = 0;
      while (digits < 3 && /[0-7]/.test(text[index + 1 + digits] || "")) { code = code * 8 + Number(text[index + 1 + digits]); digits++; }
      if (digits) { bytes.push(code & 255); index += 1 + digits; continue; }
      const next = text[index + 1];
      if (Object.hasOwn(QUOTED_ESCAPES, next)) bytes.push(QUOTED_ESCAPES[next]);
      else bytes.push(...encoder.encode(next));
      index += 2;
      continue;
    }
    const point = String.fromCodePoint(text.codePointAt(index));
    bytes.push(...encoder.encode(point));
    index += point.length;
  }
  return { value: decodeUtf8(bytes), end: text.length };
}

function withoutPrefix(path, prefix) {
  return prefix && typeof path === "string" && path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

function gitHeaderPaths(rest) {
  if (rest.startsWith("\"")) {
    const first = quotedToken(rest, 0), tail = rest.slice(first.end).replace(/^ /, "");
    return [first.value, tail.startsWith("\"") ? quotedToken(tail, 0).value : tail];
  }
  const quotedAt = rest.indexOf(" \"");
  if (quotedAt > 0) return [rest.slice(0, quotedAt), quotedToken(rest, quotedAt + 1).value];
  const half = (rest.length - 1) / 2;
  if (Number.isInteger(half) && rest[half] === " ") {
    const left = rest.slice(0, half), right = rest.slice(half + 1);
    if (withoutPrefix(left, "a/") === withoutPrefix(right, "b/")) return [left, right];
  }
  const prefixed = rest.indexOf(" b/");
  if (prefixed > 0) return [rest.slice(0, prefixed), rest.slice(prefixed + 1)];
  const space = rest.indexOf(" ");
  return space > 0 ? [rest.slice(0, space), rest.slice(space + 1)] : [rest, rest];
}

function headerPath(rest) {
  if (rest.startsWith("\"")) return quotedToken(rest, 0).value;
  const tab = rest.indexOf("\t");
  return tab >= 0 ? rest.slice(0, tab) : rest;
}

function namedPath(rest) {
  return rest.startsWith("\"") ? quotedToken(rest, 0).value : rest;
}

function draftFile(fields = {}) {
  return {
    gitOld: "", gitNew: "", headerOld: "", headerNew: "", renameFrom: "", renameTo: "", copyFrom: "", copyTo: "",
    prefixes: false, git: false, combined: false, implicit: false, oldNull: false, newNull: false, sawOld: false,
    added: false, deleted: false, modeChanged: false, oldMode: "", newMode: "", similarity: null, binary: false,
    status: "", hunks: [], additions: 0, deletions: 0, truncated: false,
    ...fields,
  };
}

function finishFile(draft) {
  const oldName = draft.renameFrom || draft.copyFrom || (draft.headerOld && !draft.oldNull ? draft.headerOld : "") || draft.gitOld;
  const newName = draft.renameTo || draft.copyTo || (draft.headerNew && !draft.newNull ? draft.headerNew : "") || draft.gitNew;
  let status = STATUS_NAMES[draft.status] || "";
  if (!status) {
    if (draft.deleted || draft.newNull) status = "deleted";
    else if (draft.added || draft.oldNull) status = "added";
    else if (draft.renameFrom || draft.renameTo) status = "renamed";
    else if (draft.copyFrom || draft.copyTo) status = "copied";
    else status = "modified";
  }
  const path = draft.combined ? draft.gitNew : status === "deleted" ? oldName || newName : newName || oldName;
  const movedFrom = (status === "renamed" || status === "copied") && oldName && oldName !== path ? oldName : "";
  return {
    path,
    oldPath: movedFrom,
    status,
    binary: draft.binary,
    combined: draft.combined,
    similarity: draft.similarity,
    oldMode: draft.modeChanged ? draft.oldMode : "",
    newMode: draft.modeChanged ? draft.newMode : "",
    additions: draft.additions,
    deletions: draft.deletions,
    hunks: draft.hunks,
    truncated: draft.truncated,
  };
}

function parsePatch(text, { path = "", oldPath = "", status = "", binary = false, maxChars = PATCH_MAX_CHARS } = {}) {
  let source = text === undefined || text === null ? "" : String(text), truncated = false;
  if (source.length > maxChars) {
    truncated = true;
    const lastBreak = source.lastIndexOf("\n", maxChars);
    source = lastBreak > 0 ? source.slice(0, lastBreak) : "";
  }
  const rows = source.length ? source.split("\n") : [];
  if (rows.length && rows[rows.length - 1] === "") rows.pop();
  const drafts = [];
  let file = null, hunk = null, lastLine = null, oldLeft = 0, newLeft = 0, oldNumber = 0, newNumber = 0;
  const closeHunk = () => {
    if (hunk && (oldLeft > 0 || newLeft > 0)) { hunk.truncated = true; file.truncated = true; truncated = true; }
    hunk = null; oldLeft = 0; newLeft = 0;
  };
  const openFile = fields => {
    closeHunk();
    file = draftFile(fields);
    drafts.push(file);
    lastLine = null;
    return file;
  };
  const implicitFile = () => openFile({ implicit: true, gitOld: oldPath || path, gitNew: path, status, binary: Boolean(binary) });
  for (const raw of rows) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw, lead = line[0];
    if (lead === "\\" && lastLine) { lastLine.noNewline = true; continue; }
    if (hunk) {
      if (oldLeft > 0 && newLeft > 0 && (lead === " " || line === "")) {
        lastLine = { kind: "context", text: line.slice(1), oldNumber: oldNumber++, newNumber: newNumber++, noNewline: false };
        hunk.lines.push(lastLine); oldLeft--; newLeft--;
        continue;
      }
      if (lead === "-" && oldLeft > 0) {
        lastLine = { kind: "removed", text: line.slice(1), oldNumber: oldNumber++, newNumber: 0, noNewline: false };
        hunk.lines.push(lastLine); oldLeft--; file.deletions++;
        continue;
      }
      if (lead === "+" && newLeft > 0) {
        lastLine = { kind: "added", text: line.slice(1), oldNumber: 0, newNumber: newNumber++, noNewline: false };
        hunk.lines.push(lastLine); newLeft--; file.additions++;
        continue;
      }
      closeHunk();
    }
    lastLine = null;
    const header = HUNK_HEADER.exec(line);
    if (header) {
      if (!file) implicitFile();
      hunk = {
        oldStart: Number(header[1]), oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: Number(header[3]), newLines: header[4] === undefined ? 1 : Number(header[4]),
        section: header[5] || "", lines: [], truncated: false,
      };
      file.hunks.push(hunk);
      oldLeft = hunk.oldLines; newLeft = hunk.newLines; oldNumber = hunk.oldStart; newNumber = hunk.newStart;
      continue;
    }
    if (line.startsWith("diff --git ")) {
      const [left, right] = gitHeaderPaths(line.slice(11)), prefixes = left.startsWith("a/") && right.startsWith("b/");
      openFile({ git: true, prefixes, gitOld: prefixes ? left.slice(2) : left, gitNew: prefixes ? right.slice(2) : right });
      continue;
    }
    if (line.startsWith("diff --cc ") || line.startsWith("diff --combined ")) {
      const name = namedPath(line.slice(line.indexOf(" ", 5) + 1));
      openFile({ git: true, combined: true, prefixes: true, gitOld: name, gitNew: name });
      continue;
    }
    if (line.startsWith("--- ")) {
      if (!file || file.hunks.length || file.sawOld) openFile({});
      const name = headerPath(line.slice(4));
      file.sawOld = true;
      if (name === NULL_PATH) file.oldNull = true; else file.headerOld = withoutPrefix(name, file.prefixes ? "a/" : "");
      continue;
    }
    if (line.startsWith("+++ ")) {
      if (!file) openFile({});
      const name = headerPath(line.slice(4));
      if (name === NULL_PATH) file.newNull = true; else file.headerNew = withoutPrefix(name, file.prefixes ? "b/" : "");
      continue;
    }
    if (line.startsWith("Binary files ") && line.endsWith(" differ")) {
      if (!file || file.hunks.length) openFile({});
      const names = line.slice(13, -7), split = names.indexOf(" and ");
      const left = split >= 0 ? names.slice(0, split) : "", right = split >= 0 ? names.slice(split + 5) : "";
      file.binary = true;
      if (left === NULL_PATH) file.oldNull = true;
      if (right === NULL_PATH) file.newNull = true;
      if (!file.gitOld && left && left !== NULL_PATH) file.gitOld = withoutPrefix(left, "a/");
      if (!file.gitNew && right && right !== NULL_PATH) file.gitNew = withoutPrefix(right, "b/");
      continue;
    }
    if (!file || !file.git || file.hunks.length) continue;
    if (line === "GIT binary patch") file.binary = true;
    else if (line.startsWith("new file mode ")) { file.added = true; file.newMode = line.slice(14); }
    else if (line.startsWith("deleted file mode ")) { file.deleted = true; file.oldMode = line.slice(18); }
    else if (line.startsWith("old mode ")) { file.modeChanged = true; file.oldMode = line.slice(9); }
    else if (line.startsWith("new mode ")) { file.modeChanged = true; file.newMode = line.slice(9); }
    else if (line.startsWith("similarity index ")) file.similarity = Number.parseInt(line.slice(17), 10);
    else if (line.startsWith("rename from ")) file.renameFrom = namedPath(line.slice(12));
    else if (line.startsWith("rename to ")) file.renameTo = namedPath(line.slice(10));
    else if (line.startsWith("copy from ")) file.copyFrom = namedPath(line.slice(10));
    else if (line.startsWith("copy to ")) file.copyTo = namedPath(line.slice(8));
  }
  closeHunk();
  if (!drafts.length && (path || oldPath)) implicitFile();
  return { files: drafts.map(finishFile), truncated };
}


function nextDiffId(doc) {
  if (!doc[DIFF_REGISTRY_KEY]) Object.defineProperty(doc, DIFF_REGISTRY_KEY, { value: { serial: 0 }, configurable: true, writable: true });
  const registry = doc[DIFF_REGISTRY_KEY];
  registry.serial = (Number(registry.serial) || 0) + 1;
  return `orbit-ui-diff-${registry.serial}`;
}

function node(parent, tag, className, text) {
  const element = parent.ownerDocument.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null && text !== "") element.textContent = String(text);
  parent.appendChild(element);
  return element;
}

function iconBox(parent, name, className) {
  const box = node(parent, "span", className);
  box.setAttribute("aria-hidden", "true");
  try { setIcon(box, name); } catch { box.replaceChildren(); }
  return box;
}

function writeMarkedText(span, text, ranges, tag) {
  const doc = span.ownerDocument;
  const marked = (ranges || []).reduce((sum, [from, to]) => sum + to - from, 0);
  let at = 0;
  if (marked && marked < text.trim().length) {
    for (const [from, to] of ranges) {
      if (from > at) span.appendChild(doc.createTextNode(text.slice(at, from)));
      const mark = doc.createElement(tag);
      mark.textContent = text.slice(from, to);
      span.appendChild(mark);
      at = to;
    }
  }
  if (at < text.length) span.appendChild(doc.createTextNode(text.slice(at)));
}

function hunkRange(hunk) {
  return `@@ ${MINUS_SIGN}${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`;
}

function numberDigits(file) {
  let largest = 1;
  for (const hunk of file.hunks) largest = Math.max(largest, hunk.oldStart + hunk.oldLines, hunk.newStart + hunk.newLines);
  return String(largest).length;
}

function statBlocks(additions, deletions) {
  const total = additions + deletions;
  if (total <= DIFF_STAT_BLOCKS) return { added: additions, removed: deletions };
  let added = Math.round((additions / total) * DIFF_STAT_BLOCKS), removed = DIFF_STAT_BLOCKS - added;
  if (additions && !added) { added = 1; removed = DIFF_STAT_BLOCKS - 1; }
  if (deletions && !removed) { removed = 1; added = DIFF_STAT_BLOCKS - 1; }
  return { added, removed };
}

function statusMark(status) {
  if (status === "added") return { icon: "file-plus", tone: "green", label: t("File added") };
  if (status === "deleted") return { icon: "file-minus", tone: "red", label: t("File deleted") };
  if (status === "renamed") return { icon: "file-symlink", tone: "gray", label: t("File renamed") };
  if (status === "copied") return { icon: "copy", tone: "gray", label: t("File copied") };
  return { icon: "file-diff", tone: "yellow", label: t("File modified") };
}

function pairPartners(file) {
  const partners = new Map();
  for (const hunk of file.hunks) {
    let removed = [], added = [];
    const flush = () => {
      if (removed.length && added.length && removed.length <= DIFF_WORD_PAIR_MAX_LINES && added.length <= DIFF_WORD_PAIR_MAX_LINES) {
        for (let index = 0; index < Math.min(removed.length, added.length); index++) {
          partners.set(removed[index], added[index]);
          partners.set(added[index], removed[index]);
        }
      }
      removed = []; added = [];
    };
    for (const line of hunk.lines) {
      if (line.kind === "removed") { if (added.length) flush(); removed.push(line); }
      else if (line.kind === "added") added.push(line);
      else flush();
    }
    flush();
  }
  return partners;
}

function unifiedRows(file) {
  const rows = [];
  for (const hunk of file.hunks) {
    rows.push({ type: "hunk", hunk });
    for (const line of hunk.lines) rows.push({ type: "line", line });
  }
  return rows;
}

function splitRows(file) {
  const rows = [];
  for (const hunk of file.hunks) {
    rows.push({ type: "hunk", hunk });
    let removed = [], added = [];
    const flush = () => {
      for (let index = 0; index < Math.max(removed.length, added.length); index++) rows.push({ type: "pair", left: removed[index] || null, right: added[index] || null });
      removed = []; added = [];
    };
    for (const line of hunk.lines) {
      if (line.kind === "removed") { if (added.length) flush(); removed.push(line); }
      else if (line.kind === "added") added.push(line);
      else { flush(); rows.push({ type: "pair", left: line, right: line }); }
    }
    flush();
  }
  return rows;
}

function unifiedRowCount(file) {
  return file.hunks.reduce((sum, hunk) => sum + 1 + hunk.lines.length, 0);
}

function fileNotes(file, { partial = false } = {}) {
  const notes = [];
  if (file.combined) notes.push(t("A combined diff of a merge is not shown."));
  else if (file.binary) notes.push(t("Binary file not shown."));
  else if (!file.hunks.length && !(file.oldMode && file.newMode)) {
    if (file.status === "renamed") notes.push(t("File renamed without changes."));
    else if (file.status === "copied") notes.push(t("File copied without changes."));
    else if (file.status === "added" || file.status === "deleted") notes.push(t("This file is empty."));
    else notes.push(t("No text changes."));
  }
  if (file.oldMode && file.newMode) notes.push(t("File mode changed from {from} to {to}.", { from: file.oldMode, to: file.newMode }));
  if (file.truncated && !partial) notes.push(t("The rest of this diff was cut off."));
  return notes;
}

function inputFiles(input) {
  if (Array.isArray(input.files)) return { files: input.files.filter(Boolean), truncated: input.files.some(file => file?.truncated) };
  if (Array.isArray(input.hunks)) {
    const file = finishFile(draftFile({ gitOld: input.oldPath || input.path || "", gitNew: input.path || "", status: input.status || "", binary: Boolean(input.binary) }));
    file.hunks = input.hunks.filter(Boolean).map(hunk => ({ ...hunk, lines: Array.isArray(hunk.lines) ? hunk.lines : [] }));
    for (const hunk of file.hunks) for (const line of hunk.lines) { if (line.kind === "added") file.additions++; else if (line.kind === "removed") file.deletions++; }
    file.truncated = file.hunks.some(hunk => hunk.truncated);
    return { files: [file], truncated: file.truncated };
  }
  return parsePatch(input.patch, input);
}

function diffView(parent, options = {}) {
  const doc = parent.ownerDocument, win = doc.defaultView;
  registerCatalogs([diffViewCatalog]);
  require("./kit-styles").ensureKitStyles(doc, "diff");
  const root = node(parent, "div", "orbit-ui-diff");
  root.setAttribute("role", "region");
  let settings = {}, data = {}, model = { files: [], truncated: false }, sections = [], wantOpen = new Set();
  let run = new AbortController(), queue = Promise.resolve(), observer = null, measuredMode = null, rendered = false, disposed = false;

  const requestedMode = () => (MODES.has(settings.mode) ? settings.mode : "unified");
  const numberColumns = () => (DIFF_NUMBER_COLUMNS.includes(settings.numbers) ? settings.numbers : "one");
  const effectiveMode = () => (requestedMode() === "auto" ? measuredMode || "unified" : requestedMode());
  const firstRows = () => (Number.isFinite(settings.firstRows) ? Math.max(0, settings.firstRows) : DIFF_FIRST_PAINT_ROWS);
  const rowCap = () => (Number.isFinite(settings.rowCap) ? Math.max(1, settings.rowCap) : DIFF_PAGE_ROWS);
  const sliceOptions = signal => (Number.isFinite(settings.budgetMs) ? { win, signal, budgetMs: settings.budgetMs } : { win, signal });

  function childController() {
    const controller = new AbortController(), parentSignal = run.signal;
    if (parentSignal.aborted) {
      controller.abort();
      return controller;
    }
    const forward = () => controller.abort();
    parentSignal.addEventListener("abort", forward, { once: true });
    controller.signal.addEventListener("abort", () => parentSignal.removeEventListener("abort", forward), { once: true });
    return controller;
  }
  function report(error) {
    if (typeof settings.onError === "function") settings.onError(error);
    else require("../runtime/frame").reportUncaught(win, error);
  }
  function drawSign(parent, kind) {
    return node(parent, "span", "orbit-ui-diff-sign", kind === "added" ? "+" : kind === "removed" ? MINUS_SIGN : "");
  }
  function wordMarks(section, line, partner) {
    const removed = line.kind === "removed" ? line : partner, added = line.kind === "removed" ? partner : line;
    let ranges = section.words.get(removed);
    if (!ranges) {
      ranges = wordRanges(removed.text, added.text, DIFF_WORD_MAX_EDITS);
      section.words.set(removed, ranges);
    }
    return line.kind === "removed" ? ranges.removed : ranges.added;
  }
  function drawText(parent, section, line) {
    const span = node(parent, "span", "orbit-ui-diff-text"), text = String(line.text ?? "");
    if (text.length > DIFF_LINE_MAX_CHARS) {
      span.appendChild(doc.createTextNode(text.slice(0, DIFF_LINE_MAX_CHARS)));
      const cut = node(span, "span", "orbit-ui-diff-cut", "…");
      cut.setAttribute("role", "img");
      cut.setAttribute("aria-label", t("{count} more characters", { count: text.length - DIFF_LINE_MAX_CHARS }));
    } else {
      const partner = settings.wordMarks === false || line.kind === "context" ? null : section.partners.get(line);
      writeMarkedText(span, text, partner ? wordMarks(section, line, partner) : null, line.kind === "added" ? "ins" : "del");
    }
    if (line.noNewline) {
      const marker = iconBox(span, "ban", "orbit-ui-diff-eof");
      marker.removeAttribute("aria-hidden");
      marker.setAttribute("role", "img");
      marker.setAttribute("aria-label", t("No newline at end of file"));
    }
    return span;
  }
  function drawHalf(pair, section, line, side) {
    const half = node(pair, "div", `orbit-ui-diff-half is-${line ? line.kind : "empty"}`);
    if (!line) return half;
    drawSign(half, line.kind);
    node(half, "span", "orbit-ui-diff-num", side === "left" ? line.oldNumber || "" : line.newNumber || "");
    drawText(half, section, line);
    return half;
  }
  function drawRow(section, row) {
    const element = doc.createElement("div");
    if (row.type === "hunk") {
      element.className = "orbit-ui-diff-hunk";
      node(element, "span", "orbit-ui-diff-range", hunkRange(row.hunk));
      if (row.hunk.section) node(element, "span", "orbit-ui-diff-context", row.hunk.section);
    } else if (row.type === "pair") {
      element.className = "orbit-ui-diff-pair";
      drawHalf(element, section, row.left, "left");
      drawHalf(element, section, row.right, "right");
    } else {
      element.className = `orbit-ui-diff-line is-${row.line.kind}`;
      drawSign(element, row.line.kind);
      if (section.numbers === "both") {
        node(element, "span", "orbit-ui-diff-num mod-old", row.line.oldNumber || "");
        node(element, "span", "orbit-ui-diff-num mod-new", row.line.newNumber || "");
      } else {
        node(element, "span", "orbit-ui-diff-num", row.line.kind === "removed" ? row.line.oldNumber || "" : row.line.newNumber || "");
      }
      drawText(element, section, row.line);
    }
    return element;
  }
  function placeRow(section, row) {
    section.body.insertBefore(drawRow(section, row), section.tail);
    section.drawn++;
  }
  function drawNow(section, budget) {
    const end = Math.min(section.limit, section.rows.length, section.drawn + Math.max(0, budget)), before = section.drawn;
    while (section.drawn < end) placeRow(section, section.rows[section.drawn]);
    return section.drawn - before;
  }
  function updateMore(section) {
    const left = section.rows.length - section.drawn;
    section.more?.remove();
    section.more = null;
    if (left <= 0 || section.drawn < section.limit) return;
    const row = doc.createElement("div");
    row.className = "orbit-ui-diff-more";
    const control = kit.button(row, { label: t("Show {count} more lines", { count: Math.min(left, rowCap()) }), icon: "chevrons-down", variant: "quiet", size: "small", onClick: () => { void showMore(section); } });
    control.dataset.action = "more";
    section.tail.insertBefore(row, section.tail.firstChild);
    section.more = row;
  }
  async function drawSlices(section, signal) {
    if (disposed || signal.aborted || !section.open) return;
    const end = Math.min(section.limit, section.rows.length);
    if (section.drawn < end) {
      const { sliceWork } = require("../runtime/frame");
      await sliceWork(section.rows.slice(section.drawn, end), row => placeRow(section, row), sliceOptions(signal));
    }
    if (!disposed && !signal.aborted && section.open) updateMore(section);
  }
  function enqueue(section) {
    const signal = section.controller.signal;
    queue = queue
      .then(() => (disposed || signal.aborted ? undefined : require("../runtime/frame").frameScheduler(win).task(() => drawSlices(section, signal), { signal })))
      .catch(error => { if (!disposed && !signal.aborted) report(error); });
    return queue;
  }
  function showMore(section) {
    if (disposed || !section.open) return queue;
    section.limit += rowCap();
    section.more?.remove();
    section.more = null;
    return enqueue(section);
  }
  function drawNote(section, text) {
    const box = node(section.tail, "div", "orbit-ui-diff-note");
    iconBox(box, "info", "orbit-ui-diff-note-icon");
    node(box, "span", "orbit-ui-diff-note-text", text);
    const action = settings.noteAction;
    if (action && typeof action.onClick === "function") {
      const control = kit.button(box, { label: action.label || "", icon: action.icon, variant: "link", size: "small", onClick: () => action.onClick(section.file) });
      control.dataset.action = action.action || "note";
    }
    return box;
  }
  function buildBody(section) {
    const { file } = section;
    section.partners ||= pairPartners(file);
    section.mode = effectiveMode();
    section.rows = section.mode === "split" ? splitRows(file) : unifiedRows(file);
    section.drawn = 0;
    section.limit = rowCap();
    section.more = null;
    section.body = node(section.el, "div", "orbit-ui-diff-body");
    section.body.id = nextDiffId(doc);
    section.body.dataset.mode = section.mode;
    section.numbers = section.mode === "split" ? "one" : numberColumns();
    section.body.dataset.numbers = section.numbers;
    section.body.style.setProperty("--orbit-ui-diff-digits", String(numberDigits(file)));
    section.toggle?.setAttribute("aria-controls", section.body.id);
    section.tail = node(section.body, "div", "orbit-ui-diff-tail");
    for (const text of fileNotes(file, { partial: settings.partial === true })) drawNote(section, text);
  }
  function openSection(section) {
    section.open = true;
    section.el.classList.add("is-open");
    section.toggle?.setAttribute("aria-expanded", "true");
    section.controller.abort();
    section.controller = childController();
    if (!section.body || section.mode !== effectiveMode()) { section.body?.remove(); buildBody(section); }
    section.body.hidden = false;
  }
  function stopReveal(section) {
    section.reveal?.cancel();
    section.reveal = null;
  }
  function closeSection(section) {
    stopReveal(section);
    section.open = false;
    section.el.classList.remove("is-open");
    section.toggle?.setAttribute("aria-expanded", "false");
    section.controller.abort();
    if (section.body) section.body.hidden = true;
  }
  function toggleSection(section, open, byUser) {
    if (disposed || section.open === open) return queue;
    if (open) {
      openSection(section);
      drawNow(section, firstRows());
      if (byUser) {
        stopReveal(section);
        section.reveal = require("./loading").reveal([section.body]);
      }
      enqueue(section);
    } else closeSection(section);
    if (byUser) settings.onToggle?.(section.file, open);
    return queue;
  }
  function drawHeader(section) {
    const { file } = section, head = node(section.el, "div", "orbit-ui-diff-file-head");
    const toggle = section.toggle = node(head, "button", "orbit-ui-diff-file-toggle");
    toggle.type = "button";
    toggle.dataset.action = "toggle-file";
    toggle.setAttribute("aria-expanded", "false");
    iconBox(toggle, "chevron-right", "orbit-ui-diff-chevron");
    require("./controls").kind(toggle, statusMark(file.status));
    const where = node(toggle, "span", "orbit-ui-diff-path");
    if (file.oldPath) {
      node(where, "span", "orbit-ui-diff-old", file.oldPath);
      node(where, "span", "orbit-ui-diff-arrow", "→").setAttribute("aria-hidden", "true");
    }
    const slash = file.path.lastIndexOf("/");
    if (slash >= 0) node(where, "span", "orbit-ui-diff-dir", file.path.slice(0, slash + 1));
    node(where, "span", "orbit-ui-diff-name", file.path.slice(slash + 1));
    if (!file.binary && (file.additions || file.deletions)) {
      const stat = node(toggle, "span", "orbit-ui-diff-stat"), counts = statBlocks(file.additions, file.deletions);
      node(stat, "span", "is-added", `+${file.additions}`);
      node(stat, "span", "is-removed", `${MINUS_SIGN}${file.deletions}`);
      const blocks = node(stat, "span", "orbit-ui-diff-blocks");
      blocks.setAttribute("aria-hidden", "true");
      for (let index = 0; index < DIFF_STAT_BLOCKS; index++) {
        node(blocks, "span", `orbit-ui-diff-block ${index < counts.added ? "is-added" : index < counts.added + counts.removed ? "is-removed" : "is-neutral"}`);
      }
    }
    toggle.addEventListener("click", () => { void toggleSection(section, !section.open, true); });
    if (typeof settings.fileActions === "function") settings.fileActions(node(head, "span", "orbit-ui-diff-file-actions"), file);
  }
  function initiallyOpen(file, index, openedRows) {
    const choice = settings.open ?? "auto";
    if (typeof choice === "function") return Boolean(choice(file, index));
    if (choice !== "auto") return Boolean(choice);
    return index === 0 || openedRows + unifiedRowCount(file) <= rowCap();
  }
  function addSection(file, openedRows) {
    const el = node(root, "section", "orbit-ui-diff-file");
    el.dataset.status = file.status;
    el.dataset.path = file.path;
    const section = { file, el, open: false, toggle: null, body: null, tail: null, more: null, reveal: null, rows: [], drawn: 0, limit: 0, mode: "", partners: null, words: new WeakMap(), controller: childController() };
    sections.push(section);
    if (settings.fileHeader !== false) drawHeader(section);
    if (settings.fileHeader === false || wantOpen.has(file.path) || initiallyOpen(file, sections.length - 1, openedRows)) openSection(section);
    return section;
  }
  function addLater(files, counter) {
    const signal = run.signal;
    queue = queue
      .then(() => (disposed || signal.aborted ? undefined : require("../runtime/frame").frameScheduler(win).task(() => {
        const { sliceWork } = require("../runtime/frame");
        return sliceWork(files, file => {
          const section = addSection(file, counter.openedRows);
          if (section.open) {
            counter.openedRows += unifiedRowCount(file);
            enqueue(section);
          }
        }, sliceOptions(signal));
      }, { signal })))
      .catch(error => { if (!disposed && !signal.aborted) report(error); });
  }
  function render() {
    run.abort();
    run = new AbortController();
    queue = Promise.resolve();
    for (const section of sections) stopReveal(section);
    sections = [];
    rendered = true;
    root.replaceChildren();
    root.dataset.mode = effectiveMode();
    root.classList.toggle("mod-bare", settings.fileHeader === false);
    root.setAttribute("aria-label", settings.label || t("Changes"));
    if (!model.files.length) {
      node(root, "div", "orbit-ui-diff-empty", settings.emptyText || t("No text changes."));
      return queue;
    }
    const counter = { openedRows: 0 };
    let budget = firstRows(), index = 0;
    while (index < model.files.length && (budget > 0 || index === 0)) {
      const section = addSection(model.files[index++], counter.openedRows);
      budget -= 1;
      if (!section.open) continue;
      counter.openedRows += unifiedRowCount(section.file);
      budget -= drawNow(section, budget);
    }
    if (index < model.files.length) addLater(model.files.slice(index), counter);
    for (const section of sections) if (section.open) enqueue(section);
    return queue;
  }
  function redrawOpen() {
    root.dataset.mode = effectiveMode();
    let budget = firstRows();
    for (const section of sections) {
      section.controller.abort();
      section.body?.remove();
      section.body = null;
      if (!section.open) continue;
      openSection(section);
      budget -= drawNow(section, budget);
      enqueue(section);
    }
    return queue;
  }
  function measure(entries) {
    if (disposed) return;
    const width = entries[entries.length - 1]?.contentRect?.width;
    if (!Number.isFinite(width)) return;
    const next = width >= DIFF_SPLIT_MIN_PX ? "split" : "unified";
    if (next === measuredMode && rendered) return;
    measuredMode = next;
    if (!rendered) render(); else redrawOpen();
  }
  function awaitingMeasure() {
    if (requestedMode() !== "auto" || typeof win?.ResizeObserver !== "function") {
      observer?.disconnect();
      observer = null;
      measuredMode = null;
      return false;
    }
    if (!observer) {
      observer = new win.ResizeObserver(entries => measure(entries));
      observer.observe(root);
    }
    return measuredMode === null;
  }
  function set(input = {}) {
    if (disposed) return Promise.resolve();
    const next = input && typeof input === "object" ? input : {};
    if ("patch" in next || "files" in next || "hunks" in next) {
      data = Object.fromEntries(DATA_FIELDS.filter(name => name in next).map(name => [name, next[name]]));
      wantOpen = new Set();
    }
    settings = { ...settings, ...Object.fromEntries(Object.entries(next).filter(([name]) => !DATA_FIELDS.includes(name))) };
    model = inputFiles({ maxChars: settings.maxChars, ...data });
    if (awaitingMeasure()) {
      run.abort();
      for (const section of sections) stopReveal(section);
      sections = [];
      rendered = false;
      root.replaceChildren();
      return queue;
    }
    return render();
  }
  function setMode(mode) {
    if (disposed || !MODES.has(mode) || mode === requestedMode()) return queue;
    settings = { ...settings, mode };
    if (awaitingMeasure()) return queue;
    return rendered ? redrawOpen() : render();
  }
  function openFile(path, open = true) {
    const section = sections.find(item => item.file.path === path);
    if (section) return toggleSection(section, Boolean(open), false);
    if (open && model.files.some(file => file.path === path)) wantOpen.add(path);
    else wantOpen.delete(path);
    return queue;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    run.abort();
    for (const section of sections) {
      section.controller.abort();
      stopReveal(section);
    }
    observer?.disconnect();
    observer = null;
    sections = [];
    root.remove();
  }
  set(options);
  return {
    el: root,
    get files() { return model.files; },
    get truncated() { return model.truncated; },
    get mode() { return effectiveMode(); },
    get ready() { return queue; },
    set,
    setMode,
    open: openFile,
    dispose,
  };
}

module.exports = {
  diffView,
  parsePatch,
  PATCH_MAX_CHARS,
  DIFF_FIRST_PAINT_ROWS,
  DIFF_PAGE_ROWS,
  DIFF_SPLIT_MIN_PX,
  DIFF_LINE_MAX_CHARS,
  DIFF_WORD_PAIR_MAX_LINES,
  DIFF_WORD_MAX_EDITS,
  DIFF_STAT_BLOCKS,
  DIFF_NUMBER_COLUMNS,
};
