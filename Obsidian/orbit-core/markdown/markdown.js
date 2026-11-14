"use strict";

/**
 * Shared Markdown scanner, structural parser, and block patcher (`V2-ARCH-07`, `V3-16`, `V3-30`).
 * Zero plugin-specific or Node subprocess references; extensible via injected callbacks.
 */

const { createHash } = require("node:crypto");
const {
  archivedPath,
  hiddenPath,
  protectedPath,
  safePath,
  assertPhysicalPath,
  forgetPhysicalPaths,
  within,
} = require("../storage/vault-paths");
const {
  parseFenceOpen,
  isFenceClose,
  isMathFenceLine,
  scanLineProtection,
  safeAnchorLineIndex,
} = require("./fences");
const {
  splitFrontmatter,
  bodyEquivalent,
  parseSimpleFrontmatterYaml,
} = require("./frontmatter");

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STATES = Object.freeze(["backlog", "todo", "in-progress", "in-review", "done", "canceled"]);
const DEFAULT_SCOPE = Object.freeze({
  version: 1,
  watchedFolders: Object.freeze([""]),
  excludedFolders: Object.freeze([]),
  maxFiles: 5000,
  maxFileBytes: 1048576,
});

function digest(text) {
  return createHash("sha256").update(String(text ?? "")).digest("hex");
}

function stableId(text) {
  const h = digest(text);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function inScope(path, scope, { isStore = null } = {}) {
  if (!safePath(path)) return false;
  if (typeof isStore === "function" && isStore(path)) return false;
  if ((scope?.excludedFolders || []).some(folder => within(path, folder))) return false;
  return (scope?.watchedFolders || []).some(folder => within(path, folder));
}

function validateScope(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || value.version !== 1) {
    throw new Error("Unsupported scan scope version.");
  }
  for (const name of ["watchedFolders", "excludedFolders"]) {
    if (!Array.isArray(value[name]) || value[name].length > 100
      || value[name].some(p => typeof p !== "string" || (p !== "" && !safePath(`${p}/scope.md`)))) {
      throw new Error(`Invalid ${name}; use safe vault-relative folder paths.`);
    }
  }
  return {
    ...DEFAULT_SCOPE,
    watchedFolders: [...new Set(value.watchedFolders)],
    excludedFolders: [...new Set(value.excludedFolders)],
  };
}

/**
 * Splits a GFM table row respecting escaped pipes `\|` and inline code spans (`V3-16`).
 */
function splitTableCells(line) {
  const raw = String(line ?? "").trim();
  let start = raw.startsWith("|") ? 1 : 0;
  let end = raw.endsWith("|") && !raw.endsWith("\\|") ? raw.length - 1 : raw.length;
  const cells = [];
  let current = "";
  let inCode = false;
  let tickLen = 0;

  for (let i = start; i < end; i++) {
    const ch = raw[i];
    if (ch === "\\" && !inCode && i + 1 < end && raw[i + 1] === "|") {
      current += "|";
      i++;
      continue;
    }
    if (ch === "`") {
      let run = 1;
      while (i + run < end && raw[i + run] === "`") run++;
      if (!inCode) { inCode = true; tickLen = run; }
      else if (run === tickLen) { inCode = false; tickLen = 0; }
      current += raw.slice(i, i + run);
      i += run - 1;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

const GFM_TABLE_SEP = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;

function isGfmTableStart(headerLine, sepLine) {
  if (!headerLine || !sepLine) return false;
  if (!String(headerLine).includes("|")) return false;
  return GFM_TABLE_SEP.test(String(sepLine));
}

function calloutHeaderOf(line) {
  const m = /^ {0,3}>\s*\[!([^\]\n]+)\]([+-]?)(?:\s+(.*))?$/.exec(String(line ?? ""));
  if (!m) return null;
  return { type: m[1].trim(), fold: m[2] || "", title: (m[3] || "").trim() };
}

const QUOTE_PREFIX = /^(?:\s{0,3}> ?)+/;
const LIST_ITEM_PREFIX = /^(\s*(?:[-*+]|\d+[.)])\s+)(\[[^\]]\]\s+)?(.*)$/;

function stripColumns(line, width) {
  let col = 0;
  let pos = 0;
  const text = String(line ?? "");
  while (pos < text.length && col < width) {
    if (text[pos] === " ") {
      col += 1;
      pos += 1;
    } else if (text[pos] === "\t") {
      col += 4 - (col % 4);
      pos += 1;
    } else {
      break;
    }
  }
  return text.slice(pos);
}

/**
 * Strips blockquote (`> `), list item (`- `, `- [ ] `), and continuation indentation prefixes
 * before running fence/comment protection checks (`S4-01`).
 */
function scanContainerProtection(blockLines) {
  const rawLines = Array.isArray(blockLines) ? blockLines : String(blockLines ?? "").split(/\r?\n/);
  if (!rawLines.length) return [];
  const dequoted = rawLines.map(line => String(line ?? "").replace(QUOTE_PREFIX, ""));
  const listHead = LIST_ITEM_PREFIX.exec(dequoted[0] || "");
  const listWidth = listHead ? listHead[1].replace(/\t/g, "    ").length : 0;
  const checkboxExtra = listHead?.[2] ? listHead[2].replace(/\t/g, "    ").length : 0;

  const unwrapped = dequoted.map((line, index) => {
    if (index === 0) return listHead ? listHead[3] : line;
    return listWidth ? stripColumns(line, listWidth) : line;
  });

  const flags = new Array(rawLines.length);
  let fence = null;
  let fenceExtraIndent = 0;
  let inComment = false;

  for (let i = 0; i < unwrapped.length; i++) {
    const line = unwrapped[i];
    const flag = {
      protected: false,
      fenceOpen: false,
      fenceClose: false,
      comment: false,
      stripped: line,
    };

    if (fence) {
      flag.protected = true;
      let closeCandidate = line;
      if (!isFenceClose(closeCandidate, fence) && fenceExtraIndent > 0) {
        closeCandidate = stripColumns(line, fenceExtraIndent);
      }
      if (fence.char === "$") {
        if (/^\s*\$\$\s*$/.test(closeCandidate)) {
          fence = null;
          fenceExtraIndent = 0;
          flag.fenceClose = true;
        }
      } else if (isFenceClose(closeCandidate, fence)) {
        fence = null;
        fenceExtraIndent = 0;
        flag.fenceClose = true;
      }
      flags[i] = flag;
      continue;
    }

    if (inComment) {
      flag.protected = true;
      flag.comment = true;
      if (line.includes("-->")) inComment = false;
      flags[i] = flag;
      continue;
    }

    if (/^\s*<!--/.test(line)) {
      flag.protected = true;
      flag.comment = true;
      if (!line.includes("-->")) inComment = true;
      flags[i] = flag;
      continue;
    }

    let candidate = line;
    let nextExtra = checkboxExtra;
    if (!parseFenceOpen(candidate) && !isMathFenceLine(candidate)) {
      const nestedList = i > 0 ? LIST_ITEM_PREFIX.exec(line) : null;
      if (nestedList) {
        candidate = nestedList[3];
        nextExtra = nestedList[1].replace(/\t/g, "    ").length + (nestedList[2] ? nestedList[2].replace(/\t/g, "    ").length : 0);
      } else if (checkboxExtra > 0 && i > 0) {
        const extraStripped = stripColumns(line, checkboxExtra);
        if (parseFenceOpen(extraStripped) || isMathFenceLine(extraStripped)) {
          candidate = extraStripped;
        }
      }
    }

    const open = parseFenceOpen(candidate);
    if (open) {
      flag.protected = true;
      flag.fenceOpen = true;
      fence = open;
      fenceExtraIndent = nextExtra;
      flags[i] = flag;
      continue;
    }

    if (isMathFenceLine(candidate)) {
      flag.protected = true;
      if (!/^\s*\$\$.+\$\$\s*$/.test(candidate)) {
        flag.fenceOpen = true;
        fence = { char: "$", length: 2, marker: "$$" };
        fenceExtraIndent = nextExtra;
      } else {
        flag.fenceClose = true;
      }
      flags[i] = flag;
      continue;
    }

    flags[i] = flag;
  }

  return flags;
}

function safeBlockAnchorIndex(blockLines, preferredIndex = blockLines.length - 1, allowedIndices = null) {
  const flags = scanContainerProtection(blockLines);
  const clamped = Math.max(0, Math.min(blockLines.length - 1, preferredIndex));
  const isSafe = idx => {
    if (idx < 0 || idx >= blockLines.length) return false;
    if (allowedIndices && !allowedIndices.has(idx)) return false;
    if (flags[idx]?.protected) return false;
    const stripped = String(flags[idx]?.stripped ?? blockLines[idx] ?? "").trim();
    if (!stripped) return false;
    if (parseFenceOpen(stripped) || isMathFenceLine(stripped) || /^\s*<!--/.test(stripped)) return false;
    return true;
  };
  if (isSafe(clamped)) return clamped;
  for (let i = clamped - 1; i >= 0; i--) if (isSafe(i)) return i;
  for (let i = clamped + 1; i < blockLines.length; i++) if (isSafe(i)) return i;
  return -1;
}

/**
 * Parses structural blocks (headings, callouts/blockquotes, GFM pipe tables, list items, paragraphs)
 * while ignoring fenced code, display math, and HTML remarks (`V3-16`, `V3-30`).
 */
function structuralBlocks(lines) {
  const nodes = [];
  const indent = line => /^\s*/.exec(line)[0].replace(/\t/g, "    ").length;
  const list = line => /^( {0,3})([-*+]|\d+[.)])\s+(.*)$/.exec(line);
  const heading = line => /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
  const quote = line => /^ {0,3}> ?/.test(line);
  const trimEnd = (rows, start, end) => {
    while (end > start && !rows[end].text.trim()) end--;
    return end;
  };
  const richEnd = (rows, start) => {
    const opening = parseFenceOpen(rows[start].text);
    if (!opening && isMathFenceLine(rows[start].text) && /^\s*\$\$.+\$\$\s*$/.test(rows[start].text)) {
      return start;
    }
    for (let end = start + 1; end < rows.length; end++) {
      if (opening) {
        if (isFenceClose(rows[end].text, opening)) return end;
      } else if (/^\s*\$\$\s*$/.test(rows[end].text)) {
        return end;
      }
    }
    return rows.length - 1;
  };

  const parse = (rows, parent = null) => {
    const headings = [];
    let i = 0;
    const context = () => headings.at(-1) || parent;
    const add = (type, start, end, ownText, extra = {}) => {
      const sliceLines = rows.slice(start, end + 1).map(r => r.text);
      const localAnchor = safeBlockAnchorIndex(sliceLines, type === "list" ? 0 : sliceLines.length - 1);
      const anchorLine = localAnchor >= 0 ? rows[start + localAnchor].line : rows[end].line;
      const node = {
        type,
        start: rows[start].line,
        end: rows[end].line,
        anchorLine,
        ownText,
        parent: context(),
        ...extra,
      };
      nodes.push(node);
      return node;
    };

    while (i < rows.length) {
      const text = rows[i].text;
      if (!text.trim()) { i++; continue; }
      if (parseFenceOpen(text) || isMathFenceLine(text)) { i = richEnd(rows, i) + 1; continue; }
      if (/^\s*<!--/.test(text)) {
        while (!rows[i].text.includes("-->") && i + 1 < rows.length) i++;
        i++;
        continue;
      }
      if (indent(text) >= 4) { i++; continue; }

      const h = heading(text);
      const setext = !h && i + 1 < rows.length && /^ {0,3}(?:=+|-+)\s*$/.test(rows[i + 1].text)
        && !list(text) && !quote(text) && !isGfmTableStart(text, rows[i + 1].text);
      if (h || setext) {
        const level = h ? h[1].length : rows[i + 1].text.trim()[0] === "=" ? 1 : 2;
        while (headings.length && headings.at(-1).level >= level) {
          headings.pop().end = rows[Math.max(0, i - 1)].line;
        }
        const node = add("heading", i, rows.length - 1, h ? h[2] : text, { level });
        headings.push(node);
        i += setext ? 2 : 1;
        continue;
      }

      if (i + 1 < rows.length && isGfmTableStart(text, rows[i + 1].text)) {
        let end = i + 1;
        while (end + 1 < rows.length) {
          const next = rows[end + 1].text;
          if (!next.trim() || !next.includes("|") || parseFenceOpen(next) || heading(next) || quote(next) || list(next)) break;
          end++;
        }
        const header = splitTableCells(text);
        add("table", i, end, header.join(" | "), { columns: header.length });
        i = end + 1;
        continue;
      }

      if (quote(text)) {
        let end = i;
        while (end + 1 < rows.length && (quote(rows[end + 1].text)
          || (!rows[end + 1].text.trim() && quote(rows[end + 2]?.text || "")))) {
          end++;
        }
        const callout = calloutHeaderOf(text);
        const children = rows.slice(i, end + 1).map((row, idx) => ({
          ...row,
          text: idx === 0 && callout ? (callout.title || "") : row.text.replace(/^ {0,3}> ?/, ""),
        }));
        const node = add("blockquote", i, end, callout ? text.replace(/^ {0,3}> ?/, "") : children[0].text, {
          callout: callout || null,
        });
        parse(callout ? children.slice(1) : children, node);
        i = end + 1;
        continue;
      }

      const marker = list(text);
      if (marker) {
        const width = marker[0].length - marker[3].length;
        const base = marker[1].length;
        let end = i;
        while (end + 1 < rows.length) {
          const next = rows[end + 1].text;
          if (next.trim() && indent(next) <= base) break;
          end++;
        }
        end = trimEnd(rows, i, end);
        const node = add("list", i, end, marker[3], { checkbox: /^\[([^\]])\]\s+/.exec(marker[3])?.[1] ?? null });
        const children = rows.slice(i + 1, end + 1).map(row => ({
          ...row,
          text: row.text.replace(new RegExp(`^ {0,${width}}`), ""),
        }));
        const childStart = nodes.length;
        const firstBody = marker[3].replace(/^\[[^\]]\]\s+/, "");
        const openRich = parseFenceOpen(firstBody) || isMathFenceLine(firstBody);
        parse(openRich ? [{ text: firstBody, line: rows[i].line }, ...children] : children, node);
        node.ownText += nodes
          .slice(childStart)
          .filter(child => child.parent === node && child.type === "paragraph")
          .map(child => `\n${child.ownText}`)
          .join("");
        i = end + 1;
        continue;
      }

      let end = i;
      while (end + 1 < rows.length
        && rows[end + 1].text.trim()
        && !heading(rows[end + 1].text)
        && !list(rows[end + 1].text)
        && !quote(rows[end + 1].text)
        && !parseFenceOpen(rows[end + 1].text)
        && !isMathFenceLine(rows[end + 1].text)
        && !/^\s*<!--/.test(rows[end + 1].text)
        && !/^ {0,3}(?:=+|-+)\s*$/.test(rows[end + 1].text)
        && !(end + 2 < rows.length && isGfmTableStart(rows[end + 1].text, rows[end + 2].text))
        && indent(rows[end + 1].text) < 4) {
        end++;
      }
      const ownEnd = end;
      while (end + 1 < rows.length) {
        let next = end + 1;
        if (!rows[next].text.trim()) next++;
        if (next >= rows.length || (!parseFenceOpen(rows[next].text) && !isMathFenceLine(rows[next].text))) break;
        end = richEnd(rows, next);
      }
      add("paragraph", i, end, rows.slice(i, ownEnd + 1).map(row => row.text).join("\n"), { ownEnd: rows[ownEnd].line });
      i = end + 1;
    }
  };

  parse(lines.map((text, line) => ({ text, line })));
  for (const node of nodes) {
    while (node.end > node.start && !lines[node.end].trim()) node.end--;
    const slice = lines.slice(node.start, node.end + 1);
    const localAnchor = safeBlockAnchorIndex(slice, node.type === "list" ? 0 : node.anchorLine - node.start);
    node.anchorLine = localAnchor >= 0 ? node.start + localAnchor : node.end;
  }
  return nodes;
}

function checkState(checkbox) {
  return checkbox === null
    ? "backlog"
    : /x/i.test(checkbox)
      ? "done"
      : checkbox === "-"
        ? "canceled"
        : checkbox === "/"
          ? "in-progress"
          : "todo";
}

const PRIORITY_EMOJI = [["🔺", "urgent"], ["⏫", "high"], ["🔼", "medium"], ["🔽", "low"], ["⏬", "low"]];

function emojiPriority(text) {
  return PRIORITY_EMOJI.find(([emoji]) => text.includes(emoji))?.[1] || "";
}

const plainLine = text => text.replace(
  /(`+)[^`]*?\1|<!--[\s\S]*?(?:-->|$)|\[\[[^\]]*\]\]|!?\[[^\]]*\]\([^)]*\)/g,
  match => " ".repeat(match.length),
);

/**
 * Extracts block context for a given 0-based file line (`V3-16`, `V3-30`).
 */
function lineContext(raw, targetLine, parseYaml = parseSimpleFrontmatterYaml) {
  const source = String(raw ?? "");
  const allLines = source.split(/\r?\n/);
  const { body, offset } = splitFrontmatter(source, parseYaml);
  const bodyLines = body.split(/\r?\n/);
  const nodes = structuralBlocks(bodyLines);
  const rel = Math.max(0, Math.min(bodyLines.length - 1, Math.trunc(targetLine) - offset));
  const headingText = node => node.ownText
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/\s+\^[\w-]+\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();

  let match = null;
  for (const node of nodes) {
    if (node.type === "heading") continue;
    if (rel >= node.start && rel <= node.end) {
      if (!match || (node.end - node.start) <= (match.end - match.start)) match = node;
    }
  }
  if (!match) {
    for (const node of nodes) {
      if (node.type === "heading" && rel === node.start) {
        match = { ...node, end: node.start, anchorLine: node.start };
        break;
      }
    }
  }
  if (!match) {
    const start = Math.max(0, rel);
    return {
      line: offset + start,
      endLine: offset + start,
      primaryLine: offset + start,
      anchorLine: offset + start,
      blockId: /\s\^([\w-]+)\s*$/.exec(allLines[offset + start] || "")?.[1] || "",
      text: allLines[offset + start] || "",
      hash: digest(allLines[offset + start] || ""),
      structure: "line",
      headings: [],
    };
  }

  const absStart = offset + match.start;
  const absEnd = offset + match.end;
  const absAnchor = offset + Math.min(match.end, Math.max(match.start, match.anchorLine ?? match.end));
  const slice = allLines.slice(absStart, absEnd + 1);
  const blockText = slice.join("\n");
  const trail = [];
  for (let p = match.parent; p; p = p.parent) {
    if (p.type === "heading") trail.unshift(p);
  }
  const blockId = /\s\^([\w-]+)\s*$/.exec(allLines[absAnchor] || allLines[absStart] || "")?.[1] || "";

  return {
    line: absStart,
    endLine: absEnd,
    primaryLine: absStart,
    anchorLine: absAnchor,
    blockId,
    text: blockText,
    hash: digest(blockText),
    structure: match.type,
    headings: trail.map(headingText).filter(Boolean),
  };
}

function todoRecords(path, body, offset, hashes) {
  const lines = body.split(/\r?\n/);
  const nodes = structuralBlocks(lines);
  const records = [];
  const provisional = [];
  const duplicate = new Map();
  const headingText = node => node.ownText
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/\s+\^[\w-]+\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();

  for (const node of nodes) {
    if (node.type !== "list" || node.checkbox === null) continue;
    const checkbox = node.checkbox;
    const primary = lines[node.start];
    const nested = nodes.filter(other => other !== node && other.parent === node && (other.type === "list" || other.type === "blockquote"));
    const inNested = lineIdx => nested.some(other => lineIdx >= other.start && lineIdx <= other.end);
    const sliceFlags = scanContainerProtection(lines.slice(node.start, node.end + 1));
    let effectiveEnd = node.end;
    let foundAnchor = "";
    let foundAnchorLine = -1;
    let foundMarkerId = null;
    for (let idx = node.start; idx <= node.end; idx++) {
      if (inNested(idx) || sliceFlags[idx - node.start]?.protected) continue;
      const lineText = lines[idx] || "";
      const aHit = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(lineText);
      if (aHit && !foundAnchor) {
        foundAnchor = aHit[1];
        foundAnchorLine = idx;
      }
      const idHit = /<!--\s*orbit-id:([0-9a-f-]{36})\s*-->/.exec(lineText);
      if (idHit && !foundMarkerId) foundMarkerId = idHit[1];
    }
    if (!foundAnchor && !foundMarkerId) {
      const nextStandalone = /^\s*\^([A-Za-z0-9-]+)\s*$/.exec(lines[node.end + 1] || "");
      if (nextStandalone) {
        foundAnchor = nextStandalone[1];
        foundAnchorLine = node.end + 1;
        effectiveEnd = node.end + 1;
      }
    }
    const block = lines.slice(node.start, effectiveEnd + 1).join("\n");
    const blockAnchorLine = foundAnchorLine >= 0 ? foundAnchorLine : (node.anchorLine ?? node.end);
    const anchor = foundAnchor;
    const markerId = foundMarkerId;
    const explicit = anchor.startsWith("orbit-") && ID.test(anchor.slice(6))
      ? anchor.slice(6)
      : ID.test(markerId || "")
        ? markerId
        : null;
    const clean = node.ownText
      .replace(/^\[[^\]]\]\s+/, "")
      .replace(/<!--\s*orbit-(?:status:[a-z-]+|id:[0-9a-f-]{36})\s*-->/g, "")
      .replace(/\s+\^[\w-]+\s*$/, "");
    const key = `${path}\0${anchor || clean.replace(/\s+/g, " ").trim()}`;
    const nth = duplicate.get(key) || 0;
    duplicate.set(key, nth + 1);
    if (Buffer.byteLength(block, "utf8") > 65536) {
      throw new Error("A checkbox block exceeds 64 KiB; split it before indexing.");
    }
    const inlineStatus = /<!--\s*orbit-status:([a-z-]+)\s*-->/.exec(primary)?.[1];
    const checkStatus = checkState(checkbox);
    const status = /x/i.test(checkbox) ? "done" : STATES.includes(inlineStatus) ? inlineStatus : checkStatus;
    const title = clean.split("\n")[0].replace(/\s+\^[\w-]+\s*$/, "").replace(/\s+/g, " ").trim().slice(0, 300) || "Untitled";
    const trail = [];
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (parent.type === "heading") trail.unshift(parent);
    }

    const record = {
      id: explicit || stableId(`${key}\0${nth}`),
      kind: "task",
      nativeKind: "todo",
      parentId: "",
      depth: 0,
      values: {
        title,
        description: "",
        status,
        priority: emojiPriority(plainLine(primary)) || "none",
        labels: [],
        project: "",
        cycle: "",
        due: /📅\s*(\d{4}-\d\d-\d\d)/.exec(node.ownText)?.[1] || "",
        note: path,
        parentId: "",
        blockedBy: [],
        archived: false,
        rank: offset + node.start,
      },
      source: {
        path,
        ...hashes,
        line: offset + node.start,
        primaryLine: offset + node.start,
        anchorLine: offset + blockAnchorLine,
        endLine: offset + effectiveEnd,
        blockId: anchor,
        text: block,
        hash: digest(block),
        checkbox,
        checkStatus,
        managed: false,
        stable: Boolean(explicit),
        structure: "list",
        headings: trail.map(headingText).filter(Boolean),
      },
      heads: [hashes.documentHash],
    };
    node.record = record;
    records.push(record);
    if (!explicit) provisional.push({ record, key, nth });
  }

  const persistent = records.filter(record => record.source.stable).map(record => record.id);
  const used = new Set(persistent);
  if (used.size !== persistent.length) {
    throw new Error("Duplicate task IDs or multiple primary anchors; keep both and resolve before editing.");
  }
  for (const entry of provisional) {
    let { nth } = entry;
    while (used.has(entry.record.id)) entry.record.id = stableId(`${entry.key}\0${++nth}`);
    used.add(entry.record.id);
  }

  for (const node of nodes) {
    if (!node.record) continue;
    let parent = node.parent;
    while (parent && !parent.record) parent = parent.parent;
    node.record.parentId = node.record.values.parentId = parent?.record.id || "";
    node.record.depth = parent ? parent.record.depth + 1 : 0;
  }

  return records;
}

function linkChildren(records) {
  const TASK_KINDS = new Set(["task", "todo"]);
  const byId = new Map(records.map(record => [record.id, record]));
  for (const record of records) {
    record.childIds = [];
    record.progress = { done: 0, total: 0 };
    record.relatedIds = [];
  }
  const relate = (record, id) => {
    if (id !== record.id && !record.relatedIds.includes(id)) record.relatedIds.push(id);
  };
  for (const record of records) {
    for (const id of Array.isArray(record.values.related) ? record.values.related : []) {
      if (typeof id !== "string" || !id) continue;
      relate(record, id);
      const other = byId.get(id);
      if (other && TASK_KINDS.has(other.nativeKind)) relate(other, record.id);
    }
  }
  for (const record of records) {
    const parent = byId.get(record.parentId || record.values.parentId || "");
    if (!parent || parent === record) continue;
    parent.childIds.push(record.id);
    if (TASK_KINDS.has(record.nativeKind) && record.values.status !== "canceled" && !record.values.archived) {
      parent.progress.total++;
      if (record.values.status === "done") parent.progress.done++;
    }
  }
  return records;
}

function scanMarkdown(path, raw, parseYaml = parseSimpleFrontmatterYaml, { taskRecords = null, isStore = null, skipKinds = [] } = {}) {
  if (!safePath(path)) return [];
  if (/^(<<<<<<<|=======|>>>>>>>)(?:\s|$)/m.test(raw)) {
    throw new Error("Conflict markers in source; no task edits or index overwrite allowed.");
  }
  const { properties, body, offset } = splitFrontmatter(raw, parseYaml);
  if (/\.excalidraw\.md$/i.test(path) || Object.prototype.hasOwnProperty.call(properties, "excalidraw-plugin")) {
    return [];
  }
  const hashes = {
    documentHash: digest(raw),
    editorHash: digest(String(raw).replace(/\r\n/g, "\n").replace(/^\uFEFF/, "")),
  };
  if (typeof taskRecords === "function") {
    const custom = taskRecords(path, raw, properties, hashes);
    if (Array.isArray(custom)) return linkChildren(custom);
  }
  if (skipKinds.includes(properties.orbit_kind)) return [];
  if (typeof isStore === "function" && isStore(path)) return [];
  return linkChildren(todoRecords(path, body, offset, hashes));
}

/**
 * Patches a structural block (`todo` checkbox or paragraph anchor), preserving callout headers,
 * non-Orbit inline HTML remarks (`V3-16`), and preventing anchors inside/on fenced code blocks (`V3-30`).
 */
function patchBlock(raw, record, patch = {}) {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const source = record.source;
  if (digest(raw) !== source.documentHash) {
    throw new Error("Source document changed. Refresh before editing; no other identical paragraph was selected.");
  }
  const actual = lines.slice(source.line, source.endLine + 1).join("\n");
  if (actual !== source.text || digest(actual) !== source.hash) {
    throw new Error("Source paragraph changed. Refresh and review before editing.");
  }

  const blockLines = actual.split("\n");
  const primaryIndex = Math.max(0, Math.min(blockLines.length - 1, (source.primaryLine ?? source.line) - source.line));
  const checkbox = /^((?:\s*> ?)*\s*(?:[-*+]|\d+[.)])\s+)\[[^\]]\]/;
  const isCheckboxLine = checkbox.test(blockLines[primaryIndex]);

  if (patch.title !== undefined || patch.status !== undefined) {
    if (!isCheckboxLine) throw new Error("Source paragraph changed. Refresh and review before editing.");
  }

  if (isCheckboxLine) {
    let block = blockLines[primaryIndex];
    if (patch.title !== undefined && (typeof patch.title !== "string" || !patch.title.trim() || /[\r\n]/.test(patch.title))) {
      throw new Error("Task titles must be one nonempty line.");
    }
    if (patch.title !== undefined && patch.title.trim() !== String(record.values?.title ?? "").trim()) {
      const marker = /^((?:\s*> ?)*\s*(?:[-*+]|\d+[.)])\s+\[[^\]]\]\s+)/.exec(block)?.[1] || "";
      const anchor = /\s+\^[\w-]+\s*$/.exec(block)?.[0] || "";
      const annotations = [...block.matchAll(/\s*<!--[\s\S]*?-->/g)];
      const visibleRaw = block
        .slice(marker.length, block.length - anchor.length)
        .replace(/\s*<!--[\s\S]*?-->/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (visibleRaw.length > 300) {
        throw new Error("This checkbox is longer than its title shows. Edit it in its note.");
      }
      const preserved = annotations.map(m => m[0]).join("");
      block = `${marker}${patch.title.trim()}${preserved}${anchor}`;
    }
    if (patch.status !== undefined) {
      if (!STATES.includes(patch.status)) throw new Error("Unknown task status.");
      block = block.replace(checkbox, `$1[${patch.status === "done" ? "x" : " "}]`).replace(/\s*<!--\s*orbit-status:[a-z-]+\s*-->/g, "");
      if (!["todo", "done"].includes(patch.status)) {
        const anchor = /\s+\^[\w-]+\s*$/.exec(block)?.[0] || "";
        block = `${anchor ? block.slice(0, -anchor.length) : block} <!-- orbit-status:${patch.status} -->${anchor}`;
      }
    }
    blockLines[primaryIndex] = block;
  }

  const preferredAnchor = source.anchorLine !== undefined
    ? source.anchorLine - source.line
    : isCheckboxLine ? primaryIndex : blockLines.length - 1;
  const safeIdx = safeBlockAnchorIndex(blockLines, preferredAnchor);
  const hasOwnIdAnchor = actual.includes(`^orbit-${record.id}`) || actual.includes(`orbit-id:${record.id}`);

  if (safeIdx >= 0) {
    let anchored = blockLines[safeIdx];
    const existingAnchor = /(?:^|\s)\^([\w-]+)\s*$/.exec(anchored);
    if (!existingAnchor && !hasOwnIdAnchor) {
      anchored = `${anchored.trimEnd()} ^orbit-${record.id}`;
    } else if (existingAnchor && existingAnchor[1] !== `orbit-${record.id}` && !hasOwnIdAnchor) {
      const head = anchored.slice(0, existingAnchor.index).trimEnd();
      const leadIndent = /^(\s*)/.exec(anchored)?.[1] || "";
      anchored = head
        ? `${head} <!-- orbit-id:${record.id} -->${existingAnchor[0]}`
        : `${leadIndent}<!-- orbit-id:${record.id} --> ${existingAnchor[0].trimStart()}`;
    }
    blockLines[safeIdx] = anchored;
  } else {
    // Entire block is protected (e.g. a standalone code/math block): attach the anchor cleanly on a new trailing line.
    const trailing = blockLines.at(-1) || "";
    const existingStandalone = /^\s*\^([\w-]+)\s*$/.exec(trailing);
    if (!existingStandalone && !hasOwnIdAnchor) {
      const listLead = (source.structure === "list" || isCheckboxLine)
        ? /^((?:\s{0,3}> ?)*)(\s*(?:[-*+]|\d+[.)])\s+)/.exec(blockLines[0] || "")
        : null;
      const prefix = listLead
        ? `${listLead[1]}${" ".repeat(listLead[2].replace(/\t/g, "    ").length)}`
        : "";
      blockLines.push(`${prefix}^orbit-${record.id}`);
    }
  }

  lines.splice(source.line, source.endLine - source.line + 1, ...blockLines);
  return lines.join(eol);
}

module.exports = {
  DEFAULT_SCOPE,
  STATES,
  digest,
  stableId,
  safePath,
  archivedPath,
  hiddenPath,
  protectedPath,
  assertPhysicalPath,
  forgetPhysicalPaths,
  within,
  inScope,
  validateScope,
  splitFrontmatter,
  bodyEquivalent,
  splitTableCells,
  isGfmTableStart,
  calloutHeaderOf,
  structuralBlocks,
  scanContainerProtection,
  safeBlockAnchorIndex,
  lineContext,
  scanMarkdown,
  patchBlock,
  linkChildren,
  emojiPriority,
  checkState,
  scanLineProtection,
};
