"use strict";

const { ItemView, Notice, parseYaml, setIcon } = require("obsidian");
const {
  el, cell, empty, rows: makeRows, row: makeRow, toolbar, avatarFilter, segmented,
  button, avatarStack, relativeTime,
} = require("./ui-kit");
const { renamedPath } = require("../storage/vault-paths");
const { lineDiff, hunkWords } = require("../ui/diff");
const { GitHistory, gitBinary, watchHead } = require("../node/git-history");
const { sentinel, nextCount } = require("../ui/windowed-list");
const { createLoadState } = require("../ui/load-state");
function ensureKitStyles(target, layer) {
  const rt = require("../ui/kit-styles-runtime");
  if (!rt.KIT_LAYER_SOURCES.diff.length) {
    rt.registerKitLayer("diff", [() => require("../styles/changes.css"), () => require("../styles/diff-view.css")]);
  }
  if (!rt.KIT_LAYER_SOURCES.people.length) {
    rt.registerKitLayer("people", [() => require("../styles/collab-people.css")]);
  }
  return rt.ensureKitStyles(target, layer);
}
const { loadSurface, runBusy } = require("../ui/loading");
const { sliceWork } = require("../runtime/frame");
const { t, language } = require("../runtime/i18n");
const { getCapability } = require("../runtime/capabilities");
const { personColor } = require("./person-style");

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, DISPLAY_KEY = "orbit-changes-display", DAY_MS = 86400000;
const ROW_PX = 44, LANE_GAP = 14, GRAPH_PAD = 11, SPLIT_W = 900, LINE_PX = 22, HEAD_PX = 34;
const EAGER_ROWS = 160, UNFOLD = 20, TEXT_BATCH = 16, CHANGES_TEXT_CACHE_BYTES = 16 * 1048576;
const HEAD_SETTLE = 1500, LAZY_MARGIN = 600, UNKNOWN_ED = "\u0000unknown", SVG_NS = "http://www.w3.org/2000/svg";
const PLAIN_LANES = Object.freeze({
  title: () => "",
  name: ed => ed || t("Unknown"),
  only: name => t("Only changes by {name}", { name }),
  render: (p, ed) => el(p, "span", "orbit-person orbit-changes-unknown", ed ? ed.slice(0, 2).toUpperCase() : "?"),
  author() {},
});

const sep = () => (language() === "en" ? ", " : "、");
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
const specOf = (c, p) => `${c}:${p}`;
const baseSpecOf = ch => (ch.base && (ch.oldPath ?? ch.path) ? specOf(ch.base, ch.oldPath ?? ch.path) : "EMPTY");
const textBytes = p => 2 * (String(p.before ?? "").length + String(p.after ?? "").length);
const errData = err => ({ data: { error: err?.name || "Error" } });
const changesCap = app => { try { const v = getCapability(app, "changes"); return v && typeof v === "object" ? v : null; } catch { return null; } };
const displayOf = app => { try { const v = app.loadLocalStorage?.(DISPLAY_KEY); return { props: v?.props === true, split: v?.split === true }; } catch { return { props: false, split: false }; } };

function shownError(err, fb) {
  if (err?.code === "ORBIT_LOAD_TIMEOUT") return err;
  const msg = typeof err?.message === "string" ? err.message : "";
  const known = [
    t("Changes need a desktop vault that is a Git repository."),
    t("This change is unavailable."),
    t("This note is over 1 MiB, so its changes are not shown."),
  ];
  return known.includes(msg) ? err : new Error(fb);
}
function exactTime(ms) {
  if (!ms) return "";
  try { return new Date(ms).toLocaleString(language() === "en" ? "en-US" : "zh-CN", { dateStyle: "medium", timeStyle: "short" }); }
  catch { return new Date(ms).toLocaleString(); }
}
function stats(parent, size) {
  const box = el(parent, "span", "orbit-changes-stats");
  if (size) {
    el(box, "span", "is-added", `+${size.added}`);
    el(box, "span", "is-removed", `−${size.removed}`);
  }
  return box;
}
function summaryText(s) {
  if (!s) return "";
  const map = {
    created: () => t("Created the note"),
    added: () => t("Added: {text}", { text: s.text }),
    changed: () => t("Changed to: {text}", { text: s.text }),
    removed: () => t("Removed: {text}", { text: s.text }),
    properties: () => t("Changed properties: {keys}", { keys: s.keys.join(sep()) }),
    renamed: () => t("Renamed to: {name}", { name: s.text }),
  };
  return (map[s.kind] || (() => t("No difference")))();
}
function lineText(parent, text, ranges, tag) {
  const doc = parent.ownerDocument, span = el(parent, "span", "orbit-changes-text");
  const marked = (ranges || []).reduce((sum, [f, to]) => sum + to - f, 0);
  let at = 0;
  if (marked && marked < text.trim().length) {
    for (const [f, to] of ranges) {
      if (f > at) span.append(text.slice(at, f));
      const m = doc.createElement(tag);
      m.textContent = text.slice(f, to);
      span.appendChild(m);
      at = to;
    }
  }
  if (at < text.length) span.append(text.slice(at));
  if (!text) span.append("\u200B");
  return span;
}
function matterOf(lines, end, parse) {
  if (end < 0) return {};
  try { const v = parse(lines.slice(1, end).join("\n")); return v == null ? {} : typeof v === "object" && !Array.isArray(v) ? v : null; }
  catch { return null; }
}
function edgePath(x1, y1, x2, y2, fork) {
  if (x1 === x2) return `M${x1} ${y1}V${y2}`;
  const b = Math.min(y1 - y2, ROW_PX), m = fork ? y1 - b / 2 : y2 + b / 2;
  return fork ? `M${x1} ${y1}C${x1} ${m} ${x2} ${m} ${x2} ${y1 - b}V${y2}` : `M${x1} ${y1}V${y2 + b}C${x1} ${m} ${x2} ${m} ${x2} ${y2}`;
}
function svg(parent, tag, attrs = {}, cls = "") {
  const n = parent.ownerDocument.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (cls) n.setAttribute("class", cls);
  parent.appendChild(n);
  return n;
}
function uniqueChanges(list, keyOf) {
  const seen = new Map();
  for (const c of list) if (c && !seen.has(keyOf(c))) seen.set(keyOf(c), c);
  return [...seen.values()];
}

const changesViewClass = ({
  VIEW_TYPE, NOTE_CHANGES_LIMIT, VIEW_HISTORY_LIMIT, readHistory, readTexts, readChange, afterLook, markSeen,
  revealChange, startupTurn, followPath, report, actorOf, identityApi, validChange, keyOf,
  timeOf, titleOf, frontmatterEnd, laneLayout, rangeKeys, netChange, changeSummary,
  propertyChanges, diffModel, lineOwners, hunkOwners, sizes,
}) => class ChangesView extends ItemView {
  constructor(leaf) {
    super(leaf);
    Object.assign(this, {
      path: "", since: 0, wanted: null, all: null, head: "", full: false, historyLimit: 0,
      unseen: [], sinceChange: null, sinceSteps: [], appliedHistory: null, range: "all",
      filter: new Set(), selected: [], anchor: "", display: displayOf(this.app), wide: null,
      texts: new Map(), textCacheBytes: 0, facts: new Map(), factsPending: new Set(),
      model: null, closed: false, rowSignatures: new WeakMap(), changes: [], offset: 0,
      drawn: 0, layout: null, nodesEl: null, graph: null, more: null, headTimer: null,
      stopHead: null, stopBus: null, git: null, lazy: new Map(), old: null, source: null,
      session: null, lanes: PLAIN_LANES, historyState: null, historyNotes: [], notesEl: null,
    });
  }
  getViewType() { return VIEW_TYPE; }
  getIcon() { return "git-compare"; }
  getDisplayText() { return this.path ? t("Changes to {name}", { name: titleOf(this.path) }) : t("Changes"); }
  getState() { return { path: this.path, since: this.since, ...(this.look && { look: this.look }) }; }
  getEphemeralState() {
    return { ...super.getEphemeralState?.(), orbitChanges: this.restoreHistory ?? {
      ...this.getState(), range: this.range, filter: [...this.filter], selected: [...this.selected], anchor: this.anchor,
    } };
  }
  sameHistory(saved) {
    return saved?.path === this.path && saved.since === this.since && saved.look?.actor === this.look?.actor
      && saved.look?.path === this.look?.path && saved.look?.head === this.look?.head;
  }
  setEphemeralState(state) {
    super.setEphemeralState?.(state);
    const saved = state?.orbitChanges;
    if (!this.sameHistory(saved) || !["since", "week", "all"].includes(saved.range)
      || !Array.isArray(saved.filter) || !Array.isArray(saved.selected)) return;
    this.restoreHistory = saved;
    if (this.all) {
      this.restoreSelection();
      this.renderPeople();
      this.renderRail();
      this.renderSelection();
    }
  }
  restoreSelection() {
    const saved = this.restoreHistory;
    if (!this.sameHistory(saved)) { this.restoreHistory = null; return; }
    this.range = saved.range;
    this.filter = new Set(saved.filter);
    const keys = new Set(this.nodesOf().map(keyOf));
    if (this.sinceChange) keys.add("since");
    const present = saved.selected.length && saved.selected.every(key => keys.has(key));
    if (present) {
      this.selected = [...saved.selected];
      this.anchor = this.selected.includes(saved.anchor) ? saved.anchor : this.selected[0];
    }
    if (present || !this.full || this.historyLimit >= VIEW_HISTORY_LIMIT) this.restoreHistory = null;
  }
  _setPath(next) {
    this.path = next;
    this.retitle();
    this.app.workspace?.requestSaveLayout?.();
  }
  _report(level, event, err) { report(this.app, level, event, err ? errData(err) : {}); }
  _defer(prop, ms, fn) {
    if (this.closed) return;
    clearTimeout(this[prop]);
    this[prop] = setTimeout(() => { this[prop] = null; fn(); }, ms);
  }
  _rows() { return [...this.rail.querySelectorAll(".orbit-changes-node-row")]; }
  _rowEl(key) { return this._rows().find(r => r.dataset.key === key) || null; }

  async setState(state, result) {
    const rawPath = typeof state?.path === "string" ? state.path : "", path = rawPath ? followPath(this.app, rawPath) : "";
    const fresh = path !== this.path, hasSince = Number.isSafeInteger(state?.since);
    this.path = path;
    if (hasSince) this.since = state.since;
    if (hasSince || fresh) this.look = state?.look?.actor === actorOf(this.app) && state.look.at === this.since ? state.look : null;
    this.wanted = validChange(state?.change) ? state.change : null;
    await super.setState(state, result);
    this.retitle();
    if (rawPath && path !== rawPath) this.app.workspace?.requestSaveLayout?.();
    if (path && (fresh || hasSince || this.wanted)) void this.read({ fresh });
  }
  async onOpen() {
    const { rebuildView, rebuildWhenMoved } = require("../runtime/visibility");
    rebuildWhenMoved(this);
    const root = this.contentEl, doc = root.ownerDocument, win = doc.defaultView;
    this.closed = false;
    root.replaceChildren();
    root.classList.add("orbit-changes-view");
    ensureKitStyles(doc, "diff");
    ensureKitStyles(doc, "people");
    root.style.setProperty("--orbit-changes-row", `${ROW_PX}px`);
    root.style.setProperty("--orbit-changes-line", `${LINE_PX}px`);
    this.bar = toolbar(el(root, "div", "orbit-changes-head"));
    this.heading = this.bar.title("", { className: "orbit-changes-title" });
    const cap = changesCap(this.app);
    this.source = typeof cap?.open === "function" ? cap : null;
    this.lanes = cap?.lanes || PLAIN_LANES;
    const editorOf = k => (k === UNKNOWN_ED ? "" : k);
    this.peopleIds = ed => ed || UNKNOWN_ED;
    this.peopleFilter = avatarFilter(this.bar.end, {
      title: this.lanes.title(), max: 6,
      renderPerson: (p, k, o) => this.lanes.render(p, editorOf(k), o),
      name: k => this.lanes.name(editorOf(k)),
      label: k => this.lanes.only(this.lanes.name(editorOf(k))),
      onChange: chosen => { this.restoreHistory = null; this.filter = new Set(chosen.map(editorOf)); this.applyFilter(); this.bar.fit(); },
    });
    this.people = this.peopleFilter.el;
    this.people.classList.add("orbit-changes-people");
    const addSeg = (opts, fold) => { const c = segmented(this.bar.end, opts); c.el.dataset.fold = fold; return c; };
    this.rangeControl = addSeg({
      label: t("Range"), value: this.range, onChange: id => this.setRange(id),
      options: [{ id: "since", label: t("Since last look") }, { id: "week", label: t("Last 7 days") }, { id: "all", label: t("All") }],
    }, "3");
    this.contentControl = addSeg({
      label: t("Content"), value: this.display.props ? "props" : "text",
      onChange: id => this.setDisplay({ props: id === "props" }),
      options: [{ id: "text", label: t("Body text") }, { id: "props", label: t("With properties") }],
    }, "2");
    this.layoutControl = addSeg({
      label: t("Diff layout"), iconsOnly: true, value: this.display.split ? "split" : "unified",
      onChange: id => this.setDisplay({ split: id === "split" }),
      options: [{ id: "unified", icon: "rows-2", label: t("Unified") }, { id: "split", icon: "columns-2", label: t("Side by side") }],
    }, "1");
    this.highlightButton = button(this.bar.end, {
      label: t("Highlight in the note"), icon: "highlighter", variant: "primary",
      onClick: () => { void this.highlight(); },
    });
    this.highlightButton.dataset.action = "highlight";
    const body = el(root, "div", "orbit-changes-body");
    this.rail = el(body, "nav", "orbit-changes-rail");
    this.rail.setAttribute("aria-label", t("History of changes"));
    this.rail.addEventListener("keydown", e => this.railKey(e));
    this.pane = el(body, "section", "orbit-changes-diff");
    this.pane.setAttribute("aria-label", t("Changes"));
    const timers = { setTimer: (fn, ms) => win.setTimeout(fn, ms), clearTimer: h => win.clearTimeout(h) };
    this.railSurface = loadSurface(this.rail, {
      skeleton: { shape: "rows", count: 8, avatar: true }, label: t("History of changes"),
      render: h => this.renderRail(h),
      renderEmpty: h => empty(h, { icon: "git-compare", text: t("No changes to this note yet.") }),
      retry: () => { void this.historyLoad?.retry(); },
    });
    this.historyLoad = createLoadState({ ...timers, isEmpty: v => !v?.all?.length, onChange: snap => this.historyChanged(snap) });
    this.diffSurface = loadSurface(this.pane, {
      skeleton: { shape: "text", count: 10 }, label: t("Changes"),
      render: (h, m) => this.renderDiff({ host: h, model: m, top: true }),
      renderEmpty: h => this.renderPaneEmpty(h),
      retry: () => { void this.diffLoad?.retry(); },
    });
    this.diffLoad = createLoadState({ ...timers, isEmpty: v => !v, onChange: snap => this.diffSurface?.update(snap) });
    this.observer = new win.IntersectionObserver(e => this.reveal(e), { root: this.pane, rootMargin: `${LAZY_MARGIN}px 0px` });
    this.resizer = new win.ResizeObserver(() => this.onResize());
    this.resizer.observe(root);
    this.registerEvent(this.app.vault.on("rename", (f, old) => {
      const next = renamedPath(this.path, f?.path, old);
      if (!next || next === this.path) return;
      this._setPath(next);
      if (!this.all) void this.read();
    }));
    const followMoved = () => {
      if (this.closed || !this.path) return;
      const moved = followPath(this.app, this.path);
      if (moved && moved !== this.path) { this._setPath(moved); void this.read({ keep: true }); }
    };
    this.registerEvent(this.app.workspace.on("orbit-moves:changed", followMoved));
    this.registerEvent(this.app.workspace.on("orbit-language:changed", () => rebuildView(this)));
    this.registerEvent(this.app.workspace.on("orbit-comments:changed", () => this.queueComments()));
    this.registerEvent(this.app.workspace.on("orbit-identity:loaded", followMoved));
    if (!this.source) {
      try { this.stopBus = require("../runtime/change-bus").changeBus(this.app).subscribe(["git.head"], d => this.headChanged(d)); }
      catch (err) { this.stopBus = null; this._report("info", "changes.bus-unavailable", err); }
    }
    this.renderTitle();
  }
  async onClose() {
    this.closed = true;
    clearTimeout(this.headTimer);
    clearTimeout(this.commentsTimer);
    this.headTimer = this.commentsTimer = this.versionComments = this.blobVersions = null;
    this.commentsSignature = undefined;
    for (const stop of [this.stopHead, this.stopBus]) {
      try { stop?.(); } catch (err) { this._report("info", "changes.stop-failed", err); }
    }
    this.stopHead = this.stopBus = null;
    for (const obj of [this.historyLoad, this.diffLoad, this.railSurface, this.diffSurface]) obj?.destroy();
    for (const obs of [this.observer, this.resizer, this.more]) obs?.disconnect();
    this.more = null;
    for (const res of [this.git, this.session]) {
      try { res?.dispose?.(); } catch (err) { this._report("info", "changes.dispose-failed", err); }
    }
    this.git = this.session = this.notesEl = this.model = null;
    this.texts.clear();
    this.textCacheBytes = 0;
    this.facts.clear();
    this.factsPending.clear();
    this.lazy = new Map();
    this.contentEl.replaceChildren();
  }
  onResize() {
    if (this.closed || !this.layoutControl) return;
    const w = this.contentEl.clientWidth;
    if (!w || (w >= SPLIT_W) === this.wide) return;
    this.wide = w >= SPLIT_W;
    this.layoutControl.el.hidden = !this.wide;
    this.bar.fit();
    if (this.model && this.display.split) this.renderDiff();
  }
  get split() { return this.display.split && this.wide === true; }
  glyph(name) {
    const h = this.contentEl.ownerDocument.createElement("span");
    try { setIcon(h, name); } catch {}
    const g = h.querySelector("svg") || h;
    g.setAttribute("aria-hidden", "true");
    return g;
  }
  async reader() {
    if (this.git) return this.git;
    const root = this.app.vault.adapter?.getBasePath?.();
    if (typeof root !== "string" || !root) throw new Error(t("Changes need a desktop vault that is a Git repository."));
    const git = new GitHistory({ root, gitPath: await gitBinary(this.app) });
    if (this.closed || this.git) {
      git.dispose();
      if (this.git) return this.git;
      throw new Error(t("This change is unavailable."));
    }
    this.git = git;
    let bus = null;
    try { bus = require("../runtime/change-bus").changeBus(this.app); } catch {}
    try { this.stopHead = watchHead({ app: this.app, bus, root, onChange: () => this.queueHeadCheck() }); }
    catch { this.stopHead = null; }
    return git;
  }
  async sourceSession() {
    if (this.session) return this.session;
    const s = await this.source.open(this.app, { onChange: () => this.sourceChanged() });
    if (this.closed || this.session) {
      try { s?.dispose?.(); } catch {}
      if (this.session) return this.session;
      throw new Error(t("This change is unavailable."));
    }
    return (this.session = s);
  }
  sourceChanged() { if (this.all) this._defer("headTimer", HEAD_SETTLE, () => { void this.read({ keep: true }); }); }
  async textReader() {
    if (this.source) { const s = await this.sourceSession(); return cs => s.texts(cs); }
    const git = await this.reader();
    return cs => startupTurn(this.app, () => readTexts(git, cs));
  }
  async changeReader() {
    if (this.source) { const s = await this.sourceSession(); return c => s.read(c); }
    const git = await this.reader();
    return c => startupTurn(this.app, () => readChange(this.app, c, { git }));
  }
  failedText() { return this.source?.failed?.() || t("Git could not read this note's history."); }
  queueHeadCheck() { this._defer("headTimer", HEAD_SETTLE, () => { void this.headMoved(); }); }
  queueComments() { this._defer("commentsTimer", 150, () => { void this.loadComments(); }); }
  noteNames() { return new Set([this.path, ...(this.all || []).flatMap(c => [c.path, c.oldPath])].filter(p => typeof p === "string" && p)); }
  headChanged(detail) {
    if (this.closed || !SHA.test(this.head) || !SHA.test(detail?.after || "") || detail.after === this.head) return;
    if (detail.before !== this.head) { this.queueHeadCheck(); return; }
    const names = this.noteNames();
    const hit = ["added", "modified", "deleted"].some(f => Array.isArray(detail[f]) && detail[f].some(p => names.has(p)));
    if (hit) void this.read({ keep: true });
    else this.head = detail.after;
  }
  async headMoved() {
    if (this.closed || !this.git || !SHA.test(this.head)) return;
    try {
      const head = await this.git.head();
      if (!head || head === this.head || this.closed) return;
      const from = this.head, touched = await startupTurn(this.app, () => this.git.diff(from, head, [...this.noteNames()]));
      if (this.closed || this.head !== from) return;
      if (touched.length) await this.read({ keep: true });
      else this.head = head;
    } catch (err) { this._report("info", "changes.head-check-failed", err); }
  }
  read({ fresh = false, keep = false } = {}) {
    const resolved = this.path ? followPath(this.app, this.path) : "";
    if (resolved && resolved !== this.path) this._setPath(resolved);
    if (fresh) {
      this.restoreHistory = null;
      this.filter.clear();
      this.selected = [];
      this.anchor = "";
      this.facts.clear();
      this.factsPending.clear();
      this.all = this.model = this.appliedHistory = null;
      this.drawn = 0;
    }
    if (!this.historyLoad || !this.path) return Promise.resolve(null);
    const path = this.path, quiet = keep && Boolean(this.all);
    const limit = keep && this.historyLimit > NOTE_CHANGES_LIMIT ? this.historyLimit : NOTE_CHANGES_LIMIT;
    const history = this.historyLoad.request(({ signal }) => this.loadHistory({ path, limit, keep, signal }), { quiet });
    if (!this.model) this.diffLoad.request(async ({ signal }) => { await history; return signal.aborted ? null : this.model; });
    return history;
  }
  async loadHistory({ path, limit, keep, signal }) {
    const started = Date.now();
    try {
      let found, head, extra = {};
      if (this.source) {
        found = await (await this.sourceSession()).history(path, { limit, signal });
        head = String(found.revision || "");
        extra = { state: found.state ?? null, notes: Array.isArray(found.notes) ? found.notes : [] };
      } else {
        const look = this.look, actor = look?.actor ?? actorOf(this.app), git = await this.reader();
        found = await readHistory(this.app, path, { limit, git, look });
        head = found.head || "";
        extra = { actor, look: found.look, base: found.base };
        if (found.full && limit >= VIEW_HISTORY_LIMIT) extra.notes = [t("Edit history covers the latest {count} commits. Older changes may be missing.", { count: limit })];
      }
      if (!signal.aborted) report(this.app, "perf", "changes.read", { ms: Date.now() - started, data: { changes: found.changes.length, limit } });
      return { path, all: found.changes, full: Boolean(found.full), limit, head, keep, ...extra };
    } catch (err) {
      if (signal.aborted) throw err;
      this._report("warn", "changes.read-failed", err);
      throw shownError(err, this.failedText());
    }
  }
  historyChanged(snap) {
    if (!this.closed && (snap.phase === "ready" || snap.phase === "empty") && snap.value) this.applyHistory(snap.value);
    this.railSurface?.update(snap);
  }
  applyHistory(value) {
    if (value === this.appliedHistory || value.path !== this.path) return;
    this.appliedHistory = value;
    this.historyState = value.state ?? null;
    this.historyNotes = value.notes || [];
    let all = value.all;
    const wanted = this.wanted;
    this.wanted = null;
    let pick = wanted ? all.find(c => c.head === wanted.head && c.base === wanted.base) || all.find(c => c.head === wanted.head) : null;
    let run = null;
    if (wanted && pick && pick.base !== wanted.base) {
      const real = all.filter(c => !c.extra), byHead = new Map(real.map(c => [c.head, c]));
      const heads = new Set((Array.isArray(wanted.heads) ? wanted.heads : []).filter(h => typeof h === "string" && SHA.test(h)));
      const covered = () => heads.size > 1 && [...heads].every(h => run.some(c => c.head === h));
      run = [pick];
      for (let n = byHead.get(pick.base); n && !run.includes(n) && !covered(); n = byHead.get(n.base)) {
        run.push(n);
        if (n.base === wanted.base) break;
      }
      if (run.at(-1).base !== wanted.base && !covered()) {
        const from = real.indexOf(pick), first = real.findIndex(c => c.base === wanted.base);
        const to = first >= 0 ? first + 1 : real.findIndex(c => c.head === wanted.base);
        run = from >= 0 && to > from ? real.slice(from, to) : null;
      }
    }
    if (wanted && !pick) {
      pick = { ...wanted, oldPath: wanted.oldPath ?? wanted.path, firstAt: wanted.firstAt || wanted.at, extra: true };
      all = [...all, pick].sort((a, b) => timeOf(b.at) - timeOf(a.at));
    }
    const unchanged = value.keep && !pick && this.all && value.head === this.head
      && all.map(keyOf).join("\n") === this.all.map(keyOf).join("\n");
    this.full = value.full;
    this.historyLimit = value.limit;
    if (!unchanged) {
      const before = this.selectionKey();
      this.all = all;
      this.head = value.head;
      const actor = actorOf(this.app);
      if (value.look) {
        this.look = value.look;
        this.since = value.look.at;
      }
      if (!value.keep && actor === value.actor && SHA.test(this.head)) markSeen(this.app, actor, this.path, Date.now(), this.head);
      this.unseen = all.filter(c => this.isUnseen(c, actor));
      const oldest = this.unseen.at(-1), newest = all.find(c => !c.extra);
      const atHead = SHA.test(this.head);
      this.sinceChange = oldest && newest ? {
        path: atHead ? this.path : newest.path, oldPath: value.base ? value.look.path : oldest.oldPath ?? oldest.path, base: value.base || oldest.base,
        head: atHead ? this.head : newest.head, editor: "", at: newest.at, firstAt: oldest.firstAt || oldest.at,
      } : null;
      this.sinceSteps = oldest ? all.filter(c => !c.extra && afterLook(c, this.since)) : [];
      const keys = new Set(all.map(keyOf)), valid = k => (k === "since" ? Boolean(this.sinceChange) : keys.has(k));
      if (pick) {
        this.range = "all";
        this.selected = (run || [pick]).map(keyOf);
        this.anchor = this.selected[0];
      } else if (!value.keep || !this.selected.length || !this.selected.every(valid)) {
        const other = all.find(c => c.editor !== actor) || all[0];
        this.range = this.sinceChange ? "since" : "all";
        this.selected = this.sinceChange ? ["since"] : other ? [keyOf(other)] : [];
        this.anchor = this.selected[0] || "";
      }
      if (this.restoreHistory) this.restoreSelection();
      this.renderTitle();
      this.renderPeople();
      if (!value.keep || before !== this.selectionKey() || !this.model) this.renderSelection();
      this.queueComments();
    }
    if (value.full && value.limit < VIEW_HISTORY_LIMIT) void Promise.resolve().then(() => this.extendHistory(value));
  }
  extendHistory(value) {
    if (this.closed || this.appliedHistory !== value || value.path !== this.path) return null;
    return this.historyLoad.request(({ signal }) => this.loadHistory({ path: this.path, limit: VIEW_HISTORY_LIMIT, keep: true, signal }), { quiet: true });
  }
  selectionKey() { const c = this.selection(); return c ? `${keyOf(c.change)}\n${c.steps.map(keyOf).join("\n")}` : ""; }
  isUnseen(c, actor = actorOf(this.app)) { return !c.extra && (c.editor || "") !== actor && afterLook(c, this.since); }
  renderTitle() {
    if (!this.heading) return;
    this.heading.textContent = t("Changes to {name}", { name: titleOf(this.path) });
    this.heading.title = this.path;
  }
  retitle() {
    this.leaf.updateHeader?.();
    this.titleEl?.setText?.(this.getDisplayText());
    this.renderTitle();
  }
  nodesOf() {
    if (this.range === "since") return (this.all || []).filter(c => afterLook(c, this.since));
    const cut = this.range === "week" ? Date.now() - 7 * DAY_MS : -Infinity;
    return (this.all || []).filter(c => timeOf(c.at) > cut);
  }
  setRange(id) {
    if (id === this.range || !this.all) return;
    this.restoreHistory = null;
    this.range = id;
    const nodes = this.nodesOf(), keys = new Set(nodes.map(keyOf));
    const kept = this.selected.length > 0 && this.selected.every(k => (k === "since" ? Boolean(this.sinceChange) : keys.has(k)));
    if (!kept) {
      this.selected = this.sinceChange ? ["since"] : nodes[0] ? [keyOf(nodes[0])] : [];
      this.anchor = this.selected[0] || "";
    }
    this.drawn = 0;
    this.renderRail();
    if (!kept) this.renderSelection();
  }
  setDisplay(patch) {
    this.display = { ...this.display, ...patch };
    try { this.app.saveLocalStorage?.(DISPLAY_KEY, this.display); } catch {}
    if (this.model) this.renderDiff();
  }
  renderPeople() {
    const eds = [...new Set((this.all || []).map(c => c.editor || ""))];
    for (const l of [...this.filter]) if (!eds.includes(l)) this.filter.delete(l);
    this.peopleFilter.update(eds.map(this.peopleIds));
    this.peopleFilter.set([...this.filter].map(this.peopleIds));
    this.people.hidden = eds.length < 2 || !this.lanes.title();
    this.bar.fit();
  }
  dimmed(k, ed) { return this.filter.size > 0 && k !== "since" && !this.filter.has(ed); }
  applyFilter() {
    for (const r of this._rows()) r.classList.toggle("is-dimmed", this.dimmed(r.dataset.key, r.dataset.editor));
    for (const n of this.graph?.querySelectorAll(".orbit-changes-node") || []) n.classList.toggle("is-dimmed", this.dimmed(n.dataset.key, n.dataset.editor));
    if (this.model) this.renderDiff();
  }
  renderRail(host = this.railSurface?.content) {
    if (!host || !this.all || this.closed) return;
    const all = this.all, weekCut = Date.now() - 7 * DAY_MS;
    this.rangeControl.setCount("since", all.filter(c => afterLook(c, this.since)).length);
    this.rangeControl.setCount("week", all.filter(c => timeOf(c.at) > weekCut).length);
    this.rangeControl.setCount("all", all.length);
    this.rangeControl.set(this.range);
    this.bar.fit();
    this.changes = this.nodesOf();
    this.offset = this.sinceChange ? 1 : 0;
    if (!this.changes.length && !this.offset) {
      this.more?.disconnect();
      this.more = this.nodesEl = this.graph = null;
      this.drawn = 0;
      host.replaceChildren();
      const emptyText = !all.length ? t("No changes to this note yet.")
        : t(this.range === "since" ? "Nothing changed since you last looked." : "Nothing changed in the last 7 days.");
      empty(host, {
        icon: "git-compare", text: emptyText,
        ...(all.length ? { action: { label: t("Show all changes"), variant: "quiet", size: "small", onClick: () => this.setRange("all") } } : {}),
      });
      return;
    }
    if (!this.nodesEl || this.nodesEl.parentNode !== host) {
      host.replaceChildren();
      this.more?.disconnect();
      this.nodesEl = makeRows(host, { cols: "20px minmax(0, 1fr) auto auto" });
      this.nodesEl.classList.add("orbit-changes-nodes");
      this.nodesEl.setAttribute("role", "listbox");
      this.nodesEl.setAttribute("aria-multiselectable", "true");
      this.nodesEl.setAttribute("aria-label", t("History of changes"));
      this.graph = svg(this.nodesEl, "svg", { width: GRAPH_PAD * 2, height: ROW_PX, "aria-hidden": "true" }, "orbit-changes-graph");
      this.more = sentinel(host, { root: this.rail, more: () => this.drawMore(), label: left => t("Show {count} older changes", { count: left }) });
    }
    this.layout = laneLayout(this.changes);
    const width = GRAPH_PAD * 2 + (this.layout.lanes - 1) * LANE_GAP;
    this.nodesEl.style.setProperty("--orbit-changes-graph", `${width}px`);
    this.graph.setAttribute("width", String(width));
    this.syncRows(Math.max(this.drawn, nextCount(0, this.changes.length)));
    if (!this.historyNotes.length) { this.notesEl?.remove(); this.notesEl = null; }
    else {
      if (!this.notesEl || this.notesEl.parentNode !== host) this.notesEl = el(host, "div", "orbit-changes-notes");
      else host.appendChild(this.notesEl);
      this.notesEl.replaceChildren();
      for (const note of this.historyNotes) el(this.notesEl, "p", "orbit-ui-meta orbit-changes-note", String(note));
    }
  }
  drawMore() { if (this.nodesEl && !this.closed) this.syncRows(nextCount(this.drawn, this.changes.length)); }
  syncRows(count) {
    const total = this.changes.length, drawn = Math.min(total, count);
    const keys = [...(this.offset ? ["since"] : []), ...this.changes.slice(0, drawn).map(keyOf)];
    const existing = new Map(this._rows().map(r => [r.dataset.key, r]));
    let prev = this.graph;
    keys.forEach((key, pos) => {
      const idx = this.offset ? pos - 1 : pos;
      let row = existing.get(key);
      if (row) existing.delete(key);
      else {
        row = makeRow(this.nodesEl, { selected: this.selected.includes(key), onOpen: e => this.pick(key, Boolean(e?.shiftKey)) });
        row.classList.add("orbit-changes-node-row");
        row.removeAttribute("aria-current");
        row.setAttribute("role", "option");
      }
      this.fillNode(row, idx);
      if (prev.nextSibling !== row) this.nodesEl.insertBefore(row, prev.nextSibling);
      prev = row;
    });
    for (const r of existing.values()) r.remove();
    this.drawn = drawn;
    this.markSelection();
    this.drawGraph();
    this.more?.update(total - drawn);
    const missing = this.changes.slice(0, drawn).filter(c => !this.facts.has(keyOf(c)));
    if (this.offset && !this.facts.has(keyOf(this.sinceChange))) missing.push(this.sinceChange);
    void this.loadFacts(missing);
  }
  nodeSignature(idx) {
    const since = idx < 0, c = since ? this.sinceChange : this.changes[idx], f = this.facts.get(keyOf(c));
    const shown = f ? [f.added, f.removed, summaryText(f.summary)] : [];
    if (since) return JSON.stringify(["since", keyOf(c), ...shown, this.unseen.map(i => [i.editor || "", this.lanes.name(i.editor || "")])]);
    return JSON.stringify([keyOf(c), ...shown, this.lanes.name(c.editor || ""), relativeTime(timeOf(c.at)), this.versionComments?.get(keyOf(c))?.length || 0, language()]);
  }
  async loadComments() {
    const path = this.path, comments = this.source ? null : identityApi(this.app)?.comments;
    let threads = [];
    try {
      if (path && typeof this.source?.threads === "function") threads = await this.source.threads(this.app, path);
      else if (path && typeof comments?.pathThreads === "function") threads = await comments.pathThreads(path);
    } catch {}
    if (this.closed || path !== this.path) return;
    const ordered = (this.all || []).filter(c => !c.extra).sort((a, b) => timeOf(a.at) - timeOf(b.at));
    const recorded = threads.some(th => (th.comments || []).some(c => c.origin?.recorded && c.origin.version?.blob));
    const versions = recorded ? await this.versionBlobs(ordered) : null;
    if (this.closed || path !== this.path) return;
    const byKey = new Map();
    for (const thread of threads) {
      for (const c of thread.comments || []) {
        const at = Date.parse(c.origin?.at || c.createdAt || "");
        if (!Number.isFinite(at) || c.deleted) continue;
        const blob = c.origin?.recorded ? c.origin.version?.blob || "" : "";
        let owner = blob && versions ? versions.get(blob) || ordered.find(ch => timeOf(ch.at) >= at) || null : null;
        if (!blob || !versions) {
          for (const ch of ordered) { if (timeOf(ch.at) <= at) owner = ch; else break; }
        }
        if (!owner) continue;
        const k = keyOf(owner);
        if (!byKey.has(k)) byKey.set(k, []);
        byKey.get(k).push({ thread, comment: c });
      }
    }
    const sig = byKey.size ? JSON.stringify([...byKey].map(([k, l]) => [k, l.map(i => [i.comment.id, i.comment.body, i.comment.agent?.model || ""])])) : undefined;
    if (sig === this.commentsSignature) return;
    this.commentsSignature = sig;
    this.versionComments = byKey;
    if (this.nodesEl) this.syncRows(this.drawn);
    if (this.model) this.renderDiff();
  }
  async versionBlobs(ordered) {
    const key = ordered.map(c => specOf(c.head, c.path)).join("\n");
    if (this.blobVersions?.key === key) return this.blobVersions.map;
    let found = null;
    try {
      if (this.source) {
        const s = await this.sourceSession(), m = typeof s.versions === "function" ? await s.versions(ordered) : null;
        if (m instanceof Map) found = m;
      } else {
        const git = await this.reader(), specs = ordered.filter(c => SHA.test(c.head) && c.path).map(c => [specOf(c.head, c.path), c]);
        const res = await git.blobs(specs.map(([s]) => s), { check: true });
        found = new Map();
        for (const [s, c] of specs) { const id = res.get(s)?.id; if (id && !found.has(id)) found.set(id, c); }
      }
    } catch {}
    if (found) this.blobVersions = { key, map: found };
    return found;
  }
  versionNotes(host) {
    const key = this.selected.length === 1 ? this.selected[0] : "", list = key ? this.versionComments?.get(key) || [] : [];
    if (!list.length) return;
    const box = el(host, "section", "orbit-changes-comments");
    box.setAttribute("aria-label", t("Comments written on this version"));
    el(box, "h4", "orbit-changes-comments-title", t("Comments written on this version ({count})", { count: list.length }));
    for (const { thread, comment } of list) {
      const item = el(box, "article", "orbit-changes-comment"), head = el(item, "div", "orbit-changes-comment-head");
      this.lanes.author(head, comment);
      el(head, "span", "orbit-changes-comment-time", relativeTime(Date.parse(comment.createdAt))).title = exactTime(timeOf(comment.createdAt));
      el(item, "p", "orbit-changes-comment-body", clip(String(comment.body || ""), 240));
      const quote = String(comment.origin?.quote || "");
      if (quote) el(item, "blockquote", "orbit-changes-comment-quote", clip(quote, 300));
      button(item, {
        label: t("Open the thread"), icon: "message-square", variant: "link", size: "small",
        onClick: () => {
          const api = this.app.plugins?.plugins?.["orbit-comments"]?.api, target = { topicId: thread.id, commentId: comment.id };
          const fail = e => new Notice(shownError(e, t("This change is unavailable.")));
          const call = typeof this.source?.reveal === "function" ? this.source.reveal(this.app, target)
            : typeof api?.reveal === "function" ? api.reveal(target) : null;
          if (call) void Promise.resolve(call).catch(fail);
        },
      }).dataset.action = "open-thread";
    }
  }
  fillNode(row, idx) {
    const since = idx < 0, c = since ? this.sinceChange : this.changes[idx], key = since ? "since" : keyOf(c);
    const ed = since ? "" : c.editor || "", facts = this.facts.get(keyOf(c));
    Object.assign(row.dataset, { key, change: since ? "since" : c.head, editor: ed, lane: String(since ? 0 : this.layout.lane[idx]) });
    if (!since) {
      row.classList.toggle("is-unseen", this.isUnseen(c));
      row.classList.toggle("is-dimmed", this.dimmed(key, ed));
    }
    const sig = this.nodeSignature(idx);
    if (this.rowSignatures.get(row) === sig) return row;
    this.rowSignatures.set(row, sig);
    row.replaceChildren();
    const lead = cell(row, "mod-icon");
    if (since) {
      el(lead, "span", "orbit-changes-since-icon").appendChild(this.glyph("history"));
      cell(row, "mod-title", t("Since you last looked"));
      cell(row, "mod-meta");
      stats(cell(row, "mod-num"), facts);
      const detail = cell(row, "mod-detail"), eds = [...new Set(this.unseen.map(i => i.editor || ""))];
      avatarStack(detail, eds, { renderPerson: (p, l) => this.lanes.render(p, l, {}) });
      el(detail, "span", "orbit-changes-detail-text", `${t("{count} changes", { count: this.unseen.length })} · ${eds.map(l => this.lanes.name(l)).join(sep())}`);
      return row;
    }
    this.lanes.render(lead, ed, {});
    cell(row, "mod-title", this.lanes.name(ed));
    cell(row, "mod-meta", relativeTime(timeOf(c.at))).title = exactTime(timeOf(c.at));
    stats(cell(row, "mod-num"), facts);
    const detail = cell(row, "mod-detail", facts ? summaryText(facts.summary) : "");
    detail.title = detail.textContent;
    const notes = this.versionComments?.get(key)?.length || 0;
    if (notes) {
      const mark = el(detail, "span", "orbit-changes-comment-mark");
      const label = t("{count} comments were written on this version", { count: notes });
      mark.appendChild(this.glyph("message-square"));
      el(mark, "span", "", String(notes));
      mark.setAttribute("role", "img");
      mark.setAttribute("aria-label", label);
      mark.title = label;
      detail.prepend(mark);
    }
    return row;
  }
  drawGraph() {
    if (!this.graph || !this.layout) return;
    const { lane, edges } = this.layout, offset = this.offset, graph = this.graph;
    const w = Number(graph.getAttribute("width")), h = (this.drawn + offset) * ROW_PX;
    const x = i => GRAPH_PAD + (i < 0 ? 0 : lane[i]) * LANE_GAP;
    const y = i => (i < 0 ? 0 : i + offset) * ROW_PX + ROW_PX / 2;
    const hueOf = typeof this.lanes.hue === "function" ? this.lanes.hue : personColor;
    const tint = (n, l) => { if (l) n.style.setProperty("--orbit-person-hue", String(hueOf(l))); else n.classList.add("is-unknown"); return n; };
    graph.replaceChildren();
    graph.setAttribute("height", String(h));
    graph.setAttribute("viewBox", `0 0 ${w} ${h}`);
    for (const e of edges) {
      if (e.to >= this.drawn || (e.to < 0 && !offset)) continue;
      const y1 = e.from < this.drawn ? y(e.from) : h + ROW_PX, br = e.branch >= 0;
      const p = svg(graph, "path", { d: edgePath(x(e.from), y1, x(e.to), y(e.to), br && e.to === e.branch) }, `orbit-changes-edge${br ? " is-branch" : ""}`);
      if (br) tint(p, this.changes[e.branch].editor || "");
    }
    const node = (i, key, ed, state) => {
      const g = svg(graph, "g", { transform: `translate(${x(i)} ${y(i)})` }, `orbit-changes-node ${state}`);
      if (i >= 0) tint(g, ed);
      Object.assign(g.dataset, { key, editor: ed });
      g.classList.toggle("is-selected", this.selected.includes(key));
      g.classList.toggle("is-dimmed", this.dimmed(key, ed));
      svg(g, "circle", { r: 8.5 }, "orbit-changes-halo");
      if (i < 0) svg(g, "rect", { x: -4.5, y: -4.5, width: 9, height: 9, rx: 1.5, transform: "rotate(45)" }, "orbit-changes-mark");
      else svg(g, "circle", { r: 4.5 }, "orbit-changes-mark");
    };
    if (offset) node(-1, "since", "", "is-since");
    for (let i = 0; i < this.drawn; i++) {
      const c = this.changes[i];
      node(i, keyOf(c), c.editor || "", this.isUnseen(c) ? "is-unseen" : "is-seen");
    }
  }
  async loadFacts(list) {
    const wanted = uniqueChanges(list, keyOf).filter(c => !this.facts.has(keyOf(c)) && !this.factsPending.has(keyOf(c)));
    if (!wanted.length || this.closed) return;
    for (const c of wanted) this.factsPending.add(keyOf(c));
    let texts;
    try { texts = await (await this.textReader())(wanted); }
    catch (err) { for (const c of wanted) this.factsPending.delete(keyOf(c)); this._report("info", "changes.facts-failed", err); return; }
    if (this.closed) return;
    await sliceWork([...texts], ([c, pair]) => {
      const k = keyOf(c), diff = lineDiff(pair.before, pair.after, { words: false, oidA: baseSpecOf(c), oidB: specOf(c.head, c.path) });
      this.facts.set(k, { ...sizes(diff), summary: changeSummary(diff, c) });
      this.factsPending.delete(k);
      if (this.closed || !this.nodesEl) return;
      if (this.sinceChange && k === keyOf(this.sinceChange)) { const s = this._rowEl("since"); if (s) this.fillNode(s, -1); }
      const idx = this.changes.findIndex(i => keyOf(i) === k), r = idx >= 0 ? this._rowEl(k) : null;
      if (r) this.fillNode(r, idx);
    }, { win: this.contentEl.ownerDocument.defaultView });
    for (const c of wanted) this.factsPending.delete(keyOf(c));
  }
  pick(key, extend = false) {
    this.restoreHistory = null;
    const order = this._rows().map(r => r.dataset.key).filter(i => i !== "since");
    if (extend && key !== "since" && this.anchor) this.selected = rangeKeys(order, this.anchor === "since" ? order[0] : this.anchor, key, true);
    else { this.selected = [key]; this.anchor = key; }
    this.markSelection(key);
    this.renderSelection();
  }
  markSelection(focus = this.anchor) {
    const rows = this._rows();
    const stop = rows.find(r => r.dataset.key === focus) || rows.find(r => this.selected.includes(r.dataset.key)) || rows[0] || null;
    for (const r of rows) {
      const on = this.selected.includes(r.dataset.key);
      r.classList.toggle("is-selected", on);
      r.setAttribute("aria-selected", String(on));
      r.tabIndex = r === stop ? 0 : -1;
    }
    for (const n of this.graph?.querySelectorAll(".orbit-changes-node") || []) n.classList.toggle("is-selected", this.selected.includes(n.dataset.key));
  }
  railKey(e) {
    const rows = this._rows(), at = rows.indexOf(e.target.closest?.(".orbit-changes-node-row"));
    if (at < 0 || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const idx = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)));
    rows[idx].focus();
    this.pick(rows[idx].dataset.key, e.shiftKey);
  }
  selection() {
    if (this.selected[0] === "since") return this.sinceChange ? { since: true, steps: this.sinceSteps, change: this.sinceChange } : null;
    const steps = (this.all || []).filter(c => this.selected.includes(keyOf(c)));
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
    for (const [old, e] of this.texts) {
      if (this.textCacheBytes <= CHANGES_TEXT_CACHE_BYTES) break;
      this.texts.delete(old);
      this.textCacheBytes -= e.bytes;
    }
  }
  async loadModel(chosen, { signal, progress }) {
    const started = Date.now();
    try {
      const readMany = await this.textReader(), readOne = await this.changeReader();
      const eds = new Set(chosen.steps.map(s => s.editor || ""));
      const needed = uniqueChanges([chosen.change, ...(eds.size > 1 ? chosen.steps : [])], keyOf), local = new Map();
      for (const c of needed) { const kept = this.texts.get(keyOf(c)); if (kept) local.set(keyOf(c), kept); }
      const missing = needed.filter(c => !local.has(keyOf(c)));
      for (let i = 0; i < missing.length; i += TEXT_BATCH) {
        if (signal.aborted || this.closed) return null;
        for (const [c, pair] of await readMany(missing.slice(i, i + TEXT_BATCH))) { local.set(keyOf(c), pair); this.keepText(keyOf(c), pair); }
        if (missing.length > TEXT_BATCH) progress({ done: Math.min(i + TEXT_BATCH, missing.length), total: missing.length });
      }
      if (signal.aborted || this.closed) return null;
      let texts = local.get(keyOf(chosen.change));
      if (!texts) {
        const s = await readOne(chosen.change);
        texts = { before: s.before, after: s.after ?? "" };
        local.set(keyOf(chosen.change), texts);
        this.keepText(keyOf(chosen.change), texts);
      }
      const owners = eds.size > 1 ? await this.lineOwnersOf(chosen.steps, local, signal) : { only: [...eds][0] ?? "" };
      if (!owners || signal.aborted || this.closed) return null;
      const diff = lineDiff(texts.before, texts.after, { words: false, oidA: baseSpecOf(chosen.change), oidB: specOf(chosen.change.head, chosen.change.path) });
      report(this.app, "perf", "changes.diff", { ms: Date.now() - started, data: { lines: diff.b.length, hunks: diff.hunks.length, changes: chosen.steps.length } });
      return { chosen, diff, owners, size: sizes(diff), hunkOwnersCache: new WeakMap() };
    } catch (err) {
      if (signal.aborted) throw err;
      this._report("warn", "changes.diff-failed", err);
      throw shownError(err, this.failedText());
    }
  }
  async lineOwnersOf(steps, local, signal) {
    const owners = { added: new Map(), removed: new Map() };
    const ordered = [...steps].reverse().map(s => {
      const p = local.get(keyOf(s));
      return p && typeof p.after === "string" ? { before: p.before, after: p.after, editor: s.editor || "" } : null;
    }).filter(Boolean);
    const { done } = await sliceWork(ordered, s => { lineOwners([s], owners); }, { win: this.contentEl.ownerDocument.defaultView, signal });
    return done ? owners : null;
  }
  ownersOf(h) {
    const { owners, diff, hunkOwnersCache } = this.model;
    if (owners.only !== undefined) return [owners.only];
    let c = hunkOwnersCache?.get(h);
    if (!c) { c = hunkOwners(diff, h, owners); hunkOwnersCache?.set(h, c); }
    return c;
  }
  renderPaneEmpty(host) {
    if (!this.all || this.all.length) return;
    if (typeof this.source?.empty === "function") this.source.empty(host, this.historyState);
    else empty(host, { icon: "git-compare", text: t("No changes to this note yet.") });
  }
  renderDiff({ host = this.diffSurface?.content, model = this.model, top = false } = {}) {
    if (!host || !model || this.closed) return;
    this.model = model;
    const { diff } = model, scroll = top ? 0 : this.pane.scrollTop;
    this.observer.disconnect();
    this.lazy = new Map();
    host.replaceChildren();
    this.pane.classList.toggle("is-split", this.split);
    this.caption(host);
    this.versionNotes(host);
    const hunks = this.filter.size ? diff.hunks.filter(h => this.ownersOf(h).some(l => this.filter.has(l))) : diff.hunks;
    let props = this.display.props;
    if (!props) {
      const endA = frontmatterEnd(diff.a), endB = frontmatterEnd(diff.b);
      if (hunks.some(h => h.a0 <= endA || h.b0 <= endB)) {
        const before = matterOf(diff.a, endA, parseYaml), after = matterOf(diff.b, endB, parseYaml);
        if (before && after) this.properties(host, propertyChanges(before, after));
        else props = true;
      }
    }
    const shown = diffModel(diff, { hunks, props });
    this.old = shown.old;
    if (!diff.hunks.length) empty(host, { icon: "git-compare", text: t("No difference: the text is as it was before this change.") });
    else if (!shown.segments.length) {
      empty(host, this.filter.size && !hunks.length ? this.lanes.none() : { icon: "file-text", text: t("Only properties changed; the text is the same.") });
    }
    let rows = 0;
    for (const seg of shown.segments) {
      if (seg.type === "fold") { this.fold(host, seg); continue; }
      const box = el(host, "div", "orbit-changes-block");
      const count = seg.rows.reduce((s, r) => s + (r.kind === "change" ? (this.split ? Math.max(r.removed.length, r.added.length) : r.removed.length + r.added.length) : 1), 0);
      box.dataset.owners = [...new Set(seg.hunks.flatMap(h => this.ownersOf(h)))].join(" ");
      if (rows < EAGER_ROWS) this.fillBlock(box, seg);
      else {
        box.classList.add("is-pending");
        box.style.minHeight = `${count * LINE_PX + HEAD_PX}px`;
        this.lazy.set(box, seg);
        this.observer.observe(box);
      }
      rows += count;
    }
    this.pane.scrollTop = scroll;
  }
  reveal(entries) {
    for (const e of entries) {
      const seg = e.isIntersecting ? this.lazy?.get(e.target) : null;
      if (!seg) continue;
      this.lazy.delete(e.target);
      this.observer.unobserve(e.target);
      e.target.classList.remove("is-pending");
      e.target.style.minHeight = "";
      this.fillBlock(e.target, seg);
    }
  }
  caption(host) {
    const { chosen, size } = this.model, line = el(host, "div", "orbit-ui-meta orbit-changes-caption");
    if (chosen.since) el(line, "span", "orbit-changes-caption-title", t("Changes since you last looked"));
    else if (chosen.steps.length === 1) {
      const who = el(line, "span", "orbit-ui-meta-plain orbit-changes-caption-who");
      this.lanes.render(who, chosen.change.editor || "", {});
      el(who, "span", "orbit-changes-caption-title", this.lanes.name(chosen.change.editor || ""));
    } else el(line, "span", "orbit-changes-caption-title", [...new Set(chosen.steps.map(s => this.lanes.name(s.editor || "")))].join(sep()));
    const count = chosen.since ? this.unseen.length : chosen.steps.length, first = chosen.steps.at(-1), last = chosen.steps[0];
    if (count > 1) el(line, "span", "", t("{count} changes", { count }));
    const span = count > 1 && first !== last, startAt = first?.firstAt || first?.at;
    const time = el(line, "time", "", span ? `${relativeTime(timeOf(startAt))} – ${relativeTime(timeOf(last.at))}` : relativeTime(timeOf(chosen.change.at)));
    time.title = span ? `${exactTime(timeOf(startAt))} – ${exactTime(timeOf(last.at))}` : exactTime(timeOf(chosen.change.at));
    stats(line, size);
  }
  properties(host, list) {
    if (!list.length) return;
    const row = el(host, "div", "orbit-changes-props"), { chip } = require("../ui/controls");
    el(row, "span", "orbit-changes-props-label", t("Properties"));
    for (const i of list) {
      const val = i.kind === "list" ? [...i.added.map(x => `+ ${x}`), ...i.removed.map(x => `− ${x}`)].join(" ")
        : i.kind === "added" ? `+ ${i.to}` : i.kind === "removed" ? `− ${i.from}` : `${i.from} → ${i.to}`;
      const node = chip(row, { text: i.key, tone: "gray", title: `${i.key}: ${val}` });
      node.classList.add("orbit-changes-prop");
      node.dataset.key = i.key;
      node.firstElementChild?.classList.add("orbit-changes-prop-key");
      el(node, "span", "orbit-changes-prop-value", val);
    }
  }
  fillBlock(box, seg) {
    const { diff } = this.model, head = el(box, "div", "orbit-changes-context"), trail = seg.trail;
    head.appendChild(this.glyph("hash"));
    el(head, "span", "orbit-changes-trail", trail.length ? `${trail.length > 2 ? "… › " : ""}${trail.slice(-2).join(" › ")}` : titleOf(this.path));
    const owners = [...new Set(seg.hunks.flatMap(h => this.ownersOf(h)))];
    if (this.model.owners.only === undefined && owners.length) avatarStack(head, owners, { renderPerson: (p, l) => this.lanes.render(p, l, {}) });
    const added = new Map(), removed = new Map();
    for (const h of seg.hunks) for (const pair of hunkWords(diff, h) || []) { added.set(pair.b, pair.added); removed.set(pair.a, pair.removed); }
    for (const row of seg.rows) {
      if (row.kind === "context") { this.line(box, "context", row.a, row.b, diff.b[row.b]); continue; }
      if (!this.split) {
        for (const a of row.removed) this.line(box, "removed", a, -1, diff.a[a], removed.get(a));
        for (const b of row.added) this.line(box, "added", -1, b, diff.b[b], added.get(b));
        continue;
      }
      for (let k = 0; k < Math.max(row.removed.length, row.added.length); k++) {
        const a = row.removed[k], b = row.added[k], pair = el(box, "div", "orbit-changes-pair");
        this._cell(pair, "orbit-changes-half", a === undefined ? "empty" : "removed", a, diff.a[a], removed.get(a));
        this._cell(pair, "orbit-changes-half", b === undefined ? "empty" : "added", b, diff.b[b], added.get(b));
      }
    }
  }
  _cell(parent, cls, kind, idx, text = "", ranges = null, showNum = true) {
    const node = el(parent, "div", `${cls} is-${kind}`);
    el(node, "span", "orbit-changes-sign", kind === "added" ? "+" : kind === "removed" ? "−" : "");
    el(node, "span", "orbit-changes-num", showNum && kind !== "empty" && Number.isInteger(idx) && idx >= 0 ? String(idx + 1) : "");
    if (kind === "empty") el(node, "span", "orbit-changes-text");
    else lineText(node, text ?? "", ranges, kind === "added" ? "ins" : "del");
  }
  line(parent, kind, a, b, text, ranges) {
    if (this.split) {
      const p = el(parent, "div", "orbit-changes-pair");
      this._cell(p, "orbit-changes-half", "context", a, text);
      this._cell(p, "orbit-changes-half", "context", b, text);
      return;
    }
    this._cell(parent, "orbit-changes-line", kind, b, text, ranges, kind !== "removed");
  }
  fold(host, seg) {
    const { diff } = this.model, holder = el(host, "div", "orbit-changes-fold-run");
    const upper = el(holder, "div", "orbit-changes-unfolded");
    const btn = button(holder, { icon: "unfold-vertical", label: " ", variant: "quiet" });
    const lower = el(holder, "div", "orbit-changes-unfolded");
    btn.classList.add("orbit-changes-fold");
    btn.dataset.action = "unfold";
    const label = btn.lastChild;
    label?.classList?.add("orbit-changes-fold-label");
    let from = seg.from, to = seg.to;
    const show = (p, s, e, before = null) => {
      const frag = p.ownerDocument.createDocumentFragment();
      for (let j = s; j < e; j++) this.line(frag, "context", this.old[j], j, diff.b[j]);
      p.insertBefore(frag, before);
    };
    const update = () => {
      const left = to - from;
      label.textContent = t("{count} unchanged lines", { count: left });
      btn.dataset.hidden = String(left);
      btn.setAttribute("aria-label", t("{count} unchanged lines. Show {more} more.", { count: left, more: Math.min(UNFOLD, left) }));
    };
    btn.addEventListener("click", () => {
      if (to - from <= UNFOLD) { show(upper, from, to); holder.replaceChildren(...upper.childNodes, ...lower.childNodes); return; }
      if (seg.leading) { show(lower, to - UNFOLD, to, lower.firstChild); to -= UNFOLD; }
      else if (seg.trailing) { show(upper, from, from + UNFOLD); from += UNFOLD; }
      else { show(upper, from, from + UNFOLD / 2); show(lower, to - UNFOLD / 2, to, lower.firstChild); from += UNFOLD / 2; to -= UNFOLD / 2; }
      update();
    });
    update();
  }
  async highlight() {
    const chosen = this.selection();
    if (!chosen) return false;
    let ok = false;
    const read = this.source ? { read: c => this.sourceSession().then(s => s.read(c)), valid: c => this.source.valid(c) } : {};
    try { ok = await runBusy(this.highlightButton, () => revealChange(this.app, chosen.change, { path: this.path, git: this.git || null, ...read })); }
    catch (err) { this._report("info", "changes.highlight-failed", err); }
    if (!ok && !this.closed) new Notice(t("Nothing to highlight: these changes are no longer in the note, or only properties changed."));
    return ok;
  }
};

module.exports = { changesViewClass, renamedPath, CHANGES_TEXT_CACHE_BYTES };
