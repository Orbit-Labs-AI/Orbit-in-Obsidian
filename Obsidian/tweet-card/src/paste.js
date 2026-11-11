'use strict';

// Paste (team setting pasteLinks): one URL pasted with nothing selected becomes [short text](URL). On an empty line
// (or after only a list marker or quote) the link gets the title "card" and shows as a card; inside a line it stays a
// link. The short text comes from the URL alone, so a paste makes no request. One editor change, so one undo removes
// the whole link. In code, math, front matter or a link, and in a note the member may not edit while the folder owners'
// rules are enforced, Obsidian pastes as usual.

const { syntaxTree } = require('@codemirror/language');
const { LINE_PREFIX, escapeLabel, linkMarkdown } = require('./links');
const { shortText } = require('./registry');
const { refusalOf } = require('./menu');

const URL_ONLY = /^https?:\/\/[^\s<>]+$/i;
const PREFIX_ONLY = new RegExp(String.raw`^${LINE_PREFIX}$`);
// Nodes that rule a paste out when they touch the cursor from either side, and nodes that do when they enclose it.
const AROUND = /codeblock|inline-code|math|comment|frontmatter/i;
const INSIDE = /link|url/i;
const FENCE = /^\s{0,3}(?:>\s*)*(`{3,}|~{3,}|\$\$)/;

function insideSyntax(state, pos) {
  const tree = syntaxTree(state);
  const hits = (node, pattern) => {
    for (; node; node = node.parent) if (pattern.test(node.type.name)) return true;
    return false;
  };
  return hits(tree.resolveInner(pos, -1), AROUND) || hits(tree.resolveInner(pos, 1), AROUND) || hits(tree.resolveInner(pos, 0), INSIDE);
}

// Fenced code, display math and front matter around line `lineNo`, read from the text above it: the syntax tree does
// not mark the empty lines inside them. Runs once per paste of a URL, never while typing.
function insideBlock(editor, lineNo) {
  let open = null;
  for (let i = 0; i < lineNo; i += 1) {
    const text = editor.getLine(i);
    if (i === 0 && /^---\s*$/.test(text)) {
      let end = 1;
      while (end < lineNo && !/^(---|\.\.\.)\s*$/.test(editor.getLine(end))) end += 1;
      if (end >= lineNo) return true;
      i = end;
      continue;
    }
    const fence = FENCE.exec(text)?.[1];
    if (!fence || (fence === '$$' && text.trim().length > 2 && text.trim().endsWith('$$'))) continue;
    if (!open) open = fence;
    else if (fence[0] === open[0] && fence.length >= open.length) open = null;
  }
  return Boolean(open);
}

// Handles Obsidian's editor-paste event; true when it inserted the link.
function pasteLink(plugin, evt, editor, info) {
  if (evt.defaultPrevented || !plugin.settings.pasteLinks || plugin.skips(info?.file?.path) || refusalOf(plugin, info?.file?.path)) return false;
  const url = evt.clipboardData?.getData('text/plain')?.trim() || '';
  if (!URL_ONLY.test(url)) return false;
  try { new URL(url); } catch (_) { return false; }
  if (editor.listSelections().length !== 1 || editor.somethingSelected()) return false;
  const cursor = editor.getCursor();
  const state = editor.cm?.state;
  if (!state || insideBlock(editor, cursor.line) || insideSyntax(state, editor.posToOffset(cursor))) return false;
  const line = editor.getLine(cursor.line);
  const alone = PREFIX_ONLY.test(line.slice(0, cursor.ch)) && !line.slice(cursor.ch).trim();
  evt.preventDefault();
  editor.replaceSelection(linkMarkdown(escapeLabel(shortText(url)), url, alone ? 'card' : ''));
  return true;
}

module.exports = { pasteLink, insideBlock };
