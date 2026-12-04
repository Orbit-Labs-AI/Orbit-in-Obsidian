'use strict';

const { editorLivePreviewField, editorInfoField } = require('obsidian');
const { Decoration, ViewPlugin, WidgetType } = require('@codemirror/view');
const { RangeSetBuilder, StateEffect } = require('@codemirror/state');
const { syntaxTree } = require('@codemirror/language');
const { matchLinkLine } = require('./links');
const { resolve } = require('./registry');
const { setCardWidth } = require('./render');

const refreshCards = StateEffect.define();
const CODE_NODE = /codeblock|inline-code|math|comment|frontmatter/i;
const DOC_CACHE = new WeakMap();

function mayMatch(str) {
  if (str.length < 12 || str.indexOf('://') === -1) return false;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    if (
      c === 32 || c === 9 || (c >= 0x2000 && c <= 0x200a)
      || c === 0xa0 || c === 0x1680 || c === 0x2028 || c === 0x2029
      || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff
    ) continue;
    return c < 0x80 && (
      c === 104 || c === 72 || c === 91 || c === 60 || c === 62
      || c === 45 || c === 42 || c === 43 || (c >= 48 && c <= 57) || (c >= 11 && c <= 13)
    );
  }
  return false;
}

function docCache(doc, named) {
  if (!doc || typeof doc !== 'object') return null;
  let pair = DOC_CACHE.get(doc);
  if (!pair) {
    pair = [null, null];
    DOC_CACHE.set(doc, pair);
  }
  const slot = named ? 1 : 0;
  if (!pair[slot]) {
    const lines = doc.lines;
    pair[slot] = Number.isInteger(lines) && lines > 0 && lines <= 2e5
      ? { state: new Int8Array(lines + 1), cards: new Map() }
      : { state: null, cards: null };
  }
  return pair[slot];
}

function insideCode(tree, pos) {
  for (let node = tree.resolveInner(pos, 1); node; node = node.parent) {
    if (CODE_NODE.test(node.type.name)) return true;
  }
  return false;
}

class CardWidget extends WidgetType {
  constructor(plugin, ref, width, settle = false) {
    super();
    this.plugin = plugin;
    this.ref = ref;
    this.width = width;
    this.settle = settle;
    this.epoch = plugin.epochs[ref.provider.id];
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
    const key = this.key;
    const store = this.plugin.store;
    view.requestMeasure({
      key: host,
      read: () => (host.isConnected ? host.offsetHeight : 0),
      write: (height) => store.recordHeight(key, height),
    });
  }

  toDOM(view) {
    const host = createDiv({ cls: 'tweet-card-host tweet-card-host--editor' });
    host.orbitEpoch = this.epoch;
    this.plugin.mount(host, this.ref, () => this.measure(view, host), { view, settle: this.settle }, this.width);
    return host;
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

function editingKey(state, lines) {
  if (!lines.length) return '';
  const ranges = state.selection.ranges;
  const single = ranges.length === 1 ? ranges[0] : null;
  let key = '';
  for (const [from, to] of lines) {
    const hit = single
      ? single.from <= to && single.to >= from
      : ranges.some((r) => r.from <= to && r.to >= from);
    if (hit) key += `${from},`;
  }
  return key;
}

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
  let pending = false;
  let nextPos = 0;
  const lines = [];
  const named = plugin.settings.namedLinks;
  const doc = state.doc;
  const cache = docCache(doc, named);
  const st = cache?.state;
  const cards = cache?.cards;
  const ranges = state.selection.ranges;
  const single = ranges.length === 1 ? ranges[0] : null;

  const emit = (entry) => {
    tree ??= syntaxTree(state);
    if (entry.lineTo > tree.length) pending = true;
    if (insideCode(tree, entry.lineFrom + entry.start)) return;
    builder ??= new RangeSetBuilder();
    lines.push([entry.lineFrom, entry.lineTo]);
    const editing = single
      ? single.from <= entry.lineTo && single.to >= entry.lineFrom
      : ranges.some((r) => r.from <= entry.lineTo && r.to >= entry.lineFrom);
    if (!editing) {
      builder.add(entry.lineFrom, entry.lineFrom, lineDeco ||= Decoration.line({ class: 'tweet-card-line' }));
      builder.add(entry.lineFrom + entry.start, entry.lineFrom + entry.end, hideDeco ||= Decoration.replace({}));
    }
    const epoch = plugin.epochs[entry.ref.provider.id];
    if (entry.plugin !== plugin || entry.epoch !== epoch) {
      entry.plugin = plugin;
      entry.epoch = epoch;
      entry.widgetDeco = Decoration.widget({
        widget: new CardWidget(plugin, entry.ref, entry.width, editing),
        side: 1,
      });
    }
    builder.add(entry.lineTo, entry.lineTo, entry.widgetDeco);
  };

  const scan = (text, lineFrom, lineTo) => {
    if (!mayMatch(text)) return null;
    const match = matchLinkLine(text, named);
    const ref = match && resolve(match.url, match.title === 'card');
    if (!ref) return null;
    return {
      lineFrom,
      lineTo,
      start: match.start,
      end: match.end,
      width: match.width,
      ref,
      plugin: null,
      epoch: -1,
      widgetDeco: null,
    };
  };

  for (const { from, to } of view.visibleRanges) {
    const startPos = Math.max(from, nextPos);
    if (startPos > to) continue;
    const first = doc.lineAt(startPos);
    const last = to <= first.to ? first : doc.lineAt(to);
    const f = first.number;
    const l = last.number;
    const useCache = Boolean(st && l < st.length);
    if (useCache) {
      let allCached = true;
      for (let ln = f; ln <= l; ln += 1) {
        if (st[ln] === 0) {
          allCached = false;
          break;
        }
      }
      if (allCached) {
        for (let ln = f; ln <= l; ln += 1) {
          if (st[ln] === 1) emit(cards.get(ln));
        }
        nextPos = last.to + 1;
        continue;
      }
    }
    let lineFrom = first.from;
    let ln = f;
    const iter = doc.iterLines(f, l + 1);
    while (!iter.next().done) {
      const lineTo = lineFrom + iter.value.length;
      if (useCache && st[ln] !== 0) {
        if (st[ln] === 1) emit(cards.get(ln));
      } else {
        const entry = scan(iter.value, lineFrom, lineTo);
        if (useCache) {
          st[ln] = entry ? 1 : -1;
          if (entry) cards.set(ln, entry);
        }
        if (entry) emit(entry);
      }
      lineFrom = lineTo + 1;
      ln += 1;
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
      const next = cardDecorations(plugin, view);
      this.decorations = next.decorations;
      this.lines = next.lines;
      this.pending = next.pending;
      this.editing = editingKey(view.state, next.lines);
    }

    update(update) {
      const mode = update.startState.field(editorLivePreviewField, false) !== update.state.field(editorLivePreviewField, false);
      const refreshed = update.transactions.some((tr) => tr.effects.some((ef) => ef.is(refreshCards)));
      const parsed = this.pending && syntaxTree(update.startState) !== syntaxTree(update.state);
      const selChanged = update.selectionSet && editingKey(update.state, this.lines) !== this.editing;
      if (update.docChanged || update.viewportChanged || mode || refreshed || parsed || selChanged) {
        this.build(update.view);
      }
    }
  }, { decorations: (value) => value.decorations });
}

module.exports = { refreshCards, CardWidget, editorExtension };
