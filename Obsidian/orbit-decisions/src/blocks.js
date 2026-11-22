"use strict";

const { TFile } = require("obsidian");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { safePath, archivedPath } = require("../../orbit-core/storage/vault-paths");
const { parseDecisionBlock } = require("../../orbit-core/collab/decisions-tally");
const { blockedAtLine } = require("../../orbit-core/collab/placement");
const { fenceOpener, fencedBlocks, isDecisionFence, splitLinePrefix, quoteBlankLine } = require("./fences");
const { listItem } = require("./lists");
const { element, chip } = require("./ui");
const { provider } = require("./providers");
const { coded } = require("./errors");

function blockId(source) {
  const parsed = parseDecisionBlock(source);
  const id = typeof parsed === "string" ? parsed : parsed?.id;
  if (typeof id !== "string") throw new Error("Expected an orbit-decision JSON object containing only a UUID id.");
  return id;
}

function referenceId(source) {
  const text = String(source || "").trim();
  const fence = fenceOpener(text.split(/\r?\n/)[0]) ? fencedBlocks(text).find(block => isDecisionFence(block.info)) : null;
  return blockId(fence ? fence.body.trim() : text.startsWith("{") ? text : JSON.stringify({ id: text }));
}

function decisionBlock(id, prefix = "") {
  const body = `\`\`\`orbit-decision\n${JSON.stringify({ id })}\n\`\`\``;
  return prefix ? body.split("\n").map(line => `${prefix}${line}`).join("\n") : body;
}

const REFERENCE_HEADING = "# Decision proposal";
function generatedReference(text, id) {
  const body = String(text || "").replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---(?:\n|$)/, "").trim();
  return body.replace(/\s+/g, " ") === `${REFERENCE_HEADING}\n\n${decisionBlock(id)}`.replace(/\s+/g, " ");
}

function renderArchivedBlock(container, decision) {
  const root = element(container, "section", undefined, "orbit-ui-card is-muted orbit-decisions-card");
  root.dataset.state = "archived";
  const header = element(root, "div", undefined, "orbit-ui-card-header");
  chip(header, t("Archived"), "gray", "orbit-decisions-status").dataset.state = "archived";
  const heading = element(header, "div", undefined, "orbit-ui-card-heading");
  element(heading, "div", decision?.values.title || t("Decision"), "orbit-ui-card-title orbit-decisions-question");
  element(heading, "div", t("This note is archived. Its decision block is read-only here: no voting, owner actions or comments."), "orbit-ui-meta");
  return root;
}

function lineInsertPrefix(lineText, editor = null, line = 0) {
  const parts = splitLinePrefix(lineText);
  const item = listItem(lineText);
  if (item) {
    const continuation = parts.indent + " ".repeat(Math.max(item.markerWidth, 2));
    return `${parts.quote}${continuation}`;
  }
  if (parts.quote) return `${parts.quote}${parts.indent}`;
  if (!parts.body && parts.indent) {
    const prev = line > 0 && editor ? editor.getLine(line - 1) : "";
    const prevItem = prev ? listItem(prev) : null;
    if (prevItem || parts.indent.length < 4) return parts.indent;
  }
  return "";
}

function editRefusal(app, path) {
  const access = provider(app)?.access;
  if (!access || typeof access.can !== "function") return null;
  let verdict = null;
  try { verdict = access.can("edit", path); } catch (_) { return null; }
  if (!verdict || verdict.ok !== false || verdict.enforced !== true || verdict.reason === "unknown") return null;
  if (verdict.reason === "loading") return coded("access", "Access rules are still loading. Wait a moment and try again.");
  const owners = (Array.isArray(verdict.owners) ? verdict.owners : []).filter(login => typeof login === "string" && login).map(login => `@${login}`).join(language() === "en" ? ", " : "、");
  return owners ? coded("access", "{owners} in charge · you cannot edit this note", { owners }, { owners: verdict.owners }) : coded("access", "You cannot edit this note");
}

function captureSource(app, editor, context, { range = null, replace = false, prefix = "", replaceEmptyLine = false } = {}) {
  const file = context.file;
  if (file && (!safePath(file.path) || archivedPath(file.path, app))) throw new Error("Protected or unsafe note paths cannot receive collaboration blocks.");
  if (!file || file.extension !== "md") throw new Error("Open a Markdown note before inserting a decision.");
  const refusal = replace ? editRefusal(app, file.path) : null;
  if (refusal) throw refusal;
  const source = {
    editor, context, file, path: file.path, text: editor.getValue(), replace, prefix, replaceEmptyLine,
    from: { ...(range?.from || editor.getCursor("from")) }, to: { ...(range?.to || editor.getCursor("to")) },
  };
  source.assertCurrent = () => {
    if (context.file !== file || file.path !== source.path || context.editor !== editor ||
        app.vault.getAbstractFileByPath(source.path) !== file || editor.getValue() !== source.text ||
        !app.workspace.getLeavesOfType("markdown").some((leaf) => leaf.view.editor === editor && leaf.view.file === file)) {
      throw new Error("The original note or editor changed. Nothing was inserted into another note.");
    }
  };
  return source;
}

function commandSource(app, editor, context) {
  const from = editor.getCursor("from"), to = editor.getCursor("to");
  const selected = from.line !== to.line || from.ch !== to.ch;
  const line = selected ? (to.ch === 0 && to.line > from.line ? to.line - 1 : to.line) : from.line;
  const text = editor.getLine(line);
  const parts = splitLinePrefix(text);
  const empty = !selected && !parts.body.trim();
  const at = empty ? { line, ch: 0 } : { line, ch: text.length };
  const range = empty ? { from: { line, ch: 0 }, to: { line, ch: text.length } } : { from: at, to: at };
  if (blockedAtLine(editor, at.line, text.slice(0, at.ch))) throw new Error("A vote cannot go into front matter, a code block or a comment. Move the cursor and try again.");
  const prefix = lineInsertPrefix(text, editor, line);
  return captureSource(app, editor, context, { range, prefix, replaceEmptyLine: empty });
}

function insertBlock(source, id) {
  source.assertCurrent();
  const editor = source.editor, prefix = source.prefix || "", block = decisionBlock(id, prefix);
  const quoteBlank = quoteBlankLine(prefix);
  const trailingQuote = quoteBlank ? `\n${quoteBlank}` : "\n";
  const last = source.replace && source.to.line >= (editor.lineCount?.() ?? Infinity) - 1;
  const line = source.from.line;
  const curParts = splitLinePrefix(editor.getLine(line) || "");
  const prevEmpty = line === 0 || !splitLinePrefix(editor.getLine(line - 1) || "").body.trim();
  const emptyLine = Boolean(source.replaceEmptyLine || (!source.replace && source.from.ch === 0 && !curParts.body.trim()));
  const spaced = !source.replace && emptyLine && prevEmpty;
  const above = spaced ? "" : !source.replace && source.from.ch > 0 ? "\n" : `${quoteBlank}\n`;
  const text = source.replace
    ? `${block}${last ? (quoteBlank ? trailingQuote : "\n") : ""}`
    : `${above}${block}${quoteBlank ? trailingQuote : "\n"}`;
  let replaced = "";
  try { replaced = editor.getRange?.(source.from, source.to) ?? ""; } catch (_) { replaced = ""; }
  editor.replaceRange(text, source.from, source.to);
  try {
    const below = source.from.line + (source.replace || spaced ? 3 : 4);
    const targetLine = Math.min(below, Math.max(0, (editor.lineCount?.() ?? below + 1) - 1));
    const afterText = editor.getLine?.(targetLine) || "";
    const ch = quoteBlank && afterText.trim() === quoteBlank ? afterText.length : 0;
    editor.setCursor({ line: targetLine, ch });
    editor.focus?.();
  } catch (_) {}
  return { path: source.path, block, inserted: text, replaced };
}

async function removePlacement(app, placement) {
  const { path, block, inserted, replaced } = placement;
  const tries = [[inserted, replaced], [`${block}\n`, ""], [block, ""]];
  const view = app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).find(item => item?.file?.path === path && item.editor);
  if (view) {
    const editor = view.editor, text = editor.getValue();
    for (const [needle, replacement] of tries) {
      const index = text.indexOf(needle);
      if (index < 0 || text.indexOf(needle, index + 1) >= 0) continue;
      editor.replaceRange(replacement, editor.offsetToPos(index), editor.offsetToPos(index + needle.length));
      return;
    }
    throw new Error("The vote's block is no longer in the note.");
  }
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) throw new Error("The note is no longer there.");
  let removed = false;
  await app.vault.process(file, text => {
    for (const [needle, replacement] of tries) {
      const index = text.indexOf(needle);
      if (index < 0) continue;
      removed = true;
      return text.slice(0, index) + replacement + text.slice(index + needle.length);
    }
    return text;
  });
  if (!removed) throw new Error("The vote's block is no longer in the note.");
}

function restoreEditor(source) {
  try { source.editor.focus?.(); source.editor.setSelection?.(source.from, source.to); } catch (_) {}
}

function cursorRect(editor, pos) {
  try {
    const view = editor?.cm, rect = view?.coordsAtPos?.(editor.posToOffset(pos));
    if (rect) return rect;
    const box = view?.contentDOM?.getBoundingClientRect?.();
    if (box) return { left: box.left + 24, top: box.top + 24, bottom: box.top + 24 };
  } catch (_) {}
  return null;
}

module.exports = { blockId, referenceId, decisionBlock, REFERENCE_HEADING, generatedReference, renderArchivedBlock, lineInsertPrefix, editRefusal, captureSource, commandSource, insertBlock, removePlacement, restoreEditor, cursorRect };
