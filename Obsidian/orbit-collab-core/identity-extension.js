"use strict";
const { MarkdownView } = require("obsidian");
const { execFile } = require("node:child_process");
const { validLogin } = require("../orbit-core/runtime/login");
const { inStore } = require("./store-layout");
const vaultPaths = require("./vault-paths");
const { within, hiddenPath, archivedPath, protectedPath, mentionSpans, digest } = require("./markdown");
const { documentAuthors, documentOwner, canonicalAuthors, documentPolicy, documentLogins } = require("./document-metadata");
const { renderPerson, pickMember, pickMembers, MentionSuggest, personColor, personTitle } = require("./people");
const props = require("./properties");
const { legacyReview, reviewState, reviewersOf, recolor } = require("./review-state");
const { todayIso: localDate } = require("../orbit-core/runtime/dates");
const { MemberFolders, documentPermission } = require("./member-folders");
const { canEdit, assertCanEdit } = require("./permissions");
const { t, language } = require("../orbit-core/runtime/i18n");
const { getLiveEditorFacet } = require("../orbit-core/ui/live-editor");
const { ensureKitStyles } = require("../orbit-core/ui/kit-styles");
const { fillIcon } = require("../orbit-core/ui/ui-kit");

const STAGE_MILESTONES = Object.freeze({ journal: "identity:journal", workspace: "identity:workspace" });
const STAGE_ISSUES = Object.freeze({ workspace: "workspace-start", join: "member-join" });
const STAGE_RETRY_EVENTS = Object.freeze(["orbit-identity:changed", "orbit-collab:changed", "orbit-workspace:changed"]);
const DECORATE_EVENTS = Object.freeze(["orbit-identity:changed", "orbit-access:changed", "orbit-workspace:changed", "orbit-collab:changed", "orbit-language:changed"]);
const SPLIT_VIEW_LOAD_WAIT_MS = 30000;

const has = (fm, key) => Object.prototype.hasOwnProperty.call(fm, key);
const hasAttribution = fm => ["Author", "orbit_author", "author", "authors"].some(key => has(fm, key));
const managedKind = (fm, path = "") => Boolean(props.boardKindOf(path, fm));
const hasOwner = fm => has(fm, "Owner") || has(fm, "orbit_owner");
const authorRevision = fm => JSON.stringify(["Author", "orbit_author", "author", "authors", "Owner", "orbit_owner"].map(key => [key, has(fm, key), fm[key]]));
const drawing = (path, fm) => /\.excalidraw\.md$/i.test(path || "") || (fm != null && has(fm, "excalidraw-plugin"));
const broadcastRevision = () => `all:${language()}`;
const dateText = value => value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString().slice(0, 10) : String(value ?? "");
const loginOf = value => typeof value === "string" ? value.trim().replace(/^@/, "").toLowerCase() : "";
function refusal(path, reason) {
  return new Error(t("The properties of {path} were left as they are because of {reason}. Fix them by hand.", { path, reason: t(props.REFUSALS[reason] || props.REFUSALS.syntax) }));
}
const CONTRIBUTION_DELAY = 1500;
const TRACKED_TTL_MS = 5000;
const FOCUS_RETURN_MS = 3000;
const foldPath = value => String(value ?? "").normalize("NFC").toLowerCase();
const accessBlocks = verdict => Boolean(verdict && !verdict.ok && (verdict.enforced || verdict.reason === "loading" || verdict.reason === "protected"));
const accessDocOf = fm => ({ owner: documentOwner(fm) || "", permission: fm.orbit_permission || "team", editors: documentLogins(fm.orbit_editors), assignees: documentLogins(fm.orbit_assignees) });
function excludedFolderOf(folders, path) {
  const lower = foldPath(path);
  return (folders || []).some(folder => { const f = foldPath(String(folder).trim().replace(/^\/+|\/+$/g, "")); return Boolean(f) && (lower === f || lower.startsWith(`${f}/`)); });
}
const EPISODE_QUIET = 30 * 60 * 1000;
function authorsUnreadable(fm) {
  if (!has(fm, "Author") && ["author", "authors"].some(key => has(fm, key))) return true;
  try { canonicalAuthors(fm); return false; } catch { return true; }
}
function assertNormalizeArgs({ dryRun, final, folder, limit }) {
  const flags = [dryRun, final].every(value => typeof value === "boolean");
  if (flags && typeof folder === "string" && (limit === undefined || (Number.isInteger(limit) && limit > 0))) return;
  throw new Error(t("document.normalizeAll takes dryRun (true or false), final (true or false), folder (a vault folder) and limit (a positive whole number)."));
}
function finalCallout(text, result, final) {
  if (!final || result.refused) return result;
  const fm = props.parse(text).frontmatter, info = legacyReview(fm) ? reviewState(fm) : null;
  if (!info) return result;
  const next = recolor(result.text, info.state, info.decisionId);
  if (next === result.text) return result;
  return { ...result, text: next, changed: next !== text, changes: [...result.changes, { key: null, what: "callout" }] };
}
function controlButton(control) {
  return control.querySelector(":scope > button.orbit-person") || control.querySelector("button.orbit-person") || control.querySelector("button");
}
function focusControl(control) {
  const button = controlButton(control);
  if (!button) return false;
  button.focus({ preventScroll: true });
  return button.ownerDocument.activeElement === button;
}
function newPage(properties, actor) {
  const page = props.pageProperties(actor);
  return Object.fromEntries(Object.entries(page).filter(([key]) => key === "Author" || !has(properties, key) || (key === "Owner" && !hasOwner(properties))));
}
function ownerTarget(to, members) {
  const next = loginOf(to);
  if (!validLogin(next) || next === props.AGENT_ID || !members.some(member => member.id === next)) throw new Error(t("Select a registered member."));
  return next;
}
function assertOwnerChange(fm, owner, actor, admin) {
  if (admin || owner === actor || (!owner && canonicalAuthors(fm).includes(actor))) return;
  throw new Error(t("Only the page's owner or a maintainer can hand the page to another member."));
}
function contributedProperties(fm, actor, today, { people = true, path = "" } = {}) {
  if (!fm || typeof fm !== "object" || Array.isArray(fm) || managedKind(fm, path) || drawing(path, fm)) return null;
  const next = { ...fm }; let changed = false;
  if (people && !authorsUnreadable(fm)) {
    const authors = canonicalAuthors(fm);
    if (!authors.includes(actor)) {
      next.Author = [...authors, actor]; changed = true;
      const owner = documentOwner(fm);
      if (!hasOwner(fm) && owner) next.Owner = owner;
    }
  }
  if (dateText(fm.updated) !== today) { next.updated = today; changed = true; }
  return changed ? props.ordered(next) : null;
}
const plainProperties = fm => JSON.stringify(Object.entries(fm || {}).map(([key, value]) => [key, value instanceof Date ? dateText(value) : value]));
function revertedFrontmatter(fm, end, applied, actor, nextChar = "") {
  if (!end || !applied) return null;
  if (plainProperties(props.ordered(fm)) === plainProperties(applied.wrote)) {
    return applied.front ? { to: end, insert: applied.front } : { to: end + (nextChar === "\n" ? 1 : 0), insert: "" };
  }
  const before = applied.before, wrote = applied.wrote, next = { ...fm }; let touched = false;
  const listOf = value => Array.isArray(value) ? value : value === undefined || value === null || value === "" ? [] : [value];
  const hadActor = listOf(before.Author).some(value => loginOf(value) === actor);
  if (!hadActor && listOf(wrote.Author).some(value => loginOf(value) === actor) && listOf(next.Author).some(value => loginOf(value) === actor)) {
    const rest = listOf(next.Author).filter(value => loginOf(value) !== actor);
    if (!rest.length && !has(before, "Author")) delete next.Author; else next.Author = rest;
    touched = true;
  }
  if (has(wrote, "updated") && dateText(wrote.updated) !== dateText(before.updated) && dateText(next.updated) === dateText(wrote.updated)) {
    if (has(before, "updated")) next.updated = dateText(before.updated); else delete next.updated;
    touched = true;
  }
  for (const key of ["added", "Owner"]) {
    if (!has(before, key) && has(wrote, key) && has(next, key) && dateText(next[key]) === dateText(wrote[key])) { delete next[key]; touched = true; }
  }
  if (!touched) return null;
  if (!Object.keys(next).length && !applied.front) return { to: end + (nextChar === "\n" ? 1 : 0), insert: "" };
  return { patch: Object.fromEntries(["Author", "updated", "added", "Owner"].filter(key => has(fm, key) || has(next, key))
    .map(key => [key, has(next, key) ? next[key] : undefined])) };
}
function frontmatterEnd(doc) {
  if (doc.lines < 2 || doc.line(1).text.replace(/^\uFEFF/, "") !== "---") return 0;
  for (let n = 2, last = Math.min(doc.lines, 2000); n <= last; n++) if (doc.line(n).text === "---") return doc.line(n).to;
  return 0;
}
function textFrontmatterEnd(text) {
  const lines = text.split("\n");
  if (lines.length < 2 || lines[0].replace(/^\uFEFF/, "") !== "---") return 0;
  let offset = lines[0].length + 1;
  for (let n = 1, last = Math.min(lines.length, 2000); n < last; n++) {
    if (lines[n] === "---") return offset + 3;
    offset += lines[n].length + 1;
  }
  return 0;
}
function bodyOf(text, end) { return end ? text.slice(end).replace(/^\n/, "") : text; }
const docBody = doc => bodyOf(doc.toString(), frontmatterEnd(doc));
function contributionExtension(extension) {
  let EditorView, editorInfoField;
  try { ({ EditorView } = require("@codemirror/view")); ({ editorInfoField } = require("obsidian")); } catch { return null; }
  if (!EditorView?.updateListener || !editorInfoField) return null;
  const typed = tr => ["input", "delete", "undo", "redo", "move"].some(event => tr.isUserEvent(event));
  const inBody = tr => {
    const end = frontmatterEnd(tr.startState.doc); let hit = false;
    tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      if (end > 0) { if (fromA > end) hit = true; return; }
      if (fromA === 0 && toA === 0 && toB > fromB) {
        const inserted = tr.state.doc.sliceString(fromB, toB);
        const match = /^(?:\uFEFF)?---\r?\n(?:[\s\S]*?\r?\n)?---(?:\r?\n|$)/.exec(inserted);
        if (match && match[0].length === inserted.length) return;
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
      if (!tr.docChanged || tr.isUserEvent("orbit.contributors") || !inBody(tr)) continue;
      if (!typed(tr)) extension.externalChange(file, tr.startState.doc);
      else if (update.view.hasFocus) { extension.typedChange(file, tr.startState.doc); body = true; }
    }
    if (body) extension.queueContribution(file);
  });
}

function memberSpans(text, members) {
  const known = new Set(members.map(member => member.id));
  return mentionSpans(text, members).filter(span => span.all ? known.size > 0 : known.has(span.login));
}
function liveMentionExtension(extension) {
  let ViewPlugin, Decoration, WidgetType, StateEffect, RangeSet, syntaxTree, editorLivePreviewField, editorInfoField;
  try {
    ({ ViewPlugin, Decoration, WidgetType } = require("@codemirror/view"));
    ({ StateEffect, RangeSet } = require("@codemirror/state"));
    ({ syntaxTree } = require("@codemirror/language"));
    ({ editorLivePreviewField, editorInfoField } = require("obsidian"));
  } catch { return null; }
  if (!ViewPlugin || !Decoration || !StateEffect || !syntaxTree || !editorLivePreviewField || !editorInfoField) return null;
  const refresh = StateEffect.define(); extension.mentionViews = new Set();
  extension.refreshMentions = () => {
    const revision = JSON.stringify([extension.plugin.getMembers().map(member => [member.id, member.label, member.aliases]), extension.plugin.settings?.excludedFolders, extension.disposed, language()]);
    if (revision === extension.mentionRevision) return;
    extension.mentionRevision = revision;
    for (const view of extension.mentionViews) view.dispatch({ effects: refresh.of(null) });
  };
  const Pill = typeof WidgetType === "function" ? class extends WidgetType {
    constructor(login, label, hue) { super(); this.login = login; this.label = label; this.hue = hue; }
    eq(other) { return other.login === this.login && other.label === this.label && other.hue === this.hue; }
    toDOM(view) {
      ensureKitStyles(view.dom, "people");
      const node = view.dom.ownerDocument.createElement("span");
      node.className = "orbit-mention-live orbit-mention-pill"; node.textContent = `@${this.label || this.login}`;
      node.style.setProperty("--orbit-person-hue", String(this.hue)); node.dataset.orbitLogin = this.login;
      node.setAttribute("role", "button"); node.setAttribute("aria-label", personTitle(this.login, this.label));
      node.addEventListener("mousedown", event => event.preventDefault());
      node.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); extension.openMember(this.login); });
      return node;
    }
  } : null;
  const AllPill = Pill && class extends WidgetType {
    constructor(label) { super(); this.label = label; }
    eq(other) { return other.label === this.label; }
    toDOM(view) {
      ensureKitStyles(view.dom, "people");
      const node = view.dom.ownerDocument.createElement("span");
      node.className = "orbit-mention-live orbit-mention-pill orbit-mention-all"; node.textContent = this.label; node.dataset.orbitAll = "true";
      node.setAttribute("role", "button"); node.setAttribute("aria-label", t("Mention of all members"));
      node.addEventListener("mousedown", event => event.preventDefault());
      node.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); extension.openBroadcast(); });
      return node;
    }
  };
  const rescan = StateEffect.define();
  const MENTION_RESCAN_DELAY_MS = 40;
  const RANGE_MAX_EXTEND = 65536;
  const LITERAL_NODE_RE = /code|fence|frontmatter|yaml|comment|link|url|math|html/i;
  const isEmbeddedLiveEditor = view => {
    const facet = getLiveEditorFacet();
    if (facet && view?.state && typeof view.state.facet === "function") {
      try { if (view.state.facet(facet)) return true; } catch {}
    }
    return Boolean(view?.dom?.closest?.(".orbit-live-editor"));
  };
  const mergeRanges = ranges => {
    if (ranges.length <= 1) return ranges;
    const sorted = [...ranges].sort((a, b) => a.from - b.from || a.to - b.to);
    const merged = [{ from: sorted[0].from, to: sorted[0].to }];
    for (let i = 1; i < sorted.length; i++) {
      const prev = merged[merged.length - 1], cur = sorted[i];
      if (cur.from <= prev.to) prev.to = Math.max(prev.to, cur.to);
      else merged.push({ from: cur.from, to: cur.to });
    }
    return merged;
  };
  const scanLineFenceState = (lines, state = { fence: null, fenceFrom: 0, inMath: false, mathFrom: 0, inComment: false, commentFrom: 0 }) => {
    for (let i = 0; i < lines.length; i++) {
      const text = typeof lines[i] === "string" ? lines[i] : lines[i].text;
      const lineFrom = typeof lines[i] === "string" ? 0 : lines[i].from;
      if (state.fence) {
        const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(text);
        if (close && close[1][0] === state.fence.char && close[1].length >= state.fence.length) state.fence = null;
        continue;
      }
      if (state.inMath) { if (/^\s*\$\$\s*$/.test(text)) state.inMath = false; continue; }
      if (state.inComment) { if (text.includes("-->")) state.inComment = false; continue; }
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
      if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
        state.fence = { char: open[1][0], length: open[1].length };
        state.fenceFrom = lineFrom;
        continue;
      }
      if (/^ {0,3}\$\$/.test(text)) {
        if (!/^\s*\$\$.+\$\$\s*$/.test(text)) { state.inMath = true; state.mathFrom = lineFrom; }
        continue;
      }
      if (/^\s*<!--/.test(text) && !text.includes("-->")) { state.inComment = true; state.commentFrom = lineFrom; }
    }
    return state;
  };
  const expandScanRanges = (doc, visibleRanges, tree) => {
    const docLen = Number(doc?.length) || 0;
    if (!docLen || !Array.isArray(visibleRanges) || !visibleRanges.length) return [];
    if (typeof doc.sliceString !== "function" || typeof doc.lineAt !== "function") return [{ from: 0, to: docLen }];
    const expanded = [];
    for (const visible of visibleRanges) {
      let from = Math.max(0, Math.min(docLen, visible.from));
      let to = Math.max(from, Math.min(docLen, visible.to));
      try {
        from = doc.lineAt(from).from;
        to = doc.lineAt(to).to;
      } catch {}
      if (typeof tree?.resolveInner === "function") {
        for (const pos of [from, to]) {
          for (const bias of [1, -1]) {
            for (let node = tree.resolveInner(pos, bias); node; node = node.parent) {
              if (LITERAL_NODE_RE.test(node.name)) {
                if (node.from < from && from - node.from <= RANGE_MAX_EXTEND) from = node.from;
                if (node.to > to && node.to - to <= RANGE_MAX_EXTEND) to = node.to;
              }
            }
          }
        }
      }
      if (typeof doc.line === "function") {
        try {
          const startLine = doc.lineAt(from).number;
          const endLine = doc.lineAt(to).number;
          const maxLines = typeof doc.lines === "number" ? doc.lines : endLine;
          if (startLine > 1) {
            const backFromLine = Math.max(1, startLine - 100);
            const preLines = [];
            for (let ln = backFromLine; ln < startLine; ln++) preLines.push(doc.line(ln));
            const preState = scanLineFenceState(preLines);
            if (preState.fence) from = Math.min(from, preState.fenceFrom);
            else if (preState.inMath) from = Math.min(from, preState.mathFrom);
            else if (preState.inComment) from = Math.min(from, preState.commentFrom);
            if (backFromLine === 1 && preLines.length && preLines[0].text.trim() === "---") {
              let closedFm = false;
              for (let i = 1; i < preLines.length; i++) if (/^(?:---|\.\.\.)\s*$/.test(preLines[i].text)) { closedFm = true; break; }
              if (!closedFm) from = 0;
            }
          }
          const curState = scanLineFenceState(doc.sliceString(from, to).split(/\r?\n/));
          if (curState.fence || curState.inMath || curState.inComment) {
            for (let ln = endLine + 1, budget = 0; ln <= maxLines && budget < RANGE_MAX_EXTEND; ln++) {
              const line = doc.line(ln);
              budget += line.length + 1;
              to = line.to;
              scanLineFenceState([line], curState);
              if (!curState.fence && !curState.inMath && !curState.inComment) break;
            }
          }
        } catch {}
      }
      expanded.push({ from, to });
    }
    return mergeRanges(expanded);
  };
  const coversRanges = (scanned, visible) => Array.isArray(scanned) && scanned.length > 0 && Array.isArray(visible)
    && visible.every(range => scanned.some(slot => slot.from <= range.from && range.to <= slot.to));
  const scanVisibleSpans = (doc, scanRanges, members) => {
    if (!scanRanges.length) return [];
    if (typeof doc.sliceString !== "function") return memberSpans(doc.toString(), members);
    const spans = [], seen = new Set();
    for (const range of scanRanges) {
      const slice = doc.sliceString(range.from, range.to);
      for (const span of memberSpans(slice, members)) {
        const from = range.from + span.from, to = range.from + span.to;
        const key = `${from}:${to}:${span.all ? "*" : span.login}`;
        if (seen.has(key)) continue;
        seen.add(key);
        spans.push({ ...span, from, to });
      }
    }
    spans.sort((a, b) => a.from - b.from || a.to - b.to);
    return spans;
  };
  const build = (view, cache, { rescanSpans = false } = {}) => {
    const path = view.state.field(editorInfoField, false)?.file?.path;
    if (extension.disposed || isEmbeddedLiveEditor(view) || !path || !extension.allowed(path) || view.state.doc.length > 1048576) return Decoration.none;
    const live = !!view.state.field(editorLivePreviewField, false), members = extension.plugin.getMembers();
    const tree = syntaxTree(view.state), visible = view.visibleRanges || [];
    if (rescanSpans || !cache.spans || !coversRanges(cache.scannedRanges, visible)) {
      const scanRanges = expandScanRanges(view.state.doc, visible, tree);
      cache.scannedRanges = scanRanges;
      cache.spans = scanVisibleSpans(view.state.doc, scanRanges, members);
    }
    const marks = [], selection = view.state.selection?.ranges || [];
    for (const span of cache.spans) {
      if (!visible.some(range => span.from >= range.from && span.to <= range.to)) continue;
      let literal = false;
      for (let node = tree.resolveInner(span.from, 1); node; node = node.parent) {
        if (/code|frontmatter|yaml|comment|link|url|math|html/i.test(node.name)) { literal = true; break; }
      }
      if (literal) continue;
      const editing = selection.some(range => range.from <= span.to && range.to >= span.from);
      if (span.all) {
        marks.push((live && AllPill && !editing ? Decoration.replace({ widget: new AllPill(t("@All")) })
          : Decoration.mark({ class: "orbit-mention-live orbit-mention-all", attributes: { title: t("Mention of all members"), "data-orbit-all": "true" } })).range(span.from, span.to));
        continue;
      }
      const label = members.find(member => member.id === span.login)?.label, hue = personColor(span.login, members);
      marks.push((live && Pill && !editing ? Decoration.replace({ widget: new Pill(span.login, label, hue) })
        : Decoration.mark({ class: "orbit-mention-live", attributes: { title: personTitle(span.login, label), style: `--orbit-person-hue:${hue}`, "data-orbit-login": span.login } })).range(span.from, span.to));
    }
    return Decoration.set(marks, true);
  };
  return ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
      this.rescanTimer = null;
      this.destroyed = false;
      this.embedded = isEmbeddedLiveEditor(view);
      if (this.embedded) { this.decorations = Decoration.none; return; }
      ensureKitStyles(view.dom, "people");
      extension.mentionViews.add(view);
      this.decorations = build(view, this, { rescanSpans: true });
    }
    scheduleRescan(view) {
      clearTimeout(this.rescanTimer);
      this.rescanTimer = setTimeout(() => {
        this.rescanTimer = null;
        if (this.destroyed || extension.disposed || isEmbeddedLiveEditor(view)) return;
        const scanned = {}, decorations = build(view, scanned, { rescanSpans: true });
        const adopt = () => { this.decorations = decorations; this.spans = scanned.spans; this.scannedRanges = scanned.scannedRanges; };
        if (typeof RangeSet?.eq === "function" && this.decorations && RangeSet.eq([this.decorations], [decorations])) { adopt(); return; }
        if (typeof view.dispatch === "function") {
          this.rescanned = { doc: view.state.doc, adopt };
          try { view.dispatch({ effects: rescan.of(true) }); return; } catch { this.rescanned = null; }
        }
        adopt();
      }, MENTION_RESCAN_DELAY_MS);
      this.rescanTimer?.unref?.();
    }
    update(update) {
      this.view = update.view || this.view;
      if (this.embedded || isEmbeddedLiveEditor(this.view)) {
        if (!this.embedded) {
          this.embedded = true;
          clearTimeout(this.rescanTimer);
          this.rescanTimer = null;
          extension.mentionViews.delete(this.view);
        }
        this.decorations = Decoration.none;
        return;
      }
      const scanned = this.rescanned;
      this.rescanned = null;
      const effects = Array.isArray(update.transactions) ? update.transactions : [];
      const refreshed = effects.some(tx => tx.effects?.some(effect => effect.is(refresh)));
      const rescanned = effects.some(tx => tx.effects?.some(effect => effect.is(rescan)));
      const live = update.state.field(editorLivePreviewField, false);
      if (update.docChanged && !refreshed && !rescanned) {
        if (typeof this.decorations?.map === "function") this.decorations = this.decorations.map(update.changes);
        if (Array.isArray(this.spans) && typeof update.changes?.mapPos === "function") {
          this.spans = this.spans
            .map(span => ({ ...span, from: update.changes.mapPos(span.from, 1), to: update.changes.mapPos(span.to, -1) }))
            .filter(span => span.from < span.to);
        }
        if (Array.isArray(this.scannedRanges) && typeof update.changes?.mapPos === "function") {
          this.scannedRanges = mergeRanges(this.scannedRanges
            .map(range => ({ from: update.changes.mapPos(range.from, -1), to: update.changes.mapPos(range.to, 1) }))
            .filter(range => range.from < range.to));
        }
        this.scheduleRescan(this.view);
        return;
      }
      if (refreshed || rescanned) {
        clearTimeout(this.rescanTimer);
        this.rescanTimer = null;
        this.spans = null;
        this.scannedRanges = null;
      }
      if (rescanned && !refreshed && scanned?.doc === update.state.doc && !update.viewportChanged && !update.selectionSet) { scanned.adopt(); return; }
      if (refreshed || rescanned || update.viewportChanged || (live && update.selectionSet) || update.startState?.field(editorLivePreviewField, false) !== live) {
        this.decorations = build(this.view, this, { rescanSpans: refreshed || rescanned });
      }
    }
    destroy() {
      this.destroyed = true;
      clearTimeout(this.rescanTimer);
      this.rescanTimer = null;
      extension.mentionViews.delete(this.view);
    }
  }, { decorations: value => value.decorations, eventHandlers: { mousedown(event) {
    const node = event.target?.closest?.(".orbit-mention-live[data-orbit-login], .orbit-mention-live[data-orbit-all]");
    if (!node || !(event.metaKey || event.ctrlKey)) return false;
    event.preventDefault(); if (node.dataset.orbitAll) extension.openBroadcast(); else extension.openMember(node.dataset.orbitLogin); return true;
  } } });
}
const trackedRepos = new Map();
function refreshTracked(base) {
  const cached = trackedRepos.get(base);
  if (cached?.promise) return cached.promise;
  let settled = false, promise = null;
  promise = new Promise((resolve, reject) => {
    execFile("git", ["-C", base, "ls-files", "-z"], { timeout: 5000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
      settled = true;
      const current = trackedRepos.get(base);
      if (current && promise && current.promise === promise) current.promise = null;
      if (!error) {
        const raw = Buffer.isBuffer(stdout) ? stdout.toString("utf8") : String(stdout || "");
        const set = new Set(raw.split("\0").filter(Boolean).map(item => String(item).normalize("NFC")));
        trackedRepos.set(base, { at: Date.now(), set, promise: null });
        resolve(set);
      } else {
        trackedRepos.delete(base);
        reject(new Error(t("Cannot establish local-file provenance; attribution was not written.")));
      }
    });
  });
  if (!settled) trackedRepos.set(base, { at: cached?.at || 0, set: cached?.set || null, promise });
  return promise;
}
async function untracked(base, path, { warmOnly = false } = {}) {
  const key = String(path ?? "").normalize("NFC");
  const cached = trackedRepos.get(base);
  if (cached?.set && Date.now() - cached.at < TRACKED_TTL_MS) return !cached.set.has(key);
  if (warmOnly) {
    if (!cached?.promise) void refreshTracked(base).catch(() => {});
    return null;
  }
  const set = await refreshTracked(base);
  return !set.has(key);
}

function untrackedSingle(base, path) {
  return new Promise((resolve, reject) => {
    execFile("git", ["-C", base, "ls-files", "--error-unmatch", "--", String(path ?? "")], { timeout: 5000, maxBuffer: 8192, windowsHide: true }, error => {
      if (!error) resolve(false);
      else if (error.code === 1) resolve(true);
      else reject(new Error(t("Cannot establish local-file provenance; attribution was not written.")));
    });
  });
}
class IdentityExtension {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app; this.localCreates = new Map(); this.timers = new Map(); this.contributions = new Map(); this.episodes = new Map();
    this.disposed = false; this.ready = false; this.memberFolders = new MemberFolders(plugin);
    this.stages = new Map(); this.signalled = new Set(); this.joinQueue = Promise.resolve();
  }
  ensureMemberFolders(login) { return this.memberFolders.ensure(login); }
  allowed(path) { try { this.plugin.validateNotePath(path); return !inStore(path); } catch { return false; } }
  pillPath(path) { if (!path) return true; try { this.plugin.validateNotePath(path); return true; } catch { return false; } }
  async start() {
    if (this.disposed) return;
    if (this.plugin.settingsTrusted === false) throw new Error(t("Repair local exclusion settings and reload Identity before automatic collaboration starts."));
    this.startedAt ??= Date.now();
    this.registerEditor();
    this.installAttribution();
    this.watchStages();
    await Promise.all([
      this.runStage("journal", () => this.plugin.refresh({ identity: !this.plugin.identityAttempted })),
      this.runStage("scope", () => this.plugin.workspaceService.loadScope()).then(loaded => (loaded ? this.restoreWorkspace() : false)),
    ]);
    if (this.disposed) return;
    await this.runStage("workspace", () => this.startWorkspace());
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
    const current = this.stages.get(name);
    if (current && current.state !== "failed") return current.promise;
    const stage = { state: "running", error: current?.error || null, promise: null };
    this.stages.set(name, stage);
    stage.promise = Promise.resolve().then(work).then(() => {
      if (this.disposed) return false;
      stage.state = "done"; stage.error = null;
      this.stageReached(name);
      return true;
    }, error => {
      if (this.disposed) return false;
      stage.state = "failed"; stage.error = error;
      this.reportStage(name, error);
      return false;
    });
    return stage.promise;
  }
  reportStage(name, error) {
    if (!STAGE_ISSUES[name]) return;
    this.reportingStage = true;
    try { this.quiet(STAGE_ISSUES[name], error); } finally { this.reportingStage = false; }
  }
  stageReached(name) {
    if (STAGE_ISSUES[name]) this.plugin.setIssue?.(STAGE_ISSUES[name], null);
    if (name === "journal") this.ready = true;
    if (STAGE_MILESTONES[name]) this.milestone(STAGE_MILESTONES[name], true);
    if (name === "journal" || name === "scope") void this.joinWhenReady();
  }
  milestone(name, reached) {
    try {
      const { startupScheduler } = require("../orbit-core/runtime/startup");
      const scheduler = startupScheduler(this.app);
      if (reached) { scheduler.signal(name); this.signalled.add(name); }
      else { scheduler.reset(name); this.signalled.delete(name); }
    } catch (error) { this.plugin.logger?.warn?.("identity.milestone-failed", { milestone: name, error: error?.message }); }
  }
  watchStages() {
    if (this.stagesWatched || this.disposed) return;
    this.stagesWatched = true;
    for (const event of STAGE_RETRY_EVENTS) this.plugin.registerEvent(this.app.workspace.on(event, () => this.queueStageRetry()));
  }
  queueStageRetry() {
    if (this.disposed || this.retryQueued || this.reportingStage || ![...this.stages.values()].some(stage => stage.state === "failed")) return;
    this.retryQueued = true;
    queueMicrotask(() => { this.retryQueued = false; void this.resume(); });
  }
  assertJournalHealthy() {
    const plugin = this.plugin, stage = this.stages.get("journal");
    if (plugin.journalError || plugin.identityError || plugin.journal?.errors?.().length) throw stage?.error || new Error(plugin.journalError || plugin.identityError);
  }
  async reloadInvalidScope() {
    const workspace = this.plugin.workspaceService;
    if (workspace.scopeError) await workspace.loadScope();
    if (workspace.scopeError) throw new Error(workspace.scopeError);
  }
  async restoreWorkspace() {
    const workspace = this.plugin.workspaceService;
    if (this.disposed || typeof workspace?.restore !== "function") return false;
    try {
      const published = await workspace.restore();
      if (published && !this.disposed) this.milestone(STAGE_MILESTONES.workspace, true);
      return Boolean(published);
    } catch (error) {
      this.plugin.logger?.warn?.("identity.workspace-restore-failed", { error: error?.message || "Error" });
      return false;
    }
  }
  async startWorkspace() {
    const workspace = this.plugin.workspaceService;
    try { await workspace.start(); }
    catch (error) {
      if (this.disposed || workspace.scopeError || typeof workspace.scan !== "function") throw error;
      await workspace.scan();
      workspace.schedulePacking?.();
    }
  }
  async rescanWorkspace() {
    const workspace = this.plugin.workspaceService;
    if (workspace.scopeError) await workspace.loadScope();
    await workspace.scan();
    workspace.schedulePacking?.();
  }
  joinWhenReady() {
    if (this.disposed || this.stageState("journal") !== "done" || this.stageState("scope") !== "done") return Promise.resolve(false);
    return this.runStage("join", () => this.joinStage());
  }
  async joinStage() {
    const workspace = this.plugin.workspaceService, known = new Set(workspace?.personalPaths || []);
    await this.join();
    if (this.disposed || this.stageState("workspace") === "idle") return;
    const unindexed = [...(workspace?.personalPaths || [])].filter(path => !known.has(path) && !workspace.documents?.has?.(path));
    if (unindexed.length) workspace.schedule?.();
  }
  registerEditor() {
    if (this.editorRegistered || this.disposed) return;
    this.editorRegistered = true;
    this.plugin.registerEditorSuggest(new MentionSuggest(this.app));
    this.plugin.registerMarkdownPostProcessor((element, context) => this.renderMentions(element, context));
    const mentions = liveMentionExtension(this);
    if (mentions && typeof this.plugin.registerEditorExtension === "function") this.plugin.registerEditorExtension(mentions);
    const contributions = contributionExtension(this);
    if (contributions && typeof this.plugin.registerEditorExtension === "function") this.plugin.registerEditorExtension(contributions);
    this.plugin.registerEvent(this.app.workspace.on("layout-change", () => { this.queueDecorate(); this.closeEpisodes(); }));
    this.plugin.registerEvent(this.app.workspace.on("file-open", () => this.queueDecorate()));
    this.plugin.registerEvent(this.app.metadataCache.on("changed", file => this.queueDecorate(file?.path)));
    for (const event of DECORATE_EVENTS) this.plugin.registerEvent(this.app.workspace.on(event, () => this.queueDecorate()));
    this.observer = new MutationObserver(records => {
      const views = new Set();
      for (const record of records) {
        if (![...record.addedNodes].some(node => node.nodeType === 1 && !node.closest?.(".orbit-author-control, .orbit-person, .orbit-mention-live") && !node.classList?.contains("orbit-author-control"))) continue;
        const view = this.observedViews.get(record.target.closest?.(".metadata-container, .view-header-title-container") || record.target);
        if (view) views.add(view);
      }
      for (const view of views) if (this.drawView(view, true)) this.decorateView(view);
    });
    this.observedViews = new WeakMap();
    this.observed = new WeakSet();
    this.queueDecorate();
  }
  installAttribution() {
    if (this.attributionInstalled || this.disposed) return;
    this.attributionInstalled = true;
    const extension = this; const vault = this.app.vault;
    this.originalCreate = vault.create;
    this.wrappedCreate = async function(path, data, ...args) {
      const intent = { actor: extension.plugin.getActor(), file: null };
      if (!extension.disposed && extension.allowed(path)) extension.localCreates.set(path, intent);
      try {
        const contents = extension.localCreates.get(path) === intent ? await extension.withCreationProperties(path, data, intent) : data;
        const file = await extension.originalCreate.call(this, path, contents, ...args);
        if (extension.localCreates.get(path) === intent && file.path === path && vault.getAbstractFileByPath(path) === file) {
          intent.file = file;
          if (intent.injected) { extension.watchTemplate(file, intent); void extension.created(file, intent).catch(e => extension.quiet("attribution", e)); }
          else extension.schedule(file);
        } else if (extension.localCreates.get(path) === intent) extension.localCreates.delete(path);
        return file;
      } catch (error) { if (extension.localCreates.get(path) === intent) extension.localCreates.delete(path); throw error; }
    };
    vault.create = this.wrappedCreate;
    this.plugin.registerEvent(this.app.vault.on("rename", (file, old) => {
      if (hiddenPath(old) && hiddenPath(file.path)) return;
      const intent = this.localCreates.get(old); this.clearIntent(old);
      if (intent?.file === file && this.allowed(file.path)) { this.localCreates.set(file.path, intent); this.schedule(file); }
    }));
    this.plugin.registerEvent(this.app.vault.on("delete", file => {
      if (hiddenPath(file.path)) return;
      this.clearIntent(file.path); this.episodes.delete(file);
    }));
  }
  quiet(key, error) {
    if (typeof this.plugin.setIssue === "function") this.plugin.setIssue(key, error); else this.plugin.notifyError(error);
  }
  join() {
    const run = this.joinQueue.then(() => this.joinOnce());
    this.joinQueue = run.catch(() => {});
    return run;
  }
  async joinOnce() {
    const actor = this.plugin.getActor();
    if (actor && !this.plugin.journal.get("member", actor)) await this.plugin.mutate("member", actor, { label: actor });
    if (actor) {
      await this.syncFolders(actor);
      this.plugin.changed();
    }
  }
  labelOf(login) { return this.plugin.getMembers().find(member => member.id === login)?.label || login; }
  async syncFolders(login) {
    clearTimeout(this.folderTimer); this.folderTimer = null;
    try {
      const rule = this.excludedRule = this.memberFolders.exclusion?.(login, this.labelOf(login)) || "";
      if (rule) {
        this.memberFolders.renaming = false;
        throw new Error(t("Your member task files are excluded by “{rule}”, so Orbit cannot create or update your task list and personal board. Remove that exclusion from the shared scope or Identity settings.", { rule }));
      }
      await this.ensureMemberFolders(login);
      await this.plugin.workspaceService.ensurePersonalTasks?.(login);
      this.plugin.folderError = ""; this.folderFailures = 0; this.folderLabel = this.labelOf(login);
      await this.relocateMemberFolders(login);
    } catch (error) { this.folderBlocked(login, error); }
  }
  async relocateMemberFolders(login) {
    if (!this.plugin.isAdmin?.(login)) return;
    try {
      const result = await this.memberFolders.relocateMembers(login);
      if (result.relocated || result.upgraded || result.failed) this.plugin.logger?.info?.("member-folders.relocated", result);
    } catch (error) { this.plugin.logger?.warn?.("member-folders.relocate-failed", { error: error?.name || "Error" }); }
  }
  folderBlocked(login, error) {
    if (this.disposed) return;
    const message = t(error.message);
    this.plugin.folderError = this.memberFolders.renaming ? t("Folder rename pending: {error} Orbit retries automatically.", { error: message }) : message;
    this.folderFailures = (this.folderFailures || 0) + 1;
    clearTimeout(this.folderTimer);
    this.folderTimer = setTimeout(() => {
      this.folderTimer = null;
      if (this.disposed || this.plugin.disposed || this.plugin.getActor() !== login) return;
      void this.syncFolders(login).then(() => this.plugin.changed());
    }, error.retryAfter || Math.min(300000, 15000 * 2 ** Math.min(this.folderFailures - 1, 5)));
    this.folderTimer?.unref?.();
  }
  foldersStale() {
    const actor = this.plugin.getActor();
    if (this.ready && actor && this.excludedRule && !this.memberFolders.exclusion?.(actor, this.labelOf(actor))) return true;
    return this.ready && !this.folderTimer && !!actor && this.folderLabel !== undefined && this.labelOf(actor) !== this.folderLabel;
  }
  openMember(login, panel) {
    if (this.disposed || this.plugin.disposed) return;
    const board = this.app.plugins?.plugins?.["orbit-board"]?.api, card = () => this.plugin.openMemberProfile?.(login);
    if (typeof board?.openForMember !== "function") { card(); return; }
    Promise.resolve().then(() => panel ? board.openForMember(login, panel) : board.openForMember(login)).catch(card);
  }
  openBroadcast() { const actor = this.plugin.getActor?.(); if (actor) this.openMember(actor, "mentions"); }
  schedule(file) {
    if (!file || this.disposed) return;
    const path = file.path; clearTimeout(this.timers.get(path));
    this.timers.set(path, setTimeout(() => { this.timers.delete(path); void this.attribute(file).then(() => this.plugin.setIssue?.("attribution", null), e => this.quiet("attribution", e)); }, 1500));
  }
  clearIntent(path) { clearTimeout(this.timers.get(path)); this.timers.delete(path); this.localCreates.delete(path); }
  async attribute(file) {
    const path = file.path; const intent = this.localCreates.get(path); let retry = false;
    if (!intent) return;
    const current = () => !this.disposed && this.ready && this.plugin.settings.autoAttributeNewNotes
      && intent.file === file && this.localCreates.get(path) === intent && file.path === path
      && this.app.vault.getAbstractFileByPath(path) === file && this.allowed(path) && this.plugin.getActor() === intent.actor;
    try {
      if (!current()) return;
      const actor = intent.actor; if (!validLogin(actor)) throw new Error(t("New-note attribution requires an identified creator."));
      const adapter = this.app.vault.adapter;
      if (await adapter.exists(".git/index.lock")) { if (current()) { retry = true; this.schedule(file); } return; }
      if (!await untracked(adapter.getBasePath(), path) || !current()) return;
      const section = this.sectionOf(path);
      if (!section) {
        if (current() && (intent.waitAttempts = (intent.waitAttempts || 0) + 1) <= 10) { retry = true; this.schedule(file); }
        return;
      }
      const accessVerdict = this.plugin.access?.can?.("edit", path, { actor });
      if (accessVerdict && !accessVerdict.ok) {
        if (accessVerdict.reason === "loading" && current() && (intent.waitAttempts = (intent.waitAttempts || 0) + 1) <= 10) { retry = true; this.schedule(file); return; }
        if (accessVerdict.enforced || accessVerdict.reason === "protected") return;
      }
      const raw = await this.app.vault.read(file), fm = props.parse(raw).frontmatter;
      const dates = properties => Object.fromEntries(["added", "updated"].filter(key => !properties[key]).map(key => [key, localDate()]));
      const agent = section === "agent";
      const view = this.editorFor(file), cm = view?.editor?.cm;
      let Transaction = null;
      if (cm) try { ({ Transaction } = require("@codemirror/state")); } catch { Transaction = null; }
      if (cm && (cm.composing || cm.compositionStarted)) {
        if (current() && (intent.waitAttempts = (intent.waitAttempts || 0) + 1) <= 10) { retry = true; this.schedule(file); }
        return;
      }
      const tryEditorInject = async patchFn => {
        if (!cm || !Transaction) return null;
        const liveText = cm.state.doc.toString();
        const liveRead = props.parse(liveText);
        if (liveRead.refused || managedKind(liveRead.frontmatter, path) || drawing(path, liveRead.frontmatter)) return null;
        const patch = patchFn(liveRead.frontmatter);
        if (!patch) return null;
        const result = props.plan(liveText, { section, location: this.locationOf(path), path, patch });
        if (result.refused || !result.changed) return null;
        this.plugin.workspaceService.assertWrite();
        const changes = cm.state.changes({ from: 0, to: result.to, insert: result.insert });
        cm.dispatch({ changes, selection: cm.state.selection.map(changes, 1), scrollIntoView: false,
          annotations: [Transaction.addToHistory.of(false), Transaction.userEvent.of("orbit.contributors")] });
        return result;
      };
      if (agent) {
        if (!managedKind(fm, path) && !drawing(path, fm) && (!has(fm, "added") || !has(fm, "updated")) && current()) {
          const live = await tryEditorInject(properties => managedKind(properties, path) ? null : dates(properties));
          if (!live) {
            this.plugin.workspaceService.assertWrite();
            await this.rewrite(file, properties => {
              if (!current()) throw new Error(t("The created note or identity changed before attribution."));
              return managedKind(properties, path) ? null : dates(properties);
            });
          }
        }
      } else if (!hasAttribution(fm) && !managedKind(fm, path) && !drawing(path, fm)) {
        if (!current()) return;
        const written = await tryEditorInject(properties => {
          if (hasAttribution(properties) || managedKind(properties, path)) return null;
          return { ...newPage(properties, actor), ...dates(properties) };
        }) || await (async () => {
          this.plugin.workspaceService.assertWrite();
          return this.rewrite(file, properties => {
            if (!current()) throw new Error(t("The created note or identity changed before attribution."));
            this.plugin.workspaceService.assertWrite();
            if (hasAttribution(properties) || managedKind(properties, path)) return null;
            return { ...newPage(properties, actor), ...dates(properties) };
          });
        })();
        if (written) await this.plugin.workspaceService.audit({ action: "new-note-attribution", actor, path, after: { Author: [...written.frontmatter.Author], Owner: documentOwner(written.frontmatter) } });
      }
    } finally { if (!retry && this.localCreates.get(path) === intent) this.clearIntent(path); }
  }
  async withCreationProperties(path, data, intent) {
    try {
      if (typeof data !== "string" || /^(?:\uFEFF)?---\r?\n/.test(data) || !this.creationTarget(path, intent.actor)) return data;
      if (!data.trim() && this.templaterRuns(path)) return data;
      const adapter = this.app.vault.adapter, base = adapter.getBasePath?.();
      if (!base || await adapter.exists(".git/index.lock") || !this.creationTarget(path, intent.actor)) return data;
      const quick = await untracked(base, path, { warmOnly: true });
      const isUntracked = typeof quick === "boolean" ? quick : await untrackedSingle(base, path);
      if (!isUntracked || !this.creationTarget(path, intent.actor)) return data;
      const verdict = this.plugin.access?.can?.("create", path, { actor: intent.actor });
      if (accessBlocks(verdict)) return data;
      const date = localDate(), actor = intent.actor;
      const section = this.sectionOf(path);
      if (!section) return data;
      if (section === "agent") { intent.injected = { agent: true }; return `${props.serialize({ added: date, updated: date })}${data}`; }
      intent.injected = props.pageProperties(actor);
      return `${props.serialize({ added: date, updated: date, ...props.pageProperties(actor) })}${data}`;
    } catch { return data; }
  }
  creationTarget(path, actor) {
    return !this.disposed && this.ready && this.plugin.settings.autoAttributeNewNotes && validLogin(actor) && this.plugin.getActor() === actor
      && this.allowed(path) && !drawing(path) && !this.plugin.workspaceService.personalPaths?.has(path);
  }
  templaterRuns(path) {
    const settings = this.app.plugins?.plugins?.["templater-obsidian"]?.settings;
    if (!settings?.trigger_on_file_creation) return false;
    const folders = settings.enable_folder_templates !== false ? settings.folder_templates || [] : [];
    if (folders.some(entry => entry?.template && (!entry.folder || entry.folder === "/" || within(path, entry.folder)))) return true;
    const files = settings.enable_file_templates ? settings.file_templates || [] : [];
    return files.some(entry => { try { return Boolean(entry?.template) && new RegExp(entry.regex).test(path); } catch { return false; } });
  }
  watchTemplate(file, intent) {
    this.templateWatches ||= new Map(); this.templateWatches.get(file.path)?.();
    let ref = null, timer = null;
    const stop = () => { if (ref) this.app.vault.offref?.(ref); ref = null; clearTimeout(timer); if (this.templateWatches.get(file.path) === stop) this.templateWatches.delete(file.path); };
    ref = this.app.vault.on?.("modify", changed => {
      if (changed !== file) return;
      stop(); void this.restoreCreation(file, intent).catch(e => this.quiet("attribution", e));
    });
    timer = setTimeout(stop, 5000); timer?.unref?.();
    this.templateWatches.set(file.path, stop);
  }
  async restoreCreation(file, intent) {
    const actor = intent.actor, agent = Boolean(intent.injected?.agent), path = file.path;
    const current = () => !this.disposed && this.plugin.getActor() === actor && file.path === path && this.app.vault.getAbstractFileByPath(path) === file && this.allowed(path);
    const lost = fm => !managedKind(fm, path) && (!has(fm, "added") || !has(fm, "updated") || (!agent && !hasAttribution(fm)));
    if (!current()) return;
    const read = props.parse(await this.app.vault.read(file));
    if (read.refused || !lost(read.frontmatter) || !current()) return;
    this.plugin.workspaceService.assertWrite();
    await this.rewrite(file, properties => {
      if (!current() || !lost(properties)) return null;
      const date = localDate(), patch = {};
      if (!agent && !hasAttribution(properties)) { patch.Author = [actor]; if (!hasOwner(properties)) patch.Owner = actor; }
      if (!has(properties, "added")) patch.added = date;
      if (!has(properties, "updated")) patch.updated = date;
      return patch;
    });
  }
  async created(file, intent) {
    const path = file.path;
    this.clearIntent(path);
    if (!intent.injected.agent) await this.plugin.workspaceService.audit({ action: "new-note-attribution", actor: intent.actor, path, after: intent.injected });
    this.plugin.setIssue?.("attribution", null);
  }
  sectionOf(path) {
    if (vaultPaths.agentFolderOf(path) !== null) return "agent";
    const plugins = this.app.plugins, split = plugins?.plugins?.["orbit-split-explorer"];
    if (plugins?.enabledPlugins?.has?.("orbit-split-explorer") && (!split || split._loaded === false)) { this.splitViewWaiting(); return null; }
    if (this.splitViewIssue) { this.splitViewIssue = false; this.plugin.setIssue?.("split-view", null); }
    try {
      const section = typeof split?.api?.sectionOf === "function" ? split.api.sectionOf(path) : split?.sectionOfPath?.(path);
      if (section === "human" || section === "agent") return section;
    } catch {}
    return "human";
  }
  splitViewWaiting() {
    if (this.splitViewIssue || this.disposed || !this.startedAt || Date.now() - this.startedAt < SPLIT_VIEW_LOAD_WAIT_MS) return;
    this.splitViewIssue = true;
    this.quiet("split-view", new Error(t("Orbit Split View did not load, so new notes get no properties.")));
  }
  contributionTarget(file, actor) {
    if (this.disposed || !this.ready || !this.plugin.settings.autoAttributeNewNotes || !validLogin(actor) || this.plugin.getActor() !== actor) return null;
    if (!file || file.extension !== "md" || this.app.vault.getAbstractFileByPath(file.path) !== file || !this.allowed(file.path)) return null;
    const path = file.path;
    if (inStore(path) || protectedPath(path) || drawing(path) || archivedPath(path, this.app) || this.plugin.workspaceService.personalPaths?.has(path) || this.templatePath(path)) return null;
    const accessVerdict = this.plugin.access?.can?.("edit", path, { actor });
    if (accessBlocks(accessVerdict)) return null;
    const section = this.sectionOf(path);
    if (!section) return null;
    if (section === "agent") return "dates";
    if (excludedFolderOf(this.plugin.workspaceService.scope?.excludedFolders, path)) return "dates";
    return "people";
  }
  templatePath(path) {
    const folders = ["templates", "Agent/templates", ...(this.plugin.workspaceService.scope?.excludedFolders || []).filter(folder => /(?:^|\/)templates$/i.test(folder))];
    try { folders.push(this.app.plugins?.plugins?.["templater-obsidian"]?.settings?.templates_folder); } catch {}
    try { const core = this.app.internalPlugins?.getPluginById?.("templates") || this.app.internalPlugins?.plugins?.templates; folders.push(core?.enabled === false ? "" : core?.instance?.options?.folder); } catch {}
    const lower = foldPath(path);
    return folders.some(folder => {
      const name = typeof folder === "string" ? foldPath(folder.trim().replace(/^\/+|\/+$/g, "")) : "";
      return Boolean(name) && (lower === name || lower.startsWith(`${name}/`));
    });
  }
  typedChange(file, startDoc) {
    const now = Date.now(), episode = this.episodes.get(file);
    if (episode && !episode.ended && (now - episode.last < EPISODE_QUIET || this.contributions.has(file.path))) { episode.last = now; return; }
    this.episodes.set(file, { baseline: docBody(startDoc), last: now, applied: null, ended: false });
  }
  externalChange(file, startDoc) {
    const episode = this.episodes.get(file);
    if (!episode || episode.ended) return;
    if (!this.contributions.has(file.path)) { this.episodes.delete(file); return; }
    episode.ended = true; episode.changed = docBody(startDoc) !== episode.baseline;
  }
  closeEpisodes() {
    if (!this.episodes.size) return;
    const open = new Set((this.app.workspace.getLeavesOfType?.("markdown") || []).map(leaf => leaf.view?.file).filter(Boolean));
    for (const file of [...this.episodes.keys()]) if (!open.has(file) && !this.contributions.has(file.path)) this.episodes.delete(file);
  }
  queueContribution(file, delay = CONTRIBUTION_DELAY, attempt = 0) {
    if (this.disposed || !file) return;
    const path = file.path; clearTimeout(this.contributions.get(path));
    const timer = setTimeout(() => {
      this.contributions.delete(path);
      void this.contribute(file, attempt).then(() => this.plugin.setIssue?.("contributors", null), e => this.quiet("contributors", e));
    }, delay);
    timer?.unref?.(); this.contributions.set(path, timer);
  }
  editingProperties(file) {
    const active = this.app.workspace.containerEl?.ownerDocument?.activeElement;
    if (!active) return false;
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
      const view = leaf.view;
      if (view?.file !== file) continue;
      const panels = [...(view.containerEl?.querySelectorAll?.(".metadata-container") || [])];
      if (panels.some(panel => panel.contains(active))) return true;
    }
    return Boolean(active.closest?.(".suggestion-container, .metadata-property")) && this.app.workspace.getActiveFile?.() === file;
  }
  editorFor(file) {
    const views = (this.app.workspace.getLeavesOfType?.("markdown") || []).map(leaf => leaf.view).filter(view => view?.file === file && view.editor?.cm?.state && view.getMode?.() !== "preview");
    const active = this.app.workspace.getActiveViewOfType?.(MarkdownView);
    return views.find(view => view === active) || views[0] || null;
  }
  async contribute(file, attempt = 0) {
    if (this.plugin.access?.ready) await this.plugin.access.ready();
    const actor = this.plugin.getActor(), episode = this.episodes.get(file), mode = this.contributionTarget(file, actor);
    if (!episode) return;
    const finish = () => { if (episode.ended || !this.editorFor(file)) { if (this.episodes.get(file) === episode && !this.contributions.has(file.path)) this.episodes.delete(file); } };
    if (!mode || (episode.applied && episode.applied.actor !== actor)) { this.episodes.delete(file); return; }
    if (this.editingProperties(file)) { if (attempt < 60) this.queueContribution(file, 2000, attempt + 1); else finish(); return; }
    const today = localDate(), view = this.editorFor(file), cm = view?.editor?.cm;
    const path = file.path, options = { people: mode === "people", path }, section = this.sectionOf(path), location = this.locationOf(path);
    let problem = null;
    const canonical = (text, patch) => {
      const result = props.plan(text, { section, location, path, patch });
      if (result.refused) { problem = refusal(path, result.refused); return null; }
      return result;
    };
    const plan = (text, end) => {
      const read = props.parse(text);
      if (read.refused) { problem = refusal(path, read.refused); return null; }
      const fm = read.frontmatter;
      const changed = episode.ended ? episode.changed : bodyOf(text, end) !== episode.baseline;
      if (!canEdit(documentPolicy(fm), actor)) return null;
      if (accessBlocks(this.plugin.access?.can?.("edit", path, { actor, doc: accessDocOf(fm) }))) return null;
      if (!changed) {
        const reverted = revertedFrontmatter(fm, end, episode.applied, actor, text[end] || "");
        if (!reverted) return episode.applied ? { revert: true } : null;
        if (!reverted.patch) return { ...reverted, revert: true };
        const result = canonical(text, reverted.patch);
        return result && { to: result.to, insert: result.insert, revert: true };
      }
      if (mode === "dates" && !end) return null;
      if (options.people && authorsUnreadable(fm)) problem = new Error(t("Orbit set today's date in {path} but did not add you to its Author property: that property holds something other than GitHub logins. Fix it by hand.", { path }));
      const next = contributedProperties(fm, actor, today, options);
      if (!next) return null;
      const patch = Object.fromEntries(["Author", "updated", "Owner"].filter(key => has(next, key) && JSON.stringify(next[key]) !== JSON.stringify(fm[key])).map(key => [key, next[key]]));
      const result = canonical(text, patch);
      return result && { to: result.to, insert: result.insert, next: result.frontmatter, front: text.slice(0, end), before: fm };
    };
    const record = step => {
      if (step.revert) { episode.applied = null; return; }
      episode.applied = episode.applied ? { ...episode.applied, wrote: step.next } : { actor, front: step.front, before: step.before, wrote: step.next };
    };
    if (cm) {
      let Transaction;
      try { ({ Transaction } = require("@codemirror/state")); } catch { return; }
      const doc = cm.state.doc, end = frontmatterEnd(doc);
      if (cm.composing || cm.compositionStarted || cm.state.selection.ranges.some(range => end && range.from <= end)) {
        if (attempt < 20) this.queueContribution(file, 1000, attempt + 1);
        return;
      }
      const step = plan(doc.toString(), end);
      if (!step) { finish(); if (problem) throw problem; return; }
      if (step.insert !== undefined) {
        this.plugin.workspaceService.assertWrite();
        const changes = cm.state.changes({ from: 0, to: step.to, insert: step.insert });
        cm.dispatch({ changes, selection: cm.state.selection.map(changes, 1), scrollIntoView: false,
          annotations: [Transaction.addToHistory.of(false), Transaction.userEvent.of("orbit.contributors")] });
      }
      record(step); finish();
      if (problem) throw problem;
      return;
    }
    const decide = data => {
      if (this.contributionTarget(file, actor) !== mode) return null;
      const text = data.replace(/\r\n/g, "\n"), end = textFrontmatterEnd(text);
      const step = plan(text, end);
      if (!step || step.insert === undefined) return step && { step, data };
      const result = step.insert + text.slice(step.to);
      return { step, data: data.includes("\r\n") ? result.replace(/\n/g, "\r\n") : result };
    };
    try {
      const first = decide(await this.app.vault.read(file));
      if (first) {
        let done = first.step;
        if (first.data !== undefined && first.step.insert !== undefined) {
          this.plugin.workspaceService.assertWrite();
          await this.app.vault.process(file, data => { const again = decide(data); done = again?.step || null; return again ? again.data : data; });
        }
        if (done) record(done);
      }
    } finally { finish(); }
    if (problem) throw problem;
  }
  locationOf(path) {
    const split = this.app.plugins?.plugins?.["orbit-split-explorer"], file = this.app.vault.getAbstractFileByPath?.(path);
    if (!file || (split?.settings?.property ?? "workspace") !== "workspace") return null;
    try { const section = split?.classifier?.inheritedSection?.(file); return section === "human" || section === "agent" ? section : null; }
    catch { return null; }
  }
  async rewrite(file, change, { fill = false } = {}) {
    const path = file.path, section = this.sectionOf(path), location = this.locationOf(path);
    let written = null;
    await this.app.vault.process(file, data => {
      written = null;
      const read = props.parse(data);
      if (read.refused) throw refusal(path, read.refused);
      const patch = change(read.frontmatter);
      if (patch === null) return data;
      const result = props.plan(data, { section, location, path, patch, fill });
      if (result.refused) throw refusal(path, result.refused);
      written = result;
      return result.changed ? result.text : data;
    });
    return written;
  }
  async settleEditors(file) {
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
      const view = leaf.view;
      if (view?.file !== file || !view.editor?.getValue || typeof view.save !== "function") continue;
      if (view.editor.getValue().replace(/\r\n/g, "\n") !== (await this.app.vault.read(file)).replace(/\r\n/g, "\n")) await view.save();
    }
  }
  async setAuthor(path, login) {
    if (!validLogin(login) || !this.plugin.api.getMembers().some(member => member.id === login)) throw new Error(t("Select a registered member."));
    return this.setAuthors(path, { add: [login] });
  }
  async setAuthors(path, { add = [], remove = [], set } = {}) {
    const list = value => value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
    if (set !== undefined && !Array.isArray(set)) throw new Error(t("Contributors must be a list of GitHub logins."));
    this.plugin.validateNotePath(path); const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || file.extension !== "md") throw new Error(t("The selected Markdown note no longer exists."));
    await this.plugin.access?.ready?.();
    const actor = this.plugin.getActor(); if (!actor) throw new Error(t("Refresh your own Git identity first."));
    this.plugin.workspaceService.assertWrite();
    this.plugin.access?.assert?.("edit", path, { actor });
    await this.settleEditors(file);
    const raw = await this.app.vault.read(file), read = props.parse(raw), properties = read.frontmatter;
    if (read.refused) throw refusal(path, read.refused);
    const before = canonicalAuthors(properties), revision = authorRevision(properties), owner = documentOwner(properties);
    const members = new Set(this.plugin.api.getMembers().map(member => member.id)), dropped = new Set(list(remove).map(loginOf));
    const wanted = (set !== undefined ? set : [...before, ...list(add)]).map(value => {
      const id = loginOf(value);
      if (!validLogin(id) || (id !== props.AGENT_ID && !before.includes(id) && !members.has(id))) throw new Error(t("Select a registered member."));
      return id;
    });
    const authors = [...new Set(wanted)].filter(id => !dropped.has(id));
    if (has(properties, "Author") && JSON.stringify(authors) === JSON.stringify(before)) return { path, authors };
    const current = (fm = properties) => {
      if (this.disposed || this.plugin.getActor() !== actor || file.path !== path || this.app.vault.getAbstractFileByPath(path) !== file) throw new Error(t("The note or identity changed before updating the author."));
      this.plugin.validateNotePath(path); this.plugin.workspaceService.assertWrite();
      this.plugin.access?.assert?.("edit", path, { actor, doc: accessDocOf(fm) });
      if (excludedFolderOf(this.plugin.workspaceService.scope?.excludedFolders, path)) throw new Error(t("This document is excluded by the shared scope."));
      for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") || []) {
        const view = leaf.view;
        if (view.file === file && view.editor?.getValue && view.editor.getValue().replace(/\r\n/g, "\n") !== raw.replace(/\r\n/g, "\n")) throw new Error(t("Save the document's unsaved text before changing its author."));
      }
    };
    current(); assertCanEdit(documentPermission(properties), actor);
    const intent = await this.plugin.workspaceService.audit({ action: "author-change-intent", actor, path, before: { Author: before, Owner: owner }, after: { Author: authors, Owner: owner } });
    await this.rewrite(file, fm => {
      current(fm); assertCanEdit(documentPermission(fm), actor);
      if (authorRevision(fm) !== revision) throw new Error(t("Author changed while choosing; review the property again."));
      return { Author: [...authors], ...(!hasOwner(fm) && owner ? { Owner: owner } : {}), updated: localDate() };
    });
    await this.plugin.workspaceService.audit({ action: "author-change-completed", actor, path, intent });
    this.queueDecorate(path);
    return { path, authors };
  }
  async setOwner(path, to) {
    this.plugin.validateNotePath(path); const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || file.extension !== "md") throw new Error(t("The selected Markdown note no longer exists."));
    await this.plugin.access?.ready?.();
    const actor = this.plugin.getActor(); if (!actor) throw new Error(t("Refresh your own Git identity first."));
    this.plugin.workspaceService.assertWrite();
    const next = ownerTarget(to, this.plugin.api.getMembers());
    await this.settleEditors(file);
    const read = props.parse(await this.app.vault.read(file));
    if (read.refused) throw refusal(path, read.refused);
    const owner = documentOwner(read.frontmatter);
    assertOwnerChange(read.frontmatter, owner, actor, Boolean(this.plugin.isAdmin?.(actor)));
    if (owner === next) return { path, owner };
    const intent = await this.plugin.workspaceService.audit({ action: "owner-change-intent", actor, path, before: { Owner: owner || "" }, after: { Owner: next } });
    await this.rewrite(file, fm => {
      if (this.plugin.getActor() !== actor || documentOwner(fm) !== owner) throw new Error(t("The owner changed while choosing; review the property again."));
      return { Owner: next, updated: localDate() };
    });
    await this.plugin.workspaceService.audit({ action: "owner-change-completed", actor, path, intent });
    this.queueDecorate(path);
    return { path, owner: next };
  }
  async normalizeDocument(path, { final = false } = {}) {
    this.plugin.validateNotePath(path); const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || file.extension !== "md") throw new Error(t("The selected Markdown note no longer exists."));
    await this.plugin.access?.ready?.();
    const actor = this.plugin.getActor(); if (!actor) throw new Error(t("Refresh your own Git identity first."));
    this.plugin.workspaceService.assertWrite();
    this.plugin.access?.assert?.("edit", path, { actor });
    const skipped = { path, kind: null, changed: false, changes: [], details: [], kept: [], missing: [], skipped: "drawing" };
    if (drawing(path)) return skipped;
    const section = this.sectionOf(path);
    if (!section) throw new Error(t("Orbit Split View is still loading. Try again in a moment."));
    await this.settleEditors(file);
    const options = { section, location: this.locationOf(path), path, fill: true, final: final === true };
    const text = await this.app.vault.read(file);
    let result = finalCallout(text, props.plan(text, options), options.final);
    if (result.refused === "drawing") return skipped;
    if (result.refused) throw refusal(path, result.refused);
    if (result.changed) {
      const fm = props.parse(text).frontmatter;
      assertCanEdit(documentPolicy(fm), actor);
      this.plugin.access?.assert?.("edit", path, { actor, doc: accessDocOf(fm) });
      await this.app.vault.process(file, data => {
        if (this.app.vault.getAbstractFileByPath(path) !== file || this.plugin.getActor() !== actor) throw new Error(t("The note or identity changed before updating the author."));
        result = finalCallout(data, props.plan(data, options), options.final);
        if (result.refused) throw refusal(path, result.refused);
        const liveFm = props.parse(data).frontmatter;
        assertCanEdit(documentPolicy(liveFm), actor);
        this.plugin.access?.assert?.("edit", path, { actor, doc: accessDocOf(liveFm) });
        return result.text;
      });
    }
    return { path, kind: result.kind, changed: result.changed, changes: [...new Set(result.changes.map(item => item.key).filter(Boolean))], details: result.changes, kept: result.kept, missing: result.missing };
  }
  normalizable(path) {
    return typeof path === "string" && /\.md$/i.test(path) && this.allowed(path) && !archivedPath(path, this.app) && !protectedPath(path)
      && !this.templatePath(path) && !drawing(path);
  }
  planText(text, path, { final = false } = {}) {
    const none = { path, kind: null, changed: false, text, to: 0, insert: "", frontmatter: {}, changes: [], missing: [], kept: [] };
    if (this.disposed || !this.normalizable(path)) return { ...none, refused: "scope" };
    const section = this.sectionOf(path);
    if (!section) return { ...none, refused: "loading" };
    return finalCallout(text, props.plan(text, { section, location: this.locationOf(path), path, final }), final);
  }
  async normalizeAll({ dryRun = true, folder = "", limit, expected = null, final = false } = {}) {
    assertNormalizeArgs({ dryRun, final, folder, limit });
    await this.plugin.access?.ready?.();
    const actor = this.plugin.getActor();
    if (!actor) throw new Error(t("Refresh your own Git identity first."));
    if (!dryRun && !this.plugin.isAdmin?.(actor)) throw new Error(t("Only a maintainer can normalize the properties of all documents."));
    if (this.normalizing) throw new Error(t("Document properties are already being normalized. Please wait."));
    if (this.app.plugins?.enabledPlugins?.has?.("orbit-split-explorer") && this.sectionOf("") === null) throw new Error(t("Orbit Split View is still loading. Try again in a moment."));
    const base = folder.replace(/^\/+|\/+$/g, ""), span = this.plugin.logger?.span?.("properties.normalize-all", { dryRun });
    let files = this.app.vault.getMarkdownFiles().filter(file => (!base || file.path.startsWith(`${base}/`)) && this.normalizable(file.path))
      .sort((a, b) => a.path.localeCompare(b.path));
    if (limit) files = files.slice(0, limit);
    const rows = [], totals = { files: files.length, changed: 0, written: 0, refused: 0, missing: 0, kept: 0, skipped: 0 };
    const sync = dryRun ? null : this.app.plugins?.plugins?.["orbit-sync"]?.api;
    let paused = false;
    const bounded = (promise, ms, label) => {
      let timer = null;
      return Promise.race([Promise.resolve(promise), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms.`)), ms); })]).finally(() => clearTimeout(timer));
    };
    this.normalizing = true;
    try {
      if (!dryRun) this.plugin.workspaceService.assertWrite();
      if (typeof sync?.pause === "function" && typeof sync?.resume === "function" && !sync.status?.()?.paused) {
        await bounded(sync.pause(0), 30000, "Orbit Sync pause");
        for (let tries = 0; !sync.status?.()?.paused; tries++) {
          if (tries >= 60) throw new Error(t("Orbit Sync did not pause, so no document was changed."));
          await new Promise(resolve => setTimeout(resolve, 500));
        }
        paused = true;
      }
      for (const [index, file] of files.entries()) {
        if (index && index % 20 === 0) await new Promise(resolve => setTimeout(resolve, 0));
        if (this.disposed) throw new Error(t("Orbit Identity is unavailable. Enable the plugin and try again."));
        const text = await this.app.vault.read(file), result = this.planText(text, file.path, { final });
        if (result.refused === "drawing" || result.refused === "scope") continue;
        if (result.refused === "loading") throw new Error(t("Orbit Split View is still loading. Try again in a moment."));
        const row = { path: file.path, kind: result.kind, changes: result.changes, missing: result.missing, kept: result.kept, refused: result.refused, hash: digest(text) };
        if (result.changed) totals.changed++;
        if (result.refused) totals.refused++;
        if (result.missing.length) totals.missing++;
        if (result.kept.length) totals.kept++;
        if (!dryRun && result.changed) {
          const accessVerdict = this.plugin.access?.can?.("edit", file.path, { actor });
          const blockedByAccess = accessBlocks(accessVerdict);
          const skip = blockedByAccess ? "access" : expected && expected[file.path] !== row.hash ? "changed" : this.unsaved(file, text) ? "unsaved" : "";
          if (skip) { row.skipped = skip; totals.skipped++; }
          else {
            let written = false;
            await this.app.vault.process(file, data => {
              const again = this.planText(data, file.path, { final });
              if (data !== text || again.refused || !again.changed) return data;
              written = true;
              return again.text;
            });
            if (written) { row.written = true; totals.written++; } else { row.skipped = "changed"; totals.skipped++; }
          }
        }
        if (result.changed || result.refused || result.missing.length || result.kept.length) rows.push(row);
      }
      if (!dryRun && totals.written) await this.plugin.workspaceService.audit({ action: "properties-normalized", actor, folder: base, files: totals.files, written: totals.written, final });
      span?.end?.({ files: totals.files, changed: totals.changed, written: totals.written, refused: totals.refused });
      return { dryRun, final, folder: base, totals, rows };
    } catch (error) {
      this.plugin.logger?.error?.("properties.normalize-all-failed", error, { dryRun, files: totals.files, written: totals.written });
      throw error;
    } finally {
      this.normalizing = false;
      if (paused) { try { await bounded(sync.resume(), 30000, "Orbit Sync resume"); } catch (error) { this.plugin.setIssue?.("store", new Error(t("Resume Orbit Sync by hand: {error}", { error: error.message }))); } }
    }
  }
  unsaved(file, text) {
    return (this.app.workspace.getLeavesOfType?.("markdown") || []).some(leaf => leaf.view?.file === file && typeof leaf.view.editor?.getValue === "function"
      && leaf.view.editor.getValue().replace(/\r\n/g, "\n") !== text.replace(/\r\n/g, "\n"));
  }
  queueDecorate(path) {
    if (this.disposed) return;
    if (typeof path !== "string") this.decorateScope = null;
    else if (this.decorateScope !== null) (this.decorateScope ??= new Set()).add(path);
    clearTimeout(this.decorateTimer); this.decorateTimer = setTimeout(() => this.decorate(), 100);
  }
  decorate() {
    if (this.disposed) return;
    const scope = this.decorateScope; this.decorateScope = undefined;
    this.refreshMentions?.();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (scope && !scope.has(leaf.view?.file?.path)) continue;
      if (this.drawView(leaf.view, true)) this.decorateView(leaf.view);
    }
  }
  shownFrontmatter(view) {
    const doc = view.editor?.cm?.state?.doc;
    let text = null;
    if (doc && typeof doc.sliceString === "function") { const end = frontmatterEnd(doc); text = end ? doc.sliceString(0, end) : ""; }
    else if (typeof view.getViewData === "function") { const data = view.getViewData(); if (typeof data === "string") { const end = textFrontmatterEnd(data); text = end ? data.slice(0, end) : ""; } }
    if (typeof text === "string") { const read = props.parse(text); if (!read.refused) return read.frontmatter; }
    return this.app.metadataCache.getFileCache(view.file)?.frontmatter || {};
  }
  decorateView(view) { this.drawView(view, false); }
  drawView(view, dry) {
    if (this.disposed || !view) return false;
    const root = view.containerEl;
    if (!(view instanceof MarkdownView) || !view.file || !this.allowed(view.file.path)) {
      const controls = [...(root?.querySelectorAll(".orbit-author-control") || [])];
      const rows = [...(root?.querySelectorAll(".orbit-property-person") || [])];
      if (!dry) { controls.forEach(el => el.remove()); rows.forEach(el => el.classList.remove("orbit-property-person")); }
      return controls.length > 0 || rows.length > 0;
    }
    const path = view.file.path; const fm = this.shownFrontmatter(view);
    const authors = documentAuthors(fm), members = this.plugin.api.getMembers();
    const actor = this.plugin.getActor();
    const docPolicy = documentPolicy(fm, "team");
    const accessVerdict = this.plugin.access?.can?.("edit", path, {
      actor,
      doc: { ...docPolicy.values, assignees: docPolicy.assignees },
    });
    const blockedByAccess = Boolean(
      accessVerdict && !accessVerdict.ok
      && (accessVerdict.enforced || ["loading", "protected", "unknown"].includes(accessVerdict.reason)),
    );
    const editable = !blockedByAccess && canEdit(docPolicy, actor);
    const failed = error => this.plugin.notifyError(error);
    const fields = this.personFields(path, fm, { actor, editable, authors, members, root });
    const revision = JSON.stringify([path, fields.map(field => [field.key, field.values, field.editable]), language(), members.map(member => member.id)]);
    const container = view.metadataEditor?.containerEl || root.querySelector(".metadata-container");
    const header = root.querySelector(".view-header-title-container");
    if (dry && container && !this.keyContainers?.has(container)) return true;
    if (!dry) this.watchKeys(container);
    for (const target of [container, header]) {
      if (!target) continue;
      if (dry) {
        if ((this.observedViews && this.observedViews.get(target) !== view) || (this.observer && !this.observed.has(target))) return true;
        continue;
      }
      this.observedViews?.set(target, view);
      if (!this.observer || this.observed.has(target)) continue;
      this.observed.add(target); this.observer.observe(target, { childList: true, subtree: true });
    }
    for (const wrap of root.querySelectorAll(".orbit-mention[data-orbit-login]")) {
      if (!dry) this.renderMention(wrap, wrap.dataset.orbitLogin);
      else if (wrap.dataset.revision !== this.mentionRevision(wrap.dataset.orbitLogin)) return true;
    }
    for (const wrap of root.querySelectorAll(".orbit-mention[data-orbit-all]")) {
      if (!dry) this.renderBroadcast(wrap);
      else if (wrap.dataset.revision !== broadcastRevision()) return true;
    }
    const placed = fields.flatMap(field => [...root.querySelectorAll(field.rows)].map(row => ({ row, field })));
    for (const row of root.querySelectorAll(".orbit-property-person")) {
      if (placed.some(item => item.row === row)) continue;
      if (dry) return true;
      row.classList.remove("orbit-property-person");
      row.querySelectorAll(".orbit-author-control").forEach(el => el.remove());
    }
    let found = false;
    const active = root.ownerDocument.activeElement;
    for (const { row, field } of placed) {
      const value = row.querySelector(".metadata-property-value"); if (!value) continue;
      if (field.key === "Author") found = true;
      let control = value.querySelector(":scope > .orbit-author-control");
      const focused = Boolean(active && value.contains(active) && !control?.contains(active));
      if (dry) {
        if (focused || !control || control.dataset.member !== revision || !row.classList.contains("orbit-property-person")
          || control.getAttribute("role") !== "group" || control.getAttribute("aria-label") !== field.key) return true;
        continue;
      }
      const inside = Boolean(active && control?.contains(active));
      if (!row.classList.contains("orbit-property-person")) row.classList.add("orbit-property-person");
      if (!control) { control = value.ownerDocument.createElement("span"); control.className = "orbit-author-control"; value.appendChild(control); }
      if (control.getAttribute("role") !== "group") control.setAttribute("role", "group");
      if (control.getAttribute("aria-label") !== field.key) control.setAttribute("aria-label", field.key);
      if (control.dataset.member !== revision) {
        control.replaceChildren(); control.dataset.member = revision;
        this.renderPeople(control, field, members, failed);
        if (inside) focusControl(control);
      }
      if (focused) focusControl(control);
    }
    if (dry) { if (this.applyFocusReturn(root, true)) return true; }
    else this.applyFocusReturn(root);
    if (!header) return false;
    let badge = header.querySelector(":scope > .orbit-author-control");
    if (dry) return !badge || badge.hidden !== found || badge.dataset.member !== revision;
    if (!badge) { badge = header.ownerDocument.createElement("span"); badge.className = "orbit-author-control"; header.appendChild(badge); }
    if (badge.hidden !== found) badge.hidden = found;
    if (badge.dataset.member !== revision) {
      badge.replaceChildren(); badge.dataset.member = revision;
      this.renderPeople(badge, fields[0], members, failed);
    }
    return true;
  }
  watchKeys(container) {
    if (!container) return;
    this.keyContainers ??= new Map();
    for (const [el, handler] of this.keyContainers) {
      if (el.isConnected) continue;
      el.removeEventListener("keydown", handler, true);
      this.keyContainers.delete(el);
    }
    if (this.keyContainers.has(container)) return;
    const handler = event => {
      if (event.isComposing || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target, row = target?.closest?.(".metadata-property.orbit-property-person");
      if (!row) return;
      const control = row.querySelector(".metadata-property-value > .orbit-author-control");
      if (!control) return;
      const done = () => { event.preventDefault(); event.stopPropagation(); };
      const into = event.key === "Enter" || (event.key === "Tab" && !event.shiftKey);
      if (target.classList?.contains("metadata-property-key-input")) {
        if (into && focusControl(control)) done();
        return;
      }
      const buttons = [...control.querySelectorAll("button")].filter(button => !button.disabled && button.getClientRects().length > 0);
      if (target === row) {
        if (event.key === "Tab" && !event.shiftKey && buttons.length) { buttons[0].focus({ preventScroll: true }); done(); }
        else if ((event.key === "Enter" || event.key === " ") && focusControl(control)) done();
        return;
      }
      if (!control.contains(target)) return;
      const at = buttons.indexOf(target);
      if (event.key === "Escape") { row.focus({ preventScroll: true }); done(); return; }
      if (event.key === "Tab") {
        const next = buttons[at + (event.shiftKey ? -1 : 1)];
        if (next) { next.focus({ preventScroll: true }); done(); }
        else if (event.shiftKey) { row.focus({ preventScroll: true }); done(); }
        return;
      }
      if ((event.key === "Enter" || event.key === " ") && at >= 0) { done(); target.click(); }
    };
    container.addEventListener("keydown", handler, true);
    this.keyContainers.set(container, handler);
  }
  returnFocusTo(root, rows) {
    this.focusReturn = { root, rows, until: Date.now() + FOCUS_RETURN_MS };
    this.applyFocusReturn(root);
  }
  applyFocusReturn(root, dry = false) {
    const wanted = this.focusReturn;
    if (!wanted || wanted.root !== root) return false;
    const doc = root.ownerDocument, active = doc.activeElement;
    const waiting = !active || active === doc.body || Boolean(active.closest?.(".modal-container, .orbit-author-control"));
    if (Date.now() > wanted.until || !waiting) { if (!dry) this.focusReturn = null; return false; }
    if (active && active !== doc.body) return false;
    const control = root.querySelector(wanted.rows.split(", ").map(row => `${row} .orbit-author-control`).join(", "));
    if (!control || !controlButton(control)) return false;
    if (dry) return true;
    if (focusControl(control)) this.focusReturn = null;
    return true;
  }
  personFields(path, fm, { actor, editable, authors, members, root = null }) {
    const owner = documentOwner(fm), admin = Boolean(this.plugin.isAdmin?.(actor));
    const ownerEditable = editable !== false && Boolean(actor) && (admin || owner === actor || (!owner && authors.includes(actor)));
    const reviewers = reviewersOf(fm), label = login => login === props.AGENT_ID ? t("Agent") : members.find(member => member.id === login)?.label;
    const row = (...keys) => keys.map(key => `.metadata-property[data-property-key="${key}" i]`).join(", ");
    const rows = { Author: row(has(fm, "Author") ? "Author" : "orbit_author"), Reviewer: row(has(fm, "Reviewer") || !has(fm, "orbit_reviewers") ? "Reviewer" : "orbit_reviewers"), Owner: row(has(fm, "Owner") || !has(fm, "orbit_owner") ? "Owner" : "orbit_owner") };
    const back = key => ({ onClosed: () => { if (root) this.returnFocusTo(root, rows[key]); } });
    const keep = key => () => { if (root) this.returnFocusTo(root, rows[key]); };
    return [
      { key: "Author", rows: rows.Author, values: authors, label, editable, multi: true,
        choose: () => pickMembers(this.app, authors, selected => this.setAuthors(path, { set: selected }), { extra: [{ id: props.AGENT_ID, label: t("Agent") }], ...back("Author") }),
        remove: login => this.setAuthors(path, { remove: [login] }), keep: keep("Author"), emptyLabel: t("Choose document authors"), none: t("No document authors"), removeLabel: "Remove {name} from the document authors" },
      { key: "Reviewer", rows: rows.Reviewer, values: reviewers, label, editable, multi: true,
        choose: () => pickMembers(this.app, reviewers, selected => this.setReviewers(path, selected), back("Reviewer")),
        remove: login => this.setReviewers(path, reviewers.filter(id => id !== login)), keep: keep("Reviewer"), emptyLabel: t("Choose reviewers"), none: t("No reviewers"), removeLabel: "Remove {name} from the reviewers" },
      { key: "Owner", rows: rows.Owner, values: owner ? [owner] : [], label, editable: ownerEditable, multi: false,
        choose: () => pickMember(this.app, login => this.setOwner(path, login), false, back("Owner")), remove: null, emptyLabel: t("Choose the owner"), none: t("No owner"), removeLabel: "" },
    ];
  }
  renderPeople(parent, field, members, failed) {
    for (const login of field.values) {
      const chip = parent.ownerDocument.createElement("span"); chip.className = "orbit-author-chip"; parent.appendChild(chip);
      renderPerson(chip, login, { label: field.label(login), members });
      if (!field.editable || !field.remove) continue;
      chip.classList.add("is-removable");
      const remove = parent.ownerDocument.createElement("button"); remove.type = "button"; remove.className = "orbit-author-remove";
      fillIcon(remove, "x");
      remove.setAttribute("aria-label", t(field.removeLabel, { name: field.label(login) || login }));
      remove.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); field.keep?.(); void field.remove(login).catch(failed); });
      chip.appendChild(remove);
    }
    if (field.editable) renderPerson(parent, "", { onClick: field.choose, emptyLabel: field.emptyLabel });
    else if (!field.values.length) parent.appendChild(parent.ownerDocument.createTextNode(field.none));
  }
  async setReviewers(path, set) {
    this.plugin.validateNotePath(path); const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || file.extension !== "md") throw new Error(t("The selected Markdown note no longer exists."));
    await this.plugin.access?.ready?.();
    const actor = this.plugin.getActor(); if (!actor) throw new Error(t("Refresh your own Git identity first."));
    this.plugin.workspaceService.assertWrite();
    this.plugin.access?.assert?.("edit", path, { actor });
    const members = new Set(this.plugin.api.getMembers().map(member => member.id));
    const wanted = [...new Set((set || []).map(loginOf))];
    if (wanted.some(id => !validLogin(id) || id === props.AGENT_ID || !members.has(id))) throw new Error(t("Select a registered member."));
    await this.settleEditors(file);
    const read = props.parse(await this.app.vault.read(file));
    if (read.refused) throw refusal(path, read.refused);
    assertCanEdit(documentPermission(read.frontmatter), actor);
    if (JSON.stringify(reviewersOf(read.frontmatter)) === JSON.stringify(wanted)) return { path, reviewers: wanted };
    await this.rewrite(file, fm => {
      if (this.plugin.getActor() !== actor) throw new Error(t("The note or identity changed before updating the author."));
      assertCanEdit(documentPermission(fm), actor);
      const key = has(fm, "orbit_reviewers") && !has(fm, "Reviewer") ? "orbit_reviewers" : "Reviewer";
      return { [key]: [...wanted], updated: localDate() };
    });
    this.queueDecorate(path);
    return { path, reviewers: wanted };
  }
  mentionRevision(login, members = this.plugin.getMembers()) {
    const label = members.find(member => member.id === login)?.label;
    return `${login}:${label || ""}:${language()}:${members.map(member => member.id).join(",")}`;
  }
  renderMention(wrap, login) {
    const members = this.plugin.getMembers(), label = members.find(member => member.id === login)?.label;
    const revision = this.mentionRevision(login, members);
    if (wrap.dataset.revision === revision) return;
    wrap.replaceChildren(); wrap.dataset.revision = revision; wrap.dataset.orbitLogin = login;
    renderPerson(wrap, login, { label, mention: true, members, onClick: () => this.openMember(login) });
  }
  renderBroadcast(wrap) {
    ensureKitStyles(wrap, "people");
    const revision = broadcastRevision();
    if (wrap.dataset.revision === revision) return;
    wrap.replaceChildren(); wrap.dataset.revision = revision; wrap.dataset.orbitAll = "true";
    const node = wrap.ownerDocument.createElement("button"); node.type = "button";
    node.className = "orbit-person orbit-person-mention orbit-mention-all"; node.textContent = t("@All");
    node.title = t("Mention of all members"); node.setAttribute("aria-label", node.title);
    node.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); this.openBroadcast(); });
    wrap.appendChild(node);
  }
  renderMentions(root, context) {
    if (this.disposed || this.plugin.disposed || !this.pillPath(context.sourcePath)) return;
    const doc = root.ownerDocument; const walker = doc.createTreeWalker(root, 4); const nodes = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.parentElement?.closest("a, pre, code, button, textarea, script, style, .math, mjx-container, .frontmatter, .orbit-person, .orbit-mention")) nodes.push(node);
    }
    const members = this.plugin.getMembers();
    for (const node of nodes) {
      const spans = memberSpans(node.textContent, members); if (!spans.length) continue;
      const fragment = doc.createDocumentFragment(); let offset = 0;
      for (const span of spans) {
        fragment.appendChild(doc.createTextNode(node.textContent.slice(offset, span.from)));
        const wrap = doc.createElement("span"); wrap.className = "orbit-mention";
        if (span.all) this.renderBroadcast(wrap); else this.renderMention(wrap, span.login);
        fragment.appendChild(wrap); offset = span.to;
      }
      fragment.appendChild(doc.createTextNode(node.textContent.slice(offset))); node.replaceWith(fragment);
    }
  }
  dispose() {
    for (const name of [...this.signalled]) this.milestone(name, false);
    this.disposed = true; this.ready = false; clearTimeout(this.decorateTimer); clearTimeout(this.folderTimer); this.folderTimer = null; for (const timer of [...this.timers.values(), ...this.contributions.values()]) clearTimeout(timer);
    this.contributions.clear(); for (const stop of [...(this.templateWatches?.values() || [])]) stop();
    if (this.app.vault.create === this.wrappedCreate) this.app.vault.create = this.originalCreate;
    this.localCreates.clear(); this.observer?.disconnect(); this.refreshMentions?.(); this.mentionViews?.clear(); this.plugin.workspaceService.dispose();
    for (const [el, handler] of this.keyContainers || []) el.removeEventListener("keydown", handler, true);
    this.keyContainers?.clear(); this.focusReturn = null;
    this.app.workspace.containerEl?.querySelectorAll(".orbit-author-control").forEach(el => el.remove());
    this.app.workspace.containerEl?.querySelectorAll(".orbit-property-person").forEach(el => el.classList.remove("orbit-property-person"));
  }
}
module.exports = { IdentityExtension, untracked, liveMentionExtension, contributedProperties, revertedFrontmatter, frontmatterEnd, textFrontmatterEnd, bodyOf };
