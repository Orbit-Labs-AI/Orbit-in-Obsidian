'use strict';

const { MarkdownRenderChild } = require('obsidian');
const { postIdOf, splitWidth, parseLinkLine, isCard, sameUrl, sectionDigest } = require('./links');
const { resolve } = require('./registry');

const LINE_EXTRAS = '.list-bullet, .list-collapse-indicator, .collapse-indicator, .task-list-item-checkbox';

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

function extractSection(ctx, el, namedLinks) {
  const info = typeof ctx?.getSectionInfo === 'function' ? ctx.getSectionInfo(el) : null;
  if (!info || typeof info.text !== 'string') return { meta: null, links: [] };
  const normalized = info.text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const start = Math.max(0, Number(info.lineStart) || 0);
  const end = Math.min(lines.length - 1, Number(info.lineEnd) ?? lines.length - 1);
  const links = [];
  for (let i = start; i <= end; i += 1) {
    const link = parseLinkLine(lines[i]);
    if (link && isCard(link, namedLinks)) links.push(link);
  }
  return {
    meta: { lineStart: start, lineEnd: end, digest: sectionDigest(normalized) },
    links,
  };
}

function renderLinks(plugin, el, ctx) {
  if (!plugin.settings.readingView || plugin.skips(ctx?.sourcePath)) return;
  const { meta, links: rawLinks } = extractSection(ctx, el, plugin.settings.namedLinks);
  const where = { sourcePath: ctx?.sourcePath || '', ...(meta ? { section: meta } : {}) };
  const hosts = [];

  for (const anchor of el.querySelectorAll('a.external-link')) {
    const href = anchor.getAttribute('href') || '';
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

    const rawIndex = rawLinks.findIndex((link) => sameUrl(link.url, href) || sameUrl(link.url, ref.url));
    const width = rawIndex >= 0 ? rawLinks.splice(rawIndex, 1)[0].width : splitWidth(anchor.textContent).width;
    const host = createDiv({ cls: 'tweet-card-host' });
    anchor.replaceWith(host);
    if (after.tagName === 'BR') after.remove();
    hosts.push(host);
    plugin.mount(host, ref, null, where, width);
  }

  if (hosts.length && typeof ctx?.addChild === 'function' && typeof MarkdownRenderChild === 'function') {
    const child = new MarkdownRenderChild(el);
    child.onunload = () => {
      for (const host of hosts) plugin.unwatch?.(host);
      hosts.length = 0;
    };
    ctx.addChild(child);
  }
}

module.exports = { lineEdge, renderLinks };
