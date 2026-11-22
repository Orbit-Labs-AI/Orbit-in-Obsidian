"use strict";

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
  opensMathBlock,
  closesMathBlock,
  obsidianCommentMarks,
  startsObsidianComment,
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

function scanContainerProtection(blockLines) {
  return containerProtection(blockLines, false);
}

function containerProtection(blockLines, wholeDocument) {
  const rawLines = Array.isArray(blockLines) ? blockLines : String(blockLines ?? "").split(/\r?\n/);
  if (!rawLines.length) return [];
  const dequoted = rawLines.map(line => String(line ?? "").replace(QUOTE_PREFIX, ""));
  const listHead = wholeDocument ? null : LIST_ITEM_PREFIX.exec(dequoted[0] || "");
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
  let hidden = false;

  for (let i = 0; i < unwrapped.length; i++) {
    const line = unwrapped[i];
    const flag = {
      protected: false,
      fenceOpen: false,
      fenceClose: false,
      comment: false,
      hidden: false,
      stripped: line,
    };

    if (fence) {
      flag.protected = true;
      if (fence.char === "$") {
        if (closesMathBlock(line)) {
          fence = null;
          fenceExtraIndent = 0;
          flag.fenceClose = true;
        }
      } else {
        let closeCandidate = line;
        if (!isFenceClose(closeCandidate, fence) && fenceExtraIndent > 0) {
          closeCandidate = stripColumns(line, fenceExtraIndent);
        }
        if (isFenceClose(closeCandidate, fence)) {
          fence = null;
          fenceExtraIndent = 0;
          flag.fenceClose = true;
        }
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

    if (hidden) {
      flag.protected = true;
      flag.comment = true;
      flag.hidden = true;
      if (obsidianCommentMarks(line) % 2) hidden = false;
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
      const nestedList = i > 0 || wholeDocument ? LIST_ITEM_PREFIX.exec(line) : null;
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
      if (opensMathBlock(candidate)) {
        flag.fenceOpen = true;
        fence = { char: "$", length: 2, marker: "$$" };
        fenceExtraIndent = nextExtra;
      } else {
        flag.fenceClose = true;
      }
      flags[i] = flag;
      continue;
    }

    if (obsidianCommentMarks(line) % 2) {
      hidden = true;
      if (startsObsidianComment(candidate)) {
        flag.protected = true;
        flag.comment = true;
        flag.hidden = true;
      }
    }

    flags[i] = flag;
  }

  return flags;
}

function hiddenLineMask(lines) {
  if (!lines.some(line => String(line ?? "").includes("%%"))) return null;
  return containerProtection(lines, true).map(flag => flag.hidden);
}

const CONFLICT_OURS = /^<<<<<<<(?:[ \t]|$)/;
const CONFLICT_SEPARATOR = /^=======[ \t]*$/;
const CONFLICT_THEIRS = /^>>>>>>>(?:[ \t]|$)/;

function hasConflictMarkers(raw) {
  const text = String(raw ?? "");
  if (!text.includes("<<<<<<<")) return false;
  let stage = 0;
  for (const line of text.split(/\r?\n/)) {
    if (CONFLICT_OURS.test(line)) stage = 1;
    else if (stage === 1 && CONFLICT_SEPARATOR.test(line)) stage = 2;
    else if (stage === 2 && CONFLICT_THEIRS.test(line)) return true;
  }
  return false;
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

function replaceWithValue(node, name, value) {
  Object.defineProperty(node, name, { value, writable: true, enumerable: true, configurable: true });
  return value;
}

function defineLazyAnchor(node, compute) {
  Object.defineProperty(node, "anchorLine", {
    configurable: true,
    enumerable: true,
    get() { return replaceWithValue(node, "anchorLine", compute()); },
    set(value) { replaceWithValue(node, "anchorLine", value); },
  });
}

const indentWidth = line => /^\s*/.exec(line)[0].replace(/\t/g, "    ").length;
const listMarkerOf = line => /^( {0,3})([-*+]|\d+[.)])\s+(.*)$/.exec(line);
const headingOf = line => /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
const isQuoteLine = line => /^ {0,3}> ?/.test(line);
const isRemarkStart = line => /^\s*<!--/.test(line);
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)\s*$/;
const listIndentPatterns = new Map();
const listIndentPattern = width => {
  let pattern = listIndentPatterns.get(width);
  if (!pattern) listIndentPatterns.set(width, pattern = new RegExp(`^ {0,${width}}`));
  return pattern;
};

function structuralBlocks(lines) {
  const source = Array.from(lines);
  const nodes = [];
  const hidden = hiddenLineMask(source);
  const blank = row => !row.text.trim() || (hidden !== null && hidden[row.line] === true);
  const trimEnd = (rows, start, end) => {
    while (end > start && blank(rows[end])) end--;
    return end;
  };
  const richEnd = (rows, start) => {
    const opening = parseFenceOpen(rows[start].text);
    if (!opening && !opensMathBlock(rows[start].text)) return start;
    for (let end = start + 1; end < rows.length; end++) {
      if (opening ? isFenceClose(rows[end].text, opening) : closesMathBlock(rows[end].text)) return end;
    }
    return rows.length - 1;
  };
  const anchorOf = (node, firstPass) => {
    const slice = source.slice(node.start, node.end + 1);
    let preferred = slice.length - 1;
    if (node.type === "list") preferred = 0;
    else if (firstPass) {
      const passLines = firstPass.rows.slice(firstPass.start, firstPass.end + 1).map(row => row.text);
      const local = safeBlockAnchorIndex(passLines, passLines.length - 1);
      preferred = (local >= 0 ? firstPass.rows[firstPass.start + local].line : firstPass.rows[firstPass.end].line) - node.start;
    }
    const local = safeBlockAnchorIndex(slice, preferred);
    return local >= 0 ? node.start + local : node.end;
  };

  const parse = (rows, parent, insideList) => {
    const headings = [];
    let i = 0;
    const context = () => headings.at(-1) || parent;
    const add = (type, start, end, ownText, extra = {}) => {
      const node = {
        type,
        start: rows[start].line,
        end: rows[end].line,
        anchorLine: rows[end].line,
        ownText,
        parent: context(),
        ...extra,
      };
      const firstPass = insideList && type !== "list" ? { rows, start, end } : null;
      defineLazyAnchor(node, () => anchorOf(node, firstPass));
      nodes.push(node);
      return node;
    };

    while (i < rows.length) {
      const text = rows[i].text;
      if (blank(rows[i])) { i++; continue; }
      if (parseFenceOpen(text) || isMathFenceLine(text)) { i = richEnd(rows, i) + 1; continue; }
      if (isRemarkStart(text)) {
        while (!rows[i].text.includes("-->") && i + 1 < rows.length) i++;
        i++;
        continue;
      }
      if (indentWidth(text) >= 4) { i++; continue; }

      const h = headingOf(text);
      const setext = !h && i + 1 < rows.length && !blank(rows[i + 1]) && SETEXT_UNDERLINE.test(rows[i + 1].text)
        && !listMarkerOf(text) && !isQuoteLine(text) && !isGfmTableStart(text, rows[i + 1].text);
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
        while (end + 1 < rows.length && (isQuoteLine(rows[end + 1].text)
          || (blank(rows[end + 1]) && isQuoteLine(rows[end + 2]?.text || "")))) {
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
        parse(callout ? children.slice(1) : children, node, insideList);
        i = end + 1;
        continue;
      }

      const marker = listMarkerOf(text);
      if (marker) {
        const width = marker[0].length - marker[3].length;
        const base = marker[1].length;
        let end = i;
        while (end + 1 < rows.length) {
          const next = rows[end + 1];
          if (!blank(next) && indentWidth(next.text) <= base) break;
          end++;
        }
        end = trimEnd(rows, i, end);
        const node = add("list", i, end, marker[3], { checkbox: /^\[([^\]])\]\s+/.exec(marker[3])?.[1] ?? null });
        const indent = listIndentPattern(width);
        const children = rows.slice(i + 1, end + 1).map(row => ({ ...row, text: row.text.replace(indent, "") }));
        const childStart = nodes.length;
        const firstBody = marker[3].replace(/^\[[^\]]\]\s+/, "");
        const openRich = parseFenceOpen(firstBody) || isMathFenceLine(firstBody);
        parse(openRich ? [{ text: firstBody, line: rows[i].line }, ...children] : children, node, true);
        for (let index = childStart; index < nodes.length; index++) {
          const child = nodes[index];
          if (child.parent === node && child.type === "paragraph") node.ownText += `\n${child.ownText}`;
        }
        i = end + 1;
        continue;
      }

      let end = i;
      while (end + 1 < rows.length
        && !blank(rows[end + 1])
        && !headingOf(rows[end + 1].text)
        && !listMarkerOf(rows[end + 1].text)
        && !isQuoteLine(rows[end + 1].text)
        && !parseFenceOpen(rows[end + 1].text)
        && !isMathFenceLine(rows[end + 1].text)
        && !isRemarkStart(rows[end + 1].text)
        && !SETEXT_UNDERLINE.test(rows[end + 1].text)
        && !(end + 2 < rows.length && !blank(rows[end + 2]) && isGfmTableStart(rows[end + 1].text, rows[end + 2].text))
        && indentWidth(rows[end + 1].text) < 4) {
        end++;
      }
      const ownEnd = end;
      while (end + 1 < rows.length) {
        let next = end + 1;
        if (blank(rows[next])) next++;
        if (next >= rows.length || blank(rows[next]) || (!parseFenceOpen(rows[next].text) && !isMathFenceLine(rows[next].text))) break;
        end = richEnd(rows, next);
      }
      add("paragraph", i, end, rows.slice(i, ownEnd + 1).map(row => row.text).join("\n"), { ownEnd: rows[ownEnd].line });
      i = end + 1;
    }
  };

  parse(source.map((text, line) => ({ text, line })), null, false);
  for (const node of nodes) {
    while (node.end > node.start && (!source[node.end].trim() || (hidden !== null && hidden[node.end] === true))) node.end--;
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

  const nestedOf = new Map();
  for (const other of nodes) {
    if (!other.parent || (other.type !== "list" && other.type !== "blockquote")) continue;
    const list = nestedOf.get(other.parent);
    if (list) list.push(other);
    else nestedOf.set(other.parent, [other]);
  }

  for (const node of nodes) {
    if (node.type !== "list" || node.checkbox === null) continue;
    const checkbox = node.checkbox;
    const primary = lines[node.start];
    const covered = new Uint8Array(node.end - node.start + 1);
    for (const other of nestedOf.get(node) || []) {
      for (let idx = Math.max(other.start, node.start); idx <= Math.min(other.end, node.end); idx++) covered[idx - node.start] = 1;
    }
    const sliceFlags = scanContainerProtection(lines.slice(node.start, node.end + 1));
    let effectiveEnd = node.end;
    let foundAnchor = "";
    let foundAnchorLine = -1;
    let foundMarkerId = null;
    for (let idx = node.start; idx <= node.end; idx++) {
      if (covered[idx - node.start] || sliceFlags[idx - node.start]?.protected) continue;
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
  if (hasConflictMarkers(raw)) {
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
  hasConflictMarkers,
  scanMarkdown,
  patchBlock,
  linkChildren,
  emojiPriority,
  checkState,
};
