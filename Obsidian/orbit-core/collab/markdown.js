"use strict";

const { parsePersonalTasks, isPersonalTaskPath } = require("./personal-tasks");
const { documentAuthors, documentOwner } = require("./document-metadata");
const { inStore, place, currentLayout } = require("./store-layout");
const { agentFolderOf, within: withinFolder } = require("./vault-paths");
const {
  BROADCAST_TOKENS,
  isBroadcastToken,
  loginList,
  ownerLogin,
  maskLiterals,
  literalContextAtEnd,
  rosterIndex,
  spansOfMasked,
  loginsOfSpans,
  ownPeopleOfSpans,
  mentions,
  mentionSpans,
  ownAssignments,
  resolveAssignments,
  replaceMentions,
} = require("./mentions");
const {
  archivedPath,
  hiddenPath,
  protectedPath,
  safePath,
  assertPhysicalPath,
  forgetPhysicalPaths,
  within,
} = require("../storage/vault-paths");
const { parseFenceOpen, isMathFenceLine } = require("../markdown/fences");
const { splitFrontmatter } = require("../markdown/frontmatter");
const {
  digest,
  stableId,
  calloutHeaderOf,
  structuralBlocks,
  scanContainerProtection,
  checkState,
  emojiPriority,
  linkChildren,
  hasConflictMarkers,
} = require("../markdown/markdown");
const { lineStarts, lineAt } = require("./excerpt");

const { UUID_RE: ID } = require("../runtime/ids");
const STATES = ["backlog", "todo", "in-progress", "in-review", "done", "canceled"];
const PRIORITIES = ["none", "low", "medium", "high", "urgent"];
const DEFAULT_SCOPE = Object.freeze({
  version: 1,
  rosterSource: "",
  watchedFolders: [""],
  excludedFolders: [
    "Templates", "Attachments", "Tools", "Memory", "Guides", "Collaboration",
    "templates", "attachments", "tools", "memory", "guides", "materials", "collaboration",
    "Agent/templates", "Agent/attachments",
  ],
  maxFiles: 5000,
  maxFileBytes: 1048576,
});
const DECISION_TAG = /(?:^|\s)#(?:decision|decision-needed|决策|待决策)(?![\w/-])/;
const STANDALONE_ANCHOR = /^\s*\^([A-Za-z0-9-]+)\s*$/;
const CONTAINER_COMMENT = /<!--\s*orbit-container-id:([0-9a-f-]{36})\s*-->/;

function scopeWithin(path, folder) {
  return within(path, folder) || (agentFolderOf(folder) !== null && withinFolder(path, folder));
}

function inScope(path, scope, managed = true) {
  if (!safePath(path)) return false;
  const storeTask = managed && within(path, place("tasks")) && !path.endsWith("/README.md");
  if (storeTask && currentLayout() === 2) return true;
  if ((scope.excludedFolders || []).some(folder => scopeWithin(path, folder))) return false;
  if (managed && (storeTask || isPersonalTaskPath(path))) return true;
  if (inStore(path)) return false;
  return (scope.watchedFolders || []).some(folder => scopeWithin(path, folder));
}

function validateScope(value) {
  if (!value || value.version !== 1) throw new Error("Unsupported collaboration scope version.");
  for (const name of ["watchedFolders", "excludedFolders"]) {
    if (!Array.isArray(value[name]) || value[name].length > 100
      || value[name].some(p => typeof p !== "string" || (p !== "" && !safePath(`${p}/scope.md`)))) {
      throw new Error(`Invalid ${name}; use safe vault-relative folder paths.`);
    }
  }
  if (value.rosterSource && !safePath(value.rosterSource)) throw new Error("Use a safe Markdown roster source path.");
  return {
    ...DEFAULT_SCOPE,
    rosterSource: value.rosterSource || "",
    watchedFolders: [...new Set(value.watchedFolders)],
    excludedFolders: [...new Set(value.excludedFolders)],
  };
}

function frontMatterBodyStart(source) {
  const firstEnd = source.indexOf("\n");
  if (source.slice(0, firstEnd < 0 ? source.length : firstEnd).replace(/\r$/, "") !== "---") return 0;
  if (firstEnd < 0) return -1;
  for (let start = firstEnd + 1; ; ) {
    const newline = source.indexOf("\n", start);
    const end = newline < 0 ? source.length : newline;
    if (source.slice(start, end).replace(/\r$/, "") === "---") return newline < 0 ? source.length : newline + 1;
    if (newline < 0) return -1;
    start = newline + 1;
  }
}

function lineContext(text) {
  const source = String(text ?? "");
  const bodyStart = frontMatterBodyStart(source);
  if (bodyStart < 0) return { fence: null, yaml: true, comment: false };
  const { fence, comment } = literalContextAtEnd(bodyStart ? source.slice(bodyStart) : source);
  return { fence, yaml: false, comment };
}

function isProtectedAnchorLine(line, flag) {
  if (flag?.protected) return true;
  const stripped = flag?.stripped ?? String(line || "").replace(/^(?=((?:\s{0,3}> ?)*))\1\s*(?:[-*+]|\d+[.)])\s+(?:\[[^\]]\]\s+)?/, "");
  return Boolean(parseFenceOpen(stripped) || isMathFenceLine(stripped) || /^\s*<!--/.test(stripped));
}

function pickSafeAnchorIndex(blockLines, preferredIndex, allowedIndices = null) {
  const flags = scanContainerProtection(blockLines);
  const clamped = Math.max(0, Math.min(blockLines.length - 1, preferredIndex));
  const isList = /^\s*(?:[-*+]|\d+[.)])\s+/.test(String(blockLines[0] || "").replace(/^(?:\s{0,3}> ?)+/, ""));
  const isSafe = idx => idx >= 0 && idx < blockLines.length
    && (!allowedIndices || allowedIndices.has(idx))
    && !(isList && idx > 0 && /^\s*(?:[-*+]|\d+[.)]|>)\s+/.test(flags[idx]?.stripped || ""))
    && !isProtectedAnchorLine(blockLines[idx], flags[idx])
    && String(flags[idx]?.stripped ?? blockLines[idx] ?? "").trim().length > 0;
  if (isSafe(clamped)) return clamped;
  for (let i = clamped - 1; i >= 0; i--) if (isSafe(i)) return i;
  for (let i = clamped + 1; i < blockLines.length; i++) if (isSafe(i)) return i;
  return -1;
}

const stripCommentProjection = (text) => String(text || "")
  .replace(/\r\n/g, "\n")
  .replace(/\n*<!-- orbit-comments:begin [^\n]+\n[\s\S]*?<!-- orbit-comments:end [^\n]+(?:\n|$)/g, "\n")
  .trimEnd();

function taskBlockHead(fm, blockText) {
  const header = JSON.stringify({
    orbit_editors: loginList(fm?.orbit_editors),
    orbit_kind: fm?.orbit_kind || "",
    orbit_owner: fm?.Owner ?? fm?.orbit_owner ?? null,
    orbit_permission: fm?.orbit_permission || "team",
  });
  return digest(`${header}\0${stripCommentProjection(blockText)}`);
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

function documentHashes(raw, known) {
  const documentHash = SHA256_HEX.test(known?.documentHash ?? "") ? known.documentHash : digest(raw);
  if (SHA256_HEX.test(known?.editorHash ?? "")) return { documentHash, editorHash: known.editorHash };
  const editorText = raw.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
  return { documentHash, editorHash: editorText === raw ? documentHash : digest(editorText) };
}

function scanMarkdown(path, raw, parseYaml, members = [], known = null) {
  if (!safePath(path)) return [];
  if (hasConflictMarkers(raw)) {
    throw new Error("Git conflict markers in source; no task edits or index overwrite allowed.");
  }
  const { properties: fm, body, offset } = splitFrontmatter(raw, parseYaml);
  if (/\.excalidraw\.md$/i.test(path) || Object.prototype.hasOwnProperty.call(fm, "excalidraw-plugin")) return [];
  const lines = body.split(/\r?\n/);
  const records = [];
  const provisional = [];
  const duplicate = new Map();
  const { documentHash, editorHash } = documentHashes(raw, known);
  const own = documentOwner(fm);
  const managed = fm.orbit_kind === "task";
  const documentTask = fm.orbit_kind === "document-task";
  if (managed && !ID.test(fm.orbit_id || "")) throw new Error("Task note has an invalid orbit_id; preserve its source and repair the identity.");
  if ((managed || documentTask) && fm.orbit_status !== undefined && !STATES.includes(fm.orbit_status)) throw new Error("Task note has an unsupported orbit_status.");
  if (fm.orbit_due && (typeof fm.orbit_due !== "string" || !/^\d{4}-\d\d-\d\d$/.test(fm.orbit_due) || Number.isNaN(Date.parse(fm.orbit_due)) || new Date(fm.orbit_due).toISOString().slice(0, 10) !== fm.orbit_due)) {
    throw new Error("Use a valid YYYY-MM-DD due date.");
  }
  if (fm.orbit_permission !== undefined && !["team", "participants", "owner"].includes(fm.orbit_permission)) {
    throw new Error("Unsupported document permission; repair it before editing.");
  }

  const defaults = {
    owner: own,
    authors: documentAuthors(fm),
    documentReview: fm.status === "review",
    description: "",
    status: "backlog",
    assignee: "",
    priority: PRIORITIES.includes(fm.orbit_priority) ? fm.orbit_priority : "none",
    permission: fm.orbit_permission || "team",
    editors: loginList(fm.orbit_editors),
    parentId: "",
    labels: Array.isArray(fm.orbit_labels) ? fm.orbit_labels.filter(v => typeof v === "string") : [],
    project: String(fm.orbit_project || ""),
    cycle: String(fm.orbit_cycle || ""),
    due: String(fm.orbit_due || "").slice(0, 10),
    note: path,
    decisionId: ID.test(fm.orbit_decision || "") ? fm.orbit_decision : "",
    blockedBy: Array.isArray(fm.orbit_blocked_by) ? fm.orbit_blocked_by.filter(v => ID.test(v)) : [],
    archived: fm.orbit_archived === true,
  };
  const relatedTasks = Array.isArray(fm.orbit_related) ? [...new Set(fm.orbit_related.filter(v => ID.test(v)))] : [];
  const makeRecord = (id, kind, assignees, values, source) => ({
    id,
    kind: "task",
    nativeKind: kind,
    assignees,
    parentId: values.parentId || "",
    depth: 0,
    values: { ...defaults, ...values, assignee: assignees[0] || "" },
    source: { path, documentHash, editorHash, ...source },
    heads: [documentHash],
    conflicts: {},
    history: [],
  });

  const personal = (isPersonalTaskPath(path) || fm.orbit_kind === "personal-tasks" || raw.includes("<!-- orbit-tasks:"))
    ? parsePersonalTasks(raw)
    : null;
  if (personal) {
    const rawLineStarts = lineStarts(raw);
    const lineOf = at => lineAt(rawLineStarts, at);
    for (const task of personal.tasks) {
      const { data } = task;
      const text = task.text.replace(/\r\n/g, "\n").replace(/\n$/, "");
      if (data.note && !safePath(data.note)) throw new Error("Personal task has an unsafe related-note path.");
      if (Buffer.byteLength(text, "utf8") > 65536) throw new Error("A task block exceeds 64 KiB.");
      const line = lineOf(task.start);
      const blockHead = taskBlockHead(fm, text);
      records.push({
        ...makeRecord(
          data.id,
          "task",
          data.assignees,
          { ...data, description: task.description, note: data.note || "", rank: data.rank ?? line },
          {
            line,
            endLine: line + text.split("\n").length - 1,
            primaryLine: lineOf(task.primaryStart),
            blockId: `orbit-${data.id}`,
            text,
            hash: digest(text),
            blockHead,
            checkbox: task.checkbox,
            checkStatus: checkState(task.checkbox),
            managed: true,
            personal: true,
            stable: true,
            structure: "task",
            section: task.section,
            headings: [],
            headingLink: "",
          }
        ),
        heads: [blockHead],
      });
    }
    const start = lineOf(personal.begin.start) - offset;
    const end = lineOf(personal.end.start) - offset;
    for (let i = Math.max(0, start); i <= end && i < lines.length; i++) lines[i] = "";
  }

  const nodes = structuralBlocks(lines);
  const roster = rosterIndex(members);
  const maskedBody = maskLiterals(lines.join("\n"));
  let position = 0;
  const assignmentLines = lines.map(line => {
    const masked = maskedBody.slice(position, position + line.length);
    position += line.length + 1;
    return masked;
  });
  const assignedDocument = resolveAssignments(fm.orbit_assignees, members);
  const firstLine = lines.findIndex(line => line.trim());
  const declaration = lines[firstLine] || "";
  const declarationSpans = firstLine >= 0 ? spansOfMasked(assignmentLines[firstLine], roster) : [];
  const declared = loginsOfSpans(declarationSpans, roster);
  const isDeclaration = !managed && !personal && declared.length && /^[\s,，;；、]*$/.test(replaceMentions(declaration, [], members));
  if (isDeclaration) assignedDocument.push(...declared.filter(login => !assignedDocument.includes(login)));
  const documentOwn = ownAssignments(fm.orbit_assignees, members);
  if (isDeclaration) {
    const ownPeopleFound = ownPeopleOfSpans(declarationSpans);
    documentOwn.all ||= ownPeopleFound.all;
    documentOwn.logins = [...new Set([...documentOwn.logins, ...ownPeopleFound.logins])];
  }
  let document = null;
  if (!managed && !personal && (assignedDocument.length || documentTask) && body.trim()) {
    document = { type: "document", start: 0, end: lines.length - 1, ownText: String(fm.orbit_title || path.split("/").at(-1).replace(/\.md$/i, "")), parent: null };
    if (isDeclaration) {
      const index = nodes.findIndex(node => node.start === firstLine && node.type === "paragraph" && node.end === firstLine);
      if (index >= 0) nodes.splice(index, 1);
    }
    nodes.unshift(document);
    for (const node of nodes.slice(1)) if (!node.parent) node.parent = document;
  }

  for (const node of nodes) {
    if (node.type === "document") node.lines = [];
    else if (node.type === "paragraph" || node.type === "table") {
      node.lines = Array.from({ length: node.end - node.start + 1 }, (_, index) => node.start + index);
    } else {
      node.lines = [node.start];
    }
  }
  for (const node of nodes) {
    if (node.type === "paragraph" && node.parent?.type === "list") node.parent.lines.push(...node.lines);
  }
  const textOf = numbers => numbers.map(line => assignmentLines[line]).join("\n");
  const claimed = (node, line) => {
    for (let parent = node.parent; parent; parent = parent.parent) if (parent.lines.includes(line)) return true;
    return false;
  };
  const headingTexts = new Map();
  const headingText = node => {
    if (!headingTexts.has(node)) {
      headingTexts.set(node, replaceMentions(node.ownText.replace(/<!--[\s\S]*?(?:-->|$)/g, " "), [], members).replace(/\s+\^[\w-]+\s*$/, "").replace(/\s+/g, " ").trim());
    }
    return headingTexts.get(node);
  };
  const headingLink = node => node.ownText.replace(/<!--[\s\S]*?(?:-->|$)/g, " ").replace(/\s+\^[\w-]+\s*$/, "").replace(/\s+/g, " ").trim();

  let primaryFound = false;
  const folded = new Set();

  for (const node of nodes) {
    const inherited = node.parent?.assigned || assignedDocument;
    const assignmentText = textOf(node.lines);
    const ownText = textOf(node.lines.filter(line => !claimed(node, line)));
    const assignmentSpans = spansOfMasked(assignmentText, roster);
    let ownSpans = null;
    const ownSpansOf = () => (ownSpans ??= spansOfMasked(ownText, roster));
    const assigned = [...new Set([...inherited, ...loginsOfSpans(assignmentSpans, roster)])];
    node.assigned = assigned;
    if (node.type === "paragraph" && node.parent?.type === "list") continue;

    const checkbox = node.checkbox ?? null;
    const primary = lines[node.start];
    let effectiveEnd = node.end;
    let tableAnchorMatch = null;
    let listAnchorLine = -1;
    let listAnchorMatch = null;
    let listMarkerId = null;

    if (node.type === "table") {
      const next1 = STANDALONE_ANCHOR.exec(lines[node.end + 1] || "");
      const next2 = !next1 && lines[node.end + 1] !== undefined && !lines[node.end + 1].trim()
        ? STANDALONE_ANCHOR.exec(lines[node.end + 2] || "")
        : null;
      if (next1) {
        tableAnchorMatch = next1;
        effectiveEnd = node.end + 1;
      } else if (next2) {
        tableAnchorMatch = next2;
        effectiveEnd = node.end + 2;
      }
    } else if (node.type === "list") {
      const ownSet = new Set(node.lines);
      const blockSlice = lines.slice(node.start, node.end + 1);
      const sliceFlags = scanContainerProtection(blockSlice);
      for (const lineIdx of [...ownSet].sort((a, b) => a - b)) {
        const rel = lineIdx - node.start;
        if (rel < 0 || rel >= blockSlice.length || sliceFlags[rel]?.protected) continue;
        const textLine = lines[lineIdx] || "";
        const hit = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(textLine);
        if (hit && !listAnchorMatch) {
          listAnchorMatch = hit;
          listAnchorLine = lineIdx;
        }
        const idHit = /<!--\s*orbit-id:([0-9a-f-]{36})\s*-->/.exec(textLine);
        if (idHit && !listMarkerId) listMarkerId = idHit[1];
      }
      if (!listAnchorMatch && !listMarkerId) {
        const next1 = STANDALONE_ANCHOR.exec(lines[node.end + 1] || "");
        if (next1) {
          listAnchorMatch = next1;
          listAnchorLine = node.end + 1;
          effectiveEnd = node.end + 1;
        }
      }
      if (listAnchorLine < 0) {
        const ownRel = new Set([...ownSet].map(l => l - node.start));
        const safeRel = pickSafeAnchorIndex(blockSlice, 0, ownRel);
        listAnchorLine = safeRel >= 0 ? node.start + safeRel : node.end;
      }
    }
    const block = lines.slice(node.start, effectiveEnd + 1).join("\n");
    const request = DECISION_TAG.test(assignmentText);
    const ownRequest = DECISION_TAG.test(ownText);

    const ownsAnchor = !["document", "blockquote"].includes(node.type);
    const anchorText = node.type === "paragraph" ? node.ownText : primary;
    const anchor = ownsAnchor
      ? (tableAnchorMatch?.[1] || listAnchorMatch?.[1] || /\s\^([A-Za-z0-9-]+)\s*$/.exec(anchorText)?.[1] || "")
      : "";
    const markerId = ownsAnchor
      ? (listMarkerId || /<!--\s*orbit-id:([0-9a-f-]{36})\s*-->/.exec(node.type === "table" ? block : anchorText)?.[1] || null)
      : null;
    const anchorLine = node.type === "table"
      ? offset + (tableAnchorMatch ? effectiveEnd : node.end)
      : node.type === "list"
        ? offset + listAnchorLine
        : node.type === "paragraph"
          ? offset + (node.ownEnd ?? (node.start + Math.max(0, node.ownText.split("\n").length - 1)))
          : offset + node.start;

    let containerId = null;
    if (node.type === "document") containerId = fm.orbit_document_id;
    else if (node.type === "blockquote") {
      for (let idx = node.start; idx <= node.end; idx++) {
        const hit = CONTAINER_COMMENT.exec(lines[idx] || "");
        if (hit) { containerId = hit[1]; break; }
      }
    }

    const explicit = ID.test(containerId || "") ? containerId
      : anchor.startsWith("orbit-") && ID.test(anchor.slice(6)) ? anchor.slice(6)
        : ID.test(markerId || "") ? markerId
          : null;

    if (managed && (checkbox === null || anchor !== `orbit-${fm.orbit_id}`)) continue;
    if (managed && primaryFound) throw new Error("Task note has multiple primary anchors; preserve both and resolve before editing.");
    if (checkbox === null && !assigned.length && !request && !(documentTask && node.type === "document")) continue;

    const clean = node.ownText
      .replace(/^\[[^\]]\]\s+/, "")
      .replace(/<!--\s*orbit-(?:status:[a-z-]+|(?:container-)?id:[0-9a-f-]{36})\s*-->/g, "")
      .replace(/\s+\^[\w-]+\s*$/, "");
    const key = `${path}\0${anchor || clean.replace(/\s+/g, " ").trim()}`;
    const nth = duplicate.get(key) || 0;
    duplicate.set(key, nth + 1);

    let container = null;
    if (!managed && checkbox === null && !explicit && !ownRequest) {
      let parent = node.parent;
      while (parent && !parent.record) parent = parent.parent;
      if (parent && ["mention", "request"].includes(parent.record.nativeKind)) container = parent;
    }
    if (container) {
      for (const login of loginsOfSpans(ownSpansOf(), roster)) {
        if (!container.record.assignees.includes(login)) {
          folded.add(container);
          (container.folded ||= new Set()).add(login);
        }
      }
      const ownMentionsFound = ownPeopleOfSpans(ownSpansOf());
      if (ownMentionsFound.logins.length || ownMentionsFound.all) {
        folded.add(container);
        container.foldedOwn = [...(container.foldedOwn || []), ...ownMentionsFound.logins];
        container.foldedAll ||= ownMentionsFound.all;
      }
      continue;
    }

    if (!managed && checkbox === null && node.type !== "document" && !explicit && !ownRequest && !loginsOfSpans(ownSpansOf(), roster).length) continue;
    if (Buffer.byteLength(block, "utf8") > 65536) throw new Error("A candidate block exceeds 64 KiB; split it before indexing.");

    const id = managed ? fm.orbit_id : explicit || stableId(`${key}\0${nth}`);
    const assignees = managed ? assignedDocument : assigned;
    const inlineStatus = /<!--\s*orbit-status:([a-z-]+)\s*-->/.exec(primary)?.[1];
    const checkStatus = checkState(checkbox);
    const wholeTask = documentTask && node.type === "document";
    let status = (managed || wholeTask) && STATES.includes(fm.orbit_status)
      ? fm.orbit_status
      : STATES.includes(inlineStatus) ? inlineStatus : checkStatus;
    if (!managed && checkbox !== null && /x/i.test(checkbox)) status = "done";

    let lead = replaceMentions(clean.split("\n")[0].replace(/\s+\^[\w-]+\s*$/, ""), [], members);
    if (node.type === "blockquote" || node.parent?.type === "blockquote") {
      lead = lead.replace(/^\s*\[![^\]\s]+\][+-]?\s*(?=\S)/, "");
    }
    lead = lead.replace(/^[\s:：,，;；、]+/, "");
    const title = String(managed ? fm.orbit_title || clean : lead).replace(/\s+/g, " ").trim().slice(0, 300) || "Assignment";

    const trail = [];
    for (let parent = node.parent; parent; parent = parent.parent) if (parent.type === "heading") trail.unshift(parent);
    const target = node.type === "heading" ? node : trail.at(-1);
    const priority = !managed && checkbox !== null ? emojiPriority(assignmentLines[node.start]) : "";

    const record = makeRecord(
      id,
      wholeTask ? "document-task" : managed ? "task" : checkbox !== null ? "todo" : ownRequest || (node.type === "document" && fm.type === "decision") ? "request" : "mention",
      assignees,
      {
        title,
        status,
        due: managed || wholeTask ? defaults.due : /📅\s*(\d{4}-\d\d-\d\d)/.exec(node.ownText)?.[1] || "",
        description: managed || wholeTask ? String(fm.orbit_description || "") : "",
        note: managed ? String(fm.orbit_related_note || "") : path,
        parentId: managed || wholeTask ? String(fm.orbit_parent_id || "") : "",
        rank: Number.isFinite(fm.orbit_rank) ? fm.orbit_rank : offset + node.start,
        ...(priority ? { priority } : {}),
        ...((managed || wholeTask) && relatedTasks.length ? { related: relatedTasks.filter(other => other !== id) } : {}),
      },
      {
        line: offset + node.start,
        primaryLine: offset + node.start,
        anchorLine,
        endLine: offset + effectiveEnd,
        blockId: anchor,
        text: block,
        hash: digest(block),
        checkbox,
        managed,
        documentTask: wholeTask,
        stable: Boolean(explicit || managed),
        checkStatus,
        structure: node.type,
        headings: trail.map(headingText).filter(Boolean),
        headingLink: target ? headingLink(target) : "",
      }
    );

    if (!managed && !wholeTask) {
      const ownInfo = node.type === "document" ? documentOwn : ownPeopleOfSpans(assignmentSpans);
      record.ownMentions = [...ownInfo.logins];
      if (ownInfo.all) record.broadcast = true;
    }
    node.record = record;
    records.push(record);
    if (!managed && !explicit) provisional.push({ record, key, nth });
    if (managed) primaryFound = true;
  }

  if (managed && !primaryFound) throw new Error("Task note is missing its matching primary checkbox anchor; no substitute task was selected.");

  for (const node of folded) {
    node.record.assignees = [...new Set([...node.record.assignees, ...(node.folded || [])])];
    node.record.ownMentions = [...new Set([...node.record.ownMentions, ...(node.foldedOwn || [])])];
    if (node.foldedAll) node.record.broadcast = true;
  }

  const persistent = records.filter(record => record.source.stable).map(record => record.id);
  const used = new Set(persistent);
  if (used.size !== persistent.length) throw new Error("Duplicate task IDs or multiple primary anchors; keep both and resolve before editing.");
  for (const entry of provisional) {
    let { nth } = entry;
    while (used.has(entry.record.id)) entry.record.id = stableId(`${entry.key}\0${++nth}`);
    used.add(entry.record.id);
  }

  for (const node of nodes) {
    if (node.record && !managed && !node.record.source.documentTask) {
      let parent = node.parent;
      while (parent && !parent.record) parent = parent.parent;
      node.record.parentId = node.record.values.parentId = parent?.record.id || "";
      node.record.depth = parent ? parent.record.depth + 1 : 0;
    }
  }
  const byId = new Map(records.map(record => [record.id, record]));
  for (const record of records) {
    if (record.source.personal || record.source.documentTask) {
      const seen = new Set([record.id]);
      let parent = byId.get(record.parentId);
      while (parent) {
        if (seen.has(parent.id)) throw new Error("Task parents form a cycle.");
        seen.add(parent.id);
        record.depth++;
        parent = byId.get(parent.parentId);
      }
    }
  }
  return linkChildren(records);
}

function patchBlock(raw, record, patch, promote = false, members = []) {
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
  if (promote) throw new Error("Acceptance creates a separate personal task; original prose is not converted.");
  if (source.structure === "document") throw new Error("Edit this structural container in its source; accept it without rewriting the original.");
  if (source.structure === "blockquote") {
    if (Object.keys(patch).length) throw new Error("Edit this structural container in its source; accept it without rewriting the original.");
    if (!source.stable) {
      const isCallout = Boolean(calloutHeaderOf(lines[source.line]));
      if (isCallout) {
        let bodyLine = -1;
        for (let idx = source.line + 1; idx <= source.endLine; idx++) {
          if (/^\s{0,3}>/.test(lines[idx] || "")) {
            bodyLine = idx;
            break;
          }
        }
        if (bodyLine >= 0) lines[bodyLine] = `${lines[bodyLine].trimEnd()} <!-- orbit-container-id:${record.id} -->`;
        else lines.splice(source.line + 1, 0, `> <!-- orbit-container-id:${record.id} -->`);
      } else {
        lines[source.line] += ` <!-- orbit-container-id:${record.id} -->`;
      }
    }
    return lines.join(eol);
  }

  const blockLines = actual.split("\n");
  const primaryIndex = Math.max(0, Math.min(blockLines.length - 1, (source.primaryLine ?? source.line) - source.line));
  let block = blockLines[primaryIndex];

  if (source.structure === "table") {
    if (Object.keys(patch).length) throw new Error("Edit table content in its note; pin the table without rewriting rows.");
    const lastIdx = blockLines.length - 1;
    const standalone = STANDALONE_ANCHOR.exec(blockLines[lastIdx] || "");
    if (!standalone) {
      blockLines.push("", `^orbit-${record.id}`);
      if (source.endLine + 1 < lines.length && lines[source.endLine + 1].trim() !== "") blockLines.push("");
    } else if (standalone[1] !== `orbit-${record.id}` && !actual.includes(`orbit-id:${record.id}`)) {
      blockLines[lastIdx] = `<!-- orbit-id:${record.id} --> ${blockLines[lastIdx].trim()}`;
    }
    lines.splice(source.line, source.endLine - source.line + 1, ...blockLines);
    return lines.join(eol);
  }

  if (patch.title !== undefined) {
    const assigned = [...new Set(mentionSpans(block, members).map(span => (span.all ? "all" : span.login)))];
    if (typeof patch.title !== "string" || !patch.title.trim() || /[\r\n]/.test(patch.title)) {
      throw new Error("Task titles must be one nonempty line.");
    }
    const marker = /^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+\[[^\]]\]\s+)/.exec(block)?.[1]
      || /^(\s*#{1,6}\s+|(?:\s*>)+\s*\[![^\]\s]+\][+-]?\s*|(?:\s*>)+ ?|\s*(?:[-*+]|\d+[.)])\s+)/.exec(block)?.[1]
      || "";
    const anchor = /\s+\^[\w-]+\s*$/.exec(block)?.[0] || "";
    const metadata = [...block.matchAll(/\s*<!--\s*orbit-(?:status:[a-z-]+|id:[0-9a-f-]{36})\s*-->/g)].map(match => match[0]).join("");
    block = `${marker}${patch.title.trim()}${metadata}${anchor}`;
    if (!source.managed) block = replaceMentions(block, assigned, members);
  }
  if (patch.assignees !== undefined || patch.assignee !== undefined) {
    block = replaceMentions(block, loginList(patch.assignees ?? patch.assignee), members);
  }
  if (patch.status !== undefined) {
    if (!STATES.includes(patch.status)) throw new Error("Unknown task status.");
    if (!/^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+)\[[^\]]\]/.test(block)) throw new Error("Accept this candidate as a native task before changing status.");
    block = block
      .replace(/^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+)\[[^\]]\]/, `$1[${patch.status === "done" ? "x" : " "}]`)
      .replace(/\s*<!--\s*orbit-status:[a-z-]+\s*-->/g, "");
    if (!["todo", "done"].includes(patch.status)) {
      const anchor = /\s+\^[\w-]+\s*$/.exec(block)?.[0] || "";
      block = `${anchor ? block.slice(0, -anchor.length) : block} <!-- orbit-status:${patch.status} -->${anchor}`;
    }
  }

  blockLines[primaryIndex] = block;
  const preferred = source.anchorLine !== undefined
    ? source.anchorLine - source.line
    : primaryIndex;
  const safeIdx = pickSafeAnchorIndex(blockLines, preferred);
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
    if (!STANDALONE_ANCHOR.test(trailing) && !hasOwnIdAnchor) {
      const listLead = source.structure === "list"
        ? /^(?=((?:\s{0,3}> ?)*))\1(\s*(?:[-*+]|\d+[.)])\s+)/.exec(blockLines[0] || "")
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
  loginList,
  ownerLogin,
  BROADCAST_TOKENS,
  isBroadcastToken,
  mentions,
  mentionSpans,
  resolveAssignments,
  splitFrontmatter,
  lineContext,
  hasConflictMarkers,
  scanMarkdown,
  patchBlock,
  linkChildren,
  taskBlockHead,
};
