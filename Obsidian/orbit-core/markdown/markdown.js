"use strict";

const { createHash } = require("node:crypto");
const { archivedPath, hiddenPath, protectedPath, safePath, assertPhysicalPath, forgetPhysicalPaths, within } = require("../storage/vault-paths");
const { parseFenceOpen, isMathFenceLine, scanLineProtection } = require("./fences");
const { splitFrontmatter, bodyEquivalent, parseSimpleFrontmatterYaml } = require("./frontmatter");
let _docAst = null;
const safeSlice = (text, start, end) => (_docAst ||= require("./doc-ast")).safeSlice(text, start, end);

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STATES = Object.freeze(["backlog", "todo", "in-progress", "in-review", "done", "canceled"]);
const DEFAULT_SCOPE = Object.freeze({ version: 1, watchedFolders: Object.freeze([""]), excludedFolders: Object.freeze([]), maxFiles: 5000, maxFileBytes: 1048576 });
const QUOTE_PREFIX = /^(?:\s{0,3}> ?)+/;
const GFM_TABLE_SEP = /^\s*\|?(?:\s*:?-{2,}:?\s*\|)*\s*:?-{2,}:?\s*\|?\s*$/;
const PRIORITY_EMOJI = [["🔺", "urgent"], ["⏫", "high"], ["🔼", "medium"], ["🔽", "low"], ["⏬", "low"]];

const digest = text => createHash("sha256").update(String(text ?? "")).digest("hex");
function stableId(text) { const h = digest(text); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; }
const inScope = (p, scope, { isStore = null } = {}) => safePath(p) && !(typeof isStore === "function" && isStore(p))
  && !(scope?.excludedFolders || []).some(f => within(p, f)) && (scope?.watchedFolders || []).some(f => within(p, f));

function validateScope(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || value.version !== 1) throw new Error("Unsupported scan scope version.");
  for (const name of ["watchedFolders", "excludedFolders"]) {
    if (!Array.isArray(value[name]) || value[name].length > 100 || value[name].some(p => typeof p !== "string" || (p !== "" && !safePath(`${p}/scope.md`)))) {
      throw new Error(`Invalid ${name}; use safe vault-relative folder paths.`);
    }
  }
  return { ...DEFAULT_SCOPE, watchedFolders: [...new Set(value.watchedFolders)], excludedFolders: [...new Set(value.excludedFolders)] };
}
function endsWithUnescapedPipe(raw) {
  if (!raw.endsWith("|")) return false;
  let slashes = 0;
  for (let i = raw.length - 2; i >= 0 && raw[i] === "\\"; i--) slashes++;
  return slashes % 2 === 0;
}
function splitTableCells(line) {
  const raw = String(line ?? "").trim(), start = raw.startsWith("|") ? 1 : 0, end = endsWithUnescapedPipe(raw) ? raw.length - 1 : raw.length;
  const cells = [];
  let cur = "", inCode = false, tickLen = 0;
  for (let i = start; i < end; i++) {
    const ch = raw[i];
    if (ch === "\\" && !inCode && i + 1 < end && raw[i + 1] === "|") { cur += "|"; i++; continue; }
    if (ch === "`") {
      let run = 1;
      while (i + run < end && raw[i + run] === "`") run++;
      if (!inCode) { inCode = true; tickLen = run; } else if (run === tickLen) { inCode = false; tickLen = 0; }
      cur += raw.slice(i, i + run);
      i += run - 1;
      continue;
    }
    if (ch === "|" && !inCode) { cells.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}
const isGfmTableStart = (headerLine, sepLine) => Boolean(headerLine && sepLine && !isQuoteLine(sepLine) && String(headerLine).includes("|") && GFM_TABLE_SEP.test(String(sepLine)));
function calloutHeaderOf(line) {
  const m = /^ {0,3}>\s*\[!([^\]\n]+)\]([+-]?)(?:\s+(.*))?$/.exec(String(line ?? ""));
  return m ? { type: m[1].trim(), fold: m[2] || "", title: (m[3] || "").trim() } : null;
}
function stripColumns(line, width) {
  let col = 0, pos = 0;
  const text = String(line ?? "");
  while (pos < text.length && col < width) {
    if (text[pos] === " ") { col++; pos++; }
    else if (text[pos] === "\t") { col += 4 - (col % 4); pos++; }
    else break;
  }
  return text.slice(pos);
}

const scanContainerProtection = blockLines => scanLineProtection(Array.isArray(blockLines) ? blockLines : String(blockLines ?? "").split(/\r?\n/));

function hasConflictMarkers(raw) {
  const text = String(raw ?? "");
  if (!text.includes("<<<<<<<")) return false;
  let stage = 0;
  for (const line of text.split(/\r?\n/)) {
    if (/^<<<<<<<(?:[ \t]|$)/.test(line)) stage = 1;
    else if (stage === 1 && /^=======[ \t]*$/.test(line)) stage = 2;
    else if (stage === 2 && /^>>>>>>>(?:[ \t]|$)/.test(line)) return true;
  }
  return false;
}
const EMPTY_BOX = /^(?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+\[[^\]]\]\s*$/;
function safeBlockAnchorIndex(blockLines, preferredIndex = blockLines.length - 1, allowedIndices = null, precomputed = null) {
  const flags = precomputed || scanContainerProtection(blockLines), clamped = Math.max(0, Math.min(blockLines.length - 1, preferredIndex));
  const isSafe = idx => {
    if (idx < 0 || idx >= blockLines.length || (allowedIndices && !allowedIndices.has(idx)) || flags[idx]?.protected) return false;
    const stripped = String(flags[idx]?.stripped ?? blockLines[idx] ?? "").trim();
    if (!stripped) return EMPTY_BOX.test(blockLines[idx]);
    return !parseFenceOpen(stripped) && !isMathFenceLine(stripped) && !/^\s*<!--/.test(stripped);
  };
  if (isSafe(clamped)) return clamped;
  for (let i = clamped - 1; i >= 0; i--) if (isSafe(i)) return i;
  for (let i = clamped + 1; i < blockLines.length; i++) if (isSafe(i)) return i;
  return -1;
}

const indentWidth = line => /^\s*/.exec(line)[0].replace(/\t/g, "    ").length;
const listMarkerOf = line => /^( {0,3})([-*+]|\d+[.)])\s+(.*)$/.exec(line);
const headingOf = line => /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
const isQuoteLine = line => /^ {0,3}> ?/.test(line);
const CONTAINER_MARK = /^\s*(?:>|(?:[-*+]|\d+[.)])(?:\s|$))/;
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)\s*$/;

const ORBIT_ID = /<!--\s*orbit-id:([0-9a-f-]{36})\s*-->/;
const BLOCK_ID = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/;
const STILL_OPEN = "The code example or formula in this item is still open. Close it in the note, then try again; no text was changed.";
const NO_PLACE = "Orbit cannot give this item an ID of its own where it stands, so nothing was changed. Edit the item in its note, then try again.";
const quoteMarks = line => /^(?:[ \t]*> ?)+/.exec(line || "")?.[0] || "";
const quoteDepth = line => quoteMarks(line).replace(/[^>]/g, "").length;
const inQuote = line => (line || "").slice(quoteMarks(line).length).trim();
const standalone = line => /^\^([A-Za-z0-9-]+)$/.exec(inQuote(line))?.[1] || "";
function loneMarker(line) {
  const text = inQuote(line), hit = ORBIT_ID.exec(text);
  return hit?.[0] === text ? hit[1] : null;
}
function markLine(line, mark) {
  const at = BLOCK_ID.exec(line)?.index ?? line.length;
  return line.slice(0, at).trimEnd() + " " + mark + line.slice(at);
}
function idsBelow(lines, end) {
  const found = [];
  for (let at = end + 1; ; at++) {
    while (at < lines.length && !lines[at].trim()) at++;
    const id = quoteDepth(lines[at]) ? "" : standalone(lines[at]);
    if (!id || (lines[at + 1]?.trim() && !id.startsWith("orbit-"))) return found;
    found.push(at);
  }
}
function idBelow(lines, end) {
  const found = idsBelow(lines, end);
  return found.find(line => standalone(lines[line]).startsWith("orbit-")) ?? found.at(-1) ?? -1;
}
function ownContentEnd(lines, { start, end, bodyEnd = end }) {
  let at = Math.min(bodyEnd, end);
  while (at > start && !lines[at].replace(QUOTE_PREFIX, "").trim()) at--;
  return at;
}
function besideTable(lines, { start, end, home }) {
  const line = home ? end + 2 : idBelow(lines, end), text = lines[line] || "", id = standalone(text), depth = quoteDepth(lines[start]);
  if (!home) return id ? { anchor: id, line } : null;
  if (inQuote(lines[end + 1])) return null;
  const alongside = quoteDepth(text) === depth, markerId = alongside && loneMarker(text);
  if (markerId) return { markerId, line };
  return id.startsWith("orbit-") && (text[0] === "^" || (alongside && depth)) ? { anchor: id, line } : null;
}
function listAnchor(lines, node) {
  const { start, end } = node, slice = lines.slice(start, Math.max(end, node.ownLines.at(-1)) + 1), flags = scanContainerProtection(slice);
  const texts = new Set();
  let anchor = "", markerId = null, idLine = -1;
  for (const line of node.ownLines) {
    const text = lines[line];
    if (!standalone(text)) texts.add(line - start);
    if (flags[line - start]?.protected && !(line === start && EMPTY_BOX.test(text.replace(ORBIT_ID, "")))) continue;
    const hit = BLOCK_ID.exec(text);
    if (hit && !anchor) { anchor = hit[1]; idLine = line; }
    markerId ||= ORBIT_ID.exec(text)?.[1];
  }
  const place = texts.has(idLine - start) ? idLine - start : safeBlockAnchorIndex(slice, node.firstEnd - start, texts, flags);
  return { anchor, markerId, idLine, anchorLine: place >= 0 ? start + place : idLine >= 0 ? idLine : ownContentEnd(lines, node) };
}
function textAnchor(lines, node) {
  const heading = node.type === "heading", text = heading ? lines[node.start] : node.ownText;
  const anchor = BLOCK_ID.exec(text)?.[1] || "", markerId = ORBIT_ID.exec(text)?.[1];
  let anchorLine = node.ownEnd ?? node.start, idLine = anchor ? anchorLine : -1;
  if (!anchor && !node.home) {
    idLine = idBelow(lines, node.ownEnd);
    if (heading && idLine >= 0) anchorLine = idLine;
  }
  if (!heading) while (anchorLine > node.start && standalone(lines[anchorLine])) anchorLine--;
  return { anchor: anchor || standalone(lines[idLine]), markerId, idLine, anchorLine };
}
function blockAnchor(lines, node) {
  const { type, start, end, known = "" } = node;
  if (type === "document" || type === "blockquote") return { anchor: "", markerId: null, effectiveEnd: end, anchorLine: node.ownEnd ?? start, linkId: known, inItem: false };
  let anchor = "", markerId = null, idLine = -1, anchorLine = end;
  if (type === "table") {
    markerId = ORBIT_ID.exec(lines.slice(start, end + 1).join("\n"))?.[1];
    const beside = markerId ? null : besideTable(lines, node);
    if (beside) ({ anchor = "", markerId = null, line: idLine } = beside);
    if (beside) anchorLine = idLine;
  } else ({ anchor, markerId, idLine, anchorLine } = (type === "list" ? listAnchor : textAnchor)(lines, node));
  let effectiveEnd = Math.max(end, idLine, anchorLine);
  if (anchor && !markerId && (standalone(lines[idLine]) || type === "heading") && !inQuote(lines[idLine + 1]) && quoteDepth(lines[idLine + 2]) === quoteDepth(lines[idLine])) {
    markerId = loneMarker(lines[idLine + 2]);
    if (markerId) effectiveEnd = Math.max(effectiveEnd, idLine + 2);
  }
  return { anchor, markerId, effectiveEnd, anchorLine: type === "heading" && node.home ? start : anchorLine, linkId: known || anchor, inItem: node.inItem };
}

function sourceBlock(raw, source) {
  const edit = require("./source-lines").editableLines(raw, source.line, source.endLine), actual = edit.lines.join("\n");
  if (actual !== source.text || digest(actual) !== source.hash) throw new Error("Source paragraph changed. Refresh and review before editing.");
  return edit;
}

function pinBlockAnchor({ lines, following, replaceLine }, record) {
  const { id, source } = record, { structure } = source;
  if (source.stable) return;
  const index = (source.anchorLine ?? source.primaryLine ?? source.endLine) - source.line;
  const line = lines[index], prefix = quoteMarks(line), between = prefix.trimEnd(), marker = `<!-- orbit-id:${id} -->`, list = structure === "list";
  const marks = quoteMarks(lines[0]), content = lines[0].slice(marks.length), item = /^\s*(?:[-*+]|\d+[.)])\s+/.exec(content)?.[0] || "", inside = marks + " ".repeat(item.replace(/\t/g, "    ").length);
  const apart = structure === "heading" && !prefix && !source.inItem;
  if (standalone(line) || (apart && BLOCK_ID.test(lines[0]))) {
    replaceLine(index, [line, between, (list ? inside : standalone(line) ? line.slice(0, line.indexOf("^")) : prefix) + marker]);
    return;
  }
  const named = Boolean(source.linkId || source.inItem), mark = named ? marker : "^orbit-" + id;
  if (structure === "table" || apart) {
    const table = structure === "table", at = table ? lines.length : index + 1;
    const lead = table && named ? marks + /^\s*/.exec(content)[0] : prefix, insert = table ? [between, lead + mark] : [lead + mark];
    const next = lines[at] ?? following;
    if (inQuote(next) || quoteDepth(next) > quoteDepth(line)) insert.push(between);
    replaceLine(at - 1, [lines[at - 1], ...insert]);
    return;
  }
  const flags = scanContainerProtection(lines), safe = safeBlockAnchorIndex(lines, index, list ? new Set([index]) : null, flags);
  if (safe >= 0) {
    if (BLOCK_ID.exec(lines[safe])?.[1] !== "orbit-" + id) lines[safe] = markLine(lines[safe], BLOCK_ID.test(lines[safe]) ? marker : mark);
  } else {
    const at = list ? index : lines.length - 1;
    if (flags[at]?.open) throw new Error(STILL_OPEN);
    if (named) throw new Error(NO_PLACE);
    replaceLine(at, [lines[at], inside + mark]);
  }
}

function pinQuote({ lines, replaceLine }, marker) {
  const flags = scanContainerProtection(lines), last = lines.length - 1, plain = lines.map(line => (inQuote(line) ? line.slice(quoteMarks(line).length) : ""));
  const marks = quoteMarks(lines[0]), callout = calloutHeaderOf("> " + inQuote(lines[0])), at = callout ? lines.findIndex((line, i) => i > 0 && quoteDepth(line)) : 0;
  const takesMark = line => (!flags[line].protected || (flags[line].inComment && !flags[line].open)) && quoteDepth(lines[line]) === quoteDepth(marks)
    && !standalone(lines[line]) && !EMPTY_BOX.test(lines[line].replace(BLOCK_ID, "")) && !isGfmTableStart(plain[line], plain[line + 1]);
  if (at < 0) replaceLine(0, [lines[0], marks + marker]);
  else if (takesMark(at)) lines[at] = markLine(lines[at], marker);
  else if (callout) replaceLine(0, [lines[0], marks + marker, marks.trimEnd()]);
  else if (flags[last].open) throw new Error(STILL_OPEN);
  else replaceLine(last, [lines[last], marks.trimEnd(), marks + marker]);
}
function quoteAt(nodes, line) {
  let quote = null;
  for (const node of nodes) {
    if (node.start > line) break;
    if (node.type === "blockquote" && node.end >= line && node.start !== quote?.start) quote = node;
  }
  return quote;
}

function nameHomes(lines, nodes) {
  if (!lines.some(line => line.includes("^"))) return;
  const ids = new Map(), runs = new Int32Array(lines.length);
  for (let i = 0; i < lines.length; i++) runs[i] = i && lines[i].trim() && lines[i - 1].trim() ? runs[i - 1] : i;
  const homeOf = node => node.home || node, keyOf = (home, line) => (home.type === "blockquote" ? runs[line] : home.type === "list" ? -1 - home.start : null);
  for (const node of nodes) {
    const { type, start } = node, home = homeOf(node), key = keyOf(home, start), single = type === "heading" || node.callout || (type === "list" && node.ownLines[1] !== start + 1);
    const text = type === "paragraph" ? node.ownText : single ? lines[start] : "", title = type === "paragraph" && /^\[!/.test(text) ? lines[start] : "";
    const id = key === null ? "" : (BLOCK_ID.exec(text) || BLOCK_ID.exec(title))?.[1];
    if (id && (home.type === "blockquote" || !ids.has(key))) ids.set(key, id);
  }
  for (const node of nodes) {
    if (node.type !== "blockquote" || node.home) continue;
    const id = standalone(lines[idsBelow(lines, node.end).at(-1) ?? node.end + 1]);
    if (id) ids.set(runs[node.end], id);
  }
  for (const node of nodes) node.known = ids.get(keyOf(homeOf(node), node.start));
}

function structuralBlocks(lines) {
  const source = Array.from(lines), nodes = [];
  const flags = source.some(l => /```|~~~|\$\$|<!--|%%/.test(l)) ? scanLineProtection(source) : null;
  const blank = ({ text, line, level = 0 }) => {
    const flag = flags?.[line];
    if (!text.trim() || !flag?.inComment) return !text.trim();
    if (flag.hidden && inQuote(flag.comments.reduceRight((rest, [from, to]) => rest.slice(0, from) + rest.slice(to), source[line]))) return false;
    const { open } = flags[line - 1] || {};
    return !CONTAINER_MARK.test(text) || Boolean(open && open.scope.length <= level);
  };
  const trimEnd = (rows, start, end) => { while (end > start && blank(rows[end])) end--; return end; };
  const rich = row => flags?.[row.line]?.isFenceEdge && (parseFenceOpen(row.text) || isMathFenceLine(row.text));
  const richEnd = (rows, start) => {
    const first = flags[rows[start].line];
    if (!first.fenceOpen) return start;
    for (let end = start + 1; end < rows.length; end++) {
      const current = flags[rows[end].line];
      if (current.open === first.open) continue;
      return current.fenceClose && current.inFence === first.inFence ? end : end - 1;
    }
    return rows.length - 1;
  };
  const anchorOf = (node, firstPass) => {
    const slice = source.slice(node.start, node.end + 1);
    let preferred = node.type === "list" ? node.firstEnd - node.start : slice.length - 1;
    if (node.type !== "list" && firstPass) {
      const passLines = firstPass.rows.slice(firstPass.start, firstPass.end + 1).map(r => r.text);
      const local = safeBlockAnchorIndex(passLines, passLines.length - 1);
      preferred = (local >= 0 ? firstPass.rows[firstPass.start + local].line : firstPass.rows[firstPass.end].line) - node.start;
    }
    const local = safeBlockAnchorIndex(slice, preferred);
    return local >= 0 ? node.start + local : node.end;
  };

  let ended = null;
  function* parse(rows, parent, insideList) {
    const headings = [], quoted = Boolean(parent?.quoted) || (parent?.type === "blockquote" && !parent.home), around = parent?.home || parent;
    let i = 0;
    const add = (type, start, end, ownText, extra = {}) => {
      const node = { type, start: rows[start].line, end: rows[end].line, anchorLine: rows[end].line, ownText, parent: headings.at(-1) || parent, quoted, home: type === "list" && !quoted ? null : around, inItem: parent?.type === "list" && (type === "table" || type === "heading"), ...extra };
      const firstPass = insideList && type !== "list" ? { rows, start, end } : null;
      Object.defineProperty(node, "anchorLine", {
        configurable: true, enumerable: true,
        get() { const v = anchorOf(node, firstPass); Object.defineProperty(node, "anchorLine", { value: v, writable: true, enumerable: true, configurable: true }); return v; },
        set(v) { Object.defineProperty(node, "anchorLine", { value: v, writable: true, enumerable: true, configurable: true }); },
      });
      nodes.push(node);
      return node;
    };
    const isParaStop = (idx) => {
      const t = rows[idx].text;
      return blank(rows[idx]) || headingOf(t) || listMarkerOf(t) || isQuoteLine(t) || rich(rows[idx])
        || SETEXT_UNDERLINE.test(t) || indentWidth(t) >= 4
        || (idx + 1 < rows.length && !blank(rows[idx + 1]) && isGfmTableStart(t, rows[idx + 1].text));
    };

    while (i < rows.length) {
      const text = rows[i].text;
      if (blank(rows[i])) { i++; continue; }
      if (rich(rows[i])) { i = richEnd(rows, i) + 1; continue; }
      if (indentWidth(text) >= 4) { i++; continue; }

      const h = headingOf(text);
      const setext = !h && i + 1 < rows.length && !blank(rows[i + 1]) && SETEXT_UNDERLINE.test(rows[i + 1].text) && !listMarkerOf(text) && !isQuoteLine(text) && !isGfmTableStart(text, rows[i + 1].text);
      if (h || setext) {
        const level = h ? h[1].length : rows[i + 1].text.trim()[0] === "=" ? 1 : 2;
        while (headings.length && headings.at(-1).level >= level) headings.pop().end = rows[Math.max(0, i - 1)].line;
        headings.push(add("heading", i, rows.length - 1, h ? h[2] : text, { level, ownEnd: rows[i + (setext ? 1 : 0)].line }));
        i += setext ? 2 : 1;
        continue;
      }
      if (i + 1 < rows.length && !blank(rows[i + 1]) && isGfmTableStart(text, rows[i + 1].text)) {
        let end = i + 1;
        while (end + 1 < rows.length) {
          const next = rows[end + 1].text;
          if (blank(rows[end + 1]) || !next.includes("|") || rich(rows[end + 1]) || headingOf(next) || isQuoteLine(next) || listMarkerOf(next)) break;
          end++;
        }
        const header = splitTableCells(text);
        add("table", i, end, header.join(" | "), { columns: header.length });
        i = end + 1;
        continue;
      }
      if (isQuoteLine(text)) {
        let end = i;
        while (end + 1 < rows.length && (isQuoteLine(rows[end + 1].text) || (!rows[end + 1].text.trim() && isQuoteLine(rows[end + 2]?.text || "")))) end++;
        const callout = calloutHeaderOf(text);
        const children = rows.slice(i, end + 1).map((r, idx) => ({ ...r, text: idx === 0 && callout ? (callout.title || "") : r.text.replace(/^ {0,3}> ?/, ""), level: r.level + 1 }));
        const node = add("blockquote", i, end, callout ? text.replace(/^ {0,3}> ?/, "") : children[0].text, { callout: callout || null, ...(ended?.end === rows[i].line - 1 && { home: ended.home || ended }) });
        yield parse(callout ? children.slice(1) : children, node, insideList);
        i = end + 1;
        continue;
      }
      const marker = listMarkerOf(text);
      if (marker) {
        const width = marker[0].length - marker[3].length, base = marker[1].length;
        let end = i;
        while (end + 1 < rows.length) { const next = rows[end + 1]; if (!blank(next) && indentWidth(next.text) <= base) break; end++; }
        end = trimEnd(rows, i, end);
        const node = add("list", i, end, marker[3], { checkbox: /^\[([^\]])\]\s+/.exec(marker[3])?.[1] ?? null });
        const children = rows.slice(i + 1, end + 1).map(r => ({ ...r, text: stripColumns(r.text, width), level: r.level + 1 }));
        const childStart = nodes.length, firstBody = marker[3].replace(/^\[[^\]]\]\s+/, "");
        const openRich = parseFenceOpen(firstBody) || isMathFenceLine(firstBody);
        yield parse(openRich ? [{ text: firstBody, line: rows[i].line, level: rows[i].level + 1 }, ...children] : children, node, true);
        node.firstEnd = node.start;
        node.ownLines = [node.start];
        for (let idx = childStart; idx < nodes.length; idx++) {
          const child = nodes[idx];
          if (child.parent !== node || child.follows) continue;
          if (child.type !== "paragraph") {
            if (child.type === "list") node.bodyEnd = Math.min(node.bodyEnd ?? node.end, child.start - 1);
            continue;
          }
          node.ownText += `\n${child.ownText}`;
          if (child.start === node.start + 1) node.firstEnd = child.ownEnd;
          for (let l = child.start; l <= child.ownEnd; l++) node.ownLines.push(l);
        }
        if (ended?.end !== node.end) ended = node;
        i = end + 1;
        continue;
      }
      let end = i;
      while (end + 1 < rows.length && !isParaStop(end + 1)) end++;
      const ownEnd = end;
      while (end + 1 < rows.length) {
        let next = end + 1;
        if (blank(rows[next])) next++;
        if (next >= rows.length || blank(rows[next]) || !rich(rows[next])) break;
        end = richEnd(rows, next);
      }
      const { line } = rows[i], id = ownEnd === i && ended?.end === line - 1 ? standalone(source[line]) : "", follows = id && !(insideList && id.startsWith("orbit-")) ? ended : null;
      follows?.ownLines.push(line);
      add("paragraph", i, end, rows.slice(i, ownEnd + 1).map(r => r.text).join("\n"), { ownEnd: rows[ownEnd].line, ...(follows && { follows, home: follows.home || follows }) });
      i = end + 1;
    }
  }
  const stack = [parse(source.map((text, line) => ({ text, line, level: 0 })), null, false)];
  while (stack.length) {
    const step = stack.at(-1).next();
    if (step.done) stack.pop();
    else stack.push(step.value);
  }
  for (const node of nodes) while (node.end > node.start && blank({ text: source[node.end], line: node.end })) node.end--;
  nameHomes(source, nodes);
  return nodes;
}

const checkState = box => (box === null ? "backlog" : /x/i.test(box) ? "done" : box === "-" ? "canceled" : box === "/" ? "in-progress" : "todo");
const emojiPriority = text => PRIORITY_EMOJI.find(([emoji]) => text.includes(emoji))?.[1] || "";
const plainLine = text => text.replace(/(`+)[\s\S]*?\1|<!--[\s\S]*?(?:-->|$)|\[\[[^\]]*\]\]|!?\[[^\]]*\]\([^)]*\)/g, m => " ".repeat(m.length));
function validIsoDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const utc = value.getUTCHours() === 0 && value.getUTCMinutes() === 0
      && value.getUTCSeconds() === 0 && value.getUTCMilliseconds() === 0;
    const y = utc ? value.getUTCFullYear() : value.getFullYear();
    const mo = (utc ? value.getUTCMonth() : value.getMonth()) + 1;
    const d = utc ? value.getUTCDate() : value.getDate();
    return `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof value === "string" ? value : "");
  if (!m) return "";
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return dt.getUTCFullYear() === +m[1] && dt.getUTCMonth() === +m[2] - 1 && dt.getUTCDate() === +m[3] ? m[0] : "";
}

function todoRecords(path, body, offset, hashes) {
  const lines = body.split(/\r?\n/), nodes = structuralBlocks(lines), records = [], provisional = [], duplicate = new Map();
  const headingText = node => node.ownText.replace(/<!--[\s\S]*?(?:-->|$)/g, " ").replace(/\s+\^[A-Za-z0-9-]+\s*$/, "").replace(/\s+/g, " ").trim();
  for (const node of nodes) {
    if (node.type !== "list" || node.checkbox === null) continue;
    const checkbox = node.checkbox, primary = lines[node.start];
    const { effectiveEnd, anchor: foundAnchor, markerId: foundMarkerId, anchorLine: blockAnchorLine, linkId, inItem } = blockAnchor(lines, node);
    const block = lines.slice(node.start, effectiveEnd + 1).join("\n");
    if (Buffer.byteLength(block, "utf8") > 65536) throw new Error("A checkbox block exceeds 64 KiB; split it before indexing.");
    const explicit = foundAnchor.startsWith("orbit-") && ID.test(foundAnchor.slice(6)) ? foundAnchor.slice(6) : ID.test(foundMarkerId || "") ? foundMarkerId : null;
    const clean = node.ownText.replace(/^\[[^\]]\]\s+/, "").replace(/<!--\s*orbit-(?:status:[a-z-]+|id:[0-9a-f-]{36})\s*-->/g, "").replace(BLOCK_ID, "");
    const key = `${path}\0${foundAnchor || clean.replace(/\s+/g, " ").trim()}`, nth = duplicate.get(key) || 0;
    duplicate.set(key, nth + 1);
    const inlineStatus = /<!--\s*orbit-status:([a-z-]+)\s*-->/.exec(primary)?.[1], checkStatus = checkState(checkbox);
    const status = /x/i.test(checkbox) ? "done" : STATES.includes(inlineStatus) ? inlineStatus : checkStatus;
    const title = safeSlice(clean.split("\n")[0].replace(/\s+\^[A-Za-z0-9-]+\s*$/, "").replace(/\s+/g, " ").trim(), 0, 300) || "Untitled";
    const trail = [];
    for (let p = node.parent; p; p = p.parent) if (p.type === "heading") trail.unshift(p);
    const dueHit = /📅\s*(\d{4}-\d\d-\d\d)/.exec(plainLine(node.ownText))?.[1] || "";
    const record = {
      id: explicit || stableId(`${key}\0${nth}`), kind: "task", nativeKind: "todo", parentId: "", depth: 0,
      values: {
        title, description: "", status, priority: emojiPriority(plainLine(primary)) || "none",
        labels: [], project: "", cycle: "", due: validIsoDate(dueHit), note: path,
        parentId: "", blockedBy: [], archived: false, rank: offset + node.start,
      },
      source: {
        path, ...hashes, line: offset + node.start, primaryLine: offset + node.start,
        anchorLine: offset + blockAnchorLine, endLine: offset + effectiveEnd, blockId: foundAnchor, linkId, inItem,
        text: block, hash: digest(block), checkbox, checkStatus, managed: false,
        stable: Boolean(explicit), structure: "list", headings: trail.map(headingText).filter(Boolean),
      },
      heads: [hashes.documentHash],
    };
    node.record = record;
    records.push(record);
    if (!explicit) provisional.push({ record, key, nth });
  }
  const persistent = records.filter(r => r.source.stable).map(r => r.id), used = new Set(persistent);
  if (used.size !== persistent.length) throw new Error("Duplicate task IDs or multiple primary anchors; keep both and resolve before editing.");
  for (const e of provisional) {
    let { nth } = e;
    while (used.has(e.record.id)) e.record.id = stableId(`${e.key}\0${++nth}`);
    used.add(e.record.id);
  }
  for (const node of nodes) {
    if (!node.record) continue;
    let p = node.parent;
    while (p && !p.record) p = p.parent;
    node.record.parentId = node.record.values.parentId = p?.record.id || "";
    node.record.depth = p ? p.record.depth + 1 : 0;
  }
  return records;
}

function linkChildren(records) {
  const { isTask, parentsOf } = require("../tasks/task-tree"), byId = new Map(records.map(r => [r.id, r]));
  for (const r of records) {
    r.childIds = [];
    r.progress = { done: 0, total: 0 };
    r.relatedIds = [];
  }
  const relate = (r, id) => {
    if (id !== r.id && !r.relatedIds.includes(id)) r.relatedIds.push(id);
  };
  for (const r of records) {
    for (const id of Array.isArray(r.values.related) ? r.values.related : []) {
      if (typeof id !== "string" || !id) continue;
      relate(r, id);
      const other = byId.get(id);
      if (isTask(other)) relate(other, r.id);
    }
  }
  const parents = parentsOf(records);
  for (const r of records) {
    const p = byId.get(parents.get(r.id));
    if (!p) continue;
    p.childIds.push(r.id);
    if (isTask(r) && r.values.status !== "canceled" && !r.values.archived) {
      p.progress.total++;
      if (r.values.status === "done") p.progress.done++;
    }
  }
  return records;
}

function scanMarkdown(path, raw, parseYaml = parseSimpleFrontmatterYaml, { taskRecords = null, isStore = null, skipKinds = [] } = {}) {
  if (!safePath(path)) return [];
  if (hasConflictMarkers(raw)) throw new Error("Conflict markers in source; no task edits or index overwrite allowed.");
  const { properties, body, offset } = splitFrontmatter(raw, parseYaml);
  if (/\.excalidraw\.md$/i.test(path) || Object.prototype.hasOwnProperty.call(properties, "excalidraw-plugin")) return [];
  const hashes = { documentHash: digest(raw), editorHash: digest(String(raw).replace(/\r\n/g, "\n").replace(/^\uFEFF/, "")) };
  if (typeof taskRecords === "function") {
    const custom = taskRecords(path, raw, properties, hashes);
    if (Array.isArray(custom)) return linkChildren(custom);
  }
  if (skipKinds.includes(properties.orbit_kind) || (typeof isStore === "function" && isStore(path))) return [];
  return linkChildren(todoRecords(path, body, offset, hashes));
}

function patchBlock(raw, record, patch = {}) {
  const source = record.source;
  if (digest(raw) !== source.documentHash) throw new Error("Source document changed. Refresh before editing; no other identical paragraph was selected.");
  const edit = sourceBlock(raw, source), blockLines = edit.lines;
  const primaryIndex = Math.max(0, Math.min(blockLines.length - 1, (source.primaryLine ?? source.line) - source.line));
  const checkbox = /^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+)\[[^\]]\]/, isCheckboxLine = checkbox.test(blockLines[primaryIndex]);
  if ((patch.title !== undefined || patch.status !== undefined) && !isCheckboxLine) throw new Error("Source paragraph changed. Refresh and review before editing.");

  if (isCheckboxLine) {
    let block = blockLines[primaryIndex];
    if (patch.title !== undefined && (typeof patch.title !== "string" || !patch.title.trim() || /[\r\n]/.test(patch.title))) throw new Error("Task titles must be one nonempty line.");
    if (patch.title !== undefined && patch.title.trim() !== String(record.values?.title ?? "").trim()) {
      const marker = /^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+\[[^\]]\]\s+)/.exec(block)?.[1] || "";
      const anchor = /\s+\^[A-Za-z0-9-]+\s*$/.exec(block)?.[0] || "";
      const inner = block.slice(marker.length, block.length - anchor.length), masked = inner.replace(/(`+)[\s\S]*?\1/g, m => " ".repeat(m.length));
      const annotations = [...masked.matchAll(/\s*<!--[\s\S]*?-->/g)].map(m => inner.slice(m.index, m.index + m[0].length));
      if (masked.replace(/\s*<!--[\s\S]*?-->/g, "").replace(/\s+/g, " ").trim().length > 300) throw new Error("This checkbox is longer than its title shows. Edit it in its note.");
      block = `${marker}${patch.title.trim()}${annotations.join("")}${anchor}`;
    }
    if (patch.status !== undefined) {
      if (!STATES.includes(patch.status)) throw new Error("Unknown task status.");
      block = block.replace(checkbox, `$1[${patch.status === "done" ? "x" : " "}]`).replace(/\s*<!--\s*orbit-status:[a-z-]+\s*-->/g, "");
      if (!["todo", "done"].includes(patch.status)) {
        const anchor = /\s+\^[A-Za-z0-9-]+\s*$/.exec(block)?.[0] || "";
        block = `${anchor ? block.slice(0, -anchor.length) : block} <!-- orbit-status:${patch.status} -->${anchor}`;
      }
    }
    blockLines[primaryIndex] = block;
  }

  pinBlockAnchor(edit, record);
  return edit.render();
}

module.exports = {
  DEFAULT_SCOPE, STATES, digest, stableId, safePath, archivedPath, hiddenPath, protectedPath, assertPhysicalPath, forgetPhysicalPaths,
  within, inScope, validateScope, splitFrontmatter, bodyEquivalent, splitTableCells, calloutHeaderOf, structuralBlocks,
  scanContainerProtection, hasConflictMarkers, blockAnchor, quoteAt, sourceBlock, pinBlockAnchor, pinQuote, scanMarkdown, patchBlock, linkChildren, emojiPriority, checkState, validIsoDate,
};
