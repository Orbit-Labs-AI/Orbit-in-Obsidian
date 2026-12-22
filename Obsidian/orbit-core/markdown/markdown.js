"use strict";

const { createHash } = require("node:crypto");
const { archivedPath, hiddenPath, protectedPath, safePath, assertPhysicalPath, forgetPhysicalPaths, within } = require("../storage/vault-paths");
const { parseFenceOpen, isFenceClose, isMathFenceLine, opensMathBlock, closesMathBlock, obsidianCommentMarks, startsObsidianComment } = require("./fences");
const { splitFrontmatter, bodyEquivalent, parseSimpleFrontmatterYaml } = require("./frontmatter");
let _docAst = null;
const safeSlice = (text, start, end) => (_docAst ||= require("./doc-ast")).safeSlice(text, start, end);

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STATES = Object.freeze(["backlog", "todo", "in-progress", "in-review", "done", "canceled"]);
const DEFAULT_SCOPE = Object.freeze({ version: 1, watchedFolders: Object.freeze([""]), excludedFolders: Object.freeze([]), maxFiles: 5000, maxFileBytes: 1048576 });
const QUOTE_PREFIX = /^(?:\s{0,3}> ?)+/, LIST_ITEM_PREFIX = /^(\s*(?:[-*+]|\d+[.)])\s+)(\[[^\]]\]\s+)?(.*)$/;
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
const isGfmTableStart = (headerLine, sepLine) => Boolean(headerLine && sepLine && String(headerLine).includes("|") && GFM_TABLE_SEP.test(String(sepLine)));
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

function containerProtection(blockLines, wholeDocument) {
  const rawLines = Array.isArray(blockLines) ? blockLines : String(blockLines ?? "").split(/\r?\n/);
  if (!rawLines.length) return [];
  const dequoted = rawLines.map(l => String(l ?? "").replace(QUOTE_PREFIX, ""));
  const listHead = wholeDocument ? null : LIST_ITEM_PREFIX.exec(dequoted[0] || "");
  const listWidth = listHead ? listHead[1].replace(/\t/g, "    ").length : 0;
  const checkboxExtra = listHead?.[2] ? listHead[2].replace(/\t/g, "    ").length : 0;
  const unwrapped = dequoted.map((l, idx) => (idx === 0 ? (listHead ? listHead[3] : l) : (listWidth ? stripColumns(l, listWidth) : l)));
  const flags = new Array(rawLines.length);
  let fence = null, fenceExtra = 0, inComment = false, hidden = false;
  for (let i = 0; i < unwrapped.length; i++) {
    const line = unwrapped[i], flag = { protected: false, fenceOpen: false, fenceClose: false, comment: false, hidden: false, stripped: line };
    if (fence) {
      flag.protected = true;
      const closed = fence.char === "$" ? closesMathBlock(line) : isFenceClose(line, fence) || (fenceExtra > 0 && isFenceClose(stripColumns(line, fenceExtra), fence));
      if (closed) { fence = null; fenceExtra = 0; flag.fenceClose = true; }
      flags[i] = flag;
      continue;
    }
    if (inComment) { flag.protected = flag.comment = true; if (line.includes("-->")) inComment = false; flags[i] = flag; continue; }
    if (hidden) { flag.protected = flag.comment = flag.hidden = true; if (obsidianCommentMarks(line) % 2) hidden = false; flags[i] = flag; continue; }
    if (/^\s*<!--/.test(line)) { flag.protected = flag.comment = true; if (!line.includes("-->")) inComment = true; flags[i] = flag; continue; }
    let cand = line, nextExtra = checkboxExtra;
    if (!parseFenceOpen(cand) && !isMathFenceLine(cand)) {
      const nested = i > 0 || wholeDocument ? LIST_ITEM_PREFIX.exec(line) : null;
      if (nested) { cand = nested[3]; nextExtra = nested[1].replace(/\t/g, "    ").length + (nested[2] ? nested[2].replace(/\t/g, "    ").length : 0); }
      else if (checkboxExtra > 0 && i > 0) { const extra = stripColumns(line, checkboxExtra); if (parseFenceOpen(extra) || isMathFenceLine(extra)) cand = extra; }
    }
    const open = parseFenceOpen(cand);
    if (open) { flag.protected = flag.fenceOpen = true; fence = open; fenceExtra = nextExtra; flags[i] = flag; continue; }
    if (isMathFenceLine(cand)) {
      flag.protected = true;
      if (opensMathBlock(cand)) { flag.fenceOpen = true; fence = { char: "$", length: 2, marker: "$$" }; fenceExtra = nextExtra; }
      else flag.fenceClose = true;
      flags[i] = flag;
      continue;
    }
    if (obsidianCommentMarks(line) % 2) { hidden = true; if (startsObsidianComment(cand)) flag.protected = flag.comment = flag.hidden = true; }
    flags[i] = flag;
  }
  return flags;
}
const scanContainerProtection = blockLines => containerProtection(blockLines, false);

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
function safeBlockAnchorIndex(blockLines, preferredIndex = blockLines.length - 1, allowedIndices = null, precomputed = null) {
  const flags = precomputed || scanContainerProtection(blockLines), clamped = Math.max(0, Math.min(blockLines.length - 1, preferredIndex));
  const isSafe = idx => {
    if (idx < 0 || idx >= blockLines.length || (allowedIndices && !allowedIndices.has(idx)) || flags[idx]?.protected) return false;
    const stripped = String(flags[idx]?.stripped ?? blockLines[idx] ?? "").trim();
    return Boolean(stripped && !parseFenceOpen(stripped) && !isMathFenceLine(stripped) && !/^\s*<!--/.test(stripped));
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
const isRemarkStart = line => /^\s*<!--/.test(line);
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)\s*$/;

const ORBIT_ID = /<!--\s*orbit-id:([0-9a-f-]{36})\s*-->/;
const BLOCK_ID = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/;
const standalone = line => /^\^([A-Za-z0-9-]+)$/.exec((line || "").replace(QUOTE_PREFIX, "").trim())?.[1] || "";
function blockAnchor(lines, node) {
  const { type, start, end } = node;
  let effectiveEnd = end, anchorLine = node.ownEnd ?? start, anchor = "", markerId = null;
  if (type === "document" || type === "blockquote") return { anchor, markerId, effectiveEnd, anchorLine };
  if (type === "list") {
    const slice = lines.slice(start, end + 1), flags = scanContainerProtection(slice);
    const own = new Set(node.ownLines.map(i => i - start));
    for (const local of own) {
      if (flags[local]?.protected) continue;
      const hit = BLOCK_ID.exec(slice[local]);
      if (hit && !anchor) { anchor = hit[1]; anchorLine = start + local; }
      markerId ||= ORBIT_ID.exec(slice[local])?.[1];
    }
    if (!anchor) {
      const local = safeBlockAnchorIndex(slice, node.firstEnd - start, own, flags);
      anchorLine = local < 0 ? end : start + local;
    }
  } else {
    const text = type === "table" ? lines.slice(start, end + 1).join("\n") : type === "paragraph" ? node.ownText : lines[start];
    if (type !== "table") anchor = BLOCK_ID.exec(text)?.[1] || "";
    markerId = ORBIT_ID.exec(text)?.[1];
  }
  if (!anchor && !markerId) {
    const after = type === "heading" ? node.ownEnd : end;
    const gap = !lines[after + 1]?.trim();
    const next = after + (gap ? 2 : 1);
    const own = type !== "list" || (gap ? node.parent?.type !== "list" : !node.endsWithChild);
    if (own && standalone(lines[next]) && (lines[next].match(QUOTE_PREFIX)?.[0] || "") === (lines[start].match(QUOTE_PREFIX)?.[0] || "")) {
      anchor = standalone(lines[next]);
      anchorLine = next;
      effectiveEnd = Math.max(end, next);
    }
  }
  if (anchor && !markerId && (standalone(lines[anchorLine]) || type === "heading") && !lines[anchorLine + 1]?.trim()) {
    const marker = lines[anchorLine + 2]?.replace(QUOTE_PREFIX, "").trim();
    const hit = marker && ORBIT_ID.exec(marker);
    if (hit && hit[0] === marker) {
      markerId = hit[1];
      effectiveEnd = Math.max(effectiveEnd, anchorLine + 2);
    }
  }
  return { anchor, markerId, effectiveEnd, anchorLine };
}

function pinBlockAnchor(lines, record, following) {
  const { id, source } = record;
  if (source.stable) return;
  const index = (source.anchorLine ?? source.primaryLine ?? source.endLine) - source.line;
  const line = lines[index], prefix = line?.match(QUOTE_PREFIX)?.[0] || "";
  const marker = `<!-- orbit-id:${id} -->`;
  if (standalone(line) || (source.structure === "heading" && source.blockId)) {
    const indent = line.slice(0, line.indexOf("^"));
    lines.splice(index + 1, 0, "", (standalone(line) ? indent : prefix) + marker);
    return;
  }
  const anchor = "^orbit-" + id;
  if (source.structure === "heading" || source.structure === "table") {
    const at = source.structure === "table" ? lines.length : index + 1;
    const next = lines[at] ?? following;
    const insert = source.structure === "table" ? ["", prefix + anchor] : [prefix + anchor];
    if (next?.trim()) insert.push(prefix.trimEnd());
    lines.splice(at, 0, ...insert);
    return;
  }
  const safe = safeBlockAnchorIndex(lines, index, source.structure === "list" ? new Set([index]) : null);
  if (safe >= 0) {
    const existing = BLOCK_ID.exec(lines[safe]);
    if (!existing) lines[safe] = lines[safe].trimEnd() + " " + anchor;
    else if (existing[1] !== anchor.slice(1)) lines[safe] = lines[safe].slice(0, existing.index).trimEnd() + " " + marker + existing[0];
  } else {
    const lead = source.structure === "list" && /^(?=((?:\s{0,3}> ?)*))\1(\s*(?:[-*+]|\d+[.)])\s+)/.exec(lines[0]);
    lines.push((lead ? lead[1] + " ".repeat(lead[2].replace(/\t/g, "    ").length) : "") + anchor);
  }
}

function structuralBlocks(lines) {
  const source = Array.from(lines), nodes = [];
  const hidden = source.some(l => String(l ?? "").includes("%%")) ? containerProtection(source, true).map(f => f.hidden) : null;
  const blank = row => !row.text.trim() || (hidden !== null && hidden[row.line] === true);
  const trimEnd = (rows, start, end) => { while (end > start && blank(rows[end])) end--; return end; };
  const richEnd = (rows, start) => {
    const open = parseFenceOpen(rows[start].text);
    if (!open && !opensMathBlock(rows[start].text)) return start;
    for (let end = start + 1; end < rows.length; end++) if (open ? isFenceClose(rows[end].text, open) : closesMathBlock(rows[end].text)) return end;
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

  const parse = (rows, parent, insideList) => {
    const headings = [];
    let i = 0;
    const add = (type, start, end, ownText, extra = {}) => {
      const node = { type, start: rows[start].line, end: rows[end].line, anchorLine: rows[end].line, ownText, parent: headings.at(-1) || parent, ...extra };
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
      return blank(rows[idx]) || headingOf(t) || listMarkerOf(t) || isQuoteLine(t) || parseFenceOpen(t) || isMathFenceLine(t)
        || isRemarkStart(t) || SETEXT_UNDERLINE.test(t) || indentWidth(t) >= 4
        || (idx + 1 < rows.length && !blank(rows[idx + 1]) && isGfmTableStart(t, rows[idx + 1].text));
    };

    while (i < rows.length) {
      const text = rows[i].text;
      if (blank(rows[i])) { i++; continue; }
      if (parseFenceOpen(text) || isMathFenceLine(text)) { i = richEnd(rows, i) + 1; continue; }
      if (isRemarkStart(text)) { while (!rows[i].text.includes("-->") && i + 1 < rows.length) i++; i++; continue; }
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
          if (blank(rows[end + 1]) || !next.includes("|") || parseFenceOpen(next) || headingOf(next) || isQuoteLine(next) || listMarkerOf(next)) break;
          end++;
        }
        const header = splitTableCells(text);
        add("table", i, end, header.join(" | "), { columns: header.length });
        i = end + 1;
        continue;
      }
      if (isQuoteLine(text)) {
        let end = i;
        while (end + 1 < rows.length && (isQuoteLine(rows[end + 1].text) || (blank(rows[end + 1]) && isQuoteLine(rows[end + 2]?.text || "")))) end++;
        const callout = calloutHeaderOf(text);
        const children = rows.slice(i, end + 1).map((r, idx) => ({ ...r, text: idx === 0 && callout ? (callout.title || "") : r.text.replace(/^ {0,3}> ?/, "") }));
        const node = add("blockquote", i, end, callout ? text.replace(/^ {0,3}> ?/, "") : children[0].text, { callout: callout || null });
        parse(callout ? children.slice(1) : children, node, insideList);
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
        const children = rows.slice(i + 1, end + 1).map(r => ({ ...r, text: stripColumns(r.text, width) }));
        const childStart = nodes.length, firstBody = marker[3].replace(/^\[[^\]]\]\s+/, "");
        const openRich = parseFenceOpen(firstBody) || isMathFenceLine(firstBody);
        parse(openRich ? [{ text: firstBody, line: rows[i].line }, ...children] : children, node, true);
        node.firstEnd = node.start;
        node.ownLines = [node.start];
        for (let idx = childStart; idx < nodes.length; idx++) {
          const child = nodes[idx];
          if (child.parent !== node) continue;
          if (child.type !== "paragraph") {
            if (child.end === node.end) node.endsWithChild = true;
            continue;
          }
          node.ownText += `\n${child.ownText}`;
          if (child.start === node.start + 1) node.firstEnd = child.ownEnd;
          for (let l = child.start; l <= child.ownEnd; l++) node.ownLines.push(l);
        }
        i = end + 1;
        continue;
      }
      let end = i;
      while (end + 1 < rows.length && !isParaStop(end + 1)) end++;
      const ownEnd = end;
      while (end + 1 < rows.length) {
        let next = end + 1;
        if (blank(rows[next])) next++;
        if (next >= rows.length || blank(rows[next]) || (!parseFenceOpen(rows[next].text) && !isMathFenceLine(rows[next].text))) break;
        end = richEnd(rows, next);
      }
      add("paragraph", i, end, rows.slice(i, ownEnd + 1).map(r => r.text).join("\n"), { ownEnd: rows[ownEnd].line });
      i = end + 1;
    }
  };
  parse(source.map((text, line) => ({ text, line })), null, false);
  for (const node of nodes) while (node.end > node.start && (!source[node.end].trim() || (hidden !== null && hidden[node.end] === true))) node.end--;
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
    const { effectiveEnd, anchor: foundAnchor, markerId: foundMarkerId, anchorLine: blockAnchorLine } = blockAnchor(lines, node);
    const block = lines.slice(node.start, effectiveEnd + 1).join("\n");
    if (Buffer.byteLength(block, "utf8") > 65536) throw new Error("A checkbox block exceeds 64 KiB; split it before indexing.");
    const explicit = foundAnchor.startsWith("orbit-") && ID.test(foundAnchor.slice(6)) ? foundAnchor.slice(6) : ID.test(foundMarkerId || "") ? foundMarkerId : null;
    const clean = node.ownText.replace(/^\[[^\]]\]\s+/, "").replace(/<!--\s*orbit-(?:status:[a-z-]+|id:[0-9a-f-]{36})\s*-->/g, "").replace(/\s+\^[A-Za-z0-9-]+\s*$/, "");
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
        anchorLine: offset + blockAnchorLine, endLine: offset + effectiveEnd, blockId: foundAnchor,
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
  const TASK_KINDS = new Set(["task", "todo"]), byId = new Map(records.map(r => [r.id, r]));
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
      if (other && TASK_KINDS.has(other.nativeKind)) relate(other, r.id);
    }
  }
  const parents = require("../tasks/task-tree").parentsOf(records);
  for (const r of records) {
    const p = byId.get(parents.get(r.id));
    if (!p) continue;
    p.childIds.push(r.id);
    if (TASK_KINDS.has(r.nativeKind) && r.values.status !== "canceled" && !r.values.archived) {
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
  const eol = raw.includes("\r\n") ? "\r\n" : "\n", lines = raw.split(/\r?\n/), source = record.source;
  if (digest(raw) !== source.documentHash) throw new Error("Source document changed. Refresh before editing; no other identical paragraph was selected.");
  const actual = lines.slice(source.line, source.endLine + 1).join("\n");
  if (actual !== source.text || digest(actual) !== source.hash) throw new Error("Source paragraph changed. Refresh and review before editing.");
  const blockLines = actual.split("\n"), primaryIndex = Math.max(0, Math.min(blockLines.length - 1, (source.primaryLine ?? source.line) - source.line));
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

  pinBlockAnchor(blockLines, record, lines[source.endLine + 1]);
  lines.splice(source.line, source.endLine - source.line + 1, ...blockLines);
  return lines.join(eol);
}

module.exports = {
  DEFAULT_SCOPE, STATES, digest, stableId, safePath, archivedPath, hiddenPath, protectedPath, assertPhysicalPath, forgetPhysicalPaths,
  within, inScope, validateScope, splitFrontmatter, bodyEquivalent, splitTableCells, calloutHeaderOf, structuralBlocks,
  scanContainerProtection, hasConflictMarkers, blockAnchor, pinBlockAnchor, scanMarkdown, patchBlock, linkChildren, emojiPriority, checkState, validIsoDate,
};
