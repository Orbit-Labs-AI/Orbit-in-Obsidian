"use strict";

const { parsePersonalTasks, isPersonalTaskPath } = require("./task-note-format");
const { documentAuthors, documentLogins, documentOwner } = require("./document-metadata");
const { inStore, place, currentLayout } = require("./store-layout");
const { agentFolderOf, within: withinFolder } = require("./vault-paths");
const {
  BROADCAST_TOKENS, isBroadcastToken, loginList, ownerLogin, maskLiterals, literalContextAtEnd, rosterIndex,
  spansOfMasked, loginsOfSpans, ownPeopleOfSpans, mentions, mentionSpans, ownAssignments, resolveAssignments, replaceMentions,
} = require("./mentions");
const { archivedPath, hiddenPath, protectedPath, safePath, assertPhysicalPath, forgetPhysicalPaths, within } = require("../storage/vault-paths");
const { parseFenceOpen, isMathFenceLine } = require("../markdown/fences");
const { splitFrontmatter } = require("../markdown/frontmatter");
const {
  digest, stableId, calloutHeaderOf, structuralBlocks, scanContainerProtection,
  checkState, emojiPriority, linkChildren, hasConflictMarkers, validIsoDate,
} = require("../markdown/markdown");
let _docAst = null;
const safeSlice = (text, start, end) => (_docAst ||= require("../markdown/doc-ast")).safeSlice(text, start, end);
const { lineStarts, lineAt } = require("./excerpt");
const { UUID_RE: ID } = require("../runtime/ids");

const STATES = ["backlog", "todo", "in-progress", "in-review", "done", "canceled"];
const PRIORITIES = ["none", "low", "medium", "high", "urgent"];
const DEFAULT_SCOPE = Object.freeze({
  version: 1, rosterSource: "", watchedFolders: [""],
  excludedFolders: [
    "Templates", "Attachments", "Tools", "Memory", "Guides", "Collaboration",
    "templates", "attachments", "tools", "memory", "guides", "materials", "collaboration", "Agent/templates", "Agent/attachments",
  ],
  maxFiles: 5000, maxFileBytes: 1048576,
});
const DECISION_TAG = /(?:^|\s)#(?:decision|decision-needed|决策|待决策)(?![\w/-])/;
const STANDALONE_ANCHOR = /^\s*\^([A-Za-z0-9-]+)\s*$/;
const CONTAINER_COMMENT = /<!--\s*orbit-container-id:([0-9a-f-]{36})\s*-->/;
const ORBIT_ID = /<!--\s*orbit-id:([0-9a-f-]{36})\s*-->/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

const scopeWithin = (p, folder) => within(p, folder) || (agentFolderOf(folder) !== null && withinFolder(p, folder));
function inScope(p, scope, managed = true) {
  if (!safePath(p)) return false;
  const storeTask = managed && within(p, place("tasks")) && !p.endsWith("/README.md");
  if (storeTask && currentLayout() === 2) return true;
  if ((scope.excludedFolders || []).some(f => scopeWithin(p, f))) return false;
  if (managed && (storeTask || isPersonalTaskPath(p))) return true;
  if (inStore(p)) return false;
  return (scope.watchedFolders || []).some(f => scopeWithin(p, f));
}

function validateScope(value) {
  if (!value || value.version !== 1) throw new Error("Unsupported collaboration scope version.");
  for (const name of ["watchedFolders", "excludedFolders"]) {
    if (!Array.isArray(value[name]) || value[name].length > 100 || value[name].some(p => typeof p !== "string" || (p !== "" && !safePath(`${p}/scope.md`)))) {
      throw new Error(`Invalid ${name}; use safe vault-relative folder paths.`);
    }
  }
  if (value.rosterSource && !safePath(value.rosterSource)) throw new Error("Use a safe Markdown roster source path.");
  return { ...DEFAULT_SCOPE, rosterSource: value.rosterSource || "", watchedFolders: [...new Set(value.watchedFolders)], excludedFolders: [...new Set(value.excludedFolders)] };
}

function frontMatterBodyStart(source) {
  const bom = source.startsWith("\uFEFF") ? 1 : 0, firstEnd = source.indexOf("\n", bom);
  if (source.slice(bom, firstEnd < 0 ? source.length : firstEnd).replace(/\r$/, "") !== "---") return 0;
  if (firstEnd < 0) return -1;
  for (let start = firstEnd + 1;;) {
    const nl = source.indexOf("\n", start), end = nl < 0 ? source.length : nl;
    const line = source.slice(start, end).replace(/\r$/, "");
    if (line === "---" || line === "...") return nl < 0 ? source.length : nl + 1;
    if (nl < 0) return -1;
    start = nl + 1;
  }
}

function lineContext(text) {
  const source = String(text ?? ""), bodyStart = frontMatterBodyStart(source);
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
  const flags = scanContainerProtection(blockLines), clamped = Math.max(0, Math.min(blockLines.length - 1, preferredIndex));
  const isList = /^\s*(?:[-*+]|\d+[.)])\s+/.test(String(blockLines[0] || "").replace(/^(?:\s{0,3}> ?)+/, ""));
  const isSafe = idx => idx >= 0 && idx < blockLines.length && (!allowedIndices || allowedIndices.has(idx))
    && !(isList && idx > 0 && /^\s*(?:[-*+]|\d+[.)]|>)\s+/.test(flags[idx]?.stripped || ""))
    && !isProtectedAnchorLine(blockLines[idx], flags[idx]) && String(flags[idx]?.stripped ?? blockLines[idx] ?? "").trim().length > 0;
  if (isSafe(clamped)) return clamped;
  for (let i = clamped - 1; i >= 0; i--) if (isSafe(i)) return i;
  for (let i = clamped + 1; i < blockLines.length; i++) if (isSafe(i)) return i;
  return -1;
}

const stripCommentProjection = text => String(text || "").replace(/\r\n/g, "\n").replace(/\n*<!-- orbit-comments:begin [^\n]+\n[\s\S]*?<!-- orbit-comments:end [^\n]+(?:\n|$)/g, "\n").trimEnd();
function taskBlockHead(fm, blockText) {
  const meta = { orbit_editors: loginList(fm?.orbit_editors), orbit_kind: fm?.orbit_kind || "", orbit_owner: fm?.Owner ?? fm?.orbit_owner ?? null, orbit_permission: fm?.orbit_permission || "team" };
  return digest(`${JSON.stringify(meta)}\0${stripCommentProjection(blockText)}`);
}
function documentHashes(raw, known) {
  const documentHash = SHA256_HEX.test(known?.documentHash ?? "") ? known.documentHash : digest(raw);
  if (SHA256_HEX.test(known?.editorHash ?? "")) return { documentHash, editorHash: known.editorHash };
  if (!raw.includes("\r") && raw.charCodeAt(0) !== 0xfeff) return { documentHash, editorHash: documentHash };
  const editorText = raw.replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
  return { documentHash, editorHash: editorText === raw ? documentHash : digest(editorText) };
}

function withRecorded(properties, recorded) {
  if (!recorded || properties.orbit_kind === "task") return properties;
  const assigned = documentLogins(properties.orbit_assignees), same = assigned.length === recorded.assignees.length && assigned.every(login => recorded.assignees.includes(login));
  return {
    ...properties, orbit_permission: recorded.permission, orbit_editors: recorded.editors, orbit_priority: recorded.priority, orbit_decision: recorded.decisionId,
    orbit_document_id: recorded.documentId, ...(same ? {} : { orbit_assignees: recorded.assignees }),
  };
}

function scanMarkdown(path, raw, parseYaml, members = [], known = null) {
  if (!safePath(path)) return [];
  if (hasConflictMarkers(raw)) throw new Error("Git conflict markers in source; no task edits or index overwrite allowed.");
  const { properties, body, offset } = splitFrontmatter(raw, parseYaml), fm = withRecorded(properties, known?.recorded);
  if (/\.excalidraw\.md$/i.test(path) || Object.prototype.hasOwnProperty.call(fm, "excalidraw-plugin")) return [];
  const normBody = body.includes("\r") ? body.replace(/\r\n/g, "\n") : body;
  const lines = normBody.split("\n"), records = [], provisional = [], duplicate = new Map();
  const { documentHash, editorHash } = documentHashes(raw, known), own = documentOwner(fm);
  const managed = fm.orbit_kind === "task", documentTask = fm.orbit_kind === "document-task";
  if (managed && !ID.test(fm.orbit_id || "")) throw new Error("Task note has an invalid orbit_id; preserve its source and repair the identity.");
  if ((managed || documentTask) && fm.orbit_status !== undefined && !STATES.includes(fm.orbit_status)) throw new Error("Task note has an unsupported orbit_status.");
  const fmDue = fm.orbit_due ? validIsoDate(fm.orbit_due) : "";
  if (fm.orbit_due && !fmDue) throw new Error("Use a valid YYYY-MM-DD due date.");
  if (fm.orbit_permission !== undefined && !["team", "participants", "owner"].includes(fm.orbit_permission)) throw new Error("Unsupported document permission; repair it before editing.");

  const defaults = {
    owner: own, authors: documentAuthors(fm), documentReview: fm.status === "review", description: "", status: "backlog", assignee: "",
    priority: PRIORITIES.includes(fm.orbit_priority) ? fm.orbit_priority : "none", permission: fm.orbit_permission || "team",
    editors: loginList(fm.orbit_editors), parentId: "", labels: Array.isArray(fm.orbit_labels) ? fm.orbit_labels.filter(v => typeof v === "string") : [],
    project: String(fm.orbit_project || ""), cycle: String(fm.orbit_cycle || ""), due: fmDue, note: path,
    decisionId: ID.test(fm.orbit_decision || "") ? fm.orbit_decision : "", blockedBy: Array.isArray(fm.orbit_blocked_by) ? fm.orbit_blocked_by.filter(v => ID.test(v)) : [], archived: fm.orbit_archived === true,
  };
  const relatedTasks = Array.isArray(fm.orbit_related) ? [...new Set(fm.orbit_related.filter(v => ID.test(v)))] : [];
  const makeRecord = (id, kind, assignees, values, source) => ({
    id, kind: "task", nativeKind: kind, assignees, parentId: values.parentId || "", depth: 0,
    values: { ...defaults, ...values, assignee: assignees[0] || "" }, source: { path, documentHash, editorHash, ...source },
    heads: [documentHash], conflicts: {}, history: [],
  });

  const personal = (isPersonalTaskPath(path) || fm.orbit_kind === "personal-tasks" || raw.includes("<!-- orbit-tasks:")) ? parsePersonalTasks(raw) : null;
  if (personal) {
    const rawLineStarts = lineStarts(raw), lineOf = at => lineAt(rawLineStarts, at);
    for (const task of personal.tasks) {
      const { data } = task, text = task.text.replace(/\r\n/g, "\n").replace(/\n$/, "");
      if (data.note && !safePath(data.note)) throw new Error("Personal task has an unsafe related-note path.");
      if (Buffer.byteLength(text, "utf8") > 65536) throw new Error("A task block exceeds 64 KiB.");
      const line = lineOf(task.start), blockHead = taskBlockHead(fm, text);
      records.push({
        ...makeRecord(data.id, "task", data.assignees, { ...data, description: task.description, note: data.note || "", rank: data.rank ?? line }, {
          line, endLine: line + text.split("\n").length - 1, primaryLine: lineOf(task.primaryStart), blockId: `orbit-${data.id}`,
          text, hash: digest(text), blockHead, checkbox: task.checkbox, checkStatus: checkState(task.checkbox),
          managed: true, personal: true, stable: true, structure: "task", section: task.section, headings: [], headingLink: "",
        }),
        heads: [blockHead],
      });
    }
    for (let i = Math.max(0, lineOf(personal.begin.start) - offset), end = lineOf(personal.end.start) - offset; i <= end && i < lines.length; i++) lines[i] = "";
  }

  const nodes = structuralBlocks(lines), roster = rosterIndex(members);
  const bodyForMask = personal ? lines.join("\n") : normBody;
  const needMask = bodyForMask.includes("@") || bodyForMask.includes("#") || bodyForMask.includes("📅") || /[🔺⏫🔼🔽⏬]/.test(bodyForMask);
  const maskedBody = needMask ? maskLiterals(bodyForMask) : bodyForMask;
  let assignmentLines;
  if (maskedBody === bodyForMask) assignmentLines = lines;
  else {
    let pos = 0;
    assignmentLines = lines.map(l => {
      const m = maskedBody.slice(pos, pos + l.length);
      pos += l.length + 1;
      return m;
    });
  }
  const assignedDocument = resolveAssignments(fm.orbit_assignees, members), firstLine = lines.findIndex(l => l.trim());
  const declaration = lines[firstLine] || "", declarationSpans = firstLine >= 0 ? spansOfMasked(assignmentLines[firstLine], roster) : [];
  const declared = loginsOfSpans(declarationSpans, roster);
  const isDeclaration = !managed && !personal && declared.length && /^[\s,，;；、]*$/.test(replaceMentions(declaration, [], roster));
  if (isDeclaration) assignedDocument.push(...declared.filter(l => !assignedDocument.includes(l)));
  const documentOwn = ownAssignments(fm.orbit_assignees, members);
  if (isDeclaration) {
    const ownFound = ownPeopleOfSpans(declarationSpans);
    documentOwn.all ||= ownFound.all;
    documentOwn.logins = [...new Set([...documentOwn.logins, ...ownFound.logins])];
  }

  if (!managed && !personal && (assignedDocument.length || documentTask) && body.trim()) {
    const doc = { type: "document", start: 0, end: lines.length - 1, ownText: String(fm.orbit_title || path.split("/").at(-1).replace(/\.md$/i, "")), parent: null };
    if (isDeclaration) {
      const idx = nodes.findIndex(n => n.start === firstLine && n.type === "paragraph" && n.end === firstLine);
      if (idx >= 0) nodes.splice(idx, 1);
    }
    nodes.unshift(doc);
    for (const n of nodes.slice(1)) if (!n.parent) n.parent = doc;
  }

  for (const n of nodes) n.lines = n.type === "document" ? [] : (n.type === "paragraph" || n.type === "table") ? Array.from({ length: n.end - n.start + 1 }, (_, i) => n.start + i) : [n.start];
  for (const n of nodes) if (n.type === "paragraph" && n.parent?.type === "list") n.parent.lines.push(...n.lines);
  const textOf = nums => (nums.length === 0 ? "" : nums.length === 1 ? assignmentLines[nums[0]] : nums.map(l => assignmentLines[l]).join("\n"));
  const claimed = (n, l) => { for (let p = n.parent; p; p = p.parent) if (p.lines.includes(l)) return true; return false; };
  const headingTexts = new Map();
  const headingLink = n => n.ownText.replace(/<!--[\s\S]*?(?:-->|$)/g, " ").replace(/\s+\^[\w-]+\s*$/, "").replace(/\s+/g, " ").trim();
  const headingText = n => {
    if (!headingTexts.has(n)) {
      const link = headingLink(n);
      headingTexts.set(n, (link.includes("@") ? replaceMentions(link, [], roster) : link).replace(/\s+/g, " ").trim());
    }
    return headingTexts.get(n);
  };

  let primaryFound = false;
  const folded = new Set();

  for (const node of nodes) {
    const inherited = node.parent?.assigned || assignedDocument, assignmentText = textOf(node.lines);
    let hasClaimed = false;
    for (let i = 0; i < node.lines.length; i++) if (claimed(node, node.lines[i])) { hasClaimed = true; break; }
    const ownText = hasClaimed ? textOf(node.lines.filter(l => !claimed(node, l))) : assignmentText;
    const assignmentSpans = spansOfMasked(assignmentText, roster);
    let ownSpans = hasClaimed ? null : assignmentSpans;
    const ownSpansOf = () => (ownSpans ??= spansOfMasked(ownText, roster));
    const assigned = [...new Set([...inherited, ...loginsOfSpans(assignmentSpans, roster)])];
    node.assigned = assigned;
    if (node.type === "paragraph" && node.parent?.type === "list") continue;

    const checkbox = node.checkbox ?? null, primary = lines[node.start];
    let effectiveEnd = node.end, tableAnchorMatch = null, listAnchorLine = -1, listAnchorMatch = null, listMarkerId = null;
    if (node.type === "table") {
      const next1 = STANDALONE_ANCHOR.exec(lines[node.end + 1] || "");
      const next2 = !next1 && lines[node.end + 1] !== undefined && !lines[node.end + 1].trim() ? STANDALONE_ANCHOR.exec(lines[node.end + 2] || "") : null;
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
        const idHit = ORBIT_ID.exec(textLine);
        if (idHit && !listMarkerId) listMarkerId = idHit[1];
      }
      if (!listAnchorMatch && !listMarkerId) {
        const next1 = STANDALONE_ANCHOR.exec(lines[node.end + 1] || "");
        if (next1) {
          listAnchorMatch = next1;
          listAnchorLine = effectiveEnd = node.end + 1;
        }
      }
      if (listAnchorLine < 0) {
        const safeRel = pickSafeAnchorIndex(blockSlice, 0, new Set([...ownSet].map(l => l - node.start)));
        listAnchorLine = safeRel >= 0 ? node.start + safeRel : node.end;
      }
    }
    const block = lines.slice(node.start, effectiveEnd + 1).join("\n"), request = DECISION_TAG.test(assignmentText), ownRequest = DECISION_TAG.test(ownText);
    const ownsAnchor = !["document", "blockquote"].includes(node.type), anchorText = node.type === "paragraph" ? node.ownText : primary;
    const anchor = ownsAnchor ? (tableAnchorMatch?.[1] || listAnchorMatch?.[1] || /\s\^([A-Za-z0-9-]+)\s*$/.exec(anchorText)?.[1] || "") : "";
    const markerId = ownsAnchor ? (listMarkerId || ORBIT_ID.exec(node.type === "table" ? block : anchorText)?.[1] || null) : null;
    const anchorLine = node.type === "table" ? offset + (tableAnchorMatch ? effectiveEnd : node.end)
      : node.type === "list" ? offset + listAnchorLine
      : node.type === "paragraph" ? offset + (node.ownEnd ?? (node.start + Math.max(0, node.ownText.split("\n").length - 1))) : offset + node.start;
    let containerId = node.type === "document" ? fm.orbit_document_id : null;
    if (node.type === "blockquote") {
      for (let idx = node.start; idx <= node.end; idx++) {
        const hit = CONTAINER_COMMENT.exec(lines[idx] || "");
        if (hit) {
          containerId = hit[1];
          break;
        }
      }
    }
    const explicit = ID.test(containerId || "") ? containerId : anchor.startsWith("orbit-") && ID.test(anchor.slice(6)) ? anchor.slice(6) : ID.test(markerId || "") ? markerId : null;

    if (managed && (checkbox === null || anchor !== `orbit-${fm.orbit_id}`)) continue;
    if (managed && primaryFound) throw new Error("Task note has multiple primary anchors; preserve both and resolve before editing.");
    if (checkbox === null && !assigned.length && !request && !(documentTask && node.type === "document")) continue;

    const clean = node.ownText.replace(/^\[[^\]]\]\s+/, "").replace(/<!--\s*orbit-(?:status:[a-z-]+|(?:container-)?id:[0-9a-f-]{36})\s*-->/g, "").replace(/\s+\^[\w-]+\s*$/, "");
    const key = `${path}\0${anchor || clean.replace(/\s+/g, " ").trim()}`, nth = duplicate.get(key) || 0;
    duplicate.set(key, nth + 1);

    let container = null;
    if (!managed && checkbox === null && !explicit && !ownRequest) {
      let p = node.parent;
      while (p && !p.record) p = p.parent;
      if (p && ["mention", "request"].includes(p.record.nativeKind)) container = p;
    }
    if (container) {
      for (const l of loginsOfSpans(ownSpansOf(), roster)) {
        if (!container.record.assignees.includes(l)) {
          folded.add(container);
          (container.folded ||= new Set()).add(l);
        }
      }
      const ownFound = ownPeopleOfSpans(ownSpansOf());
      if (ownFound.logins.length || ownFound.all) {
        folded.add(container);
        container.foldedOwn = [...(container.foldedOwn || []), ...ownFound.logins];
        container.foldedAll ||= ownFound.all;
      }
      continue;
    }
    if (!managed && checkbox === null && node.type !== "document" && !explicit && !ownRequest && !loginsOfSpans(ownSpansOf(), roster).length) continue;
    if (Buffer.byteLength(block, "utf8") > 65536) throw new Error("A candidate block exceeds 64 KiB; split it before indexing.");

    const derived = again => { const next = stableId(`${key}\0${nth}${again ? `\0${again}` : ""}`); return node.type === "document" && known?.taken?.(next) ? derived(again + 1) : next; };
    const id = managed ? fm.orbit_id : explicit || derived(0), assignees = managed ? assignedDocument : assigned;
    const inlineStatus = /<!--\s*orbit-status:([a-z-]+)\s*-->/.exec(primary)?.[1], checkStatus = checkState(checkbox), wholeTask = documentTask && node.type === "document";
    let status = (managed || wholeTask) && STATES.includes(fm.orbit_status) ? fm.orbit_status : STATES.includes(inlineStatus) ? inlineStatus : checkStatus;
    if (!managed && checkbox !== null && /x/i.test(checkbox)) status = "done";
    const cleanLead = clean.split("\n")[0].replace(/\s+\^[\w-]+\s*$/, "");
    let lead = cleanLead.includes("@") ? replaceMentions(cleanLead, [], roster) : cleanLead;
    if (node.type === "blockquote" || node.parent?.type === "blockquote") lead = lead.replace(/^\s*\[![^\]\s]+\][+-]?\s*(?=\S)/, "");
    const title = safeSlice(String(managed ? fm.orbit_title || clean : lead.replace(/^[\s:：,，;；、]+/, "")).replace(/\s+/g, " ").trim(), 0, 300) || "Assignment";
    const trail = [];
    for (let p = node.parent; p; p = p.parent) if (p.type === "heading") trail.unshift(p);
    const target = node.type === "heading" ? node : trail.at(-1), priority = !managed && checkbox !== null ? emojiPriority(assignmentLines[node.start]) : "";
    const inlineDue = validIsoDate(/📅\s*(\d{4}-\d\d-\d\d)/.exec(assignmentText)?.[1] || "");
    const nativeKind = wholeTask ? "document-task" : managed ? "task" : checkbox !== null ? "todo" : ownRequest || (node.type === "document" && fm.type === "decision") ? "request" : "mention";

    const record = makeRecord(id, nativeKind, assignees, {
      title, status, due: managed || wholeTask ? defaults.due : inlineDue,
      description: managed || wholeTask ? String(fm.orbit_description || "") : "", note: managed ? String(fm.orbit_related_note || "") : path,
      parentId: managed || wholeTask ? String(fm.orbit_parent_id || "") : "", rank: Number.isFinite(fm.orbit_rank) ? fm.orbit_rank : offset + node.start,
      ...(priority ? { priority } : {}), ...((managed || wholeTask) && relatedTasks.length ? { related: relatedTasks.filter(o => o !== id) } : {}),
    }, {
      line: offset + node.start, primaryLine: offset + node.start, anchorLine, endLine: offset + effectiveEnd, blockId: anchor, text: block, hash: digest(block),
      checkbox, managed, documentTask: wholeTask, stable: Boolean(explicit || managed), checkStatus, structure: node.type,
      headings: trail.map(headingText).filter(Boolean), headingLink: target ? headingLink(target) : "",
    });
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
  for (const n of folded) {
    n.record.assignees = [...new Set([...n.record.assignees, ...(n.folded || [])])];
    n.record.ownMentions = [...new Set([...n.record.ownMentions, ...(n.foldedOwn || [])])];
    if (n.foldedAll) n.record.broadcast = true;
  }
  const persistent = records.filter(r => r.source.stable).map(r => r.id), used = new Set(persistent);
  if (used.size !== persistent.length) throw new Error("Duplicate task IDs or multiple primary anchors; keep both and resolve before editing.");
  for (const e of provisional) {
    let { nth } = e;
    while (used.has(e.record.id)) e.record.id = stableId(`${e.key}\0${++nth}`);
    used.add(e.record.id);
  }
  for (const n of nodes) {
    if (!n.record || managed || n.record.source.documentTask) continue;
    let p = n.parent;
    while (p && !p.record) p = p.parent;
    n.record.parentId = n.record.values.parentId = p?.record.id || "";
    n.record.depth = p ? p.record.depth + 1 : 0;
  }
  const byId = new Map(records.map(r => [r.id, r]));
  for (const r of records) {
    if (!r.source.personal && !r.source.documentTask) continue;
    const seen = new Set([r.id]);
    for (let p = byId.get(r.parentId); p; p = byId.get(p.parentId)) {
      if (seen.has(p.id)) throw new Error("Task parents form a cycle.");
      seen.add(p.id);
      r.depth++;
    }
  }
  return linkChildren(records);
}

function patchBlock(raw, record, patch, promote = false, members = []) {
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "", bodyRaw = bom ? raw.slice(1) : raw;
  const eol = bodyRaw.includes("\r\n") ? "\r\n" : "\n", lines = bodyRaw.split(/\r?\n/), source = record.source;
  const rawMatch = digest(raw) === source.documentHash;
  const editorMatch = Boolean(source.editorHash) && digest(bodyRaw.replace(/\r\n/g, "\n")) === source.editorHash;
  if (!rawMatch && !editorMatch) throw new Error("Source document changed. Refresh before editing; no other identical paragraph was selected.");
  const actual = lines.slice(source.line, source.endLine + 1).join("\n");
  if (actual !== source.text || digest(actual) !== source.hash) throw new Error("Source paragraph changed. Refresh and review before editing.");
  if (promote) throw new Error("Acceptance creates a separate personal task; original prose is not converted.");
  if (source.structure === "document") throw new Error("Edit this structural container in its source; accept it without rewriting the original.");
  if (source.structure === "blockquote") {
    if (Object.keys(patch).length) throw new Error("Edit this structural container in its source; accept it without rewriting the original.");
    if (!source.stable) {
      if (calloutHeaderOf(lines[source.line])) {
        let bodyLine = -1;
        for (let idx = source.line + 1; idx <= source.endLine; idx++) if (/^\s{0,3}>/.test(lines[idx] || "")) { bodyLine = idx; break; }
        if (bodyLine >= 0) lines[bodyLine] = `${lines[bodyLine].trimEnd()} <!-- orbit-container-id:${record.id} -->`;
        else lines.splice(source.line + 1, 0, `> <!-- orbit-container-id:${record.id} -->`);
      } else lines[source.line] += ` <!-- orbit-container-id:${record.id} -->`;
    }
    return bom + lines.join(eol);
  }

  const blockLines = actual.split("\n"), primaryIndex = Math.max(0, Math.min(blockLines.length - 1, (source.primaryLine ?? source.line) - source.line));
  let block = blockLines[primaryIndex];
  if (source.structure === "table") {
    if (Object.keys(patch).length) throw new Error("Edit table content in its note; pin the table without rewriting rows.");
    const lastIdx = blockLines.length - 1, standalone = STANDALONE_ANCHOR.exec(blockLines[lastIdx] || "");
    if (!standalone) {
      blockLines.push("", `^orbit-${record.id}`);
      if (source.endLine + 1 < lines.length && lines[source.endLine + 1].trim() !== "") blockLines.push("");
    } else if (standalone[1] !== `orbit-${record.id}` && !actual.includes(`orbit-id:${record.id}`)) {
      blockLines[lastIdx] = `<!-- orbit-id:${record.id} --> ${blockLines[lastIdx].trim()}`;
    }
    lines.splice(source.line, source.endLine - source.line + 1, ...blockLines);
    return bom + lines.join(eol);
  }

  if (patch.title !== undefined) {
    const assigned = [...new Set(mentionSpans(block, members).map(s => (s.all ? "all" : s.login)))];
    if (typeof patch.title !== "string" || !patch.title.trim() || /[\r\n]/.test(patch.title)) throw new Error("Task titles must be one nonempty line.");
    const marker = /^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+\[[^\]]\]\s+)/.exec(block)?.[1]
      || /^(\s*#{1,6}\s+|(?:\s*>)+\s*\[![^\]\s]+\][+-]?\s*|(?:\s*>)+ ?|\s*(?:[-*+]|\d+[.)])\s+)/.exec(block)?.[1] || "";
    const anchor = /\s+\^[\w-]+\s*$/.exec(block)?.[0] || "";
    const metadata = [...block.matchAll(/\s*<!--\s*orbit-(?:status:[a-z-]+|id:[0-9a-f-]{36})\s*-->/g)].map(m => m[0]).join("");
    block = `${marker}${patch.title.trim()}${metadata}${anchor}`;
    if (!source.managed) block = replaceMentions(block, assigned, members);
  }
  if (patch.assignees !== undefined || patch.assignee !== undefined) block = replaceMentions(block, loginList(patch.assignees ?? patch.assignee), members);
  if (patch.status !== undefined) {
    if (!STATES.includes(patch.status)) throw new Error("Unknown task status.");
    if (!/^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+)\[[^\]]\]/.test(block)) throw new Error("Accept this candidate as a native task before changing status.");
    block = block.replace(/^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+)\[[^\]]\]/, `$1[${patch.status === "done" ? "x" : " "}]`).replace(/\s*<!--\s*orbit-status:[a-z-]+\s*-->/g, "");
    if (!["todo", "done"].includes(patch.status)) {
      const anchor = /\s+\^[\w-]+\s*$/.exec(block)?.[0] || "";
      block = `${anchor ? block.slice(0, -anchor.length) : block} <!-- orbit-status:${patch.status} -->${anchor}`;
    }
  }

  blockLines[primaryIndex] = block;
  const safeIdx = pickSafeAnchorIndex(blockLines, source.anchorLine !== undefined ? source.anchorLine - source.line : primaryIndex);
  const hasOwnIdAnchor = actual.includes(`^orbit-${record.id}`) || actual.includes(`orbit-id:${record.id}`);
  if (safeIdx >= 0) {
    let anchored = blockLines[safeIdx];
    const existing = /(?:^|\s)\^([\w-]+)\s*$/.exec(anchored);
    if (!existing && !hasOwnIdAnchor) anchored = `${anchored.trimEnd()} ^orbit-${record.id}`;
    else if (existing && existing[1] !== `orbit-${record.id}` && !hasOwnIdAnchor) {
      const head = anchored.slice(0, existing.index).trimEnd(), leadIndent = /^(\s*)/.exec(anchored)?.[1] || "";
      anchored = head ? `${head} <!-- orbit-id:${record.id} -->${existing[0]}` : `${leadIndent}<!-- orbit-id:${record.id} --> ${existing[0].trimStart()}`;
    }
    blockLines[safeIdx] = anchored;
  } else if (!STANDALONE_ANCHOR.test(blockLines.at(-1) || "") && !hasOwnIdAnchor) {
    const listLead = source.structure === "list" ? /^(?=((?:\s{0,3}> ?)*))\1(\s*(?:[-*+]|\d+[.)])\s+)/.exec(blockLines[0] || "") : null;
    blockLines.push(`${listLead ? `${listLead[1]}${" ".repeat(listLead[2].replace(/\t/g, "    ").length)}` : ""}^orbit-${record.id}`);
  }
  lines.splice(source.line, source.endLine - source.line + 1, ...blockLines);
  return bom + lines.join(eol);
}

module.exports = {
  DEFAULT_SCOPE, digest, stableId, safePath, archivedPath, hiddenPath, protectedPath, assertPhysicalPath,
  forgetPhysicalPaths, within, inScope, validateScope, loginList, ownerLogin, BROADCAST_TOKENS, isBroadcastToken,
  mentions, mentionSpans, resolveAssignments, splitFrontmatter, lineContext, hasConflictMarkers, scanMarkdown,
  patchBlock, linkChildren, taskBlockHead,
};
