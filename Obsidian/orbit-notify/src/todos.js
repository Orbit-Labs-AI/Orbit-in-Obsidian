"use strict";
const { documentLifecycle, deletedDocument, deletedThread, boundDecision, rowId, cluster } = require("../../orbit-collab-core/notifications");
const { notifyRound, mentionText } = require("../../orbit-collab-core/activity");
const { digest, archivedPath, protectedPath } = require("../../orbit-collab-core/markdown");
const { SEEN_MAX, isMention, isNews, isAcceptance, ARCHIVE_KEEP, SNAPSHOT_MAX, HASH, CANDIDATES, record, snapshotOf, shareable, isObj, safely } = require("./common");

const sortedJson = v => (isObj(v) ? JSON.stringify(Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))) : JSON.stringify(v ?? null));
const sinceOf = row => { const t = Date.parse(row?.since || ""); return Number.isFinite(t) ? t : NaN; };
const holds = (time, since) => Number.isSafeInteger(time) && !(time < since);
const subjectKey = row => (row && (row.kind === "task" || row.kind === "decision") && typeof row.targetId === "string" && row.targetId
  ? digest(JSON.stringify([row.kind, row.targetId, row.category || "", ...(isAcceptance(row) ? ["acceptance"] : [])])) : "");
const mentionKeysOf = src => (typeof src?.text === "string" ? src.text.split("\n").slice(0, 50).filter(s => s.includes("@")).map(mentionText) : []);

class Lists {
  arrivals(actor, rows, { record: keep = true } = {}) {
    const rev = this.markRevision || 0, bucket = this.delivery?.state?.actors?.[actor], memo = this.arrivalsMemo;
    if (memo && memo.actor === actor && memo.rows === rows && memo.epoch === this.epoch && memo.rev === rev && memo.bucket === bucket && (memo.recorded || !keep)) return memo.times;
    const seen = this.device.seen || {}, added = {}, times = new Map(), now = Date.now();
    let hasNew = false;
    for (const row of rows) {
      let at = seen[row.id];
      if (!Number.isSafeInteger(at)) {
        const receipt = this.delivery?.receipt(actor, row.id)?.at;
        at = Number.isSafeInteger(receipt) && receipt <= now ? receipt : now;
        added[row.id] = at;
        hasNew = true;
      }
      times.set(row.id, at);
    }
    if (keep && hasNew) {
      this.timesMemo = null;
      this.saveDevice({ seen: Object.fromEntries(Object.entries({ ...seen, ...added }).sort((a, b) => a[1] - b[1]).slice(-SEEN_MAX)) }, { quiet: true });
    }
    this.arrivalsMemo = { actor, rows, epoch: this.epoch, rev: this.markRevision || 0, bucket, recorded: keep || !hasNew, times };
    return times;
  }

  activityRead(row, store = this.store()) {
    if (this.deletedSubject(row)) return true;
    const mark = store.get(`r:${row.id}`);
    if (mark === 1 || mark === 0) return mark === 1;
    const before = store.get("feed:readBefore");
    return (Number.isSafeInteger(before) && row.at <= before) || row.read === true;
  }

  deletedSubject(row, api = this.provider()) {
    const lifecycle = documentLifecycle(this.app);
    if (!lifecycle || !row || ["notice", "release", "summary", "task", "message"].includes(row.kind) || row.reason === "assigned-task") return null;
    return safely(() => {
      if (row.kind === "decision" || row.topicKind === "decision") {
        const dec = record(api, "decision", row.kind === "decision" ? row.topicId || row.decisionId : row.topicId);
        return dec && !dec.archived ? boundDecision(this.app, dec, lifecycle) : null;
      }
      if (row.kind === "comment" && row.topicKind === "task") return null;
      if (row.kind === "comment" && row.topicKind === "document" && row.topicId) {
        const thread = deletedThread(this.app, row.topicId, lifecycle);
        if (thread) return thread;
      }
      const path = row.kind === "agent" && row.paths?.length ? row.paths[0] : row.origin || row.path;
      return typeof path === "string" && path ? deletedDocument(this.app, path, lifecycle) : null;
    });
  }

  activity(actor) {
    const store = this.store(actor), api = this.provider(), bucket = this.delivery?.state.actors[actor], rev = this.markRevision || 0, memo = this.activityMemo;
    if (memo && memo.actor === actor && memo.bucket === bucket && memo.store === store && memo.api === api && memo.epoch === this.epoch && memo.rev === rev) return memo.rows;
    const now = Date.now();
    const rows = (this.delivery?.inbox(actor) || []).filter(r => this.noticeShown(r, now, actor)).map(r => ({ ...this.liveRow(r, api), read: this.activityRead(r, store) }));
    this.activityMemo = { actor, bucket, store, api, epoch: this.epoch, rev, rows };
    return rows;
  }

  activityEntries(actor, api, reminders, { record: keep = true } = {}) {
    const state = this.delivery?.state || {}, bucket = state.actors?.[actor], store = this.store(actor), rev = this.markRevision || 0;
    const foldMinutes = state.foldMinutes || 30, threadMinutes = state.threadFoldMinutes || 5, feedKey = `${this.feed?.status?.actor || ""}:${this.feed?.status?.state || ""}`;
    const memo = this.activityEntriesMemo;
    if (memo && memo.actor === actor && memo.api === api && memo.reminders === reminders && memo.bucket === bucket && memo.store === store
      && memo.epoch === this.epoch && memo.rev === rev && memo.foldMinutes === foldMinutes && memo.threadMinutes === threadMinutes && memo.feedKey === feedKey && (memo.recorded || !keep)) return memo.entries;
    const rows = this.activity(actor);
    const clustered = memo?.rows === rows && memo.foldMinutes === foldMinutes && memo.threadMinutes === threadMinutes
      ? memo.clustered : cluster(rows, { foldMinutes, threadMinutes }).map(e => ({ ...e, read: e.rows.every(r => r.read) }));
    const extra = [...this.mentionEntries(actor, api, reminders, rows, { record: keep }), ...this.providedEntries(actor, this.providedActivityOf?.get(reminders), store, { record: keep })];
    const entries = extra.length ? [...clustered, ...extra].sort((a, b) => b.at - a.at || String(a.id).localeCompare(String(b.id))) : clustered;
    this.activityEntriesMemo = { actor, api, reminders, bucket, store, epoch: this.epoch, rev: this.markRevision || 0, foldMinutes, threadMinutes, feedKey, rows, clustered, recorded: keep || !extra.length, entries };
    return entries;
  }

  providedEntries(actor, list, store, { record: keep = true } = {}) {
    if (!list?.length) return [];
    const untimed = list.filter(r => !r.at), times = untimed.length ? this.arrivals(actor, untimed, { record: keep }) : null;
    return list.map(row => {
      const item = { ...row, group: `provided:${row.id}`, at: row.at || times?.get(row.id) || Date.now(), count: 1, senders: row.sender ? [row.sender] : [] };
      item.read = this.activityRead(item, store);
      return { ...item, rows: [item] };
    });
  }

  mentionEntries(actor, api, reminders, rows, { record: keep = true } = {}) {
    const list = (reminders || []).filter(r => isNews(r) && !r.acknowledged);
    if (!list.length) return [];
    const comments = new Set(), lines = new Set(), ids = new Set(), pathHit = new Set(), store = this.store(actor);
    for (const row of rows) {
      if (row.kind === "comment" && row.commentId) comments.add(row.commentId);
      if (row.kind !== "mention") continue;
      ids.add(row.id);
      for (const p of new Set([row.path, row.origin])) if (p) { pathHit.add(p); if (row.line > 0) lines.add(`${p}\u0000${row.line}`); }
    }
    const covered = row => {
      if (row.commentId) return comments.has(row.commentId);
      const src = record(api, "task", row.targetId)?.source;
      if (!src?.path || !pathHit.has(src.path)) return false;
      const first = Number.isSafeInteger(src.line) ? src.line : -1, end = Number.isSafeInteger(src.endLine) ? Math.min(src.endLine, first + 50) : first;
      for (let line = first; line >= 0 && line <= end; line++) if (lines.has(`${src.path}\u0000${line + 1}`)) return true;
      for (const key of mentionKeysOf(src)) for (let k = 0; k < 5; k++) if (ids.has(rowId(actor, "mention", src.path, key, k))) return true;
      return false;
    };
    const st = this.feed?.status, healthy = (Boolean(this.feed) && (st?.actor !== actor || st?.state === "idle")) || this.feed?.healthy?.(actor) === true;
    const announced = row => {
      if (row.category === "comment-mention" || (!row.category && row.commentId)) return healthy;
      const path = row.sourcePath || record(api, "task", row.targetId)?.source?.path || "";
      return this.analyzed(path) && (healthy || safely(() => Boolean(path) && this.feed?.held?.(actor, path) === true, false));
    };
    const shown = list.filter(row => !isMention(row) || (!covered(row) && !announced(row)));
    const times = this.arrivals(actor, shown, { record: keep }), before = store.get("feed:readBefore");
    return shown.map(row => {
      const comment = row.commentId ? record(api, "comment", row.commentId) : null, written = Date.parse(comment?.history?.[0]?.at || "");
      const at = Number.isFinite(written) ? written : times.get(row.id), mark = store.get(`r:${row.id}`);
      const read = mark === 1 || mark === 0 ? mark === 1 : this.todoRead(row.id) || this.archivedAt(row, store) !== undefined || this.delivery?.receipt(actor, row.id)?.status === "baseline" || (Number.isSafeInteger(before) && at <= before);
      const isComment = row.category === "comment-mention" || Boolean(row.commentId), news = !isMention(row);
      const item = {
        id: row.id, group: `reminder:${row.id}`, kind: news ? row.kind : isComment ? "comment" : "mention",
        reason: news ? row.category : isComment ? "comment-mention" : row.category === "decision-request-candidate" ? "decision-request" : "mention",
        category: row.category || "comment-mention", at, count: 1, read, reminder: row,
        ...(row.sender ? { sender: row.sender, senders: [row.sender] } : { senders: [] }),
      };
      return { ...item, rows: [item] };
    });
  }

  mentionTimes(ids) {
    const times = new Map();
    safely(() => {
      const api = this.provider(), actor = api?.getActor?.();
      if (!actor || !Array.isArray(ids) || !ids.length) return;
      const memo = this.timesMemo?.actor === actor && this.timesMemo.api === api
        ? this.timesMemo : (this.timesMemo = { actor, api, values: new Map(), index: this.mentionRows(actor) });
      const { index, values } = memo, pages = new Map(), sources = new Map();
      const newest = (a, b) => (Number.isFinite(a) && a >= (b || 0) ? a : b);
      const paths = p => [p, ...(index.origins.get(p) || [])];
      const wanted = [...new Set(ids)].filter(id => typeof id === "string" && id && !values.has(id));
      for (const id of wanted) { const src = record(api, "task", id)?.source; if (src?.path) sources.set(id, src); }
      const resent = (path, cur) => {
        if (pages.has(path)) return pages.get(path);
        const allPaths = paths(path), cap = Math.max(0, ...allPaths.map(p => index.pageMax.get(p) || 0));
        if (!cap || cap <= (cur || 0)) return undefined;
        const file = this.app.vault.getAbstractFileByPath(path), round = file ? notifyRound(this.app.metadataCache.getFileCache(file)?.frontmatter) : 0;
        let at;
        if (round > 0) {
          const texts = new Set([...sources.values()].filter(s => s.path === path).flatMap(mentionKeysOf));
          for (let r = round; r > 0 && r > round - 10 && !(at >= cap); r--) {
            for (const p of allPaths) if ((index.pageMax.get(p) || 0) > (at || 0)) for (const key of texts) for (let k = 0; k < 5; k++) at = newest(index.ids.get(rowId(actor, "mention", p, key, k, r)), at);
          }
        }
        pages.set(path, at);
        return at;
      };
      for (const id of wanted) {
        const src = sources.get(id);
        let at;
        if (src) {
          const allPaths = paths(src.path), cap = Math.max(0, ...allPaths.map(p => index.pageMax.get(p) || 0));
          if (cap > 0) {
            const first = Number.isSafeInteger(src.line) ? src.line : -1, end = Number.isSafeInteger(src.endLine) ? Math.min(src.endLine, first + 50) : first;
            for (const p of allPaths) {
              if (!index.pageMax.has(p)) continue;
              for (let line = first; line >= 0 && line <= end; line++) at = newest(index.lines.get(`${p}\u0000${line + 1}`), at);
              if ((index.pageMax.get(p) || 0) > (at || 0)) for (const key of mentionKeysOf(src)) for (let k = 0; k < 5; k++) at = newest(index.ids.get(rowId(actor, "mention", p, key, k)), at);
            }
            if (cap > (at || 0)) at = newest(resent(src.path, at), at);
          }
        }
        if (!Number.isFinite(at)) {
          const rem = this.reminderIds?.actor === actor ? this.reminderIds.map.get(id) : null;
          const seen = rem ? this.device.seen?.[rem] : undefined, rc = rem ? this.delivery?.receipt(actor, rem)?.at : undefined;
          at = Number.isSafeInteger(seen) ? seen : Number.isSafeInteger(rc) ? rc : undefined;
        }
        values.set(id, Number.isFinite(at) ? at : null);
      }
      for (const id of ids) { const at = values.get(id); if (Number.isFinite(at)) times.set(id, at); }
    });
    return times;
  }

  mentionRows(actor) {
    const ids = new Map(), lines = new Map(), origins = new Map(), pageMax = new Map();
    const newer = (map, key, at) => { if (!(map.get(key) >= at)) map.set(key, at); };
    for (const row of this.activity(actor)) {
      if (row.kind !== "mention" || !Number.isFinite(row.at)) continue;
      newer(ids, row.id, row.at);
      for (const p of new Set([row.path, row.origin])) if (p) { newer(pageMax, p, row.at); if (row.line > 0) newer(lines, `${p}\u0000${row.line}`, row.at); }
      if (row.origin && row.origin !== row.path) (origins.get(row.path) || origins.set(row.path, new Set()).get(row.path)).add(row.origin);
    }
    return { ids, lines, origins, pageMax };
  }

  livePath(path, api) {
    if (typeof path !== "string" || !path || this.app.vault.getAbstractFileByPath(path)) return path;
    return safely(() => {
      const found = api?.moves?.version === 1 && typeof api.moves.resolve === "function" ? api.moves.resolve(path) : null;
      return typeof found === "string" && found && this.app.vault.getAbstractFileByPath(found) ? found : path;
    }, path);
  }

  liveRow(row, api) {
    if (!row || ["notice", "release", "message"].includes(row.kind)) return row;
    const path = this.livePath(row.path, api), paths = Array.isArray(row.paths) ? row.paths.map(p => this.livePath(p, api)) : row.paths;
    if (path === row.path && (!Array.isArray(paths) || paths.every((p, i) => p === row.paths[i]))) return row;
    const next = { ...row, origin: row.origin || row.path, path, ...(Array.isArray(paths) ? { paths } : {}) };
    for (const pre of ["doc:", "thread:document:"]) if (path !== row.path && String(row.group).startsWith(`${pre}${row.path}:`)) next.group = `${pre}${path}${row.group.slice(pre.length + row.path.length)}`;
    if (row.kind === "agent" && Array.isArray(paths) && row.group === `agent:page:${row.paths[0]}`) next.group = `agent:page:${paths[0]}`;
    return next;
  }

  markActivity(ids, read, actor = this.account?.login || this.provider?.()?.getActor?.()) {
    const store = this.store(actor), values = {}, target = read ? 1 : 0;
    for (const id of ids) if (HASH.test(id) && store.get(`r:${id}`) !== target) values[`r:${id}`] = target;
    if (Object.keys(values).length) store.setMany(values);
    if (ids.length) this.changed();
  }

  noteSince(rows) {
    this.todoSince = new Map((rows || []).map(r => [r.id, sinceOf(r)]).filter(([id, t]) => Number.isFinite(t) && HASH.test(id)));
  }

  todoRead(id, actor = this.account?.login) {
    const store = this.store(actor), key = `t:${id}`;
    if (store.get(key) !== 1) return false;
    const since = this.todoSince?.get(id);
    return !(Number.isFinite(since) && typeof store.stamp === "function" && store.stamp(key) < since);
  }

  markTodos(ids, read, options = {}) {
    const actor = options.actor || this.account?.login || this.provider?.()?.getActor?.(), store = this.store(actor), values = {}, renewed = [];
    for (const id of ids) {
      if (!HASH.test(id) || this.todoRead(id, actor) === read) continue;
      values[`t:${id}`] = read ? 1 : null;
      if (read && store.get(`t:${id}`) === 1) renewed.push(id);
    }
    if (renewed.length) store.setMany(Object.fromEntries(renewed.map(id => [`t:${id}`, null])));
    if (Object.keys(values).length) {
      const now = Date.now(), starts = ids.map(id => this.todoSince?.get(id)).filter(Number.isFinite), at = starts.length ? Math.max(now, ...starts) : undefined;
      if (read && at !== undefined && at > now) store.setMany(values, at);
      else store.setMany(values);
    }
    if (!options.quiet && (Object.keys(values).length || ids.length)) this.changed();
  }

  async markAllTodosRead() {
    const { api, rows, actor } = await this.snapshot();
    const ids = this.todoList(rows, api, actor, Date.now(), { record: false }).open.filter(r => !this.todoRead(r.id, actor)).map(r => r.id);
    if (ids.length) this.markTodos(ids, true, { actor });
  }

  archiveTodos(ids, rows = [], actor = this.account?.login || this.provider?.()?.getActor?.()) {
    const store = this.store(actor), now = Date.now(), values = {}, byId = new Map(rows.map(r => [r.id, r]));
    for (const id of ids) {
      if (!HASH.test(id)) continue;
      const row = byId.get(id) || this.snapshotRow(id, store), found = sinceOf(row), since = Number.isFinite(found) ? found : this.todoSince?.get(id) ?? NaN;
      const at = Number.isFinite(since) && since > now ? since : now, subject = subjectKey(row);
      if (!holds(store.get(`a:${id}`), since)) values[`a:${id}`] = at;
      if (subject && !holds(store.get(`as:${subject}`), since)) values[`as:${subject}`] = at;
    }
    this.markTodos(ids, true, { quiet: true, actor });
    if (Object.keys(values).length) store.setMany(values);
    this.changed();
  }

  restoreTodo(id, fallbackRow = null, actor = this.account?.login || this.provider?.()?.getActor?.()) {
    const store = this.store(actor), row = fallbackRow || this.snapshotRow(id, store), subject = subjectKey(row), values = {};
    if (store.get(`a:${id}`) !== undefined) values[`a:${id}`] = null;
    if (subject && store.get(`as:${subject}`) !== undefined) values[`as:${subject}`] = null;
    if (row?.kind === "page") {
      const api = this.provider?.();
      for (const oldId of this.priorPageIds(row, actor || api?.getActor?.() || "", api)) if (store.get(`a:${oldId}`) !== undefined) values[`a:${oldId}`] = null;
    }
    if (Object.keys(values).length) store.setMany(values);
    this.changed();
  }

  pageTarget(path, api) { const live = this.livePath(path, api); return typeof live === "string" && live && !archivedPath(live, this.app) && !protectedPath(live) ? live : ""; }

  priorPageIds(row, actor, api) {
    if (!row || row.kind !== "page" || !actor || typeof row.targetId !== "string" || !row.targetId) return [];
    const tag = row.category === "page-revise" ? "page-changes" : row.category === "page-rereview" ? "page-revised" : "page";
    const history = safely(() => api?.moves?.history?.(row.targetId) || [], []), round = row.round > 1 || tag !== "page" ? [row.round || 1] : [];
    const seen = new Set(), out = [];
    for (const move of Array.isArray(history) ? history : []) {
      const from = move?.from;
      if (typeof from !== "string" || !from || from === row.targetId || seen.has(from)) continue;
      seen.add(from);
      out.push(digest(JSON.stringify([actor, tag, from, ...round])));
    }
    return out;
  }

  archivedAt(row, store = this.store(), { api = null, actor = "" } = {}) {
    const since = sinceOf(row), own = store.get(`a:${row.id}`);
    if (holds(own, since)) return own;
    const subject = subjectKey(row), shared = subject ? store.get(`as:${subject}`) : undefined;
    if (holds(shared, since)) return shared;
    if (row?.kind === "page") {
      const resolvedApi = api || this.provider?.(), who = actor || this.account?.login || resolvedApi?.getActor?.() || "";
      for (const oldId of this.priorPageIds(row, who, resolvedApi)) { const prev = store.get(`a:${oldId}`); if (holds(prev, since)) return prev; }
    }
    return undefined;
  }

  snapshotRow(id, store = this.store()) {
    const value = store.get(`s:${id}`);
    return isObj(value) ? snapshotOf(id, { ...value, title: this.device.titles[id] || value.title || "", at: store.stamp(`s:${id}`) || Date.now() }) : null;
  }

  todoList(rows, api, actor, now = Date.now(), { record: keep = true } = {}) {
    const store = this.store(actor), rev = this.markRevision || 0, memo = this.todoListMemo;
    if (memo && memo.rows === rows && memo.api === api && memo.actor === actor && memo.store === store
      && memo.epoch === this.epoch && memo.rev === rev && Math.abs(now - memo.now) < 30000 && (memo.recorded || !keep)) return memo.result;
    const listed = this.todos(rows), acknowledged = rows.filter(r => r.acknowledged && !isNews(r));
    this.noteSince(listed);
    const subject = r => `${r.kind}:${r.kind === "page" ? this.pageTarget(r.targetId, api) || r.targetId : r.targetId}`;
    const subjects = new Set([...listed, ...acknowledged].map(subject)), ids = new Set([...listed, ...acknowledged].map(r => r.id));
    const titles = { ...this.device.titles }, writes = {}, open = [], done = [], kept = [];
    let titlesDirty = false;
    const remember = row => {
      if (row.kind === "release") return;
      const next = snapshotOf(row.id, { ...row, at: now });
      if (!next) return;
      const shared = shareable(next), wanted = sortedJson(shared), key = `s:${row.id}`;
      if (sortedJson(store.get(key)) === wanted) { if (keep) store.touch(key); }
      else if (sortedJson(store.own?.get?.(key)?.value) !== wanted) writes[key] = shared;
      if (next.title && titles[row.id] !== next.title) { titles[row.id] = next.title; titlesDirty = true; }
    };
    for (const row of listed) {
      remember(row);
      const archivedAt = this.archivedAt(row, store, { api, actor });
      if (archivedAt !== undefined) {
        if (keep) {
          if (store.get(`a:${row.id}`) === undefined) writes[`a:${row.id}`] = archivedAt; else store.touch(`a:${row.id}`);
          const sk = subjectKey(row);
          if (sk) store.touch(`as:${sk}`);
        }
        done.push({ ...row, archivedAt });
      } else {
        if (keep && row.kind === "page" && store.get(`t:${row.id}`) === undefined
          && this.priorPageIds(row, actor, api).some(oldId => store.get(`t:${oldId}`) === 1 && !(store.stamp(`t:${oldId}`) < sinceOf(row)))) writes[`t:${row.id}`] = 1;
        open.push(row);
      }
    }
    for (const row of acknowledged) {
      remember({ ...row, acknowledged: true });
      const archivedAt = this.archivedAt(row, store, { api, actor }) ?? store.stamp(`s:${row.id}`);
      if (archivedAt && now - archivedAt < ARCHIVE_KEEP) done.push({ ...row, archivedAt });
    }
    for (const [key] of store.entries("s:")) {
      const id = key.slice(2);
      if (ids.has(id) || !HASH.test(id)) continue;
      const item = this.snapshotRow(id, store);
      if (!item) continue;
      const archivedAt = this.archivedAt(item, store, { api, actor }), seen = store.stamp(key);
      const dropSnapshot = () => { writes[key] = null; if (titles[id]) { delete titles[id]; titlesDirty = true; } };
      const drop = () => { dropSnapshot(); if (store.get(`a:${id}`) !== undefined) writes[`a:${id}`] = null; };
      if (now - (archivedAt ?? seen) >= ARCHIVE_KEEP || subjects.has(subject(item)) || item.kind === "release") { drop(); continue; }
      if (item.kind === "page") {
        const rawLive = this.livePath(item.targetId, api);
        if (rawLive && (archivedPath(rawLive, this.app) || protectedPath(rawLive))) { dropSnapshot(); continue; }
      }
      if (isNews(item)) continue;
      const ended = this.endState(item, api, actor);
      if (ended === "held") { kept.push(item); open.push({ ...item, held: this.heldHold(api, item.kind, item.targetId) }); continue; }
      if (ended === "removed") { if (this.deleteConfirmed(item, api)) drop(); continue; }
      const livePage = item.kind === "page" ? this.pageTarget(item.targetId, api) : "";
      const resolvedItem = livePage && livePage !== item.targetId
        ? { ...item, origin: item.origin || item.targetId, targetId: livePage, sourcePath: livePage, title: livePage.split("/").at(-1).replace(/\.md$/i, "") } : item;
      kept.push(item);
      done.push({ ...resolvedItem, archivedAt: archivedAt ?? seen, ended, ...(resolvedItem.acknowledged ? {} : { settled: true }) });
    }
    if (kept.length > SNAPSHOT_MAX) for (const item of kept.sort((a, b) => b.at - a.at).slice(SNAPSHOT_MAX)) writes[`s:${item.id}`] = null;
    if (keep && Object.keys(writes).length) try { store.setMany(writes); } catch (e) { console.error("Orbit Notify", e); }
    if (keep && titlesDirty) this.saveDevice({ titles: Object.fromEntries(Object.entries(titles).slice(-SNAPSHOT_MAX)) }, { quiet: true });
    const result = { open, archived: done.sort((a, b) => b.archivedAt - a.archivedAt) };
    this.todoListMemo = { rows, api, actor, store, epoch: this.epoch, rev: this.markRevision || 0, now, recorded: keep, result };
    return result;
  }

  deleteConfirmed(item, api) {
    const missing = p => typeof p === "string" && Boolean(p) && !this.app.vault.getAbstractFileByPath(p) && !deletedDocument(this.app, p);
    if (item.kind === "page") { const r = this.livePath(item.targetId, api); return !archivedPath(r, this.app) && !protectedPath(r) && missing(r); }
    if (item.kind === "task") return missing(item.sourcePath) || this.gone(api, "task", item.targetId, false, "");
    if (item.kind === "decision") return this.gone(api, "decision", item.targetId, false, "");
    if (item.kind === "document") return this.gone(api, "comment", item.targetId, false, "") || Boolean(item.commentId && (this.gone(api, "comment", item.commentId, false, "") || record(api, "comment", item.commentId)?.values?.deleted === true));
    return false;
  }

  endState(item, api, actor) {
    const id = item.targetId;
    if (item.kind === "sync") return "completed";
    if (item.kind === "page") {
      const resolved = this.pageTarget(id, api);
      if (!resolved || !this.app.vault.getAbstractFileByPath(resolved)) return "removed";
      const review = this.review(api, resolved);
      if (!review) return "ended";
      const owner = review.decisionId ? record(api, "decision", review.decisionId)?.values?.owner : "";
      return [...(review.reviewers || []), ...(review.authors || []), owner].includes(actor) ? "review" : "unassigned";
    }
    if (item.kind === "task") {
      const task = record(api, "task", id);
      if (!task) return this.heldHold(api, "task", id) ? "held" : "removed";
      if (task.values?.status === "canceled" || task.values?.archived) return "ended";
      if (task.values?.status === "done" || CANDIDATES.has(item.category)) return "completed";
      if (isAcceptance(item)) return "ended";
      if (task.values?.status === "in-review") return "submitted";
      return (task.assignees || [task.values?.assignee]).includes(actor) ? "completed" : "unassigned";
    }
    if (item.kind === "decision") {
      const dec = record(api, "decision", id);
      if (!dec && this.heldHold(api, "decision", id)) return "held";
      if (!dec || this.gone(api, "decision", id, false, "") || (!dec.archived && boundDecision(this.app, dec))) return "removed";
      if (item.category === "vote" && record(api, "ballot", `${id}--${actor}`)) return "completed";
      if (dec.values?.status === "closed" || dec.archived) return "ended";
      return dec.values?.eligible?.length && !dec.values.eligible.includes(actor) ? "unassigned" : "completed";
    }
    if (item.kind === "document") {
      const root = record(api, "comment", id), comment = item.commentId ? record(api, "comment", item.commentId) : root;
      return !root || !comment || comment.values?.deleted || this.gone(api, "comment", id, false, "") || deletedThread(this.app, id) ? "removed" : "completed";
    }
    return "ended";
  }

  todos(rows) { return rows.filter(r => !r.acknowledged && !isNews(r)); }
}

module.exports = { Lists };
