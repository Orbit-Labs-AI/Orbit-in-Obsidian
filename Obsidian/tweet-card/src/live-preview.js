'use strict';

// Live Preview: a view plugin that hides card links on their own line (off the cursor line) and puts a card after them.

const { editorLivePreviewField, editorInfoField } = require('obsidian');
const { Decoration, ViewPlugin, WidgetType } = require('@codemirror/view');
const { RangeSetBuilder, StateEffect } = require('@codemirror/state');
const { syntaxTree } = require('@codemirror/language');
const { matchLinkLine } = require('./links');
const { resolve } = require('./registry');
const { setCardWidth } = require('./render');

const refreshCards = StateEffect.define();
const CODE_NODE = /codeblock|inline-code|math|comment|frontmatter/i;

function insideCode(tree, pos) {
  for (let node = tree.resolveInner(pos, 1); node; node = node.parent) {
    if (CODE_NODE.test(node.type.name)) return true;
  }
  return false;
}

class CardWidget extends WidgetType {
  constructor(plugin, ref, width) {
    super();
    this.plugin = plugin;
    this.ref = ref;
    // The card's own width from its link (`|480`), or null.
    this.width = width;
    // Raised per provider when what its cards show changes (settings, language, a GitHub connection).
    this.epoch = plugin.epochs[ref.provider.id];
  }

  get key() {
    return this.width ? `${this.ref.id}|${this.width}` : this.ref.id;
  }

  eq(other) {
    return other.ref.id === this.ref.id && other.epoch === this.epoch && other.width === this.width;
  }

  // The card's last measured height at this width, so the editor places lines below an off-screen card without
  // measuring it.
  get estimatedHeight() {
    return this.plugin.heights.get(this.key) ?? -1;
  }

  // Remembers the card's height once the editor measures (after a render or a new width).
  measure(view, host) {
    const key = this.key, heights = this.plugin.heights;
    if (!host.isConnected) return;
    view.requestMeasure({ key: host, read: () => host.offsetHeight, write: (height) => {
      if (!(height > 0)) return;
      heights.delete(key);
      heights.set(key, height);
      if (heights.size > 500) heights.delete(heights.keys().next().value);
    } });
  }

  toDOM(view) {
    const host = createDiv({ cls: 'tweet-card-host tweet-card-host--editor' });
    host.orbitEpoch = this.epoch;
    this.plugin.mount(host, this.ref, () => this.measure(view, host), { view }, this.width);
    return host;
  }

  // Only the width changed (a resize, its undo, or an edit from another device): the card keeps its element and its
  // content, so nothing is rebuilt and nothing flickers.
  updateDOM(dom, view) {
    const card = dom.orbitCard;
    if (card?.ref.id !== this.ref.id || dom.orbitEpoch !== this.epoch) return false;
    card.width = this.width;
    setCardWidth(dom, this.width, this.ref.provider.minWidth);
    this.measure(view, dom);
    return true;
  }
}

// Which of the card lines the selection touches, as a key: a cursor move that changes none of them keeps the
// decorations as they are.
function editingKey(state, lines) {
  let key = '';
  for (const [from, to] of lines) if (state.selection.ranges.some((r) => r.from <= to && r.to >= from)) key += `${from},`;
  return key;
}

// The decorations of the visible lines, the card lines among them ([from, to] each), and whether a card line lay
// beyond the part of the note the parser had reached (its code test may change as parsing goes on).
function cardDecorations(plugin, view) {
  const { state } = view;
  const none = { decorations: Decoration.none, lines: [], pending: false };
  if (!plugin.settings.livePreview || !state.field(editorLivePreviewField, false)) return none;
  if (plugin.skips(state.field(editorInfoField, false)?.file?.path)) return none;
  const builder = new RangeSetBuilder();
  const lines = [];
  let tree = null, pending = false;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = state.doc.lineAt(pos);
      pos = line.to + 1;
      const match = matchLinkLine(line.text, plugin.settings.namedLinks);
      const ref = match && resolve(match.url, match.title === 'card');
      if (!ref) continue;
      tree ??= syntaxTree(state);
      if (line.to > tree.length) pending = true;
      if (insideCode(tree, line.from + match.start)) continue;
      lines.push([line.from, line.to]);
      const editing = state.selection.ranges.some((r) => r.from <= line.to && r.to >= line.from);
      // Off the cursor line the link text is hidden; the card itself stays put either way. Obsidian draws a link's
      // external-link icon as a widget of its own, which outranks the hidden range, so the line's class hides it
      // (styles.css) and the card starts at the column's edge.
      if (!editing) {
        builder.add(line.from, line.from, Decoration.line({ class: 'tweet-card-line' }));
        builder.add(line.from + match.start, line.from + match.end, Decoration.replace({}));
      }
      builder.add(line.to, line.to, Decoration.widget({ widget: new CardWidget(plugin, ref, match.width), side: 1 }));
    }
  }
  return { decorations: builder.finish(), lines, pending };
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
      // A parse step alone matters only while a card line lay beyond the parsed part of the note.
      const parsed = this.pending && syntaxTree(update.startState) !== syntaxTree(update.state);
      if (update.docChanged || update.viewportChanged || modeChanged || refreshed || parsed) {
        this.build(update.view);
      } else if (update.selectionSet && editingKey(update.state, this.lines) !== this.editing) {
        // Only a cursor move: the decorations change when it enters or leaves a card line.
        this.build(update.view);
      }
    }
  }, { decorations: (value) => value.decorations });
}

module.exports = { refreshCards, insideCode, CardWidget, editingKey, cardDecorations, editorExtension };
