"use strict";

const { TFile } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { rewriteNote } = require("../../orbit-core/storage/open-editor");
const { safePath, archivedPath } = require("../../orbit-core/storage/vault-paths");
const { DECISION_OPTIONS_MAX, OPTION_LABEL_MAX_CHARS, RECORD_TITLE_MAX_CHARS } = require("../../orbit-core/collab/core-constants");
const { parseDecisionBlock, isDecisionFence } = require("../../orbit-core/collab/decisions-tally");
const { fenceOpener: coreOpener, fencedBlocks } = require("../../orbit-core/markdown/fences");
const { editRefusal } = require("../../orbit-core/collab/edit-refusal");
const { blockedAtLine } = require("../../orbit-core/collab/placement");
const { el, chip } = require("./ui");
const { provider, coded, must } = require("./providers");

const MAX_SCAN_LINE = 4096;
const REFERENCE_HEADING = "# Decision proposal";

const normQuote = q => (!q ? "" : /[ \t]$/.test(q) ? q : `${q} `);
const quoteBlank = p => { const s = String(p || ""), at = s.lastIndexOf(">"); return at >= 0 ? s.slice(0, at + 1) : ""; };
const indentOf = s => [...String(s || "").match(/^[ \t]*/)[0]].reduce((d, c) => d + (c === "\t" ? 4 : 1), 0);

function unquote(line) {
  const raw = String(line ?? "");
  let i = 0, depth = 0;
  while (i < raw.length) {
    let k = i, s = 0;
    while (k < raw.length && s < 3 && (raw[k] === " " || raw[k] === "\t")) { k++; s++; }
    if (raw[k] !== ">") break;
    depth++;
    i = k + 1 + (raw[k + 1] === " " || raw[k + 1] === "\t" ? 1 : 0);
  }
  return { depth, quote: raw.slice(0, i), rest: raw.slice(i) };
}

function splitLinePrefix(line) {
  const { depth, quote, rest } = unquote(line), indent = /^[ \t]*/.exec(rest)[0];
  return { depth, rawQuote: quote, quote: normQuote(quote), indent, body: rest.slice(indent.length) };
}

function fenceOpener(line) {
  const raw = String(line ?? "");
  return raw && raw.length <= MAX_SCAN_LINE && (raw.includes("```") || raw.includes("~~~")) ? coreOpener(raw) : null;
}

function listItem(line) {
  const raw = String(line ?? "");
  if (raw.length > MAX_SCAN_LINE) return null;
  const { depth: quoteDepth, quote: rawQuote, rest } = unquote(raw);
  const m = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/.exec(rest);
  if (!m) return null;
  const [, indent, marker, space = "", tail = ""] = m;
  const markerWidth = !tail || space.length > 4 ? marker.length + 1 : marker.length + space.length;
  const text = tail.replace(/^\[.\](?:[ \t]+|$)/, "").replace(/\s+/g, " ").trim();
  return { depth: indentOf(indent), indent, markerWidth, quoteDepth, quote: normQuote(rawQuote), text };
}

function cleanQuestion(line) {
  const raw = String(line || "");
  return raw.length > MAX_SCAN_LINE ? "" : unquote(raw).rest.trim().replace(/^#{1,6}(?:[ \t]+|$)/, "").trim().replace(/[:：]+$/, "").trim();
}

function parseListSelection(lines, before = "") {
  const rows = (lines || []).map(String);
  let first = 0, last = rows.length - 1;
  while (first <= last && !unquote(rows[first]).rest.trim()) first++;
  while (last >= first && !unquote(rows[last]).rest.trim()) last--;
  const start = rows.findIndex((r, i) => i >= first && i <= last && !!listItem(r));
  if (start < 0) return { ok: false, code: "no-list" };
  const firstItem = listItem(rows[start]), lead = rows.slice(first, start).filter(l => unquote(l).rest.trim());
  if (lead.length > 1 || lead.some(listItem)) return { ok: false, code: "outside" };
  const questionSelected = lead.length === 1;
  const question = cleanQuestion(questionSelected ? lead[0] : start === first && unquote(before).rest.trim() && !listItem(before) ? before : "");
  const top = firstItem.depth, qd = firstItem.quoteDepth, items = [];
  let nested = false;
  for (let i = start; i <= last; i++) {
    const s = unquote(rows[i]);
    if (!s.rest.trim()) continue;
    if (s.depth !== qd) return { ok: false, code: "outside" };
    const item = listItem(rows[i]), d = indentOf(s.rest);
    if (item && d === top) items.push([item.text]);
    else if (item && d < top) return { ok: false, code: "nesting" };
    else if (d > top) { nested = true; items.at(-1).push(item ? item.text : s.rest.trim()); }
    else return { ok: false, code: "outside" };
  }
  const options = items.map(p => p.filter(Boolean).join(" · ")).filter(Boolean);
  if (options.length < 2) return { ok: false, code: nested ? "nesting" : "few" };
  let prefix = `${firstItem.quote}${firstItem.indent}`;
  if (questionSelected) {
    const ls = unquote(lead[0]), li = /^[ \t]*/.exec(ls.rest)[0];
    if (ls.depth === qd && indentOf(li) <= top) prefix = `${firstItem.quote}${li}`;
    else if (ls.depth < qd) prefix = `${normQuote(ls.quote)}${li}`;
  }
  return { ok: true, options, question, questionSelected, from: first, to: last, prefix };
}

const optionLines = text => String(text || "").split(/\r?\n/).map(l => (listItem(l)?.text ?? l).replace(/\s+/g, " ").trim()).filter(Boolean);

function checkVote(title, labels) {
  const q = String(title || "").trim();
  if (!q) return "Enter a decision title.";
  if (q.length > RECORD_TITLE_MAX_CHARS) return "Keep the question under 300 characters.";
  if (labels.length < 2) return "Add at least two options.";
  if (labels.length > DECISION_OPTIONS_MAX) return "A decision needs 2–20 option labels.";
  if (labels.some(l => l.length > OPTION_LABEL_MAX_CHARS)) return "Keep each option under 200 characters.";
  return new Set(labels.map(l => l.toLocaleLowerCase())).size !== labels.length ? "Each option needs its own wording." : "";
}

function blockId(source) {
  const p = parseDecisionBlock(source), id = typeof p === "string" ? p : p?.id;
  must(typeof id === "string", "Expected an orbit-decision JSON object containing only a UUID id.");
  return id;
}

function referenceId(source) {
  const s = String(source || "").trim();
  const f = fenceOpener(s.split(/\r?\n/)[0]) ? fencedBlocks(s).find(b => isDecisionFence(b.info)) : null;
  return blockId(f ? f.body.trim() : s.startsWith("{") ? s : JSON.stringify({ id: s }));
}

function decisionBlock(id, prefix = "") {
  const body = `\`\`\`orbit-decision\n${JSON.stringify({ id })}\n\`\`\``;
  return prefix ? body.split("\n").map(l => `${prefix}${l}`).join("\n") : body;
}

function generatedReference(text, id) {
  const body = String(text || "").replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---(?:\n|$)/, "").trim();
  return body.replace(/\s+/g, " ") === `${REFERENCE_HEADING} ${decisionBlock(id)}`.replace(/\s+/g, " ");
}

function renderArchivedBlock(container, decision) {
  const root = el(container, "section", "orbit-ui-card is-muted orbit-decisions-card", undefined, { data: { state: "archived" } });
  const header = el(root, "div", "orbit-ui-card-header");
  chip(header, t("Archived"), "gray").dataset.state = "archived";
  const head = el(header, "div", "orbit-ui-card-heading");
  el(head, "div", "orbit-ui-card-title od-title", decision?.values.title || t("Decision"));
  el(head, "div", "orbit-ui-meta", t("This note is archived. Its decision block is read-only here: no voting, owner actions or comments."));
  return root;
}

function lineInsertPrefix(lineText, editor = null, line = 0) {
  const parts = splitLinePrefix(lineText), item = listItem(lineText);
  if (item) return `${parts.quote}${parts.indent}${" ".repeat(Math.max(item.markerWidth, 2))}`;
  if (parts.quote) return `${parts.quote}${parts.indent}`;
  if (!parts.body && parts.indent) {
    const prev = line > 0 && editor ? editor.getLine(line - 1) : "";
    if ((prev && listItem(prev)) || parts.indent.length < 4) return parts.indent;
  }
  return "";
}

const NOTE_CHANGED = "The original note or editor changed. Nothing was inserted into another note.";

function checkPlacement(app, path, { exempt = false } = {}) {
  const access = provider(app)?.access;
  if (!access) return;
  let verdict;
  try { verdict = access.can("edit", path); } catch {}
  const refusal = editRefusal(verdict, { managed: true });
  if (!refusal || (exempt && ["folder", "document"].includes(refusal.reason))) return;
  if (refusal.pending) throw coded("access", "Access rules are still loading. Wait a moment and try again.");
  const owners = refusal.owners.map(l => `@${l}`).join(language() === "en" ? ", " : "、");
  throw owners ? coded("access", "{owners} in charge · you cannot edit this note", { owners }, { owners: refusal.owners }) : coded("access", "You cannot edit this note");
}

function captureSource(app, editor, context, { range = null, replace = false, prefix = "", replaceEmptyLine = false } = {}) {
  const file = context.file;
  must(!file || (safePath(file.path) && !archivedPath(file.path, app)), "Protected or unsafe note paths cannot receive collaboration blocks.");
  must(file && file.extension === "md", "Open a Markdown note before inserting a decision.");
  const check = () => checkPlacement(app, file.path, { exempt: !replace });
  check();
  const source = {
    editor, context, file, path: file.path, text: editor.getValue(), replace, prefix, replaceEmptyLine,
    from: { ...(range?.from || editor.getCursor("from")) }, to: { ...(range?.to || editor.getCursor("to")) },
  };
  source.assertCurrent = () => {
    must(context.file === file && file.path === source.path && context.editor === editor
      && app.vault.getAbstractFileByPath(source.path) === file && editor.getValue() === source.text
      && app.workspace.getLeavesOfType("markdown").some(l => l.view.editor === editor && l.view.file === file), NOTE_CHANGED);
    check();
  };
  return source;
}

function commandSource(app, editor, context) {
  const from = editor.getCursor("from"), to = editor.getCursor("to"), sel = from.line !== to.line || from.ch !== to.ch;
  const line = sel ? (to.ch === 0 && to.line > from.line ? to.line - 1 : to.line) : from.line;
  const text = editor.getLine(line), empty = !sel && !splitLinePrefix(text).body.trim();
  const at = { line, ch: empty ? 0 : text.length };
  must(!blockedAtLine(editor, at.line, text.slice(0, at.ch)), "A vote cannot go into front matter, a code block or a comment. Move the cursor and try again.");
  return captureSource(app, editor, context, { range: empty ? { from: at, to: { line, ch: text.length } } : { from: at, to: at }, prefix: lineInsertPrefix(text, editor, line), replaceEmptyLine: empty });
}

function insertBlock(source, id) {
  source.assertCurrent();
  const ed = source.editor, prefix = source.prefix || "", block = decisionBlock(id, prefix);
  const qb = quoteBlank(prefix), trail = qb ? `\n${qb}` : "\n", line = source.from.line;
  const last = source.replace && source.to.line >= (ed.lineCount?.() ?? Infinity) - 1;
  const prevEmpty = line === 0 || !splitLinePrefix(ed.getLine(line - 1) || "").body.trim();
  const emptyLine = !!(source.replaceEmptyLine || (!source.replace && source.from.ch === 0 && !splitLinePrefix(ed.getLine(line) || "").body.trim()));
  const spaced = !source.replace && emptyLine && prevEmpty;
  const above = spaced ? "" : !source.replace && source.from.ch > 0 ? "\n" : `${qb}\n`;
  const text = source.replace ? `${block}${last ? trail : ""}` : `${above}${block}${trail}`;
  let replaced = "";
  try { replaced = ed.getRange?.(source.from, source.to) ?? ""; } catch {}
  ed.replaceRange(text, source.from, source.to);
  try {
    const below = line + (source.replace || spaced ? 3 : 4);
    const target = Math.min(below, Math.max(0, (ed.lineCount?.() ?? below + 1) - 1));
    const after = ed.getLine?.(target) || "";
    ed.setCursor({ line: target, ch: qb && after.trim() === qb ? after.length : 0 });
    ed.focus?.();
  } catch {}
  return { path: source.path, block, inserted: text, replaced };
}

async function removePlacement(app, { path, block, inserted, replaced }) {
  const tries = [[inserted, replaced], [`${block}\n`, ""], [block, ""]];
  const hitOf = (s, inNote = text => text) => tries.map(pair => pair.map(inNote)).map(([n, r]) => [s.indexOf(n), n, r]).find(([i]) => i >= 0);
  const view = app.workspace.getLeavesOfType("markdown").map(l => l.view).find(v => v?.file?.path === path && v.editor && v.getMode?.() !== "preview");
  if (view) {
    const ed = view.editor, s = ed.getValue(), hit = hitOf(s);
    must(hit && s.indexOf(hit[1], hit[0] + 1) < 0, "The vote's block is no longer in the note.");
    ed.replaceRange(hit[2], ed.offsetToPos(hit[0]), ed.offsetToPos(hit[0] + hit[1].length));
    return;
  }
  const file = app.vault.getAbstractFileByPath(path);
  must(file instanceof TFile, "The note is no longer there.");
  await rewriteNote(app, file, s => {
    const hit = hitOf(s, text => (s.includes("\r\n") ? text.replace(/\n/g, "\r\n") : text));
    must(hit, "The vote's block is no longer in the note.");
    return s.slice(0, hit[0]) + hit[2] + s.slice(hit[0] + hit[1].length);
  });
}

const restoreEditor = s => { try { s.editor.focus?.(); s.editor.setSelection?.(s.from, s.to); } catch {} };

function cursorRect(editor, pos) {
  try {
    const cm = editor?.cm, r = cm?.coordsAtPos?.(editor.posToOffset(pos));
    if (r) return r;
    const b = cm?.contentDOM?.getBoundingClientRect?.();
    if (b) return { left: b.left + 24, top: b.top + 24, bottom: b.top + 24 };
  } catch {}
  return null;
}

module.exports = {
  MAX_SCAN_LINE, REFERENCE_HEADING, VOTE_OPTIONS_MAX: DECISION_OPTIONS_MAX, OPTION_LABEL_MAX_CHARS,
  QUESTION_MAX_CHARS: RECORD_TITLE_MAX_CHARS, unquote, splitLinePrefix, fenceOpener, listItem,
  cleanQuestion, parseListSelection, optionLines, checkVote, blockId, referenceId, decisionBlock,
  generatedReference, renderArchivedBlock, lineInsertPrefix, checkPlacement, NOTE_CHANGED, captureSource,
  commandSource, insertBlock, removePlacement, restoreEditor, cursorRect,
};
