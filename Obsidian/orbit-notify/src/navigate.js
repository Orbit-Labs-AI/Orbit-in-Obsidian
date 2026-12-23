"use strict";
const { openPlace, clickMode } = require("../../orbit-core/collab/reveal");
const { PROVIDED_KIND } = require("./providers");
const { t } = require("../../orbit-core/runtime/i18n");
const { whenNamed } = require("../../orbit-core/collab/activity-parts");
const { isNews, CANDIDATES, ERR, basename, fileOf, mdFile, record, reviewUi, safely, isObj, activityRows } = require("./common");

const nav = () => require("../../orbit-collab-core/reminder-targets");
const changeViews = () => require("../../orbit-core/collab/changes");
const boardRoute = kind => (kind === "decision" ? "board.openDecision" : "board.openTask");

class Navigation {
  async routeBoard(route, payload, options = {}) {
    const router = require("../../orbit-core/runtime/router").getRouter(this.app);
    if (router.has(route)) return router.open(route, payload, options);
    const board = this.boardApi(), method = route === "board.openDecision" ? "openDecision" : "openTask";
    if (typeof board?.[method] === "function") {
      return board[method](payload.id, { view: "detail", ...(payload.focusCommentId ? { commentId: payload.focusCommentId } : {}), ...options });
    }
    return undefined;
  }
  sameIdentity(actor, api) { return safely(() => this.active && this.provider() === api && api?.getActor() === actor, false); }
  requireSame(actor, api, msg = ERR.changed) { if (!this.sameIdentity(actor, api)) throw new Error(msg); }
  openMode(event = null) { return clickMode(event, this.device?.openIn || "reuse"); }
  headRow(e) { const rows = activityRows(e); return rows.find(r => r.kind === e.kind && r.reason === e.reason && (r.line || 0) === (e.line || 0)) || rows[0]; }
  nearNote(path) { return t("{page} opened near where it was: that text has changed since.", { page: basename(path || "") || t("The page") }); }
  noted(res, note) { return note ? { ...(isObj(res) ? res : {}), note } : res; }
  async openHistory(path) { await reviewUi().openTrajectory(this.app, path); }
  landed(res, path) {
    if (!isObj(res)) return res;
    const near = typeof res.status === "string" ? res.status === "detached" : !res.exact && !["range", "key", "blockId", "quote"].includes(res.found);
    return near ? this.noted(res, this.nearNote(path)) : res;
  }
  async openConflict(id, { reveal = false, event = null } = {}) {
    const sync = this.syncApi(), item = (await this.conflicts({ fresh: true })).find(e => e.id === id);
    let res = null;
    if (reveal) {
      if (!item) throw new Error("This sync conflict was resolved.");
      if (!this.allowed(item.path)) throw new Error(ERR.page);
      res = await openPlace(this.app, {
        path: item.path, line: Number.isSafeInteger(item.line) ? item.line : undefined, from: item.from, to: item.to, quote: item.quote,
      }, { mode: this.openMode(event) });
    }
    if (item && typeof sync?.openConflict === "function") await sync.openConflict(id);
    else if (!reveal) throw new Error(item ? "Update Orbit Sync to resolve this conflict." : "This sync conflict was resolved.");
    return res;
  }
  async openTarget(actor, id, api) {
    this.requireSame(actor, api, "Identity changed. Open the current reminder inbox instead.");
    if (!id) return this.openInbox();
    if (this.delivery?.inbox(actor).some(r => r.id === id)) return this.openActivity(actor, id, api);
    const { rows } = await this.snapshot(), res = await this.openReminder(actor, id, api);
    if (!isNews(rows.find(r => r.id === id))) this.settleTodo(actor, id);
    else if (this.accountOf(actor)) this.markActivity([id], true, actor);
    return res;
  }
  async openMention(actor, entry, api, event = null) {
    const res = await this.openReminder(actor, entry.id, api, entry.reminder, event);
    this.requireSame(actor, api);
    this.markActivity(activityRows(entry), true, actor);
    return res;
  }
  async openProvided(actor, entry, api, event = null) {
    this.requireSame(actor, api);
    const res = await this.provided.open(entry.id, event);
    this.requireSame(actor, api);
    this.markActivity(activityRows(entry), true, actor);
    return res;
  }
  requirePage(p, api, md = false) {
    if (!p || !(md ? mdFile(this.app, p) : fileOf(this.app, p)) || !this.allowed(p, api)) throw new Error(ERR.page);
    return p;
  }
  editSpan(actor, entry, api) {
    const selected = typeof entry === "string" ? [this.delivery?.inbox(actor).find(r => r.id === entry)] : activityRows(entry);
    const rows = selected.filter(r => r?.kind === "edit" && r.change);
    if (!rows.length) return null;
    const newest = rows.reduce((a, b) => (b.at > a.at ? b : a)), oldest = rows.reduce((a, b) => (b.at < a.at ? b : a));
    const heads = [...new Set([...rows].sort((a, b) => a.at - b.at).map(r => r.change.head).filter(h => typeof h === "string" && h))].slice(-50);
    return {
      path: this.liveRow(newest, api).path,
      change: {
        path: newest.change.path, base: oldest.change.base, head: newest.change.head,
        editor: newest.change.editor, at: newest.change.at, ...(heads.length > 1 ? { heads } : {}),
      },
    };
  }
  async placesRead(api) { if (safely(() => api.moves.ready()) === false) await Promise.resolve(safely(() => api.moves.current())).catch(() => false); }
  async openActivity(actor, entry, api, event = null, { page = false } = {}) {
    this.requireSame(actor, api);
    await this.placesRead(api);
    this.requireSame(actor, api);
    const id = typeof entry === "string" ? entry : this.headRow(entry).id;
    const inbox = new Map((this.delivery?.inbox(actor) || []).map(r => [r.id, r]));
    const row = this.liveRow(inbox.get(id), api);
    if (!row) throw new Error("This notification is no longer in the inbox.");
    const rows = typeof entry === "string" ? [row] : activityRows(entry).map(r => inbox.get(r.id)).filter(Boolean);
    const mode = this.openMode(event), span = row.kind === "edit" && !page ? this.editSpan(actor, { rows }, api) : null;
    const res = row.kind === "release" ? await this.openRelease(row.path, "notes", event)
      : row.kind === "notice" ? null
      : span ? await this.openEditHistory(span, api)
      : await this.goActivity(row, api, mode);
    this.requireSame(actor, api);
    this.markActivity(rows, true, actor);
    return res;
  }
  async thawed(api, kind, id) {
    if (!id || record(api, kind, id)) return;
    if (safely(() => api?.isCold?.(kind, id) === true, false)) try { await api.thaw({ keys: [`${kind}/${id}`] }); } catch {}
  }
  async goActivity(row, api, mode = "reuse") {
    const app = this.app, line = row.line > 0 ? row.line - 1 : undefined, opts = { newLeaf: mode };
    if (row.kind === "comment") { await this.thawed(api, "comment", row.commentId); if (row.topicKind === "decision") await this.thawed(api, "decision", row.topicId); }
    if (row.kind === "decision") await this.thawed(api, "decision", row.decisionId || row.topicId);
    const target = this.target(row, api), gone = Boolean(target.gone), page = p => this.requirePage(p, api);
    if (row.kind === "comment") {
      const details = gone ? undefined : { commentId: row.commentId };
      if (row.topicKind === "task") return this.noted(await this.openTask(row.topicId, details), gone && t("That comment was deleted; the task opened instead."));
      if (row.topicKind === "decision") {
        if (this.gone(api, "decision", row.topicId, !record(api, "decision", row.topicId), "")) throw new Error("This decision was deleted.");
        return this.noted(await this.openDecision(row.topicId, details), gone && t("That comment was deleted; the decision opened instead."));
      }
      const p = this.topicPath(row, api);
      if (gone) return this.noted(await openPlace(app, { path: page(p), line }, { mode }), t("That comment was deleted; the page opened where it was."));
      return this.landed(await nav().revealThread(app, { topicId: row.topicId, commentId: row.commentId, comments: api.comments, path: p && this.allowed(p, api) ? p : "", line }, opts), p);
    }
    if (row.kind === "decision") { if (gone) throw new Error("This decision was deleted."); return this.openPlaceRecord("decision", row.decisionId || row.topicId, api, opts); }
    if (row.kind === "message") return this.openNotice(row, api, opts);
    if (row.kind === "agent") {
      return row.paths?.length ? nav().revealPage(app, page(row.paths[0]), opts)
        : row.decisions?.length ? this.openPlaceRecord("decision", row.decisions[0], api, opts)
        : row.tasks?.length ? this.openPlaceRecord("task", row.tasks[0], api, opts) : null;
    }
    if (target.kind === "task") return this.openPlaceRecord("task", target.id, api, opts);
    if (row.kind === "assignment") return nav().revealPage(app, page(row.path), opts);
    const p = page(row.path);
    if (row.kind === "summary") return openPlace(app, { path: p }, { mode });
    let reopen = mode;
    if (row.kind === "edit" && isObj(row.change)) {
      let flashed = false;
      try { flashed = await changeViews().revealChange(app, row.change, { line, path: p, newLeaf: mode, git: await this.gitReader().catch(() => null) }); } catch {}
      if (flashed) return null;
      reopen = "reuse";
    }
    const text = await app.vault.cachedRead(fileOf(app, p)), at = await this.lineTarget(row, text, api);
    return at ? this.landed(await openPlace(app, at, { mode: reopen }), p) : this.noted(await openPlace(app, { path: p, line }, { mode: reopen }), this.nearNote(p));
  }
  async openNotice(row, api, opts) {
    const board = this.boardApi(), item = this.noticeOf(row);
    if (!item) throw new Error("This notice was withdrawn or has expired.");
    if (typeof board?.openNotices === "function") return board.openNotices(item.record.id);
    const p = this.livePath(item.record.paths?.[0], api, { since: Date.parse(item.record.at) });
    return p && this.allowed(p, api) && fileOf(this.app, p) ? nav().revealPage(this.app, p, opts) : null;
  }
  async openEditHistory({ path, change }, api) { return changeViews().openChanges(this.app, this.requirePage(path, api), { change }); }
  async openTopic(actor, id, target, api, event = null) {
    this.requireSame(actor, api);
    if (target.kind === "task") await this.openTask(target.id);
    else if (target.kind === "decision") await this.openDecision(target.id);
    else if (target.kind === "page") await this.openPath(target.path, target.line || 0, api, event);
    if (id && this.activity(actor).some(r => r.id === id && !r.read)) this.markActivity([id], true, actor);
  }
  async openPath(path, line, api, event = null) {
    return openPlace(this.app, { path: this.requirePage(path, api, true), ...(line > 0 ? { line: line - 1 } : {}) }, { mode: this.openMode(event) });
  }
  async openPlaceRecord(kind, id, api, opts) {
    const r = await this.routeBoard(boardRoute(kind), { id }, opts);
    if (r !== undefined) return r;
    if (kind === "decision") return nav().openDecisionPlace(this.app, id, { get: (k, key) => record(api, k, key) }, opts);
    const tk = record(api, "task", id);
    return tk ? nav().openTaskPlace(this.app, tk, opts) : this.openTask(id);
  }
  async openRecord(kind, id, options = {}) {
    const payload = {
      id,
      ...(options?.ballot ? { ballot: true } : {}),
      ...(options?.discussion ? { discussion: true } : {}),
      ...(options?.commentId ? { focusCommentId: options.commentId } : {}),
    };
    const routed = await this.routeBoard(boardRoute(kind), payload, options);
    if (routed !== undefined) return routed;
    const api = this.provider();
    if (kind === "decision") {
      const decs = this.decisionsApi();
      if (typeof decs?.openDecision === "function") return decs.openDecision(id, options);
    }
    const rec = record(api, kind, id), source = options?.sourcePath || (kind === "decision" ? rec?.values?.document : rec?.source?.path) || "";
    const line = kind === "task" && Number.isSafeInteger(rec?.source?.line) ? rec.source.line : undefined;
    if (source && fileOf(this.app, source) && this.allowed(source, api)) {
      return openPlace(this.app, { path: source, ...(line !== undefined ? { line } : {}) }, { mode: this.openMode(options?.event || null) });
    }
    throw new Error(kind === "decision" ? "Enable Orbit Decisions to open this decision." : "Enable Orbit Board to open this task.");
  }
  openDecision(id, options = {}) { return this.openRecord("decision", id, options); }
  openTask(id, options = {}) { return this.openRecord("task", id, options); }
  async openReminder(actor, id, api, shown = null, event = null) {
    this.requireSame(actor, api, "Identity changed. Open the current reminder inbox instead.");
    if (!id) return this.openInbox();
    const cur = await this.snapshot().catch(() => null);
    if (cur && (cur.api !== api || cur.actor !== actor)) throw new Error("Reminder changed or was acknowledged; refresh the inbox.");
    const row = cur?.rows.find(i => i.id === id) || (shown?.id === id && (shown.ended || shown.archivedAt || isNews(shown)) ? shown : null) || this.snapshotRow(id);
    if (!row) throw new Error("Reminder changed or was acknowledged; refresh the inbox.");
    if (row.kind === PROVIDED_KIND) return this.provided.open(row.id, event);
    const mode = this.openMode(event);
    if (row.kind === "sync") return this.openConflict(row.targetId, { reveal: true, event });
    if (row.kind === "release") return this.openRelease(row.targetId, "notes", event);
    if (row.kind === "decision" || (row.kind === "task" && !CANDIDATES.has(row.category) && row.category !== "document-review")) {
      const routed = await this.routeBoard(
        boardRoute(row.kind),
        { id: row.targetId, ...(row.commentId ? { focusCommentId: row.commentId } : {}) },
        { newLeaf: mode },
      );
      if (routed !== undefined) return routed;
    }
    if (row.kind === "page") await this.placesRead(api);
    const resolved = row.kind === "page" ? this.livePath(row.origin || row.targetId, api, whenNamed(row)) : "";
    const p = row.kind === "page" ? resolved : CANDIDATES.has(row.category) || row.category === "document-review" ? record(api, "task", row.targetId)?.source?.path : "";
    if ((p || row.kind === "page") && !this.allowed(p, api)) throw new Error(ERR.page);
    if (CANDIDATES.has(row.category) && !p) throw new Error("This mention is no longer available.");
    if (row.kind === "document") await this.thawed(api, "comment", row.commentId || row.targetId);
    const targetRow = row.kind === "page" && resolved && resolved !== row.targetId ? { ...row, targetId: resolved, sourcePath: resolved } : row;
    const res = await nav().openReminderTarget(this.app, targetRow, { get: (k, key) => api.get(k, key), comments: api.comments, moves: api?.moves }, { newLeaf: mode });
    return row.kind === "document" ? this.landed(res, row.sourcePath || p) : res;
  }
}

module.exports = { Navigation };
