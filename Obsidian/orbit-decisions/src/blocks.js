"use strict";

// Decision blocks in notes: references, the generated reference note, the inert block of an archived note, and putting
// a new vote's block into an editor or taking it out again.
const { TFile } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { safePath, archivedPath } = require("../../orbit-core/collab/markdown");
const { parseDecisionBlock } = require("../../orbit-core/collab/decisions-tally");
const { blockedAtLine } = require("./placement");
const { fenceOpener, fencedBlocks, isDecisionFence, splitLinePrefix, quoteBlankLine, unquote } = require("./fences");
const { listItem } = require("./lists");
const { element, chip } = require("./ui");

function blockId(source) {
  const parsed = parseDecisionBlock(source);
  // Accept either the parsed reference object or its id from the core parser.
  const id = typeof parsed === "string" ? parsed : parsed?.id;
  if (typeof id !== "string") throw new Error("Expected an orbit-decision JSON object containing only a UUID id.");
  return id;
}

// A pasted reference: a decision block (any fence fences.js reads), its JSON, or a bare ID.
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
// A reference note may go to the trash only while it holds nothing but its properties, the generated heading and the block.
function generatedReference(text, id) {
  const body = String(text || "").replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---(?:\n|$)/, "").trim();
  return body.replace(/\s+/g, " ") === `${REFERENCE_HEADING}\n\n${decisionBlock(id)}`.replace(/\s+/g, " ");
}

// A decision block inside an archived note (Archive segment or Obsidian's Excluded files) stays inert: one muted card with
// the question as plain text, no ballot, owner actions or discussion. The live decision itself is unchanged.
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

// The note and editor a new vote goes into. `range` replaces those lines instead of the selection (a selected list
// becomes the vote, `replace: true`); every later insertion checks that the note and its text are still the same.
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

function captureSource(app, editor, context, { range = null, replace = false, prefix = "", replaceEmptyLine = false } = {}) {
  const file = context.file;
  if (file && (!safePath(file.path) || archivedPath(file.path, app))) throw new Error("Protected or unsafe note paths cannot receive collaboration blocks.");
  if (!file || file.extension !== "md") throw new Error("Open a Markdown note before inserting a decision.");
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

// Where a command puts a new vote: on the cursor's line when it is empty, else below the cursor's line, or below a
// selection (the selected text stays): never inside a line and never over selected text. Like the slash menu, never in
// front matter, a code block or a comment.
function commandSource(app, editor, context) {
  const from = editor.getCursor("from"), to = editor.getCursor("to");
  const selected = from.line !== to.line || from.ch !== to.ch;
  // A selection that ends at the start of a line ends on the line before it.
  const line = selected ? (to.ch === 0 && to.line > from.line ? to.line - 1 : to.line) : from.line;
  const text = editor.getLine(line);
  const parts = splitLinePrefix(text);
  const empty = !selected && !parts.body.trim();
  const at = empty ? { line, ch: 0 } : { line, ch: text.length };
  const range = empty ? { from: { line, ch: 0 }, to: { line, ch: text.length } } : { from: at, to: at };
  if (blockedAtLine(editor, at.line, at.ch)) throw new Error("A vote cannot go into front matter, a code block or a comment. Move the cursor and try again.");
  const prefix = lineInsertPrefix(text, editor, line);
  return captureSource(app, editor, context, { range, prefix, replaceEmptyLine: empty });
}

// The block goes in with one editor change (Cmd+Z restores what it replaced, but the vote stays), then the cursor moves
// below it so the card renders. Returns where it went, so Undo in the notice can take it out again: {path, block,
// inserted, replaced} with the exact text inserted and the text it replaced.
function insertBlock(source, id) {
  source.assertCurrent();
  const editor = source.editor, prefix = source.prefix || "", block = decisionBlock(id, prefix);
  const quoteBlank = quoteBlankLine(prefix);
  const trailingQuote = quoteBlank ? `\n${quoteBlank}` : "\n";
  // A list replaced at the end of the note gets a line below it, so the cursor can leave the block and the card renders.
  const last = source.replace && source.to.line >= (editor.lineCount?.() ?? Infinity) - 1;
  // On an empty line that already follows a blank line (or the top), the block needs no blank line of its own above it.
  const line = source.from.line;
  const curParts = splitLinePrefix(editor.getLine(line) || "");
  const prevEmpty = line === 0 || !splitLinePrefix(editor.getLine(line - 1) || "").body.trim();
  const emptyLine = Boolean(source.replaceEmptyLine || (!source.replace && source.from.ch === 0 && !curParts.body.trim()));
  const spaced = !source.replace && emptyLine && prevEmpty;
  const above = spaced ? "" : `${quoteBlank}\n`;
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
  } catch (_) { /* The block is in; only the cursor stayed. */ }
  return { path: source.path, block, inserted: text, replaced };
}

// Takes a vote's block out of its note again, restoring the text it replaced (a list that became the vote): in the note's
// open editor when there is one (editor undo brings it back), else in the file. The block names its vote's ID, so its
// text is unique; when the text around it changed, only the block goes.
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

// Back to the editor as it was: focus and the original cursor or selection.
function restoreEditor(source) {
  try { source.editor.focus?.(); source.editor.setSelection?.(source.from, source.to); } catch (_) { /* The note closed. */ }
}

// The screen rectangle of a position in Obsidian's CodeMirror editor (editor.cm), else near the editor's top.
function cursorRect(editor, pos) {
  try {
    const view = editor?.cm, rect = view?.coordsAtPos?.(editor.posToOffset(pos));
    if (rect) return rect;
    const box = view?.contentDOM?.getBoundingClientRect?.();
    if (box) return { left: box.left + 24, top: box.top + 24, bottom: box.top + 24 };
  } catch (_) { /* Fall back to the window. */ }
  return null;
}

module.exports = { blockId, referenceId, decisionBlock, REFERENCE_HEADING, generatedReference, renderArchivedBlock, lineInsertPrefix, captureSource, commandSource, insertBlock, removePlacement, restoreEditor, cursorRect };
