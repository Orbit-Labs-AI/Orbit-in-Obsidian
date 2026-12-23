"use strict";
const obsidian = require("obsidian");
const { Plugin, MarkdownRenderChild, MarkdownView, Notice } = obsidian;
const { Decoration, ViewPlugin, WidgetType } = require("@codemirror/view");
const { RangeSetBuilder, StateEffect } = require("@codemirror/state");
const { syntaxTree } = require("@codemirror/language");
const { configureI18n, registerCatalogs } = require("../../../../orbit-core/runtime/i18n");
const { requestRefusal } = require("../../../../orbit-core/runtime/request-errors");
const { rewriteNote } = require("../../../../orbit-core/storage/open-editor");
const { withoutMark } = require("../../../../orbit-core/storage/note-text");
const { formatPastedUrl, parseCardLine, splitLabelWidth, switchLineMode, resizeCardLine, protectedLines, linkLines, linkAt, cardUrls, sameUrl } = require("./links");
const { CardStore, isOffline, setOffline } = require("./store");
const { copyOf, renderCard } = require("./render");
registerCatalogs([() => require("../../../../orbit-core/locales/shared/common")]);
const refreshEffect = StateEffect.define();
const SETTLE_MS = 500;
const NO_CARD_HERE = /codeblock|inline-code|math|comment|frontmatter|link|url/i;
const protectedOf = new WeakMap();
function isProtected(doc, number) {
  let blocked = protectedOf.get(doc);
  if (!blocked) protectedOf.set(doc, (blocked = protectedLines(doc.toString().split("\n"))));
  return blocked[number - 1] === 1;
}
function insideSyntax(state, pos) {
  const tree = syntaxTree(state);
  return [-1, 1].every(side => {
    for (let node = tree.resolveInner(pos, side); node; node = node.parent) if (NO_CARD_HERE.test(node.type.name)) return true;
    return false;
  });
}
class CardWidget extends WidgetType {
  constructor(plugin, parsed, editing = false) {
    super();
    this.plugin = plugin;
    this.parsed = parsed;
    this.editing = editing;
    this.epoch = plugin.epoch;
  }
  eq(o) {
    return o.parsed.url === this.parsed.url && o.parsed.width === this.parsed.width && o.epoch === this.epoch;
  }
  toDOM(view) {
    const h = (view.dom?.ownerDocument || globalThis.document).createElement("div");
    h.className = "orbit-card-host orbit-card-host--editor";
    this.plugin.mount(h, this.parsed.url, this.parsed.width, w => this.plugin.commitResize(view, h, w, this.parsed.url), this.editing);
    return h;
  }
  destroy(dom) {
    this.plugin.release(dom);
  }
}
function buildDecorations(plugin, view) {
  const b = new RangeSetBuilder();
  const { state } = view;
  const lpField = obsidian.editorLivePreviewField;
  if (lpField && typeof state.field === "function" && !state.field(lpField, false)) {
    return b.finish();
  }
  let next = 0;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = Math.max(from, next); pos <= to;) {
      const line = state.doc.lineAt(pos);
      pos = next = line.to + 1;
      const p = parseCardLine(line.text);
      if (!p || !p.isCard || isProtected(state.doc, line.number)) continue;
      const editing = state.selection.ranges.some(r => r.from <= line.to && r.to >= line.from);
      if (!editing) {
        b.add(line.from + p.start, line.from + p.end, Decoration.replace({}));
      }
      b.add(line.to, line.to, Decoration.widget({ widget: new CardWidget(plugin, p, editing), side: 1 }));
    }
  }
  return b.finish();
}
const liveExtension = plugin => ViewPlugin.fromClass(class {
  constructor(v) {
    this.decorations = buildDecorations(plugin, v);
  }
  update(u) {
    const lpField = obsidian.editorLivePreviewField;
    const modeChanged = Boolean(
      lpField
      && typeof u.startState?.field === "function"
      && typeof u.state?.field === "function"
      && u.startState.field(lpField, false) !== u.state.field(lpField, false),
    );
    if (
      u.docChanged
      || u.viewportChanged
      || u.selectionSet
      || modeChanged
      || u.transactions.some(tr => tr.effects.some(e => e.is(refreshEffect)))
    ) {
      this.decorations = buildDecorations(plugin, u.view);
    }
  }
}, { decorations: v => v.decorations });
class OrbitCardsPlugin extends Plugin {
  constructor(...args) {
    super(...args);
    this.hosts = new Map();
  }
  async onload() {
    this.unloaded = false;
    this.epoch = 0;
    this.localizedCommands = [];
    configureI18n(() => this.lang());
    const dir = this.manifest?.dir || ".obsidian/plugins/orbit-tweet-card";
    this.store = new CardStore({ adapter: this.app?.vault?.adapter, cachePath: `${dir}/cache.json` });
    await this.store.loadFromDisk();
    if (this.unloaded) return;
    this.api = Object.freeze({ version: 1, request: req => this.handleRequest(req), offline: () => isOffline(this.app) });
    this.registerEditorExtension(liveExtension(this));
    this.registerMarkdownPostProcessor((el, ctx) => this.renderReading(el, ctx));
    this.registerEvent(this.app.workspace.on("editor-paste", (evt, ed) => this.onPaste(evt, ed)));
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, ed) => {
      const c = ed?.getCursor?.();
      if (c && linkAt(ed.getValue(), c.line)) {
        menu.addItem(i => i.setTitle(copyOf(this.lang()).switchCard).onClick(() => this.switchAtCursor(ed)));
      }
    }));
    for (const e of ["orbit-language:changed", "orbit-personal:loaded"]) {
      this.registerEvent(this.app.workspace.on(e, () => {
        if (this.unloaded) return;
        this.relabelCommands();
        this.refreshAll(false);
      }));
    }
    this.addLocalizedCommand({ id: "switch-card-link", editorCheckCallback: (checking, ed) => (checking ? Boolean(linkAt(ed.getValue(), ed.getCursor().line)) : this.switchAtCursor(ed)) }, "switchCard");
    this.addLocalizedCommand({ id: "refresh-cards", callback: () => this.refreshAll(true) }, "refresh");
    this.addLocalizedCommand({
      id: "toggle-offline",
      callback: () => {
        const on = setOffline(this.app, !isOffline(this.app)), copy = copyOf(this.lang());
        if (on) this.store.cancel();
        new Notice(`${copy.toggleOffline}: ${on ? copy.on : copy.off}`);
        this.refreshAll(false);
      },
    }, "toggleOffline");
  }
  addLocalizedCommand(cmd, labelKey) {
    const label = copyOf(this.lang())[labelKey];
    const added = this.addCommand({ ...cmd, name: label });
    if (added && typeof added === "object" && typeof added.name === "string" && added.name.endsWith(label)) {
      this.localizedCommands.push({
        command: added,
        prefix: added.name.slice(0, added.name.length - label.length),
        labelKey,
      });
    }
    return added;
  }
  relabelCommands() {
    const c = copyOf(this.lang());
    for (const entry of this.localizedCommands || []) {
      entry.command.name = `${entry.prefix}${c[entry.labelKey]}`;
    }
  }
  onunload() {
    this.unloaded = true;
    for (const host of [...this.hosts.keys()]) this.release(host);
    this.store?.dispose?.();
    if (this.store?.loaded && this.store?.dirty) void this.store.saveToDisk();
  }
  lang() { return /^en/i.test(String(this.app?.plugins?.plugins?.["orbit-personal"]?.settings?.language || "")) ? "en" : "zh"; }
  projectsApi() { return this.app?.plugins?.plugins?.["orbit-projects"]?.api || null; }
  onPaste(evt, editor) {
    const text = evt?.clipboardData?.getData?.("text/plain") || "", cur = editor?.getCursor?.();
    if (evt?.defaultPrevented || !cur || !text.trim() || editor.somethingSelected?.() || editor.listSelections?.().length > 1) return;
    const line = editor.getLine(cur.line), formatted = formatPastedUrl(text, { emptyLine: line.trim() === "" });
    if (!formatted || /(?:\]\(|<)$/.test(line.slice(0, cur.ch)) || protectedLines(editor.getValue().split("\n"), cur.line + 1)[cur.line]) return;
    if (editor.cm?.state && insideSyntax(editor.cm.state, editor.posToOffset(cur))) return;
    evt.preventDefault?.(); editor.replaceSelection(formatted);
  }
  switchAtCursor(editor) {
    const cur = editor?.getCursor?.();
    if (!cur || !linkAt(editor.getValue(), cur.line)) return false;
    const line = editor.getLine(cur.line), next = switchLineMode(line);
    if (next.taken) {
      new Notice(copyOf(this.lang()).taken);
      return false;
    }
    editor.replaceRange(next.line, { line: cur.line, ch: 0 }, { line: cur.line, ch: line.length });
    return true;
    }
  commitResize(view, host, width, url) {
    const copy = copyOf(this.lang());
    try {
      const { doc } = view.state, line = doc.lineAt(view.posAtDOM(host)), link = isProtected(doc, line.number) ? null : parseCardLine(line.text);
      const next = link?.isCard && sameUrl(link.url, url) ? resizeCardLine(line.text, width) : null;
      if (next) {
        view.dispatch({ changes: { from: line.from, to: line.to, insert: next.line }, userEvent: "input" });
        return true;
      }
      new Notice(copy.noMatch);
    } catch {
      new Notice(copy.notSaved);
    }
    return false;
  }
  show(host, card, res) {
    if (this.unloaded || this.hosts.get(host) !== card) return;
    renderCard(host, res, {
      url: card.url, width: card.width, lang: this.lang(), onResize: card.onResize, pictures: !isOffline(this.app),
      onRetry: () => { this.show(host, card, null); void this.loadInto(host, card, true); },
    });
  }
  mount(host, url, width, onResize, editing = false) {
    this.release(host);
    const card = { url, width, onResize, io: null, timer: null }, offline = isOffline(this.app), hit = this.store.peek(url);
    this.hosts.set(host, card);
    this.show(host, card, hit || (offline ? { state: "offline" } : null));
    if (offline || (hit && (hit.state !== "ok" || !hit.stale))) return;
    const load = () => { void this.loadInto(host, card, false); };
    if (editing) {
      card.timer = setTimeout(load, SETTLE_MS);
      return;
    }
    const IO = host.ownerDocument?.defaultView?.IntersectionObserver || globalThis.IntersectionObserver;
    if (typeof IO !== "function") {
      load();
      return;
    }
    card.io = new IO(es => {
      if (!es.some(e => e.isIntersecting)) return;
      card.io?.disconnect();
      card.io = null;
      load();
    });
    card.io.observe(host);
  }
  release(host) {
    const card = this.hosts.get(host);
    this.hosts.delete(host);
    card?.io?.disconnect();
    clearTimeout(card?.timer);
    host?.__orbitCardCleanup?.();
    if (host) host.__orbitCardCleanup = null;
  }
  async loadInto(host, card, force) {
    if (this.unloaded || this.hosts.get(host) !== card) return;
    const res = await this.store.resolve(card.url, null, { offline: isOffline(this.app), force, projectsApi: this.projectsApi() });
    this.show(host, card, res);
  }
  renderReading(el, ctx) {
    const anchors = [...(el.querySelectorAll?.("a.external-link") || [])];
    if (!anchors.length) return;
    const info = ctx?.getSectionInfo?.(el), hosts = [];
    if (typeof info?.text === "string" && this.lastNote?.text !== info.text) this.lastNote = { text: info.text, links: linkLines(info.text) };
    const lines = typeof info?.text === "string" ? this.lastNote.links.filter(({ index, link }) => link.isCard && index >= info.lineStart && index <= info.lineEnd) : [];
    for (const a of anchors) {
      const href = a.getAttribute("href") || "", titled = (a.getAttribute("title") || a.getAttribute("aria-label") || "").toLowerCase() === "card";
      const at = lines.findIndex(({ link }) => sameUrl(link.url, href) && (titled || (link.bare && a.textContent === link.url)));
      if (!titled && at < 0) continue;
      const link = at < 0 ? null : lines.splice(at, 1)[0].link;
      const host = (a.ownerDocument || globalThis.document).createElement("div"); host.className = "orbit-card-host";
      a.replaceWith(host); hosts.push(host);
      this.mount(host, href, link ? link.width : splitLabelWidth(a.textContent || "").width, null);
    }
    if (!hosts.length || typeof ctx?.addChild !== "function") return;
    const child = new MarkdownRenderChild(el);
    child.onunload = () => { for (const host of hosts) this.release(host); };
    ctx.addChild(child);
  }
  refreshAll(refetch) {
    if (refetch) {
      const v = this.app.workspace?.getActiveViewOfType?.(MarkdownView);
      this.store.expire(cardUrls(v?.getViewData?.() || ""));
    }
    this.epoch++;
    this.app.workspace?.iterateAllLeaves?.(l => { l.view?.editor?.cm?.dispatch?.({ effects: refreshEffect.of(null) }); l.view?.previewMode?.rerender?.(true); });
  }
  async mutateNote(path, { line, url }, fn) {
    const file = this.app?.vault?.getAbstractFileByPath?.(String(path || ""));
    if (!file) throw requestRefusal(`Note not found: ${path}`, "NOT_FOUND");
    if (line !== undefined && line !== null && !(Number.isInteger(line) && line >= 1)) throw requestRefusal("line takes the number of a line, from 1.", "INVALID_ARGUMENT");
    let out = null;
    await rewriteNote(this.app, file, withoutMark(raw => {
      const found = linkLines(raw).filter(({ index, link }) => (line == null || index === line - 1) && (!url || sameUrl(link.url, String(url))));
      if (!found.length) throw requestRefusal("No matching card link found.", "NOT_FOUND");
      if (found.length > 1) throw requestRefusal("More than one link matches: name its line.", "CONFLICT");
      const lines = raw.split("\n"), [{ index }] = found, res = fn(lines[index]);
      if (res.taken) throw requestRefusal(copyOf(this.lang()).taken, "CONFLICT");
      lines[index] = res.line; out = { ...res, line: index + 1, path: file.path }; return lines.join("\n");
    }));
    return out;
  }
  async handleRequest(req) {
    const op = String(req?.operation || ""), args = req?.args || req || {};
    if (op === "cards.switch" && ![undefined, null, "card", "link"].includes(args.mode)) throw requestRefusal('mode takes "card" or "link".', "INVALID_ARGUMENT");
    if (op === "cards.switch") return this.mutateNote(args.path, args, l => switchLineMode(l, args.mode || null));
    if (op === "cards.resize") {
      if (!Number.isFinite(Number(args.width))) throw requestRefusal("cards.resize requires numeric width.", "INVALID_ARGUMENT");
      return this.mutateNote(args.path, args, l => resizeCardLine(l, args.width));
      }
    if (op === "cards.refresh") {
      if (args.url) {
        this.store.expire([String(args.url)]);
        this.refreshAll(false);
      } else if (args.path) {
        const f = this.app?.vault?.getAbstractFileByPath?.(String(args.path));
        if (!f) throw requestRefusal(`Note not found: ${args.path}`, "NOT_FOUND");
        this.store.expire(cardUrls(await this.app.vault.cachedRead(f)));
        this.refreshAll(false);
      } else {
        this.refreshAll(true);
      }
      return { ok: true, refreshed: true };
    }
    throw requestRefusal(`Unknown operation: ${op}`, "UNKNOWN_OPERATION");
  }
}
OrbitCardsPlugin.buildDecorations = buildDecorations;
module.exports = OrbitCardsPlugin;
