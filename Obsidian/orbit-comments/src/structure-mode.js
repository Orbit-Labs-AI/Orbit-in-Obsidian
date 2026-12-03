"use strict";

const { t } = require("../../orbit-core/runtime/i18n");
const { nextFrame } = require("../../orbit-core/runtime/frame");
const { normalized } = require("../../orbit-collab-core/comment-anchor");
const { BLOCK_LABELS, BLOCK_ICONS } = require("./block-labels");
const { chip } = require("../../orbit-core/ui/controls");

const structures = () => require("../../orbit-collab-core/structure");
const readingMarks = () => require("./reading-selection");
const BOM = String.fromCharCode(0xfeff);
const KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Escape", "Home", "End"]);

function node(parent, tag, className, text) {
  const el = parent.ownerDocument.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  parent.appendChild(el);
  return el;
}

function describe(block) {
  if (!block) return "";
  const kind = t(BLOCK_LABELS[block.kind] || "Paragraph"), extent = structures().extentOf(block);
  const where = [...block.headings, ...(block.kind === "heading" ? [block.title] : [])].join(" › ");
  const lines = extent.endLine > extent.line ? t("Lines {from}–{to}", { from: extent.line + 1, to: extent.endLine + 1 }) : t("Line {line}", { line: extent.line + 1 });
  return [kind, where, lines].filter(Boolean).join(" · ");
}

class StructureMode {
  constructor(plugin, view, { onExit = () => {} } = {}) {
    this.plugin = plugin; this.view = view; this.file = view.file; this.path = view.file?.path || ""; this.onExit = onExit;
    this.reading = view.getMode?.() === "preview"; this.alive = true; this.listeners = []; this.frame = null;
    this.doc = view.containerEl.ownerDocument; this.win = this.doc.defaultView;
    const snapshot = this.reading ? plugin.sourceSnapshots?.get(this.path) : null;
    const raw = this.reading ? snapshot?.text : view.editor?.getValue?.();
    if (typeof raw !== "string" || (this.reading && snapshot.file !== this.file)) throw new Error(t("Comments are not available for this note: it is outside the shared workspace."));
    this.raw = raw; this.snapshot = snapshot; this.text = normalized(raw);
    this.shift = !this.reading && raw.startsWith(BOM) ? 1 : 0;
    this.parsed = structures().parseStructure(this.text);
    this.blocks = this.parsed.blocks.filter(block => block.kind !== "frontmatter");
    if (!this.blocks.length) throw new Error(t("This note has no structure to comment on yet."));
    this.current = null; this.last = null;
    const host = this.doc.body;
    this.box = node(host, "div", "orbit-comments-structure-box"); this.box.setAttribute("aria-hidden", "true");
    this.label = node(host, "div", "orbit-comments-structure-label"); this.label.setAttribute("aria-hidden", "true");
    this.tag = null; this.tagKey = ""; this.tagText = ""; this.tagIcon = "pilcrow";
    this.sink = node(view.containerEl, "div", "orbit-comments-structure-sink");
    this.sink.tabIndex = -1; this.sink.setAttribute("role", "application");
    this.sink.setAttribute("aria-roledescription", t("Structure selection"));
    this.sink.setAttribute("aria-label", t("Select a structure to comment on. Arrow keys move between structures, Shift with an arrow takes the next one too, Enter comments, Escape leaves."));
    this.status = node(this.sink, "div", "orbit-comments-structure-status"); this.status.setAttribute("role", "status"); this.status.setAttribute("aria-live", "polite");
    this.doc.body.classList.add("orbit-comments-structure-mode");
    this.listen(this.win, "keydown", event => this.key(event), true);
    this.listen(view.containerEl, "pointermove", event => this.hover(event), { passive: true });
    this.listen(view.containerEl, "click", event => this.click(event), true);
    this.listen(this.win, "resize", () => this.place(), { passive: true });
    this.listen(this.doc, "scroll", () => this.place(), { capture: true, passive: true });
    this.listen(this.sink, "blur", () => { this.win.setTimeout(() => { if (this.alive && !this.sink.contains(this.doc.activeElement) && this.doc.activeElement !== this.sink) this.exit(); }, 0); });
    this.choose(this.startBlock());
    this.sink.focus({ preventScroll: true });
  }
  listen(target, type, callback, options) { target.addEventListener(type, callback, options); this.listeners.push(() => target.removeEventListener(type, callback, options)); }
  startBlock() {
    if (!this.reading) {
      const editor = this.view.editor, cursor = editor?.getCursor?.("from"), offset = cursor ? editor.posToOffset(cursor) - this.shift : 0;
      return structures().blockAt(this.parsed, Math.max(0, offset)) || this.blocks[0];
    }
    const top = this.view.previewMode?.containerEl?.getBoundingClientRect?.().top ?? 0;
    for (const block of this.blocks) { const rect = this.rectOf(block); if (rect && rect.bottom > top + 8) return block; }
    return this.blocks[0];
  }
  siblings(block) { return (block.parent ? block.parent.children : this.parsed.root.children).filter(item => item.kind !== "frontmatter"); }
  rectOf(block) {
    if (!block) return null;
    const extent = structures().extentOf(block);
    if (!this.reading) {
      const cm = this.view.editor?.cm, doc = cm?.state?.doc;
      if (!doc) return null;
      const first = doc.line(Math.min(doc.lines, extent.line + 1)), last = doc.line(Math.min(doc.lines, extent.endLine + 1)), box = cm.contentDOM.getBoundingClientRect();
      return { left: box.left, right: box.right, top: cm.documentTop + cm.lineBlockAt(first.from).top, bottom: cm.documentTop + cm.lineBlockAt(last.to).bottom };
    }
    const entries = [...(this.plugin.readingSections?.get(this.path) || [])].filter(entry => entry.el?.isConnected && this.view.containerEl.contains(entry.el) && entry.info.lineEnd >= extent.line && entry.info.lineStart <= extent.endLine);
    if (!entries.length) return null;
    let targets = entries.map(entry => entry.el);
    if ((block.kind === "item" || (block.kind === "list" && block.parent)) && entries.length === 1) {
      const section = entries[0], selector = block.kind === "item" ? "li" : "ul, ol";
      const peers = this.blocks.filter(item => item.kind === block.kind && item.line >= section.info.lineStart && item.endLine <= section.info.lineEnd), nodes = section.el.querySelectorAll(selector);
      const index = peers.indexOf(block) + (block.kind === "list" ? 1 : 0);
      if (nodes[index]) targets = [nodes[index]];
    }
    const inner = entries.length === 1 && targets[0] === entries[0].el ? this.innerRects(entries[0], extent) : null;
    const rects = (inner || targets.map(el => el.getBoundingClientRect())).filter(rect => rect.width || rect.height);
    if (!rects.length) return null;
    return { left: Math.min(...rects.map(rect => rect.left)), right: Math.max(...rects.map(rect => rect.right)), top: Math.min(...rects.map(rect => rect.top)), bottom: Math.max(...rects.map(rect => rect.bottom)) };
  }
  innerRects(entry, extent) {
    const snapshot = this.snapshot;
    if (!snapshot) return null;
    try {
      const { sectionMap, sectionBounds, domRange } = readingMarks(), bounds = sectionBounds(snapshot, entry.info);
      if (extent.from <= bounds.from && extent.to >= bounds.to) return null;
      const ctx = sectionMap(entry, snapshot), mapping = ctx.renderMapping || ctx.mapping;
      if (!mapping) return null;
      const from = Math.max(extent.from, bounds.from), to = Math.min(extent.to, bounds.to);
      const mapped = typeof mapping.range === "function" ? mapping.range(from, to) : { from: Math.max(0, from - mapping.from), to: Math.min(mapping.length, to - mapping.from) };
      const range = mapped && mapped.to > mapped.from ? domRange(this.doc, ctx.nodes, mapped.from, mapped.to) : null;
      const rects = range ? [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0) : [];
      return rects.length ? rects : null;
    } catch { return null; }
  }
  blockAtPoint(x, y) {
    if (!this.reading) {
      const cm = this.view.editor?.cm, pos = cm?.posAtCoords?.({ x, y });
      return Number.isInteger(pos) ? structures().blockAt(this.parsed, Math.max(0, pos - this.shift)) : null;
    }
    let found = null, area = Infinity;
    for (const block of this.blocks) {
      const rect = this.rectOf(block);
      if (!rect || x < rect.left - 4 || x > rect.right + 4 || y < rect.top || y > rect.bottom) continue;
      const size = (rect.right - rect.left) * (rect.bottom - rect.top);
      if (size <= area) { found = block; area = size; }
    }
    return found;
  }
  choose(block, last = null) {
    if (!block || !this.alive) return;
    this.current = block; this.last = last && last !== block ? last : null;
    const text = this.last ? `${describe(block)} … ${describe(this.last)}` : describe(block);
    this.tagText = this.last ? t("{count} structures", { count: this.span().length }) : t(BLOCK_LABELS[block.kind] || "Paragraph");
    this.tagIcon = this.last ? "layers" : BLOCK_ICONS[block.kind] || "pilcrow";
    this.status.textContent = text;
    this.place();
    const rect = this.rectOf(block);
    if (rect && (rect.top < 0 || rect.bottom > this.win.innerHeight)) this.reveal(block);
  }
  span() {
    if (!this.last) return [this.current];
    const peers = this.siblings(this.current), from = peers.indexOf(this.current), to = peers.indexOf(this.last);
    return from < 0 || to < 0 ? [this.current] : peers.slice(Math.min(from, to), Math.max(from, to) + 1);
  }
  reveal(block) {
    const extent = structures().extentOf(block);
    if (!this.reading) { try { this.view.editor.scrollIntoView({ from: { line: extent.line, ch: 0 }, to: { line: extent.endLine, ch: 0 } }, true); } catch {} }
    else { try { this.view.previewMode?.applyScroll?.(extent.line); } catch {} }
    this.place();
  }
  place() {
    if (this.frame !== null || !this.alive) return;
    this.frame = nextFrame(this.win, () => {
      this.frame = null;
      const blocks = this.span(), rects = blocks.map(block => this.rectOf(block)).filter(Boolean);
      if (!rects.length) { this.box.hidden = true; this.label.hidden = true; return; }
      const rect = { left: Math.min(...rects.map(item => item.left)), right: Math.max(...rects.map(item => item.right)), top: Math.min(...rects.map(item => item.top)), bottom: Math.max(...rects.map(item => item.bottom)) };
      this.box.hidden = false;
      this.box.style.transform = `translate(${Math.round(rect.left - 6)}px, ${Math.round(rect.top - 4)}px)`;
      this.box.style.width = `${Math.round(rect.right - rect.left + 12)}px`; this.box.style.height = `${Math.round(rect.bottom - rect.top + 8)}px`;
      this.placeLabel(rect);
    });
  }
  drawTag(compact) {
    const key = JSON.stringify([this.tagText, this.tagIcon, compact]);
    if (this.tag && key === this.tagKey) return this.tag;
    this.tag?.remove();
    this.tag = chip(this.label, { text: compact ? "" : this.tagText, icon: this.tagIcon, tone: "accent", size: "s", title: this.tagText });
    this.tagKey = key;
    return this.tag;
  }
  columnOf() {
    const view = this.view, root = view.contentEl || view.containerEl, frame = root.getBoundingClientRect();
    let left = frame.left, right = frame.right, column = null;
    if (this.reading) column = view.containerEl.querySelector(".markdown-preview-view .markdown-preview-sizer");
    else {
      const cm = view.editor?.cm;
      column = cm?.contentDOM || null;
      const gutters = cm?.dom?.querySelector?.(".cm-gutters");
      const rect = gutters?.getBoundingClientRect?.();
      if (rect && rect.width > 0) left = Math.max(left, rect.right);
      const scroller = cm?.scrollDOM;
      if (scroller) right -= Math.max(0, scroller.offsetWidth - scroller.clientWidth);
    }
    const box = column?.getBoundingClientRect?.();
    return { left, right, textLeft: box ? box.left : left, textRight: box ? box.right : right, top: frame.top, bottom: frame.bottom };
  }
  placeLabel(rect) {
    const area = this.columnOf();
    const spot = compact => {
      const tag = this.drawTag(compact), width = tag.offsetWidth, height = tag.offsetHeight, gap = compact ? 2 : 6;
      const x = area.textLeft - area.left >= width + 2 * gap ? area.textLeft - gap - width : area.right - area.textRight >= width + 2 * gap ? area.textRight + gap : null;
      return x === null ? null : { x, height };
    };
    const place = spot(false) || spot(true);
    this.label.hidden = !place;
    if (!place) return;
    const top = Math.max(Math.min(rect.top, rect.bottom - place.height), Math.min(area.top + 6, rect.bottom - place.height));
    this.label.style.transform = `translate(${Math.round(place.x)}px, ${Math.round(top)}px)`;
  }
  hover(event) { const block = this.blockAtPoint(event.clientX, event.clientY); if (block && block !== this.current) this.choose(block); }
  click(event) {
    if (!this.alive || event.target?.closest?.(".orbit-comments-margin, .orbit-comments-popover")) return;
    event.preventDefault(); event.stopPropagation();
    const block = this.blockAtPoint(event.clientX, event.clientY);
    if (block) { this.choose(block); if (event.detail >= 2) this.comment(); }
    this.sink.focus({ preventScroll: true });
  }
  key(event) {
    if (!this.alive || !KEYS.has(event.key) || event.isComposing) { if (this.alive && event.key === "Tab") this.exit(); return; }
    event.preventDefault(); event.stopPropagation();
    const current = this.current, peers = this.siblings(this.last || current), at = peers.indexOf(this.last || current);
    if (event.key === "Escape") return this.exit();
    if (event.key === "Enter") return this.comment();
    if (event.key === "Home") return this.choose(this.blocks[0]);
    if (event.key === "End") return this.choose(this.blocks[this.blocks.length - 1]);
    if (event.key === "ArrowLeft") return this.choose(current.parent || current);
    if (event.key === "ArrowRight") return this.choose(current.children?.find(child => child.kind !== "frontmatter") || current);
    const next = peers[at + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    if (event.shiftKey) this.choose(current, next);
    else this.choose(next);
  }
  comment() {
    const blocks = this.span(), first = structures().extentOf(blocks[0]), last = structures().extentOf(blocks[blocks.length - 1]);
    const from = Math.min(first.from, last.from), to = Math.max(first.to, last.to), mode = blocks.length === 1 ? "structure" : "text";
    const rect = this.rectOf(blocks[0]), anchor = () => rect;
    anchor.ownerDocument = this.doc;
    const plugin = this.plugin, view = this.view, path = this.path, snapshot = this.snapshot, raw = this.raw, file = this.file, element = this.reading ? [...(plugin.readingSections?.get(path) || [])].find(entry => entry.info.lineStart <= first.line && entry.info.lineEnd >= first.line)?.el || null : null;
    this.exit();
    return plugin.run(() => this.reading ? plugin.captureReading(path, snapshot, from, to, anchor, element, mode) : plugin.captureOffsets(view, raw, from, to, anchor, { file, path }, mode));
  }
  exit() {
    if (!this.alive) return;
    this.alive = false;
    if (typeof this.frame === "function") this.frame();
    for (const off of this.listeners) off();
    this.listeners.length = 0;
    this.box.remove(); this.label.remove(); this.sink.remove();
    this.doc.body.classList.remove("orbit-comments-structure-mode");
    try { this.onExit(this); } catch {}
    if (!this.reading) { try { this.view.editor?.focus?.(); } catch {} }
  }
}

module.exports = { StructureMode, describe };
