"use strict";

const { t, registerCatalogs } = require("../../orbit-core/runtime/i18n");
const kit = require("../../orbit-core/ui/ui-kit");
registerCatalogs([require("../../orbit-core/locales/shared/controls"), require("../../orbit-core/locales/shared/overlay"), require("../../orbit-core/locales/shared/loading")]);
const { matches, tokens } = require("./merge");

const LINES_COMPACT = 3, LONG_TEXT = 160;
const fileName = p => String(p || "").split("/").pop(), noteName = p => fileName(p).replace(/\.md$/i, "");
const same = (a, b) => Boolean(a && b) && String(a).toLowerCase() === String(b).toLowerCase();
const failureText = f => (f?.code === require("../../orbit-core/ui/load-state").LOAD_TIMEOUT_CODE ? t("Resolving took too long. Try again.") : t(f?.message || "Sync failed"));

function diffSegments(a, b) {
  const ta = tokens(a), tb = tokens(b), out = [[], []];
  const push = (s, text, changed) => { if (!text) return; const l = out[s], last = l.at(-1); if (last?.changed === changed) last.text += text; else l.push({ text, changed }); };
  let i = 0, j = 0;
  for (const [x, y] of [...matches(ta, tb), [ta.length, tb.length]]) {
    push(0, ta.slice(i, x).join(""), true); push(1, tb.slice(j, y).join(""), true);
    if (x < ta.length) push(0, ta[x], false);
    if (y < tb.length) push(1, tb[y], false);
    i = x + 1; j = y + 1;
  }
  for (const l of out) for (const item of l) if (item.changed && !item.text.trim()) item.changed = false;
  return out;
}

function plainValue(text) {
  try { const v = JSON.parse(text); return v === null ? "" : ["string", "number", "boolean"].includes(typeof v) ? String(v) : null; }
  catch { return String(text || ""); }
}

function perspective(rec, viewer) {
  const ours = rec.oursLogin || "", theirs = rec.theirsLogin || "";
  const side = same(ours, theirs) && (!viewer || same(viewer, ours)) ? "self" : !viewer || same(viewer, ours) ? "ours" : same(viewer, theirs) ? "theirs" : "third";
  return { side, ours, theirs };
}

function passageWords({ side, ours, theirs }) {
  if (side === "self") return { meta: t("You changed this passage on two devices at the same time"), kept: t("Kept version"), other: t("Your change on another device"), keep: t("Keep current"), use: t("Use the other device's") };
  if (side === "theirs") return { meta: t("You and @{login} changed this passage at the same time", { login: ours }), kept: t("@{login}'s version (kept)", { login: ours }), other: t("Your version"), keep: t("Use @{login}'s", { login: ours }), use: t("Keep mine"), swap: true };
  if (side === "third") return { meta: t("@{a} and @{b} changed this passage at the same time", { a: ours, b: theirs }), kept: t("@{login}'s version (kept)", { login: ours }), other: t("@{login}'s version", { login: theirs }), keep: t("Keep @{login}'s", { login: ours }), use: t("Use @{login}'s", { login: theirs }) };
  return { meta: t("You and @{login} changed this passage at the same time", { login: theirs }), kept: t("Your version (kept)"), other: t("@{login}'s version", { login: theirs }), keep: t("Keep mine"), use: t("Use @{login}'s", { login: theirs }) };
}

function fileWords(rec, { side, ours, theirs }) {
  const me = login => side === "self" || (side === "ours" && same(login, ours)) || (side === "theirs" && same(login, theirs));
  if (rec.kind === "deleted") {
    const del = rec.deletedBy === "ours" ? ours : theirs, chg = rec.deletedBy === "ours" ? theirs : ours;
    const meta = side === "self" ? t("You deleted this file on one device and changed it on another")
      : me(del) ? t("You deleted this file while @{login} changed it", { login: chg })
        : me(chg) ? t("@{login} deleted this file while you changed it", { login: del })
          : t("@{a} deleted this file while @{b} changed it", { a: del, b: chg });
    return { meta, actions: [["keep", t("Keep the file"), ""], ["theirs", t("Delete the file"), "danger"]] };
  }
  if (rec.kind === "moved") return { meta: t("@{login} made this file's name a folder; your file was saved as a copy.", { login: theirs }), actions: [["keep", t("Got it"), ""]] };
  if (rec.kind === "special") return { meta: t("The link or submodule changed on both sides; this version stays."), actions: [["keep", t("Got it"), ""]] };
  return null;
}

function renderConflictCard(container, rec, { compact = false, viewer = "", onResolve, onOpen, onOpenCopy, onDone } = {}) {
  const { chip } = require("../../orbit-core/ui/controls"), el = kit.el;
  const card = el(container, "div", `orbit-sync-card${compact ? " is-compact" : ""}`);
  card.dataset.conflict = rec.id;
  const head = el(card, "div", "orbit-sync-card-head");
  el(head, "span", "orbit-sync-card-title", t("Sync conflict · “{note}”", { note: noteName(rec.path) }));
  chip(head, { text: t("Conflict"), tone: "red" });
  const view = perspective(rec, viewer), meta = el(card, "div", "orbit-ui-meta orbit-sync-card-meta"), metaText = el(meta, "span");
  const stamp = Number(rec.at);
  if (Number.isFinite(stamp) && stamp > 0) {
    const timeEl = el(meta, "time", "orbit-sync-card-time");
    timeEl.setAttribute("datetime", new Date(stamp).toISOString());
    queueMicrotask(() => { try { require("../../orbit-core/ui/controls").liveTime(timeEl, stamp); } catch {} });
  }
  const error = el(card, "p", "orbit-sync-card-error"); error.setAttribute("role", "alert");
  const choices = [], busy = (ctl, task) => require("../../orbit-core/ui/loading").runBusy(ctl, task);
  let resolving = false;
  const act = (choice, ctl) => {
    if (resolving) return;
    resolving = true; error.textContent = "";
    const others = choices.filter(b => b !== ctl);
    for (const b of others) b.disabled = true;
    busy(ctl, () => onResolve?.(choice)).then(() => {
      card.classList.add("is-resolved"); card.replaceChildren(); el(card, "p", "orbit-ui-meta orbit-sync-card-done", t("Resolved")); onDone?.();
    }, f => { resolving = false; error.textContent = failureText(f); for (const b of others) b.disabled = false; });
  };
  const opener = (bar, action, label, variant, run) => {
    const ctl = kit.button(bar, { label, variant, size: "small", onClick: e => { e.stopPropagation(); busy(ctl, run).catch(f => { error.textContent = failureText(f); }); } });
    ctl.dataset.action = action; return ctl;
  };
  const addButtons = (bar, list) => {
    for (const [choice, label, variant] of list) {
      const ctl = kit.button(bar, { label, variant, size: "small", onClick: e => { e.stopPropagation(); act(choice, ctl); } });
      ctl.dataset.action = choice; choices.push(ctl);
    }
  };
  const openBtn = bar => { if (onOpen) { el(bar, "span", "orbit-ui-spacer"); opener(bar, "open-note", t("Open the note"), "quiet", () => onOpen()); } };
  const special = fileWords(rec, view);
  if (special) {
    metaText.textContent = special.meta;
    const bar = el(card, "div", "orbit-sync-card-actions"); addButtons(bar, special.actions); openBtn(bar);
    card.appendChild(error); return card;
  }
  const words = passageWords(view);
  if (rec.kind === "binary") {
    metaText.textContent = view.side === "self" ? t("You changed this file on two devices at the same time")
      : view.side === "third" ? t("@{a} and @{b} changed this file at the same time", { a: view.ours, b: view.theirs })
        : t("You and @{login} changed this file at the same time", { login: view.side === "theirs" ? view.ours : view.theirs });
    const compare = el(card, "div", "orbit-sync-card-compare");
    for (const [label, name] of [[words.kept, fileName(rec.path)], [words.other, fileName(rec.copyPath)]]) {
      const pane = el(compare, "section", "orbit-sync-pane");
      el(pane, "div", "orbit-sync-pane-label", label);
      el(pane, "div", "orbit-sync-pane-text", name || t("(removed in this version)"));
    }
  } else {
    metaText.textContent = words.meta;
    let kept = rec.quote, other = rec.theirs, note = "";
    if (rec.kind === "json") {
      kept = plainValue(rec.ours || rec.quote); other = plainValue(rec.theirs);
      if (kept === null || other === null) { kept = other = null; note = t("A structured value differs; open the file to compare."); }
    }
    if (note) el(card, "p", "orbit-sync-card-note", note);
    else {
      const [a, b] = diffSegments(kept || "", other || ""), compare = el(card, "div", "orbit-sync-card-compare");
      const plain = l => (l || "").replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|>\s?)/, "");
      const before = plain((rec.prefix || "").split("\n").filter(Boolean).at(-1)), after = plain((rec.suffix || "").split("\n").filter(Boolean)[0]);
      for (const [label, segs, mine] of [[words.kept, a, !words.swap && view.side !== "third"], [words.other, b, Boolean(words.swap)]]) {
        const pane = el(compare, "section", `orbit-sync-pane${mine ? " is-mine" : ""}`);
        el(pane, "div", "orbit-sync-pane-label", label);
        const text = el(pane, "div", "orbit-sync-pane-text");
        if (rec.kind === "text" && before) el(text, "span", "orbit-sync-pane-context", `${before}\n`);
        if (!segs.some(x => x.text.trim())) el(text, "span", "orbit-sync-pane-empty", t("(removed in this version)"));
        else for (const x of segs) if (x.changed) el(text, "mark", "orbit-sync-diff", x.text); else text.appendChild(card.ownerDocument.createTextNode(x.text));
        if (rec.kind === "text" && after) el(text, "span", "orbit-sync-pane-context", `\n${after}`);
      }
      if (rec.copyPath && !rec.theirs) el(card, "p", "orbit-sync-card-note", t("The other version is long; it was saved as a copy next to the note."));
      if (compact && [kept || "", other || ""].some(v => v.length > LONG_TEXT || v.split("\n").length > LINES_COMPACT)) {
        compare.classList.add("is-collapsed");
        const toggle = kit.button(card, { label: t("Show more"), variant: "quiet", size: "small", onClick: e => {
          e.stopPropagation(); const open = !compare.classList.toggle("is-collapsed");
          toggle.firstElementChild.textContent = t(open ? "Show less" : "Show more"); toggle.setAttribute("aria-expanded", String(open));
        } });
        toggle.classList.add("mod-flush", "orbit-sync-card-more"); toggle.dataset.action = "show-more"; toggle.setAttribute("aria-expanded", "false");
      }
    }
  }
  const keepFirst = !words.swap, tooLarge = rec.kind !== "binary" && !rec.theirs && Boolean(rec.copyPath), list = [];
  if (tooLarge) list.push(["keep", words.keep, "primary"]);
  else {
    const keep = ["keep", words.keep, keepFirst ? "primary" : ""], use = ["theirs", words.use, keepFirst ? "" : "primary"];
    if (rec.kind === "binary" || rec.kind !== "json" || rec.pointer) list.push(...(keepFirst ? [keep, use] : [use, keep]));
    else list.push(keep);
    if (rec.kind === "text" && rec.theirs) list.push(["both", t("Keep both"), ""]);
  }
  const bar = el(card, "div", "orbit-sync-card-actions"); addButtons(bar, list);
  if (tooLarge) opener(bar, "open-copy", t("Open full copy to compare"), "", () => (onOpenCopy ? onOpenCopy() : onOpen?.({ copy: true })));
  openBtn(bar);
  card.appendChild(error);
  return card;
}

module.exports = { renderConflictCard };
