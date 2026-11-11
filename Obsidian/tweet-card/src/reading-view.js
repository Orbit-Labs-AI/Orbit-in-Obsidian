'use strict';

// Reading view: a Markdown post processor that swaps card links standing alone on their line for cards.

const { postIdOf, splitWidth } = require('./links');
const { resolve } = require('./registry');

const LINE_EXTRAS = '.list-bullet, .list-collapse-indicator, .collapse-indicator, .task-list-item-checkbox';

// Walks from `node` towards the edge of its line. Returns the boundary (a line
// break, a nested list, or `node` itself at the paragraph edge) when only
// whitespace or list chrome lies in between; otherwise null.
function lineEdge(node, step) {
  for (let current = node[step]; current; current = current[step]) {
    if (current.nodeType === Node.TEXT_NODE) {
      if (current.textContent.trim()) return null;
    } else if (current.nodeType === Node.ELEMENT_NODE) {
      if (['BR', 'UL', 'OL'].includes(current.tagName)) return current;
      if (!current.matches(LINE_EXTRAS)) return null;
    }
  }
  return node;
}

// Replaces card links in rendered Markdown with cards when they stand on their own line: links titled "card", bare
// post links (text equals the URL), and named post links when that setting is on. "nocard" keeps any link a link. A
// card's own width is the `|480` at the end of the link's text.
function renderLinks(plugin, el, ctx) {
  if (!plugin.settings.readingView || plugin.skips(ctx?.sourcePath)) return;
  for (const anchor of el.querySelectorAll('a.external-link')) {
    const href = anchor.getAttribute('href') || '';
    // Obsidian may move a link's title to aria-label for its own tooltips; either holds "card" or "nocard".
    const title = anchor.getAttribute('title') || anchor.getAttribute('aria-label') || '';
    if (title === 'nocard') continue;
    let ref;
    if (title === 'card') ref = resolve(href, true);
    else {
      const id = postIdOf(href);
      if (!id || (postIdOf(anchor.textContent) !== id && !plugin.settings.namedLinks)) continue;
      ref = resolve(href, false);
    }
    if (!ref) continue;
    const parent = anchor.parentElement;
    if (!parent || !['P', 'LI'].includes(parent.tagName)) continue;
    const before = lineEdge(anchor, 'previousSibling');
    const after = lineEdge(anchor, 'nextSibling');
    if (!before || !after) continue;
    const host = createDiv({ cls: 'tweet-card-host' });
    const { width } = splitWidth(anchor.textContent);
    anchor.replaceWith(host);
    if (after.tagName === 'BR') after.remove();
    plugin.mount(host, ref, null, { sourcePath: ctx?.sourcePath, ctx, el }, width);
  }
}

module.exports = { lineEdge, renderLinks };
