"use strict";

const { Modal } = require("obsidian");
const { t, registerCatalogs } = require("../../orbit-core/runtime/i18n");
const { resolveAnchor, normalized } = require("../../orbit-collab-core/comment-anchor");
const kit = require("../../orbit-core/ui/ui-kit");
const { formatJson, matches, tokens } = require("./merge");
const { UNSAFE } = require("./git");

registerCatalogs([
  require("../../orbit-core/locales/shared/controls"),
  require("../../orbit-core/locales/shared/overlay"),
  require("../../orbit-core/locales/shared/loading"),
]);

const KINDS = new Set(["text", "frontmatter", "json", "binary", "deleted", "moved", "special"]);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LINES_COMPACT = 3, LONG_TEXT = 160;
const leadBom = s => (s.charCodeAt(0) === 0xfeff ? 1 : 0);
const str = v => (typeof v === "string" ? v : "");
const fileName = p => String(p || "").split("/").pop();
const sameLogin = (a, b) => Boolean(a && b) && String(a).toLowerCase() === String(b).toLowerCase();
const failureText = f => (f?.code === require("../../orbit-core/ui/load-state").LOAD_TIMEOUT_CODE ? t("Resolving took too long. Try again.") : t(f?.message || "Sync failed"));

function validRecord(v) {
  if (!v || typeof v !== "object" || v.schema !== 1 || !ID.test(v.id) || typeof v.path !== "string" || !v.path || !KINDS.has(v.kind)) return null;
  const num = k => (Number.isInteger(v[k]) && v[k] >= 0 ? v[k] : 0);
  return {
    schema: 1, id: v.id, path: v.path, kind: v.kind, at: Number(v.at) || 0, line: num("line"), from: num("from"), to: Math.max(num("from"), num("to")),
    quote: str(v.quote), prefix: str(v.prefix), suffix: str(v.suffix), base: str(v.base), ours: str(v.ours), theirs: str(v.theirs),
    oursLogin: str(v.oursLogin), theirsLogin: str(v.theirsLogin), copyPath: str(v.copyPath), pointer: Array.isArray(v.pointer) ? v.pointer : null,
    deletedBy: v.deletedBy === "ours" ? "ours" : "theirs",
  };
}

function locatePassage(raw, rec) {
  const text = normalized(raw);
  if (rec.quote.trim() && rec.quote.length <= 4000) {
    try {
      const anchor = {
        kind: "range", path: rec.path, documentKey: "", documentHash: "0".repeat(64), textHash: "0".repeat(64),
        from: rec.from, to: rec.to, quote: rec.quote, prefix: rec.prefix.slice(-64), suffix: rec.suffix.slice(0, 64),
      };
      const found = resolveAnchor(anchor, raw, [], { strict: true });
      if (found.status === "attached") return { from: found.from, to: found.to };
    } catch {}
  }
  const unique = n => { const at = text.indexOf(n); return at >= 0 && text.indexOf(n, at + 1) < 0 ? at : -1; };
  if (rec.quote) { const at = unique(rec.quote); return at >= 0 ? { from: at, to: at + rec.quote.length } : null; }
  if (rec.prefix || rec.suffix) { const at = unique(rec.prefix + rec.suffix); return at >= 0 ? { from: at + rec.prefix.length, to: at + rec.prefix.length } : null; }
  return null;
}

function stepKey(parent, step, requireOwn = true) {
  const k = step && typeof step === "object" ? (Array.isArray(parent) ? parent.findIndex(x => String(x?.id) === String(step.id)) : -1) : step;
  if (k === -1 || parent === null || typeof parent !== "object" || UNSAFE.has(k) || (requireOwn && !Object.hasOwn(parent, k))) return null;
  return k;
}

function keyAt(parent, step, requireOwn = true) {
  const k = stepKey(parent, step, requireOwn);
  if (k === null) throw new Error(t("The changed value is no longer in the file. Open it and edit it by hand."));
  return k;
}

function getAt(root, ptr) {
  let node = root;
  for (const step of ptr) {
    const k = stepKey(node, step);
    if (k === null) return { found: false };
    node = node[k];
  }
  return { found: true, value: node };
}

function setAt(root, ptr, value, remove = false, allowAdd = false) {
  if (!ptr.length) return root;
  const parent = ptr.slice(0, -1).reduce((n, step) => n[keyAt(n, step)], root), last = ptr.at(-1);
  if (remove) {
    const k = keyAt(parent, last);
    if (Array.isArray(parent)) parent.splice(k, 1);
    else delete parent[k];
  } else if (last && typeof last === "object" && Array.isArray(parent)) {
    const idx = parent.findIndex(x => String(x?.id) === String(last.id));
    if (idx !== -1) parent[idx] = value;
    else if (allowAdd) parent.push(value);
    else keyAt(parent, last);
  } else parent[keyAt(parent, last, !allowAdd)] = value;
  return root;
}

class ConflictStore {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, records: new Map(), files: new Map(), loaded: false,
      resolving: new Map(), runningLoad: null, queuedLoad: null, removedDuringLoad: null,
    });
  }
  get folder() { return this.plugin.conflictFolder(); }
  load() {
    if (this.queuedLoad) return this.queuedLoad;
    const queued = (this.runningLoad || Promise.resolve()).then(() => {}, () => {}).then(() => {
      if (this.queuedLoad === queued) this.queuedLoad = null;
      const run = this.readRecords();
      this.runningLoad = run;
      return run.finally(() => { if (this.runningLoad === run) this.runningLoad = null; });
    });
    return (this.queuedLoad = queued);
  }
  async readRecords() {
    const adapter = this.app.vault.adapter, next = new Map(), files = new Map(), removed = new Set();
    this.removedDuringLoad = removed;
    try {
      const folders = this.plugin.conflictFolders?.() || [this.folder];
      for (const dir of new Set([this.folder, ...folders])) {
        let names = [];
        try { names = (await adapter.exists(dir)) ? (await adapter.list(dir)).files : []; } catch {}
        for (const f of names) {
          if (!f.endsWith(".json")) continue;
          let rec = null;
          try { rec = validRecord(JSON.parse(await adapter.read(f))); } catch {}
          if (rec && !next.has(rec.id)) { next.set(rec.id, rec); files.set(rec.id, f); }
        }
      }
    } finally { if (this.removedDuringLoad === removed) this.removedDuringLoad = null; }
    for (const id of removed) { next.delete(id); files.delete(id); }
    this.records = next;
    this.files = files;
    this.loaded = true;
  }
  list() { return [...this.records.values()].sort((a, b) => b.at - a.at); }
  get(id) { return this.records.get(id) || null; }
  summary(r) {
    return {
      id: r.id, path: r.path, line: r.line, from: r.from, to: r.to, quote: r.quote,
      logins: [...new Set([r.oursLogin, r.theirsLogin].filter(Boolean))], at: r.at, kind: r.kind, copyPath: r.copyPath,
    };
  }
  async deletePath(p) {
    if (!p) return;
    const f = this.app.vault.getAbstractFileByPath(p);
    if (f) await this.app.vault.delete(f);
    else if (this.app.vault.adapter?.exists && await this.app.vault.adapter.exists(p)) await this.app.vault.adapter.remove(p);
  }
  async remove(rec) {
    await this.deletePath(this.files.get(rec.id) || `${this.folder}/${rec.id}.json`);
    this.records.delete(rec.id);
    this.files.delete(rec.id);
    this.removedDuringLoad?.add(rec.id);
  }
  async resolve(id, choice) {
    const run = (this.resolving.get(id) || Promise.resolve()).then(() => {}, () => {}).then(() => this.resolveLocked(id, choice));
    this.resolving.set(id, run);
    try { return await run; }
    finally { if (this.resolving.get(id) === run) this.resolving.delete(id); }
  }
  async jsonTheirs(rec) {
    if (rec.theirs !== "") {
      try { return { remove: false, value: JSON.parse(rec.theirs) }; }
      catch (err) { if (!rec.copyPath) throw err; }
    }
    if (!rec.copyPath) return { remove: true };
    const got = getAt(JSON.parse(await this.app.vault.adapter.read(rec.copyPath)), rec.pointer);
    return got.found ? { remove: false, value: got.value } : { remove: true };
  }
  async resolveLocked(id, choice) {
    const fail = (msg, vars) => { throw new Error(t(msg, vars)); };
    const rec = this.get(id);
    if (!rec) fail("This conflict was already resolved.");
    const recPath = this.files.get(rec.id) || `${this.folder}/${rec.id}.json`, adapter = this.app.vault.adapter;
    if (adapter?.exists && !(await adapter.exists(recPath)) && !this.app.vault.getAbstractFileByPath(recPath)) {
      this.records.delete(id);
      this.files.delete(id);
      fail("This conflict was already resolved.");
    }
    if (!["keep", "theirs", "both"].includes(choice)) fail("Choose keep, theirs or both.");
    if (choice === "keep") {
      if (rec.kind !== "moved" && rec.copyPath) await this.deletePath(rec.copyPath);
      return this.remove(rec);
    }
    const file = this.app.vault.getAbstractFileByPath(rec.path);
    if (rec.kind === "moved" || rec.kind === "special") fail("Only one version of this file can stay.");
    if (rec.kind === "deleted") {
      if (choice !== "theirs") fail("Only one version of this file can stay.");
      if (file?.extension !== undefined) await this.app.vault.delete(file);
      return this.remove(rec);
    }
    if (rec.kind === "binary") {
      const copy = rec.copyPath && this.app.vault.getAbstractFileByPath(rec.copyPath);
      if (!copy) fail("The other version's copy is gone.");
      if (choice === "theirs") {
        const data = await this.app.vault.readBinary(copy);
        if (file) await this.app.vault.modifyBinary(file, data);
        else await this.app.vault.createBinary(rec.path, data);
        await this.app.vault.delete(copy);
      }
      return this.remove(rec);
    }
    if (!file || file.extension === undefined) fail("The note {path} is unavailable. It may have been moved or deleted.", { path: rec.path });
    if (rec.kind === "json") {
      if (choice !== "theirs" || !rec.pointer) fail("Only one version of a setting can stay.");
      const target = await this.jsonTheirs(rec);
      await this.app.vault.process(file, raw => formatJson(setAt(JSON.parse(raw), rec.pointer, target.value, target.remove, !rec.ours), raw));
      if (rec.copyPath) await this.deletePath(rec.copyPath);
    } else {
      if (!rec.theirs && !rec.copyPath && choice === "both") fail("The other version is empty.");
      if (!rec.theirs && rec.copyPath) fail("The other version is too long to insert here. Compare it with the copy {path}.", { path: rec.copyPath });
      await this.edit(file, rec, (text, at) => {
        if (choice === "theirs") return { from: at.from, to: at.to, insert: rec.theirs };
        const kept = text.slice(at.from, at.to), gap = kept.endsWith("\n\n") ? "" : kept.endsWith("\n") ? "\n" : "\n\n";
        return { from: at.to, to: at.to, insert: gap + rec.theirs + (rec.theirs.endsWith("\n") || text.slice(at.to).startsWith("\n") ? "" : "\n") };
      });
    }
    await this.remove(rec);
  }
  async edit(file, rec, change) {
    const view = this.app.workspace.getLeavesOfType("markdown").map(l => l.view).find(v => v?.file?.path === file.path && v.editor);
    const apply = raw => {
      const text = normalized(raw), at = locatePassage(raw, rec);
      if (!at) throw new Error(t("The passage changed since the conflict. Open the note and edit it by hand."));
      return { text, ...change(text, at) };
    };
    if (view) {
      const ed = view.editor, raw = ed.getValue(), res = apply(raw), shift = leadBom(raw);
      ed.replaceRange(res.insert, ed.offsetToPos(res.from + shift), ed.offsetToPos(res.to + shift));
      await view.save?.();
      return;
    }
    await this.app.vault.process(file, raw => {
      const res = apply(raw), next = res.text.slice(0, res.from) + res.insert + res.text.slice(res.to);
      return (leadBom(raw) ? "\uFEFF" : "") + (/\r\n/.test(raw) ? next.replace(/\n/g, "\r\n") : next);
    });
  }
}

class ConflictModal extends Modal {
  constructor(plugin, record) { super(plugin.app); this.plugin = plugin; this.record = record; }
  onOpen() {
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-resolver");
    this.modalEl.setAttribute("aria-label", t("Sync conflict"));
    this.plugin.renderConflictInto(this.contentEl, this.record, {
      compact: false,
      onDone: () => window.setTimeout(() => this.close(), 600),
      onOpen: async () => { this.close(); await this.plugin.revealConflict(this.record); },
    });
  }
  onClose() { this.contentEl.replaceChildren(); }
}

function diffSegments(a, b) {
  const ta = tokens(a), tb = tokens(b), out = [[], []];
  const push = (s, text, changed) => {
    if (!text) return;
    const l = out[s], last = l.at(-1);
    if (last?.changed === changed) last.text += text;
    else l.push({ text, changed });
  };
  let i = 0, j = 0;
  for (const [x, y] of [...matches(ta, tb), [ta.length, tb.length]]) {
    push(0, ta.slice(i, x).join(""), true);
    push(1, tb.slice(j, y).join(""), true);
    if (x < ta.length) push(0, ta[x], false);
    if (y < tb.length) push(1, tb[y], false);
    i = x + 1;
    j = y + 1;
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
  const side = sameLogin(ours, theirs) && (!viewer || sameLogin(viewer, ours)) ? "self"
    : !viewer || sameLogin(viewer, ours) ? "ours" : sameLogin(viewer, theirs) ? "theirs" : "third";
  return { side, ours, theirs };
}

function passageWords({ side, ours, theirs }) {
  if (side === "self") {
    return {
      meta: t("You changed this passage on two devices at the same time"),
      kept: t("Kept version"), other: t("Your change on another device"),
      keep: t("Keep current"), use: t("Use the other device's"),
    };
  }
  if (side === "theirs") {
    return {
      meta: t("You and @{login} changed this passage at the same time", { login: ours }),
      kept: t("@{login}'s version (kept)", { login: ours }), other: t("Your version"),
      keep: t("Use @{login}'s", { login: ours }), use: t("Keep mine"), swap: true,
    };
  }
  if (side === "third") {
    return {
      meta: t("@{a} and @{b} changed this passage at the same time", { a: ours, b: theirs }),
      kept: t("@{login}'s version (kept)", { login: ours }), other: t("@{login}'s version", { login: theirs }),
      keep: t("Keep @{login}'s", { login: ours }), use: t("Use @{login}'s", { login: theirs }),
    };
  }
  return {
    meta: t("You and @{login} changed this passage at the same time", { login: theirs }),
    kept: t("Your version (kept)"), other: t("@{login}'s version", { login: theirs }),
    keep: t("Keep mine"), use: t("Use @{login}'s", { login: theirs }),
  };
}

function fileWords(rec, { side, ours, theirs }) {
  const me = login => side === "self" || (side === "ours" && sameLogin(login, ours)) || (side === "theirs" && sameLogin(login, theirs));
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
  const { chip, liveTime } = require("../../orbit-core/ui/controls"), el = kit.el;
  const card = el(container, "div", `orbit-sync-card${compact ? " is-compact" : ""}`);
  card.dataset.conflict = rec.id;
  const head = el(card, "div", "orbit-sync-card-head");
  el(head, "span", "orbit-sync-card-title", t("Sync conflict · “{note}”", { note: fileName(rec.path).replace(/\.md$/i, "") }));
  chip(head, { text: t("Conflict"), tone: "red" });
  const view = perspective(rec, viewer), meta = el(card, "div", "orbit-ui-meta orbit-sync-card-meta"), metaText = el(meta, "span");
  const stamp = Number(rec.at);
  if (Number.isFinite(stamp) && stamp > 0) {
    const timeEl = el(meta, "time", "orbit-sync-card-time");
    timeEl.setAttribute("datetime", new Date(stamp).toISOString());
    queueMicrotask(() => { try { liveTime(timeEl, stamp); } catch {} });
  }
  const error = el(card, "p", "orbit-sync-card-error");
  error.setAttribute("role", "alert");
  const choices = [], busy = (ctl, task) => require("../../orbit-core/ui/loading").runBusy(ctl, task);
  let resolving = false;
  const act = (choice, ctl) => {
    if (resolving) return;
    resolving = true;
    error.textContent = "";
    const others = choices.filter(b => b !== ctl);
    for (const b of others) b.disabled = true;
    busy(ctl, () => onResolve?.(choice)).then(() => {
      card.classList.add("is-resolved");
      card.replaceChildren();
      el(card, "p", "orbit-ui-meta orbit-sync-card-done", t("Resolved"));
      onDone?.();
    }, f => {
      resolving = false;
      error.textContent = failureText(f);
      for (const b of others) b.disabled = false;
    });
  };
  const addBtn = (bar, action, label, variant, fn) => {
    const ctl = kit.button(bar, { label, variant, size: "small", onClick: e => { e.stopPropagation(); fn(ctl); } });
    ctl.dataset.action = action;
    return ctl;
  };
  const opener = (bar, action, label, variant, run) => addBtn(bar, action, label, variant, ctl => {
    busy(ctl, run).catch(f => { error.textContent = failureText(f); });
  });
  const addButtons = (bar, list) => list.forEach(([choice, label, variant]) => choices.push(addBtn(bar, choice, label, variant, ctl => act(choice, ctl))));
  const openBtn = bar => { if (onOpen) { el(bar, "span", "orbit-ui-spacer"); opener(bar, "open-note", t("Open the note"), "quiet", () => onOpen()); } };
  const special = fileWords(rec, view);
  if (special) {
    metaText.textContent = special.meta;
    const bar = el(card, "div", "orbit-sync-card-actions");
    addButtons(bar, special.actions);
    openBtn(bar);
    card.appendChild(error);
    return card;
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
      kept = plainValue(rec.ours || rec.quote);
      other = plainValue(rec.theirs);
      if (kept === null || other === null) { kept = other = null; note = t("A structured value differs; open the file to compare."); }
    }
    if (note) el(card, "p", "orbit-sync-card-note", note);
    else {
      const [a, b] = diffSegments(kept || "", other || ""), compare = el(card, "div", "orbit-sync-card-compare");
      const plain = l => (l || "").replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|>\s?)/, "");
      const before = plain((rec.prefix || "").split("\n").filter(Boolean).at(-1));
      const after = plain((rec.suffix || "").split("\n").filter(Boolean)[0]);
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
        const toggle = kit.button(card, {
          label: t("Show more"), variant: "quiet", size: "small",
          onClick: e => {
            e.stopPropagation();
            const open = !compare.classList.toggle("is-collapsed");
            toggle.firstElementChild.textContent = t(open ? "Show less" : "Show more");
            toggle.setAttribute("aria-expanded", String(open));
          },
        });
        toggle.classList.add("mod-flush", "orbit-sync-card-more");
        toggle.dataset.action = "show-more";
        toggle.setAttribute("aria-expanded", "false");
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
  const bar = el(card, "div", "orbit-sync-card-actions");
  addButtons(bar, list);
  if (tooLarge) opener(bar, "open-copy", t("Open full copy to compare"), "", () => (onOpenCopy ? onOpenCopy() : onOpen?.({ copy: true })));
  openBtn(bar);
  card.appendChild(error);
  return card;
}

module.exports = { ConflictStore, ConflictModal, renderConflictCard };
