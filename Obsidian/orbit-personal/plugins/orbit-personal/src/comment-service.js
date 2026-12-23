"use strict";
const { MarkdownView, TFile } = require("obsidian");
const { digest } = require("../../../../orbit-core/markdown/markdown");
const { inActionWords } = require("../../../../orbit-core/ui/action-error");
const { storeRetry } = require("../../../../orbit-core/storage/store-retry");
const { captureAnchor, resolveAnchor, validateAnchor, normalized, lineAt } = require("../../../../orbit-core/collab/comment-anchor");
const { captureOrigin, captureRange, resolveRange, excerpt } = require("../../../../orbit-core/collab/comment-origin");
const { resolveSelector } = require("../../../../orbit-core/collab/comment-selector");
const { threadModel, threadFilter, threadMatches, byActivity, afterCursor, cursorOf
} = require("../../../../orbit-core/collab/comment-read-model");
const { authorsFor, sameAgent, validateAgent } = require("../../../../orbit-core/collab/agent-identity");
const { inStore } = require("../../../core/store-layout");
const { revealInNote } = require("../../../core/reveal");
const { newId } = require("../../../core/constants");
const { CommentStore, PERSON, coded } = require("./comment-store");
const { createAnchorFollower } = require("../../../../orbit-core/collab/anchor-follow");

const OPERATIONS = Object.freeze({
  "comment.threads": ["path", "state", "writer", "since", "limit", "cursor", "author", "document"],
  "comment.thread": ["id"],
  "comment.select": ["path", "selector"],
  "comment.post": ["path", "selector", "text", "agent"],
  "comment.reply": ["threadId", "parentId", "text", "agent", "expectedHeads", "requestId", "expectedTopicHeads", "expectedSourceHash"],
  "comment.state": ["id", "resolved", "deleted", "agent", "expectedHeads"],
  "comment.query": ["path", "text"],
  "comment.capture": ["path", "expectedHash", "from", "to", "mode"],
  "comment.add": ["topicKind", "topicId", "parentId", "text", "anchor", "expectedSourceHash", "expectedTopicHeads"],
  "comment.edit": ["id", "patch", "expectedHeads"],
  "comment.resolve": ["id", "resolved", "expectedHeads"],
  "comment.reattach": ["id", "anchor", "expectedHeads"],
  "comment.open": ["id", "topicId", "commentId"],
});
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const suppliedHeads = v => Array.isArray(v) && v.length > 0 && v.every(head => typeof head === "string");
const CHOSEN = Object.freeze(["authors", "author", "actor", "owner"]);
const sameHeads = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && [...a].sort().join("\0") === [...b].sort().join("\0");

class CommentService {
  constructor(plugin) {
    Object.assign(this, { plugin, app: plugin.app, listeners: new Set(), disposed: false, follower: null, lastLines: new Map(), moving: Promise.resolve() });
    this.store = new CommentStore(this.app, { onChange: d => this.changed(d), logger: plugin.logger });
  }
  start() { return this.store.load().catch(error => this.loadLater(error)).then(() => { if (!this.disposed) this.changed({ entities: [], loaded: true }); }); }
  loadLater(error) {
    this.plugin.logger?.warn?.("comments.load-failed", { error: error?.code || error?.name || "Error" });
    return new Promise(done => {
      this.loading = storeRetry(() => this.store.load().then(done, () => this.loading.schedule()));
      this.loading.schedule();
    });
  }
  ready() { return this.store.load(); }
  healthy() { return !this.disposed && this.store.loaded; }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  changed(detail) {
    if (this.disposed) return;
    for (const fn of [...this.listeners]) { try { fn(detail); } catch {} }
    for (const name of ["orbit-personal:comments", "orbit-comments:changed"]) { try { this.app.workspace.trigger(name, detail); } catch {} }
  }
  threadsRevision() { return `${this.store.revision}:${this.plugin.commentInterface?.locationsVersion ?? 0}`; }
  held() { return [...this.store.held.values()].map(r => ({ id: r.id, reason: r.held })); }
  setAside() { return [...this.store.setAside.values()]; }
  roots() { return this.store.roots(); }
  repliesOf(rootId) { return this.store.repliesOf(rootId); }
  emptied(root) { return [root, ...this.repliesOf(root.id)].every(r => r.values.deleted && !Object.keys(r.conflicts).length); }
  rootOf(id) { const r = this.store.get(id); return r && r.values.documentId === id && !r.values.parentId ? r : null; }
  pathOf(root) {
    const cur = root?.values?.anchor?.path || "";
    if (!cur || this.page(cur)) return cur;
    for (const prev of this.earlierPaths(root)) if (this.page(prev)) return prev;
    return cur;
  }
  earlierPaths(root) {
    const cur = root?.values?.anchor?.path || "", out = [];
    for (const ev of [...(root?.history || [])].reverse()) {
      const p = ev?.patch?.anchor?.path;
      if (typeof p === "string" && p && p !== cur && !out.includes(p)) out.push(p);
    }
    return out;
  }
  onPath(root, p) { return this.pathOf(root) === p || (root?.values?.anchor?.path || "") === p || this.earlierPaths(root).includes(p); }
  page(p) {
    const f = typeof p === "string" && p ? this.app.vault.getAbstractFileByPath(p) : null;
    return f instanceof TFile && f.extension === "md" && !inStore(f.path) ? f : null;
  }
  async rawOf(p) {
    const f = this.page(p);
    if (!f) return null;
    try {
      const raw = await this.app.vault.cachedRead(f);
      if (typeof raw === "string") return raw;
    } catch (error) { if (!this.page(p)) return null; this.plugin.logger?.warn?.("comments.note-unread", { path: p, reason: error?.code || error?.name || "Error" }); }
    throw coded("This note could not be read. Try again in a moment.", "NOT_READY");
  }
  async sourceOf(p) {
    if (typeof p !== "string" || !p) throw coded("path names a note of the vault.", "INVALID_ARGUMENT");
    const file = this.page(p);
    if (!file) throw coded(`No note ${p} in this vault.`, "NOT_FOUND");
    return { file, raw: await this.app.vault.cachedRead(file) };
  }
  locate(root, raw, hash) {
    const anchor = root.values.anchor, range = root.values.range || null;
    const mode = range?.mode === "structure" ? "structure" : "text";
    if (raw === null) return { location: { status: "deleted" }, mode };
    if (anchor.kind === "document") return { location: { status: "attached", from: 0, to: 0, line: 0, exact: true }, mode: "text" };
    const words = resolveAnchor(anchor, raw, [], { documentHash: hash });
    return { location: range ? resolveRange(range, raw, words, { key: hash, anchor }) : words, mode };
  }
  async followed(root, path, raw, hash, location) {
    if (raw === null || root.values.anchor.kind === "document" || (location.status === "attached" && location.exact)) return location;
    let follow = null;
    try {
      this.follower ||= createAnchorFollower(this.app, { onCaughtUp: () => this.changed({ follow: true }),
        onError: error => this.plugin.logger?.warn?.("comments.follow-failed", { path, reason: error?.name || "Error" }) });
      follow = await this.follower.follow(root, { path, raw, hash });
    } catch {
      return location;
      }
    if (!follow) return location;
    const { from, to, ...summary } = follow;
    if (follow.state === "pending" || follow.state === "not-followed") return { ...location, follow: summary };
    if (follow.state === "ended") return {
      status: follow.reason === "ambiguous" ? "ambiguous" : "detached", follow: summary, ...(location.fallback ? { fallback: location.fallback } : {}) };
    const text = normalized(raw);
    return { status: "attached", from, to, line: lineAt(text, from), exact: follow.state === "unchanged" && location.exact === true,
      quote: text.slice(from, to), strong: true, follow: summary };
  }
  async resolveLocation(root, path, raw, hash = raw === null ? "" : digest(raw)) {
    const { location: placed, mode } = this.locate(root, raw, hash);
    const location = await this.followed(root, path, raw, hash, placed);
    if (location.status === "attached") this.lastLines.set(root.id, location.line);
    else if (raw !== null) location.lastLine = location.fallback?.line ?? this.lastLines.get(root.id) ?? lineAt(normalized(raw), root.values.anchor.from);
    return { location, mode };
  }
  misplaced(root, path, error) {
    this.plugin.logger?.warn?.("comments.place-failed", { path, id: root.id, reason: error?.code || error?.name || "Error" });
  }
  async models(roots) {
    const byPath = new Map(), out = [];
    for (const r of roots) { const p = this.pathOf(r); if (!byPath.has(p)) byPath.set(p, []); byPath.get(p).push(r); }
    for (const [p, list] of byPath) {
      let raw = null, readable = true;
      try { raw = await this.rawOf(p); } catch { readable = false; }
      const text = raw === null ? null : normalized(raw), hash = raw === null ? "" : digest(raw);
      const document = { state: raw === null && readable ? "deleted" : "live", path: p };
      for (const root of list) {
        const describe = (location, mode, shown) => threadModel(root, this.repliesOf(root.id), { path: p, location, text: shown, textKey: hash, mode, document });
        const waiting = () => describe({ status: "pending" }, root.values.range?.mode || "text", null);
        if (!readable) { out.push(waiting()); continue; }
        try {
          const { location, mode } = await this.resolveLocation(root, p, raw, hash);
          out.push(describe(location, mode, text));
        } catch (error) { this.misplaced(root, p, error); out.push(waiting()); }
      }
    }
    return out;
  }
  refuseChosenAuthors(input) {
    const chosen = CHOSEN.filter(k => Object.hasOwn(input || {}, k));
    if (chosen.length) throw coded(`Orbit in Obsidian Personal names the writer itself; remove ${chosen.join(", ")} from the request.`, "INVALID_ARGUMENT");
  }
  async threads(filters = {}) {
    if (filters && typeof filters === "object" && Object.hasOwn(filters,
      "author")) throw coded("Orbit in Obsidian Personal has one person: filter with writer (agent or human) instead of author.", "INVALID_ARGUMENT");
    const spec = threadFilter(filters);
    if (!this.healthy()) throw coded("Comments are not ready. Try again once the vault has loaded.", "NOT_READY");
    const roots = this.roots().filter(r => !this.emptied(r) && (!spec.path || this.onPath(r, spec.path)));
    const models = (await this.models(roots)).filter(th => threadMatches(th, spec)).sort(byActivity);
    const page = models.filter(th => afterCursor(th, spec.cursor)).slice(0, spec.limit), last = page.at(-1);
    return { threads: page, next: last && models.indexOf(last) < models.length - 1 ? cursorOf(last) : null, total: models.length, revision: this.threadsRevision() };
  }
  async thread(id) {
    const root = this.rootOf(id);
    if (!root) throw coded("No thread has this ID.", "NOT_FOUND");
    return (await this.models([root]))[0];
  }
  async pathThreads(path, { undoable = () => false } = {}) {
    return typeof path === "string" && path && this.healthy() ? this.models(this.roots().filter(r => this.pathOf(r) === path && (!this.emptied(r) || undoable(r)))) : [];
    }
  async select({ path, selector } = {}) {
    const { file, raw } = await this.sourceOf(path), text = normalized(raw), target = resolveSelector(raw, selector), whole = target.mode === "document";
    return { path: file.path, documentHash: digest(raw), mode: target.mode, from: whole ? 0 : target.from, to: whole ? 0 : target.to,
      startLine: whole ? null : lineAt(text, target.from) + 1, endLine: whole ? null : lineAt(text, Math.max(target.from, target.to - 1)) + 1, quote: whole ? "" : excerpt(text,
        target.from, target.to), length: whole ? 0 : target.to - target.from };
  }
  async createThread({ file, raw, from, to, mode = "text", text, agent = null }) {
    if (typeof text !== "string" || !text.trim()) throw coded("Write the comment's text.", "INVALID_ARGUMENT");
    const { path } = file;
    let anchor;
    try { anchor = captureAnchor(path, raw, { from, to });
    } catch {
      throw coded("Orbit's own files under Orbit/ take no comments.", "HIDDEN_PATH");
      }
    const id = newId(), origin = captureOrigin(raw, anchor.kind === "range" ? { state: "range", from, to } : { state: "document" });
    const range = anchor.kind === "range" ? captureRange(raw, anchor, { from, to, mode }) : null;
    await this.store.append(id, { documentId: id, text, resolved: false, deleted: false, anchor, origin, authors: [...authorsFor(PERSON, agent)],
      ...(agent ? { agent: { harness: agent.harness, model: agent.model } } : {}), ...(range ? { range } : {}) });
    await this.keepWithNote(file, path);
    return this.thread(id);
  }
  async post(input = {}) {
    this.refuseChosenAuthors(input);
    const { path, selector, text, agent } = input, known = validateAgent(agent);
    if (typeof text !== "string" || !text.trim()) throw coded("Write the comment's text.", "INVALID_ARGUMENT");
    const { file, raw } = await this.sourceOf(path), target = resolveSelector(raw, selector), whole = target.mode === "document";
    return this.createThread({ file, raw, from: whole ? 0 : target.from, to: whole ? 0 : target.to, mode: target.mode === "structure"
      ? "structure" : "text", text, agent: known });
  }
  async answer({ threadId, parentId = "", text, agent = null, expectedHeads }) {
    if (typeof text !== "string" || !text.trim()) throw coded("Write the reply's text.", "INVALID_ARGUMENT");
    if (!Array.isArray(expectedHeads)) throw coded("Read the thread, then give expectedHeads of the comment you answer.", "INVALID_ARGUMENT");
    const root = this.rootOf(threadId);
    if (!root) throw coded("No thread has this ID.", "NOT_FOUND");
    const parent = parentId ? this.store.get(parentId) : root;
    if (!parent || parent.values.documentId !== threadId) throw coded("The comment you answer is not in this thread.", "NOT_FOUND");
    if (root.values.resolved) throw coded("Reopen the resolved thread before replying.", "CONFLICT");
    if (!sameHeads(parent.heads, expectedHeads)) throw coded("The comment you answer changed. Read the thread again.", "CONFLICT");
    const path = this.pathOf(root), raw = await this.rawOf(path);
    if (raw === null) throw coded("The thread's note is gone; a reply needs the note.", "CONFLICT");
    const origin = await this.replyOrigin(root, path, raw);
    await this.store.append(newId(), { documentId: threadId, parentId: parent.id, text, deleted: false, origin, authors: [...authorsFor(PERSON,
      agent)], ...(agent ? { agent: { harness: agent.harness, model: agent.model } } : {}) });
    return this.thread(threadId);
  }
  async replyOrigin(root, path, raw) {
    const { location } = await this.resolveLocation(root, path, raw);
    return root.values.anchor.kind === "document" ? captureOrigin(raw, { state: "document" })
      : location.status === "attached" && location.to > location.from ? captureOrigin(raw, { state: "range", from: location.from, to: location.to })
      : captureOrigin(raw, { state: "detached", line: Number.isInteger(location.lastLine) ? location.lastLine : 0 });
  }
  async replyWithReceipt({ threadId, parentId, requestId, text, agent: supplied, expectedHeads, expectedTopicHeads, expectedSourceHash }) {
    const agent = validateAgent(supplied);
    if (typeof requestId !== "string" || !REQUEST_ID.test(requestId) || !suppliedHeads(expectedHeads) || !suppliedHeads(expectedTopicHeads)
      || typeof expectedSourceHash !== "string" || !/^[0-9a-f]{64}$/.test(expectedSourceHash) || typeof text !== "string" || !text.trim())
      throw coded("Give a lowercase UUIDv4 requestId, reply text, expectedHeads, expectedTopicHeads and expectedSourceHash.", "INVALID_ARGUMENT");
    const parentKey = parentId || threadId;
    await this.store.enqueueWrite(async () => {
      const checkStore = () => {
        if (this.disposed) throw coded("Comments are not ready. Try again once the vault has loaded.", "NOT_READY");
        if ([requestId, threadId, parentKey].some(id => this.store.held.has(id)))
          throw coded("This thread waits for a change from another device. Try again after the vault has synced.", "CONFLICT");
        if ([...this.store.setAside.values()].some(entry => !entry.entityId || entry.entityId === requestId))
          throw coded("A comment file that Orbit set aside may hold this reply. Ask the person to check the comment files, then try again.", "CONFLICT");
      };
      checkStore();
      const existing = this.store.get(requestId);
      if (existing) {
        const first = existing.history.find(e => !e.parents.length)?.patch;
        if (!sameAgent(first?.agent, agent) || first.documentId !== threadId || first.parentId !== parentKey || first.text !== text)
          throw coded("This requestId belongs to a different reply or agent.", "CONFLICT");
        return;
      }
      const root = this.rootOf(threadId), parent = this.store.get(parentKey);
      if (!root || !parent || parent.values.documentId !== threadId) throw coded("No such thread or parent.", "NOT_FOUND");
      const path = this.pathOf(root), file = this.page(path);
      const checkTarget = () => {
        checkStore();
        if (root.values.resolved) throw coded("Reopen the resolved thread before replying.", "CONFLICT");
        if (root.values.deleted || parent.values.deleted) throw coded("The comment you answer is deleted.", "CONFLICT");
        if (!file || this.page(this.pathOf(root)) !== file || this.rootOf(threadId) !== root || this.store.get(parentKey) !== parent
          || Object.keys(root.conflicts).length || Object.keys(parent.conflicts).length
          || !sameHeads(root.heads, expectedTopicHeads) || !sameHeads(parent.heads, expectedHeads) || this.store.get(requestId))
          throw coded("The reply target changed. Read the thread again.", "CONFLICT");
      };
      checkTarget();
      const raw = await this.app.vault.read(file);
      if (digest(raw) !== expectedSourceHash) throw coded("The source changed. Read the note again.", "CONFLICT");
      const origin = await this.replyOrigin(root, path, raw);
      if (await this.app.vault.read(file) !== raw) throw coded("The source changed. Read the note again.", "CONFLICT");
      checkTarget();
      await this.store.writeEvent(requestId, { documentId: threadId, parentId: parent.id, text, deleted: false, origin,
        authors: [...authorsFor(PERSON, agent)], agent }, []);
    });
    return this.thread(threadId);
  }
  async reply(input = {}) {
    this.refuseChosenAuthors(input);
    return ["requestId", "expectedTopicHeads", "expectedSourceHash"].some(key => Object.hasOwn(input, key))
      ? this.replyWithReceipt(input) : this.answer({ ...input, agent: validateAgent(input.agent) });
  }
  async change({ id, field, value, agent = null, expectedHeads }) {
    if (!Array.isArray(expectedHeads)) throw coded("Read the thread, then give expectedHeads of the comment you change.", "INVALID_ARGUMENT");
    const record = this.store.get(id);
    if (!record || !record.values.documentId) throw coded("No comment has this ID.", "NOT_FOUND");
    if (field === "resolved" && record.values.documentId !== record.id) throw coded("Only a thread's first comment is resolved or reopened.", "INVALID_ARGUMENT");
    if (!sameHeads(record.heads, expectedHeads)) throw coded("This comment changed. Read the thread again.", "CONFLICT");
    if (record.values[field] !== value || Object.keys(record.conflicts || {}).length) {
      await this.store.append(record.id, { [field]: value, authors: [...authorsFor(PERSON, agent)], ...(agent ? { agent: { harness: agent.harness,
        model: agent.model } } : {}) }, { parents: record.heads });
    }
    return this.thread(record.values.documentId);
  }
  personal(input) {
    this.refuseChosenAuthors(input);
    if (Object.hasOwn(input || {}, "agent")) throw coded("The person's own comment names no agent.", "INVALID_ARGUMENT");
    return input || {};
  }
  personReply(input = {}) { return inActionWords(async () => this.answer({ ...this.personal(input), agent: null })); }
  personState(input = {}) { return inActionWords(async () => this.stateAsPerson(input)); }
  stateAsPerson(input) {
    const fields = ["resolved", "deleted"].filter(k => this.personal(input)[k] !== undefined);
    if (fields.length !== 1 || typeof input[fields[0]] !== "boolean") throw coded("Give exactly one of resolved or deleted, as true or false.", "INVALID_ARGUMENT");
    return this.change({ id: input.id, field: fields[0], value: input[fields[0]], agent: null, expectedHeads: input.expectedHeads });
  }
  setState(input = {}) {
    this.refuseChosenAuthors(input);
    const known = validateAgent(input.agent), fields = ["resolved", "deleted"].filter(k => input[k] !== undefined);
    if (fields.length !== 1 || typeof input[fields[0]] !== "boolean") throw coded("Give exactly one of resolved or deleted, as true or false.", "INVALID_ARGUMENT");
    return this.change({ id: input.id, field: fields[0], value: input[fields[0]], agent: known, expectedHeads: input.expectedHeads });
  }
  async request(operation, args = {}) {
    const allowed = OPERATIONS[operation];
    if (!allowed) throw coded("Unknown request operation.", "INVALID_ARGUMENT");
    const unknown = Object.keys(args || {}).filter(k => !allowed.includes(k) && !CHOSEN.includes(k));
    if (unknown.length) throw coded(`${operation} takes ${allowed.filter(k => k !== "author").join(", ")}; it does not take ${unknown.join(", ")}.`, "INVALID_ARGUMENT");
    await this.ready();
    const ui = this.plugin.commentInterface;
    switch (operation) {
      case "comment.threads": return this.threads(args);
      case "comment.thread": if (typeof args.id !== "string" || !args.id) throw coded("id names a thread.", "INVALID_ARGUMENT");
      return {
        thread: await this.thread(args.id) };
      case "comment.select": return this.select(args);
      case "comment.post": return this.post(args);
      case "comment.reply": return this.reply(args);
      case "comment.state": return this.setState(args);
      case "comment.query": return ui.query(args);
      case "comment.capture": return ui.capture(args);
      case "comment.add": return ui.add(args);
      case "comment.edit": return ui.edit(args.id, args.patch, { expectedHeads: args.expectedHeads });
      case "comment.resolve": return ui.resolve(args.id, args.resolved, { expectedHeads: args.expectedHeads });
      case "comment.reattach": return ui.reattach(args.id, args.anchor, { expectedHeads: args.expectedHeads });
      case "comment.open": return this.openPassage({ topicId: args.topicId || args.id, commentId: args.commentId || "" });
    }
  }
  keepWithNote(file, path) { return file?.path && file.path !== path ? this.moved(file, path) : Promise.resolve(0); }
  moved(file, oldPath) {
    const path = file?.path, run = () => this.moveThreads(oldPath, path);
    if (this.disposed || typeof oldPath !== "string" || !oldPath || !path || path === oldPath) return Promise.resolve(0);
    const next = this.moving.then(run, run);
    this.moving = next.catch(() => {});
    return next;
  }
  async moveThreads(from, to) {
    await this.ready();
    const stoodThere = p => p === from || p.startsWith(`${from}/`);
    let count = 0;
    for (const { id } of this.roots()) {
      const root = this.rootOf(id);
      if (this.disposed || !root) continue;
      const at = [root.values.anchor.path, ...this.earlierPaths(root)].find(p => stoodThere(p) || this.page(p));
      if (!at || !stoodThere(at)) continue;
      const anchor = { ...root.values.anchor, path: `${to}${at.slice(from.length)}` };
      try { validateAnchor(anchor); } catch { this.plugin.logger?.info?.("comments.move-kept", { reason: "excluded-folder" }); continue; }
      const parents = Object.keys(root.conflicts).length ? [root.history.findLast(e => root.heads.includes(e.id)).id] : root.heads;
      try { await this.store.append(id, { anchor, authors: [PERSON] }, { parents }); count++; }
      catch (error) { this.plugin.logger?.warn?.("comments.move-failed", { id, error: error?.code || error?.name || "Error" }); }
    }
    return count;
  }
  reveal(target) { return inActionWords(async () => this.openPassage(target)); }
  async openPassage({ topicId, commentId = "" } = {}) {
    const root = this.rootOf(topicId);
    if (!root) throw coded("No thread has this ID.", "NOT_FOUND");
    const file = this.page(this.pathOf(root));
    if (!file) throw coded("The thread's note is gone.", "NOT_FOUND");
    const raw = await this.app.vault.cachedRead(file);
    const { location } = await this.resolveLocation(root, file.path, raw);
    const attached = location.status === "attached" && location.to > location.from;
    const opened = await revealInNote(this.app, { path: file.path, line: attached ? location.line : location.lastLine ?? 0, flash: false }, { focus: true });
    const view = opened?.leaf?.view instanceof MarkdownView ? opened.leaf.view : this.app.workspace.getActiveViewOfType(MarkdownView);
    if (attached && view?.editor && view.file?.path === file.path) {
      const editor = view.editor, from = editor.offsetToPos(location.from), to = editor.offsetToPos(location.to);
      editor.setSelection(from, to); editor.scrollIntoView({ from, to }, true);
    }
    return { ok: true, path: file.path, commentId, location };
  }
  dispose() {
    this.disposed = true;
    this.loading?.reset();
    this.store.dispose();
    this.follower?.dispose?.();
    this.follower = null;
    this.listeners.clear();
  }
}
module.exports = { CommentService, OPERATIONS };
