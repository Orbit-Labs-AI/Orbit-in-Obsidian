"use strict";
const { MarkdownView } = require("obsidian");
const { execFile } = require("node:child_process");
const { t, language } = require("../orbit-core/runtime/i18n");

const _m = Object.create(null);
const mod = (k, fn) => (_m[k] ||= fn());
const L = {
  login: () => mod("login", () => require("../orbit-core/runtime/login")),
  layout: () => mod("layout", () => require("./store-layout")),
  vp: () => mod("vp", () => require("./vault-paths")),
  md: () => mod("md", () => require("./markdown")),
  fences: () => mod("fences", () => require("../orbit-core/markdown/fences")),
  meta: () => mod("meta", () => require("./document-metadata")),
  people: () => mod("people", () => require("./people")),
  props: () => mod("props", () => require("./properties")),
  review: () => mod("review", () => require("./review-state")),
  dates: () => mod("dates", () => require("../orbit-core/runtime/dates")),
  folders: () => mod("folders", () => require("./member-folders")),
  perm: () => mod("perm", () => require("./permissions")),
  liveEd: () => mod("liveEd", () => require("../orbit-core/ui/live-editor")),
  kitCss: () => mod("kitCss", () => {
    const rt = require("../orbit-core/ui/kit-styles-runtime");
    if (!rt.KIT_LAYER_SOURCES.people.length) {
      rt.registerKitLayer("people", [() => require("../orbit-core/styles/collab-people.css")]);
    }
    return rt;
  }),
  uiKit: () => mod("uiKit", () => require("../orbit-core/ui/ui-kit")),
  git: () => mod("git", () => require("../orbit-core/node/git-history")),
  startup: () => mod("startup", () => require("../orbit-core/runtime/startup")),
  guard: () => mod("guard", () => require("../orbit-core/runtime/post-processor")),
  openNote: () => mod("openNote", () => require("../orbit-core/storage/open-editor")),
  docs: () => mod("docs", () => require("../orbit-core/collab/document-store")),
};

const STAGE_MILESTONES = Object.freeze({ journal: "identity:journal", workspace: "identity:workspace" });
const STAGE_ISSUES = Object.freeze({ workspace: "workspace-start", join: "member-join" });
const STAGE_RETRY_EVENTS = Object.freeze(["orbit-identity:changed", "orbit-collab:changed", "orbit-workspace:changed"]);
const DECORATE_EVENTS = Object.freeze(["orbit-identity:changed", "orbit-access:changed", "orbit-workspace:changed", "orbit-collab:changed", "orbit-language:changed"]);
const SPLIT_VIEW_LOAD_WAIT_MS = 30000;
const CONTRIBUTION_DELAY = 1500;
const TRACKED_TTL_MS = 5000;
const FOCUS_RETURN_MS = 3000;
const EPISODE_QUIET = 18e5;

const has = (fm, k) => Object.prototype.hasOwnProperty.call(fm, k);
const hasAttribution = fm => ["Author", "orbit_author", "author", "authors"].some(k => has(fm, k));
const managedKind = (fm, p = "") => Boolean(L.props().boardKindOf(p, fm));
const hasOwner = fm => has(fm, "Owner") || has(fm, "orbit_owner");
const authorRevision = fm => JSON.stringify(["Author", "orbit_author", "author", "authors", "Owner", "orbit_owner"].map(k => [k, has(fm, k), fm[k]]));
const drawing = (p, fm) => /\.excalidraw\.md$/i.test(p || "") || (fm != null && has(fm, "excalidraw-plugin"));
const broadcastRevision = () => `all:${language()}`;
const dateText = v => (v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString().slice(0, 10) : String(v ?? ""));
const loginOf = v => (typeof v === "string" ? v.trim().replace(/^@/, "").toLowerCase() : "");
const localDate = () => L.dates().todayIso();
const foldPath = v => String(v ?? "").normalize("NFC").toLowerCase();
const normLF = s => L.openNote().plain(s);
const listOf = v => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);
const refused = (message, code) => require("../orbit-core/runtime/request-errors").requestRefusal(message, code);
const peopleChange = (shown, chosen) => ({ add: chosen.filter(l => !shown.includes(l)), remove: shown.filter(l => !chosen.includes(l)) });
const accessBlocks = v => Boolean(v && !v.ok && (v.enforced || v.reason === "loading" || v.reason === "protected"));
const refusal = (p, r) => new Error(
  t("The properties of {path} were left as they are because of {reason}. Fix them by hand.", {
    path: p, reason: t(L.props().REFUSALS[r] || L.props().REFUSALS.syntax),
  }),
);
const excludedFolderOf = (folders, p) => {
  const lo = foldPath(p);
  return (folders || []).some(f => {
    const s = foldPath(String(f).trim().replace(/^\/+|\/+$/g, ""));
    return Boolean(s) && (lo === s || lo.startsWith(`${s}/`));
  });
};
const authorsUnreadable = fm => {
  if (!has(fm, "Author") && (has(fm, "author") || has(fm, "authors"))) return true;
  try { L.meta().canonicalAuthors(fm); return false; } catch { return true; }
};
const controlButton = c => c.querySelector(":scope > button.orbit-person") || c.querySelector("button.orbit-person") || c.querySelector("button");
function removePeopleControls(root) {
  root?.querySelectorAll?.(".orbit-author-control").forEach(el => el.remove());
  root?.querySelectorAll?.(".orbit-property-person").forEach(el => el.classList.remove("orbit-property-person"));
}
function focusControl(c) {
  const b = controlButton(c);
  if (!b) return false;
  b.focus({ preventScroll: true });
  return b.ownerDocument.activeElement === b;
}
const newPage = (properties, actor) => Object.fromEntries(
  Object.entries(L.props().pageProperties(actor)).filter(([k]) => k === "Author" || !has(properties, k) || (k === "Owner" && !hasOwner(properties))),
);
const plainProps = fm => JSON.stringify(Object.entries(fm || {}).map(([k, v]) => [k, v instanceof Date ? dateText(v) : v]));

function finalCallout(text, result, final) {
  if (!final || result.refused) return result;
  const { legacyReview, reviewState, recolor } = L.review();
  const fm = L.props().parse(text).frontmatter;
  const info = legacyReview(fm) ? reviewState(fm) : null;
  if (!info) return result;
  const next = recolor(result.text, info.state, info.decisionId);
  return next === result.text ? result : { ...result, text: next, changed: next !== text, changes: [...result.changes, { key: null, what: "callout" }] };
}

function contributedProperties(fm, actor, today, { people = true, path = "" } = {}) {
  if (!fm || typeof fm !== "object" || Array.isArray(fm) || managedKind(fm, path) || drawing(path, fm)) return null;
  const next = { ...fm };
  let changed = false;
  if (people && !authorsUnreadable(fm)) {
    const authors = L.meta().canonicalAuthors(fm);
    if (!authors.includes(actor)) {
      next.Author = [...authors, actor];
      changed = true;
      const owner = L.meta().documentOwner(fm);
      if (!hasOwner(fm) && owner) next.Owner = owner;
    }
  }
  if (dateText(fm.updated) !== today) { next.updated = today; changed = true; }
  return changed ? L.props().ordered(next) : null;
}

function revertedFrontmatter(fm, end, applied, actor, nextChar = "") {
  if (!end || !applied) return null;
  const { before, wrote, front } = applied, bare = !front || front === "\uFEFF";
  const asBefore = { to: end + (!bare ? 0 : nextChar === "\r" ? 2 : Number(nextChar === "\n")), insert: front };
  if (plainProps(L.props().ordered(fm)) === plainProps(wrote)) return asBefore;
  const next = { ...fm };
  let touched = false;
  const hasActor = v => listOf(v).some(x => loginOf(x) === actor);
  if (!hasActor(before.Author) && hasActor(wrote.Author) && hasActor(next.Author)) {
    const rest = listOf(next.Author).filter(v => loginOf(v) !== actor);
    if (!rest.length && !has(before, "Author")) delete next.Author;
    else next.Author = rest;
    touched = true;
  }
  if (has(wrote, "updated") && dateText(wrote.updated) !== dateText(before.updated) && dateText(next.updated) === dateText(wrote.updated)) {
    if (has(before, "updated")) next.updated = dateText(before.updated);
    else delete next.updated;
    touched = true;
  }
  for (const k of ["added", "Owner"]) {
    if (!has(before, k) && has(wrote, k) && has(next, k) && dateText(next[k]) === dateText(wrote[k])) { delete next[k]; touched = true; }
  }
  if (!touched) return null;
  if (!Object.keys(next).length && bare) return asBefore;
  return { patch: Object.fromEntries(["Author", "updated", "added", "Owner"].filter(k => has(fm, k) || has(next, k)).map(k => [k, has(next, k) ? next[k] : undefined])) };
}

function frontmatterEnd(doc) {
  if (doc.lines < 2 || doc.line(1).text.replace(/\r$/, "").replace(/^\uFEFF/, "") !== "---") return 0;
  for (let n = 2, last = Math.min(doc.lines, 2000); n <= last; n++) {
    const line = doc.line(n).text.replace(/\r$/, "");
    if (line === "---" || line === "...") return doc.line(n).to;
  }
  return 0;
}

function textFrontmatterEnd(text) {
  const src = String(text ?? ""), nl0 = src.indexOf("\n");
  if (nl0 < 0 || src.slice(0, nl0).replace(/\r$/, "").replace(/^\uFEFF/, "") !== "---") return 0;
  for (let n = 1, off = nl0 + 1; n < 2000 && off <= src.length; n++) {
    const nl = src.indexOf("\n", off), end = nl < 0 ? src.length : nl;
    const line = src.slice(off, end).replace(/\r$/, "");
    if (line === "---" || line === "...") return end;
    if (nl < 0) break;
    off = nl + 1;
  }
  return 0;
}

const bodyOf = (text, end) => (end ? text.slice(end).replace(/^\r?\n/, "") : text);
const docBody = doc => bodyOf(doc.toString(), frontmatterEnd(doc));

function contributionExtension(extension) {
  let EditorView, editorInfoField;
  try { ({ EditorView } = require("@codemirror/view")); ({ editorInfoField } = require("obsidian")); } catch { return null; }
  if (!EditorView?.updateListener || !editorInfoField) return null;
  const typed = tr => ["input", "delete", "undo", "redo", "move"].some(ev => tr.isUserEvent(ev));
  const inBody = tr => {
    const end = frontmatterEnd(tr.startState.doc);
    let hit = false;
    tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      if (end > 0) { if (fromA > end) hit = true; return; }
      if (fromA === 0 && toA === 0 && toB > fromB) {
        const ins = tr.state.doc.sliceString(fromB, toB);
        const m = /^(?:\uFEFF)?---\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)(?:\r?\n|$)/.exec(ins);
        if (m && m[0].length === ins.length) return;
      }
      hit = true;
    });
    return hit;
  };
  return EditorView.updateListener.of(update => {
    if (!update.docChanged || extension.disposed) return;
    const file = update.state.field(editorInfoField, false)?.file;
    if (!file) return;
    let body = false;
    for (const tr of update.transactions) {
      if (!tr.docChanged || tr.isUserEvent("orbit.contributors")) continue;
      if (tr.isUserEvent("set")) {
        const ep = extension.episodes.get(file);
        if (!ep || ep.ended) continue;
        const other = ep.source.deref() !== update.view;
        if (other && tr.state.doc.eq?.(ep.typed)) continue;
        const next = docBody(tr.state.doc);
        if (other && next === docBody(ep.typed)) continue;
        if (next === docBody(tr.startState.doc)) continue;
        extension.externalChange(file, tr.startState.doc);
      } else if (inBody(tr)) {
        if (!typed(tr)) extension.externalChange(file, tr.startState.doc);
        else if (update.view.hasFocus) { extension.typedChange(file, tr, update.view); body = true; }
      }
    }
    if (body) extension.queueContribution(file);
  });
}

const memberSpans = (text, members) => {
  const known = new Set(members.map(m => m.id));
  return L.md().mentionSpans(text, members).filter(s => (s.all ? known.size > 0 : known.has(s.login)));
};

function liveMentionExtension(extension) {
  let ViewPlugin, Decoration, WidgetType, StateEffect, RangeSet, syntaxTree, editorLivePreviewField, editorInfoField;
  try {
    ({ ViewPlugin, Decoration, WidgetType } = require("@codemirror/view"));
    ({ StateEffect, RangeSet } = require("@codemirror/state"));
    ({ syntaxTree } = require("@codemirror/language"));
    ({ editorLivePreviewField, editorInfoField } = require("obsidian"));
  } catch { return null; }
  if (!ViewPlugin || !Decoration || !StateEffect || !syntaxTree || !editorLivePreviewField || !editorInfoField) return null;
  const { parseFenceOpen, isFenceClose } = L.fences();
  const { personColor, personTitle } = L.people();
  const { ensureKitStyles } = L.kitCss();
  const refresh = StateEffect.define(), rescan = StateEffect.define();
  const LITERAL_NODE = /code|fence|frontmatter|yaml|comment|link|url|math|html/i, RANGE_MAX_EXTEND = 65536;

  let drawnFor = "";
  extension.mentionViews = new Set();
  extension.refreshMentions = () => {
    const rev = JSON.stringify([extension.plugin.getMembers().map(m => [m.id, m.label, m.aliases]), extension.plugin.settings?.excludedFolders, extension.disposed, language()]);
    if (rev === drawnFor) return;
    drawnFor = rev;
    for (const v of extension.mentionViews) v.dispatch({ effects: refresh.of(null) });
  };
  const makePill = (view, cls, text, label, onClick, extra) => {
    ensureKitStyles(view.dom, "people");
    const n = view.dom.ownerDocument.createElement("span");
    n.className = cls;
    n.textContent = text;
    n.setAttribute("role", "button");
    n.setAttribute("aria-label", label);
    extra?.(n);
    n.addEventListener("mousedown", e => e.preventDefault());
    n.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); onClick(); });
    return n;
  };
  const Pill = typeof WidgetType === "function" ? class extends WidgetType {
    constructor(login, label, hue) { super(); Object.assign(this, { login, label, hue }); }
    eq(o) { return o.login === this.login && o.label === this.label && o.hue === this.hue; }
    toDOM(v) {
      return makePill(v, "orbit-mention-live orbit-mention-pill", `@${this.label || this.login}`, personTitle(this.login, this.label), () => extension.openMember(this.login), n => {
        n.style.setProperty("--orbit-person-hue", String(this.hue));
        n.dataset.orbitLogin = this.login;
      });
    }
  } : null;
  const AllPill = Pill && class extends WidgetType {
    constructor(label) { super(); this.label = label; }
    eq(o) { return o.label === this.label; }
    toDOM(v) {
      return makePill(v, "orbit-mention-live orbit-mention-pill orbit-mention-all", this.label, t("Mention of all members"), () => extension.openBroadcast(), n => { n.dataset.orbitAll = "true"; });
    }
  };
  const isEmbedded = v => {
    const facet = L.liveEd().getLiveEditorFacet();
    if (facet && typeof v?.state?.facet === "function") try { if (v.state.facet(facet)) return true; } catch {}
    return Boolean(v?.dom?.closest?.(".orbit-live-editor"));
  };
  const mergeRanges = ranges => {
    if (ranges.length <= 1) return ranges;
    const s = [...ranges].sort((a, b) => a.from - b.from || a.to - b.to);
    const out = [{ from: s[0].from, to: s[0].to }];
    for (let i = 1; i < s.length; i++) {
      const prev = out.at(-1);
      if (s[i].from <= prev.to) prev.to = Math.max(prev.to, s[i].to);
      else out.push({ from: s[i].from, to: s[i].to });
    }
    return out;
  };
  const scanFences = (lines, st = { fence: null, fenceFrom: 0, inMath: false, mathFrom: 0, inComment: false, commentFrom: 0 }) => {
    for (const item of lines) {
      const text = typeof item === "string" ? item : item.text, from = typeof item === "string" ? 0 : item.from;
      if (st.fence) { if (isFenceClose(text, st.fence)) st.fence = null; continue; }
      if (st.inMath) { if (/^\s*\$\$\s*$/.test(text)) st.inMath = false; continue; }
      if (st.inComment) { if (text.includes("-->")) st.inComment = false; continue; }
      const opened = parseFenceOpen(text);
      if (opened) { st.fence = opened; st.fenceFrom = from; continue; }
      if (/^ {0,3}\$\$/.test(text)) { if (!/^\s*\$\$.+\$\$\s*$/.test(text)) { st.inMath = true; st.mathFrom = from; } continue; }
      if (/^\s*<!--/.test(text) && !text.includes("-->")) { st.inComment = true; st.commentFrom = from; }
    }
    return st;
  };
  const openStart = s => (s.fence ? s.fenceFrom : s.inMath ? s.mathFrom : s.inComment ? s.commentFrom : -1);
  const expandRanges = (doc, visible, tree) => {
    const docLen = Number(doc?.length) || 0;
    if (!docLen || !Array.isArray(visible) || !visible.length) return [];
    if (typeof doc.sliceString !== "function" || typeof doc.lineAt !== "function") return [{ from: 0, to: docLen }];
    const out = [];
    for (const vis of visible) {
      let from = Math.max(0, Math.min(docLen, vis.from)), to = Math.max(from, Math.min(docLen, vis.to));
      try { from = doc.lineAt(from).from; to = doc.lineAt(to).to; } catch {}
      if (typeof tree?.resolveInner === "function") {
        for (const pos of [from, to]) for (const bias of [1, -1]) {
          for (let n = tree.resolveInner(pos, bias); n; n = n.parent) if (LITERAL_NODE.test(n.name)) {
            if (n.from < from && from - n.from <= RANGE_MAX_EXTEND) from = n.from;
            if (n.to > to && n.to - to <= RANGE_MAX_EXTEND) to = n.to;
          }
        }
      }
      if (typeof doc.line === "function") {
        try {
          const sl = doc.lineAt(from).number, el = doc.lineAt(to).number, maxL = typeof doc.lines === "number" ? doc.lines : el;
          if (sl > 1) {
            const back = Math.max(1, sl - 100), pre = [];
            for (let ln = back; ln < sl; ln++) pre.push(doc.line(ln));
            const at = openStart(scanFences(pre));
            if (at >= 0) from = Math.min(from, at);
            if (back === 1 && pre.length && pre[0].text.trim() === "---" && !pre.slice(1).some(l => /^(?:---|\.\.\.)\s*$/.test(l.text))) from = 0;
          }
          const cs = scanFences(doc.sliceString(from, to).split(/\r?\n/));
          if (openStart(cs) >= 0) {
            for (let ln = el + 1, budget = 0; ln <= maxL && budget < RANGE_MAX_EXTEND; ln++) {
              const line = doc.line(ln);
              budget += line.length + 1;
              to = line.to;
              scanFences([line], cs);
              if (openStart(cs) < 0) break;
            }
          }
        } catch {}
      }
      out.push({ from, to });
    }
    return mergeRanges(out);
  };
  const covers = (sc, vis) => Array.isArray(sc) && sc.length > 0 && Array.isArray(vis) && vis.every(r => sc.some(s => s.from <= r.from && r.to <= s.to));
  const scanVisible = (doc, ranges, members) => {
    if (!ranges.length) return [];
    if (typeof doc.sliceString !== "function") return memberSpans(doc.toString(), members);
    const spans = [], seen = new Set();
    for (const r of ranges) for (const sp of memberSpans(doc.sliceString(r.from, r.to), members)) {
      const from = r.from + sp.from, to = r.from + sp.to, key = `${from}:${to}:${sp.all ? "*" : sp.login}`;
      if (!seen.has(key)) { seen.add(key); spans.push({ ...sp, from, to }); }
    }
    return spans.sort((a, b) => a.from - b.from || a.to - b.to);
  };
  const build = (view, cache, { rescanSpans = false } = {}) => {
    const p = view.state.field(editorInfoField, false)?.file?.path;
    if (extension.disposed || isEmbedded(view) || !p || !extension.allowed(p) || view.state.doc.length > 1048576) return Decoration.none;
    const live = Boolean(view.state.field(editorLivePreviewField, false)), members = extension.plugin.getMembers();
    const tree = syntaxTree(view.state), visible = view.visibleRanges || [];
    if (rescanSpans || !cache.spans || !covers(cache.scannedRanges, visible)) {
      cache.scannedRanges = expandRanges(view.state.doc, visible, tree);
      cache.spans = scanVisible(view.state.doc, cache.scannedRanges, members);
    }
    const marks = [], sel = view.state.selection?.ranges || [];
    for (const sp of cache.spans) {
      if (!visible.some(r => sp.from >= r.from && sp.to <= r.to)) continue;
      let lit = false;
      for (let n = tree.resolveInner(sp.from, 1); n; n = n.parent) if (LITERAL_NODE.test(n.name)) { lit = true; break; }
      if (lit) continue;
      const editing = sel.some(r => r.from <= sp.to && r.to >= sp.from);
      if (sp.all) {
        const deco = live && AllPill && !editing
          ? Decoration.replace({ widget: new AllPill(t("@All")) })
          : Decoration.mark({ class: "orbit-mention-live orbit-mention-all", attributes: { title: t("Mention of all members"), "data-orbit-all": "true" } });
        marks.push(deco.range(sp.from, sp.to));
      } else {
        const label = members.find(m => m.id === sp.login)?.label, hue = personColor(sp.login, members);
        const deco = live && Pill && !editing
          ? Decoration.replace({ widget: new Pill(sp.login, label, hue) })
          : Decoration.mark({ class: "orbit-mention-live", attributes: { title: personTitle(sp.login, label), style: `--orbit-person-hue:${hue}`, "data-orbit-login": sp.login } });
        marks.push(deco.range(sp.from, sp.to));
      }
    }
    return Decoration.set(marks, true);
  };
  return ViewPlugin.fromClass(class {
    constructor(view) {
      Object.assign(this, { view, rescanTimer: null, destroyed: false, embedded: isEmbedded(view) });
      if (this.embedded) { this.decorations = Decoration.none; return; }
      ensureKitStyles(view.dom, "people");
      extension.mentionViews.add(view);
      this.decorations = build(view, this, { rescanSpans: true });
    }
    scheduleRescan(view) {
      clearTimeout(this.rescanTimer);
      this.rescanTimer = setTimeout(() => {
        this.rescanTimer = null;
        if (this.destroyed || extension.disposed || isEmbedded(view)) return;
        const scanned = {}, decorations = build(view, scanned, { rescanSpans: true });
        const adopt = () => { this.decorations = decorations; this.spans = scanned.spans; this.scannedRanges = scanned.scannedRanges; };
        if (typeof RangeSet?.eq === "function" && this.decorations && RangeSet.eq([this.decorations], [decorations])) { adopt(); return; }
        if (typeof view.dispatch === "function") {
          this.rescanned = { doc: view.state.doc, adopt };
          try { view.dispatch({ effects: rescan.of(true) }); return; } catch { this.rescanned = null; }
        }
        adopt();
      }, 40);
      this.rescanTimer?.unref?.();
    }
    update(update) {
      this.view = update.view || this.view;
      if (this.embedded || isEmbedded(this.view)) {
        if (!this.embedded) { this.embedded = true; clearTimeout(this.rescanTimer); this.rescanTimer = null; extension.mentionViews.delete(this.view); }
        this.decorations = Decoration.none;
        return;
      }
      const scanned = this.rescanned;
      this.rescanned = null;
      const txs = Array.isArray(update.transactions) ? update.transactions : [];
      const refreshed = txs.some(tx => tx.effects?.some(e => e.is(refresh)));
      const rescanned = txs.some(tx => tx.effects?.some(e => e.is(rescan)));
      const live = update.state.field(editorLivePreviewField, false);
      if (update.docChanged && !refreshed && !rescanned) {
        if (typeof this.decorations?.map === "function") this.decorations = this.decorations.map(update.changes);
        if (typeof update.changes?.mapPos === "function") {
          if (Array.isArray(this.spans)) {
            this.spans = this.spans.map(s => ({ ...s, from: update.changes.mapPos(s.from, 1), to: update.changes.mapPos(s.to, -1) })).filter(s => s.from < s.to);
          }
          if (Array.isArray(this.scannedRanges)) {
            this.scannedRanges = mergeRanges(this.scannedRanges.map(r => ({ from: update.changes.mapPos(r.from, -1), to: update.changes.mapPos(r.to, 1) })).filter(r => r.from < r.to));
          }
        }
        this.scheduleRescan(this.view);
        return;
      }
      if (refreshed || rescanned) { clearTimeout(this.rescanTimer); this.rescanTimer = null; this.spans = this.scannedRanges = null; }
      if (rescanned && !refreshed && scanned?.doc === update.state.doc && !update.viewportChanged && !update.selectionSet) { scanned.adopt(); return; }
      if (refreshed || rescanned || update.viewportChanged || (live && update.selectionSet) || update.startState?.field(editorLivePreviewField, false) !== live) {
        this.decorations = build(this.view, this, { rescanSpans: refreshed || rescanned });
      }
    }
    destroy() { this.destroyed = true; clearTimeout(this.rescanTimer); this.rescanTimer = null; extension.mentionViews.delete(this.view); }
  }, {
    decorations: v => v.decorations,
    eventHandlers: {
      mousedown(e) {
        const n = e.target?.closest?.(".orbit-mention-live[data-orbit-login], .orbit-mention-live[data-orbit-all]");
        if (!n || !(e.metaKey || e.ctrlKey)) return false;
        e.preventDefault();
        if (n.dataset.orbitAll) extension.openBroadcast(); else extension.openMember(n.dataset.orbitLogin);
        return true;
      },
    },
  });
}

const trackedRepos = new Map();
const provenanceError = () => new Error(t("Cannot establish local-file provenance; attribution was not written."));
const gitLsFiles = (base, args, maxBuffer, onDone) => {
  const { resolveGitShim, gitEnv } = L.git();
  execFile(resolveGitShim("git"), ["-C", base, "--literal-pathspecs", "ls-files", ...args], { timeout: 5000, maxBuffer, windowsHide: true, env: gitEnv() }, onDone);
};
function refreshTracked(base) {
  const cached = trackedRepos.get(base);
  if (cached?.promise) return cached.promise;
  let settled = false, promise = null;
  promise = new Promise((resolve, reject) => {
    gitLsFiles(base, ["-z"], 16 * 1024 * 1024, (error, stdout) => {
      settled = true;
      const cur = trackedRepos.get(base);
      if (cur && cur.promise === promise) cur.promise = null;
      if (!error) {
        const raw = Buffer.isBuffer(stdout) ? stdout.toString("utf8") : String(stdout || "");
        const set = new Set(raw.split("\0").filter(Boolean).map(i => String(i).normalize("NFC")));
        trackedRepos.set(base, { at: Date.now(), set, promise: null });
        resolve(set);
      } else { trackedRepos.delete(base); reject(provenanceError()); }
    });
  });
  if (!settled) trackedRepos.set(base, { at: cached?.at || 0, set: cached?.set || null, promise });
  return promise;
}
async function untracked(base, path, { warmOnly = false } = {}) {
  const key = String(path ?? "").normalize("NFC"), cached = trackedRepos.get(base);
  if (warmOnly && cached?.set && Date.now() - cached.at < TRACKED_TTL_MS) return !cached.set.has(key);
  if (warmOnly) { if (!cached?.promise) void refreshTracked(base).catch(() => {}); return null; }
  return !(await refreshTracked(base)).has(key);
}
function untrackedSingle(base, path) {
  return new Promise((resolve, reject) => {
    gitLsFiles(base, ["--error-unmatch", "--", String(path ?? "")], 8192, err => {
      if (!err) resolve(false);
      else if (err.code === 1) resolve(true);
      else reject(provenanceError());
    });
  });
}

class IdentityExtension {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, localCreates: new Map(), unattributed: new Map(), timers: new Map(), contributions: new Map(),
      episodes: new Map(), disposed: false, ready: false, _memberFolders: null,
      stages: new Map(), signalled: new Set(), joinQueue: Promise.resolve(),
    });
  }
  get memberFolders() { return (this._memberFolders ||= new (L.folders().MemberFolders)(this.plugin)); }
  get ws() { return this.plugin.workspaceService; }
  get vault() { return this.app.vault; }
  actor() { return this.plugin.getActor(); }
  members() { return this.plugin.api.getMembers(); }
  mdLeaves() { return this.app.workspace.getLeavesOfType?.("markdown") || []; }
  ensureMemberFolders(login) { return this.memberFolders.ensure(login); }
  allowed(p) { try { this.plugin.validateNotePath(p); return !L.layout().inStore(p); } catch { return false; } }
  pillPath(p) { if (!p) return true; try { this.plugin.validateNotePath(p); return true; } catch { return false; } }

  async start() {
    if (this.disposed) return;
    if (this.plugin.settingsTrusted === false) throw new Error(t("Repair local exclusion settings and reload Identity before automatic collaboration starts."));
    this.startedAt ??= Date.now();
    this.registerEditor();
    this.installAttribution();
    this.watchStages();
    await Promise.all([
      this.runStage("journal", () => this.plugin.refresh({ identity: !this.plugin.identityAttempted })),
      this.runStage("scope", () => this.ws.loadScope()).then(ok => (ok ? this.restoreWorkspace() : false)),
    ]);
    if (!this.disposed) await this.runStage("workspace", () => this.startWorkspace());
  }
  resume() {
    if (this.disposed) return Promise.resolve();
    if (this.resuming) { this.resumeAgain = true; return this.resuming; }
    this.resuming = (async () => {
      do {
        this.resumeAgain = false;
        if (this.stageState("journal") === "failed") await this.runStage("journal", () => this.assertJournalHealthy());
        if (this.stageState("scope") === "failed") await this.runStage("scope", () => this.reloadInvalidScope());
        if (this.stageState("workspace") === "failed") await this.runStage("workspace", () => this.rescanWorkspace());
        if (this.stageState("join") === "failed") await this.joinWhenReady();
      } while (this.resumeAgain && !this.disposed);
    })().finally(() => { this.resuming = null; });
    return this.resuming;
  }
  stageState(name) { return this.stages.get(name)?.state || "idle"; }
  runStage(name, work) {
    const cur = this.stages.get(name);
    if (cur && cur.state !== "failed") return cur.promise;
    const stage = { state: "running", error: cur?.error || null, promise: null };
    this.stages.set(name, stage);
    stage.promise = Promise.resolve().then(work).then(() => {
      if (this.disposed) return false;
      stage.state = "done"; stage.error = null;
      if (STAGE_ISSUES[name]) this.plugin.setIssue?.(STAGE_ISSUES[name], null);
      if (name === "journal") this.ready = true;
      if (STAGE_MILESTONES[name]) this.milestone(STAGE_MILESTONES[name], true);
      if (name === "journal" || name === "scope") void this.joinWhenReady();
      return true;
    }, err => {
      if (this.disposed) return false;
      stage.state = "failed"; stage.error = err;
      if (STAGE_ISSUES[name]) { this.reportingStage = true; try { this.quiet(STAGE_ISSUES[name], err); } finally { this.reportingStage = false; } }
      return false;
    });
    return stage.promise;
  }
  milestone(name, reached) {
    try {
      const sched = L.startup().startupScheduler(this.app);
      if (reached) { sched.signal(name); this.signalled.add(name); }
      else { sched.reset(name); this.signalled.delete(name); }
    } catch (e) { this.plugin.logger?.warn?.("identity.milestone-failed", { milestone: name, error: e?.message }); }
  }
  watchStages() {
    if (this.stagesWatched || this.disposed) return;
    this.stagesWatched = true;
    for (const ev of STAGE_RETRY_EVENTS) {
      this.plugin.registerEvent(this.app.workspace.on(ev, () => {
        if (this.disposed || this.retryQueued || this.reportingStage || ![...this.stages.values()].some(s => s.state === "failed")) return;
        this.retryQueued = true;
        queueMicrotask(() => { this.retryQueued = false; void this.resume(); });
      }));
    }
  }
  assertJournalHealthy() {
    const p = this.plugin;
    if (p.journalError || p.identityError || p.journal?.errors?.().length) throw this.stages.get("journal")?.error || new Error(p.journalError || p.identityError);
  }
  async reloadInvalidScope() { if (this.ws.scopeError) await this.ws.loadScope(); if (this.ws.scopeError) throw new Error(this.ws.scopeError); }
  async restoreWorkspace() {
    if (this.disposed || typeof this.ws?.restore !== "function") return false;
    try {
      const ok = await this.ws.restore();
      if (ok && !this.disposed) this.milestone(STAGE_MILESTONES.workspace, true);
      return Boolean(ok);
    } catch (e) { this.plugin.logger?.warn?.("identity.workspace-restore-failed", { error: e?.message || "Error" }); return false; }
  }
  async startWorkspace() {
    try { await this.ws.start(); }
    catch (e) { if (this.disposed || this.ws.scopeError || typeof this.ws.scan !== "function") throw e; await this.ws.scan(); this.ws.schedulePacking?.(); }
  }
  async rescanWorkspace() { if (this.ws.scopeError) await this.ws.loadScope(); await this.ws.scan(); this.ws.schedulePacking?.(); }
  joinWhenReady() {
    return !this.disposed && this.stageState("journal") === "done" && this.stageState("scope") === "done"
      ? this.runStage("join", () => this.joinStage()) : Promise.resolve(false);
  }
  async joinStage() {
    const known = new Set(this.ws?.personalPaths || []);
    await this.join();
    if (this.disposed || this.stageState("workspace") === "idle") return;
    if ([...(this.ws?.personalPaths || [])].some(p => !known.has(p) && !this.ws.documents?.has?.(p))) this.ws.schedule?.();
  }

  registerEditor() {
    if (this.editorRegistered || this.disposed) return;
    this.editorRegistered = true;
    this.plugin.registerEditorSuggest(new (L.people().MentionSuggest)(this.app));
    this.plugin.registerMarkdownPostProcessor(L.guard().guardedPostProcessor(this.app, this.plugin.manifest?.id || "orbit-identity", (el, ctx) => this.renderMentions(el, ctx)));
    for (const ext of [liveMentionExtension(this), contributionExtension(this)]) {
      if (ext && typeof this.plugin.registerEditorExtension === "function") this.plugin.registerEditorExtension(ext);
    }
    this.plugin.registerEvent(this.app.workspace.on("layout-change", () => { this.queueDecorate(); this.closeEpisodes(); }));
    this.plugin.registerEvent(this.app.workspace.on("file-open", () => this.queueDecorate()));
    this.plugin.registerEvent(this.app.metadataCache.on("changed", file => this.queueDecorate(file?.path)));
    for (const ev of DECORATE_EVENTS) this.plugin.registerEvent(this.app.workspace.on(ev, () => this.queueDecorate()));
    this.observer = new MutationObserver(recs => {
      const views = new Set();
      for (const r of recs) {
        const hit = [...r.addedNodes].some(n => n.nodeType === 1 && !n.closest?.(".orbit-author-control, .orbit-person, .orbit-mention-live") && !n.classList?.contains("orbit-author-control"));
        if (!hit) continue;
        const v = this.observedViews.get(r.target.closest?.(".metadata-container, .view-header-title-container") || r.target);
        if (v) views.add(v);
      }
      for (const v of views) if (this.drawView(v, true)) this.decorateView(v);
    });
    this.observedViews = new WeakMap();
    this.observed = new WeakSet();
    this.queueDecorate();
  }
  installAttribution() {
    if (this.attributionInstalled || this.disposed) return;
    this.attributionInstalled = true;
    const ext = this, vault = this.vault, { hiddenPath } = L.md();
    this.originalCreate = vault.create;
    this.wrappedCreate = async function (p, data, ...args) {
      const intent = { actor: ext.actor(), file: null, path: p };
      if (!ext.disposed && ext.allowed(p)) ext.localCreates.set(p, intent);
      try {
        const contents = ext.localCreates.get(p) === intent ? await ext.withCreationProperties(p, data, intent) : data;
        const file = await ext.originalCreate.call(this, p, contents, ...args);
        if (ext.localCreates.get(p) === intent && file.path === p && vault.getAbstractFileByPath(p) === file) {
          intent.file = file;
          if (intent.injected) { ext.watchTemplate(file, intent); void ext.created(file, intent).catch(e => ext.quiet("attribution-check", e)); }
          else if (intent.tracked) ext.clearIntent(p);
          else ext.schedule(file);
        } else if (ext.localCreates.get(p) === intent) ext.localCreates.delete(p);
        return file;
      } catch (e) { if (ext.localCreates.get(p) === intent) ext.localCreates.delete(p); throw e; }
    };
    vault.create = this.wrappedCreate;
    this.plugin.registerEvent(vault.on("modify", file => {
      if (this.unattributed.has(file)) void this.checkAttribution(file);
    }));
    this.plugin.registerEvent(vault.on("rename", (file, old) => {
      if (this.unattributed.has(file)) void this.checkAttribution(file);
      if (hiddenPath(old) && hiddenPath(file.path)) return;
      const intent = this.localCreates.get(old);
      this.clearIntent(old);
      if (intent?.file !== file || !this.allowed(file.path)) return;
      this.localCreates.set(file.path, intent);
      if (intent.original !== undefined) intent.free = untrackedSingle(vault.adapter.getBasePath(), file.path).catch(() => false);
      this.schedule(file);
    }));
    this.plugin.registerEvent(vault.on("delete", file => {
      if (this.unattributed.delete(file)) this.showUnattributed();
      if (!hiddenPath(file.path)) { this.clearIntent(file.path); this.episodes.delete(file); }
    }));
  }
  quiet(key, err) { if (typeof this.plugin.setIssue === "function") this.plugin.setIssue(key, err); else this.plugin.notifyError(err); }
  join() { const run = this.joinQueue.then(() => this.joinOnce()); this.joinQueue = run.catch(() => {}); return run; }
  async joinOnce() {
    const actor = this.actor();
    if (!actor) return;
    if (!this.plugin.journal.get("member", actor)) await this.plugin.mutate("member", actor, { label: actor });
    await this.syncFolders(actor);
    this.plugin.changed();
  }
  labelOf(login) { return this.plugin.getMembers().find(m => m.id === login)?.label || login; }
  async syncFolders(login) {
    clearTimeout(this.folderTimer);
    this.folderTimer = null;
    try {
      const rule = this.excludedRule = this.memberFolders.exclusion?.(login, this.labelOf(login)) || "";
      if (rule) {
        this.memberFolders.renaming = false;
        throw new Error(
          t("Your member task files are excluded by “{rule}”, so Orbit cannot create or update your task list and personal board. Remove that exclusion from the shared scope or Identity settings.", { rule }),
        );
      }
      await this.ensureMemberFolders(login);
      await this.ws.ensurePersonalTasks?.(login);
      this.plugin.folderError = "";
      this.folderFailures = 0;
      this.folderLabel = this.labelOf(login);
      if (this.plugin.isAdmin?.(login)) {
        try {
          const r = await this.memberFolders.relocateMembers(login);
          if (r.relocated || r.upgraded || r.failed) this.plugin.logger?.info?.("member-folders.relocated", r);
        } catch (e) { this.plugin.logger?.warn?.("member-folders.relocate-failed", { error: e?.name || "Error" }); }
      }
    } catch (e) { this.folderBlocked(login, e); }
  }
  folderBlocked(login, error) {
    if (this.disposed) return;
    const msg = t(error.message);
    this.plugin.folderError = this.memberFolders.renaming ? t("Folder rename pending: {error} Orbit retries automatically.", { error: msg }) : msg;
    this.folderFailures = (this.folderFailures || 0) + 1;
    clearTimeout(this.folderTimer);
    this.folderTimer = setTimeout(() => {
      this.folderTimer = null;
      if (!this.disposed && !this.plugin.disposed && this.actor() === login) void this.syncFolders(login).then(() => this.plugin.changed());
    }, error.retryAfter || Math.min(300000, 15000 * 2 ** Math.min(this.folderFailures - 1, 5)));
    this.folderTimer?.unref?.();
  }
  foldersStale() {
    const actor = this.actor();
    if (this.ready && actor && this.excludedRule && !this.memberFolders.exclusion?.(actor, this.labelOf(actor))) return true;
    return this.ready && !this.folderTimer && Boolean(actor) && this.folderLabel !== undefined && this.labelOf(actor) !== this.folderLabel;
  }
  openMember(login, panel) {
    if (this.disposed || this.plugin.disposed) return;
    const board = this.app.plugins?.plugins?.["orbit-board"]?.api, card = () => this.plugin.openMemberProfile?.(login);
    if (typeof board?.openForMember !== "function") { card(); return; }
    Promise.resolve().then(() => (panel ? board.openForMember(login, panel) : board.openForMember(login))).catch(card);
  }
  openBroadcast() { const a = this.actor?.(); if (a) this.openMember(a, "mentions"); }
  schedule(file) {
    if (!file || this.disposed) return;
    const p = file.path;
    clearTimeout(this.timers.get(p));
    this.timers.set(p, setTimeout(() => {
      this.timers.delete(p);
      void this.attribute(file).then(() => this.plugin.setIssue?.("attribution-check", null), e => this.quiet("attribution-check", e));
    }, 1500));
  }
  clearIntent(p) { clearTimeout(this.timers.get(p)); this.timers.delete(p); this.localCreates.delete(p); }

  needsAttribution(fm, p, section) {
    return !managedKind(fm, p) && !drawing(p, fm) && !this.ws.personalPaths?.has(p) && (section === "agent" ? !fm.added || !fm.updated : !hasAttribution(fm));
  }
  async checkAttribution(file, text) {
    if (this.disposed) return;
    if (!this.allowed(file.path)) { if (this.unattributed.delete(file)) this.showUnattributed(); return; }
    const check = {};
    this.unattributed.set(file, check);
    let read;
    try { read = L.props().parse(text ?? await this.vault.read(file)); } catch {}
    if (this.disposed || this.unattributed.get(file) !== check) return;
    const p = file.path;
    if (this.vault.getAbstractFileByPath(p) !== file || (read && !read.refused && !this.needsAttribution(read.frontmatter, p, this.sectionOf(p)))) this.unattributed.delete(file);
    this.showUnattributed();
  }
  showUnattributed() {
    const paths = [...this.unattributed.keys()].map(file => file.path).reverse();
    if (!paths.length) { this.plugin.setIssue?.("attribution", null); return; }
    this.quiet("attribution", new Error(paths.length === 1
      ? t("Orbit could not add properties to {path} in time. Your note is safe; add the properties by hand.", { path: paths[0] })
      : t("Orbit could not add properties to these notes in time: {paths}. Your notes are safe; add the properties by hand.", { paths: paths.join(", ") })));
  }

  async attribute(file) {
    const p = file.path, intent = this.localCreates.get(p);
    let retry = false;
    if (!intent) return;
    const current = () => !this.disposed && this.plugin.settings.autoAttributeNewNotes
      && intent.file === file && this.localCreates.get(p) === intent && file.path === p
      && this.vault.getAbstractFileByPath(p) === file && this.allowed(p) && this.actor() === intent.actor;
    const defer = () => {
      if (!current()) return;
      intent.waitAttempts = (intent.waitAttempts || 0) + 1;
      if (intent.waitAttempts > 10) return this.checkAttribution(file);
      retry = true;
      this.schedule(file);
    };
    try {
      if (!current()) return;
      if (!this.ready) return defer();
      const actor = intent.actor;
      if (!L.login().validLogin(actor)) throw new Error(t("New-note attribution requires an identified creator."));
      if (!this.creationTarget(p, actor)) return;
      const section = this.sectionOf(p);
      if (!section) return defer();
      const v = this.plugin.access?.can?.("edit", p, { actor });
      if (v && !v.ok) { if (v.reason === "loading") defer(); return; }
      const cm = this.editorFor(file)?.editor?.cm;
      if (cm?.composing || cm?.compositionStarted || this.editingProperties(file)) return defer();
      const adapter = this.vault.adapter;
      if (await adapter.exists(".git/index.lock")) return defer();
      if (this.mdLeaves().some(l => l.view?.file === file)) await this.settleEditors(file);
      if (!current()) return;
      const text = await this.vault.read(file);
      const ep = this.episodes.get(file);
      const same = normLF(text) === normLF(intent.original)
        || (ep && !ep.ended && ep.actor === actor && docBody(ep.typed) === normLF(bodyOf(text, textFrontmatterEnd(text))));
      const base = adapter.getBasePath(), seen = intent.original !== undefined, unmoved = (intent.path || p) === p;
      const local = seen && same && (unmoved || await intent.free);
      const unclaimed = local || (await untracked(base, p) && (seen || unmoved || await untrackedSingle(base, intent.path)));
      if (!current()) return;
      if (!unclaimed) return this.checkAttribution(file, text);
      const written = await this.rewrite(file, (fm, data) => {
        if (!current() || normLF(data) !== normLF(text) || !this.ready || this.sectionOf(p) !== section) throw new Error(t("The created note or identity changed before attribution."));
        if (!this.needsAttribution(fm, p, section)) return null;
        this.assertNoteEdit({ file, path: p, actor }, fm);
        const dates = Object.fromEntries(["added", "updated"].filter(k => !fm[k]).map(k => [k, localDate()]));
        return section === "agent" ? dates : { ...newPage(fm, actor), ...dates };
      });
      if (written && section !== "agent") await this.ws.audit({ action: "new-note-attribution", actor, path: p, after: { Author: [...written.frontmatter.Author], Owner: L.meta().documentOwner(written.frontmatter) } });
    } finally { if (!retry && this.localCreates.get(p) === intent) this.clearIntent(p); }
  }

  async withCreationProperties(p, data, intent) {
    try {
      if (typeof data !== "string" || !this.creationTarget(p, intent.actor)) return data;
      const adapter = this.vault.adapter, base = adapter.getBasePath?.();
      if (!base) return data;
      if (!await untrackedSingle(base, p)) { intent.tracked = true; return data; }
      intent.original = data;
      if (await adapter.exists(".git/index.lock") || !this.creationTarget(p, intent.actor)) return data;
      if (!this.ready || /^(?:\uFEFF)?---\r?\n/.test(data) || (!data.trim() && this.templaterRuns(p))) return data;
      if (accessBlocks(this.plugin.access?.can?.("create", p, { actor: intent.actor }))) return data;
      const date = localDate(), section = this.sectionOf(p);
      if (!section) return data;
      const props = L.props(), under = fields => `${props.serialize({ added: date, updated: date, ...fields })}${data.replace(/^\uFEFF/, "")}`;
      if (section === "agent") { intent.injected = { agent: true }; return under({}); }
      intent.injected = props.pageProperties(intent.actor);
      return under(intent.injected);
    } catch { return data; }
  }
  creationTarget(p, actor) {
    return !this.disposed && this.plugin.settings.autoAttributeNewNotes
      && L.login().validLogin(actor) && this.actor() === actor && this.allowed(p) && !drawing(p) && !this.ws.personalPaths?.has(p);
  }
  templaterRuns(p) {
    const s = this.app.plugins?.plugins?.["templater-obsidian"]?.settings;
    if (!s?.trigger_on_file_creation) return false;
    const folders = s.enable_folder_templates !== false ? s.folder_templates || [] : [];
    if (folders.some(e => e?.template && (!e.folder || e.folder === "/" || L.md().within(p, e.folder)))) return true;
    return (s.enable_file_templates ? s.file_templates || [] : []).some(e => {
      try { return Boolean(e?.template) && new RegExp(e.regex).test(p); } catch { return false; }
    });
  }
  watchTemplate(file, intent) {
    this.templateWatches ||= new Map();
    this.templateWatches.get(file.path)?.();
    let ref = null, timer = null;
    const stop = () => {
      if (ref) this.vault.offref?.(ref);
      ref = null;
      clearTimeout(timer);
      if (this.templateWatches.get(file.path) === stop) this.templateWatches.delete(file.path);
    };
    ref = this.vault.on?.("modify", changed => {
      if (changed === file) { stop(); void this.restoreCreation(file, intent).catch(e => this.quiet("attribution-check", e)); }
    });
    timer = setTimeout(stop, 5000);
    timer?.unref?.();
    this.templateWatches.set(file.path, stop);
  }
  async restoreCreation(file, intent) {
    const actor = intent.actor, agent = Boolean(intent.injected?.agent), p = file.path;
    const cur = () => !this.disposed && this.actor() === actor && file.path === p && this.vault.getAbstractFileByPath(p) === file && this.allowed(p);
    const lost = fm => !managedKind(fm, p) && (!has(fm, "added") || !has(fm, "updated") || (!agent && !hasAttribution(fm)));
    if (!cur()) return;
    if (this.mdLeaves().some(l => l.view?.file === file)) await this.settleEditors(file);
    const read = L.props().parse(await this.vault.read(file));
    if (read.refused || !lost(read.frontmatter) || !cur()) return;
    this.ws.assertWrite();
    await this.rewrite(file, fm => {
      if (!cur() || !lost(fm) || this.sectionOf(p) !== (agent ? "agent" : "human")) return null;
      this.assertNoteEdit({ file, path: p, actor }, fm);
      const date = localDate(), patch = {};
      if (!agent && !hasAttribution(fm)) { patch.Author = [actor]; if (!hasOwner(fm)) patch.Owner = actor; }
      if (!has(fm, "added")) patch.added = date;
      if (!has(fm, "updated")) patch.updated = date;
      return patch;
    });
  }
  async created(file, intent) {
    this.clearIntent(file.path);
    if (!intent.injected.agent) await this.ws.audit({ action: "new-note-attribution", actor: intent.actor, path: file.path, after: intent.injected });
    this.plugin.setIssue?.("attribution-check", null);
  }
  sectionOf(p) {
    if (L.vp().agentFolderOf(p) !== null) return "agent";
    const plugins = this.app.plugins, split = plugins?.plugins?.["orbit-split-explorer"];
    const loaded = split && (typeof split.api?.isLoaded === "function" ? split.api.isLoaded() : split._loaded !== false);
    if (plugins?.enabledPlugins?.has?.("orbit-split-explorer") && !loaded) {
      if (!this.splitViewIssue && !this.disposed && this.startedAt && Date.now() - this.startedAt >= SPLIT_VIEW_LOAD_WAIT_MS) {
        this.splitViewIssue = true;
        this.quiet("split-view", new Error(t("Orbit Split View did not load, so new notes get no properties.")));
      }
      return null;
    }
    if (this.splitViewIssue) { this.splitViewIssue = false; this.plugin.setIssue?.("split-view", null); }
    try { const s = typeof split?.api?.sectionOf === "function" ? split.api.sectionOf(p) : split?.sectionOfPath?.(p); if (s === "human" || s === "agent") return s; } catch {}
    return "human";
  }
  contributionTarget(file, actor) {
    if (this.disposed || !this.ready || !this.plugin.settings.autoAttributeNewNotes || !L.login().validLogin(actor) || this.actor() !== actor) return null;
    if (!file || file.extension !== "md" || this.vault.getAbstractFileByPath(file.path) !== file || !this.allowed(file.path)) return null;
    const p = file.path, { protectedPath, archivedPath } = L.md();
    if (L.layout().inStore(p) || protectedPath(p) || drawing(p) || archivedPath(p, this.app) || this.ws.personalPaths?.has(p) || this.templatePath(p)) return null;
    if (accessBlocks(this.plugin.access?.can?.("edit", p, { actor }))) return null;
    const section = this.sectionOf(p);
    if (!section) return null;
    return section === "agent" || excludedFolderOf(this.ws.scope?.excludedFolders, p) ? "dates" : "people";
  }
  templatePath(p) {
    const folders = ["templates", "Agent/templates", ...(this.ws.scope?.excludedFolders || []).filter(f => /(?:^|\/)templates$/i.test(f))];
    try { folders.push(this.app.plugins?.plugins?.["templater-obsidian"]?.settings?.templates_folder); } catch {}
    try {
      const core = this.app.internalPlugins?.getPluginById?.("templates") || this.app.internalPlugins?.plugins?.templates;
      folders.push(core?.enabled === false ? "" : core?.instance?.options?.folder);
    } catch {}
    return excludedFolderOf(folders.filter(f => typeof f === "string"), p);
  }
  typedChange(file, tr, view) {
    const now = Date.now(), actor = this.actor();
    let ep = this.episodes.get(file);
    if (!ep || ep.actor !== actor || ep.ended || (now - ep.last >= EPISODE_QUIET && !this.contributions.has(file.path))) {
      ep = { actor, baseline: docBody(tr.startState.doc), applied: null, ended: false };
      this.episodes.set(file, ep);
    }
    ep.last = now;
    ep.typed = tr.state.doc;
    if (ep.source?.deref() !== view) ep.source = new WeakRef(view);
  }
  externalChange(file, startDoc) {
    const ep = this.episodes.get(file);
    if (!ep || ep.ended) return;
    if (!this.contributions.has(file.path)) { this.episodes.delete(file); return; }
    ep.ended = true;
    ep.changed = docBody(startDoc) !== ep.baseline;
  }
  closeEpisodes() {
    if (!this.episodes.size) return;
    const open = new Set(this.mdLeaves().map(l => l.view?.file).filter(Boolean));
    for (const f of [...this.episodes.keys()]) if (!open.has(f) && !this.contributions.has(f.path)) this.episodes.delete(f);
  }
  queueContribution(file, delay = CONTRIBUTION_DELAY, attempt = 0) {
    if (this.disposed || !file) return;
    const p = file.path;
    clearTimeout(this.contributions.get(p));
    const timer = setTimeout(() => {
      this.contributions.delete(p);
      void this.contribute(file, attempt).then(() => this.plugin.setIssue?.("contributors", null), e => this.quiet("contributors", e));
    }, delay);
    timer?.unref?.();
    this.contributions.set(p, timer);
  }
  editingProperties(file) {
    const active = this.app.workspace.containerEl?.ownerDocument?.activeElement;
    if (!active) return false;
    for (const l of this.mdLeaves()) {
      if (l.view?.file === file && [...(l.view.containerEl?.querySelectorAll?.(".metadata-container") || [])].some(p => p.contains(active))) return true;
    }
    return Boolean(active.closest?.(".suggestion-container, .metadata-property")) && this.app.workspace.getActiveFile?.() === file;
  }
  editorFor(file) {
    const views = this.mdLeaves().map(l => l.view).filter(v => v?.file === file && v.editor?.cm?.state && v.getMode?.() !== "preview");
    const active = this.app.workspace.getActiveViewOfType?.(MarkdownView);
    return views.find(v => v === active) || views[0] || null;
  }
  async contribute(file, attempt = 0) {
    if (this.plugin.access?.ready) await this.plugin.access.ready();
    const actor = this.actor(), ep = this.episodes.get(file), mode = this.contributionTarget(file, actor);
    if (!ep) return;
    const finish = () => { if ((ep.ended || !this.editorFor(file)) && this.episodes.get(file) === ep && !this.contributions.has(file.path)) this.episodes.delete(file); };
    if (this.localCreates.get(file.path)?.file === file) return;
    if (!mode || ep.actor !== actor) { this.episodes.delete(file); return; }
    if (this.editingProperties(file)) { if (attempt < 60) this.queueContribution(file, 2000, attempt + 1); else finish(); return; }
    const props = L.props(), today = localDate(), cm = this.editorFor(file)?.editor?.cm, p = file.path;
    const opts = { people: mode === "people", path: p }, section = this.sectionOf(p), location = this.locationOf(p);
    let problem = null;
    const canonical = (text, patch) => { const r = props.plan(text, { section, location, path: p, patch }); if (r.refused) { problem = refusal(p, r.refused); return null; } return r; };
    const decide = text => {
      if (file.path !== p || this.episodes.get(file) !== ep || this.contributionTarget(file, actor) !== mode) return null;
      const read = props.parse(text), end = read.span?.to || 0;
      if (read.refused) { problem = refusal(p, read.refused); return null; }
      const fm = read.frontmatter, body = normLF(bodyOf(text, end));
      if (!ep.ended && body !== docBody(ep.typed)) throw refused(t(L.openNote().OPEN_NOTE_CHANGED), "CONFLICT");
      const changed = ep.ended ? ep.changed : body !== ep.baseline;
      const doc = L.docs().readDocument(this.app, p, fm);
      if (!L.perm().canEdit(doc, actor) || accessBlocks(this.plugin.access?.can?.("edit", p, { actor, doc }))) return null;
      if (!changed) {
        const rev = revertedFrontmatter(fm, end, ep.applied, actor, text[end] || "");
        if (!rev) return ep.applied ? { revert: true } : null;
        if (!rev.patch) return { ...rev, revert: true };
        const r = canonical(text, rev.patch);
        return r && { to: r.to, insert: r.insert, revert: true };
      }
      if (mode === "dates" && !end) return null;
      if (opts.people && authorsUnreadable(fm)) {
        problem = new Error(
          t("Orbit set today's date in {path} but did not add you to its Author property: that property holds something other than GitHub logins. Fix it by hand.", { path: p }),
        );
      }
      const next = contributedProperties(fm, actor, today, opts);
      if (!next) return null;
      const patch = Object.fromEntries(["Author", "updated", "Owner"].filter(k => has(next, k) && JSON.stringify(next[k]) !== JSON.stringify(fm[k])).map(k => [k, next[k]]));
      const r = canonical(text, patch);
      return r && { to: r.to, insert: r.insert, next: r.frontmatter, front: text.slice(0, r.to), before: fm };
    };
    const record = step => { ep.applied = step.revert ? null : ep.applied ? { ...ep.applied, wrote: step.next } : { actor, front: step.front, before: step.before, wrote: step.next }; };
    if (cm) {
      const end = frontmatterEnd(cm.state.doc);
      if (cm.composing || cm.compositionStarted || cm.state.selection.ranges.some(r => end && r.from <= end)) { if (attempt < 20) this.queueContribution(file, 1000, attempt + 1); return; }
    }
    try {
      const first = decide(cm ? cm.state.doc.toString() : await this.vault.read(file));
      if (first?.insert !== undefined) {
        await this.settleEditors(file);
        let done = null, expected;
        const written = await this.vault.process(file, data => {
          done = decide(data);
          if (done?.insert === undefined) return data;
          this.ws.assertWrite();
          expected = done.insert + data.slice(done.to);
          return expected;
        });
        if (done?.insert !== undefined && typeof written === "string" && written !== expected) throw refused(t(L.openNote().OPEN_NOTE_CHANGED), "CONFLICT");
        if (done) record(done);
      } else if (first) record(first);
    } finally { finish(); }
    if (problem) throw problem;
  }
  locationOf(p) {
    const split = this.app.plugins?.plugins?.["orbit-split-explorer"], file = this.vault.getAbstractFileByPath?.(p);
    if (!file) return null;
    try {
      const s = typeof split?.api?.inheritedWorkspace === "function" ? split.api.inheritedWorkspace(file)
        : (split?.settings?.property ?? "workspace") === "workspace" ? split?.classifier?.inheritedSection?.(file) : null;
      return s === "human" || s === "agent" ? s : null;
    } catch { return null; }
  }
  async rewrite(file, change, { fill = false } = {}) {
    const p = file.path, section = this.sectionOf(p), location = this.locationOf(p), props = L.props();
    let written = null;
    await this.vault.process(file, data => {
      written = null;
      const read = props.parse(data);
      if (read.refused) throw refusal(p, read.refused);
      const patch = change(read.frontmatter, data);
      if (patch === null) return data;
      const res = props.plan(data, { section, location, path: p, patch, fill });
      if (res.refused) throw refusal(p, res.refused);
      written = res;
      return res.changed ? res.text : data;
    });
    return written;
  }
  async settleEditors(file) {
    const { OPEN_NOTE_CHANGED, saveOpenNote } = L.openNote();
    if (await saveOpenNote(this.app, file) === "changed") throw refused(t(OPEN_NOTE_CHANGED), "CONFLICT");
  }
  assertNoteEdit({ file, path, actor }, fm) {
    if (this.disposed || this.actor() !== actor || file.path !== path || this.vault.getAbstractFileByPath(path) !== file) {
      throw refused(t("This note was moved or replaced, or your account changed, before the change was saved. Nothing was changed; open the note and try again."), "CONFLICT");
    }
    this.plugin.validateNotePath(path);
    this.ws.assertWrite();
    const doc = L.docs().readDocument(this.app, path, fm);
    this.plugin.access?.assert?.("edit", path, { actor, doc });
    L.perm().assertCanEdit(doc, actor);
  }
  async prepareNoteEdit(p, { read = false } = {}) {
    this.plugin.validateNotePath(p);
    const file = this.vault.getAbstractFileByPath(p);
    if (!file || file.extension !== "md") throw refused(t("The selected Markdown note no longer exists."), "NOT_FOUND");
    await this.plugin.access?.ready?.();
    const actor = this.actor();
    if (!actor) throw refused(t("Refresh your own Git identity first."), "NOT_READY");
    this.ws.assertWrite();
    this.plugin.access?.assert?.("edit", p, { actor });
    const edit = { file, path: p, actor };
    if (!read) return edit;
    await this.settleEditors(file);
    const raw = await this.vault.read(file), parsed = L.props().parse(raw);
    if (parsed.refused) throw refusal(p, parsed.refused);
    this.assertNoteEdit(edit, parsed.frontmatter);
    return Object.assign(edit, { raw, fm: parsed.frontmatter });
  }
  async setAuthor(p, login) {
    if (!L.login().validLogin(login) || !this.members().some(m => m.id === login)) throw refused(t("Select a registered member."), "INVALID_ARGUMENT");
    return this.setAuthors(p, { add: [login] });
  }
  async setAuthors(p, { add = [], remove = [], set } = {}) {
    const list = v => (v == null ? [] : Array.isArray(v) ? v : [v]);
    if (set !== undefined && !Array.isArray(set)) throw refused(t("Contributors must be a list of GitHub logins."), "INVALID_ARGUMENT");
    const edit = await this.prepareNoteEdit(p, { read: true }), { file, actor, raw, fm: fm0 } = edit;
    const { canonicalAuthors, documentOwner } = L.meta();
    const before = canonicalAuthors(fm0), rev = authorRevision(fm0), owner = documentOwner(fm0);
    const members = new Set(this.members().map(m => m.id)), dropped = new Set(list(remove).map(loginOf));
    const wanted = (set !== undefined ? set : [...before, ...list(add)]).map(v => {
      const id = loginOf(v);
      if (!L.login().validLogin(id) || (id !== L.props().AGENT_ID && !before.includes(id) && !members.has(id))) throw refused(t("Select a registered member."), "INVALID_ARGUMENT");
      return id;
    });
    const authors = [...new Set(wanted)].filter(id => !dropped.has(id));
    if (has(fm0, "Author") && JSON.stringify(authors) === JSON.stringify(before)) return { path: p, authors };
    const check = fm => {
      this.assertNoteEdit(edit, fm);
      if (excludedFolderOf(this.ws.scope?.excludedFolders, p)) throw refused(t("This document is excluded by the shared scope."), "HIDDEN_PATH");
      if (this.unsaved(file, raw)) throw refused(t("Save the document's unsaved text before changing its author."), "CONFLICT");
    };
    check(fm0);
    const intent = await this.ws.audit({ action: "author-change-intent", actor, path: p, before: { Author: before, Owner: owner }, after: { Author: authors, Owner: owner } });
    await this.rewrite(file, fm => {
      check(fm);
      if (authorRevision(fm) !== rev) throw refused(t("Author changed while choosing; review the property again."), "CONFLICT");
      return { Author: [...authors], ...(!hasOwner(fm) && owner ? { Owner: owner } : {}), updated: localDate() };
    });
    await this.ws.audit({ action: "author-change-completed", actor, path: p, intent });
    this.queueDecorate(p);
    return { path: p, authors };
  }
  async setOwner(p, to) {
    const next = loginOf(to);
    const edit = await this.prepareNoteEdit(p, { read: true }), { file, actor, fm } = edit;
    if (!L.login().validLogin(next) || next === L.props().AGENT_ID || !this.members().some(m => m.id === next)) throw refused(t("Select a registered member."), "INVALID_ARGUMENT");
    const { documentOwner, canonicalAuthors } = L.meta(), owner = documentOwner(fm);
    const assertMayHandOver = cur => {
      if (!this.plugin.isAdmin?.(actor) && owner !== actor && !(!owner && canonicalAuthors(cur).includes(actor))) {
        throw refused(t("Only the page's owner or a maintainer can hand the page to another member."), "FORBIDDEN");
      }
    };
    assertMayHandOver(fm);
    if (owner === next) return { path: p, owner };
    const intent = await this.ws.audit({ action: "owner-change-intent", actor, path: p, before: { Owner: owner || "" }, after: { Owner: next } });
    if (owner) await L.docs().taskStoreOf(this.app)?.ownerChanged(p, owner, next, { frontmatter: fm });
    await this.rewrite(file, cur => {
      this.assertNoteEdit(edit, cur);
      if (documentOwner(cur) !== owner) throw refused(t("The owner changed while choosing; review the property again."), "CONFLICT");
      assertMayHandOver(cur);
      return { Owner: next, updated: localDate() };
    });
    await this.ws.audit({ action: "owner-change-completed", actor, path: p, intent });
    this.queueDecorate(p);
    return { path: p, owner: next };
  }
  async setReviewers(p, { add = [], remove = [], set } = {}) {
    if (set !== undefined && !Array.isArray(set)) throw refused(t("Name the reviewers as a list of GitHub logins; an empty list removes all of them."), "INVALID_ARGUMENT");
    const edit = await this.prepareNoteEdit(p, { read: true }), { file, fm: fm0 } = edit;
    const members = new Set(this.members().map(m => m.id)), { reviewersOf } = L.review(), dropped = new Set(remove.map(loginOf));
    const changed = fm => {
      const before = reviewersOf(fm), wanted = [...new Set((set ?? [...before, ...add]).map(loginOf))].filter(id => !dropped.has(id));
      if (wanted.some(id => !before.includes(id) && (id === L.props().AGENT_ID || !members.has(id)))) throw refused(t("Select a registered member."), "INVALID_ARGUMENT");
      return wanted;
    };
    let reviewers = changed(fm0);
    if (JSON.stringify(reviewersOf(fm0)) === JSON.stringify(reviewers) && has(fm0, "Reviewer")) return { path: p, reviewers };
    await this.rewrite(file, fm => {
      this.assertNoteEdit(edit, fm);
      reviewers = changed(fm);
      return { Reviewer: [...reviewers], ...(has(fm, "orbit_reviewers") ? { orbit_reviewers: reviewers.length ? [...reviewers] : undefined } : {}), updated: localDate() };
    });
    this.queueDecorate(p);
    return { path: p, reviewers };
  }
  async normalizeDocument(p, { final = false } = {}) {
    const edit = await this.prepareNoteEdit(p), { file } = edit;
    const skipped = { path: p, kind: null, changed: false, changes: [], details: [], kept: [], missing: [], skipped: "drawing" };
    if (drawing(p)) return skipped;
    const section = this.sectionOf(p);
    if (!section) throw refused(t("Orbit Split View is still loading. Try again in a moment."), "NOT_READY");
    await this.settleEditors(file);
    const props = L.props(), opts = { section, location: this.locationOf(p), path: p, fill: true, final: final === true };
    const text = await this.vault.read(file);
    let result = finalCallout(text, props.plan(text, opts), opts.final);
    if (result.refused === "drawing") return skipped;
    if (result.refused) throw refusal(p, result.refused);
    if (result.changed) {
      this.assertNoteEdit(edit, props.parse(text).frontmatter);
      await this.vault.process(file, data => {
        result = finalCallout(data, props.plan(data, opts), opts.final);
        if (result.refused) throw refusal(p, result.refused);
        this.assertNoteEdit(edit, props.parse(data).frontmatter);
        return result.text;
      });
    }
    return { path: p, kind: result.kind, changed: result.changed, changes: [...new Set(result.changes.map(i => i.key).filter(Boolean))], details: result.changes, kept: result.kept, missing: result.missing };
  }
  normalizable(p) {
    const { archivedPath, protectedPath } = L.md();
    return typeof p === "string" && /\.md$/i.test(p) && this.allowed(p) && !archivedPath(p, this.app) && !protectedPath(p) && !this.templatePath(p) && !drawing(p);
  }
  planText(text, p, { final = false } = {}) {
    const none = { path: p, kind: null, changed: false, text, to: 0, insert: "", frontmatter: {}, changes: [], missing: [], kept: [] };
    if (this.disposed || !this.normalizable(p)) return { ...none, refused: "scope" };
    const section = this.sectionOf(p);
    return section ? finalCallout(text, L.props().plan(text, { section, location: this.locationOf(p), path: p, final }), final) : { ...none, refused: "loading" };
  }
  async normalizeAll({ dryRun = true, folder = "", limit, expected = null, final = false } = {}) {
    if (typeof dryRun !== "boolean" || typeof final !== "boolean" || typeof folder !== "string" || (limit !== undefined && (!Number.isInteger(limit) || limit <= 0))) {
      throw refused(t("document.normalizeAll takes dryRun (true or false), final (true or false), folder (a vault folder) and limit (a positive whole number)."), "INVALID_ARGUMENT");
    }
    await this.plugin.access?.ready?.();
    const actor = this.actor();
    if (!actor) throw refused(t("Refresh your own Git identity first."), "NOT_READY");
    if (!dryRun && !this.plugin.isAdmin?.(actor)) throw refused(t("Only a maintainer can normalize the properties of all documents."), "FORBIDDEN");
    if (this.normalizing) throw refused(t("Document properties are already being normalized. Please wait."), "CONFLICT");
    if (this.app.plugins?.enabledPlugins?.has?.("orbit-split-explorer") && this.sectionOf("") === null) throw refused(t("Orbit Split View is still loading. Try again in a moment."), "NOT_READY");
    const base = folder.replace(/^\/+|\/+$/g, ""), span = this.plugin.logger?.span?.("properties.normalize-all", { dryRun });
    let files = this.vault.getMarkdownFiles().filter(f => (!base || f.path.startsWith(`${base}/`)) && this.normalizable(f.path)).sort((a, b) => a.path.localeCompare(b.path));
    if (limit) files = files.slice(0, limit);
    const rows = [], totals = { files: files.length, changed: 0, written: 0, refused: 0, missing: 0, kept: 0, skipped: 0 };
    const sync = dryRun ? null : this.app.plugins?.plugins?.["orbit-sync"]?.api;
    let paused = false;
    const bounded = (prom, ms, lbl) => {
      let tm;
      return Promise.race([Promise.resolve(prom), new Promise((_, rej) => { tm = setTimeout(() => rej(new Error(`${lbl} timed out after ${ms} ms.`)), ms); })]).finally(() => clearTimeout(tm));
    };
    this.normalizing = true;
    try {
      if (!dryRun) this.ws.assertWrite();
      if (typeof sync?.pause === "function" && typeof sync?.resume === "function" && !sync.status?.()?.paused) {
        await bounded(sync.pause(0), 30000, "Orbit Sync pause");
        for (let tries = 0; !sync.status?.()?.paused; tries++) {
          if (tries >= 60) throw new Error(t("Orbit Sync did not pause, so no document was changed."));
          await new Promise(r => setTimeout(r, 500));
        }
        paused = true;
      }
      const { digest } = L.md();
      for (const [idx, file] of files.entries()) {
        if (idx && idx % 20 === 0) await new Promise(r => setTimeout(r, 0));
        if (this.disposed) throw new Error(t("Orbit Identity is unavailable. Enable the plugin and try again."));
        const text = await this.vault.read(file), res = this.planText(text, file.path, { final });
        if (res.refused === "drawing" || res.refused === "scope") continue;
        if (res.refused === "loading") throw new Error(t("Orbit Split View is still loading. Try again in a moment."));
        const row = { path: file.path, kind: res.kind, changes: res.changes, missing: res.missing, kept: res.kept, refused: res.refused, hash: digest(text) };
        if (res.changed) totals.changed++;
        if (res.refused) totals.refused++;
        if (res.missing.length) totals.missing++;
        if (res.kept.length) totals.kept++;
        if (!dryRun && res.changed) {
          const skip = accessBlocks(this.plugin.access?.can?.("edit", file.path, { actor }))
            ? "access" : expected && expected[file.path] !== row.hash ? "changed" : this.unsaved(file, text) ? "unsaved" : "";
          if (skip) { row.skipped = skip; totals.skipped++; }
          else {
            let written = false;
            await this.vault.process(file, data => {
              const ag = this.planText(data, file.path, { final });
              if (normLF(data) !== normLF(text) || ag.refused || !ag.changed) return data;
              written = true;
              return ag.text;
            });
            if (written) { row.written = true; totals.written++; } else { row.skipped = "changed"; totals.skipped++; }
          }
        }
        if (res.changed || res.refused || res.missing.length || res.kept.length) rows.push(row);
      }
      if (!dryRun && totals.written) await this.ws.audit({ action: "properties-normalized", actor, folder: base, files: totals.files, written: totals.written, final });
      span?.end?.({ files: totals.files, changed: totals.changed, written: totals.written, refused: totals.refused });
      return { dryRun, final, folder: base, totals, rows };
    } catch (e) { this.plugin.logger?.error?.("properties.normalize-all-failed", e, { dryRun, files: totals.files, written: totals.written }); throw e; }
    finally {
      this.normalizing = false;
      if (paused) try { await bounded(sync.resume(), 30000, "Orbit Sync resume"); } catch (e) { this.plugin.setIssue?.("store", new Error(t("Resume Orbit Sync by hand: {error}", { error: e.message }))); }
    }
  }
  unsaved(file, text) {
    const want = normLF(text);
    return this.mdLeaves().some(l => l.view?.file === file && typeof l.view.editor?.getValue === "function" && normLF(l.view.editor.getValue()) !== want);
  }
  queueDecorate(p) {
    if (this.disposed) return;
    if (typeof p !== "string") this.decorateScope = null;
    else if (this.decorateScope !== null) (this.decorateScope ??= new Set()).add(p);
    clearTimeout(this.decorateTimer);
    this.decorateTimer = setTimeout(() => this.decorate(), 100);
  }
  decorate() {
    if (this.disposed) return;
    const scope = this.decorateScope;
    this.decorateScope = undefined;
    this.refreshMentions?.();
    for (const l of this.app.workspace.getLeavesOfType("markdown")) {
      if ((!scope || scope.has(l.view?.file?.path)) && this.drawView(l.view, true)) this.decorateView(l.view);
    }
  }
  shownFrontmatter(view) {
    const doc = view.editor?.cm?.state?.doc;
    let text = null;
    if (doc && typeof doc.sliceString === "function") { const e = frontmatterEnd(doc); text = e ? doc.sliceString(0, e) : ""; }
    else if (typeof view.getViewData === "function") { const d = view.getViewData(); if (typeof d === "string") { const e = textFrontmatterEnd(d); text = e ? d.slice(0, e) : ""; } }
    if (typeof text === "string") { const r = L.props().parse(text); if (!r.refused) return r.frontmatter; }
    return this.app.metadataCache.getFileCache(view.file)?.frontmatter || {};
  }
  decorateView(view) { this.drawView(view, false); }
  drawView(view, dry) {
    if (this.disposed || !view) return false;
    const root = view.containerEl;
    if (!(view instanceof MarkdownView) || !view.file || !this.allowed(view.file.path)) {
      if (dry) return Boolean(root?.querySelector?.(".orbit-author-control, .orbit-property-person"));
      removePeopleControls(root);
      return false;
    }
    const p = view.file.path, fm = this.shownFrontmatter(view), authors = L.meta().documentAuthors(fm), members = this.members(), actor = this.actor();
    const doc = L.docs().readDocument(this.app, p, fm), av = this.plugin.access?.can?.("edit", p, { actor, doc });
    const editable = !(av && !av.ok && (av.enforced || ["loading", "protected", "unknown"].includes(av.reason))) && L.perm().canEdit(doc, actor);
    const failed = e => this.plugin.notifyError(e);
    const fields = this.personFields(p, fm, { actor, editable, authors, members, root });
    const rev = JSON.stringify([p, fields.map(f => [f.key, f.values, f.editable]), language(), members.map(m => m.id)]);
    const container = view.metadataEditor?.containerEl || root.querySelector(".metadata-container"), header = root.querySelector(".view-header-title-container");
    if (dry && container && !this.keyContainers?.has(container)) return true;
    if (!dry) this.watchKeys(container);
    for (const target of [container, header]) {
      if (!target) continue;
      if (dry) { if (this.observedViews?.get(target) !== view || (this.observer && !this.observed.has(target))) return true; continue; }
      this.observedViews?.set(target, view);
      if (this.observer && !this.observed.has(target)) { this.observed.add(target); this.observer.observe(target, { childList: true, subtree: true }); }
    }
    for (const w of root.querySelectorAll(".orbit-mention[data-orbit-login]")) {
      if (!dry) this.renderMention(w, w.dataset.orbitLogin);
      else if (w.dataset.revision !== this.mentionRevision(w.dataset.orbitLogin)) return true;
    }
    for (const w of root.querySelectorAll(".orbit-mention[data-orbit-all]")) {
      if (!dry) this.renderBroadcast(w);
      else if (w.dataset.revision !== broadcastRevision()) return true;
    }
    const placed = fields.flatMap(f => [...root.querySelectorAll(f.rows)].map(row => ({ row, field: f })));
    for (const row of root.querySelectorAll(".orbit-property-person")) {
      if (placed.some(i => i.row === row)) continue;
      if (dry) return true;
      row.classList.remove("orbit-property-person");
      row.querySelectorAll(".orbit-author-control").forEach(el => el.remove());
    }
    let found = false;
    const active = root.ownerDocument.activeElement;
    for (const { row, field } of placed) {
      const value = row.querySelector(".metadata-property-value");
      if (!value) continue;
      if (field.key === "Author") found = true;
      let ctrl = value.querySelector(":scope > .orbit-author-control");
      const focused = Boolean(active && value.contains(active) && !ctrl?.contains(active));
      if (dry) {
        if (focused || !ctrl || ctrl.dataset.member !== rev || !row.classList.contains("orbit-property-person") || ctrl.getAttribute("role") !== "group" || ctrl.getAttribute("aria-label") !== field.key) return true;
        continue;
      }
      const inside = Boolean(active && ctrl?.contains(active));
      if (!row.classList.contains("orbit-property-person")) row.classList.add("orbit-property-person");
      if (!ctrl) { ctrl = value.ownerDocument.createElement("span"); ctrl.className = "orbit-author-control"; value.appendChild(ctrl); }
      if (ctrl.getAttribute("role") !== "group") ctrl.setAttribute("role", "group");
      if (ctrl.getAttribute("aria-label") !== field.key) ctrl.setAttribute("aria-label", field.key);
      if (ctrl.dataset.member !== rev) { ctrl.replaceChildren(); ctrl.dataset.member = rev; this.renderPeople(ctrl, field, members, failed); if (inside) focusControl(ctrl); }
      if (focused) focusControl(ctrl);
    }
    if (dry) { if (this.applyFocusReturn(root, true)) return true; } else this.applyFocusReturn(root);
    if (!header) return false;
    let badge = header.querySelector(":scope > .orbit-author-control");
    if (dry) return !badge || badge.hidden !== found || badge.dataset.member !== rev;
    if (!badge) { badge = header.ownerDocument.createElement("span"); badge.className = "orbit-author-control"; header.appendChild(badge); }
    if (badge.hidden !== found) badge.hidden = found;
    if (badge.dataset.member !== rev) { badge.replaceChildren(); badge.dataset.member = rev; this.renderPeople(badge, fields[0], members, failed); }
    return true;
  }
  watchKeys(container) {
    if (!container) return;
    this.keyContainers ??= new Map();
    for (const [el, h] of this.keyContainers) if (!el.isConnected) { el.removeEventListener("keydown", h, true); this.keyContainers.delete(el); }
    if (this.keyContainers.has(container)) return;
    const handler = e => {
      if (e.isComposing || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const tgt = e.target, row = tgt?.closest?.(".metadata-property.orbit-property-person");
      const ctrl = row?.querySelector(".metadata-property-value > .orbit-author-control");
      if (!ctrl) return;
      const done = () => { e.preventDefault(); e.stopPropagation(); };
      if (tgt.classList?.contains("metadata-property-key-input")) { if ((e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) && focusControl(ctrl)) done(); return; }
      const btns = [...ctrl.querySelectorAll("button")].filter(b => !b.disabled && b.getClientRects().length > 0);
      if (tgt === row) {
        if (e.key === "Tab" && !e.shiftKey && btns.length) { btns[0].focus({ preventScroll: true }); done(); }
        else if ((e.key === "Enter" || e.key === " ") && focusControl(ctrl)) done();
        return;
      }
      if (!ctrl.contains(tgt)) return;
      const at = btns.indexOf(tgt);
      if (e.key === "Escape") { row.focus({ preventScroll: true }); done(); }
      else if (e.key === "Tab") {
        const next = btns[at + (e.shiftKey ? -1 : 1)];
        if (next) { next.focus({ preventScroll: true }); done(); }
        else if (e.shiftKey) { row.focus({ preventScroll: true }); done(); }
      } else if ((e.key === "Enter" || e.key === " ") && at >= 0) { done(); tgt.click(); }
    };
    container.addEventListener("keydown", handler, true);
    this.keyContainers.set(container, handler);
  }
  returnFocusTo(root, rows) { this.focusReturn = { root, rows, until: Date.now() + FOCUS_RETURN_MS }; this.applyFocusReturn(root); }
  applyFocusReturn(root, dry = false) {
    const w = this.focusReturn;
    if (!w || w.root !== root) return false;
    const doc = root.ownerDocument, active = doc.activeElement;
    if (Date.now() > w.until || (active && active !== doc.body && !active.closest?.(".modal-container, .orbit-author-control"))) { if (!dry) this.focusReturn = null; return false; }
    if (active && active !== doc.body) return false;
    const ctrl = root.querySelector(w.rows.split(", ").map(r => `${r} .orbit-author-control`).join(", "));
    if (!ctrl || !controlButton(ctrl)) return false;
    if (!dry && focusControl(ctrl)) this.focusReturn = null;
    return true;
  }
  personFields(p, fm, { actor, editable, authors, members, root = null }) {
    const props = L.props(), owner = L.meta().documentOwner(fm), admin = Boolean(this.plugin.isAdmin?.(actor));
    const ownerEditable = editable !== false && Boolean(actor) && (admin || owner === actor || (!owner && authors.includes(actor)));
    const reviewers = L.review().reviewersOf(fm), label = l => (l === props.AGENT_ID ? t("Agent") : members.find(m => m.id === l)?.label);
    const row = k => `.metadata-property[data-property-key="${k}" i]`;
    const rows = {
      Author: row(has(fm, "Author") ? "Author" : "orbit_author"),
      Reviewer: row(has(fm, "Reviewer") || !has(fm, "orbit_reviewers") ? "Reviewer" : "orbit_reviewers"),
      Owner: row(has(fm, "Owner") || !has(fm, "orbit_owner") ? "Owner" : "orbit_owner"),
    };
    const mk = (key, values, ed, multi, choose, remove, emptyLabel, none, removeLabel = "") => ({
      key, rows: rows[key], values, label, editable: ed, multi,
      choose: () => choose({ onClosed: () => { if (root) this.returnFocusTo(root, rows[key]); } }),
      remove, keep: () => { if (root) this.returnFocusTo(root, rows[key]); }, emptyLabel, none, removeLabel,
    });
    return [
      mk(
        "Author", authors, editable, true,
        b => L.people().pickMembers(this.app, authors, s => this.setAuthors(p, peopleChange(authors, s)), { extra: [{ id: props.AGENT_ID, label: t("Agent") }], ...b }),
        l => this.setAuthors(p, { remove: [l] }),
        t("Choose document authors"), t("No document authors"), "Remove {name} from the document authors",
      ),
      mk(
        "Reviewer", reviewers, editable, true,
        b => L.people().pickMembers(this.app, reviewers, s => this.setReviewers(p, peopleChange(reviewers, s)), b),
        l => this.setReviewers(p, { remove: [l] }),
        t("Choose reviewers"), t("No reviewers"), "Remove {name} from the reviewers",
      ),
      mk(
        "Owner", owner ? [owner] : [], ownerEditable, false,
        b => L.people().pickMember(this.app, l => this.setOwner(p, l), false, b),
        null, t("Choose the owner"), t("No owner"),
      ),
    ];
  }
  renderPeople(parent, field, members, failed) {
    const doc = parent.ownerDocument, { renderPerson } = L.people(), { fillIcon } = L.uiKit();
    for (const login of field.values) {
      const chip = doc.createElement("span");
      chip.className = "orbit-author-chip";
      parent.appendChild(chip);
      const person = renderPerson(chip, login, { label: field.label(login), members, onClick: field.editable ? () => field.choose() : undefined });
      if (field.editable) person.setAttribute("aria-haspopup", "dialog");
      if (!field.editable || !field.remove) continue;
      chip.classList.add("is-removable");
      const rm = doc.createElement("button");
      rm.type = "button";
      rm.className = "orbit-author-remove";
      fillIcon(rm, "x");
      rm.setAttribute("aria-label", t(field.removeLabel, { name: field.label(login) || login }));
      rm.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); field.keep?.(); void field.remove(login).catch(failed); });
      chip.appendChild(rm);
    }
    if (field.editable) renderPerson(parent, "", { onClick: field.choose, emptyLabel: field.emptyLabel });
    else if (!field.values.length) parent.appendChild(doc.createTextNode(field.none));
  }
  mentionRevision(login, members = this.plugin.getMembers()) {
    return `${login}:${members.find(m => m.id === login)?.label || ""}:${language()}:${members.map(m => m.id).join(",")}`;
  }
  renderMention(wrap, login) {
    const members = this.plugin.getMembers(), rev = this.mentionRevision(login, members);
    if (wrap.dataset.revision === rev) return;
    wrap.replaceChildren();
    wrap.dataset.revision = rev;
    wrap.dataset.orbitLogin = login;
    L.people().renderPerson(wrap, login, { label: members.find(m => m.id === login)?.label, mention: true, members, onClick: () => this.openMember(login) });
  }
  renderBroadcast(wrap) {
    L.kitCss().ensureKitStyles(wrap, "people");
    const rev = broadcastRevision();
    if (wrap.dataset.revision === rev) return;
    wrap.replaceChildren();
    wrap.dataset.revision = rev;
    wrap.dataset.orbitAll = "true";
    const n = wrap.ownerDocument.createElement("button");
    n.type = "button";
    n.className = "orbit-person orbit-person-mention orbit-mention-all";
    n.textContent = t("@All");
    n.title = t("Mention of all members");
    n.setAttribute("aria-label", n.title);
    n.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); this.openBroadcast(); });
    wrap.appendChild(n);
  }
  renderMentions(root, ctx) {
    if (this.disposed || this.plugin.disposed || !this.pillPath(ctx.sourcePath)) return;
    const doc = root.ownerDocument, walker = doc.createTreeWalker(root, 4), nodes = [];
    const skip = "a, pre, code, button, textarea, script, style, .math, mjx-container, .frontmatter, .orbit-person, .orbit-mention";
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement?.closest(skip)) nodes.push(n);
    const members = this.plugin.getMembers();
    for (const n of nodes) {
      const spans = memberSpans(n.textContent, members);
      if (!spans.length) continue;
      const frag = doc.createDocumentFragment();
      let off = 0;
      for (const sp of spans) {
        frag.appendChild(doc.createTextNode(n.textContent.slice(off, sp.from)));
        const w = doc.createElement("span");
        w.className = "orbit-mention";
        if (sp.all) this.renderBroadcast(w); else this.renderMention(w, sp.login);
        frag.appendChild(w);
        off = sp.to;
      }
      frag.appendChild(doc.createTextNode(n.textContent.slice(off)));
      n.replaceWith(frag);
    }
  }
  dispose() {
    for (const n of [...this.signalled]) this.milestone(n, false);
    this.disposed = true;
    this.ready = false;
    clearTimeout(this.decorateTimer);
    clearTimeout(this.folderTimer);
    this.folderTimer = null;
    for (const tm of [...this.timers.values(), ...this.contributions.values()]) clearTimeout(tm);
    this.contributions.clear();
    for (const stop of [...(this.templateWatches?.values() || [])]) stop();
    if (this.vault.create === this.wrappedCreate) this.vault.create = this.originalCreate;
    this.localCreates.clear();
    this.unattributed.clear();
    this.observer?.disconnect();
    this.refreshMentions?.();
    this.mentionViews?.clear();
    this._memberFolders?.dispose();
    this.ws.dispose();
    for (const [el, h] of this.keyContainers || []) el.removeEventListener("keydown", h, true);
    this.keyContainers?.clear();
    this.focusReturn = null;
    for (const { view } of this.mdLeaves()) removePeopleControls(view?.containerEl);
  }
}

module.exports = { IdentityExtension, untracked, liveMentionExtension, contributedProperties, revertedFrontmatter, frontmatterEnd, textFrontmatterEnd, bodyOf };
