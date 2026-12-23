"use strict";

const { digest } = require("../orbit-core/markdown/markdown");
const { commentTopic, normalized, lineAt, archivedNote } = require("./comment-anchor");
const { quoteMarkdown } = require("./excerpt");
const { discussionTopics, adminsOf, reactionSummary } = require("../orbit-core/comments/comment-topics");

const documentStates = () => require("../orbit-core/collab/document-state");
const decisionLinks = () => require("../orbit-core/collab/notification-links");
const origins = () => require("./comment-origin");
const selectors = () => require("./comment-selector");
const readModel = () => require("./comment-read-model");
const QUERY_FILTERS = Object.freeze(["path", "member", "text"]);
const TOPIC_LINK_FIELDS = ["documentId", "taskId", "decisionId", "parentId"];
const safe = (fn, fb = null) => { try { return fn(); } catch { return fb; } };
const err = (msg, code) => (code ? Object.assign(new Error(msg), { code }) : new Error(msg));
const sameArr = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]));

class CommentThreads {
  constructor({ service, plugin }) {
    Object.assign(this, { service, plugin, _memberSig: null, queryCache: null, heldCache: null });
  }

  async displayQuote(id) {
    const a = this.service.comment(id)?.values.anchor;
    if (!a || a.kind !== "range") return "";
    const fb = quoteMarkdown(a.quote, 0, a.quote.length) || a.quote;
    try {
      const loc = this.service.location(id), doc = this.service.locate(id, a).doc;
      if (loc.status !== "attached" || !doc || loc.to <= loc.from) return fb;
      const hit = this.service.cachedFileText(doc);
      const raw = hit && hit.hash === loc.documentHash ? hit.raw : await this.service.app.vault.read(doc.file);
      return (hit?.hash || digest(raw)) === loc.documentHash ? quoteMarkdown(raw, loc.from, loc.to) || fb : fb;
    } catch { return fb; }
  }

  topicHidden(kind, id) { return safe(() => this.service.journal.hidden?.(kind === "document" ? "comment" : kind, id) || null); }

  memberSignature(members) {
    if (!Array.isArray(members) || !members.length) return "";
    if (this._memberSig?.ref === members && this._memberSig.len === members.length) return this._memberSig.sig;
    const sig = members.map(m => `${m?.id || ""}\0${m?.label || ""}`).join("|");
    this._memberSig = { ref: members, len: members.length, sig };
    return sig;
  }

  query(filters = {}) {
    const unknown = filters && typeof filters === "object" ? Object.keys(filters).filter(k => k !== "operation" && !QUERY_FILTERS.includes(k)) : [];
    if (unknown.length) throw err(`comment.query does not take ${unknown.join(", ")}. It takes ${QUERY_FILTERS.join(", ")}.`, "INVALID_ARGUMENT");
    const api = this.plugin.api;
    if (!api || this.service.disposed) return [];
    const epoch = safe(() => [
      this.service.queryEpoch, this.service.index().commentsRevision, api.journalRevision?.() ?? "",
      this.service.workspace?.revision ?? "", this.service.locationsVersion, api.getActor() || "", this.memberSignature(api.getMembers()),
    ].join("\x1f"));
    const req = `${filters?.path ?? ""}\x1f${filters?.member ?? ""}\x1f${filters?.text ?? ""}`;
    const visible = topics => topics.filter(t => t.topicKind !== "decision" || !decisionLinks().decisionDiscussionHidden(this.service.app, t.record));
    if (epoch !== null && this.queryCache?.epoch === epoch && this.queryCache.results.has(req)) return visible(this.queryCache.results.get(req));
    const result = this.listTopics(api, filters);
    if (epoch !== null) {
      if (this.queryCache?.epoch !== epoch) this.queryCache = { epoch, results: new Map() };
      if (this.queryCache.results.size >= 16) this.queryCache.results.delete(this.queryCache.results.keys().next().value);
      this.queryCache.results.set(req, result);
    }
    return visible(result);
  }

  listTopics(api, filters) {
    const listing = this.service.index(), asked = typeof filters?.path === "string" ? filters.path : "", path = asked ? this.currentPathOf(asked) : "";
    const comments = path ? this.commentsOnPath(listing, path) : listing.comments;
    const topicIds = { task: new Set(), decision: new Set() };
    for (const r of comments) {
      const tp = commentTopic(r.values);
      if (topicIds[tp.kind] && tp.id) topicIds[tp.kind].add(tp.id);
    }
    const recs = k => [...topicIds[k]].map(id => safe(() => (api.isCold?.(k, id) === true ? null : api.get(k, id)))).filter(Boolean);
    return discussionTopics({
      tasks: recs("task"), decisions: recs("decision"), comments, actor: api.getActor(), members: api.getMembers(),
      location: id => this.service.location(id), archived: (k, id) => k !== "decision" && this.archived(k, id), hidden: (k, id) => this.topicHidden(k, id), admins: adminsOf(api),
    }, path === asked ? filters : { ...filters, path }).map(t => this.currentTopic(t));
  }

  currentPathOf(p) {
    if (typeof p !== "string" || !p) return p;
    if (safe(() => Boolean(this.service.app.vault.getAbstractFileByPath?.(p)), true)) return p;
    return this.service.movedPath(p) || p;
  }

  currentTopic(topic) {
    const cur = topic?.topicKind === "document" ? topic.path : "";
    if (!cur) return topic;
    const moved = v => (v?.anchor && typeof v.anchor.path === "string" && v.anchor.path !== cur ? { ...v, anchor: { ...v.anchor, path: cur } } : v);
    const placed = item => {
      if (!item?.values || typeof item.values !== "object") return item;
      const values = moved(item.values);
      const history = Array.isArray(item.history) ? item.history.map(e => (e?.patch && typeof e.patch === "object" ? { ...e, patch: moved(e.patch) } : e)) : item.history;
      return values === item.values && (!Array.isArray(item.history) || history.every((e, i) => e.patch === item.history[i].patch)) ? item : { ...item, values, history };
    };
    return Object.fromEntries(Object.entries(topic).map(([k, v]) => [k, Array.isArray(v) ? v.map(placed) : placed(v)]));
  }

  commentsOnPath(listing, path) {
    const { placed, here } = this.service.placementsFor(path);
    return listing.comments.filter(r => {
      const id = r.values?.documentId;
      if (!id || here.has(id)) return true;
      if (placed.has(id)) return false;
      const root = listing.records.get(id), page = root && this.service.pageOf(id);
      if (page) return page.path === path;
      const binding = this.service.bindingOf(id);
      return !root || !binding || root.values?.anchor?.path === path || binding.path === path;
    });
  }

  archived(kind, id) {
    if (kind === "task") return Boolean(this.service.workspace.archivedIds?.has(id)) && !this.plugin.api?.get("task", id);
    if (kind === "decision") {
      const record = this.plugin.api?.get("decision", id);
      return record ? decisionLinks().decisionFrozen(this.service.app, record) : Boolean(this.topicHidden(kind, id));
    }
    if (kind !== "document") return false;
    const root = this.service.comment(id), a = root?.values.anchor;
    if (!root) return Boolean(this.topicHidden("document", id));
    if (!a?.path || this.service.locate(id, a).status !== "detached") return false;
    const bound = this.service.bindingOf(id)?.file, page = this.service.pageOf(id, a), moved = page ? page.path : this.service.movedPath(a.path);
    return archivedNote(a.path, this.service.app) || Boolean(moved && archivedNote(moved, this.service.app)) || Boolean(bound && archivedNote(bound.path, this.service.app))
      || Boolean(this.service.workspace.movedToArchive?.(a.path)) || ["archived", "deleted"].includes((page || this.service.lifecycleStatus(a.path))?.state)
      || Boolean(this.service.healthy() && this.service.documentDeleted(id, a));
  }

  reactions(id) { return reactionSummary(this.service.index().reactionsOf.get(id) || [], id, this.service.actor()); }

  threadsRevision() { return `${this.service.index().commentsRevision}:${this.service.locationsVersion}`; }

  threadPath(id) {
    const { path } = this.service.location(id), page = path ? null : this.service.pageOf(id), anchored = this.service.comment(id)?.values.anchor?.path || "";
    return path || (page ? page.path : this.service.bindingOf(id)?.path || (anchored && this.service.movedPath(anchored)) || anchored);
  }

  async threadModels(roots, listing) {
    const replies = new Map(roots.map(r => [r.id, []])), texts = new Map();
    for (const r of listing.comments) if (r.values.parentId && replies.has(r.values.documentId)) replies.get(r.values.documentId).push(r);
    const textOf = async path => {
      if (texts.has(path)) return texts.get(path);
      let entry = { text: null, key: "" };
      const shown = path ? this.service.sourceText(path) : null, doc = path ? this.service.workspace.documents.get(path) : null;
      if (shown && doc && shown.hash === doc.source.documentHash) entry = { text: shown.text, key: shown.hash };
      else if (doc && this.service.validDocument(doc)) {
        const hit = this.service.cachedFileText(doc);
        if (hit) entry = { text: hit.norm, key: hit.hash };
        else {
          try {
            const raw = await this.service.read(doc.file), norm = normalized(raw), key = digest(raw);
            this.service.cacheFileText(doc, raw, norm, key);
            entry = { text: norm, key };
          } catch {}
        }
      }
      texts.set(path, entry);
      return entry;
    };
    const states = safe(() => documentStates().documentStates(this.service.app));
    const models = [];
    for (const root of roots) {
      const path = this.threadPath(root.id), loc = this.service.location(root.id);
      const src = await textOf(loc.status === "attached" || loc.fallback ? path : "");
      const usable = src.text !== null && src.key === loc.documentHash ? src : { text: null, key: "" };
      const document = this.documentOfThread(root, path, loc, states);
      const shownPath = loc.status !== "attached" && document.path && document.path !== path ? document.path : path;
      const describe = ({ text, key }) => readModel().threadModel(root, replies.get(root.id), {
        path: shownPath, location: loc, text, textKey: key,
        mode: this.service.extensionOf(root)?.range?.mode || "text", reactionsOf: id => this.reactions(id), document, held: this.heldIn("document", root.id),
      });
      try { models.push(describe(usable)); }
      catch (e) {
        this.service.log().error("comments.thread-failed", e, { path, topicId: root.id });
        models.push(describe({ text: null, key: "" }));
      }
    }
    return models;
  }

  heldComments() {
    const recs = safe(() => ((typeof this.service.journal?.held === "function" ? this.service.journal.held() : this.plugin.api?.held?.())?.records || []).filter(e => e.kind === "comment"), []);
    const sig = recs.map(e => `${e.key}:${e.hold}:${(e.paths || []).join(",")}`).join("|");
    if (this.heldCache?.signature !== sig) {
      const known = this.heldCache?.facts, facts = new Map();
      for (const e of recs) {
        const prev = known?.get(e.id), paths = e.paths || [];
        const fact = sameArr(prev?.paths, paths) ? prev : { id: e.id, paths: [...paths] };
        facts.set(e.id, Object.assign(fact, { hold: e.hold, reason: e.reason }));
      }
      this.heldCache = { signature: sig, facts, list: [...facts.values()] };
    }
    const { list } = this.heldCache, unread = list.filter(f => !f.read && !f.reading);
    if (unread.length && !this.service.disposed) void this.readHeld(unread);
    return list;
  }

  async readHeld(list) {
    let changed = false;
    for (const fact of list) fact.reading = true;
    for (const fact of list) {
      let complete = true;
      for (const path of fact.paths) {
        try {
          const v = JSON.parse(await this.service.app.vault.adapter.read(path));
          if (v?.entity !== "comment" || v.entityId !== fact.id) continue;
          if (typeof v.at === "string" && (!fact.at || v.at < fact.at)) { fact.at = v.at; changed = true; }
          if (typeof v.actor === "string" && !fact.actor) { fact.actor = v.actor; changed = true; }
          const p = v.patch && typeof v.patch === "object" ? v.patch : {};
          for (const f of TOPIC_LINK_FIELDS) if (typeof p[f] === "string" && p[f] && !fact[f]) { fact[f] = p[f]; changed = true; }
        } catch { complete = false; }
      }
      fact.reading = false;
      if (complete || (fact.tries = (fact.tries || 0) + 1) >= 3) fact.read = true;
    }
    if (changed && !this.service.disposed) {
      this.service.schedule();
      this.service.app.workspace.trigger("orbit-comments:changed");
    }
  }

  heldIn(kind, id) {
    const field = kind === "document" ? "documentId" : kind === "decision" ? "decisionId" : "taskId";
    return this.heldComments().filter(f => f[field] === id && f.id !== id)
      .map(f => ({ id: f.id, parentId: f.parentId || "", at: f.at || "", actor: f.actor || "", hold: f.hold, reason: f.reason }));
  }

  documentOfThread(root, path, loc, states) {
    const gone = this.archived("document", root.id), page = this.service.pageOf(root.id);
    const info = page?.state === "deleted" ? page : safe(() => states?.stateOf(path || root.values.anchor?.path || ""), null) || { state: "unknown", path };
    let state = info.state;
    if (gone && ["live", "restored", "unknown"].includes(state)) state = "archived";
    else if (!gone && state === "unknown" && (loc?.status === "attached" || loc?.status === "pending")) state = "live";
    const kept = safe(() => this.plugin.api?.references?.recordState?.("comment", root.id)?.state === "kept", false);
    return { state, path: info.path || path, at: info.at || null, by: info.by || null, kept };
  }

  async threads(filters = {}) {
    const { threadFilter, threadMatches, byActivity, afterCursor, cursorOf } = readModel(), spec = threadFilter(filters), asked = spec.path;
    if (asked) spec.path = this.currentPathOf(asked);
    if (asked && asked !== spec.path && spec.state !== "open") await this.thawThreads(asked);
    if (!this.service.healthy()) throw err("Comments are not ready. Try again once the vault has loaded.", "NOT_READY");
    if (spec.path && spec.state !== "open") await this.thawThreads(spec.path);
    await this.service.refresh();
    const listing = this.service.index();
    const isOn = r => this.threadPath(r.id) === spec.path || (!this.service.pageOf(r.id) && this.service.movedPath(r.values.anchor?.path || "") === spec.path);
    const roots = listing.roots.filter(r => !spec.path || isOn(r));
    const models = (await this.threadModels(roots, listing)).filter(t => threadMatches(t, spec)).sort(byActivity);
    const page = models.filter(t => afterCursor(t, spec.cursor)).slice(0, spec.limit), last = page.at(-1);
    return { threads: page, next: last && models.indexOf(last) < models.length - 1 ? cursorOf(last) : null, total: models.length, revision: this.threadsRevision() };
  }

  async thawThreads(path) {
    const spec = { kind: "thread", path };
    try {
      return this.service.journal.coldTopics?.(spec)?.count > 0
        ? await (typeof this.plugin.thaw === "function" ? this.plugin.thaw(spec) : this.service.journal.thaw(spec))
        : 0;
    } catch (e) { this.service.log().error("comments.thaw-failed", e, { path }); return 0; }
  }

  async pathThreads(path, { thaw = false } = {}) {
    if (typeof path !== "string" || !path || !this.service.healthy()) return [];
    if (thaw) await this.thawThreads(path);
    await this.service.refresh();
    const listing = this.service.index();
    return this.threadModels(listing.roots.filter(r => this.threadPath(r.id) === path && !this.archived("document", r.id)), listing);
  }

  async thread(id) {
    const root = this.service.docRoot(id, "No document thread has this ID.", "NOT_FOUND");
    await this.service.refresh();
    return (await this.threadModels([this.service.comment(id) || root], this.service.index()))[0];
  }

  async sourceOf(path) {
    if (typeof path !== "string" || !path) throw err("Give the document's path.", "INVALID_ARGUMENT");
    if (archivedNote(path, this.service.app)) throw err("This document is archived; agents do not comment there.", "HIDDEN_PATH");
    const readDoc = async () => {
      const d = this.service.workspace.documents.get(path);
      return d && this.service.validDocument(d) ? { doc: d, raw: await this.service.app.vault.read(d.file) } : null;
    };
    let found = await readDoc();
    if (!found || digest(found.raw) !== found.doc.source.documentHash) { await this.service.workspace.scan(); found = await readDoc(); }
    if (!found) throw err("This document does not exist or is outside the shared workspace.", "NOT_FOUND");
    const hash = digest(found.raw);
    if (hash !== found.doc.source.documentHash) throw err("The document changed while it was read. Try again.", "CONFLICT");
    return { doc: found.doc, raw: found.raw, hash };
  }

  async select({ path, selector } = {}) {
    const { doc, raw, hash } = await this.sourceOf(path), text = normalized(raw), target = selectors().resolveSelector(raw, selector);
    const whole = target.mode === "document";
    return {
      path: doc.source.path, documentHash: hash, mode: target.mode, from: whole ? 0 : target.from, to: whole ? 0 : target.to,
      startLine: whole ? null : lineAt(text, target.from) + 1,
      endLine: whole ? null : lineAt(text, Math.max(target.from, target.to - 1)) + 1,
      quote: whole ? "" : origins().excerpt(text, target.from, target.to), length: whole ? 0 : target.to - target.from,
    };
  }
}


module.exports = { CommentThreads, TOPIC_LINK_FIELDS, err, safe, sameArr };
