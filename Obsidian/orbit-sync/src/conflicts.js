"use strict";

// Conflict records and the resolver. A record is a small JSON file in Agent/collaboration/conflicts/ that the merge commit
// carries to everyone; the file keeps the local text, the record holds the other side's text. Resolving changes the note
// (or not) and deletes the record, which is an ordinary synced change. Old Orbit builds ignore the folder.
const { Modal, Component, MarkdownRenderer } = require("obsidian");
const { t } = require("../../orbit-collab-core/i18n");
const { resolveAnchor, normalized } = require("../../orbit-collab-core/comment-anchor");
const { formatJson, matches, tokens } = require("./merge");

// text, frontmatter, json: a passage or value; binary: the other version is a copy file; deleted: one side deleted a file
// the other changed or renamed (deletedBy names who deleted it); moved: a file was set aside as copyPath because the other
// side made its name a folder; special: a symbolic link or submodule both changed, ours kept.
const KINDS = new Set(["text", "frontmatter", "json", "binary", "deleted", "moved", "special"]);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const str = value => (typeof value === "string" ? value : "");
function validRecord(value) {
  if (!value || typeof value !== "object" || value.schema !== 1 || !ID.test(value.id) || typeof value.path !== "string" || !value.path || !KINDS.has(value.kind)) return null;
  const number = key => (Number.isInteger(value[key]) && value[key] >= 0 ? value[key] : 0);
  return { schema: 1, id: value.id, path: value.path, kind: value.kind, at: Number(value.at) || 0, line: number("line"), from: number("from"), to: Math.max(number("from"), number("to")),
    quote: str(value.quote), prefix: str(value.prefix), suffix: str(value.suffix), base: str(value.base), ours: str(value.ours), theirs: str(value.theirs),
    oursLogin: str(value.oursLogin), theirsLogin: str(value.theirsLogin), copyPath: str(value.copyPath), pointer: Array.isArray(value.pointer) ? value.pointer : null,
    deletedBy: value.deletedBy === "ours" ? "ours" : "theirs" };
}
// The kept passage in the note's current text: Comments' strict anchor rule (exact context; text is written there, so
// nothing is ever found by similarity), then a unique quote, then the unique place between prefix and suffix for a
// passage that is empty on this side.
function locatePassage(raw, record) {
  const text = normalized(raw);
  if (record.quote.trim() && record.quote.length <= 4000) {
    try {
      const found = resolveAnchor({ kind: "range", path: record.path, documentKey: "", documentHash: "0".repeat(64), textHash: "0".repeat(64),
        from: record.from, to: record.to, quote: record.quote, prefix: record.prefix.slice(-64), suffix: record.suffix.slice(0, 64) }, raw, [], { strict: true });
      if (found.status === "attached") return { from: found.from, to: found.to };
    } catch { /* Fall through to the plain search. */ }
  }
  const unique = needle => { const at = text.indexOf(needle); return at >= 0 && text.indexOf(needle, at + 1) < 0 ? at : -1; };
  if (record.quote) { const at = unique(record.quote); return at >= 0 ? { from: at, to: at + record.quote.length } : null; }
  if (record.prefix || record.suffix) { const at = unique(record.prefix + record.suffix); return at >= 0 ? { from: at + record.prefix.length, to: at + record.prefix.length } : null; }
  return null;
}
function setAt(root, pointer, value) {
  let parent = root;
  for (let index = 0; index < pointer.length; index++) {
    const step = pointer[index], last = index === pointer.length - 1;
    const key = step && typeof step === "object" ? (Array.isArray(parent) ? parent.findIndex(item => String(item?.id) === String(step.id)) : -1) : step;
    if (key === -1 || parent === null || typeof parent !== "object" || !(key in parent)) throw new Error(t("The changed value is no longer in the file. Open it and edit it by hand."));
    if (last) parent[key] = value; else parent = parent[key];
  }
  return root;
}

class ConflictStore {
  constructor(plugin) { this.plugin = plugin; this.app = plugin.app; this.records = new Map(); this.loaded = false; }
  get folder() { return this.plugin.conflictFolder(); }
  async load() {
    const adapter = this.app.vault.adapter, next = new Map();
    try {
      if (await adapter.exists(this.folder)) {
        for (const file of (await adapter.list(this.folder)).files) {
          if (!file.endsWith(".json")) continue;
          try { const record = validRecord(JSON.parse(await adapter.read(file))); if (record) next.set(record.id, record); } catch { /* A half-synced record is read next time. */ }
        }
      }
    } catch { /* No folder: no conflicts. */ }
    const changed = next.size !== this.records.size || [...next.keys()].some(id => !this.records.has(id));
    this.records = next; this.loaded = true;
    return changed;
  }
  list() { return [...this.records.values()].sort((a, b) => b.at - a.at); }
  get(id) { return this.records.get(id) || null; }
  summary(record) {
    return { id: record.id, path: record.path, line: record.line, from: record.from, to: record.to, quote: record.quote,
      logins: [...new Set([record.oursLogin, record.theirsLogin].filter(Boolean))], at: record.at, kind: record.kind, copyPath: record.copyPath };
  }
  async remove(record) {
    const path = `${this.folder}/${record.id}.json`, file = this.app.vault.getAbstractFileByPath(path);
    if (file) await this.app.vault.delete(file); else if (await this.app.vault.adapter.exists(path)) await this.app.vault.adapter.remove(path);
    this.records.delete(record.id);
  }
  async removeCopy(record) {
    const copy = record.copyPath && this.app.vault.getAbstractFileByPath(record.copyPath);
    if (copy) await this.app.vault.delete(copy);
  }
  // choice: "keep" (the file stays as it is), "theirs" (the other version replaces the kept passage), "both" (the other
  // version goes below the kept passage as its own paragraph).
  async resolve(id, choice) {
    const record = this.get(id);
    if (!record) throw new Error(t("This conflict was already resolved."));
    if (!["keep", "theirs", "both"].includes(choice)) throw new Error(t("Choose keep, theirs or both."));
    if (choice !== "keep") {
      const file = this.app.vault.getAbstractFileByPath(record.path);
      if (record.kind === "moved" || record.kind === "special") throw new Error(t("Only one version of this file can stay."));
      if (record.kind === "deleted") {
        if (choice !== "theirs") throw new Error(t("Only one version of this file can stay."));
        if (file && file.extension !== undefined) await this.app.vault.delete(file);
        await this.remove(record); return;
      }
      if (record.kind === "binary") {
        const copy = record.copyPath && this.app.vault.getAbstractFileByPath(record.copyPath);
        if (!copy) throw new Error(t("The other version's copy is gone."));
        if (choice === "theirs") {
          const data = await this.app.vault.readBinary(copy);
          if (file) await this.app.vault.modifyBinary(file, data); else await this.app.vault.createBinary(record.path, data);
          await this.app.vault.delete(copy);
        }
        await this.remove(record); return;
      }
      if (!file || file.extension === undefined) throw new Error(t("The note {path} is unavailable. It may have been moved or deleted.", { path: record.path }));
      if (record.kind === "json") {
        if (choice !== "theirs" || !record.pointer) throw new Error(t("Only one version of a setting can stay."));
        await this.app.vault.process(file, raw => formatJson(setAt(JSON.parse(raw), record.pointer, JSON.parse(record.theirs)), raw));
      } else {
        if (!record.theirs && !record.copyPath && choice === "both") throw new Error(t("The other version is empty."));
        if (!record.theirs && record.copyPath) throw new Error(t("The other version is too long to insert here. Compare it with the copy {path}.", { path: record.copyPath }));
        await this.edit(file, record, (text, at) => {
          if (choice === "theirs") return { from: at.from, to: at.to, insert: record.theirs };
          const kept = text.slice(at.from, at.to), gap = kept.endsWith("\n\n") ? "" : kept.endsWith("\n") ? "\n" : "\n\n";
          return { from: at.to, to: at.to, insert: gap + record.theirs + (record.theirs.endsWith("\n") || text.slice(at.to).startsWith("\n") ? "" : "\n") };
        });
      }
    } else if (record.kind === "binary") await this.removeCopy(record);
    await this.remove(record);
  }
  // Applies a change through the open editor when the note is open (cursor and undo history kept), else through the vault.
  async edit(file, record, change) {
    const view = this.app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view).find(item => item?.file?.path === file.path && item.editor);
    const apply = raw => {
      const text = normalized(raw), at = locatePassage(raw, record);
      if (!at) throw new Error(t("The passage changed since the conflict. Open the note and edit it by hand."));
      return { text, ...change(text, at) };
    };
    if (view) {
      const editor = view.editor, result = apply(editor.getValue());
      // Offsets are in LF text; CodeMirror's document is LF too.
      editor.replaceRange(result.insert, editor.offsetToPos(result.from), editor.offsetToPos(result.to));
      await view.save?.();
      return;
    }
    await this.app.vault.process(file, raw => {
      const crlf = /\r\n/.test(raw), result = apply(raw), next = result.text.slice(0, result.from) + result.insert + result.text.slice(result.to);
      return crlf ? next.replace(/\n/g, "\r\n") : next;
    });
  }
}

// Words that differ between the two versions, marked in the rendered Markdown in order of appearance.
function changedRuns(a, b) {
  const ta = tokens(a), tb = tokens(b), pairs = matches(ta, tb), runs = [[], []];
  let i = 0, j = 0;
  const flush = (side, from, to, list) => { const text = list.slice(from, to).join("").trim(); if (text) runs[side].push(text); };
  for (const [x, y] of [...pairs, [ta.length, tb.length]]) { if (x > i) flush(0, i, x, ta); if (y > j) flush(1, j, y, tb); i = x + 1; j = y + 1; }
  return runs;
}
function markRuns(root, runs) {
  const doc = root.ownerDocument, walker = doc.createTreeWalker(root, 4);
  let index = 0, node;
  const nodes = [];
  while ((node = walker.nextNode())) nodes.push(node);
  for (const text of nodes) {
    let current = text;
    while (index < runs.length && current) {
      const at = current.data.indexOf(runs[index]);
      if (at < 0) break;
      const middle = current.splitText(at), rest = middle.splitText(runs[index].length), mark = doc.createElement("mark");
      mark.className = "orbit-sync-diff"; middle.replaceWith(mark); mark.appendChild(middle);
      current = rest; index++;
    }
  }
}

class ConflictModal extends Modal {
  constructor(plugin, record) { super(plugin.app); this.plugin = plugin; this.record = record; this.owner = new Component(); }
  name(login) {
    const members = this.plugin.identity()?.getMembers?.() || [];
    return members.find(member => member.id === login)?.label || login || t("another member");
  }
  onOpen() {
    const record = this.record, doc = this.contentEl.ownerDocument, el = (parent, tag, cls, text) => {
      const node = doc.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; parent.appendChild(node); return node;
    };
    this.owner.load();
    this.modalEl.classList.add("orbit-ui-modal", "orbit-sync-resolver", "mod-wide");
    const hero = el(this.contentEl, "header", "orbit-ui-modal-hero"), title = el(hero, "h2", "orbit-sync-resolver-title", t("Sync conflict"));
    title.id = `orbit-sync-resolver-${record.id}`; this.modalEl.removeAttribute("aria-label"); this.modalEl.setAttribute("aria-labelledby", title.id);
    const theirs = this.name(record.theirsLogin), whole = ["deleted", "moved", "special"].includes(record.kind);
    const lead = record.kind === "deleted" ? (record.deletedBy === "theirs" ? "{name} deleted {path} while you changed or renamed it. Your file stays until you choose."
      : "You deleted {path} while {name} changed or renamed it. Their file stays until you choose.")
      : record.kind === "moved" ? "{name} made {path} a folder while you kept a file with that name. Your file was set aside as {copy}."
      : record.kind === "special" ? "{name} changed the link or submodule {path} at the same time. Yours stays."
      : "{name} changed the same place in {path} at the same time. Your text stays in the note until you choose.";
    el(hero, "p", "orbit-ui-meta", t(lead, { name: theirs, path: record.path, copy: record.copyPath }));
    this.errorEl = el(this.contentEl, "p", "orbit-sync-error"); this.errorEl.setAttribute("role", "alert");
    const grid = el(whole ? doc.createElement("div") : this.contentEl, "div", "orbit-sync-compare");
    const column = (label, source) => {
      const box = el(grid, "section", "orbit-sync-side orbit-ui-surface orbit-ui-radius-m");
      el(box, "h3", "orbit-sync-side-title", label);
      const body = el(box, "div", "orbit-sync-side-body orbit-ui-markdown markdown-rendered");
      return { box, body, source };
    };
    const kept = column(t("Kept in the note"), record.quote), other = column(t("{name}'s version", { name: theirs }), record.theirs);
    if (record.kind === "binary") {
      for (const [side, path] of [[kept, record.path], [other, record.copyPath]]) {
        const link = el(side.body, "a", "orbit-sync-file", path); link.href = "#";
        link.addEventListener("click", event => { event.preventDefault(); void this.app.workspace.openLinkText(path, "", true); });
      }
    } else {
      const fence = record.kind === "json" ? "json" : record.kind === "frontmatter" ? "yaml" : "";
      const runs = fence ? [[], []] : changedRuns(record.quote, record.theirs);
      for (const [index, side] of [kept, other].entries()) {
        const source = side.source || "";
        if (!source.trim()) { el(side.body, "p", "orbit-ui-meta", t(index ? "(removed in this version)" : "(removed here)")); continue; }
        const markdown = fence ? `\`\`\`${fence}\n${source.replace(/\n$/, "")}\n\`\`\`` : source;
        void Promise.resolve(MarkdownRenderer.render(this.app, markdown, side.body, record.path, this.owner)).then(() => { if (runs[index].length) markRuns(side.body, runs[index]); });
      }
      if (record.copyPath && !record.theirs) el(other.body, "p", "orbit-ui-meta", t("The full version is in {path}.", { path: record.copyPath }));
    }
    const footer = el(this.contentEl, "div", "orbit-ui-modal-footer");
    const button = (label, cls, action) => {
      const node = el(footer, "button", `orbit-ui-btn ${cls}`.trim(), label); node.type = "button";
      node.addEventListener("click", () => { void this.run(action); }); return node;
    };
    if (record.kind !== "deleted" || this.app.vault.getAbstractFileByPath(record.path)) button(t("Open the note"), "mod-quiet", async () => { this.close(); await this.plugin.revealConflict(record); });
    el(footer, "span", "orbit-ui-spacer");
    button(t("Keep current"), "", () => this.choose("keep"));
    if (record.kind === "deleted") { button(t("Delete the file"), "mod-primary mod-danger", () => this.choose("theirs")); return; }
    if (whole) return;
    if (record.kind === "text" && (record.theirs || record.copyPath)) button(t("Keep both"), "", () => this.choose("both"));
    if (record.kind !== "json" || record.pointer) button(t("Use {name}'s version", { name: theirs }), "mod-primary", () => this.choose("theirs"));
  }
  async choose(choice) { await this.plugin.resolveConflict(this.record.id, choice); this.close(); }
  async run(action) {
    this.errorEl.textContent = "";
    try { await action(); } catch (error) { this.errorEl.textContent = t(error?.message || "Sync failed"); }
  }
  onClose() { this.owner.unload(); this.contentEl.replaceChildren(); }
}

module.exports = { ConflictStore, ConflictModal, validRecord, locatePassage, changedRuns };
