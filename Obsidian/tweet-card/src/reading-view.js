'use strict';

const { MarkdownRenderChild } = require('obsidian');
const { postIdOf, parseLinkLine, isCard, sameUrl, sectionDigest } = require('./links');
const { resolve } = require('./registry');

const LINE_EXTRAS = '.list-bullet, .list-collapse-indicator, .collapse-indicator, .task-list-item-checkbox';
let lastNote = { text: null, lines: [], digest: '' };

function lineEdge(node, next) {
  for (let cur = next ? node.nextSibling : node.previousSibling; cur; cur = next ? cur.nextSibling : cur.previousSibling) {
    if (cur.nodeType === Node.TEXT_NODE) {
      if (cur.textContent.trim()) return null;
    } else if (cur.nodeType === Node.ELEMENT_NODE) {
      if (cur.tagName === 'BR' || cur.tagName === 'UL' || cur.tagName === 'OL') return cur;
      if (!cur.matches(LINE_EXTRAS)) return null;
    }
  }
  return node;
}

function noteSource(text) {
  if (lastNote.text !== text) {
    const norm = text.replace(/\r\n?/g, '\n');
    lastNote = { text, lines: norm.split('\n'), digest: sectionDigest(norm) };
  }
  return lastNote;
}

function renderLinks(plugin, el, ctx) {
  if (!plugin.hydrated) {
    plugin.renderedBeforeReady = true;
    return;
  }
  if (!plugin.settings.readingView || plugin.skips(ctx?.sourcePath)) return;
  const anchors = el.querySelectorAll('a.external-link');
  if (!anchors.length) return;
  const info = typeof ctx?.getSectionInfo === 'function' ? ctx.getSectionInfo(el) : null;
  let meta = null;
  const rawLinks = [];
  if (info && typeof info.text === 'string') {
    const { lines, digest } = noteSource(info.text);
    const start = Number.isFinite(info.lineStart) ? Math.max(0, info.lineStart) : 0;
    const end = Math.min(lines.length - 1, Number.isFinite(info.lineEnd) ? info.lineEnd : lines.length - 1);
    for (let i = start; i <= end; i += 1) {
      const link = parseLinkLine(lines[i]);
      if (link && isCard(link, plugin.settings.namedLinks)) rawLinks.push(link);
    }
    meta = { lineStart: start, lineEnd: end, digest };
  }
  const where = { sourcePath: ctx?.sourcePath || '', ...(meta ? { section: meta } : {}) };
  const hosts = [];
  for (const anchor of anchors) {
    const href = anchor.getAttribute('href') || '';
    const title = anchor.getAttribute('title') || anchor.getAttribute('aria-label') || '';
    if (title === 'nocard') continue;
    let ref = null;
    if (title === 'card') {
      ref = resolve(href, true);
    } else {
      const id = postIdOf(href);
      if (id && (postIdOf(anchor.textContent) === id || plugin.settings.namedLinks)) {
        ref = resolve(href, false);
      }
    }
    const parent = ref && anchor.parentElement;
    if (!parent || (parent.tagName !== 'P' && parent.tagName !== 'LI') || !lineEdge(anchor, false)) continue;
    const after = lineEdge(anchor, true);
    if (!after) continue;
    const idx = rawLinks.findIndex((link) => sameUrl(link.url, href) || sameUrl(link.url, ref.url));
    const width = idx >= 0 ? rawLinks.splice(idx, 1)[0].width : null;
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
