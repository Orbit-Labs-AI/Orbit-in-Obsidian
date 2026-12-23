"use strict";

const { validateFields } = require("../orbit-core/collab/core-constants");
const { newId } = require("../orbit-core/runtime/ids");
const { validLogin } = require("../orbit-core/runtime/login");
const { digest } = require("../orbit-core/markdown/markdown");
const { canEdit, assertCanEdit } = require("./permissions");
const { captureAnchor, validateAnchor, commentTopic, normalized, anchorHash, canonical } = require("./comment-anchor");
const { TOPIC_LINK_FIELDS, err, safe } = require("./comment-threads");
const { recentDeletion } = require("../orbit-core/comments/comment-topics");

const agentIdentity = () => require("./agent-identity");
const decisionLinks = () => require("../orbit-core/collab/notification-links");
const origins = () => require("./comment-origin");
const selectors = () => require("./comment-selector");
const HOUR = 3600000;
const LIFECYCLE_FIELDS = Object.freeze(["resolved", "deleted"]);
const clone = v => JSON.parse(JSON.stringify(v));
const outdated = msg => err(msg, "CONFLICT"), forbidden = msg => err(msg, "FORBIDDEN"), invalid = msg => err(msg, "INVALID_ARGUMENT");
const conflict = r => Object.keys(r?.conflicts || {}).length > 0;
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const heads = (a, b) => Array.isArray(b) && equal([...(a || [])].sort(), [...b].sort());
const reviewed = opts => {
  const out = { ...opts };
  for (const k of ["expectedHeads", "expectedTopicHeads", "expectedParentHeads"]) {
    if (Array.isArray(opts[k])) out[k] = [...opts[k]];
  }
  return out;
};

class CommentWrites {
  constructor({ service, plugin, threadReader }) {
    Object.assign(this, { service, plugin, threadReader, capturedRanges: new Map() });
  }

  dispose() { this.capturedRanges.clear(); }

  ownerConflictOk(kind, r) {
    return kind === "document" && r.values.owner === this.service.actor() && Object.keys(r.conflicts).every(f => f === "text" || f === "deleted");
  }

  targetRec(kind, id) { return kind === "document" ? this.service.comment(id) : this.plugin.api.get(kind, id); }

  revision(kind, id) {
    const r = this.targetRec(kind, id);
    if (!r || (conflict(r) && !this.ownerConflictOk(kind, r))) throw outdated("The comment topic is unavailable or conflicted.");
    const src = kind === "document" ? this.service.sourceFor(r.values, r.id)?.source : r.source;
    return { expectedTopicHeads: [...r.heads], ...(src ? { expectedSourceHash: src.documentHash } : {}) };
  }

  canWrite(kind, id) {
    if (!this.service.healthy()) return false;
    const r = this.targetRec(kind, id), actor = this.service.actor();
    if (kind === "decision" && decisionLinks().decisionFrozen(this.service.app, r)) return false;
    return kind === "document" ? Boolean(r && (!conflict(r) || this.ownerConflictOk(kind, r)) && this.service.canDiscuss(this.service.sourceFor(r.values, id), actor)) : canEdit(r, actor);
  }

  async capture({ path, expectedHash, from = 0, to = 0, mode = "text" }) {
    const doc = this.service.workspace.documents.get(path);
    if (!doc || !this.service.healthy() || doc.source.documentHash !== expectedHash) throw outdated("Save and reindex the document before capturing a comment.");
    const raw = await this.verify(doc, this.service.actor(), expectedHash);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) throw invalid("Selection is outside the saved document.");
    if (from === to) return captureAnchor(path, raw, { from: 0, to: 0, documentKey: doc.documentKey });
    const text = normalized(raw);
    if (to > text.length) throw invalid("Selection is outside the saved document.");
    const { legacyEnd, captureRange } = origins();
    const anchor = captureAnchor(path, raw, { from, to: legacyEnd(text, from, to), documentKey: doc.documentKey });
    this.rememberRange(anchor, captureRange(raw, anchor, { from, to, mode: mode === "structure" ? "structure" : "text" }));
    return anchor;
  }

  rememberRange(a, range) {
    const now = Date.now();
    for (const [k, e] of this.capturedRanges) {
      if (now - e.at > HOUR || this.capturedRanges.size >= 64) this.capturedRanges.delete(k);
      else break;
    }
    this.capturedRanges.set(anchorHash(a), { range, at: now });
  }

  capturedRange(a) {
    if (!a || a.kind !== "range") return null;
    const e = this.capturedRanges.get(anchorHash(a));
    return e && Date.now() - e.at <= HOUR ? e.range : null;
  }

  async verify(doc, actor, expectedHash) {
    if (!this.service.healthy() || typeof expectedHash !== "string" || expectedHash !== doc.source.documentHash) {
      throw outdated("Source revision changed. Refresh and review before commenting.");
    }
    const check = () => {
      this.service.workspace.assertSourceEditor(doc, doc.file, actor);
      if (!this.service.canDiscuss(doc, actor)) throw err("Orbit could not confirm your team membership, so the discussion is unchanged.", "FORBIDDEN");
    };
    check();
    const raw = await this.service.app.vault.read(doc.file);
    check();
    if (digest(raw) !== expectedHash) throw outdated("Source revision changed. Refresh and review before commenting.");
    return raw;
  }

  async verifyTopic(cur, actor, expectedHash, checkHash, msg = "Source revision changed. Refresh before commenting.") {
    if (cur.kind === "decision") require("../orbit-core/collab/decision-discussion").assertDecisionDiscussion(this.service.app, cur);
    assertCanEdit(cur, actor);
    if (!cur.source) return;
    if (checkHash && cur.source.documentHash !== expectedHash) throw outdated(msg);
    await this.service.workspace.verifyCandidate(cur, actor);
  }

  async mutate(id, patch, options = {}) {
    validateFields("comment", patch);
    patch = clone(patch);
    options = reviewed(options);
    const actor = this.service.actor(), prev = this.service.comment(id);
    if (!Array.isArray(options.expectedHeads)) throw invalid("Provide expectedHeads for a comment write.");
    if (!heads(prev?.heads, options.expectedHeads)) throw outdated("Comment changed. Refresh and review before saving.");
    if (prev && prev.values.owner !== actor && !(!Object.hasOwn(patch, "text") && this.service.isAdmin(actor))) throw forbidden("Only the comment owner can edit it.");
    if (prev && TOPIC_LINK_FIELDS.some(f => Object.hasOwn(patch, f) && patch[f] !== (prev.values[f] || ""))) throw invalid("Comment topic and parent are immutable.");
    const values = { ...prev?.values, ...clone(patch) }, doc = this.service.sourceFor(values, id);
    if (!doc) {
      if (prev && Object.keys(patch).length && Object.keys(patch).every(f => LIFECYCLE_FIELDS.includes(f))) {
        return this.mutateDetached(id, patch, options, prev, actor);
      }
      throw outdated("Document identity is detached or ambiguous. Explicitly reattach it before writing.");
    }
    const verifySource = async () => {
      const raw = await this.verify(doc, actor, options.expectedSourceHash);
      if (prev && (Object.hasOwn(patch, "anchor") || Object.hasOwn(patch, "range"))) {
        assertCanEdit(doc, actor);
        assertCanEdit(this.service.workspace.documentSnapshot(doc.source.path, raw), actor);
      }
      return raw;
    };
    const raw = await verifySource();
    if (patch.anchor) {
      validateAnchor(patch.anchor);
      if (!equal(captureAnchor(doc.source.path, raw, { from: patch.anchor.from, to: patch.anchor.to, documentKey: doc.documentKey }), patch.anchor)) {
        throw outdated("The captured document anchor changed. Capture it again.");
      }
    }
    this.service.placementOf(values, prev, patch, raw, doc, options);
    const check = async () => {
      if (this.plugin.commentsService !== this.service || this.service.disposed) throw outdated("Comments provider changed. Review before saving.");
      if (values.parentId) {
        const root = this.service.comment(values.documentId);
        if (!root || !heads(root.heads, options.expectedTopicHeads)) throw outdated("Document thread changed. Review it before replying.");
        if (!prev && root.values.resolved) throw outdated("Reopen the resolved thread before replying.");
        if (!prev && !heads(this.service.comment(values.parentId)?.heads, options.expectedParentHeads)) throw outdated("Reply target changed. Review it before replying.");
      }
      await verifySource();
      if (this.service.sourceFor(values, id)?.file !== doc.file) throw outdated("Document identity changed before commenting.");
      await options.beforeWrite?.();
    };
    const res = await this.plugin.withJournal(() => this.service.journal.mutate("comment", id, patch, { ...options, beforeWrite: check }));
    this.service.schedule();
    return res;
  }

  async mutateDetached(id, patch, options, prev, actor) {
    const rootOf = v => this.service.comment(v.parentId ? v.documentId : id), root = rootOf(prev.values);
    if (!root || conflict(root) || !this.service.healthy()) throw outdated("The comment topic is unavailable or conflicted.");
    if (root.values.owner !== actor && !this.service.isAdmin(actor)) throw forbidden("Only the thread owner or an admin can change a comment whose document is gone.");
    const check = async () => {
      this.service.assertLive(null, actor, "Comments provider changed. Review before saving.");
      const cur = rootOf(prev.values);
      if (!cur || conflict(cur) || (cur.values.owner !== actor && !this.service.isAdmin(actor))) throw outdated("The comment topic is unavailable or conflicted.");
      await options.beforeWrite?.();
    };
    await check();
    this.service.placementOf(prev.values, prev, patch, null, null, options);
    const finish = this.service.beginLifecycleWrite(id, root.values.owner);
    try {
      const res = await this.plugin.withJournal(() => this.service.journal.mutate("comment", id, patch, { ...options, beforeWrite: check }));
      this.service.schedule();
      return res;
    } finally { finish(); }
  }

  async add({ id = newId(), topicKind, topicId, text, parentId = "", anchor, ...options }) {
    validateFields("comment", { text, parentId });
    options = reviewed(options);
    if (topicKind === "document") {
      if (anchor && topicId) throw invalid("New document threads cannot reuse a topic ID.");
      if (!topicId && parentId) throw invalid("A new document thread cannot have a parent.");
      const root = topicId ? this.service.comment(topicId) : null;
      if (topicId && (!root || conflict(root) || !heads(root.heads, options.expectedTopicHeads))) throw outdated("Document thread changed. Review it before replying.");
      return this.mutate(id, {
        taskId: "", decisionId: "", documentId: topicId || id, parentId: topicId ? parentId || topicId : "",
        anchor: topicId ? null : anchor, text, deleted: false, resolved: false,
      }, { ...options, expectedHeads: [] });
    }
    if (topicKind !== "task" && topicKind !== "decision") throw invalid("Unknown comment topic.");
    const api = this.plugin.api, actor = api.getActor();
    let topic = api.get(topicKind, topicId);
    if (!topic || !heads(topic.heads, options.expectedTopicHeads)) throw outdated("Topic changed. Review before commenting.");
    if (parentId && !heads(this.service.comment(parentId)?.heads, options.expectedParentHeads)) throw outdated("Reply target changed. Review before replying.");
    if (topic.source) {
      if (topic.source.documentHash !== options.expectedSourceHash) throw outdated("Source revision changed. Refresh before commenting.");
      await this.service.workspace.verifyCandidate(topic, actor);
      topic = await this.service.workspace.pinTask(topicId, { expectedHeads: options.expectedTopicHeads });
    }
    const beforeWrite = async () => {
      this.service.assertLive(api, actor);
      const cur = api.get(topicKind, topicId);
      if (!cur || !heads(cur.heads, topic.heads)) throw outdated("Topic changed. Review before commenting.");
      if (parentId && !heads(this.service.comment(parentId)?.heads, options.expectedParentHeads)) throw outdated("Reply target changed. Review before replying.");
      await this.verifyTopic(cur, actor, options.expectedSourceHash, false);
    };
    await beforeWrite();
    const patch = { taskId: topicKind === "task" ? topicId : "", decisionId: topicKind === "decision" ? topicId : "", parentId, text, deleted: false };
    this.service.placementOf({}, null, patch, null, null, options);
    return this.plugin.mutate("comment", id, patch, { expectedHeads: [], beforeWrite, ...(options.agent ? { agent: options.agent } : {}) });
  }

  async edit(id, patch, options) {
    if (!patch || Object.keys(patch).some(k => k !== "text" && k !== "deleted")) throw invalid("Comment edits support text and deleted only.");
    const rec = this.service.comment(id);
    if (!rec || !Array.isArray(options?.expectedHeads)) throw err("Query the comment and provide expectedHeads.", rec ? "INVALID_ARGUMENT" : "NOT_FOUND");
    if (rec.values.owner !== this.plugin.api?.getActor?.() && (Object.hasOwn(patch, "text") || !this.service.isAdmin())) throw forbidden("Only the comment owner can edit it.");
    return this.update(id, patch, options);
  }

  async update(id, patch, options) {
    validateFields("comment", patch);
    patch = clone(patch);
    options = reviewed(options);
    const rec = this.service.comment(id), api = this.plugin.api, actor = api.getActor();
    if (rec.values.documentId) return this.plugin.mutate("comment", id, patch, options);
    const topic = commentTopic(rec.values);
    const beforeWrite = async () => {
      this.service.assertLive(api, actor);
      const cur = api.get(topic.kind, topic.id);
      if (!cur || !heads(cur.heads, options.expectedTopicHeads)) throw outdated("Topic changed. Review before commenting.");
      await this.verifyTopic(cur, actor, options.expectedSourceHash, true);
      await options.beforeWrite?.();
    };
    await beforeWrite();
    this.service.placementOf(rec.values, rec, patch, null, null, options);
    return this.plugin.mutate("comment", id, patch, { ...options, beforeWrite });
  }

  async resolve(id, resolved, options) {
    const rec = this.service.comment(id), actor = this.plugin.api?.getActor?.();
    if (!rec || rec.values.parentId || typeof resolved !== "boolean" || !Array.isArray(options?.expectedHeads)) {
      throw err("Resolve a root comment with explicit expectedHeads.", rec ? "INVALID_ARGUMENT" : "NOT_FOUND");
    }
    if (rec.values.owner !== actor && !this.service.isAdmin(actor)) throw forbidden("Only the comment owner can resolve it.");
    return this.update(id, { resolved }, options);
  }

  async remove(id, options = {}) {
    const rec = this.service.comment(id);
    if (!rec) throw err("This item no longer exists. Refresh to see the current list.", "NOT_FOUND");
    if (!Array.isArray(options.expectedHeads)) throw invalid("Query the comment and provide expectedHeads.");
    if (rec.values.owner !== this.service.actor() && !this.service.isAdmin()) throw forbidden("Only the comment owner can delete it.");
    if (typeof this.plugin.purge !== "function") throw err("Update Orbit Identity to delete comments.", "PLUGIN_DISABLED");
    const keys = await this.plugin.purge("comment", id, { expectedHeads: [...options.expectedHeads] });
    this.service.forgetLocations(keys);
    return keys;
  }

  pendingUndo(ids, now = Date.now()) {
    if (this.service.disposed) return null;
    const actor = this.service.actor();
    let best = null;
    for (const id of ids || []) {
      const rec = this.service.comment(id);
      const hidden = rec ? null : safe(() => this.service.journal.hidden?.("comment", id) || null);
      const f = recentDeletion(rec, hidden, actor, now);
      if (f && (!best || f.until > best.until)) best = { id, ...f };
    }
    return best;
  }

  async undo(id) {
    const rec = this.service.comment(id), actor = this.service.actor(), admin = this.service.isAdmin(actor);
    if (!rec) {
      const h = this.service.journal.hidden?.("comment", id);
      if (!h) throw err("This item no longer exists. Refresh to see the current list.", "NOT_FOUND");
      if (h.actor !== actor && !admin) throw forbidden("Only the member who deleted these items can restore them.");
      if (typeof this.plugin.restore !== "function") throw err("Update Orbit Identity to delete comments.", "PLUGIN_DISABLED");
      const keys = await this.plugin.restore(h.receipt);
      this.service.schedule();
      return keys;
    }
    if (rec.values.owner !== actor && !admin) throw forbidden("Only the comment owner can edit it.");
    if (!rec.values.deleted) return rec;
    const tp = commentTopic(rec.values);
    return this.edit(id, { deleted: false }, { ...this.revision(tp.kind, tp.id), expectedHeads: rec.heads });
  }

  async reattach(id, anchor, options) {
    this.service.docRoot(id);
    return this.mutate(id, { anchor }, options);
  }

  async changeRange(id, anchor, options = {}) {
    const root = this.service.docRoot(id), actor = this.service.actor();
    validateAnchor(anchor);
    if (anchor.kind !== "range") throw invalid("Select the new passage first.");
    if (root.values.anchor?.kind !== "range") throw outdated("A comment on the whole document has no range to change.");
    if (conflict(root)) throw outdated("The comment topic is unavailable or conflicted.");
    const doc = this.service.locate(id, root.values.anchor).doc;
    if (!doc || !this.service.healthy() || !this.service.validDocument(doc) || doc.source.path !== anchor.path) throw invalid("Select the new passage in the thread's document.");
    if (!this.service.canDiscuss(doc, actor) || !this.service.canPosition(doc, actor)) throw forbidden("Only members who may edit the document can change a comment's range.");
    const finish = this.service.beginRangeChange(id);
    try {
      if (root.values.owner === actor || this.service.isAdmin(actor)) {
        const record = await this.reattach(id, anchor, { expectedSourceHash: anchor.documentHash, expectedHeads: [...root.heads], ...reviewed(options) });
        return { id, mode: "anchor", record };
      }
      const intent = this.service.hintIntent(id), current = () => this.service.hintCurrent(id, intent, doc);
      const raw = await this.service.app.vault.read(doc.file);
      const changed = "Source revision changed. Refresh and review before commenting.";
      if (!current() || digest(raw) !== anchor.documentHash || !validLogin(actor)) throw outdated(changed);
      const cut = (options.range || this.capturedRange(anchor))?.length > anchor.quote.length;
      const hint = cut ? null : this.service.buildHint(id, root, doc, raw, anchor.from, anchor.to, "selected", actor, this.service.deviceId());
      if (!hint) throw invalid("This passage is too long to keep as a comment range.");
      if (!await this.service.writeHint(hint, current)) throw outdated(changed);
      this.service.hintSaved(id);
      return { id, mode: "hint" };
    } finally { finish(); }
  }

  canChangeRange(id) {
    const r = this.service.comment(id);
    return Boolean(r && !conflict(r) && r.values.documentId === id && !r.values.parentId && r.values.anchor?.kind === "range" && this.service.canHint(id));
  }

  async react(id, value, options = {}) {
    validateFields("reaction", { commentId: id, value });
    options = reviewed(options);
    const api = this.plugin.api, actor = this.service.actor(), rec = this.service.comment(id);
    if (!rec || !Array.isArray(options.expectedHeads) || !Array.isArray(options.expectedCommentHeads)) {
      throw err("Review comment and own reaction revisions before reacting.", rec ? "INVALID_ARGUMENT" : "NOT_FOUND");
    }
    const expectedCommentHeads = [...options.expectedCommentHeads], topic = commentTopic(rec.values);
    const check = async () => {
      if (!this.service.healthy()) throw outdated("Comments provider or actor changed before saving.");
      this.service.assertLive(api, actor);
      const cur = this.service.comment(id);
      if (!cur || conflict(cur) || cur.values.deleted || !heads(cur.heads, expectedCommentHeads)) throw outdated("Comment changed. Review before reacting.");
      const target = this.targetRec(topic.kind, topic.id);
      if (!target || conflict(target) || !heads(target.heads, options.expectedTopicHeads)) throw outdated("Topic changed. Review before reacting.");
      if (topic.kind === "document") {
        const doc = this.service.sourceFor(cur.values, id);
        if (!doc) throw outdated("Document identity is unavailable.");
        await this.verify(doc, actor, options.expectedSourceHash);
      } else {
        await this.verifyTopic(target, actor, options.expectedSourceHash, true, "Source revision changed. Refresh before reacting.");
      }
    };
    await check();
    return this.plugin.withJournal(() => this.service.journal.mutate("reaction", `${id}--${actor}`, { commentId: id, value }, {
      expectedHeads: options.expectedHeads, resolve: options.resolve === true, beforeWrite: check,
    }));
  }

  refuseChosenAuthors(input) {
    const chosen = ["authors", "author", "actor", "owner"].filter(k => Object.hasOwn(input || {}, k));
    if (chosen.length) throw invalid(`The operator is the member of this device; remove ${chosen.join(", ")} from the request.`);
  }

  async post(input = {}) {
    this.refuseChosenAuthors(input);
    const { path, selector, text, agent } = input, known = agentIdentity().validateAgent(agent);
    if (typeof text !== "string" || !text.trim()) throw invalid("Write the comment's text.");
    const { doc, raw, hash } = await this.threadReader.sourceOf(path), target = selectors().resolveSelector(raw, selector), whole = target.mode === "document";
    const anchor = await this.capture({ path: doc.source.path, expectedHash: hash, from: whole ? 0 : target.from, to: whole ? 0 : target.to, mode: target.mode === "structure" ? "structure" : "text" });
    return this.threadReader.thread((await this.add({ topicKind: "document", text, anchor, expectedSourceHash: hash, agent: known })).id);
  }

  async reply(input = {}) {
    this.refuseChosenAuthors(input);
    const { threadId, parentId = "", text, agent, expectedHeads } = input, known = agentIdentity().validateAgent(agent);
    if (typeof text !== "string" || !text.trim()) throw invalid("Write the reply's text.");
    if (!Array.isArray(expectedHeads)) throw invalid("Read the thread, then give expectedHeads of the comment you answer.");
    const root = this.service.docRoot(threadId, "No document thread has this ID.", "NOT_FOUND");
    const parent = parentId ? this.service.comment(parentId) : root;
    if (!parent || parent.values.documentId !== threadId) throw err("The comment you answer is not in this thread.", "NOT_FOUND");
    const located = this.service.sourceFor(root.values, threadId);
    if (!located) throw err("The thread's document is gone or ambiguous; a reply needs the document.", "CONFLICT");
    const { hash } = await this.threadReader.sourceOf(located.source.path);
    await this.add({
      topicKind: "document", topicId: threadId, parentId: parent.id, text,
      expectedTopicHeads: parent === root ? [...expectedHeads] : [...root.heads],
      expectedParentHeads: [...expectedHeads], expectedSourceHash: hash, agent: known,
    });
    return this.threadReader.thread(threadId);
  }

  async setState(input = {}) {
    this.refuseChosenAuthors(input);
    const { id, agent, expectedHeads } = input, known = agentIdentity().validateAgent(agent);
    const fields = LIFECYCLE_FIELDS.filter(k => input[k] !== undefined);
    if (fields.length !== 1 || typeof input[fields[0]] !== "boolean") throw invalid("Give exactly one of resolved or deleted, as true or false.");
    if (!Array.isArray(expectedHeads)) throw invalid("Read the thread, then give expectedHeads of the comment you change.");
    const rec = this.service.comment(id);
    if (!rec || !rec.values.documentId) throw err("No document comment has this ID.", "NOT_FOUND");
    const rootId = rec.values.documentId, root = this.service.comment(rootId);
    if (!root) throw err("No document thread has this ID.", "NOT_FOUND");
    const located = this.service.sourceFor(root.values, rootId), src = located ? await this.threadReader.sourceOf(located.source.path) : null;
    const rev = { expectedHeads: [...expectedHeads], expectedTopicHeads: [...root.heads], ...(src ? { expectedSourceHash: src.hash } : {}), agent: known };
    if (fields[0] === "resolved") await this.resolve(id, input.resolved, rev);
    else await this.edit(id, { deleted: input.deleted }, rev);
    return this.threadReader.thread(rootId);
  }
}


module.exports = { CommentWrites, HOUR, conflict, equal };
