"use strict";
const { openPlace, clickMode } = require("../../orbit-collab-core/reveal");
const { PROVIDED_KIND } = require("./providers");
const { t } = require("../../orbit-core/runtime/i18n");
const { isNews, CANDIDATES, basename, record, reviewUi, safely, isObj } = require("./common");

const SHARED_KEY = Symbol.for("orbit.shared.v1");
const navigation = () => require("../../orbit-collab-core/reminder-targets");
const changeViews = () => require("../../orbit-collab-core/changes");

class Navigation {
  async routeBoard(route, payload, options = {}) {
    const router = this.app?.[SHARED_KEY]?.router;
    if (router?.has?.(route)) {
      const handled = await router.open(route, payload, options);
      if (handled !== false) return handled;
    }
    const board = this.boardApi(), method = route === "board.openDecision" ? "openDecision" : "openTask";
    if (typeof board?.[method] === "function") {
      return board[method](payload.id, { view: "detail", ...(payload.focusCommentId ? { commentId: payload.focusCommentId } : {}), ...options });
    }
    return undefined;
  }

  sameIdentity(actor, api) { return safely(() => this.active && this.provider() === api && api?.getActor() === actor, false); }
  openMode(event = null) { return clickMode(event, this.device?.openIn || "reuse"); }
  headRow(entry) { const rows = entry.rows || [entry]; return rows.find(r => r.kind === entry.kind && r.reason === entry.reason && (r.line || 0) === (entry.line || 0)) || rows[0]; }
  nearNote(path) { return t("{page} opened near where it was: that text has changed since.", { page: basename(path || "") || t("The page") }); }
  noted(result, note) { return note ? { ...(isObj(result) ? result : {}), note } : result; }
  async openHistory(path) { await reviewUi().openTrajectory(this.app, path); }

  landed(result, path) {
    if (!isObj(result)) return result;
    const near = typeof result.status === "string" ? result.status === "detached" : !result.exact && !["range", "key", "blockId", "quote"].includes(result.found);
    return near ? this.noted(result, this.nearNote(path)) : result;
  }

  async openConflict(id, { reveal = false, event = null } = {}) {
    const sync = this.syncApi(), item = (await this.conflicts({ fresh: true })).find(e => e.id === id);
    let result = null;
    if (reveal) {
      if (!item) throw new Error("This sync conflict was resolved.");
      if (!this.allowed(item.path)) throw new Error("This page is no longer available.");
      result = await openPlace(this.app, { path: item.path, line: Number.isSafeInteger(item.line) ? item.line : undefined, from: item.from, to: item.to, quote: item.quote }, { mode: this.openMode(event) });
    }
    if (item && typeof sync?.openConflict === "function") await sync.openConflict(id);
    else if (!reveal) throw new Error(item ? "Update Orbit Sync to resolve this conflict." : "This sync conflict was resolved.");
    return result;
  }

  async openTarget(actor, id, api) {
    if (!this.sameIdentity(actor, api)) throw new Error("Identity changed. Open the current reminder inbox instead.");
    if (!id) return this.openInbox();
    if (this.delivery?.inbox(actor).some(r => r.id === id)) return this.openActivity(actor, id, api);
    const { rows } = await this.snapshot(), result = await this.openReminder(actor, id, api);
    if (isNews(rows.find(r => r.id === id))) this.markActivity([id], true); else this.markTodos([id], true, { quiet: true });
    return result;
  }

  async openMention(actor, entry, api, event = null) {
    const result = await this.openReminder(actor, entry.id, api, entry.reminder, event);
    if (!this.sameIdentity(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    this.markActivity([entry.id], true);
    return result;
  }

  async openProvided(actor, entry, api, event = null) {
    if (!this.sameIdentity(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    const result = await this.provided.open(entry.id, event);
    if (!this.sameIdentity(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    this.markActivity([entry.id], true);
    return result;
  }

  editSpan(actor, entry, api) {
    const inbox = new Map((this.delivery?.inbox(actor) || []).map(r => [r.id, r]));
    const rows = (typeof entry === "string" ? [entry] : (entry.rows || [entry]).map(r => r.id)).map(id => inbox.get(id)).filter(r => r?.kind === "edit" && r.change);
    if (!rows.length) return null;
    const newest = rows.reduce((a, b) => (b.at > a.at ? b : a)), oldest = rows.reduce((a, b) => (b.at < a.at ? b : a));
    const heads = [...new Set([...rows].sort((a, b) => a.at - b.at).map(r => r.change.head).filter(h => typeof h === "string" && h))].slice(-50);
    return {
      path: this.liveRow(newest, api).path,
      change: { path: newest.change.path, base: oldest.change.base, head: newest.change.head, editor: newest.change.editor, at: newest.change.at, ...(heads.length > 1 ? { heads } : {}) },
    };
  }

  async openActivity(actor, entry, api, event = null, { page = false } = {}) {
    if (!this.sameIdentity(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    const id = typeof entry === "string" ? entry : this.headRow(entry).id;
    const ids = typeof entry === "string" ? [entry] : (entry.rows || [entry]).map(r => r.id);
    const row = this.liveRow(this.delivery?.inbox(actor).find(i => i.id === id), api);
    if (!row) throw new Error("This notification is no longer in the inbox.");
    const mode = this.openMode(event), span = row.kind === "edit" && !page ? this.editSpan(actor, entry, api) : null;
    const result = row.kind === "release" ? await this.openRelease(row.path, "notes", event)
      : row.kind === "notice" ? null
      : span ? await this.openEditHistory(span, api)
      : await this.goActivity(row, api, mode);
    if (!this.sameIdentity(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    this.markActivity(ids, true);
    return result;
  }

  async thawed(api, kind, id) {
    if (!id || record(api, kind, id)) return;
    if (safely(() => api?.isCold?.(kind, id) === true, false)) try { await api.thaw({ keys: [`${kind}/${id}`] }); } catch {}
  }

  async goActivity(row, api, mode = "reuse") {
    const nav = navigation(), app = this.app, line = row.line > 0 ? row.line - 1 : undefined, options = { newLeaf: mode };
    if (row.kind === "comment") { await this.thawed(api, "comment", row.commentId); if (row.topicKind === "decision") await this.thawed(api, "decision", row.topicId); }
    if (row.kind === "decision") await this.thawed(api, "decision", row.decisionId || row.topicId);
    const gone = Boolean(this.target(row, api).gone);
    const page = path => { if (!path || !this.allowed(path, api) || !app.vault.getAbstractFileByPath(path)) throw new Error("This page is no longer available."); return path; };
    if (row.kind === "comment") {
      const details = gone ? undefined : { commentId: row.commentId };
      if (row.topicKind === "task") return this.noted(await this.openTask(row.topicId, details), gone && t("That comment was deleted; the task opened instead."));
      if (row.topicKind === "decision") {
        if (this.gone(api, "decision", row.topicId, !record(api, "decision", row.topicId), "")) throw new Error("This decision was deleted.");
        return this.noted(await this.openDecision(row.topicId, details), gone && t("That comment was deleted; the decision opened instead."));
      }
      const path = this.topicPath(row, api);
      if (gone) return this.noted(await openPlace(app, { path: page(path), line }, { mode }), t("That comment was deleted; the page opened where it was."));
      return this.landed(await nav.revealThread(app, { topicId: row.topicId, commentId: row.commentId, comments: api.comments, path: path && this.allowed(path, api) ? path : "", line }, options), path);
    }
    if (row.kind === "decision") { if (gone) throw new Error("This decision was deleted."); return this.openDecisionPlace(row.decisionId || row.topicId, api, options); }
    if (row.kind === "message") return this.openNotice(row, api, options);
    if (row.kind === "agent") {
      return row.paths?.length ? nav.revealPage(app, page(row.paths[0]), options)
        : row.decisions?.length ? this.openDecisionPlace(row.decisions[0], api, options)
        : row.tasks?.length ? this.openTaskPlace(row.tasks[0], api, options) : null;
    }
    if (row.kind === "assignment" && row.topicKind === "task") return this.openTaskPlace(row.topicId, api, options);
    if (row.kind === "assignment") return nav.revealPage(app, page(row.path), options);
    const path = page(row.path);
    if (row.kind === "summary") return openPlace(app, { path }, { mode });
    let reopen = mode;
    if (row.kind === "edit" && isObj(row.change)) {
      let flashed = false;
      try { flashed = await changeViews().revealChange(app, row.change, { line, path, newLeaf: mode, git: await this.gitReader().catch(() => null) }); } catch {}
      if (flashed) return null;
      reopen = "reuse";
    }
    const text = await app.vault.cachedRead(app.vault.getAbstractFileByPath(path)), at = await this.lineTarget(row, text, api);
    return at ? this.landed(await openPlace(app, at, { mode: reopen }), path) : this.noted(await openPlace(app, { path, line }, { mode: reopen }), this.nearNote(path));
  }

  async openNotice(row, api, options) {
    const board = this.boardApi(), item = this.noticeOf(row);
    if (!item) throw new Error("This notice was withdrawn or has expired.");
    if (typeof board?.openNotices === "function") return board.openNotices(item.record.id);
    const path = this.livePath(item.record.paths?.[0], api);
    return path && this.allowed(path, api) && this.app.vault.getAbstractFileByPath(path) ? navigation().revealPage(this.app, path, options) : null;
  }

  async openEditHistory({ path, change }, api) {
    if (!path || !this.allowed(path, api) || !this.app.vault.getAbstractFileByPath(path)) throw new Error("This page is no longer available.");
    return changeViews().openChanges(this.app, path, { change });
  }

  async openTopic(actor, id, target, api, event = null) {
    if (!this.sameIdentity(actor, api)) throw new Error("Identity changed. Refresh before acting on notifications.");
    if (target.kind === "task") await this.openTask(target.id);
    else if (target.kind === "decision") await this.openDecision(target.id);
    else if (target.kind === "page") await this.openPath(target.path, target.line || 0, api, event);
    if (id && this.activity(actor).some(r => r.id === id && !r.read)) this.markActivity([id], true);
  }

  async openPath(path, line, api, event = null) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || file.extension !== "md" || file.path !== path || !this.allowed(path, api)) throw new Error("This page is no longer available.");
    return openPlace(this.app, { path, ...(line > 0 ? { line: line - 1 } : {}) }, { mode: this.openMode(event) });
  }

  async openDecisionPlace(id, api, options) {
    const routed = await this.routeBoard("board.openDecision", { id }, options);
    return routed !== undefined ? routed : navigation().openDecisionPlace(this.app, id, { get: (k, key) => record(api, k, key) }, options);
  }

  async openTaskPlace(id, api, options) {
    const routed = await this.routeBoard("board.openTask", { id }, options);
    if (routed !== undefined) return routed;
    const task = record(api, "task", id);
    return task ? navigation().openTaskPlace(this.app, task, options) : this.openTask(id);
  }

  async openDecision(id, options = {}) {
    const routed = await this.routeBoard("board.openDecision", { id, ...(options?.commentId ? { focusCommentId: options.commentId } : {}) }, options);
    if (routed !== undefined) return routed;
    const api = this.provider(), decisions = this.app.plugins?.plugins?.["orbit-decisions"]?.api;
    if (decisions?.version === 1 && typeof decisions.openDecision === "function") return decisions.openDecision(id, options);
    const source = options?.sourcePath || record(api, "decision", id)?.values?.document || "";
    if (source && this.app.vault.getAbstractFileByPath(source) && this.allowed(source, api)) return openPlace(this.app, { path: source }, { mode: this.openMode(options?.event || null) });
    throw new Error("Enable Orbit Decisions to open this decision.");
  }

  async openTask(id, options = {}) {
    const routed = await this.routeBoard("board.openTask", { id, ...(options?.commentId ? { focusCommentId: options.commentId } : {}) }, options);
    if (routed !== undefined) return routed;
    const api = this.provider(), task = record(api, "task", id), source = options?.sourcePath || task?.source?.path || "";
    const line = Number.isSafeInteger(task?.source?.line) ? task.source.line : undefined;
    if (source && this.app.vault.getAbstractFileByPath(source) && this.allowed(source, api)) return openPlace(this.app, { path: source, ...(line !== undefined ? { line } : {}) }, { mode: this.openMode(options?.event || null) });
    throw new Error("Enable Orbit Board to open this task.");
  }

  async openReminder(actor, id, api, shown = null, event = null) {
    if (!this.sameIdentity(actor, api)) throw new Error("Identity changed. Open the current reminder inbox instead.");
    if (!id) return this.openInbox();
    const current = await this.snapshot().catch(() => null);
    if (current && (current.api !== api || current.actor !== actor)) throw new Error("Reminder changed or was acknowledged; refresh the inbox.");
    const row = current?.rows.find(i => i.id === id) || (shown?.id === id && (shown.ended || shown.archivedAt || isNews(shown)) ? shown : null) || this.snapshotRow(id);
    if (!row) throw new Error("Reminder changed or was acknowledged; refresh the inbox.");
    if (row.kind === PROVIDED_KIND) return this.provided.open(row.id, event);
    const mode = this.openMode(event);
    if (row.kind === "sync") return this.openConflict(row.targetId, { reveal: true, event });
    if (row.kind === "release") return this.openRelease(row.targetId, "notes", event);
    if (row.kind === "decision" || (row.kind === "task" && !CANDIDATES.has(row.category) && row.category !== "document-review")) {
      const routed = await this.routeBoard(row.kind === "decision" ? "board.openDecision" : "board.openTask", { id: row.targetId, ...(row.commentId ? { focusCommentId: row.commentId } : {}) }, { newLeaf: mode });
      if (routed !== undefined) return routed;
    }
    const resolved = row.kind === "page" ? this.livePath(row.targetId, api) : "";
    const path = row.kind === "page" ? resolved : CANDIDATES.has(row.category) || row.category === "document-review" ? record(api, "task", row.targetId)?.source?.path : "";
    if (path !== undefined && path !== "" && !this.allowed(path, api)) throw new Error("This page is no longer available.");
    if (CANDIDATES.has(row.category) && !path) throw new Error("This mention is no longer available.");
    if (row.kind === "document") await this.thawed(api, "comment", row.commentId || row.targetId);
    const targetRow = row.kind === "page" && resolved && resolved !== row.targetId ? { ...row, targetId: resolved, sourcePath: resolved } : row;
    const result = await navigation().openReminderTarget(this.app, targetRow, { get: (k, key) => api.get(k, key), comments: api.comments, moves: api?.moves }, { newLeaf: mode });
    return row.kind === "document" ? this.landed(result, row.sourcePath || path) : result;
  }
}

module.exports = { Navigation };
