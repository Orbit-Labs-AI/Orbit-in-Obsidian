'use strict';

const { MarkdownRenderChild, editorLivePreviewField, editorInfoField } = require('obsidian');
const { Decoration, ViewPlugin, WidgetType } = require('@codemirror/view');
const { RangeSetBuilder, StateEffect } = require('@codemirror/state');
const { syntaxTree } = require('@codemirror/language');
const { LINE_PREFIX, postIdOf, parseLinkLine, isCard, matchLinkLine, escapeLabel, linkMarkdown, sameUrl, sectionDigest } = require('./links');
const { setCardWidth } = require('./render');
const { refusalOf } = require('./controls');

const refreshCards = StateEffect.define();
const CODE_NODE = /codeblock|inline-code|math|comment|frontmatter/i;
const PREFIX_ONLY = new RegExp(`^${LINE_PREFIX}$`);
const LINE_EXTRAS = '.list-bullet, .list-collapse-indicator, .collapse-indicator, .task-list-item-checkbox';
let lastNote = { text: null, lines: [], digest: '' };

const mayMatch = (s) => s.length >= 12 && s.includes('://') && /^\s*(?:h|[<>\-*+\d[])/i.test(s);
const hitsLine = (ranges, from, to) => ranges.some((r) => r.from <= to && r.to >= from);

function matchSyntax(node, pattern) {
  for (let cur = node; cur; cur = cur.parent) {
    if (pattern.test(cur.type.name)) return true;
  }
  return false;
}

class CardWidget extends WidgetType {
  constructor(plugin, ref, width, settle = false) {
    super();
    Object.assign(this, { plugin, ref, width, settle, epoch: plugin.epochs[ref.provider.id] });
  }

  get key() {
    return this.width ? `${this.ref.id}|${this.width}` : this.ref.id;
  }

  eq(other) {
    return other.ref.id === this.ref.id && other.epoch === this.epoch && other.width === this.width;
  }

  get estimatedHeight() {
    return this.plugin.heights.get(this.key) ?? -1;
  }

  measure(view, host) {
    const { key, plugin } = this;
    view.requestMeasure({
      key: host,
      read: () => (host.isConnected ? host.offsetHeight : 0),
      write: (h) => plugin.store.recordHeight(key, h),
    });
  }

  toDOM(view) {
    const host = createDiv({ cls: 'tweet-card-host tweet-card-host--editor' });
    host.orbitEpoch = this.epoch;
    this.plugin.mount(host, this.ref, () => this.measure(view, host), { view, settle: this.settle }, this.width);
    return host;
  }

  destroy(dom) {
    if (this.ref.provider.id === 'github') this.plugin.unwatch(dom);
  }

  updateDOM(dom, view) {
    const card = dom.orbitCard;
    if (card?.ref.id !== this.ref.id || dom.orbitEpoch !== this.epoch) return false;
    card.width = this.width;
    card.onChange = () => this.measure(view, dom);
    setCardWidth(dom, this.width, this.ref.provider.minWidth);
    this.measure(view, dom);
    return true;
  }
}

const editingKey = (state, lines) => lines
  .filter(([f, t]) => hitsLine(state.selection.ranges, f, t))
  .map(([f]) => f)
  .join(',');

function cardDecorations(plugin, view) {
  const { state } = view;
  const empty = { decorations: Decoration.none, lines: [], pending: false };
  if (!plugin.hydrated) {
    plugin.renderedBeforeReady = true;
    return empty;
  }
  if (!plugin.settings.livePreview || !state.field(editorLivePreviewField, false)) return empty;
  if (plugin.skips(state.field(editorInfoField, false)?.file?.path)) return empty;
  let builder = null;
  let lineDeco = null;
  let hideDeco = null;
  let tree = null;
  let resolve = null;
  let pending = false;
  let nextPos = 0;
  const lines = [];
  const named = plugin.settings.namedLinks;
  const doc = state.doc;
  const ranges = state.selection.ranges;

  for (const { from, to } of view.visibleRanges) {
    const startPos = Math.max(from, nextPos);
    if (startPos > to) continue;
    const first = doc.lineAt(startPos);
    const last = to <= first.to ? first : doc.lineAt(to);
    let lineFrom = first.from;
    const iter = doc.iterLines(first.number, last.number + 1);
    while (!iter.next().done) {
      const lineTo = lineFrom + iter.value.length;
      const m = mayMatch(iter.value) && matchLinkLine(iter.value, named);
      const ref = m && (resolve ||= require('./registry').resolve)(m.url, m.title === 'card');
      if (ref) {
        tree ??= syntaxTree(state);
        if (lineTo > tree.length) pending = true;
        if (!matchSyntax(tree.resolveInner(lineFrom + m.start, 1), CODE_NODE)) {
          builder ??= new RangeSetBuilder();
          lines.push([lineFrom, lineTo]);
          const editing = hitsLine(ranges, lineFrom, lineTo);
          if (!editing) {
            builder.add(lineFrom, lineFrom, (lineDeco ||= Decoration.line({ class: 'tweet-card-line' })));
            builder.add(lineFrom + m.start, lineFrom + m.end, (hideDeco ||= Decoration.replace({})));
          }
          const widget = new CardWidget(plugin, ref, m.width, editing);
          builder.add(lineTo, lineTo, Decoration.widget({ widget, side: 1 }));
        }
      }
      lineFrom = lineTo + 1;
    }
    nextPos = last.to + 1;
  }
  return { decorations: builder ? builder.finish() : Decoration.none, lines, pending };
}

function editorExtension(plugin) {
  return ViewPlugin.fromClass(class {
    constructor(view) {
      this.build(view);
    }
    build(view) {
      Object.assign(this, cardDecorations(plugin, view));
      this.editing = editingKey(view.state, this.lines);
    }
    update(u) {
      const mode = u.startState.field(editorLivePreviewField, false) !== u.state.field(editorLivePreviewField, false);
      const refreshed = u.transactions.some((tr) => tr.effects.some((ef) => ef.is(refreshCards)));
      const parsed = this.pending && syntaxTree(u.startState) !== syntaxTree(u.state);
      const sel = u.selectionSet && editingKey(u.state, this.lines) !== this.editing;
      if (u.docChanged || u.viewportChanged || mode || refreshed || parsed || sel) this.build(u.view);
    }
  }, { decorations: (v) => v.decorations });
}

function lineEdge(node, next) {
  const step = next ? 'nextSibling' : 'previousSibling';
  for (let cur = node[step]; cur; cur = cur[step]) {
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
  let section = null;
  const rawLinks = [];
  if (typeof info?.text === 'string') {
    const { lines, digest } = noteSource(info.text);
    const start = Number.isFinite(info.lineStart) ? Math.max(0, info.lineStart) : 0;
    const end = Math.min(lines.length - 1, Number.isFinite(info.lineEnd) ? info.lineEnd : lines.length - 1);
    for (let i = start; i <= end; i += 1) {
      const link = parseLinkLine(lines[i]);
      if (link && isCard(link, plugin.settings.namedLinks)) rawLinks.push(link);
    }
    section = { lineStart: start, lineEnd: end, digest };
  }
  const { resolve } = require('./registry');
  const where = { sourcePath: ctx?.sourcePath || '', ...(section ? { section } : {}) };
  const hosts = [];
  for (const anchor of anchors) {
    const href = anchor.getAttribute('href') || '';
    const title = anchor.getAttribute('title') || anchor.getAttribute('aria-label') || '';
    if (title === 'nocard') continue;
    const id = title !== 'card' ? postIdOf(href) : null;
    const allow = id && (postIdOf(anchor.textContent) === id || plugin.settings.namedLinks);
    const ref = title === 'card' ? resolve(href, true) : (allow ? resolve(href, false) : null);
    const parent = ref && anchor.parentElement;
    if (!parent || (parent.tagName !== 'P' && parent.tagName !== 'LI') || !lineEdge(anchor, false)) continue;
    const after = lineEdge(anchor, true);
    if (!after) continue;
    const idx = rawLinks.findIndex((l) => sameUrl(l.url, href) || sameUrl(l.url, ref.url));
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
      for (const h of hosts) plugin.unwatch?.(h);
      hosts.length = 0;
    };
    ctx.addChild(child);
  }
}

function unquoteLine(line) {
  const s = String(line || '');
  const prefix = /^(?:[ \t]{0,3}>[ \t]?)*/.exec(s)[0];
  return { depth: (prefix.match(/>/g) || []).length, rest: s.slice(prefix.length) };
}

function insideBlock(editor, lineNo) {
  const { fenceOpener, fenceCloses, fenceLeft, opensMathBlock, closesMathBlock } = require('../../orbit-core/markdown/fences');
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
        const { depth, rest } = unquoteLine(text);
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
    const { depth, rest } = unquoteLine(text);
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
  if (!state || insideBlock(editor, cur.line)) return false;
  const tree = syntaxTree(state);
  const pos = editor.posToOffset(cur);
  const blocked = matchSyntax(tree.resolveInner(pos, -1), CODE_NODE)
    || matchSyntax(tree.resolveInner(pos, 1), CODE_NODE)
    || matchSyntax(tree.resolveInner(pos, 0), /link|url/i);
  if (blocked) return false;
  const line = editor.getLine(cur.line);
  const title = PREFIX_ONLY.test(line.slice(0, cur.ch)) && !line.slice(cur.ch).trim() ? 'card' : '';
  evt.preventDefault();
  editor.replaceSelection(linkMarkdown(escapeLabel(require('./registry').shortText(url)), url, title));
  return true;
}

module.exports = { refreshCards, CardWidget, editorExtension, noteSource, renderLinks, pasteLink, insideBlock };
