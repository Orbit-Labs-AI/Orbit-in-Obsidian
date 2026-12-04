"use strict";
const { t, registerCatalogs } = require("../runtime/i18n");
const { wordRanges } = require("./diff");
const kit = require("./ui-kit");

const PATCH_MAX_CHARS = 2097152, DIFF_FIRST_PAINT_ROWS = 160, PAGE_ROWS = 1000, DIFF_SPLIT_MIN_PX = 900;
const DIFF_LINE_MAX_CHARS = 5000, PAIR_MAX_LINES = 40, WORD_MAX_EDITS = 400, STAT_BLOCKS = 5;
const REGISTRY_KEY = Symbol.for("orbit.diff-view.v1");
const MINUS = "−", NULL_PATH = "/dev/null", HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: ?(.*))?$/;
const STATUS = Object.freeze({ added: "added", deleted: "deleted", removed: "deleted", modified: "modified", changed: "modified", unchanged: "modified", renamed: "renamed", copied: "copied" });
const ESC = Object.freeze({ a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, "\"": 34, "\\": 92 });
const MODES = new Set(["unified", "split", "auto"]), NUM_COLS = new Set(["one", "both"]);
const DATA_FIELDS = Object.freeze(["patch", "files", "hunks", "path", "oldPath", "status", "binary"]);
const STATUS_MARKS = Object.freeze({
  added: ["file-plus", "green", "File added"], deleted: ["file-minus", "red", "File deleted"],
  renamed: ["file-symlink", "gray", "File renamed"], copied: ["copy", "gray", "File copied"], modified: ["file-diff", "yellow", "File modified"],
});

const decodeUtf8 = bytes => new TextDecoder().decode(Uint8Array.from(bytes));
const unprefix = (p, pre) => (pre && typeof p === "string" && p.startsWith(pre) ? p.slice(pre.length) : p);
const safeCut = (s, max) => {
  let end = Math.min(max, s.length);
  if (end > 0 && end < s.length && s.charCodeAt(end - 1) >= 0xD800 && s.charCodeAt(end - 1) <= 0xDBFF) end--;
  return end;
};

function quotedToken(text, from) {
  const bytes = [], enc = new TextEncoder();
  let i = from + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\"") return { value: decodeUtf8(bytes), end: i + 1 };
    if (ch === "\\" && i + 1 < text.length) {
      let d = 0, code = 0;
      while (d < 3 && /[0-7]/.test(text[i + 1 + d] || "")) { code = code * 8 + Number(text[i + 1 + d]); d++; }
      if (d) { bytes.push(code & 255); i += 1 + d; continue; }
      const pt = String.fromCodePoint(text.codePointAt(i + 1));
      if (Object.hasOwn(ESC, pt)) bytes.push(ESC[pt]); else bytes.push(...enc.encode(pt));
      i += 1 + pt.length;
      continue;
    }
    const pt = String.fromCodePoint(text.codePointAt(i));
    bytes.push(...enc.encode(pt));
    i += pt.length;
  }
  return { value: decodeUtf8(bytes), end: text.length };
}

function gitHeaderPaths(rest) {
  if (rest.startsWith("\"")) {
    const first = quotedToken(rest, 0), tail = rest.slice(first.end).replace(/^ /, "");
    return [first.value, tail.startsWith("\"") ? quotedToken(tail, 0).value : tail];
  }
  const qAt = rest.indexOf(" \"");
  if (qAt > 0) return [rest.slice(0, qAt), quotedToken(rest, qAt + 1).value];
  const half = (rest.length - 1) / 2;
  if (Number.isInteger(half) && rest[half] === " ") {
    const l = rest.slice(0, half), r = rest.slice(half + 1);
    if (unprefix(l, "a/") === unprefix(r, "b/")) return [l, r];
  }
  const pre = rest.indexOf(" b/");
  if (pre > 0) return [rest.slice(0, pre), rest.slice(pre + 1)];
  const sp = rest.indexOf(" ");
  return sp > 0 ? [rest.slice(0, sp), rest.slice(sp + 1)] : [rest, rest];
}
function binaryHeaderPaths(names) {
  const mid = (names.length - 5) / 2;
  if (Number.isInteger(mid) && names.slice(mid, mid + 5) === " and ") {
    const l = names.slice(0, mid), r = names.slice(mid + 5);
    if (unprefix(l, "a/") === unprefix(r, "b/")) return [l, r];
  }
  for (const sep of [" and b/", " and /dev/null", " and "]) {
    const at = names.indexOf(sep);
    if (at >= 0) return [names.slice(0, at), names.slice(at + 5)];
  }
  return ["", ""];
}
const headerPath = rest => (rest.startsWith("\"") ? quotedToken(rest, 0).value : rest.includes("\t") ? rest.slice(0, rest.indexOf("\t")) : rest);
const namedPath = rest => (rest.startsWith("\"") ? quotedToken(rest, 0).value : rest);

const draftFile = (fields = {}) => ({
  gitOld: "", gitNew: "", headerOld: "", headerNew: "", renameFrom: "", renameTo: "", copyFrom: "", copyTo: "",
  prefixes: false, git: false, combined: false, implicit: false, oldNull: false, newNull: false, sawOld: false,
  added: false, deleted: false, modeChanged: false, oldMode: "", newMode: "", similarity: null, binary: false,
  status: "", hunks: [], additions: 0, deletions: 0, truncated: false, ...fields,
});
function finishFile(d) {
  const oldName = d.renameFrom || d.copyFrom || (d.headerOld && !d.oldNull ? d.headerOld : "") || d.gitOld;
  const newName = d.renameTo || d.copyTo || (d.headerNew && !d.newNull ? d.headerNew : "") || d.gitNew;
  const status = STATUS[d.status] || (d.deleted || d.newNull ? "deleted" : d.added || d.oldNull ? "added"
    : d.renameFrom || d.renameTo ? "renamed" : d.copyFrom || d.copyTo ? "copied" : "modified");
  const path = d.combined ? d.gitNew : status === "deleted" ? oldName || newName : newName || oldName;
  const oldPath = (status === "renamed" || status === "copied") && oldName && oldName !== path ? oldName : "";
  return {
    path, oldPath, status, binary: d.binary, combined: d.combined, similarity: d.similarity,
    oldMode: d.modeChanged ? d.oldMode : "", newMode: d.modeChanged ? d.newMode : "",
    additions: d.additions, deletions: d.deletions, hunks: d.hunks, truncated: d.truncated,
  };
}

function parsePatch(text, { path = "", oldPath = "", status = "", binary = false, maxChars = PATCH_MAX_CHARS } = {}) {
  let src = text == null ? "" : String(text), truncated = false;
  const cutByMax = src.length > maxChars;
  if (cutByMax) {
    truncated = true;
    const brk = src.lastIndexOf("\n", maxChars);
    src = src.slice(0, brk > 0 ? brk : safeCut(src, maxChars));
  }
  const rows = src.length ? src.split("\n") : [];
  if (rows.length && rows.at(-1) === "") rows.pop();
  const drafts = [];
  let file = null, hunk = null, last = null, oldL = 0, newL = 0, oldN = 0, newN = 0;
  const closeHunk = () => {
    if (hunk && (oldL > 0 || newL > 0)) { hunk.truncated = true; file.truncated = true; truncated = true; }
    hunk = null;
    oldL = newL = 0;
  };
  const openFile = f => { closeHunk(); file = draftFile(f); drafts.push(file); last = null; return file; };
  const implicit = () => openFile({ implicit: true, gitOld: oldPath || path, gitNew: path, status, binary: Boolean(binary), truncated });
  for (const raw of rows) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw, lead = line[0];
    if (lead === "\\" && last) { last.noNewline = true; continue; }
    if (hunk) {
      const push = (kind, oldNumber, newNumber) => {
        last = { kind, text: line.slice(1), oldNumber, newNumber, noNewline: false };
        hunk.lines.push(last);
      };
      if (oldL > 0 && newL > 0 && (lead === " " || line === "")) {
        push("context", oldN++, newN++);
        oldL--; newL--;
        continue;
      }
      if (lead === "-" && oldL > 0) { push("removed", oldN++, 0); oldL--; file.deletions++; continue; }
      if (lead === "+" && newL > 0) { push("added", 0, newN++); newL--; file.additions++; continue; }
      closeHunk();
    }
    last = null;
    const m = HUNK_RE.exec(line);
    if (m) {
      if (!file) implicit();
      hunk = { oldStart: +m[1], oldLines: m[2] === undefined ? 1 : +m[2], newStart: +m[3], newLines: m[4] === undefined ? 1 : +m[4], section: m[5] || "", lines: [], truncated: false };
      file.hunks.push(hunk);
      oldL = hunk.oldLines;
      newL = hunk.newLines;
      oldN = hunk.oldStart;
      newN = hunk.newStart;
      continue;
    }
    if (line.startsWith("diff --git ")) {
      const [l, r] = gitHeaderPaths(line.slice(11)), pre = l.startsWith("a/") && r.startsWith("b/");
      openFile({ git: true, prefixes: pre, gitOld: pre ? l.slice(2) : l, gitNew: pre ? r.slice(2) : r });
    } else if (line.startsWith("diff --cc ") || line.startsWith("diff --combined ")) {
      const name = namedPath(line.slice(line.indexOf(" ", 5) + 1));
      openFile({ git: true, combined: true, prefixes: true, gitOld: name, gitNew: name });
    } else if (line.startsWith("--- ")) {
      if (!file || file.hunks.length || file.sawOld) openFile({});
      const name = headerPath(line.slice(4));
      file.sawOld = true;
      if (name === NULL_PATH) file.oldNull = true; else file.headerOld = unprefix(name, file.prefixes ? "a/" : "");
    } else if (line.startsWith("+++ ")) {
      if (!file) openFile({});
      const name = headerPath(line.slice(4));
      if (name === NULL_PATH) file.newNull = true; else file.headerNew = unprefix(name, file.prefixes ? "b/" : "");
    } else if (line.startsWith("Binary files ") && line.endsWith(" differ")) {
      if (!file || file.hunks.length) openFile({});
      const [l, r] = binaryHeaderPaths(line.slice(13, -7));
      file.binary = true;
      if (l === NULL_PATH) file.oldNull = true;
      if (r === NULL_PATH) file.newNull = true;
      if (!file.gitOld && l && l !== NULL_PATH) file.gitOld = unprefix(l, "a/");
      if (!file.gitNew && r && r !== NULL_PATH) file.gitNew = unprefix(r, "b/");
    } else if (file?.git && !file.hunks.length) {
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
  }
  closeHunk();
  if (cutByMax && drafts.length) drafts.at(-1).truncated = true;
  if (!drafts.length && (path || oldPath)) implicit();
  return { files: drafts.map(finishFile), truncated };
}

function nextDiffId(doc) {
  if (!doc[REGISTRY_KEY]) Object.defineProperty(doc, REGISTRY_KEY, { value: { serial: 0 }, configurable: true, writable: true });
  return `orbit-ui-diff-${++doc[REGISTRY_KEY].serial}`;
}
function node(parent, tag, cls, text) {
  const el = parent.ownerDocument.createElement(tag);
  if (cls) el.className = cls;
  if (text != null && text !== "") el.textContent = String(text);
  parent.appendChild(el);
  return el;
}
function writeMarkedText(span, text, ranges, tag) {
  const doc = span.ownerDocument, marked = (ranges || []).reduce((s, [a, b]) => s + b - a, 0);
  let at = 0;
  if (marked && marked < text.trim().length) {
    for (const [a, b] of ranges) {
      if (a > at) span.appendChild(doc.createTextNode(text.slice(at, a)));
      const mark = doc.createElement(tag);
      mark.textContent = text.slice(a, b);
      span.appendChild(mark);
      at = b;
    }
  }
  if (at < text.length) span.appendChild(doc.createTextNode(text.slice(at)));
}
function statBlocks(add, del) {
  const total = add + del;
  if (total <= STAT_BLOCKS) return { added: add, removed: del };
  let added = Math.round((add / total) * STAT_BLOCKS), removed = STAT_BLOCKS - added;
  if (add && !added) { added = 1; removed = STAT_BLOCKS - 1; }
  if (del && !removed) { removed = 1; added = STAT_BLOCKS - 1; }
  return { added, removed };
}
function walkBlocks(hunk, onBlock, onContext) {
  let rem = [], add = [];
  const flush = () => { if (rem.length || add.length) { onBlock(rem, add); rem = []; add = []; } };
  for (const line of hunk.lines) {
    if (line.kind === "removed") { if (add.length) flush(); rem.push(line); }
    else if (line.kind === "added") add.push(line);
    else { flush(); onContext?.(line); }
  }
  flush();
}
function pairPartners(file) {
  const map = new Map();
  for (const h of file.hunks) walkBlocks(h, (rem, add) => {
    if (rem.length && add.length && rem.length <= PAIR_MAX_LINES && add.length <= PAIR_MAX_LINES) {
      for (let i = 0; i < Math.min(rem.length, add.length); i++) { map.set(rem[i], add[i]); map.set(add[i], rem[i]); }
    }
  });
  return map;
}
function buildRows(file, split) {
  const rows = [];
  for (const hunk of file.hunks) {
    rows.push({ type: "hunk", hunk });
    if (split) {
      walkBlocks(hunk, (rem, add) => {
        for (let i = 0; i < Math.max(rem.length, add.length); i++) rows.push({ type: "pair", left: rem[i] || null, right: add[i] || null });
      }, line => rows.push({ type: "pair", left: line, right: line }));
    } else for (const line of hunk.lines) rows.push({ type: "line", line });
  }
  return rows;
}
const unifiedCount = file => file.hunks.reduce((s, h) => s + 1 + h.lines.length, 0);
function fileNotes(file, { partial = false } = {}) {
  const notes = [];
  if (file.combined) notes.push(t("A combined diff of a merge is not shown."));
  else if (file.binary) notes.push(t("Binary file not shown."));
  else if (!file.hunks.length && !(file.oldMode && file.newMode)) {
    const msg = file.status === "renamed" ? "File renamed without changes." : file.status === "copied" ? "File copied without changes."
      : file.status === "added" || file.status === "deleted" ? "This file is empty." : "No text changes.";
    notes.push(t(msg));
  }
  if (file.oldMode && file.newMode) notes.push(t("File mode changed from {from} to {to}.", { from: file.oldMode, to: file.newMode }));
  if (file.truncated && !partial) notes.push(t("The rest of this diff was cut off."));
  return notes;
}
function inputFiles(input) {
  if (Array.isArray(input.files)) return { files: input.files.filter(Boolean), truncated: input.files.some(f => f?.truncated) };
  if (Array.isArray(input.hunks)) {
    const file = finishFile(draftFile({ gitOld: input.oldPath || input.path || "", gitNew: input.path || "", status: input.status || "", binary: Boolean(input.binary) }));
    file.hunks = input.hunks.filter(Boolean).map(h => ({ ...h, lines: Array.isArray(h.lines) ? h.lines : [] }));
    for (const h of file.hunks) for (const l of h.lines) { if (l.kind === "added") file.additions++; else if (l.kind === "removed") file.deletions++; }
    file.truncated = file.hunks.some(h => h.truncated);
    return { files: [file], truncated: file.truncated };
  }
  return parsePatch(input.patch, input);
}

function diffView(parent, options = {}) {
  const doc = parent.ownerDocument, win = doc.defaultView;
  registerCatalogs([() => require("../locales/shared/diff-view")]);
  const rt = require("./kit-styles-runtime");
  if (!rt.KIT_LAYER_SOURCES.diff.length) {
    rt.registerKitLayer("diff", [() => require("../styles/changes.css"), () => require("../styles/diff-view.css")]);
  }
  rt.ensureKitStyles(doc, "diff");
  const root = node(parent, "div", "orbit-ui-diff");
  root.setAttribute("role", "region");
  let settings = {}, data = {}, model = { files: [], truncated: false }, sections = [], wantOpen = new Set();
  let run = new AbortController(), queue = Promise.resolve(), observer = null, measuredMode = null, rendered = false, disposed = false;

  const reqMode = () => (MODES.has(settings.mode) ? settings.mode : "unified");
  const numCols = () => (NUM_COLS.has(settings.numbers) ? settings.numbers : "one");
  const effMode = () => (reqMode() === "auto" ? measuredMode || "unified" : reqMode());
  const firstRows = () => (Number.isFinite(settings.firstRows) ? Math.max(0, settings.firstRows) : DIFF_FIRST_PAINT_ROWS);
  const rowCap = () => (Number.isFinite(settings.rowCap) ? Math.max(1, settings.rowCap) : PAGE_ROWS);
  const sliceOpts = signal => (Number.isFinite(settings.budgetMs) ? { win, signal, budgetMs: settings.budgetMs } : { win, signal });

  function childCtrl() {
    const ctrl = new AbortController(), pSig = run.signal;
    if (pSig.aborted) { ctrl.abort(); return ctrl; }
    const fwd = () => ctrl.abort();
    pSig.addEventListener("abort", fwd, { once: true });
    ctrl.signal.addEventListener("abort", () => pSig.removeEventListener("abort", fwd), { once: true });
    return ctrl;
  }
  const report = err => (typeof settings.onError === "function" ? settings.onError(err) : require("../runtime/frame").reportUncaught(win, err));
  const drawSign = (p, kind) => node(p, "span", "orbit-ui-diff-sign", kind === "added" ? "+" : kind === "removed" ? MINUS : "");
  function wordMarks(sec, line, partner) {
    const rem = line.kind === "removed" ? line : partner, add = line.kind === "removed" ? partner : line;
    let r = sec.words.get(rem);
    if (!r) sec.words.set(rem, r = wordRanges(rem.text, add.text, WORD_MAX_EDITS));
    return line.kind === "removed" ? r.removed : r.added;
  }
  function drawText(p, sec, line) {
    const span = node(p, "span", "orbit-ui-diff-text"), text = String(line.text ?? "");
    if (text.length > DIFF_LINE_MAX_CHARS) {
      const cutAt = safeCut(text, DIFF_LINE_MAX_CHARS);
      span.appendChild(doc.createTextNode(text.slice(0, cutAt)));
      kit.setAttrs(node(span, "span", "orbit-ui-diff-cut", "…"), { role: "img", "aria-label": t("{count} more characters", { count: text.length - cutAt }) });
    } else {
      const partner = settings.wordMarks === false || line.kind === "context" ? null : sec.partners.get(line);
      writeMarkedText(span, text, partner ? wordMarks(sec, line, partner) : null, line.kind === "added" ? "ins" : "del");
    }
    if (line.noNewline) kit.setAttrs(kit.iconBox(span, "ban", "orbit-ui-diff-eof"), { "aria-hidden": null, role: "img", "aria-label": t("No newline at end of file") });
    return span;
  }
  function drawHalf(pair, sec, line, side) {
    const half = node(pair, "div", `orbit-ui-diff-half is-${line ? line.kind : "empty"}`);
    if (!line) return half;
    drawSign(half, line.kind);
    node(half, "span", "orbit-ui-diff-num", side === "left" ? line.oldNumber || "" : line.newNumber || "");
    drawText(half, sec, line);
    return half;
  }
  function drawRow(sec, row) {
    const el = doc.createElement("div");
    if (row.type === "hunk") {
      el.className = "orbit-ui-diff-hunk";
      node(el, "span", "orbit-ui-diff-range", `@@ ${MINUS}${row.hunk.oldStart},${row.hunk.oldLines} +${row.hunk.newStart},${row.hunk.newLines} @@`);
      if (row.hunk.section) node(el, "span", "orbit-ui-diff-context", row.hunk.section);
    } else if (row.type === "pair") {
      el.className = "orbit-ui-diff-pair";
      drawHalf(el, sec, row.left, "left");
      drawHalf(el, sec, row.right, "right");
    } else {
      el.className = `orbit-ui-diff-line is-${row.line.kind}`;
      drawSign(el, row.line.kind);
      if (sec.numbers === "both") {
        node(el, "span", "orbit-ui-diff-num mod-old", row.line.oldNumber || "");
        node(el, "span", "orbit-ui-diff-num mod-new", row.line.newNumber || "");
      } else node(el, "span", "orbit-ui-diff-num", row.line.kind === "removed" ? row.line.oldNumber || "" : row.line.newNumber || "");
      drawText(el, sec, row.line);
    }
    return el;
  }
  const placeRow = (sec, row) => { sec.body.insertBefore(drawRow(sec, row), sec.tail); sec.drawn++; };
  function drawNow(sec, budget) {
    const end = Math.min(sec.limit, sec.rows.length, sec.drawn + Math.max(0, budget)), before = sec.drawn;
    while (sec.drawn < end) placeRow(sec, sec.rows[sec.drawn]);
    return sec.drawn - before;
  }
  function updateMore(sec) {
    const left = sec.rows.length - sec.drawn;
    sec.more?.remove();
    sec.more = null;
    if (left <= 0 || sec.drawn < sec.limit) return;
    const row = doc.createElement("div");
    row.className = "orbit-ui-diff-more";
    kit.button(row, { label: t("Show {count} more lines", { count: Math.min(left, rowCap()) }), icon: "chevrons-down", variant: "quiet", size: "small", onClick: () => { void showMore(sec); } }).dataset.action = "more";
    sec.tail.insertBefore(row, sec.tail.firstChild);
    sec.more = row;
  }
  async function drawSlices(sec, signal) {
    if (disposed || signal.aborted || !sec.open) return;
    const end = Math.min(sec.limit, sec.rows.length);
    if (sec.drawn < end) await require("../runtime/frame").sliceWork(sec.rows.slice(sec.drawn, end), r => placeRow(sec, r), sliceOpts(signal));
    if (!disposed && !signal.aborted && sec.open) updateMore(sec);
  }
  function enqueue(sec) {
    const signal = sec.controller.signal;
    queue = queue
      .then(() => (disposed || signal.aborted ? undefined : require("../runtime/frame").frameScheduler(win).task(() => drawSlices(sec, signal), { signal })))
      .catch(err => { if (!disposed && !signal.aborted) report(err); });
    return queue;
  }
  function showMore(sec) {
    if (disposed || !sec.open) return queue;
    sec.limit += rowCap();
    sec.more?.remove();
    sec.more = null;
    return enqueue(sec);
  }
  function buildBody(sec) {
    const { file } = sec;
    sec.partners ||= pairPartners(file);
    sec.mode = effMode();
    sec.rows = buildRows(file, sec.mode === "split");
    sec.drawn = 0;
    sec.limit = rowCap();
    sec.more = null;
    sec.body = node(sec.el, "div", "orbit-ui-diff-body");
    sec.body.id = nextDiffId(doc);
    sec.body.dataset.mode = sec.mode;
    sec.numbers = sec.mode === "split" ? "one" : numCols();
    sec.body.dataset.numbers = sec.numbers;
    const maxLine = file.hunks.reduce((m, h) => Math.max(m, h.oldStart + h.oldLines, h.newStart + h.newLines), 1);
    sec.body.style.setProperty("--orbit-ui-diff-digits", String(String(maxLine).length));
    sec.toggle?.setAttribute("aria-controls", sec.body.id);
    sec.tail = node(sec.body, "div", "orbit-ui-diff-tail");
    for (const text of fileNotes(file, { partial: settings.partial === true })) {
      const box = node(sec.tail, "div", "orbit-ui-diff-note");
      kit.iconBox(box, "info", "orbit-ui-diff-note-icon");
      node(box, "span", "orbit-ui-diff-note-text", text);
      const act = settings.noteAction;
      if (act && typeof act.onClick === "function") {
        kit.button(box, { label: act.label || "", icon: act.icon, variant: "link", size: "small", onClick: () => act.onClick(file) }).dataset.action = act.action || "note";
      }
    }
  }
  const stopReveal = sec => { sec.reveal?.cancel(); sec.reveal = null; };
  function openSection(sec) {
    sec.open = true;
    sec.el.classList.add("is-open");
    sec.toggle?.setAttribute("aria-expanded", "true");
    sec.controller.abort();
    sec.controller = childCtrl();
    if (!sec.body || sec.mode !== effMode()) { sec.body?.remove(); buildBody(sec); }
    sec.body.hidden = false;
  }
  function closeSection(sec) {
    stopReveal(sec);
    sec.open = false;
    sec.el.classList.remove("is-open");
    sec.toggle?.setAttribute("aria-expanded", "false");
    sec.controller.abort();
    if (sec.body) sec.body.hidden = true;
  }
  function toggleSection(sec, open, byUser) {
    if (disposed || sec.open === open) return queue;
    if (open) {
      openSection(sec);
      drawNow(sec, firstRows());
      if (byUser) { stopReveal(sec); sec.reveal = require("./loading").reveal([sec.body]); }
      enqueue(sec);
    } else closeSection(sec);
    if (byUser) settings.onToggle?.(sec.file, open);
    return queue;
  }
  function drawHeader(sec) {
    const { file } = sec, head = node(sec.el, "div", "orbit-ui-diff-file-head");
    const toggle = sec.toggle = node(head, "button", "orbit-ui-diff-file-toggle");
    toggle.type = "button";
    toggle.dataset.action = "toggle-file";
    toggle.setAttribute("aria-expanded", "false");
    kit.iconBox(toggle, "chevron-right", "orbit-ui-diff-chevron");
    const [icon, tone, label] = STATUS_MARKS[file.status] || STATUS_MARKS.modified;
    require("./controls").kind(toggle, { icon, tone, label: t(label) });
    const where = node(toggle, "span", "orbit-ui-diff-path");
    if (file.oldPath) { node(where, "span", "orbit-ui-diff-old", file.oldPath); node(where, "span", "orbit-ui-diff-arrow", "→").setAttribute("aria-hidden", "true"); }
    const slash = file.path.lastIndexOf("/");
    if (slash >= 0) node(where, "span", "orbit-ui-diff-dir", file.path.slice(0, slash + 1));
    node(where, "span", "orbit-ui-diff-name", file.path.slice(slash + 1));
    if (!file.binary && (file.additions || file.deletions)) {
      const stat = node(toggle, "span", "orbit-ui-diff-stat"), counts = statBlocks(file.additions, file.deletions);
      node(stat, "span", "is-added", `+${file.additions}`);
      node(stat, "span", "is-removed", `${MINUS}${file.deletions}`);
      const blocks = node(stat, "span", "orbit-ui-diff-blocks");
      blocks.setAttribute("aria-hidden", "true");
      for (let i = 0; i < STAT_BLOCKS; i++) {
        node(blocks, "span", `orbit-ui-diff-block ${i < counts.added ? "is-added" : i < counts.added + counts.removed ? "is-removed" : "is-neutral"}`);
      }
    }
    toggle.addEventListener("click", () => { void toggleSection(sec, !sec.open, true); });
    if (typeof settings.fileActions === "function") settings.fileActions(node(head, "span", "orbit-ui-diff-file-actions"), file);
  }
  function initiallyOpen(file, idx, opened) {
    const c = settings.open ?? "auto";
    if (typeof c === "function") return Boolean(c(file, idx));
    return c === "auto" ? idx === 0 || opened + unifiedCount(file) <= rowCap() : Boolean(c);
  }
  function addSection(file, opened) {
    const el = node(root, "section", "orbit-ui-diff-file");
    el.dataset.status = file.status;
    el.dataset.path = file.path;
    const sec = { file, el, open: false, toggle: null, body: null, tail: null, more: null, reveal: null, rows: [], drawn: 0, limit: 0, mode: "", partners: null, words: new WeakMap(), controller: childCtrl() };
    sections.push(sec);
    if (settings.fileHeader !== false) drawHeader(sec);
    if (settings.fileHeader === false || wantOpen.has(file.path) || initiallyOpen(file, sections.length - 1, opened)) openSection(sec);
    return sec;
  }
  function render() {
    run.abort();
    run = new AbortController();
    queue = Promise.resolve();
    for (const s of sections) stopReveal(s);
    sections = [];
    rendered = true;
    root.replaceChildren();
    root.dataset.mode = effMode();
    root.classList.toggle("mod-bare", settings.fileHeader === false);
    root.setAttribute("aria-label", settings.label || t("Changes"));
    if (!model.files.length) {
      node(root, "div", "orbit-ui-diff-empty", settings.emptyText || t(model.truncated ? "The rest of this diff was cut off." : "No text changes."));
      return queue;
    }
    const counter = { opened: 0 };
    let budget = firstRows(), i = 0;
    while (i < model.files.length && (budget > 0 || i === 0)) {
      const sec = addSection(model.files[i++], counter.opened);
      budget -= 1;
      if (!sec.open) continue;
      counter.opened += unifiedCount(sec.file);
      budget -= drawNow(sec, budget);
    }
    if (i < model.files.length) {
      const rest = model.files.slice(i), signal = run.signal, frame = require("../runtime/frame");
      queue = queue
        .then(() => (disposed || signal.aborted ? undefined : frame.frameScheduler(win).task(() =>
          frame.sliceWork(rest, f => { const s = addSection(f, counter.opened); if (s.open) { counter.opened += unifiedCount(f); enqueue(s); } }, sliceOpts(signal)), { signal })))
        .catch(err => { if (!disposed && !signal.aborted) report(err); });
    }
    for (const s of sections) if (s.open) enqueue(s);
    return queue;
  }
  function redrawOpen() {
    root.dataset.mode = effMode();
    let budget = firstRows();
    for (const s of sections) {
      s.controller.abort();
      s.body?.remove();
      s.body = null;
      if (!s.open) continue;
      openSection(s);
      budget -= drawNow(s, budget);
      enqueue(s);
    }
    return queue;
  }
  function awaitingMeasure() {
    if (reqMode() !== "auto" || typeof win?.ResizeObserver !== "function") { observer?.disconnect(); observer = null; measuredMode = null; return false; }
    if (!observer) {
      observer = new win.ResizeObserver(entries => {
        if (disposed) return;
        const w = entries.at(-1)?.contentRect?.width;
        if (!Number.isFinite(w)) return;
        const next = w >= DIFF_SPLIT_MIN_PX ? "split" : "unified";
        if (next === measuredMode && rendered) return;
        measuredMode = next;
        if (!rendered) render(); else redrawOpen();
      });
      observer.observe(root);
    }
    return measuredMode === null;
  }
  function set(input = {}) {
    if (disposed) return Promise.resolve();
    const next = input && typeof input === "object" ? input : {};
    if ("patch" in next || "files" in next || "hunks" in next) {
      data = Object.fromEntries(DATA_FIELDS.filter(n => n in next).map(n => [n, next[n]]));
      wantOpen = new Set();
    }
    settings = { ...settings, ...Object.fromEntries(Object.entries(next).filter(([n]) => !DATA_FIELDS.includes(n))) };
    model = inputFiles({ maxChars: settings.maxChars, ...data });
    if (awaitingMeasure()) {
      run.abort();
      for (const s of sections) stopReveal(s);
      sections = [];
      rendered = false;
      root.replaceChildren();
      return queue;
    }
    return render();
  }
  function setMode(mode) {
    if (disposed || !MODES.has(mode) || mode === reqMode()) return queue;
    settings = { ...settings, mode };
    return awaitingMeasure() ? queue : rendered ? redrawOpen() : render();
  }
  function openFile(path, open = true) {
    const sec = sections.find(s => s.file.path === path);
    if (sec) return toggleSection(sec, Boolean(open), false);
    if (open && model.files.some(f => f.path === path)) wantOpen.add(path); else wantOpen.delete(path);
    return queue;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    run.abort();
    for (const s of sections) { s.controller.abort(); stopReveal(s); }
    observer?.disconnect();
    observer = null;
    sections = [];
    root.remove();
  }
  set(options);
  return { el: root, get files() { return model.files; }, get truncated() { return model.truncated; }, get mode() { return effMode(); }, get ready() { return queue; }, set, setMode, open: openFile, dispose };
}

module.exports = { diffView, parsePatch, PATCH_MAX_CHARS, DIFF_FIRST_PAINT_ROWS, DIFF_SPLIT_MIN_PX, DIFF_LINE_MAX_CHARS };
