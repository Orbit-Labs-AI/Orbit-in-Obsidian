"use strict";
const { documentLifecycle, deletedDocument, deletedThread, boundDecision, fateUnread, taskWithPage, cluster, missedByFeed } = require("../../orbit-collab-core/notifications");
const { mentionIds, namesOfPage, partsOf, whenNamed, headMark, hasHeadMarks, markHeads } = require("../../orbit-core/collab/activity-parts");
const { notifyRound, mentionText } = require("../../orbit-core/collab/activity");
const { namesOf } = require("../../orbit-collab-core/notify-sections");
const { isAssigned } = require("../../orbit-core/collab/assignees");
const { digest, archivedPath, protectedPath } = require("../../orbit-core/collab/markdown");
const { DAY, READ_MARK_DAYS, SEEN_MAX, isMention, isNews, isAcceptance, SNAPSHOT_MAX, HASH, CANDIDATES, ERR, basename, fileOf, record, snapshotOf, shareable, isObj, safely, mapGet, sameDeps } = require("./common");

const ARCHIVE_KEEP = 30 * DAY, isInt = Number.isSafeInteger, isArr = Array.isArray;
const markNow = (store, keys, at) => {
  const again = keys.filter(k => store.get(k) === 1);
  if (again.length) store.setMany(Object.fromEntries(again.map(k => [k, null])));
  store.setMany(Object.fromEntries(keys.map(k => [k, 1])), at);
};
const outlivesReadMark = at => isInt(at) && at <= Date.now() - READ_MARK_DAYS * DAY;
const sortedJson = v => (isObj(v) ? JSON.stringify(Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))) : JSON.stringify(v ?? null));
const sinceOf = r => { const t = Date.parse(r?.since || ""); return Number.isFinite(t) ? t : NaN; };
const holds = (t, since) => isInt(t) && !(t < since);
const markIn = (store, kind) => id => {
  const key = `${kind}${id}`, value = store.get(key);
  return value === undefined ? null : { value, at: kind === "a:" ? value : store.stamp(key), kept: store.stamp(key) };
};
const setAt = (store, key, value, at) => {
  if (store.get(key) === value) store.set(key, null, at - 1);
  store.set(key, value, at);
};
const subjectKey = r => (
  r && (r.kind === "task" || r.kind === "decision") && typeof r.targetId === "string" && r.targetId
    ? digest(JSON.stringify([r.kind, r.targetId, r.category || "", ...(isAcceptance(r) ? ["acceptance"] : [])])) : ""
);
const mentionKeysOf = src => (typeof src?.text === "string" ? src.text.split("\n").slice(0, 50).filter(s => s.includes("@")).map(mentionText) : []);
const lineSpan = src => {
  const first = Number.isSafeInteger(src?.line) ? src.line : -1;
  return [first, Number.isSafeInteger(src?.endLine) ? Math.min(src.endLine, first + 50) : first];
};

class Lists {
  actorOf(actor) { return actor || this.account?.login || this.provider?.()?.getActor?.(); }
  arrivals(actor, rows, { record: keep = true } = {}) {
    const bucket = this.delivery?.state?.actors?.[actor], deps = [actor, rows, this.epoch, this.markRevision || 0, bucket];
    if (this.arrivalsMemo && sameDeps(this.arrivalsMemo.deps, deps) && (this.arrivalsMemo.recorded || !keep)) return this.arrivalsMemo.times;
    const seen = this.device.seen || {}, added = {}, times = new Map(), now = Date.now();
    let hasNew = false;
    for (const row of rows) {
      let at = seen[row.id];
      if (!isInt(at)) {
        const rc = this.delivery?.receipt(actor, row.id)?.at;
        at = isInt(rc) && rc <= now ? rc : keep ? now : undefined;
        added[row.id] = at;
        hasNew = true;
      }
      times.set(row.id, at);
    }
    if (keep && hasNew) {
      this.timesMemo = null;
      this.saveDevice({ seen: Object.fromEntries(Object.entries({ ...seen, ...added }).sort((a, b) => a[1] - b[1]).slice(-SEEN_MAX)) }, { quiet: true });
    }
    deps[3] = this.markRevision || 0;
    this.arrivalsMemo = { deps, recorded: keep || !hasNew, times };
    return times;
  }
  activityRead(row, store = this.store()) {
    if (this.deletedSubject(row)) return true;
    const before = store.get("feed:readBefore"), legacy = row.at <= store.get("feed:parts");
    const baseline = (isInt(before) && row.at <= before) || row.read === true || outlivesReadMark(row.at);
    return (legacy ? [row.id] : partsOf(row)).every(id => {
      const mark = store.get(`r:${id}`), head = row.editHeads?.[id];
      if (head && !legacy) {
        const seen = headMark(store, id, head);
        if (seen !== undefined) return seen === 1;
        if (mark === 1 && hasHeadMarks(store, id)) return baseline;
        if (mark === 1 && !partsOf(row).includes(row.id)) return store.get(`r:${row.id}`) === 1 || baseline;
      }
      return mark === 1 || (mark !== 0 && baseline);
    });
  }
  deletedSubject(row, api = this.provider()) {
    const lc = documentLifecycle(this.app);
    if (!lc || !row || ["notice", "release", "summary", "task", "message"].includes(row.kind) || row.reason === "assigned-task") return null;
    return safely(() => {
      if (row.kind === "decision" || row.topicKind === "decision") {
        const dec = record(api, "decision", row.kind === "decision" ? row.topicId || row.decisionId : row.topicId);
        return dec && !dec.archived ? boundDecision(this.app, dec, lc) : null;
      }
      if (row.kind === "comment" && row.topicKind === "task") return null;
      if (row.kind === "comment" && row.topicKind === "document" && row.topicId) {
        const th = deletedThread(this.app, row.topicId, lc);
        if (th) return th;
      }
      const p = row.origin || (row.kind === "agent" && row.paths?.[0]) || row.path;
      return typeof p === "string" && p ? deletedDocument(this.app, p, lc, whenNamed(row)) : null;
    });
  }
  activity(actor) {
    const store = this.store(actor), api = this.provider(), bucket = this.delivery?.state.actors[actor];
    const deps = [actor, bucket, store, api, this.epoch, this.markRevision || 0];
    if (this.activityMemo && sameDeps(this.activityMemo.deps, deps)) return this.activityMemo.rows;
    const now = Date.now();
    const rows = (this.delivery?.inbox(actor) || [])
      .filter(r => this.noticeShown(r, now, actor))
      .map(r => ({ ...this.liveRow(r, api), read: this.activityRead(r, store) }));
    this.activityMemo = { deps, rows };
    return rows;
  }
  activityEntries(actor, api, reminders, { record: keep = true } = {}) {
    const st = this.delivery?.state || {}, bucket = st.actors?.[actor], store = this.store(actor);
    const foldMinutes = st.foldMinutes || 30, threadMinutes = st.threadFoldMinutes || 5;
    const feedKey = `${this.feed?.status?.actor || ""}:${this.feed?.status?.state || ""}`;
    const deps = [actor, api, reminders, bucket, store, this.epoch, this.markRevision || 0, foldMinutes, threadMinutes, feedKey];
    const memo = this.activityEntriesMemo;
    if (memo && sameDeps(memo.deps, deps) && (memo.recorded || !keep)) return memo.entries;
    const rows = this.activity(actor);
    const clustered = memo?.rows === rows && memo.deps[7] === foldMinutes && memo.deps[8] === threadMinutes
      ? memo.clustered : cluster(rows, { foldMinutes, threadMinutes }).map(e => ({ ...e, read: e.rows.every(r => r.read) }));
    const extra = [
      ...this.mentionEntries(actor, api, reminders, rows, { record: keep }),
      ...this.providedEntries(actor, this.providedActivityOf?.get(reminders), store, { record: keep }),
    ];
    const entries = extra.length ? [...clustered, ...extra].sort((a, b) => (b.at || 0) - (a.at || 0) || String(a.id).localeCompare(String(b.id))) : clustered;
    deps[6] = this.markRevision || 0;
    this.activityEntriesMemo = { deps, rows, clustered, recorded: keep || !extra.length, entries };
    return entries;
  }
  providedEntries(actor, list, store, { record: keep = true } = {}) {
    if (!list?.length) return [];
    const untimed = list.filter(r => !r.at), times = untimed.length ? this.arrivals(actor, untimed, { record: keep }) : null;
    return list.map(row => {
      const item = { ...row, group: `provided:${row.id}`, at: row.at || times?.get(row.id), count: 1, senders: row.sender ? [row.sender] : [] };
      item.read = this.activityRead(item, store);
      return { ...item, rows: [item] };
    });
  }
  mentionRows(actor, rows = this.activity(actor), { timed = true } = {}) {
    const ids = new Map(), lines = new Map(), origins = new Map(), pageMax = new Map(), comments = new Set();
    const newer = (m, k, at) => { if (!m.has(k) || !(m.get(k) >= at)) m.set(k, at); };
    for (const r of rows) {
      if (r.kind === "comment" && r.commentId) comments.add(r.commentId);
      if (r.kind !== "mention" || (timed && !Number.isFinite(r.at))) continue;
      const at = Number.isFinite(r.at) ? r.at : 0;
      for (const id of partsOf(r)) newer(ids, id, at);
      for (const p of [r.path, r.origin]) if (p) newer(pageMax, p, at);
      if (r.line > 0) for (const p of namesOf(r)) newer(lines, `${p}\u0000${r.line}`, at);
      if (r.origin && r.origin !== r.path) mapGet(origins, r.path, () => new Set()).add(r.origin);
    }
    return { ids, lines, origins, pageMax, comments };
  }
  coveredBy(actor, api, rows) {
    const idx = this.mentionRows(actor, rows, { timed: false });
    return r => {
      if (r.commentId) return idx.comments.has(r.commentId);
      const src = record(api, "task", r.targetId)?.source;
      if (!src?.path || !idx.pageMax.has(src.path)) return false;
      const [first, end] = lineSpan(src);
      for (let line = first; line >= 0 && line <= end; line++) if (idx.lines.has(`${src.path}\u0000${line + 1}`)) return true;
      const [{ took }] = namesOfPage(api?.moves, src.path);
      return mentionKeysOf(src).some(key => mentionIds(actor, src.path, key, { took }).some(id => idx.ids.has(id)));
    };
  }
  tellerOf(actor, api) {
    const { feed } = this, st = feed?.status, starting = Boolean(feed) && (st?.actor !== actor || st?.state === "idle");
    const bucket = this.delivery?.state?.actors?.[actor], missed = bucket ? missedByFeed(bucket) : () => false;
    return r => {
      const commentId = r.commentId && (!r.category || r.category === "comment-mention") ? r.commentId : "";
      const path = commentId ? "" : r.sourcePath || record(api, "task", r.targetId)?.source?.path || "";
      if (!commentId && !this.analyzed(path)) return "reminder";
      if (starting || feed?.awaits?.(actor, { path, commentId })) return "later";
      return feed?.healthy?.(actor) && !missed({ id: r.id, sourcePath: path, commentId }) ? "feed" : "reminder";
    };
  }
  toldByReminder(actor, api, reminders, row) {
    if (row.kind === "edit" && row.head) {
      const mention = this.delivery.inbox(actor).find(r => r.kind === "mention" && r.head === row.head && r.group === row.group);
      if (mention) row = mention;
    }
    if (row.kind !== "mention" && row.kind !== "comment") return false;
    const rang = reminders.filter(r => isMention(r) && (e => e?.status === "submitted" && e.at >= row.at)(this.delivery?.receipt(actor, r.id)));
    return rang.length > 0 && rang.some(this.coveredBy(actor, api, [row]));
  }
  mentionEntries(actor, api, reminders, rows, { record: keep = true } = {}) {
    const list = (reminders || []).filter(r => isNews(r) && !r.acknowledged);
    if (!list.length) return [];
    const covered = this.coveredBy(actor, api, rows), store = this.store(actor);
    const teller = this.tellerOf(actor, api), shown = list.filter(r => !isMention(r) || (!covered(r) && teller(r) === "reminder"));
    const times = this.arrivals(actor, shown, { record: keep }), before = store.get("feed:readBefore");
    return shown.map(r => {
      const c = r.commentId ? record(api, "comment", r.commentId) : null, written = Date.parse(c?.history?.[0]?.at || "");
      const at = Number.isFinite(written) ? written : times.get(r.id), mark = store.get(`r:${r.id}`);
      const read = mark === 1 || mark === 0 ? mark === 1
        : this.todoRead(r.id) || this.archivedAt(r, store) !== undefined || this.delivery?.receipt(actor, r.id)?.status === "baseline" || (isInt(before) && at <= before)
          || outlivesReadMark(at);
      const isC = r.category === "comment-mention" || Boolean(r.commentId), news = !isMention(r);
      const item = {
        id: r.id, group: `reminder:${r.id}`, kind: news ? r.kind : isC ? "comment" : "mention",
        reason: news ? r.category : isC ? "comment-mention" : r.category === "decision-request-candidate" ? "decision-request" : "mention",
        category: r.category || "comment-mention", at, count: 1, read, reminder: r,
        ...(r.sender ? { sender: r.sender, senders: [r.sender] } : { senders: [] }),
      };
      return { ...item, rows: [item] };
    });
  }
  mentionTimes(ids) {
    const times = new Map();
    safely(() => {
      const api = this.provider(), actor = api?.getActor?.();
      if (!actor || !isArr(ids) || !ids.length) return;
      const memo = this.timesMemo?.actor === actor && this.timesMemo.api === api
        ? this.timesMemo : (this.timesMemo = { actor, api, values: new Map(), index: this.mentionRows(actor) });
      const { index, values } = memo, pages = new Map(), sources = new Map();
      const newest = (a, b) => (Number.isFinite(a) && a >= (b || 0) ? a : b);
      const paths = p => [p, ...(index.origins.get(p) || [])];
      const tookOf = path => { const names = new Map(namesOfPage(api.moves, path).map(({ path: name, took }) => [name, took])); return name => names.get(name); };
      const wanted = [...new Set(ids)].filter(id => typeof id === "string" && id && !values.has(id));
      for (const id of wanted) { const src = record(api, "task", id)?.source; if (src?.path) sources.set(id, src); }
      const resent = (path, cur) => {
        if (pages.has(path)) return pages.get(path);
        const all = paths(path), cap = Math.max(0, ...all.map(p => index.pageMax.get(p) || 0));
        if (!cap || cap <= (cur || 0)) return undefined;
        const file = fileOf(this.app, path), round = file ? notifyRound(this.app.metadataCache.getFileCache(file)?.frontmatter) : 0;
        let at;
        if (round > 0) {
          const texts = new Set([...sources.values()].filter(s => s.path === path).flatMap(mentionKeysOf));
          const took = tookOf(path);
          for (let r = round; r > 0 && r > round - 10 && !(at >= cap); r--) {
            for (const p of all) {
              if ((index.pageMax.get(p) || 0) > (at || 0)) {
                for (const key of texts) for (const id of mentionIds(actor, p, key, { took: took(p), round: r })) at = newest(index.ids.get(id), at);
              }
            }
          }
        }
        pages.set(path, at);
        return at;
      };
      for (const id of wanted) {
        const src = sources.get(id);
        let at;
        if (src) {
          const all = paths(src.path), cap = Math.max(0, ...all.map(p => index.pageMax.get(p) || 0));
          if (cap > 0) {
            const [first, end] = lineSpan(src), took = tookOf(src.path);
            for (const p of all) {
              if (!index.pageMax.has(p)) continue;
              for (let line = first; line >= 0 && line <= end; line++) at = newest(index.lines.get(`${p}\u0000${line + 1}`), at);
              if ((index.pageMax.get(p) || 0) > (at || 0)) {
                for (const key of mentionKeysOf(src)) for (const mention of mentionIds(actor, p, key, { took: took(p) })) at = newest(index.ids.get(mention), at);
              }
            }
            if (cap > (at || 0)) at = newest(resent(src.path, at), at);
          }
        }
        if (!Number.isFinite(at)) {
          const rem = this.reminderIds?.actor === actor ? this.reminderIds.map.get(id) : null;
          const seen = rem ? this.device.seen?.[rem] : undefined, rc = rem ? this.delivery?.receipt(actor, rem)?.at : undefined;
          at = isInt(seen) ? seen : isInt(rc) ? rc : undefined;
        }
        values.set(id, Number.isFinite(at) ? at : null);
      }
      for (const id of ids) { const at = values.get(id); if (Number.isFinite(at)) times.set(id, at); }
    });
    return times;
  }
  livePath(path, api, named = null) {
    if (typeof path !== "string" || !path || (!named && fileOf(this.app, path))) return path;
    return safely(() => {
      const f = api?.moves?.version === 1 && typeof api.moves.resolve === "function" ? api.moves.resolve(path, named || {}) : null;
      if (typeof f === "string" && f && fileOf(this.app, f)) return f;
      const gone = named && deletedDocument(this.app, path, undefined, named);
      return gone ? gone.path : path;
    }, path);
  }
  placeOf(row, api) { return this.livePath(row.origin || row.path, api, whenNamed(row)); }
  liveRow(row, api) {
    if (!row || ["notice", "release", "message"].includes(row.kind)) return row;
    const origin = row.origin || row.path, p = this.placeOf(row, api), paths = isArr(row.paths) ? row.paths.map(path => this.livePath(path, api, whenNamed(row))) : row.paths;
    if (p === row.path && (!isArr(paths) || paths.every((x, i) => x === row.paths[i]))) return row;
    const next = { ...row, origin, path: p, ...(p !== origin && fileOf(this.app, origin) ? { reused: true } : {}), ...(isArr(paths) ? { paths } : {}) };
    for (const pre of ["doc:", "thread:document:"]) {
      if (p !== row.path && String(row.group).startsWith(`${pre}${row.path}:`)) next.group = `${pre}${p || row.id}${row.group.slice(pre.length + row.path.length)}`;
    }
    if (row.kind === "agent" && isArr(paths) && row.group === `agent:page:${row.paths[0]}`) next.group = `agent:page:${paths[0]}`;
    return next;
  }
  accountOf(actor) { return this.account && this.account.login !== actor ? null : this.store(actor); }
  marksOf(actor) {
    const store = this.accountOf(actor);
    if (!store) throw new Error(ERR.changed);
    return store;
  }
  markActivity(items, read, actor) {
    const store = this.marksOf(actor), vals = {}, target = read ? 1 : 0;
    const all = new Set();
    let inbox;
    for (const item of items) {
      let row = item;
      if (typeof item === "string") {
        inbox ||= new Map((this.delivery?.state?.actors?.[actor]?.inbox || []).map(r => [r.id, r]));
        row = inbox.get(item) || { id: item };
      }
      all.add(row.id);
      markHeads(store, vals, row, read);
      for (const id of partsOf(row)) all.add(id);
    }
    for (const id of all) if (HASH.test(id) && store.get(`r:${id}`) !== target) vals[`r:${id}`] = target;
    if (Object.keys(vals).length) store.setMany(vals);
    if (items.length) this.changed();
  }
  noteSince(rows) { this.todoSince = new Map((rows || []).map(r => [r.id, sinceOf(r)]).filter(([id, t]) => Number.isFinite(t) && HASH.test(id))); }
  todoRead(id, actor = this.account?.login, after = 0) {
    const store = this.store(actor), k = `t:${id}`;
    if (store.get(k) !== 1) return false;
    const at = store.stamp?.(k), since = this.todoSince?.get(id);
    return !(at <= after || (Number.isFinite(since) && at < since));
  }
  markTodos(ids, read, { actor, quiet = false } = {}) {
    const store = this.marksOf(actor), keys = [];
    let earliest = 0;
    for (const id of ids) {
      if (!HASH.test(id)) continue;
      const snoozedAt = read && isInt(store.get(`z:${id}`)) ? store.stamp(`z:${id}`) : 0;
      if (this.todoRead(id, actor, snoozedAt) === read) continue;
      keys.push(`t:${id}`);
      earliest = Math.max(earliest, this.todoSince?.get(id) || 0, snoozedAt + 1);
    }
    if (keys.length && !read) store.setMany(Object.fromEntries(keys.map(k => [k, 0])));
    else if (keys.length) markNow(store, keys, earliest > Date.now() ? earliest : undefined);
    if (!quiet && ids.length) this.changed();
  }
  marksOfPage(row, read, { actor, api } = {}) {
    const names = [{ id: row.id, since: sinceOf(row) }, ...this.priorPageIds(row, actor || this.actorOf() || "", api || this.provider?.())];
    return names.flatMap(({ id, since, until }) => {
      const mark = read(id);
      return holds(mark?.at, since) && !(mark.at >= until) ? [{ ...mark, id }] : [];
    }).sort((a, b) => b.at - a.at);
  }
  followMarks(rows, actor, api) {
    const store = this.accountOf(actor);
    if (store) safely(() => {
      for (const row of rows) {
        if (row.kind !== "page") continue;
        const last = ["a:", "t:", "z:", "b:"].map(kind => ({ kind, ...this.marksOfPage(row, markIn(store, kind), { actor, api })[0] }));
        let from = sinceOf(row) || 0;
        for (const { kind, value, at, kept } of last.filter(({ id }) => id && id !== row.id).sort((a, b) => a.at - b.at)) {
          from = Math.max(at, from);
          setAt(store, `${kind}${row.id}`, kind === "a:" ? from : value, Math.max(kept, from));
          from += 1;
        }
      }
    });
  }
  settleTodo(actor, id, archiveFrom = null) {
    if (!this.accountOf(actor)) return;
    if (archiveFrom) this.archiveTodos([id], archiveFrom, actor);
    else this.markTodos([id], true, { quiet: true, actor });
  }
  markDelivered(ids) { markNow(this.store(), ids.map(id => `b:${id}`)); }
  async markAllTodosRead(member = this.actorNow()) {
    const { api, rows, actor } = await this.snapshotOf(member);
    const ids = this.todoList(rows, api, actor, Date.now(), { record: false }).open.filter(r => !this.todoRead(r.id, actor)).map(r => r.id);
    if (ids.length) this.markTodos(ids, true, { actor });
  }
  archiveTodos(ids, rows = [], actor) {
    const store = this.marksOf(actor), now = Date.now(), vals = {}, byId = new Map(rows.map(r => [r.id, r]));
    for (const id of ids) {
      if (!HASH.test(id)) continue;
      const row = byId.get(id) || this.snapshotRow(id, store), found = sinceOf(row);
      const since = Number.isFinite(found) ? found : this.todoSince?.get(id) ?? NaN;
      const at = Number.isFinite(since) && since > now ? since : now, sk = subjectKey(row);
      if (!holds(store.get(`a:${id}`), since)) vals[`a:${id}`] = at;
      if (sk && !holds(store.get(`as:${sk}`), since)) vals[`as:${sk}`] = at;
    }
    this.markTodos(ids, true, { quiet: true, actor });
    if (Object.keys(vals).length) store.setMany(vals);
    this.changed();
  }
  restoreTodo(id, fallback = null, actor) {
    const store = this.marksOf(actor), row = fallback || this.snapshotRow(id, store), sk = subjectKey(row), vals = {};
    const drop = k => { if (store.get(k) !== undefined) vals[k] = null; };
    drop(`a:${id}`);
    if (sk) drop(`as:${sk}`);
    if (row?.kind === "page") for (const { id: name } of this.marksOfPage(row, markIn(store, "a:"), { actor })) drop(`a:${name}`);
    if (Object.keys(vals).length) store.setMany(vals);
    this.changed();
  }
  waitsForPage(row) { return (row.kind === "task" || row.kind === "decision") && fateUnread(this.app); }
  pageOf(row, api) { return this.pageTarget(row.origin || row.targetId, api, whenNamed(row)); }
  pageTarget(p, api, named = null) { const live = this.livePath(p, api, named); return typeof live === "string" && live && !archivedPath(live, this.app) && !protectedPath(live) ? live : ""; }
  priorPageIds(row, actor, api) {
    if (!row || row.kind !== "page" || !actor || typeof row.targetId !== "string" || !row.targetId) return [];
    const tag = row.category === "page-revise" ? "page-changes" : row.category === "page-rereview" ? "page-revised" : "page";
    const round = row.round > 1 || tag !== "page" ? [row.round || 1] : [], asked = row.round > 1 ? sinceOf(row) : NaN, out = new Map();
    for (const { path, took, next } of namesOfPage(api?.moves, row.targetId, whenNamed(row)).slice(1)) {
      if (path !== row.targetId && !out.has(path)) out.set(path, { id: digest(JSON.stringify([actor, tag, path, ...round])), since: took && !(took.at <= asked) ? took.at : asked, until: next?.at });
    }
    return [...out.values()];
  }
  archivedAt(row, store = this.store(), { api = null, actor = "" } = {}) {
    const [last] = this.marksOfPage(row, markIn(store, "a:"), { actor, api }), sk = subjectKey(row), shared = sk ? store.get(`as:${sk}`) : undefined;
    return last ? last.at : holds(shared, sinceOf(row)) ? shared : undefined;
  }
  snapshotRow(id, store = this.store()) {
    const val = store.get(`s:${id}`);
    return isObj(val) ? snapshotOf(id, { ...val, title: this.device.titles[id] || val.title || "", at: store.stamp(`s:${id}`) || Date.now() }) : null;
  }
  todoList(rows, api, actor, now = Date.now(), { record: keep = true } = {}) {
    const store = this.store(actor), deps = [rows, api, actor, store, this.epoch, this.markRevision || 0];
    const memo = this.todoListMemo;
    if (memo && sameDeps(memo.deps, deps) && Math.abs(now - memo.now) < 30000 && (memo.recorded || !keep)) return memo.result;
    const listed = this.todos(rows), acked = rows.filter(r => r.acknowledged && !isNews(r));
    this.noteSince(listed);
    const subj = r => `${r.kind}:${r.kind === "page" ? this.pageOf(r, api) || r.targetId : r.targetId}`;
    const subjects = new Set([...listed, ...acked].map(subj)), ids = new Set([...listed, ...acked].map(r => r.id));
    const titles = { ...this.device.titles }, writes = {}, open = [], done = [], kept = [];
    let titlesDirty = false;
    const remember = row => {
      if (row.kind === "release" || this.waitsForPage(row)) return;
      const next = snapshotOf(row.id, { ...row, at: now });
      if (!next) return;
      const shared = shareable(next), wanted = sortedJson(shared), key = `s:${row.id}`;
      if (sortedJson(store.get(key)) === wanted) { if (keep) store.touch(key); }
      else if (sortedJson(store.own?.get?.(key)?.value) !== wanted) writes[key] = shared;
      if (next.title && titles[row.id] !== next.title) { titles[row.id] = next.title; titlesDirty = true; }
    };
    for (const row of listed) {
      remember(row);
      const arch = this.archivedAt(row, store, { api, actor });
      if (arch !== undefined) {
        if (keep) {
          const since = sinceOf(row);
          if (holds(store.get(`a:${row.id}`), since)) store.touch(`a:${row.id}`); else writes[`a:${row.id}`] = holds(arch, since) ? arch : since;
          const sk = subjectKey(row);
          if (sk) store.touch(`as:${sk}`);
        }
        done.push({ ...row, archivedAt: arch });
      } else open.push(row);
    }
    for (const row of acked) {
      remember({ ...row, acknowledged: true });
      const arch = this.archivedAt(row, store, { api, actor }) ?? store.stamp(`s:${row.id}`);
      if (arch && now - arch < ARCHIVE_KEEP) done.push({ ...row, archivedAt: arch });
    }
    for (const [key] of store.entries("s:")) {
      const id = key.slice(2);
      if (ids.has(id) || !HASH.test(id)) continue;
      const item = this.snapshotRow(id, store);
      if (!item) continue;
      const arch = this.archivedAt(item, store, { api, actor }), seen = store.stamp(key);
      const dropSnap = () => { writes[key] = null; if (titles[id]) { delete titles[id]; titlesDirty = true; } };
      const drop = () => { dropSnap(); if (store.get(`a:${id}`) !== undefined) writes[`a:${id}`] = null; };
      if (now - (arch ?? seen) >= ARCHIVE_KEEP || subjects.has(subj(item)) || item.kind === "release") { drop(); continue; }
      if (item.kind === "page") {
        const rawLive = this.livePath(item.targetId, api, whenNamed(item));
        if (rawLive && (archivedPath(rawLive, this.app) || protectedPath(rawLive))) { dropSnap(); continue; }
      }
      if (isNews(item)) continue;
      const ended = this.endState(item, api, actor);
      if (ended === "held") { kept.push(item); open.push({ ...item, held: this.heldHold(api, item.kind, item.targetId) }); continue; }
      if (ended === "removed") { if (this.deleteConfirmed(item, api)) drop(); continue; }
      const livePage = item.kind === "page" ? this.pageOf(item, api) : "";
      const res = livePage && livePage !== item.targetId
        ? { ...item, origin: item.origin || item.targetId, targetId: livePage, sourcePath: livePage, title: basename(livePage) } : item;
      kept.push(item);
      done.push({ ...res, archivedAt: arch ?? seen, ended, ...(res.acknowledged ? {} : { settled: true }) });
    }
    if (kept.length > SNAPSHOT_MAX) for (const item of kept.sort((a, b) => b.at - a.at).slice(SNAPSHOT_MAX)) writes[`s:${item.id}`] = null;
    if (keep && Object.keys(writes).length) try { store.setMany(writes); } catch (e) { console.error("Orbit Notify", e); }
    if (keep && titlesDirty) this.saveDevice({ titles: Object.fromEntries(Object.entries(titles).slice(-SNAPSHOT_MAX)) }, { quiet: true });
    const result = { open, archived: done.sort((a, b) => b.archivedAt - a.archivedAt) };
    deps[5] = this.markRevision || 0;
    this.todoListMemo = { deps, now, recorded: keep, result };
    return result;
  }
  deleteConfirmed(item, api) {
    const missing = p => typeof p === "string" && Boolean(p) && !fileOf(this.app, p) && !deletedDocument(this.app, p);
    if (item.kind === "page") {
      const r = this.livePath(item.targetId, api, whenNamed(item));
      return api?.moves?.ready?.() !== false && !archivedPath(r, this.app) && !protectedPath(r) && missing(r);
    }
    if (item.kind === "task") return missing(item.sourcePath) || this.gone(api, "task", item.targetId, false, "");
    if (item.kind === "decision") return this.gone(api, "decision", item.targetId, false, "");
    if (item.kind === "document") {
      return this.gone(api, "comment", item.targetId, false, "")
        || Boolean(item.commentId && (this.gone(api, "comment", item.commentId, false, "") || record(api, "comment", item.commentId)?.values?.deleted === true));
    }
    return false;
  }
  endState(item, api, actor) {
    const id = item.targetId;
    if (item.kind === "sync") return "completed";
    if (item.kind === "page") {
      const p = this.pageOf(item, api);
      if (!p || !fileOf(this.app, p)) return "removed";
      const rev = this.review(api, p);
      if (!rev) return "ended";
      const owner = rev.decisionId ? record(api, "decision", rev.decisionId)?.values?.owner : "";
      return [...(rev.reviewers || []), ...(rev.authors || []), owner].includes(actor) ? "review" : "unassigned";
    }
    if (item.kind === "task") {
      const tk = taskWithPage(this.app, record(api, "task", id));
      if (!tk) return this.heldHold(api, "task", id) ? "held" : "removed";
      if (tk.values?.status === "canceled" || tk.values?.archived) return "ended";
      if (tk.values?.status === "done" || CANDIDATES.has(item.category)) return "completed";
      if (isAcceptance(item)) return "ended";
      if (tk.values?.status === "in-review") return "submitted";
      return isAssigned(tk, actor) ? "completed" : "unassigned";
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
      const root = record(api, "comment", id), c = item.commentId ? record(api, "comment", item.commentId) : root;
      return !root || !c || c.values?.deleted || this.gone(api, "comment", id, false, "") || deletedThread(this.app, id) ? "removed" : "completed";
    }
    return "ended";
  }
  todos(rows) { return rows.filter(r => !r.acknowledged && !isNews(r)); }
}

module.exports = { Lists };
