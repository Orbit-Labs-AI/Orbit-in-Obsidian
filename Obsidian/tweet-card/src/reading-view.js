'use strict';

const { MarkdownRenderChild } = require('obsidian');
const { postIdOf, parseLinkLine, isCard, sameUrl, sectionDigest } = require('./links');
const { resolve } = require('./registry');

const LINE_EXTRAS = '.list-bullet, .list-collapse-indicator, .collapse-indicator, .task-list-item-checkbox';

function lineEdge(node, step) {
  const advance = (current) => (step === 'nextSibling' ? current.nextSibling : current.previousSibling);
  for (let current = advance(node); current; current = advance(current)) {
    if (current.nodeType === Node.TEXT_NODE) {
      if (current.textContent.trim()) return null;
    } else if (current.nodeType === Node.ELEMENT_NODE) {
      if (['BR', 'UL', 'OL'].includes(current.tagName)) return current;
      if (!current.matches(LINE_EXTRAS)) return null;
    }
  }
  return node;
}

let lastNote = { text: null, lines: [], digest: '' };

function noteSource(text) {
  if (lastNote.text !== text) {
    const normalized = text.replace(/\r\n?/g, '\n');
    lastNote = { text, lines: normalized.split('\n'), digest: sectionDigest(normalized) };
  }
  return lastNote;
}

function extractSection(ctx, el, namedLinks) {
  const info = typeof ctx?.getSectionInfo === 'function' ? ctx.getSectionInfo(el) : null;
  if (!info || typeof info.text !== 'string') return { meta: null, links: [] };
  const { lines, digest } = noteSource(info.text);
  const start = Number.isFinite(info.lineStart) ? Math.max(0, info.lineStart) : 0;
  const end = Math.min(lines.length - 1, Number.isFinite(info.lineEnd) ? info.lineEnd : lines.length - 1);
  const links = [];
  for (let i = start; i <= end; i += 1) {
    const link = parseLinkLine(lines[i]);
    if (link && isCard(link, namedLinks)) links.push(link);
  }
  return { meta: { lineStart: start, lineEnd: end, digest }, links };
}

function renderLinks(plugin, el, ctx) {
  if (!plugin.hydrated) {
    plugin.renderedBeforeReady = true;
    return;
  }
  if (!plugin.settings.readingView || plugin.skips(ctx?.sourcePath)) return;
  const anchors = el.querySelectorAll('a.external-link');
  if (!anchors.length) return;
  const { meta, links: rawLinks } = extractSection(ctx, el, plugin.settings.namedLinks);
  const where = { sourcePath: ctx?.sourcePath || '', ...(meta ? { section: meta } : {}) };
  const hosts = [];

  for (const anchor of anchors) {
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
    const width = rawIndex >= 0 ? rawLinks.splice(rawIndex, 1)[0].width : null;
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

module.exports = { noteSource, renderLinks };
