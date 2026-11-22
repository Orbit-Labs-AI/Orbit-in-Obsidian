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
const LINE_CACHE_MAX_LINES = 200000;

function mayMatchCardLine(lineText) {
  const len = lineText.length;
  if (len < 12 || lineText.indexOf('://') === -1) return false;
  for (let i = 0; i < len; i += 1) {
    const c = lineText.charCodeAt(i);
    if (c === 32 || c === 9) continue;
    if (c < 0x80) {
      return (
        c === 104 || c === 72 || c === 91 || c === 60 ||
        c === 62 || c === 45 || c === 42 || c === 43 ||
        (c >= 48 && c <= 57) || (c >= 11 && c <= 13)
      );
    }
    if (
      c === 0x00a0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) ||
      c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f ||
      c === 0x3000 || c === 0xfeff
    ) {
      continue;
    }
    return false;
  }
  return false;
}

function docModeCache(doc, named) {
  if (!doc || typeof doc !== 'object') return null;
  let pair = DOC_CACHE.get(doc);
  if (!pair) {
    pair = [null, null];
    DOC_CACHE.set(doc, pair);
  }
  const slot = named ? 1 : 0;
  let cache = pair[slot];
  if (!cache) {
    const count = doc.lines;
    cache = Number.isInteger(count) && count > 0 && count <= LINE_CACHE_MAX_LINES ? { state: new Int8Array(count + 1), cards: new Map() } : { state: null, cards: null };
    pair[slot] = cache;
  }
  return cache;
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
    const key = this.key, store = this.plugin.store;
    view.requestMeasure({ key: host, read: () => (host.isConnected ? host.offsetHeight : 0), write: (height) => store.recordHeight(key, height) });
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
  const n = lines.length;
  if (n === 0) return '';
  const ranges = state.selection.ranges;
  const r0 = ranges.length === 1 ? ranges[0] : null;
  let key = '';
  for (let i = 0; i < n; i += 1) {
    const line = lines[i], from = line[0], to = line[1];
    const hit = r0 ? (r0.from <= to && r0.to >= from) : ranges.some((r) => r.from <= to && r.to >= from);
    if (hit) key += `${from},`;
  }
  return key;
}

function cardDecorations(plugin, view) {
  const { state } = view;
  if (!plugin.hydrated) {
    plugin.renderedBeforeReady = true;
    return { decorations: Decoration.none, lines: [], pending: false };
  }
  if (!plugin.settings.livePreview || !state.field(editorLivePreviewField, false)) {
    return { decorations: Decoration.none, lines: [], pending: false };
  }
  if (plugin.skips(state.field(editorInfoField, false)?.file?.path)) {
    return { decorations: Decoration.none, lines: [], pending: false };
  }
  let builder = null, cardLineDeco = null, hideLinkDeco = null;
  const lines = [];
  const named = plugin.settings.namedLinks;
  const doc = state.doc;
  const modeCache = docModeCache(doc, named);
  const lineStates = modeCache?.state || null;
  const lineCards = modeCache?.cards || null;
  const selRanges = state.selection.ranges;
  const sel0 = selRanges.length === 1 ? selRanges[0] : null;
  let tree = null, pending = false, nextPos = 0;

  const emitCard = (entry) => {
    const { lineFrom, lineTo, start, end, width, ref } = entry;
    tree ??= syntaxTree(state);
    if (lineTo > tree.length) pending = true;
    if (insideCode(tree, lineFrom + start)) return;
    builder ??= new RangeSetBuilder();
    lines.push([lineFrom, lineTo]);
    const editing = sel0 ? (sel0.from <= lineTo && sel0.to >= lineFrom) : selRanges.some((r) => r.from <= lineTo && r.to >= lineFrom);
    if (!editing) {
      cardLineDeco ??= Decoration.line({ class: 'tweet-card-line' });
      hideLinkDeco ??= Decoration.replace({});
      builder.add(lineFrom, lineFrom, cardLineDeco);
      builder.add(lineFrom + start, lineFrom + end, hideLinkDeco);
    }
    const epoch = plugin.epochs[ref.provider.id];
    if (entry.plugin !== plugin || entry.epoch !== epoch) {
      entry.plugin = plugin;
      entry.epoch = epoch;
      entry.widgetDeco = Decoration.widget({ widget: new CardWidget(plugin, ref, width, editing), side: 1 });
    }
    builder.add(lineTo, lineTo, entry.widgetDeco);
  };

  const scanLine = (lineText, lineFrom, lineTo) => {
    if (!mayMatchCardLine(lineText)) return null;
    const match = matchLinkLine(lineText, named);
    const ref = match && resolve(match.url, match.title === 'card');
    if (!ref) return null;
    return { lineFrom, lineTo, start: match.start, end: match.end, width: match.width, ref, plugin: null, epoch: -1, widgetDeco: null };
  };

  for (const { from, to } of view.visibleRanges) {
    const startPos = Math.max(from, nextPos);
    if (startPos > to) continue;
    const firstLine = doc.lineAt(startPos);
    const lastLine = to <= firstLine.to ? firstLine : doc.lineAt(to);
    const firstNum = firstLine.number;
    const lastNum = lastLine.number;
    if (lineStates && lastNum < lineStates.length) {
      let allCached = true;
      for (let ln = firstNum; ln <= lastNum; ln += 1) {
        if (lineStates[ln] === 0) { allCached = false; break; }
      }
      if (allCached) {
        for (let ln = firstNum; ln <= lastNum; ln += 1) {
          if (lineStates[ln] === 1) emitCard(lineCards.get(ln));
        }
        nextPos = lastLine.to + 1;
        continue;
      }
      let lineFrom = firstLine.from;
      let ln = firstNum;
      const iter = doc.iterLines(firstNum, lastNum + 1);
      while (!iter.next().done) {
        const lineText = iter.value;
        const lineTo = lineFrom + lineText.length;
        const cachedState = lineStates[ln];
        if (cachedState === 0) {
          const entry = scanLine(lineText, lineFrom, lineTo);
          if (entry) {
            lineStates[ln] = 1;
            lineCards.set(ln, entry);
            emitCard(entry);
          } else {
            lineStates[ln] = -1;
          }
        } else if (cachedState === 1) {
          emitCard(lineCards.get(ln));
        }
        lineFrom = lineTo + 1;
        ln += 1;
      }
      nextPos = lastLine.to + 1;
      continue;
    }
    let lineFrom = firstLine.from;
    const iter = doc.iterLines(firstNum, lastNum + 1);
    while (!iter.next().done) {
      const lineText = iter.value;
      const lineTo = lineFrom + lineText.length;
      const entry = scanLine(lineText, lineFrom, lineTo);
      if (entry) emitCard(entry);
      lineFrom = lineTo + 1;
    }
    nextPos = lastLine.to + 1;
  }
  return { decorations: builder ? builder.finish() : Decoration.none, lines, pending };
}

function editorExtension(plugin) {
  return ViewPlugin.fromClass(class {
    constructor(view) {
      this.build(view);
    }

    build(view) {
      const { decorations, lines, pending } = cardDecorations(plugin, view);
      this.decorations = decorations;
      this.lines = lines;
      this.pending = pending;
      this.editing = editingKey(view.state, lines);
    }

    update(update) {
      const modeChanged = update.startState.field(editorLivePreviewField, false) !== update.state.field(editorLivePreviewField, false);
      const refreshed = update.transactions.some((tr) => tr.effects.some((effect) => effect.is(refreshCards)));
      const parsed = this.pending && syntaxTree(update.startState) !== syntaxTree(update.state);
      if (update.docChanged || update.viewportChanged || modeChanged || refreshed || parsed) {
        this.build(update.view);
      } else if (update.selectionSet && editingKey(update.state, this.lines) !== this.editing) {
        this.build(update.view);
      }
    }
  }, { decorations: (value) => value.decorations });
}

module.exports = { refreshCards, CardWidget, editorExtension };
