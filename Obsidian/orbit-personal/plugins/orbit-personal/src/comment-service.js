"use strict";

const { MarkdownView, TFile } = require("obsidian");
const { captureAnchor, resolveAnchor, validateAnchor, normalized, lineAt } = require("../../../../orbit-core/collab/comment-anchor");
const { captureOrigin, captureRange, resolveRange, versionOf, excerpt } = require("../../../../orbit-core/collab/comment-origin");
const { resolveSelector } = require("../../../../orbit-core/collab/comment-selector");
const { threadModel, threadFilter, threadMatches, byActivity, afterCursor, cursorOf } = require("../../../../orbit-core/collab/comment-read-model");
const { authorsFor, validateAgent } = require("../../../../orbit-core/collab/agent-identity");
const { inStore } = require("../../../core/store-layout");
const { revealInNote } = require("../../../core/reveal");
const { newId } = require("../../../core/constants");
const { CommentStore, PERSON, coded } = require("./comment-store");
const { createAnchorFollower } = require("../../../../orbit-core/collab/anchor-follow");

const OPERATIONS = Object.freeze({
  "comment.threads": ["path", "state", "writer", "since", "limit", "cursor", "author"],
  "comment.thread": ["id"],
  "comment.select": ["path", "selector"],
  "comment.post": ["path", "selector", "text", "agent"],
  "comment.reply": ["threadId", "parentId", "text", "agent", "expectedHeads"],
  "comment.state": ["id", "resolved", "deleted", "agent", "expectedHeads"],
});
const CHOSEN = Object.freeze(["authors", "author", "actor", "owner"]);
const sameHeads = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && [...a].sort().join("\0") === [...b].sort().join("\0");

class CommentService {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app; this.listeners = new Set(); this.disposed = false;
    this.store = new CommentStore(this.app, { onChange: detail => this.changed(detail), logger: plugin.logger });
  }
  start() { return this.store.load().then(() => { if (!this.disposed) this.changed({ entities: [], loaded: true }); }); }
  ready() { return this.store.load(); }
  healthy() { return !this.disposed && this.store.loaded; }
  subscribe(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  changed(detail) {
    if (this.disposed) return;
    for (const listener of [...this.listeners]) { try { listener(detail); } catch {} }
    try { this.app.workspace.trigger("orbit-personal:comments", detail); } catch {}
  }
  threadsRevision() { return this.store.revision; }
  held() { return [...this.store.held.values()].map(record => ({ id: record.id, reason: record.held })); }
  setAside() { return [...this.store.setAside.values()]; }
  roots() { return this.store.list().filter(record => record.values.documentId === record.id && !record.values.parentId); }
  repliesOf(rootId) { return this.store.list().filter(record => record.values.documentId === rootId && record.id !== rootId); }
  rootOf(id) { const root = this.store.get(id); return root && root.values.documentId === id && !root.values.parentId ? root : null; }
  pathOf(root) {
    const current = root?.values?.anchor?.path || "";
    if (!current || this.page(current)) return current;
    for (const earlier of this.earlierPaths(root)) if (this.page(earlier)) return earlier;
    return current;
  }
  earlierPaths(root) {
    const current = root?.values?.anchor?.path || "", out = [];
    for (const event of [...(root?.history || [])].reverse()) {
      const path = event?.patch?.anchor?.path;
      if (typeof path === "string" && path && path !== current && !out.includes(path)) out.push(path);
    }
    return out;
  }
  onPath(root, path) { return this.pathOf(root) === path || (root?.values?.anchor?.path || "") === path || this.earlierPaths(root).includes(path); }
  page(path) {
    const file = typeof path === "string" && path ? this.app.vault.getAbstractFileByPath(path) : null;
    return file instanceof TFile && file.extension === "md" && !inStore(file.path) ? file : null;
  }
  async rawOf(path) {
    const file = this.page(path);
    if (!file) return null;
    try { const raw = await this.app.vault.cachedRead(file); return typeof raw === "string" ? raw : null; } catch { return null; }
  }
  async sourceOf(path) {
    if (typeof path !== "string" || !path) throw coded("path names a note of the vault.", "INVALID_ARGUMENT");
    const file = this.page(path);
    if (!file) throw coded(`No note ${path} in this vault.`, "NOT_FOUND");
    return { file, raw: await this.app.vault.cachedRead(file) };
  }
  locate(root, raw) {
    const anchor = root.values.anchor, range = root.values.range || null;
    if (raw === null) return { location: { status: "deleted" }, mode: range?.mode === "structure" ? "structure" : "text" };
    if (anchor.kind === "document") return { location: { status: "attached", from: 0, to: 0, line: 0, exact: true }, mode: "text" };
    const legacy = resolveAnchor(anchor, raw);
    const location = range ? resolveRange(range, raw, legacy, { key: root.values.anchor.path }) : legacy;
    return { location, mode: range?.mode === "structure" ? "structure" : "text" };
  }
  async followed(root, path, raw, location) {
    if (raw === null || root.values.anchor.kind === "document" || (location.status === "attached" && location.exact)) return location;
    let follow = null;
    try { follow = await (this.follower ||= createAnchorFollower(this.app)).follow(root, { path, raw, hash: versionOf(raw).hash }); } catch { return location; }
    if (!follow) return location;
    const { from, to, ...summary } = follow;
    if (follow.state === "not-followed") return { ...location, follow: summary };
    if (follow.state === "ended") return { status: "detached", follow: summary, ...(location.fallback ? { fallback: location.fallback } : {}) };
    const text = normalized(raw);
    return { status: "attached", from, to, line: lineAt(text, from), exact: follow.state === "unchanged" && location.exact === true, quote: text.slice(from, to), strong: true, follow: summary };
  }
  async models(roots) {
    const byPath = new Map(), out = [];
    for (const root of roots) { const path = this.pathOf(root); if (!byPath.has(path)) byPath.set(path, []); byPath.get(path).push(root); }
    for (const [path, list] of byPath) {
      const raw = await this.rawOf(path), text = raw === null ? null : normalized(raw);
      for (const root of list) {
        const { location: placed, mode } = this.locate(root, raw);
        const location = await this.followed(root, path, raw, placed);
        out.push(threadModel(root, this.repliesOf(root.id), { path, location, text, textKey: path, mode, document: { state: raw === null ? "deleted" : "live", path } }));
      }
    }
    return out;
  }
  refuseChosenAuthors(input) {
    const chosen = CHOSEN.filter(key => Object.hasOwn(input || {}, key));
    if (chosen.length) throw coded(`Orbit in Obsidian Personal names the writer itself; remove ${chosen.join(", ")} from the request.`, "INVALID_ARGUMENT");
  }
  async threads(filters = {}) {
    if (filters && typeof filters === "object" && Object.hasOwn(filters, "author")) throw coded("Orbit in Obsidian Personal has one person: filter with writer (agent or human) instead of author.", "INVALID_ARGUMENT");
    const spec = threadFilter(filters);
    if (!this.healthy()) throw coded("Comments are not ready. Try again once the vault has loaded.", "NOT_READY");
    const roots = this.roots().filter(root => !spec.path || this.onPath(root, spec.path));
    const models = (await this.models(roots)).filter(thread => threadMatches(thread, spec)).sort(byActivity);
    const page = models.filter(thread => afterCursor(thread, spec.cursor)).slice(0, spec.limit), last = page[page.length - 1];
    return { threads: page, next: last && models.indexOf(last) < models.length - 1 ? cursorOf(last) : null, total: models.length, revision: this.threadsRevision() };
  }
  async thread(id) {
    const root = this.rootOf(id);
    if (!root) throw coded("No thread has this ID.", "NOT_FOUND");
    return (await this.models([root]))[0];
  }
  async pathThreads(path) {
    if (typeof path !== "string" || !path || !this.healthy()) return [];
    return this.models(this.roots().filter(root => this.pathOf(root) === path));
  }
  async select({ path, selector } = {}) {
    const { file, raw } = await this.sourceOf(path), text = normalized(raw), target = resolveSelector(raw, selector), whole = target.mode === "document";
    return { path: file.path, documentHash: versionOf(raw).hash, mode: target.mode, from: whole ? 0 : target.from, to: whole ? 0 : target.to,
      startLine: whole ? null : lineAt(text, target.from) + 1, endLine: whole ? null : lineAt(text, target.to) + 1, quote: whole ? "" : excerpt(text, target.from, target.to), length: whole ? 0 : target.to - target.from };
  }
  async createThread({ path, raw, from, to, mode = "text", text, agent = null }) {
    if (typeof text !== "string" || !text.trim()) throw coded("Write the comment's text.", "INVALID_ARGUMENT");
    let anchor;
    try { anchor = captureAnchor(path, raw, { from, to }); }
    catch (error) { throw coded("Orbit's own files under Orbit/ take no comments.", "HIDDEN_PATH"); }
    const id = newId();
    const origin = captureOrigin(raw, anchor.kind === "range" ? { state: "range", from, to } : { state: "document" });
    const range = anchor.kind === "range" ? captureRange(raw, anchor, { from, to, mode }) : null;
    await this.store.append(id, { documentId: id, text, resolved: false, deleted: false, anchor, origin, authors: [...authorsFor(PERSON, agent)], ...(agent ? { agent: { harness: agent.harness, model: agent.model } } : {}), ...(range ? { range } : {}) });
    return this.thread(id);
  }
  async post(input = {}) {
    this.refuseChosenAuthors(input);
    const { path, selector, text, agent } = input, known = validateAgent(agent);
    if (typeof text !== "string" || !text.trim()) throw coded("Write the comment's text.", "INVALID_ARGUMENT");
    const { file, raw } = await this.sourceOf(path), target = resolveSelector(raw, selector), whole = target.mode === "document";
    return this.createThread({ path: file.path, raw, from: whole ? 0 : target.from, to: whole ? 0 : target.to, mode: target.mode === "structure" ? "structure" : "text", text, agent: known });
  }
  async answer({ threadId, parentId = "", text, agent = null, expectedHeads }) {
    if (typeof text !== "string" || !text.trim()) throw coded("Write the reply's text.", "INVALID_ARGUMENT");
    if (!Array.isArray(expectedHeads)) throw coded("Read the thread, then give expectedHeads of the comment you answer.", "INVALID_ARGUMENT");
    const root = this.rootOf(threadId);
    if (!root) throw coded("No thread has this ID.", "NOT_FOUND");
    const parent = parentId ? this.store.get(parentId) : root;
    if (!parent || parent.values.documentId !== threadId) throw coded("The comment you answer is not in this thread.", "NOT_FOUND");
    if (root.values.resolved) throw coded("Reopen the resolved thread before replying.", "CONFLICT");
    if (!sameHeads(parent.heads, expectedHeads)) throw coded("The comment you answer changed. Read the thread again and give its current expectedHeads.", "CONFLICT");
    const raw = await this.rawOf(this.pathOf(root));
    if (raw === null) throw coded("The thread's note is gone; a reply needs the note.", "CONFLICT");
    const { location } = this.locate(root, raw);
    const origin = root.values.anchor.kind === "document" ? captureOrigin(raw, { state: "document" })
      : location.status === "attached" && location.to > location.from ? captureOrigin(raw, { state: "range", from: location.from, to: location.to })
      : captureOrigin(raw, { state: "detached", line: Number.isInteger(location.lastLine) ? location.lastLine : 0 });
    await this.store.append(newId(), { documentId: threadId, parentId: parent.id, text, deleted: false, origin, authors: [...authorsFor(PERSON, agent)], ...(agent ? { agent: { harness: agent.harness, model: agent.model } } : {}) });
    return this.thread(threadId);
  }
  async reply(input = {}) {
    this.refuseChosenAuthors(input);
    const known = validateAgent(input.agent);
    return this.answer({ ...input, agent: known });
  }
  async change({ id, field, value, agent = null, expectedHeads }) {
    if (!Array.isArray(expectedHeads)) throw coded("Read the thread, then give expectedHeads of the comment you change.", "INVALID_ARGUMENT");
    const record = this.store.get(id);
    if (!record || !record.values.documentId) throw coded("No comment has this ID.", "NOT_FOUND");
    if (field === "resolved" && record.values.documentId !== record.id) throw coded("Only a thread's first comment is resolved or reopened.", "INVALID_ARGUMENT");
    if (!sameHeads(record.heads, expectedHeads)) throw coded("This comment changed. Read the thread again and give its current expectedHeads.", "CONFLICT");
    if (record.values[field] !== value || Object.keys(record.conflicts || {}).length) {
      await this.store.append(record.id, { [field]: value, authors: [...authorsFor(PERSON, agent)], ...(agent ? { agent: { harness: agent.harness, model: agent.model } } : {}) }, { parents: record.heads });
    }
    return this.thread(record.values.documentId);
  }
  personal(input) {
    this.refuseChosenAuthors(input);
    if (Object.hasOwn(input || {}, "agent")) throw coded("The person's own comment names no agent.", "INVALID_ARGUMENT");
    return input || {};
  }
  async personReply(input = {}) { return this.answer({ ...this.personal(input), agent: null }); }
  async personState(input = {}) {
    const fields = ["resolved", "deleted"].filter(key => this.personal(input)[key] !== undefined);
    if (fields.length !== 1 || typeof input[fields[0]] !== "boolean") throw coded("Give exactly one of resolved or deleted, as true or false.", "INVALID_ARGUMENT");
    return this.change({ id: input.id, field: fields[0], value: input[fields[0]], agent: null, expectedHeads: input.expectedHeads });
  }
  async setState(input = {}) {
    this.refuseChosenAuthors(input);
    const known = validateAgent(input.agent), fields = ["resolved", "deleted"].filter(key => input[key] !== undefined);
    if (fields.length !== 1 || typeof input[fields[0]] !== "boolean") throw coded("Give exactly one of resolved or deleted, as true or false.", "INVALID_ARGUMENT");
    return this.change({ id: input.id, field: fields[0], value: input[fields[0]], agent: known, expectedHeads: input.expectedHeads });
  }
  async request(operation, args) {
    const allowed = OPERATIONS[operation];
    const unknown = Object.keys(args || {}).filter(key => !allowed.includes(key) && !CHOSEN.includes(key));
    if (unknown.length) throw coded(`${operation} takes ${allowed.filter(key => key !== "author").join(", ")}; it does not take ${unknown.join(", ")}.`, "INVALID_ARGUMENT");
    await this.ready();
    if (operation === "comment.threads") return this.threads(args);
    if (operation === "comment.thread") { if (typeof args.id !== "string" || !args.id) throw coded("id names a thread.", "INVALID_ARGUMENT"); return { thread: await this.thread(args.id) }; }
    if (operation === "comment.select") return this.select(args);
    if (operation === "comment.post") return this.post(args);
    if (operation === "comment.reply") return this.reply(args);
    return this.setState(args);
  }
  async moved(file, oldPath) {
    if (!this.healthy() || typeof oldPath !== "string" || !file?.path || oldPath === file.path) return 0;
    const target = path => (path === oldPath ? file.path : path.startsWith(`${oldPath}/`) ? `${file.path}${path.slice(oldPath.length)}` : "");
    let count = 0;
    for (const root of this.roots()) {
      const next = target(this.pathOf(root));
      if (!next) continue;
      const anchor = { ...root.values.anchor, path: next };
      try { validateAnchor(anchor); } catch { this.plugin.logger?.info?.("comments.move-kept", { reason: "excluded-folder" }); continue; }
      await this.store.append(root.id, { anchor, authors: [PERSON] }, { parents: root.heads });
      count++;
    }
    return count;
  }
  async reveal({ topicId, commentId = "" } = {}) {
    const root = this.rootOf(topicId);
    if (!root) throw coded("No thread has this ID.", "NOT_FOUND");
    const file = this.page(this.pathOf(root));
    if (!file) throw coded("The thread's note is gone.", "NOT_FOUND");
    const raw = await this.app.vault.cachedRead(file), { location } = this.locate(root, raw), attached = location.status === "attached" && location.to > location.from;
    const opened = await revealInNote(this.app, { path: file.path, line: attached ? location.line : 0, flash: false }, { focus: true });
    const view = opened?.leaf?.view instanceof MarkdownView ? opened.leaf.view : this.app.workspace.getActiveViewOfType(MarkdownView);
    if (attached && view?.editor && view.file?.path === file.path) {
      const editor = view.editor, from = editor.offsetToPos(location.from), to = editor.offsetToPos(location.to);
      editor.setSelection(from, to); editor.scrollIntoView({ from, to }, true);
    }
    return { ok: true, path: file.path, commentId };
  }
  dispose() { this.disposed = true; this.listeners.clear(); }
}

module.exports = { CommentService, OPERATIONS };
