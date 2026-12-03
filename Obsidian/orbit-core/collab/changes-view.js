"use strict";

const { ItemView, Notice, parseYaml, setIcon } = require("obsidian");
const changes = require("./changes");
const kit = require("./ui-kit");
const { lineDiff, hunkWords } = require("../ui/diff");
const { GitHistory, gitBinary, watchHead } = require("../node/git-history");
const { sentinel, nextCount } = require("../ui/windowed-list");
const { ensureKitStyles } = require("../ui/kit-styles");
const { createLoadState } = require("../ui/load-state");
const { loadSurface, runBusy } = require("../ui/loading");
const { sliceWork } = require("../runtime/frame");
const { t, language } = require("../runtime/i18n");
const { getCapability } = require("../runtime/capabilities");
const { personColor } = require("./person-style");
const VERSION_COMMENTS_WAIT_MS = 150, VERSION_COMMENT_TEXT = 240, VERSION_COMMENT_QUOTE = 300;

const {
  VIEW_TYPE, NOTE_CHANGES_LIMIT, VIEW_HISTORY_LIMIT, readHistory, readTexts, readChange, revealChange, startupTurn, followPath, report,
  actorOf, identityApi, validChange, keyOf, timeOf, titleOf, frontmatterEnd, laneLayout, rangeKeys, netChange, changeSummary,
  propertyChanges, diffModel, lineOwners, hunkOwners, sizes,
} = changes;

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const DISPLAY_KEY = "orbit-changes-display";
const DAY_MS = 86400000;
const CHANGES_RAIL_ROW_PX = 44;
const CHANGES_LANE_GAP_PX = 14;
const CHANGES_GRAPH_PAD_PX = 11;
const CHANGES_SPLIT_MIN_WIDTH_PX = 900;
const CHANGES_DIFF_LINE_PX = 22;
const CHANGES_BLOCK_HEAD_PX = 34;
const CHANGES_EAGER_DIFF_ROWS = 160;
const CHANGES_UNFOLD_LINES = 20;
const CHANGES_TEXT_BATCH = 16;
const CHANGES_TEXT_CACHE_BYTES = 16 * 1048576;
const CHANGES_HEAD_SETTLE_MS = 1500;
const CHANGES_LAZY_MARGIN_PX = 600;
const CHANGES_RAIL_SKELETON_ROWS = 8;
const CHANGES_DIFF_SKELETON_LINES = 10;
const UNKNOWN_EDITOR = "\u0000unknown";
const SVG_NS = "http://www.w3.org/2000/svg";

const separator = () => (language() === "en" ? ", " : "、");
const changesCapability = app => { try { const value = getCapability(app, "changes"); return value && typeof value === "object" ? value : null; } catch { return null; } };
const PLAIN_LANES = Object.freeze({
  title: () => "",
  name: editor => editor || t("Unknown"),
  only: name => t("Only changes by {name}", { name }),
  render: (parent, editor) => kit.el(parent, "span", "orbit-person orbit-changes-unknown", editor ? editor.slice(0, 2).toUpperCase() : "?"),
  author() {},
});
const displayOf = app => { try { const value = app.loadLocalStorage?.(DISPLAY_KEY); return { props: value?.props === true, split: value?.split === true }; } catch { return { props: false, split: false }; } };
const specOf = (commit, path) => `${commit}:${path}`;
const baseSpecOf = change => (change.base && (change.oldPath ?? change.path) ? specOf(change.base, change.oldPath ?? change.path) : "EMPTY");
const textBytes = pair => 2 * (String(pair.before ?? "").length + String(pair.after ?? "").length);

const shownMessages = () => [t("Changes need a desktop vault that is a Git repository."), t("This change is unavailable."), t("This note is over 1 MiB, so its changes are not shown.")];

function shownError(error, fallback) {
  if (error?.code === "ORBIT_LOAD_TIMEOUT") return error;
  const message = typeof error?.message === "string" ? error.message : "";
  return shownMessages().includes(message) ? error : new Error(fallback);
}

function renamedPath(current, to, from) {
  if (typeof current !== "string" || !current || typeof to !== "string" || !to || typeof from !== "string" || !from) return "";
  if (current === from) return to;
  return current.startsWith(`${from}/`) ? `${to}${current.slice(from.length)}` : "";
}

function exactTime(at) {
  const time = timeOf(at);
  if (!time) return "";
  try { return new Date(time).toLocaleString(language() === "en" ? "en-US" : "zh-CN", { dateStyle: "medium", timeStyle: "short" }); } catch { return new Date(time).toLocaleString(); }
}

function stats(parent, size) {
  const box = kit.el(parent, "span", "orbit-changes-stats");
  if (size) { kit.el(box, "span", "is-added", `+${size.added}`); kit.el(box, "span", "is-removed", `−${size.removed}`); }
  return box;
}

function summaryText(summary) {
  if (!summary) return "";
  const { text } = summary;
  return { created: t("Created the note"), added: t("Added: {text}", { text }), changed: t("Changed to: {text}", { text }), removed: t("Removed: {text}", { text }),
    properties: t("Changed properties: {keys}", { keys: summary.keys.join(separator()) }), renamed: t("Renamed to: {name}", { name: text }) }[summary.kind] || t("No difference");
}

function lineText(parent, text, ranges, tag) {
  const doc = parent.ownerDocument, span = doc.createElement("span");
  span.className = "orbit-changes-text"; parent.appendChild(span);
  const marked = (ranges || []).reduce((sum, [from, to]) => sum + to - from, 0);
  let at = 0;
  if (marked && marked < text.trim().length) {
    for (const [from, to] of ranges) {
      if (from > at) span.append(text.slice(at, from));
      const mark = doc.createElement(tag); mark.textContent = text.slice(from, to); span.appendChild(mark); at = to;
    }
  }
  if (at < text.length) span.append(text.slice(at));
  if (!text) span.append("\u200B");
  return span;
}

function matterOf(lines, end, parse) {
  if (end < 0) return {};
  try { const value = parse(lines.slice(1, end).join("\n")); return value === null || value === undefined ? {} : typeof value === "object" && !Array.isArray(value) ? value : null; } catch { return null; }
}

function edgePath(x1, y1, x2, y2, fork) {
  if (x1 === x2) return `M${x1} ${y1}V${y2}`;
  const bend = Math.min(y1 - y2, CHANGES_RAIL_ROW_PX), middle = fork ? y1 - bend / 2 : y2 + bend / 2;
  return fork ? `M${x1} ${y1}C${x1} ${middle} ${x2} ${middle} ${x2} ${y1 - bend}V${y2}` : `M${x1} ${y1}V${y2 + bend}C${x1} ${middle} ${x2} ${middle} ${x2} ${y2}`;
}

function svg(parent, tag, attributes = {}, className = "") {
  const node = parent.ownerDocument.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (className) node.setAttribute("class", className);
  parent.appendChild(node);
  return node;
}

function uniqueChanges(list) {
  const seen = new Map();
  for (const change of list) if (change && !seen.has(keyOf(change))) seen.set(keyOf(change), change);
  return [...seen.values()];
}

class ChangesView extends ItemView {
  constructor(leaf) {
    super(leaf);
    this.path = ""; this.since = 0; this.wanted = null; this.all = null; this.head = ""; this.full = false; this.historyLimit = 0;
    this.unseen = []; this.sinceChange = null; this.sinceSteps = []; this.appliedHistory = null;
    this.range = "all"; this.filter = new Set(); this.selected = []; this.anchor = "";
    this.display = displayOf(this.app); this.wide = null;
    this.texts = new Map(); this.textCacheBytes = 0; this.facts = new Map(); this.factsPending = new Set(); this.model = null; this.closed = false;
    this.rowSignatures = new WeakMap();
    this.changes = []; this.offset = 0; this.drawn = 0; this.layout = null; this.nodesEl = null; this.graph = null; this.more = null;
    this.headTimer = null; this.stopHead = null; this.stopBus = null; this.git = null; this.lazy = new Map(); this.old = null;
    this.source = null; this.session = null; this.lanes = PLAIN_LANES; this.historyState = null; this.historyNotes = []; this.notesEl = null;
  }
  getViewType() { return VIEW_TYPE; }
  getIcon() { return "git-compare"; }
  getDisplayText() { return this.path ? t("Changes to {name}", { name: titleOf(this.path) }) : t("Changes"); }
  getState() { return { path: this.path, since: this.since }; }
  async setState(state, result) {
    const rawPath = typeof state?.path === "string" ? state.path : "";
    const path = rawPath ? followPath(this.app, rawPath) : "";
    const fresh = path !== this.path, since = Number.isSafeInteger(state?.since);
    this.path = path;
    if (since) this.since = state.since;
    this.wanted = validChange(state?.change) ? state.change : null;
    await super.setState(state, result);
    this.retitle();
    if (rawPath && path !== rawPath) this.app.workspace?.requestSaveLayout?.();
    if (path && (fresh || since || this.wanted)) void this.read({ fresh });
  }
  async onOpen() {
    const root = this.contentEl, doc = root.ownerDocument, win = doc.defaultView;
    this.closed = false;
    root.replaceChildren(); root.classList.add("orbit-changes-view");
    ensureKitStyles(doc, "diff");
    ensureKitStyles(doc, "people");
    root.style.setProperty("--orbit-changes-row", `${CHANGES_RAIL_ROW_PX}px`);
    root.style.setProperty("--orbit-changes-line", `${CHANGES_DIFF_LINE_PX}px`);
    this.bar = kit.toolbar(kit.el(root, "div", "orbit-changes-head"));
    this.heading = this.bar.title("", { className: "orbit-changes-title" });
    const capability = changesCapability(this.app);
    this.source = typeof capability?.open === "function" ? capability : null;
    this.lanes = capability?.lanes || PLAIN_LANES;
    const editorOf = key => (key === UNKNOWN_EDITOR ? "" : key), filterKeyOf = editor => (editor ? editor : UNKNOWN_EDITOR);
    this.peopleIds = filterKeyOf;
    this.peopleFilter = kit.avatarFilter(this.bar.end, { title: this.lanes.title(), max: 6,
      renderPerson: (parent, key, options) => this.lanes.render(parent, editorOf(key), options),
      name: key => this.lanes.name(editorOf(key)), label: key => this.lanes.only(this.lanes.name(editorOf(key))),
      onChange: chosen => { this.filter = new Set(chosen.map(editorOf)); this.applyFilter(); this.bar.fit(); } });
    this.people = this.peopleFilter.el; this.people.classList.add("orbit-changes-people");
    this.rangeControl = kit.segmented(this.bar.end, { label: t("Range"), value: this.range, onChange: id => this.setRange(id),
      options: [{ id: "since", label: t("Since last look") }, { id: "week", label: t("Last 7 days") }, { id: "all", label: t("All") }] });
    this.contentControl = kit.segmented(this.bar.end, { label: t("Content"), value: this.display.props ? "props" : "text", onChange: id => this.setDisplay({ props: id === "props" }),
      options: [{ id: "text", label: t("Body text") }, { id: "props", label: t("With properties") }] });
    this.layoutControl = kit.segmented(this.bar.end, { label: t("Diff layout"), iconsOnly: true, value: this.display.split ? "split" : "unified", onChange: id => this.setDisplay({ split: id === "split" }),
      options: [{ id: "unified", icon: "rows-2", label: t("Unified") }, { id: "split", icon: "columns-2", label: t("Side by side") }] });
    this.layoutControl.el.dataset.fold = "1"; this.contentControl.el.dataset.fold = "2"; this.rangeControl.el.dataset.fold = "3";
    this.highlightButton = kit.button(this.bar.end, { label: t("Highlight in the note"), icon: "highlighter", variant: "primary", onClick: () => { void this.highlight(); } });
    this.highlightButton.dataset.action = "highlight";
    const body = kit.el(root, "div", "orbit-changes-body");
    this.rail = kit.el(body, "nav", "orbit-changes-rail");
    this.rail.setAttribute("aria-label", t("History of changes"));
    this.rail.addEventListener("keydown", event => this.railKey(event));
    this.pane = kit.el(body, "section", "orbit-changes-diff");
    this.pane.setAttribute("aria-label", t("Changes"));
    this.railSurface = loadSurface(this.rail, { skeleton: { shape: "rows", count: CHANGES_RAIL_SKELETON_ROWS, avatar: true }, label: t("History of changes"),
      render: host => this.renderRail(host), renderEmpty: host => kit.empty(host, { icon: "git-compare", text: t("No changes to this note yet.") }),
      retry: () => { void this.historyLoad?.retry(); } });
    const timers = { setTimer: (run, ms) => win.setTimeout(run, ms), clearTimer: handle => win.clearTimeout(handle) };
    this.historyLoad = createLoadState({ ...timers, isEmpty: value => !value?.all?.length, onChange: snapshot => this.historyChanged(snapshot) });
    this.diffSurface = loadSurface(this.pane, { skeleton: { shape: "text", count: CHANGES_DIFF_SKELETON_LINES }, label: t("Changes"),
      render: (host, model) => this.renderDiff({ host, model, top: true }), renderEmpty: host => this.renderPaneEmpty(host),
      retry: () => { void this.diffLoad?.retry(); } });
    this.diffLoad = createLoadState({ ...timers, isEmpty: value => !value, onChange: snapshot => this.diffSurface?.update(snapshot) });
    this.observer = new win.IntersectionObserver(entries => this.reveal(entries), { root: this.pane, rootMargin: `${CHANGES_LAZY_MARGIN_PX}px 0px` });
    this.resizer = new win.ResizeObserver(() => this.onResize());
    this.resizer.observe(root);
    this.registerEvent(this.app.vault.on("rename", (file, old) => {
      const next = renamedPath(this.path, file?.path, old);
      if (!next || next === this.path) return;
      this.path = next; this.retitle(); this.app.workspace.requestSaveLayout?.();
      if (!this.all) void this.read();
    }));
    const followMoved = () => {
      if (this.closed || !this.path) return;
      const moved = followPath(this.app, this.path);
      if (moved && moved !== this.path) {
        this.path = moved; this.retitle(); this.app.workspace.requestSaveLayout?.();
        void this.read({ keep: true });
      }
    };
    this.registerEvent(this.app.workspace.on("orbit-moves:changed", followMoved));
    this.registerEvent(this.app.workspace.on("orbit-comments:changed", () => this.queueComments()));
    this.registerEvent(this.app.workspace.on("orbit-identity:loaded", followMoved));
    if (!this.source) {
      try { this.stopBus = require("../runtime/change-bus").changeBus(this.app).subscribe(["git.head"], detail => this.headChanged(detail)); }
      catch (error) { this.stopBus = null; report(this.app, "info", "changes.bus-unavailable", { data: { error: error?.name || "Error" } }); }
    }
    this.renderTitle();
  }
  async onClose() {
    this.closed = true;
    clearTimeout(this.headTimer); this.headTimer = null;
    clearTimeout(this.commentsTimer); this.commentsTimer = null; this.versionComments = null; this.blobVersions = null;
    for (const stop of [this.stopHead, this.stopBus]) { try { stop?.(); } catch (error) { report(this.app, "info", "changes.stop-failed", { data: { error: error?.name || "Error" } }); } }
    this.stopHead = null; this.stopBus = null;
    this.historyLoad?.destroy(); this.diffLoad?.destroy();
    this.railSurface?.destroy(); this.diffSurface?.destroy();
    this.observer?.disconnect(); this.resizer?.disconnect(); this.more?.disconnect(); this.more = null;
    try { this.git?.dispose(); } catch (error) { report(this.app, "info", "changes.dispose-failed", { data: { error: error?.name || "Error" } }); }
    try { this.session?.dispose?.(); } catch (error) { report(this.app, "info", "changes.dispose-failed", { data: { error: error?.name || "Error" } }); }
    this.git = null; this.session = null; this.notesEl = null; this.model = null; this.texts.clear(); this.textCacheBytes = 0; this.facts.clear(); this.factsPending.clear(); this.lazy = new Map();
    this.contentEl.replaceChildren();
  }
  onResize() {
    if (this.closed || !this.layoutControl) return;
    const width = this.contentEl.clientWidth;
    if (!width || width >= CHANGES_SPLIT_MIN_WIDTH_PX === this.wide) return;
    this.wide = width >= CHANGES_SPLIT_MIN_WIDTH_PX; this.layoutControl.el.hidden = !this.wide; this.bar.fit();
    if (this.model && this.display.split) this.renderDiff();
  }
  get split() { return this.display.split && this.wide === true; }
  glyph(name) {
    const holder = this.contentEl.ownerDocument.createElement("span");
    try { setIcon(holder, name); } catch {}
    const glyph = holder.querySelector("svg") || holder;
    glyph.setAttribute("aria-hidden", "true");
    return glyph;
  }
  async reader() {
    if (this.git) return this.git;
    const root = this.app.vault.adapter?.getBasePath?.();
    if (typeof root !== "string" || !root) throw new Error(t("Changes need a desktop vault that is a Git repository."));
    const git = new GitHistory({ root, gitPath: await gitBinary(this.app) });
    if (this.closed || this.git) { git.dispose(); if (this.git) return this.git; throw new Error(t("This change is unavailable.")); }
    this.git = git;
    try { this.stopHead = watchHead({ root, onChange: () => this.queueHeadCheck() }); } catch { this.stopHead = null; }
    return git;
  }
  async sourceSession() {
    if (this.session) return this.session;
    const session = await this.source.open(this.app, { onChange: () => this.sourceChanged() });
    if (this.closed || this.session) {
      try { session?.dispose?.(); } catch (error) { report(this.app, "info", "changes.dispose-failed", { data: { error: error?.name || "Error" } }); }
      if (this.session) return this.session;
      throw new Error(t("This change is unavailable."));
    }
    return (this.session = session);
  }
  sourceChanged() {
    if (this.closed || !this.all) return;
    clearTimeout(this.headTimer);
    this.headTimer = setTimeout(() => { this.headTimer = null; void this.read({ keep: true }); }, CHANGES_HEAD_SETTLE_MS);
  }
  async textReader() {
    if (this.source) { const session = await this.sourceSession(); return changes => session.texts(changes); }
    const git = await this.reader();
    return changes => startupTurn(this.app, () => readTexts(git, changes));
  }
  async changeReader() {
    if (this.source) { const session = await this.sourceSession(); return change => session.read(change); }
    const git = await this.reader();
    return change => startupTurn(this.app, () => readChange(this.app, change, { git }));
  }
  failedText() { return this.source?.failed?.() || t("Git could not read this note's history."); }
  queueHeadCheck() {
    if (this.closed) return;
    clearTimeout(this.headTimer);
    this.headTimer = setTimeout(() => { this.headTimer = null; void this.headMoved(); }, CHANGES_HEAD_SETTLE_MS);
  }
  noteNames() {
    return new Set([this.path, ...(this.all || []).flatMap(change => [change.path, change.oldPath])].filter(path => typeof path === "string" && path));
  }
  headChanged(detail) {
    if (this.closed || !SHA.test(this.head) || !SHA.test(detail?.after || "") || detail.after === this.head) return;
    if (detail.before !== this.head) { this.queueHeadCheck(); return; }
    const names = this.noteNames();
    const touched = ["added", "modified", "deleted"].some(field => Array.isArray(detail[field]) && detail[field].some(path => names.has(path)));
    if (touched) void this.read({ keep: true });
    else this.head = detail.after;
  }
  async headMoved() {
    if (this.closed || !this.git || !SHA.test(this.head)) return;
    try {
      const head = await this.git.head();
      if (!head || head === this.head || this.closed) return;
      const from = this.head, names = [...this.noteNames()];
      const touched = await startupTurn(this.app, () => this.git.diff(from, head, names));
      if (this.closed || this.head !== from) return;
      if (touched.length) await this.read({ keep: true });
      else this.head = head;
    } catch (error) { report(this.app, "info", "changes.head-check-failed", { data: { error: error?.name || "Error" } }); }
  }
  read({ fresh = false, keep = false } = {}) {
    const resolved = this.path ? followPath(this.app, this.path) : "";
    if (resolved && resolved !== this.path) {
      this.path = resolved;
      this.retitle();
      this.app.workspace?.requestSaveLayout?.();
    }
    if (fresh) {
      this.filter.clear(); this.selected = []; this.anchor = ""; this.facts.clear(); this.factsPending.clear(); this.all = null; this.model = null;
      this.appliedHistory = null; this.drawn = 0;
    }
    if (!this.historyLoad || !this.path) return Promise.resolve(null);
    const path = this.path, quiet = keep && Boolean(this.all), limit = keep && this.historyLimit > NOTE_CHANGES_LIMIT ? this.historyLimit : NOTE_CHANGES_LIMIT;
    const history = this.historyLoad.request(({ signal }) => this.loadHistory({ path, limit, keep, signal }), { quiet });
    if (!this.model) this.diffLoad.request(async ({ signal }) => { await history; return signal.aborted ? null : this.model; });
    return history;
  }
  async loadHistory({ path, limit, keep, signal }) {
    const started = Date.now();
    try {
      if (this.source) {
        const session = await this.sourceSession();
        const found = await session.history(path, { limit, signal });
        if (!signal.aborted) report(this.app, "perf", "changes.read", { ms: Date.now() - started, data: { changes: found.changes.length, limit } });
        return { path, all: found.changes, full: Boolean(found.full), limit, head: String(found.revision || ""), keep, state: found.state ?? null, notes: Array.isArray(found.notes) ? found.notes : [] };
      }
      const git = await this.reader();
      const [found, head] = await Promise.all([readHistory(this.app, path, { limit, git }), git.head()]);
      if (!signal.aborted) report(this.app, "perf", "changes.read", { ms: Date.now() - started, data: { changes: found.changes.length, limit } });
      return { path, all: found.changes, full: found.full, limit, head: head || "", keep };
    } catch (error) {
      if (signal.aborted) throw error;
      report(this.app, "warn", "changes.read-failed", { data: { error: error?.name || "Error" } });
      throw shownError(error, this.failedText());
    }
  }
  historyChanged(snapshot) {
    if (!this.closed && (snapshot.phase === "ready" || snapshot.phase === "empty") && snapshot.value) this.applyHistory(snapshot.value);
    this.railSurface?.update(snapshot);
  }
  applyHistory(value) {
    if (value === this.appliedHistory || value.path !== this.path) return;
    this.appliedHistory = value; this.historyState = value.state ?? null; this.historyNotes = value.notes || [];
    let all = value.all;
    const wanted = this.wanted, same = change => change.head === wanted?.head;
    this.wanted = null;
    let pick = wanted ? all.find(change => same(change) && change.base === wanted.base) || all.find(same) : null;
    let run = null;
    if (wanted && pick && pick.base !== wanted.base) {
      const byHead = new Map(all.filter(change => !change.extra).map(change => [change.head, change]));
      const heads = new Set((Array.isArray(wanted.heads) ? wanted.heads : []).filter(head => typeof head === "string" && SHA.test(head)));
      const covered = () => heads.size > 1 && [...heads].every(head => run.some(change => change.head === head));
      run = [pick];
      for (let next = byHead.get(pick.base); next && !run.includes(next) && !covered(); next = byHead.get(next.base)) { run.push(next); if (next.base === wanted.base) break; }
      if (run.at(-1).base !== wanted.base && !covered()) {
        const real = all.filter(change => !change.extra), from = real.indexOf(pick), first = real.findIndex(change => change.base === wanted.base);
        const to = first >= 0 ? first + 1 : real.findIndex(change => change.head === wanted.base);
        run = from >= 0 && to > from ? real.slice(from, to) : null;
      }
    }
    if (wanted && !pick) { pick = { ...wanted, oldPath: wanted.oldPath ?? wanted.path, firstAt: wanted.firstAt || wanted.at, extra: true }; all = [...all, pick].sort((a, b) => timeOf(b.at) - timeOf(a.at)); }
    const unchanged = value.keep && !pick && this.all && value.head === this.head && all.map(keyOf).join("\n") === this.all.map(keyOf).join("\n");
    this.full = value.full; this.historyLimit = value.limit;
    if (!unchanged) {
      const before = this.selectionKey();
      this.all = all; this.head = value.head;
      const actor = actorOf(this.app);
      this.unseen = all.filter(change => this.isUnseen(change, actor));
      const oldest = this.unseen.at(-1), newest = all.find(change => !change.extra);
      this.sinceChange = oldest && newest ? { path: newest.path, oldPath: oldest.oldPath ?? oldest.path, base: oldest.base, head: SHA.test(this.head) ? this.head : newest.head, editor: "", at: newest.at, firstAt: oldest.firstAt || oldest.at } : null;
      this.sinceSteps = oldest ? all.filter(change => !change.extra && timeOf(change.at) >= timeOf(oldest.at)) : [];
      const keys = new Set(all.map(keyOf)), valid = key => (key === "since" ? Boolean(this.sinceChange) : keys.has(key));
      if (pick) { this.range = "all"; this.selected = (run || [pick]).map(keyOf); this.anchor = this.selected[0]; }
      else if (!value.keep || !this.selected.length || !this.selected.every(valid)) {
        const other = all.find(change => change.editor !== actor) || all[0];
        this.range = this.sinceChange ? "since" : "all";
        this.selected = this.sinceChange ? ["since"] : other ? [keyOf(other)] : [];
        this.anchor = this.selected[0] || "";
      }
      this.renderTitle(); this.renderPeople();
      if (!value.keep || before !== this.selectionKey() || !this.model) this.renderSelection();
      this.queueComments();
    }
    if (value.full && value.limit < VIEW_HISTORY_LIMIT) void Promise.resolve().then(() => this.extendHistory(value));
  }
  extendHistory(value) {
    if (this.closed || this.appliedHistory !== value || value.path !== this.path) return null;
    const path = this.path;
    return this.historyLoad.request(({ signal }) => this.loadHistory({ path, limit: VIEW_HISTORY_LIMIT, keep: true, signal }), { quiet: true });
  }
  selectionKey() {
    const chosen = this.selection();
    return chosen ? `${keyOf(chosen.change)}\n${chosen.steps.map(keyOf).join("\n")}` : "";
  }
  isUnseen(change, actor = actorOf(this.app)) { return !change.extra && (change.editor || "") !== actor && timeOf(change.at) > this.since; }
  renderTitle() {
    if (!this.heading) return;
    this.heading.textContent = t("Changes to {name}", { name: titleOf(this.path) }); this.heading.title = this.path;
  }
  retitle() { this.leaf.updateHeader?.(); this.titleEl?.setText?.(this.getDisplayText()); this.renderTitle(); }
  nodesOf() {
    const cut = this.range === "since" ? this.since : this.range === "week" ? Date.now() - 7 * DAY_MS : -Infinity;
    return (this.all || []).filter(change => timeOf(change.at) > cut);
  }
  setRange(id) {
    if (id === this.range || !this.all) return;
    this.range = id;
    const nodes = this.nodesOf(), keys = new Set(nodes.map(keyOf));
    const kept = this.selected.length > 0 && this.selected.every(key => (key === "since" ? Boolean(this.sinceChange) : keys.has(key)));
    if (!kept) { this.selected = this.sinceChange ? ["since"] : nodes[0] ? [keyOf(nodes[0])] : []; this.anchor = this.selected[0] || ""; }
    this.drawn = 0;
    this.renderRail();
    if (!kept) this.renderSelection();
  }
  setDisplay(patch) {
    this.display = { ...this.display, ...patch };
    try { this.app.saveLocalStorage?.(DISPLAY_KEY, this.display); } catch (error) { report(this.app, "info", "changes.display-save-failed", { data: { error: error?.name || "Error" } }); }
    if (this.model) this.renderDiff();
  }
  renderPeople() {
    const editors = [...new Set((this.all || []).map(change => change.editor || ""))];
    for (const login of [...this.filter]) if (!editors.includes(login)) this.filter.delete(login);
    this.peopleFilter.update(editors.map(this.peopleIds));
    this.peopleFilter.set([...this.filter].map(this.peopleIds));
    this.people.hidden = editors.length < 2 || !this.lanes.title();
    this.bar.fit();
  }
  dimmed(key, editor) { return this.filter.size > 0 && key !== "since" && !this.filter.has(editor); }
  applyFilter() {
    for (const row of this.rail.querySelectorAll(".orbit-changes-node-row")) row.classList.toggle("is-dimmed", this.dimmed(row.dataset.key, row.dataset.editor));
    for (const node of this.graph?.querySelectorAll(".orbit-changes-node") || []) node.classList.toggle("is-dimmed", this.dimmed(node.dataset.key, node.dataset.editor));
    if (this.model) this.renderDiff();
  }
  renderRail(host = this.railSurface?.content) {
    if (!host || !this.all || this.closed) return;
    const all = this.all, now = Date.now();
    this.rangeControl.setCount("since", all.filter(change => timeOf(change.at) > this.since).length);
    this.rangeControl.setCount("week", all.filter(change => timeOf(change.at) > now - 7 * DAY_MS).length);
    this.rangeControl.setCount("all", all.length);
    this.rangeControl.set(this.range);
    this.bar.fit();
    this.changes = this.nodesOf(); this.offset = this.sinceChange ? 1 : 0;
    if (!this.changes.length && !this.offset) {
      this.more?.disconnect(); this.more = null; this.nodesEl = null; this.graph = null; this.drawn = 0;
      host.replaceChildren();
      const text = !all.length ? t("No changes to this note yet.") : t(this.range === "since" ? "Nothing changed since you last looked." : "Nothing changed in the last 7 days.");
      kit.empty(host, { icon: "git-compare", text, ...(all.length ? { action: { label: t("Show all changes"), variant: "quiet", size: "small", onClick: () => this.setRange("all") } } : {}) });
      return;
    }
    if (!this.nodesEl || this.nodesEl.parentNode !== host) {
      host.replaceChildren();
      this.more?.disconnect();
      this.nodesEl = kit.rows(host, { cols: "20px minmax(0, 1fr) auto auto" });
      this.nodesEl.classList.add("orbit-changes-nodes");
      this.nodesEl.setAttribute("role", "listbox"); this.nodesEl.setAttribute("aria-multiselectable", "true"); this.nodesEl.setAttribute("aria-label", t("History of changes"));
      this.graph = svg(this.nodesEl, "svg", { width: CHANGES_GRAPH_PAD_PX * 2, height: CHANGES_RAIL_ROW_PX, "aria-hidden": "true" }, "orbit-changes-graph");
      this.more = sentinel(host, { root: this.rail, more: () => this.drawMore(), label: left => t("Show {count} older changes", { count: left }) });
    }
    this.layout = laneLayout(this.changes);
    const width = CHANGES_GRAPH_PAD_PX * 2 + (this.layout.lanes - 1) * CHANGES_LANE_GAP_PX;
    this.nodesEl.style.setProperty("--orbit-changes-graph", `${width}px`);
    this.graph.setAttribute("width", String(width));
    this.syncRows(Math.max(this.drawn, nextCount(0, this.changes.length)));
    this.renderNotes(host);
  }
  renderNotes(host) {
    if (!this.historyNotes.length) { this.notesEl?.remove(); this.notesEl = null; return; }
    if (!this.notesEl || this.notesEl.parentNode !== host) this.notesEl = kit.el(host, "div", "orbit-changes-notes");
    else host.appendChild(this.notesEl);
    this.notesEl.replaceChildren();
    for (const note of this.historyNotes) kit.el(this.notesEl, "p", "orbit-ui-meta orbit-changes-note", String(note));
  }
  drawMore() {
    if (!this.nodesEl || this.closed) return;
    this.syncRows(nextCount(this.drawn, this.changes.length));
  }
  syncRows(count) {
    const total = this.changes.length, drawn = Math.min(total, count);
    const keys = [...(this.offset ? ["since"] : []), ...this.changes.slice(0, drawn).map(keyOf)];
    const existing = new Map();
    for (const row of this.nodesEl.querySelectorAll(".orbit-changes-node-row")) existing.set(row.dataset.key, row);
    let previous = this.graph;
    keys.forEach((key, position) => {
      const index = this.offset ? position - 1 : position;
      let row = existing.get(key);
      if (row) { existing.delete(key); this.fillNode(row, index); }
      else row = this.renderNode(index);
      if (previous.nextSibling !== row) this.nodesEl.insertBefore(row, previous.nextSibling);
      previous = row;
    });
    for (const row of existing.values()) row.remove();
    this.drawn = drawn;
    this.markSelection();
    this.drawGraph();
    this.more?.update(total - drawn);
    const missing = this.changes.slice(0, drawn).filter(change => !this.facts.has(keyOf(change)));
    if (this.offset && !this.facts.has(keyOf(this.sinceChange))) missing.push(this.sinceChange);
    void this.loadFacts(missing);
  }
  renderNode(index) {
    const since = index < 0, key = since ? "since" : keyOf(this.changes[index]);
    const row = kit.row(this.nodesEl, { selected: this.selected.includes(key), onOpen: event => this.pick(key, Boolean(event?.shiftKey)) });
    row.classList.add("orbit-changes-node-row"); row.removeAttribute("aria-current");
    row.setAttribute("role", "option");
    this.fillNode(row, index);
    return row;
  }
  nodeSignature(index) {
    const lanes = this.lanes, since = index < 0, change = since ? this.sinceChange : this.changes[index], facts = this.facts.get(keyOf(change));
    const shown = facts ? [facts.added, facts.removed, summaryText(facts.summary)] : [];
    if (since) return JSON.stringify(["since", keyOf(change), ...shown, this.unseen.map(item => [item.editor || "", lanes.name(item.editor || "")])]);
    return JSON.stringify([keyOf(change), ...shown, lanes.name(change.editor || ""), kit.relativeTime(timeOf(change.at)), this.versionComments?.get(keyOf(change))?.length || 0, language()]);
  }
  queueComments() {
    if (this.closed) return;
    clearTimeout(this.commentsTimer);
    this.commentsTimer = setTimeout(() => { this.commentsTimer = null; void this.loadComments(); }, VERSION_COMMENTS_WAIT_MS);
  }
  async loadComments() {
    const path = this.path, comments = this.source ? null : identityApi(this.app)?.comments;
    let threads = [];
    if (path && typeof this.source?.threads === "function") { try { threads = await this.source.threads(this.app, path); } catch { threads = []; } }
    else if (path && typeof comments?.pathThreads === "function") { try { threads = await comments.pathThreads(path); } catch { threads = []; } }
    if (this.closed || path !== this.path) return;
    const ordered = (this.all || []).filter(change => !change.extra).sort((a, b) => timeOf(a.at) - timeOf(b.at)), byKey = new Map();
    const recorded = threads.some(thread => (thread.comments || []).some(comment => comment.origin?.recorded && comment.origin.version?.blob));
    const versions = recorded ? await this.versionBlobs(ordered) : null;
    if (this.closed || path !== this.path) return;
    for (const thread of threads) for (const comment of thread.comments || []) {
      const at = Date.parse(comment.origin?.at || comment.createdAt || "");
      if (!Number.isFinite(at) || comment.deleted) continue;
      const blob = comment.origin?.recorded ? comment.origin.version?.blob || "" : "";
      let owner = null;
      if (blob && versions) owner = versions.get(blob) || ordered.find(change => timeOf(change.at) >= at) || null;
      else for (const change of ordered) { if (timeOf(change.at) <= at) owner = change; else break; }
      if (!owner) continue;
      const key = keyOf(owner);
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push({ thread, comment });
    }
    const signature = JSON.stringify([...byKey].map(([key, list]) => [key, list.map(item => [item.comment.id, item.comment.body, item.comment.agent?.model || ""])]));
    if (signature === this.commentsSignature) return;
    this.commentsSignature = signature; this.versionComments = byKey;
    if (this.nodesEl) this.syncRows(this.drawn);
    if (this.model) this.renderDiff();
  }
  async versionBlobs(ordered) {
    const key = ordered.map(change => `${change.head}:${change.path}`).join("\n");
    if (this.blobVersions?.key === key) return this.blobVersions.map;
    if (this.source) {
      let mapped = null;
      try { const session = await this.sourceSession(); mapped = typeof session.versions === "function" ? await session.versions(ordered) : null; } catch { mapped = null; }
      if (mapped instanceof Map) this.blobVersions = { key, map: mapped };
      return mapped instanceof Map ? mapped : null;
    }
    let found = null;
    try {
      const git = await this.reader(), specs = ordered.filter(change => SHA.test(change.head) && change.path).map(change => [`${change.head}:${change.path}`, change]);
      const results = await git.blobs(specs.map(([spec]) => spec), { check: true });
      found = new Map();
      for (const [spec, change] of specs) { const id = results.get(spec)?.id; if (id && !found.has(id)) found.set(id, change); }
    } catch { found = null; }
    if (found) this.blobVersions = { key, map: found };
    return found;
  }
  versionNotes(host) {
    const key = this.selected.length === 1 ? this.selected[0] : "", list = key ? this.versionComments?.get(key) || [] : [];
    if (!list.length) return;
    const box = kit.el(host, "section", "orbit-changes-comments");
    box.setAttribute("aria-label", t("Comments written on this version"));
    kit.el(box, "h4", "orbit-changes-comments-title", t("Comments written on this version ({count})", { count: list.length }));
    for (const { thread, comment } of list) {
      const item = kit.el(box, "article", "orbit-changes-comment"), head = kit.el(item, "div", "orbit-changes-comment-head");
      this.lanes.author(head, comment);
      kit.el(head, "span", "orbit-changes-comment-time", kit.relativeTime(Date.parse(comment.createdAt))).title = exactTime(comment.createdAt);
      const body = String(comment.body || "");
      kit.el(item, "p", "orbit-changes-comment-body", body.length > VERSION_COMMENT_TEXT ? `${body.slice(0, VERSION_COMMENT_TEXT)}…` : body);
      const quote = String(comment.origin?.quote || "");
      if (quote) kit.el(item, "blockquote", "orbit-changes-comment-quote", quote.length > VERSION_COMMENT_QUOTE ? `${quote.slice(0, VERSION_COMMENT_QUOTE)}…` : quote);
      const open = kit.button(item, { label: t("Open the thread"), icon: "message-square", variant: "link", size: "small", onClick: () => {
        const api = this.app.plugins?.plugins?.["orbit-comments"]?.api, unavailable = error => new Notice(shownError(error, t("This change is unavailable.")));
        if (typeof this.source?.reveal === "function") void Promise.resolve(this.source.reveal(this.app, { topicId: thread.id, commentId: comment.id })).catch(unavailable);
        else if (typeof api?.reveal === "function") void Promise.resolve(api.reveal({ topicId: thread.id, commentId: comment.id })).catch(unavailable);
      } });
      open.dataset.action = "open-thread";
    }
  }
  fillNode(row, index) {
    const lanes = this.lanes, since = index < 0, change = since ? this.sinceChange : this.changes[index];
    const key = since ? "since" : keyOf(change), editor = since ? "" : change.editor || "", facts = this.facts.get(keyOf(change));
    Object.assign(row.dataset, { key, change: since ? "since" : change.head, editor, lane: String(since ? 0 : this.layout.lane[index]) });
    if (!since) { row.classList.toggle("is-unseen", this.isUnseen(change)); row.classList.toggle("is-dimmed", this.dimmed(key, editor)); }
    const signature = this.nodeSignature(index);
    if (this.rowSignatures.get(row) === signature) return row;
    this.rowSignatures.set(row, signature);
    row.replaceChildren();
    const lead = kit.cell(row, "mod-icon");
    if (since) {
      kit.el(lead, "span", "orbit-changes-since-icon").appendChild(this.glyph("history"));
      kit.cell(row, "mod-title", t("Since you last looked"));
      kit.cell(row, "mod-meta");
      stats(kit.cell(row, "mod-num"), facts);
      const detail = kit.cell(row, "mod-detail"), editors = [...new Set(this.unseen.map(item => item.editor || ""))];
      kit.avatarStack(detail, editors, { renderPerson: (parent, login) => lanes.render(parent, login, {}) });
      kit.el(detail, "span", "orbit-changes-detail-text", `${t("{count} changes", { count: this.unseen.length })} · ${editors.map(login => lanes.name(login)).join(separator())}`);
      return row;
    }
    lanes.render(lead, editor, {});
    kit.cell(row, "mod-title", lanes.name(editor));
    kit.cell(row, "mod-meta", kit.relativeTime(timeOf(change.at))).title = exactTime(change.at);
    stats(kit.cell(row, "mod-num"), facts);
    const detail = kit.cell(row, "mod-detail", facts ? summaryText(facts.summary) : "");
    detail.title = detail.textContent;
    const notes = this.versionComments?.get(key)?.length || 0;
    if (notes) {
      const mark = kit.el(detail, "span", "orbit-changes-comment-mark"), label = t("{count} comments were written on this version", { count: notes });
      mark.appendChild(this.glyph("message-square")); kit.el(mark, "span", "", String(notes));
      mark.setAttribute("role", "img"); mark.setAttribute("aria-label", label); mark.title = label;
      detail.prepend(mark);
    }
    return row;
  }
  drawGraph() {
    if (!this.graph || !this.layout) return;
    const { lane, edges } = this.layout, offset = this.offset, graph = this.graph, width = Number(graph.getAttribute("width")), height = (this.drawn + offset) * CHANGES_RAIL_ROW_PX;
    const x = index => CHANGES_GRAPH_PAD_PX + (index < 0 ? 0 : lane[index]) * CHANGES_LANE_GAP_PX, y = index => (index < 0 ? 0 : index + offset) * CHANGES_RAIL_ROW_PX + CHANGES_RAIL_ROW_PX / 2;
    const hueOf = typeof this.lanes.hue === "function" ? this.lanes.hue : personColor;
    const tint = (node, login) => { if (login) node.style.setProperty("--orbit-person-hue", String(hueOf(login))); else node.classList.add("is-unknown"); return node; };
    graph.replaceChildren(); graph.setAttribute("height", String(height)); graph.setAttribute("viewBox", `0 0 ${width} ${height}`);
    for (const edge of edges) {
      if (edge.to >= this.drawn || (edge.to < 0 && !offset)) continue;
      const y1 = edge.from < this.drawn ? y(edge.from) : height + CHANGES_RAIL_ROW_PX, branch = edge.branch >= 0;
      const path = svg(graph, "path", { d: edgePath(x(edge.from), y1, x(edge.to), y(edge.to), branch && edge.to === edge.branch) }, `orbit-changes-edge${branch ? " is-branch" : ""}`);
      if (branch) tint(path, this.changes[edge.branch].editor || "");
    }
    const node = (index, key, editor, state) => {
      const group = svg(graph, "g", { transform: `translate(${x(index)} ${y(index)})` }, `orbit-changes-node ${state}`);
      if (index >= 0) tint(group, editor);
      Object.assign(group.dataset, { key, editor });
      group.classList.toggle("is-selected", this.selected.includes(key)); group.classList.toggle("is-dimmed", this.dimmed(key, editor));
      svg(group, "circle", { r: 8.5 }, "orbit-changes-halo");
      if (index < 0) svg(group, "rect", { x: -4.5, y: -4.5, width: 9, height: 9, rx: 1.5, transform: "rotate(45)" }, "orbit-changes-mark");
      else svg(group, "circle", { r: 4.5 }, "orbit-changes-mark");
    };
    if (offset) node(-1, "since", "", "is-since");
    for (let index = 0; index < this.drawn; index++) { const change = this.changes[index]; node(index, keyOf(change), change.editor || "", this.isUnseen(change) ? "is-unseen" : "is-seen"); }
  }
  rowOf(key) { return [...this.rail.querySelectorAll(".orbit-changes-node-row")].find(row => row.dataset.key === key) || null; }
  async loadFacts(list) {
    const wanted = uniqueChanges(list).filter(change => !this.facts.has(keyOf(change)) && !this.factsPending.has(keyOf(change)));
    if (!wanted.length || this.closed) return;
    for (const change of wanted) this.factsPending.add(keyOf(change));
    let texts;
    try {
      const read = await this.textReader();
      texts = await read(wanted);
    } catch (error) {
      for (const change of wanted) this.factsPending.delete(keyOf(change));
      report(this.app, "info", "changes.facts-failed", { data: { error: error?.name || "Error" } });
      return;
    }
    if (this.closed) return;
    await sliceWork([...texts], ([change, pair]) => {
      const key = keyOf(change), diff = lineDiff(pair.before, pair.after, { words: false, oidA: baseSpecOf(change), oidB: specOf(change.head, change.path) });
      const facts = { ...sizes(diff), summary: changeSummary(diff, change) };
      this.facts.set(key, facts); this.factsPending.delete(key);
      this.paintFacts(change);
    }, { win: this.contentEl.ownerDocument.defaultView });
    for (const change of wanted) this.factsPending.delete(keyOf(change));
  }
  paintFacts(change) {
    if (this.closed || !this.nodesEl) return;
    const key = keyOf(change);
    if (this.sinceChange && key === keyOf(this.sinceChange)) { const since = this.rowOf("since"); if (since) this.fillNode(since, -1); }
    const index = this.changes.findIndex(item => keyOf(item) === key), row = index >= 0 ? this.rowOf(key) : null;
    if (row) this.fillNode(row, index);
  }
  pick(key, extend = false) {
    const order = [...this.rail.querySelectorAll(".orbit-changes-node-row")].map(row => row.dataset.key).filter(item => item !== "since");
    if (extend && key !== "since" && this.anchor) this.selected = rangeKeys(order, this.anchor === "since" ? order[0] : this.anchor, key, true);
    else { this.selected = [key]; this.anchor = key; }
    this.markSelection(key);
    this.renderSelection();
  }
  markSelection(focus = this.anchor) {
    const rows = [...this.rail.querySelectorAll(".orbit-changes-node-row")];
    const stop = rows.find(row => row.dataset.key === focus) || rows.find(row => this.selected.includes(row.dataset.key)) || rows[0] || null;
    for (const row of rows) {
      const on = this.selected.includes(row.dataset.key);
      row.classList.toggle("is-selected", on); row.setAttribute("aria-selected", String(on)); row.tabIndex = row === stop ? 0 : -1;
    }
    for (const node of this.graph?.querySelectorAll(".orbit-changes-node") || []) node.classList.toggle("is-selected", this.selected.includes(node.dataset.key));
  }
  railKey(event) {
    const rows = [...this.rail.querySelectorAll(".orbit-changes-node-row")], at = rows.indexOf(event.target.closest?.(".orbit-changes-node-row"));
    if (at < 0 || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = rows[event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))];
    next.focus();
    this.pick(next.dataset.key, event.shiftKey);
  }
  selection() {
    if (this.selected[0] === "since") return this.sinceChange ? { since: true, steps: this.sinceSteps, change: this.sinceChange } : null;
    const steps = (this.all || []).filter(change => this.selected.includes(keyOf(change)));
    return steps.length ? { since: false, steps, change: steps.length === 1 ? steps[0] : netChange(steps) } : null;
  }
  renderSelection() {
    if (!this.diffLoad) return Promise.resolve(null);
    const chosen = this.selection();
    if (!chosen) { this.model = null; return this.diffLoad.request(async () => null, { keepValue: false }); }
    return this.diffLoad.request(({ signal, progress }) => this.loadModel(chosen, { signal, progress }));
  }
  keepText(key, pair) {
    const bytes = textBytes(pair);
    if (this.texts.has(key)) { this.textCacheBytes -= this.texts.get(key).bytes; this.texts.delete(key); }
    if (bytes > CHANGES_TEXT_CACHE_BYTES) return;
    this.texts.set(key, { before: pair.before, after: pair.after, bytes });
    this.textCacheBytes += bytes;
    for (const [oldest, entry] of this.texts) {
      if (this.textCacheBytes <= CHANGES_TEXT_CACHE_BYTES) break;
      this.texts.delete(oldest); this.textCacheBytes -= entry.bytes;
    }
  }
  async loadModel(chosen, { signal, progress }) {
    const started = Date.now();
    try {
      const readMany = await this.textReader(), readOne = await this.changeReader(), editors = new Set(chosen.steps.map(step => step.editor || ""));
      const needed = uniqueChanges([chosen.change, ...(editors.size > 1 ? chosen.steps : [])]), local = new Map();
      for (const change of needed) { const kept = this.texts.get(keyOf(change)); if (kept) local.set(keyOf(change), kept); }
      const missing = needed.filter(change => !local.has(keyOf(change)));
      for (let index = 0; index < missing.length; index += CHANGES_TEXT_BATCH) {
        if (signal.aborted || this.closed) return null;
        const batch = missing.slice(index, index + CHANGES_TEXT_BATCH);
        for (const [change, pair] of await readMany(batch)) { local.set(keyOf(change), pair); this.keepText(keyOf(change), pair); }
        if (missing.length > CHANGES_TEXT_BATCH) progress({ done: Math.min(index + CHANGES_TEXT_BATCH, missing.length), total: missing.length });
      }
      if (signal.aborted || this.closed) return null;
      let texts = local.get(keyOf(chosen.change));
      if (!texts) {
        const single = await readOne(chosen.change);
        texts = { before: single.before, after: single.after ?? "" };
        local.set(keyOf(chosen.change), texts); this.keepText(keyOf(chosen.change), texts);
      }
      const owners = editors.size > 1 ? await this.lineOwnersOf(chosen.steps, local, signal) : { only: [...editors][0] ?? "" };
      if (!owners || signal.aborted || this.closed) return null;
      const diff = lineDiff(texts.before, texts.after, { words: false, oidA: baseSpecOf(chosen.change), oidB: specOf(chosen.change.head, chosen.change.path) });
      report(this.app, "perf", "changes.diff", { ms: Date.now() - started, data: { lines: diff.b.length, hunks: diff.hunks.length, changes: chosen.steps.length } });
      return { chosen, diff, owners, size: sizes(diff), hunkOwnersCache: new WeakMap() };
    } catch (error) {
      if (signal.aborted) throw error;
      report(this.app, "warn", "changes.diff-failed", { data: { error: error?.name || "Error" } });
      throw shownError(error, this.failedText());
    }
  }
  async lineOwnersOf(steps, local, signal) {
    const owners = { added: new Map(), removed: new Map() };
    const ordered = [...steps].reverse().map(step => {
      const pair = local.get(keyOf(step));
      return pair && typeof pair.after === "string" ? { before: pair.before, after: pair.after, editor: step.editor || "" } : null;
    }).filter(Boolean);
    const { done } = await sliceWork(ordered, step => { lineOwners([step], owners); }, { win: this.contentEl.ownerDocument.defaultView, signal });
    return done ? owners : null;
  }
  ownersOf(h) {
    const { owners, diff, hunkOwnersCache } = this.model;
    if (owners.only !== undefined) return [owners.only];
    let cached = hunkOwnersCache?.get(h);
    if (!cached) { cached = hunkOwners(diff, h, owners); hunkOwnersCache?.set(h, cached); }
    return cached;
  }
  renderPaneEmpty(host) {
    if (!this.all || this.all.length) return;
    if (typeof this.source?.empty === "function") this.source.empty(host, this.historyState);
    else kit.empty(host, { icon: "git-compare", text: t("No changes to this note yet.") });
  }
  renderDiff({ host = this.diffSurface?.content, model = this.model, top = false } = {}) {
    if (!host || !model || this.closed) return;
    this.model = model;
    const { diff } = model, scroll = top ? 0 : this.pane.scrollTop;
    this.observer.disconnect(); this.lazy = new Map();
    host.replaceChildren(); this.pane.classList.toggle("is-split", this.split);
    this.caption(host);
    this.versionNotes(host);
    const hunks = this.filter.size ? diff.hunks.filter(h => this.ownersOf(h).some(login => this.filter.has(login))) : diff.hunks;
    let props = this.display.props;
    if (!props) {
      const endA = frontmatterEnd(diff.a), endB = frontmatterEnd(diff.b);
      if (hunks.some(h => h.a0 <= endA || h.b0 <= endB)) {
        const before = matterOf(diff.a, endA, parseYaml), after = matterOf(diff.b, endB, parseYaml);
        if (before && after) this.properties(host, propertyChanges(before, after)); else props = true;
      }
    }
    const shown = diffModel(diff, { hunks, props });
    this.old = shown.old;
    if (!diff.hunks.length) kit.empty(host, { icon: "git-compare", text: t("No difference: the text is as it was before this change.") });
    else if (!shown.segments.length) kit.empty(host, this.filter.size && !hunks.length ? this.lanes.none() : { icon: "file-text", text: t("Only properties changed; the text is the same.") });
    let rows = 0;
    for (const segment of shown.segments) {
      if (segment.type === "fold") { this.fold(host, segment); continue; }
      const box = kit.el(host, "div", "orbit-changes-block"), count = this.rowCount(segment);
      box.dataset.owners = [...new Set(segment.hunks.flatMap(h => this.ownersOf(h)))].join(" ");
      if (rows < CHANGES_EAGER_DIFF_ROWS) this.fillBlock(box, segment);
      else { box.classList.add("is-pending"); box.style.minHeight = `${count * CHANGES_DIFF_LINE_PX + CHANGES_BLOCK_HEAD_PX}px`; this.lazy.set(box, segment); this.observer.observe(box); }
      rows += count;
    }
    this.pane.scrollTop = scroll;
  }
  rowCount(segment) {
    return segment.rows.reduce((sum, row) => sum + (row.kind === "change" ? (this.split ? Math.max(row.removed.length, row.added.length) : row.removed.length + row.added.length) : 1), 0);
  }
  reveal(entries) {
    for (const entry of entries) {
      const segment = entry.isIntersecting ? this.lazy?.get(entry.target) : null;
      if (!segment) continue;
      this.lazy.delete(entry.target); this.observer.unobserve(entry.target);
      entry.target.classList.remove("is-pending"); entry.target.style.minHeight = "";
      this.fillBlock(entry.target, segment);
    }
  }
  caption(host) {
    const { chosen, size } = this.model, lanes = this.lanes, line = kit.el(host, "div", "orbit-ui-meta orbit-changes-caption");
    if (chosen.since) kit.el(line, "span", "orbit-changes-caption-title", t("Changes since you last looked"));
    else if (chosen.steps.length === 1) {
      const who = kit.el(line, "span", "orbit-ui-meta-plain orbit-changes-caption-who");
      lanes.render(who, chosen.change.editor || "", {});
      kit.el(who, "span", "orbit-changes-caption-title", lanes.name(chosen.change.editor || ""));
    } else kit.el(line, "span", "orbit-changes-caption-title", [...new Set(chosen.steps.map(step => lanes.name(step.editor || "")))].join(separator()));
    const count = chosen.since ? this.unseen.length : chosen.steps.length, first = chosen.steps.at(-1), last = chosen.steps[0];
    if (count > 1) kit.el(line, "span", "", t("{count} changes", { count }));
    const time = kit.el(line, "time", "", count > 1 && first !== last ? `${kit.relativeTime(timeOf(first.firstAt || first.at))} – ${kit.relativeTime(timeOf(last.at))}` : kit.relativeTime(timeOf(chosen.change.at)));
    time.title = count > 1 && first !== last ? `${exactTime(first.firstAt || first.at)} – ${exactTime(last.at)}` : exactTime(chosen.change.at);
    stats(line, size);
  }
  properties(host, list) {
    if (!list.length) return;
    const row = kit.el(host, "div", "orbit-changes-props");
    kit.el(row, "span", "orbit-changes-props-label", t("Properties"));
    for (const item of list) {
      const value = item.kind === "list" ? [...item.added.map(text => `+ ${text}`), ...item.removed.map(text => `− ${text}`)].join(" ")
        : item.kind === "added" ? `+ ${item.to}` : item.kind === "removed" ? `− ${item.from}` : `${item.from} → ${item.to}`;
      const chip = require("../ui/controls").chip(row, { text: item.key, tone: "gray", title: `${item.key}: ${value}` });
      chip.classList.add("orbit-changes-prop"); chip.dataset.key = item.key;
      chip.firstElementChild?.classList.add("orbit-changes-prop-key");
      kit.el(chip, "span", "orbit-changes-prop-value", value);
    }
  }
  fillBlock(box, segment) {
    const { diff } = this.model, lanes = this.lanes, head = kit.el(box, "div", "orbit-changes-context"), trail = segment.trail;
    head.appendChild(this.glyph("hash"));
    kit.el(head, "span", "orbit-changes-trail", trail.length ? `${trail.length > 2 ? "… › " : ""}${trail.slice(-2).join(" › ")}` : titleOf(this.path));
    const owners = [...new Set(segment.hunks.flatMap(h => this.ownersOf(h)))];
    if (this.model.owners.only === undefined && owners.length) kit.avatarStack(head, owners, { renderPerson: (parent, login) => lanes.render(parent, login, {}) });
    const added = new Map(), removed = new Map();
    for (const h of segment.hunks) for (const pair of hunkWords(diff, h) || []) { added.set(pair.b, pair.added); removed.set(pair.a, pair.removed); }
    for (const row of segment.rows) {
      if (row.kind === "context") { this.line(box, "context", row.a, row.b, diff.b[row.b]); continue; }
      if (!this.split) {
        for (const a of row.removed) this.line(box, "removed", a, -1, diff.a[a], removed.get(a));
        for (const b of row.added) this.line(box, "added", -1, b, diff.b[b], added.get(b));
        continue;
      }
      for (let k = 0; k < Math.max(row.removed.length, row.added.length); k++) {
        const a = row.removed[k], b = row.added[k], pair = kit.el(box, "div", "orbit-changes-pair");
        this.half(pair, a === undefined ? "empty" : "removed", a, diff.a[a], removed.get(a));
        this.half(pair, b === undefined ? "empty" : "added", b, diff.b[b], added.get(b));
      }
    }
  }
  line(parent, kind, a, b, text, ranges) {
    if (this.split) { const pair = kit.el(parent, "div", "orbit-changes-pair"); this.half(pair, "context", a, text); this.half(pair, "context", b, text); return; }
    const row = kit.el(parent, "div", `orbit-changes-line is-${kind}`);
    kit.el(row, "span", "orbit-changes-sign", kind === "added" ? "+" : kind === "removed" ? "−" : "");
    kit.el(row, "span", "orbit-changes-num", kind === "removed" ? "" : String(b + 1));
    lineText(row, text ?? "", ranges, kind === "added" ? "ins" : "del");
  }
  half(parent, kind, index, text = "", ranges = null) {
    const half = kit.el(parent, "div", `orbit-changes-half is-${kind}`);
    kit.el(half, "span", "orbit-changes-sign", kind === "added" ? "+" : kind === "removed" ? "−" : "");
    kit.el(half, "span", "orbit-changes-num", kind !== "empty" && Number.isInteger(index) && index >= 0 ? String(index + 1) : "");
    if (kind === "empty") kit.el(half, "span", "orbit-changes-text"); else lineText(half, text ?? "", ranges, kind === "added" ? "ins" : "del");
  }
  fold(host, segment) {
    const { diff } = this.model, holder = kit.el(host, "div", "orbit-changes-fold-run");
    const upper = kit.el(holder, "div", "orbit-changes-unfolded"), button = kit.el(holder, "button", "orbit-changes-fold"), lower = kit.el(holder, "div", "orbit-changes-unfolded");
    button.type = "button"; button.dataset.action = "unfold";
    button.appendChild(this.glyph("unfold-vertical"));
    const label = kit.el(button, "span", "orbit-changes-fold-label");
    let from = segment.from, to = segment.to;
    const show = (parent, start, end, before = null) => {
      const rows = parent.ownerDocument.createDocumentFragment();
      for (let j = start; j < end; j++) this.line(rows, "context", this.old[j], j, diff.b[j]);
      parent.insertBefore(rows, before);
    };
    const update = () => {
      label.textContent = t("{count} unchanged lines", { count: to - from }); button.dataset.hidden = String(to - from);
      button.setAttribute("aria-label", t("{count} unchanged lines. Show {more} more.", { count: to - from, more: Math.min(CHANGES_UNFOLD_LINES, to - from) }));
    };
    button.addEventListener("click", () => {
      if (to - from <= CHANGES_UNFOLD_LINES) { show(upper, from, to); holder.replaceChildren(...upper.childNodes, ...lower.childNodes); return; }
      if (segment.leading) { show(lower, to - CHANGES_UNFOLD_LINES, to, lower.firstChild); to -= CHANGES_UNFOLD_LINES; }
      else if (segment.trailing) { show(upper, from, from + CHANGES_UNFOLD_LINES); from += CHANGES_UNFOLD_LINES; }
      else { show(upper, from, from + CHANGES_UNFOLD_LINES / 2); show(lower, to - CHANGES_UNFOLD_LINES / 2, to, lower.firstChild); from += CHANGES_UNFOLD_LINES / 2; to -= CHANGES_UNFOLD_LINES / 2; }
      update();
    });
    update();
  }
  async highlight() {
    const chosen = this.selection();
    if (!chosen) return false;
    let ok = false;
    const read = this.source ? { read: change => this.sourceSession().then(session => session.read(change)), valid: change => this.source.valid(change) } : {};
    try { ok = await runBusy(this.highlightButton, () => revealChange(this.app, chosen.change, { path: this.path, git: this.git || null, ...read })); }
    catch (error) { report(this.app, "info", "changes.highlight-failed", { data: { error: error?.name || "Error" } }); ok = false; }
    if (!ok && !this.closed) new Notice(t("Nothing to highlight: these changes are no longer in the note, or only properties changed."));
    return ok;
  }
}

module.exports = {
  ChangesView, renamedPath,
  CHANGES_RAIL_ROW_PX, CHANGES_LANE_GAP_PX, CHANGES_GRAPH_PAD_PX, CHANGES_SPLIT_MIN_WIDTH_PX, CHANGES_DIFF_LINE_PX, CHANGES_EAGER_DIFF_ROWS,
  CHANGES_UNFOLD_LINES, CHANGES_TEXT_BATCH, CHANGES_TEXT_CACHE_BYTES, CHANGES_HEAD_SETTLE_MS,
};
