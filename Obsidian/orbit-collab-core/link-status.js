"use strict";

const { t } = require("../orbit-core/runtime/i18n");
const { chip } = require("../orbit-core/ui/controls");
const { DOCUMENT_STATE_LOOKS: DL } = require("../orbit-core/collab/document-state");

const CHIP_CLASS = "orbit-link-state", LOOKS = { archived: DL.archived, deleted: DL.deleted };
const RE = /!?\[\[([^\]|#^\n]+)(?:[#^][^\]|\n]*)?(?:\|[^\]\n]*)?\]\]|!?\[[^\]\n]*\]\((<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\)/g;
const LIT = /code|math|comment|frontmatter|yaml|html|hashtag/i, EXT = /^[a-z][a-z0-9+.-]*:/i;
const dec = v => {
  let s = String(v || "");
  if (s[0] === "<" && s.at(-1) === ">") s = s.slice(1, -1);
  try { return decodeURIComponent(s); } catch { return s; }
};

function mk(p, st) {
  const l = LOOKS[st], a = st === "archived";
  const el = chip(p, { text: t(l.text), tone: l.tone, icon: l.icon, size: "s", title: t(a ? "This note is archived" : "This note was deleted") });
  el.classList.add(CHIP_CLASS); el.dataset.linkState = st; el.setAttribute("aria-label", t(a ? "Linked note archived" : "Linked note deleted"));
  return el;
}

function decorateRendered(root, src, stateOf) {
  if (!root?.querySelectorAll) return 0;
  root.querySelectorAll("." + CHIP_CLASS).forEach(n => n.remove());
  let n = 0;
  for (const el of root.querySelectorAll("a.internal-link, .internal-embed")) {
    const tgt = el.getAttribute?.("data-href") || el.getAttribute?.("src") || el.getAttribute?.("href") || "";
    if (!tgt || EXT.test(tgt) || !el.parentElement) continue;
    let st = "live";
    try { st = stateOf(dec(tgt), src); } catch {}
    if (LOOKS[st]) { el.after(mk(el.parentElement, st)); n++; }
  }
  return n;
}

function refreshRendered(app, stateOf) {
  let n = 0;
  for (const l of app?.workspace?.getLeavesOfType?.("markdown") || []) {
    const p = l.view?.file?.path, r = l.view?.previewMode?.containerEl;
    if (p && r) n += decorateRendered(r, p, stateOf);
  }
  return n;
}

function linksInLine(s) {
  const o = [];
  RE.lastIndex = 0;
  for (let m; (m = RE.exec(s));) {
    const tgt = dec(m[1] ?? m[2]).trim();
    if (tgt && !EXT.test(tgt)) o.push({ from: m.index, to: m.index + m[0].length, target: tgt });
  }
  return o;
}

function liveLinkExtension(host) {
  let VP, Dec, WT, SE, trOf, lp, info;
  try {
    ({ ViewPlugin: VP, Decoration: Dec, WidgetType: WT } = require("@codemirror/view"));
    ({ StateEffect: SE } = require("@codemirror/state"));
    ({ syntaxTree: trOf } = require("@codemirror/language"));
    ({ editorLivePreviewField: lp, editorInfoField: info } = require("obsidian"));
  } catch { return null; }
  if (!VP || !Dec || !WT || !SE || !trOf || !info) return null;
  const ref = SE.define(), views = new Set();
  class W extends WT {
    constructor(s) { super(); this.s = s; }
    eq(o) { return o.s === this.s; }
    toDOM(v) { const el = mk(v.dom.ownerDocument.createElement("span"), this.s); el.remove(); return el; }
    ignoreEvent() { return false; }
  }
  const srcOf = st => (lp && st.field(lp, false) === false ? "" : st.field(info, false)?.file?.path || "");
  const scan = (st, tr, src, a, b, o) => {
    for (let ln = st.doc.lineAt(a); ; ln = st.doc.line(ln.number + 1)) {
      for (const l of linksInLine(ln.text)) {
        try { if (LIT.test(tr.resolveInner(ln.from + l.from + 1, 1).name)) continue; } catch {}
        let s = "live";
        try { s = host.stateOf(l.target, src); } catch {}
        if (LOOKS[s]) o.push(Dec.widget({ widget: new W(s), side: 1 }).range(ln.from + l.to));
      }
      if (ln.to >= b || ln.number >= st.doc.lines) break;
    }
  };
  const build = v => {
    const st = v.state, src = srcOf(st);
    if (!src) return Dec.none;
    const tr = trOf(st), o = [];
    for (const r of v.visibleRanges) scan(st, tr, src, r.from, r.to, o);
    return Dec.set(o, true);
  };
  const extension = VP.fromClass(class {
    constructor(v) { this.view = v; views.add(v); this.decorations = build(v); }
    update(u) {
      if (u.viewportChanged || u.transactions.some(tr => tr.effects.some(e => e.is(ref)))) { this.decorations = build(u.view); return; }
      if (!u.docChanged) return;
      const st = u.state, src = srcOf(st), vis = u.view.visibleRanges;
      if (!src || !vis.length) { this.decorations = Dec.none; return; }
      const vf = vis[0].from, vt = vis.at(-1).to, sp = [];
      u.changes.iterChangedRanges((_a, _b, f, t2) => {
        if (t2 < vf || f > vt) return;
        const a = st.doc.lineAt(Math.max(f, vf)).from, b = st.doc.lineAt(Math.min(t2, vt)).to;
        if (sp.length && a <= sp.at(-1)[1] + 1) sp.at(-1)[1] = Math.max(sp.at(-1)[1], b); else sp.push([a, b]);
      });
      const mp = this.decorations.map(u.changes);
      if (!sp.length) { this.decorations = mp; return; }
      const tr = trOf(st), add = [];
      sp.forEach(([a, b]) => scan(st, tr, src, a, b, add));
      this.decorations = mp.update({ filter: (f, t2) => !sp.some(([a, b]) => t2 >= a && f <= b), add, sort: true });
    }
    destroy() { views.delete(this.view); }
  }, { decorations: v => v.decorations });
  return { extension, refresh() { views.forEach(v => { try { v.dispatch({ effects: ref.of(null) }); } catch {} }); }, views };
}

module.exports = { decorateRendered, refreshRendered, liveLinkExtension, linksInLine, CHIP_CLASS };
