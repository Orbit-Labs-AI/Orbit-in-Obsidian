"use strict";

const { t } = require("../orbit-core/runtime/i18n");
const { chip } = require("../orbit-core/ui/controls");
const { DOCUMENT_STATE_LOOKS } = require("../orbit-core/collab/document-state");

const CHIP_CLASS = "orbit-link-state";
const LOOKS = Object.freeze({ archived: DOCUMENT_STATE_LOOKS.archived, deleted: DOCUMENT_STATE_LOOKS.deleted });
const WIKI_LINK = /(!?)\[\[([^\]|#^\n]+)(?:[#^][^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g;
const MARKDOWN_LINK = /(!?)\[[^\]\n]*\]\((<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\)/g;
const LITERAL_NODE = /code|math|comment|frontmatter|yaml|html|hashtag/i;
const EXTERNAL = /^[a-z][a-z0-9+.-]*:/i;

function linkTarget(node) {
  return node.getAttribute?.("data-href") || node.getAttribute?.("src") || node.getAttribute?.("href") || "";
}

function chipFor(parent, state) {
  const look = LOOKS[state];
  const element = chip(parent, { text: t(look.text), tone: look.tone, icon: look.icon, size: "s", title: state === "archived" ? t("This note is archived") : t("This note was deleted") });
  element.classList.add(CHIP_CLASS);
  element.dataset.linkState = state;
  element.setAttribute("aria-label", state === "archived" ? t("Linked note archived") : t("Linked note deleted"));
  return element;
}

function decorateRendered(root, sourcePath, stateOf) {
  if (!root?.querySelectorAll) return 0;
  for (const old of root.querySelectorAll("." + CHIP_CLASS)) old.remove();
  let count = 0;
  for (const node of root.querySelectorAll("a.internal-link, .internal-embed")) {
    const target = linkTarget(node);
    if (!target || EXTERNAL.test(target)) continue;
    let state = "live";
    try { state = stateOf(decodeTarget(target), sourcePath); } catch { state = "live"; }
    if (!LOOKS[state] || !node.parentElement) continue;
    const element = chipFor(node.parentElement, state);
    node.after(element);
    count++;
  }
  return count;
}

function decodeTarget(target) {
  let value = String(target || "");
  if (value.startsWith("<") && value.endsWith(">")) value = value.slice(1, -1);
  try { value = decodeURIComponent(value); } catch {}
  return value;
}

function refreshRendered(app, stateOf) {
  let count = 0;
  for (const leaf of app?.workspace?.getLeavesOfType?.("markdown") || []) {
    const view = leaf.view, path = view?.file?.path;
    const root = view?.previewMode?.containerEl;
    if (!path || !root) continue;
    count += decorateRendered(root, path, stateOf);
  }
  return count;
}

function linksInLine(text) {
  const found = [];
  for (const pattern of [WIKI_LINK, MARKDOWN_LINK]) {
    pattern.lastIndex = 0;
    for (let match; (match = pattern.exec(text));) {
      const target = decodeTarget(match[2]).trim();
      if (!target || EXTERNAL.test(target)) continue;
      found.push({ from: match.index, to: match.index + match[0].length, target });
    }
  }
  return found.sort((a, b) => a.to - b.to);
}

function liveLinkExtension(host) {
  let ViewPlugin, Decoration, WidgetType, StateEffect, syntaxTree, editorLivePreviewField, editorInfoField;
  try {
    ({ ViewPlugin, Decoration, WidgetType } = require("@codemirror/view"));
    ({ StateEffect } = require("@codemirror/state"));
    ({ syntaxTree } = require("@codemirror/language"));
    ({ editorLivePreviewField, editorInfoField } = require("obsidian"));
  } catch { return null; }
  if (!ViewPlugin || !Decoration || !WidgetType || !StateEffect || !syntaxTree || !editorInfoField) return null;
  const refresh = StateEffect.define();
  const views = new Set();
  class StateChip extends WidgetType {
    constructor(state) { super(); this.state = state; }
    eq(other) { return other.state === this.state; }
    toDOM(view) {
      const holder = view.dom.ownerDocument.createElement("span");
      const element = chipFor(holder, this.state);
      element.remove();
      return element;
    }
    ignoreEvent() { return false; }
  }
  const build = view => {
    const state = view.state;
    if (editorLivePreviewField && state.field(editorLivePreviewField, false) === false) return Decoration.none;
    const source = state.field(editorInfoField, false)?.file?.path || "";
    if (!source) return Decoration.none;
    const tree = syntaxTree(state), ranges = [];
    for (const { from, to } of view.visibleRanges) {
      for (let line = state.doc.lineAt(from); ; line = state.doc.line(line.number + 1)) {
        for (const link of linksInLine(line.text)) {
          const at = line.from + link.from;
          let literal = false;
          try { literal = LITERAL_NODE.test(tree.resolveInner(at + 1, 1).name); } catch { literal = false; }
          if (literal) continue;
          let status = "live";
          try { status = host.stateOf(link.target, source); } catch { status = "live"; }
          if (LOOKS[status]) ranges.push(Decoration.widget({ widget: new StateChip(status), side: 1 }).range(line.from + link.to));
        }
        if (line.to >= to || line.number >= state.doc.lines) break;
      }
    }
    return Decoration.set(ranges, true);
  };
  const plugin = ViewPlugin.fromClass(class {
    constructor(view) { this.view = view; views.add(view); this.decorations = build(view); }
    update(update) {
      if (update.docChanged || update.viewportChanged || update.transactions.some(tr => tr.effects.some(effect => effect.is(refresh)))) this.decorations = build(update.view);
    }
    destroy() { views.delete(this.view); }
  }, { decorations: value => value.decorations });
  return {
    extension: plugin,
    refresh() { for (const view of views) { try { view.dispatch({ effects: refresh.of(null) }); } catch {} } },
    views,
  };
}

module.exports = { decorateRendered, refreshRendered, liveLinkExtension, linksInLine, CHIP_CLASS };
