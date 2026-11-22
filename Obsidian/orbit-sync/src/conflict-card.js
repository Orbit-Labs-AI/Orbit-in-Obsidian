"use strict";

const { t, registerCatalogs } = require("../../orbit-core/runtime/i18n");
const kit = require("../../orbit-core/ui/ui-kit");
registerCatalogs([require("../../orbit-core/locales/shared/controls"), require("../../orbit-core/locales/shared/overlay"), require("../../orbit-core/locales/shared/loading")]);
const { matches, tokens } = require("./merge");

const LINES_COMPACT = 3, LONG_TEXT = 160;

function el(parent, tag, className, text) {
  const node = parent.ownerDocument.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  parent.appendChild(node);
  return node;
}
const noteName = path => String(path || "").split("/").pop().replace(/\.md$/i, "");
const fileName = path => String(path || "").split("/").pop();
const same = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();
function conflictTime(meta, at) {
  const stamp = Number(at);
  if (!Number.isFinite(stamp) || stamp <= 0) return;
  const element = el(meta, "time", "orbit-sync-card-time");
  element.setAttribute("datetime", new Date(stamp).toISOString());
  queueMicrotask(() => {
    try { require("../../orbit-core/ui/controls").liveTime(element, stamp); } catch {}
  });
}
function failureText(failure) {
  if (failure?.code === require("../../orbit-core/ui/load-state").LOAD_TIMEOUT_CODE) return t("Resolving took too long. Try again.");
  return t(failure?.message || "Sync failed");
}

function diffSegments(a, b) {
  const ta = tokens(a), tb = tokens(b), pairs = matches(ta, tb), out = [[], []];
  const push = (side, text, changed) => {
    if (!text) return;
    const list = out[side], last = list.at(-1);
    if (last && last.changed === changed) last.text += text; else list.push({ text, changed });
  };
  let i = 0, j = 0;
  for (const [x, y] of [...pairs, [ta.length, tb.length]]) {
    push(0, ta.slice(i, x).join(""), true); push(1, tb.slice(j, y).join(""), true);
    if (x < ta.length) push(0, ta[x], false);
    if (y < tb.length) push(1, tb[y], false);
    i = x + 1; j = y + 1;
  }
  for (const list of out) for (const item of list) if (item.changed && !item.text.trim()) item.changed = false;
  return out;
}
function plainValue(text) {
  try {
    const value = JSON.parse(text);
    if (value === null || ["string", "number", "boolean"].includes(typeof value)) return value === null ? "" : String(value);
    return null;
  } catch { return String(text || ""); }
}

function perspective(record, viewer) {
  const ours = record.oursLogin || "", theirs = record.theirsLogin || "";
  if (same(ours, theirs) && (!viewer || same(viewer, ours))) return { side: "self", ours, theirs };
  if (!viewer || same(viewer, ours)) return { side: "ours", ours, theirs };
  if (same(viewer, theirs)) return { side: "theirs", ours, theirs };
  return { side: "third", ours, theirs };
}

function passageWords(view) {
  const { side, ours, theirs } = view;
  if (side === "self") return { meta: t("You changed this passage on two devices at the same time"), kept: t("Kept version"), other: t("Your change on another device"),
    keep: t("Keep current"), use: t("Use the other device's") };
  if (side === "theirs") return { meta: t("You and @{login} changed this passage at the same time", { login: ours }), kept: t("@{login}'s version (kept)", { login: ours }),
    other: t("Your version"), keep: t("Use @{login}'s", { login: ours }), use: t("Keep mine"), swap: true };
  if (side === "third") return { meta: t("@{a} and @{b} changed this passage at the same time", { a: ours, b: theirs }), kept: t("@{login}'s version (kept)", { login: ours }),
    other: t("@{login}'s version", { login: theirs }), keep: t("Keep @{login}'s", { login: ours }), use: t("Use @{login}'s", { login: theirs }) };
  return { meta: t("You and @{login} changed this passage at the same time", { login: theirs }), kept: t("Your version (kept)"),
    other: t("@{login}'s version", { login: theirs }), keep: t("Keep mine"), use: t("Use @{login}'s", { login: theirs }) };
}
function fileWords(record, view) {
  const { side, ours, theirs } = view, me = login => (side === "self" || (side === "ours" && same(login, ours)) || (side === "theirs" && same(login, theirs)));
  const name = login => (me(login) ? null : login);
  if (record.kind === "deleted") {
    const deleter = record.deletedBy === "ours" ? ours : theirs, changer = record.deletedBy === "ours" ? theirs : ours;
    const meta = side === "self" ? t("You deleted this file on one device and changed it on another")
      : name(deleter) === null ? t("You deleted this file while @{login} changed it", { login: changer })
        : name(changer) === null ? t("@{login} deleted this file while you changed it", { login: deleter })
          : t("@{a} deleted this file while @{b} changed it", { a: deleter, b: changer });
    return { meta, actions: [["keep", t("Keep the file"), ""], ["theirs", t("Delete the file"), "danger"]] };
  }
  if (record.kind === "moved") return { meta: t("@{login} made this file's name a folder; your file was saved as a copy.", { login: theirs }), actions: [["keep", t("Got it"), ""]] };
  if (record.kind === "special") return { meta: t("The link or submodule changed on both sides; this version stays."), actions: [["keep", t("Got it"), ""]] };
  return null;
}

function renderConflictCard(container, record, { compact = false, viewer = "", onResolve, onOpen, onOpenCopy, onDone } = {}) {
  const { chip } = require("../../orbit-core/ui/controls");
  const card = el(container, "div", `orbit-sync-card${compact ? " is-compact" : ""}`);
  card.dataset.conflict = record.id;
  const head = el(card, "div", "orbit-sync-card-head");
  el(head, "span", "orbit-sync-card-title", t("Sync conflict · “{note}”", { note: noteName(record.path) }));
  chip(head, { text: t("Conflict"), tone: "red" });
  const view = perspective(record, viewer), meta = el(card, "div", "orbit-ui-meta orbit-sync-card-meta");
  const metaText = el(meta, "span");
  conflictTime(meta, record.at);
  const error = el(card, "p", "orbit-sync-card-error"); error.setAttribute("role", "alert");
  const actionsEl = () => el(card, "div", "orbit-sync-card-actions");
  const choices = [];
  let resolving = false;
  const busy = (control, task) => require("../../orbit-core/ui/loading").runBusy(control, task);
  const act = (choice, control) => {
    if (resolving) return;
    resolving = true;
    error.textContent = "";
    const others = choices.filter(button => button !== control);
    for (const button of others) button.disabled = true;
    busy(control, () => onResolve?.(choice)).then(() => {
      card.classList.add("is-resolved");
      card.replaceChildren(); el(card, "p", "orbit-ui-meta orbit-sync-card-done", t("Resolved"));
      onDone?.();
    }, failure => {
      resolving = false;
      error.textContent = failureText(failure);
      for (const button of others) button.disabled = false;
    });
  };
  const opener = (bar, action, label, variant, run) => {
    const control = kit.button(bar, { label, variant, size: "small", onClick: event => {
      event.stopPropagation();
      busy(control, () => run()).catch(failure => { error.textContent = failureText(failure); });
    } });
    control.dataset.action = action;
    return control;
  };
  const addButtons = (bar, list) => {
    for (const [choice, label, variant] of list) {
      const control = kit.button(bar, { label, variant, size: "small", onClick: event => { event.stopPropagation(); act(choice, control); } });
      control.dataset.action = choice;
      choices.push(control);
    }
  };
  const openButton = bar => {
    if (!onOpen) return;
    el(bar, "span", "orbit-ui-spacer");
    opener(bar, "open-note", t("Open the note"), "quiet", () => onOpen());
  };

  const special = fileWords(record, view);
  if (special) {
    metaText.textContent = special.meta;
    const bar = actionsEl(); addButtons(bar, special.actions); openButton(bar);
    card.appendChild(error);
    return card;
  }
  const words = passageWords(view);
  if (record.kind === "binary") {
    metaText.textContent = view.side === "self" ? t("You changed this file on two devices at the same time")
      : view.side === "third" ? t("@{a} and @{b} changed this file at the same time", { a: view.ours, b: view.theirs })
        : t("You and @{login} changed this file at the same time", { login: view.side === "theirs" ? view.ours : view.theirs });
    const compare = el(card, "div", "orbit-sync-card-compare");
    for (const [label, name] of [[words.kept, fileName(record.path)], [words.other, fileName(record.copyPath)]]) {
      const pane = el(compare, "section", "orbit-sync-pane");
      el(pane, "div", "orbit-sync-pane-label", label);
      el(pane, "div", "orbit-sync-pane-text", name || t("(removed in this version)"));
    }
  } else {
    metaText.textContent = words.meta;
    let kept = record.quote, other = record.theirs, note = "";
    if (record.kind === "json") {
      kept = plainValue(record.ours || record.quote); other = plainValue(record.theirs);
      if (kept === null || other === null) { kept = other = null; note = t("A structured value differs; open the file to compare."); }
    }
    if (note) el(card, "p", "orbit-sync-card-note", note);
    else {
      const [a, b] = diffSegments(kept || "", other || ""), compare = el(card, "div", "orbit-sync-card-compare");
      const plain = line => (line || "").replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|>\s?)/, "");
      const before = plain((record.prefix || "").split("\n").filter(Boolean).at(-1)), after = plain((record.suffix || "").split("\n").filter(Boolean)[0]);
      for (const [label, segments, mine] of [[words.kept, a, !words.swap && view.side !== "third"], [words.other, b, Boolean(words.swap)]]) {
        const pane = el(compare, "section", `orbit-sync-pane${mine ? " is-mine" : ""}`);
        el(pane, "div", "orbit-sync-pane-label", label);
        const text = el(pane, "div", "orbit-sync-pane-text");
        if (record.kind === "text" && before) el(text, "span", "orbit-sync-pane-context", `${before}\n`);
        if (!segments.some(item => item.text.trim())) el(text, "span", "orbit-sync-pane-empty", t("(removed in this version)"));
        else for (const item of segments) { if (item.changed) el(text, "mark", "orbit-sync-diff", item.text); else text.appendChild(card.ownerDocument.createTextNode(item.text)); }
        if (record.kind === "text" && after) el(text, "span", "orbit-sync-pane-context", `\n${after}`);
      }
      if (record.copyPath && !record.theirs) el(card, "p", "orbit-sync-card-note", t("The other version is long; it was saved as a copy next to the note."));
      const long = [kept || "", other || ""].some(value => value.length > LONG_TEXT || value.split("\n").length > LINES_COMPACT);
      if (compact && long) {
        compare.classList.add("is-collapsed");
        const toggle = kit.button(card, { label: t("Show more"), variant: "quiet", size: "small", onClick: event => {
          event.stopPropagation();
          const open = compare.classList.toggle("is-collapsed") === false;
          toggle.firstElementChild.textContent = t(open ? "Show less" : "Show more");
          toggle.setAttribute("aria-expanded", String(open));
        } });
        toggle.classList.add("mod-flush", "orbit-sync-card-more");
        toggle.dataset.action = "show-more";
        toggle.setAttribute("aria-expanded", "false");
      }
    }
    const list = [];
    const keepFirst = !words.swap;
    const tooLargeForInline = record.kind !== "binary" && !record.theirs && Boolean(record.copyPath);
    if (tooLargeForInline) {
      list.push(["keep", words.keep, "primary"]);
    } else {
      const keep = ["keep", words.keep, keepFirst ? "primary" : ""], use = ["theirs", words.use, keepFirst ? "" : "primary"];
      if (record.kind !== "json" || record.pointer) list.push(...(keepFirst ? [keep, use] : [use, keep]));
      else list.push(keep);
      if (record.kind === "text" && record.theirs) list.push(["both", t("Keep both"), ""]);
      if (record.kind === "binary") list.splice(0, list.length, ...(keepFirst ? [keep, use] : [use, keep]));
    }
    const bar = actionsEl(); addButtons(bar, list);
    if (tooLargeForInline) opener(bar, "open-copy", t("Open full copy to compare"), "", () => (onOpenCopy ? onOpenCopy() : onOpen?.({ copy: true })));
    openButton(bar);
  }
  card.appendChild(error);
  return card;
}

module.exports = { renderConflictCard };
