'use strict';

const { syntaxTree } = require('@codemirror/language');
const { LINE_PREFIX, escapeLabel, linkMarkdown } = require('./links');
const { shortText } = require('./registry');
const { refusalOf } = require('./menu');

const PREFIX_ONLY = new RegExp(`^${LINE_PREFIX}$`);
const AROUND = /codeblock|inline-code|math|comment|frontmatter/i;

function insideSyntax(state, pos) {
  const tree = syntaxTree(state);
  const hit = (node, pattern) => {
    for (let cur = node; cur; cur = cur.parent) {
      if (pattern.test(cur.type.name)) return true;
    }
    return false;
  };
  return (
    hit(tree.resolveInner(pos, -1), AROUND)
    || hit(tree.resolveInner(pos, 1), AROUND)
    || hit(tree.resolveInner(pos, 0), /link|url/i)
  );
}

function insideBlock(editor, lineNo) {
  const {
    fenceOpener,
    fenceCloses,
    fenceLeft,
    opensMathBlock,
    closesMathBlock,
    unquoteFenceLine,
  } = require('../../orbit-core/markdown/fences');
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
    if (open) {
      if (open.math) {
        const { depth, rest } = unquoteFenceLine(text);
        if (depth < open.depth || (depth === open.depth && closesMathBlock(rest))) open = null;
      } else if (fenceLeft(open, text) || fenceCloses(open, text)) {
        open = null;
      }
      continue;
    }
    const fence = fenceOpener(text);
    if (fence) {
      open = fence;
      continue;
    }
    const { depth, rest } = unquoteFenceLine(text);
    if (opensMathBlock(rest)) open = { math: true, depth };
  }
  return Boolean(open);
}

function pasteLink(plugin, evt, editor, info) {
  if (evt.defaultPrevented || !plugin.settings.pasteLinks || plugin.skips(info?.file?.path)) return false;
  const url = evt.clipboardData?.getData('text/plain')?.trim() || '';
  if (!/^https?:\/\/[^\s<>]+$/i.test(url)) return false;
  try {
    new URL(url);
  } catch {
    return false;
  }
  if (editor.listSelections().length !== 1 || editor.somethingSelected() || refusalOf(plugin, info?.file?.path)) {
    return false;
  }
  const cur = editor.getCursor();
  const state = editor.cm?.state;
  if (!state || insideBlock(editor, cur.line) || insideSyntax(state, editor.posToOffset(cur))) return false;
  const line = editor.getLine(cur.line);
  const title = PREFIX_ONLY.test(line.slice(0, cur.ch)) && !line.slice(cur.ch).trim() ? 'card' : '';
  evt.preventDefault();
  editor.replaceSelection(linkMarkdown(escapeLabel(shortText(url)), url, title));
  return true;
}

module.exports = { pasteLink, insideBlock };
