"use strict";
// Orbit Notify: the lists the inbox shows, as plugin methods: activity entries (feed rows and mention reminders), the
// account's read and archive marks, and the To-do tab's rows with the snapshots that keep finished ones listed.
const { documentLifecycle, deletedDocument, deletedThread, boundDecision } = require("../../orbit-collab-core/notifications");
const { rowId, cluster } = require("../../orbit-collab-core/notifications");
const { notifyRound, mentionText } = require("../../orbit-collab-core/activity");
const { digest, archivedPath, protectedPath } = require("../../orbit-collab-core/markdown");
const { SEEN_MAX, isMention, isNews, isAcceptance, ARCHIVE_KEEP, SNAPSHOT_MAX, HASH, CANDIDATES, record, snapshotOf, shareable } = require("./common");
// Flat JSON with sorted keys, so two devices that list fields in another order agree.
const sortedJson = value => (value && typeof value === "object" && !Array.isArray(value) ? JSON.stringify(Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))) : JSON.stringify(value ?? null));
// Task and decision reminders renew under new IDs (a deadline turning overdue, the next step of an unanswered vote): their
// archive also holds for the subject, a digest of kind, record and category.
function subjectKey(row) {
  if (!row || !["task", "decision"].includes(row.kind) || typeof row.targetId !== "string" || !row.targetId) return "";
  // A task's acceptance is a new subject: archiving the task's earlier assignment to-do never hides it.
  return digest(JSON.stringify([row.kind, row.targetId, row.category || "", ...(isAcceptance(row) ? ["acceptance"] : [])]));
}
class Lists {
  // When this device first showed each row (to-dos and mention reminders carry no time of their own): the delivery
  // receipt's time when there is one (it says when the reminder arrived), else now. Kept for the newest SEEN_MAX rows.
  arrivals(actor, rows, { record: keep = true } = {}) {
    const rev = this.markRevision || 0, bucket = this.delivery?.state?.actors?.[actor], memo = this.arrivalsMemo;
    if (memo && memo.actor === actor && memo.rows === rows && memo.epoch === this.epoch && memo.rev === rev && memo.bucket === bucket && (memo.recorded || !keep)) {
      return memo.times;
    }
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
  // An activity row is read when a device of the account marked it, or when it is older than the account's feed start.
  activityRead(row, store = this.store()) {
    // A row about a page that is deleted now is archived by derivation (read, out of the unread count, no banner) while
    // the page stays deleted; a restore brings back the account's own mark.
    if (this.deletedSubject(row)) return true;
    const mark = store.get(`r:${row.id}`);
    if (mark === 1 || mark === 0) return mark === 1;
    const before = store.get("feed:readBefore");
    return (Number.isSafeInteger(before) && row.at <= before) || row.read === true;
  }
  // The deleted page an Activity row is about (Identity's document lifecycle, 0.1.0): `{path, at, by}` or null. A row's
  // page (mentions, edits, page assignments, a review's agent notice), the page of a comment thread, or a document-bound
  // decision of a deleted page (decision rows and comments in its discussion). Moved pages are followed; a moved, archived
  // or unknown page is never deleted. Task rows (member task files) and summaries, notices and releases never are.
  deletedSubject(row, api = this.provider()) {
    const lifecycle = documentLifecycle(this.app);
    if (!lifecycle || !row || ["notice", "release", "summary", "task"].includes(row.kind) || row.reason === "assigned-task") return null;
    try {
      if (row.kind === "decision" || row.topicKind === "decision") {
        const decision = record(api, "decision", row.kind === "decision" ? row.topicId || row.decisionId : row.topicId);
        return decision && !decision.archived ? boundDecision(this.app, decision, lifecycle) : null;
      }
      if (row.kind === "comment" && row.topicKind === "task") return null;
      if (row.kind === "comment" && row.topicKind === "document" && row.topicId) {
        const thread = deletedThread(this.app, row.topicId, lifecycle);
        if (thread) return thread;
      }
      const path = row.kind === "agent" && Array.isArray(row.paths) && row.paths.length ? row.paths[0] : row.origin || row.path;
      return typeof path === "string" && path ? deletedDocument(this.app, path, lifecycle) : null;
    } catch { return null; }
  }
  // Kept until the inbox, the marks (changed()) or the epoch change (0.1.0): every render and Board's mentionTimes read it.
  activity(actor) {
    const store = this.store(actor), api = this.provider(), bucket = this.delivery?.state.actors[actor], rev = this.markRevision || 0, memo = this.activityMemo;
    if (memo && memo.actor === actor && memo.bucket === bucket && memo.store === store && memo.api === api && memo.epoch === this.epoch && memo.rev === rev) return memo.rows;
    const rows = (this.delivery?.inbox(actor) || []).map(row => ({ ...this.liveRow(row, api), read: this.activityRead(row, store) }));
    this.activityMemo = { actor, bucket, store, api, epoch: this.epoch, rev, rows };
    return rows;
  }
  // The Activity tab's entries, newest first: the feed's rows, folded into entries the same way on every device (an entry
  // is read when all its rows are), and each mention reminder the feed has no row for (mentionEntries).
  activityEntries(actor, api, reminders, { record: keep = true } = {}) {
    const state = this.delivery?.state || {}, bucket = state.actors?.[actor], store = this.store(actor), rev = this.markRevision || 0;
    const foldMinutes = state.foldMinutes || 30, threadMinutes = state.threadFoldMinutes || 5;
    const feedStatus = this.feed?.status, feedKey = `${feedStatus?.actor || ""}:${feedStatus?.state || ""}`;
    const memo = this.activityEntriesMemo;
    if (memo && memo.actor === actor && memo.api === api && memo.reminders === reminders && memo.bucket === bucket
      && memo.store === store && memo.epoch === this.epoch && memo.rev === rev
      && memo.foldMinutes === foldMinutes && memo.threadMinutes === threadMinutes && memo.feedKey === feedKey
      && (memo.recorded || !keep)) {
      return memo.entries;
    }
    const rows = this.activity(actor);
    const clustered = memo && memo.rows === rows && memo.foldMinutes === foldMinutes && memo.threadMinutes === threadMinutes
      ? memo.clustered
      : cluster(rows, { foldMinutes, threadMinutes }).map(entry => ({ ...entry, read: entry.rows.every(row => row.read) }));
    const mentions = this.mentionEntries(actor, api, reminders, rows, { record: keep });
    const entries = mentions.length
      ? [...clustered, ...mentions].sort((a, b) => b.at - a.at || String(a.id).localeCompare(String(b.id)))
      : clustered;
    this.activityEntriesMemo = {
      actor, api, reminders, bucket, store, epoch: this.epoch, rev: this.markRevision || 0,
      foldMinutes, threadMinutes, feedKey, rows, clustered, recorded: keep || !mentions.length, entries,
    };
    return entries;
  }
  // Each mention is listed once: by the Git feed's row (a mention line, or a comment that mentions the member), else by
  // Identity's mention reminder, for pages the feed does not read (member task pages, boards) and while the feed is
  // behind or down. A reminder entry is read when a device of the account marked it (read or archived in Activity, or
  // read or archived while earlier builds listed it as a to-do), when this device recorded it before it started
  // delivering (baseline), or when it is older than the account's feed start.
  mentionEntries(actor, api, reminders, rows, { record: keep = true } = {}) {
    const list = (reminders || []).filter(row => isNews(row) && !row.acknowledged);
    if (!list.length) return [];
    const comments = new Set(), lines = new Set(), ids = new Set(), store = this.store(actor);
    for (const row of rows) {
      if (row.kind === "comment" && row.commentId) comments.add(row.commentId);
      if (row.kind !== "mention") continue;
      ids.add(row.id);
      for (const path of new Set([row.path, row.origin])) if (path && row.line > 0) lines.add(`${path}\u0000${row.line}`);
    }
    const covered = row => {
      if (row.commentId) return comments.has(row.commentId);
      const source = record(api, "task", row.targetId)?.source;
      if (!source?.path) return false;
      const first = Number.isSafeInteger(source.line) ? source.line : -1, end = Number.isSafeInteger(source.endLine) ? Math.min(source.endLine, first + 50) : first;
      for (let line = first; line >= 0 && line <= end; line++) if (lines.has(`${source.path}\u0000${line + 1}`)) return true;
      // The feed keys a mention by its line's text, so a candidate whose line moved is still found.
      if (typeof source.text === "string") {
        for (const text of source.text.split("\n").slice(0, 50)) {
          if (!text.includes("@")) continue;
          const key = mentionText(text);
          for (let occurrence = 0; occurrence < 5; occurrence++) if (ids.has(rowId(actor, "mention", source.path, key, occurrence))) return true;
        }
      }
      return false;
    };
    // The feed announces what it reads (delivery's rule for quiet reminders): every comment mention while it works, and a
    // mention in a page it reads while it works or while another member is still editing that page (it holds the change
    // until the session ends). Those reminders wait for the feed's row instead of showing early.
    // Until the feed has finished its first run for this reader in this session (right after a load or a plugin update),
    // it has not said whether it works: those reminders wait for that run instead of showing unread for a moment.
    const status = this.feed?.status, starting = Boolean(this.feed) && (status?.actor !== actor || status?.state === "idle");
    const healthy = starting || this.feed?.healthy?.(actor) === true;
    const announced = row => {
      if (row.category === "comment-mention" || (!row.category && row.commentId)) return healthy;
      const path = row.sourcePath || record(api, "task", row.targetId)?.source?.path || "";
      let holding = false;
      try { holding = Boolean(path) && this.feed?.held?.(actor, path) === true; } catch { holding = false; }
      return this.analyzed(path) && (healthy || holding);
    };
    // News reminders (a vote that ended) have no feed row: they always show while they apply.
    const shown = list.filter(row => !isMention(row) || (!covered(row) && !announced(row))), times = this.arrivals(actor, shown, { record: keep }), before = store.get("feed:readBefore");
    return shown.map(row => {
      const comment = row.commentId ? record(api, "comment", row.commentId) : null, written = Date.parse(comment?.history?.[0]?.at || "");
      const at = Number.isFinite(written) ? written : times.get(row.id), mark = store.get(`r:${row.id}`);
      const read = mark === 1 || mark === 0 ? mark === 1
        : this.todoRead(row.id) || this.archivedAt(row, store) !== undefined || this.delivery?.receipt(actor, row.id)?.status === "baseline" || (Number.isSafeInteger(before) && at <= before);
      const comment$ = row.category === "comment-mention" || Boolean(row.commentId), news = !isMention(row);
      const item = { id: row.id, group: `reminder:${row.id}`, kind: news ? row.kind : comment$ ? "comment" : "mention", reason: news ? row.category : comment$ ? "comment-mention" : row.category === "decision-request-candidate" ? "decision-request" : "mention",
        category: row.category || "comment-mention", at, count: 1, read, reminder: row, ...(row.sender ? { sender: row.sender, senders: [row.sender] } : { senders: [] }) };
      return { ...item, rows: [item] };
    });
  }
  // api.mentionTimes(ids): for each mention or request record (Identity task records), the newest `at` of the reader's
  // Git-feed mention rows that cover it, matched as mentionEntries() does (the page, also its earlier paths; a line in the
  // record's source range, or a mention row keyed by one of its lines); a re-send of the page (a row of a raised
  // `orbit_notify_round`) covers every mention in it. Else when the record's reminder arrived on this device. IDs without
  // a time are absent. Synchronous and never throws; results are kept until the rows change (changed()).
  mentionTimes(ids) {
    const times = new Map();
    try {
      const api = this.provider(), actor = api?.getActor?.();
      // Times carry no content, so they stay while Identity is briefly unhealthy (Board's order does not jump during a pull).
      if (!actor || !Array.isArray(ids) || !ids.length) return times;
      const memo = this.timesMemo?.actor === actor && this.timesMemo.api === api ? this.timesMemo : (this.timesMemo = { actor, api, values: new Map(), index: this.mentionRows(actor) });
      const { index, values } = memo, pages = new Map(), newest = (a, b) => (Number.isFinite(a) && a >= (b || 0) ? a : b);
      const paths = path => [path, ...(index.origins.get(path) || [])];
      const keys = source => (typeof source?.text === "string" ? source.text.split("\n").slice(0, 50).filter(text => text.includes("@")).map(text => mentionText(text)) : []);
      const wanted = [...new Set(ids)].filter(id => typeof id === "string" && id && !values.has(id)), sources = new Map();
      for (const id of wanted) { const source = record(api, "task", id)?.source; if (source?.path) sources.set(id, source); }
      // A re-send's row is keyed like a mention line's row plus the round: try each line of the page's records, latest rounds first.
      const resent = path => {
        if (pages.has(path)) return pages.get(path);
        const file = this.app.vault.getAbstractFileByPath(path), round = file ? notifyRound(this.app.metadataCache.getFileCache(file)?.frontmatter) : 0;
        const texts = new Set([...sources.values()].filter(source => source.path === path).flatMap(keys));
        let at;
        for (let r = round; r > 0 && r > round - 10; r--) for (const p of paths(path)) for (const key of texts) for (let k = 0; k < 5; k++) at = newest(index.ids.get(rowId(actor, "mention", p, key, k, r)), at);
        pages.set(path, at); return at;
      };
      for (const id of wanted) {
        const source = sources.get(id);
        let at;
        if (source) {
          const first = Number.isSafeInteger(source.line) ? source.line : -1, end = Number.isSafeInteger(source.endLine) ? Math.min(source.endLine, first + 50) : first;
          for (const p of paths(source.path)) {
            for (let line = first; line >= 0 && line <= end; line++) at = newest(index.lines.get(`${p}\u0000${line + 1}`), at);
            for (const key of keys(source)) for (let k = 0; k < 5; k++) at = newest(index.ids.get(rowId(actor, "mention", p, key, k)), at);
          }
          at = newest(resent(source.path), at);
        }
        if (!Number.isFinite(at)) {
          const reminder = this.reminderIds?.actor === actor ? this.reminderIds.map.get(id) : null, seen = reminder ? this.device.seen?.[reminder] : undefined;
          const receipt = reminder ? this.delivery?.receipt(actor, reminder)?.at : undefined;
          at = Number.isSafeInteger(seen) ? seen : Number.isSafeInteger(receipt) ? receipt : undefined;
        }
        values.set(id, Number.isFinite(at) ? at : null);
      }
      for (const id of ids) { const at = values.get(id); if (Number.isFinite(at)) times.set(id, at); }
    } catch { /* Board falls back to its own order. */ }
    return times;
  }
  // The reader's Git-feed mention rows by ID, by page line (stored and current path) and the earlier paths of moved pages.
  mentionRows(actor) {
    const ids = new Map(), lines = new Map(), origins = new Map(), newer = (map, key, at) => { if (!(map.get(key) >= at)) map.set(key, at); };
    for (const row of this.activity(actor)) {
      if (row.kind !== "mention" || !Number.isFinite(row.at)) continue;
      newer(ids, row.id, row.at);
      for (const path of new Set([row.path, row.origin])) if (path && row.line > 0) newer(lines, `${path}\u0000${row.line}`, row.at);
      if (row.origin && row.origin !== row.path) { if (!origins.has(row.path)) origins.set(row.path, new Set()); origins.get(row.path).add(row.origin); }
    }
    return { ids, lines, origins };
  }
  // Where a page that a row names lives now: the path itself while it exists, else where Identity's moves say the document
  // went (renames and folder moves, from Git and this session), else the stored path ("no longer available").
  livePath(path, api) {
    if (typeof path !== "string" || !path || this.app.vault.getAbstractFileByPath(path)) return path;
    try {
      const moves = api?.moves, found = moves?.version === 1 && typeof moves.resolve === "function" ? moves.resolve(path) : null;
      return typeof found === "string" && found && this.app.vault.getAbstractFileByPath(found) ? found : path;
    } catch { return path; }
  }
  // A row as it reads now: a moved page's row shows, opens and folds under the page's current path. The stored path stays
  // in `origin` (never saved), because Git reads (an edit's base text) and mention IDs use the path the row was made for.
  liveRow(row, api) {
    if (!row || ["notice", "release"].includes(row.kind)) return row;
    const path = this.livePath(row.path, api), paths = Array.isArray(row.paths) ? row.paths.map(item => this.livePath(item, api)) : row.paths;
    if (path === row.path && (!Array.isArray(paths) || paths.every((item, index) => item === row.paths[index]))) return row;
    const next = { ...row, origin: row.origin || row.path, path, ...(Array.isArray(paths) ? { paths } : {}) };
    for (const prefix of ["doc:", "thread:document:"]) if (path !== row.path && String(row.group).startsWith(`${prefix}${row.path}:`)) next.group = `${prefix}${path}${row.group.slice(prefix.length + row.path.length)}`;
    if (row.kind === "agent" && Array.isArray(paths) && row.group === `agent:page:${row.paths[0]}`) next.group = `agent:page:${paths[0]}`;
    return next;
  }
  markActivity(ids, read, actor = this.account?.login || this.provider?.()?.getActor?.()) {
    const store = this.store(actor), values = {}, target = read ? 1 : 0;
    for (const id of ids) if (HASH.test(id) && store.get(`r:${id}`) !== target) values[`r:${id}`] = target;
    if (Object.keys(values).length) store.setMany(values);
    if (ids.length) this.changed();
  }
  // A to-do's read mark follows the account: reading never completes it, so it stays listed until its work is done.
  todoRead(id, actor = this.account?.login) { return this.store(actor).get(`t:${id}`) === 1; }
  markTodos(ids, read, options = {}) {
    const actor = options.actor || this.account?.login || this.provider?.()?.getActor?.();
    const store = this.store(actor), values = {};
    for (const id of ids) if (HASH.test(id) && this.todoRead(id, actor) !== read) values[`t:${id}`] = read ? 1 : null;
    if (Object.keys(values).length) store.setMany(values);
    if (!options.quiet && (Object.keys(values).length || ids.length)) this.changed();
  }
  // "Mark all as read" on the To-do tab clears dots only; nothing is archived.
  async markAllTodosRead() {
    const { api, rows, actor } = await this.snapshot();
    const unreadIds = this.todoList(rows, api, actor, Date.now(), { record: false }).open.filter(row => !this.todoRead(row.id, actor)).map(row => row.id);
    if (unreadIds.length) this.markTodos(unreadIds, true, { actor });
  }
  // Archiving is an account mark, like reading: the work itself is untouched. It also clears the dot. Task and decision
  // to-dos are archived by subject too (kind, record and category), so a reminder that renews with a new ID (a deadline
  // that turns overdue, the next step of an unanswered vote) stays archived on every device.
  archiveTodos(ids, rows = [], actor = this.account?.login || this.provider?.()?.getActor?.()) {
    const store = this.store(actor), now = Date.now(), values = {}, byId = new Map(rows.map(row => [row.id, row]));
    for (const id of ids) {
      if (!HASH.test(id)) continue;
      if (store.get(`a:${id}`) === undefined) values[`a:${id}`] = now;
      const row = byId.get(id) || this.snapshotRow(id, store);
      const subject = row && subjectKey(row);
      if (subject && store.get(`as:${subject}`) === undefined) values[`as:${subject}`] = now;
    }
    this.markTodos(ids, true, { quiet: true, actor });
    if (Object.keys(values).length) store.setMany(values);
    this.changed();
  }
  restoreTodo(id, fallbackRow = null, actor = this.account?.login || this.provider?.()?.getActor?.()) {
    const store = this.store(actor), row = fallbackRow || this.snapshotRow(id, store), subject = row && subjectKey(row), values = {};
    if (store.get(`a:${id}`) !== undefined) values[`a:${id}`] = null;
    if (subject && store.get(`as:${subject}`) !== undefined) values[`as:${subject}`] = null;
    if (row?.kind === "page") {
      const api = this.provider?.(), who = actor || api?.getActor?.() || "";
      for (const oldId of this.priorPageIds(row, who, api)) if (store.get(`a:${oldId}`) !== undefined) values[`a:${oldId}`] = null;
    }
    if (Object.keys(values).length) store.setMany(values);
    this.changed();
  }
  pageTarget(path, api) {
    const live = this.livePath(path, api);
    if (typeof live !== "string" || !live) return "";
    return archivedPath(live, this.app) || protectedPath(live) ? "" : live;
  }
  priorPageIds(row, actor, api) {
    if (!row || row.kind !== "page" || !actor || typeof row.targetId !== "string" || !row.targetId) return [];
    const tag = row.category === "page-revise" ? "page-changes" : row.category === "page-rereview" ? "page-revised" : "page";
    let history = [];
    try { history = api?.moves?.history?.(row.targetId) || []; } catch { history = []; }
    const round = row.round > 1 || tag !== "page" ? [row.round || 1] : [], seen = new Set(), out = [];
    for (const move of Array.isArray(history) ? history : []) {
      const from = move?.from;
      if (typeof from !== "string" || !from || from === row.targetId || seen.has(from)) continue;
      seen.add(from);
      out.push(digest(JSON.stringify([actor, tag, from, ...round])));
      if (tag === "page" && round.length) out.push(digest(JSON.stringify([actor, tag, from])));
    }
    return out;
  }
  archivedAt(row, store = this.store(), { api = null, actor = "" } = {}) {
    const own = store.get(`a:${row.id}`), subject = subjectKey(row), shared = subject ? store.get(`as:${subject}`) : undefined;
    if (Number.isSafeInteger(own)) return own;
    if (Number.isSafeInteger(shared)) return shared;
    if (row?.kind === "page") {
      const resolvedApi = api || this.provider?.(), who = actor || this.account?.login || resolvedApi?.getActor?.() || "";
      for (const oldId of this.priorPageIds(row, who, resolvedApi)) {
        const prev = store.get(`a:${oldId}`);
        if (Number.isSafeInteger(prev)) return prev;
      }
    }
    return undefined;
  }
  // A shown to-do as the account remembers it (content-free) with this device's title for it, or null.
  snapshotRow(id, store = this.store()) {
    const value = store.get(`s:${id}`);
    if (!value || typeof value !== "object") return null;
    return snapshotOf(id, { ...value, title: this.device.titles[id] || value.title || "", at: store.stamp(`s:${id}`) || Date.now() });
  }
  // The To-do tab's rows. Listed reminders are open unless archived. A row shown before and no longer listed (its task
  // done or reassigned, its vote cast or closed, its review approved, its thread resolved, its record deleted) stays open
  // with its state until it is archived, unless a new reminder about the same subject replaced it. Acknowledged reminders
  // read as archived. Archive marks of listed to-dos never expire (they are refreshed while listed); snapshots and the
  // archive marks of to-dos that are no longer listed last 30 days. Release to-dos complete by themselves and leave.
  // `record: false` computes the same lists without any write (no snapshots, touches, prunes or titles): the status bar
  // count reads it, so counting never adds account-state writes or Git commits. Only the tab's own render records.
  todoList(rows, api, actor, now = Date.now(), { record: keep = true } = {}) {
    const store = this.store(actor), rev = this.markRevision || 0, memo = this.todoListMemo;
    if (memo && memo.rows === rows && memo.api === api && memo.actor === actor && memo.store === store
      && memo.epoch === this.epoch && memo.rev === rev && Math.abs(now - memo.now) < 30000 && (memo.recorded || !keep)) {
      return memo.result;
    }
    const listed = this.todos(rows), acknowledged = rows.filter(row => row.acknowledged && !isNews(row));
    const pageOf = path => this.pageTarget(path, api) || path;
    const subject = row => `${row.kind}:${row.kind === "page" ? pageOf(row.targetId) : row.targetId}`;
    const subjects = new Set([...listed, ...acknowledged].map(subject)), ids = new Set([...listed, ...acknowledged].map(row => row.id));
    const titles = { ...this.device.titles }, writes = {};
    let titlesDirty = false;
    const remember = row => {
      if (row.kind === "release") return;
      const next = snapshotOf(row.id, { ...row, at: now });
      if (!next) return;
      // Compared without regard to key order. A value that differs is written only when this device's own last write
      // differs too: devices on builds that compute other fields never rewrite each other's snapshot back and forth (0.1.0).
      const shared = shareable(next), wanted = sortedJson(shared), key = `s:${row.id}`;
      if (sortedJson(store.get(key)) === wanted) { if (keep) store.touch(key); }
      else if (sortedJson(store.own?.get?.(key)?.value) !== wanted) writes[key] = shared;
      if (next.title && titles[row.id] !== next.title) { titles[row.id] = next.title; titlesDirty = true; }
    };
    const open = [], done = [];
    for (const row of listed) {
      remember(row);
      const archivedAt = this.archivedAt(row, store, { api, actor });
      if (archivedAt !== undefined) {
        // Still listed (or renamed from an archived page review): preserve the archive mark under the current row ID.
        if (keep) {
          if (store.get(`a:${row.id}`) === undefined) writes[`a:${row.id}`] = archivedAt;
          else store.touch(`a:${row.id}`);
          const key = subjectKey(row); if (key) store.touch(`as:${key}`);
        }
        done.push({ ...row, archivedAt });
      } else {
        if (keep && row.kind === "page" && store.get(`t:${row.id}`) === undefined && this.priorPageIds(row, actor, api).some(oldId => store.get(`t:${oldId}`) === 1)) {
          writes[`t:${row.id}`] = 1;
        }
        open.push(row);
      }
    }
    for (const row of acknowledged) {
      remember({ ...row, acknowledged: true });
      const archivedAt = this.archivedAt(row, store, { api, actor }) ?? store.stamp(`s:${row.id}`);
      if (archivedAt && now - archivedAt < ARCHIVE_KEEP) done.push({ ...row, archivedAt });
    }
    const kept = [];
    for (const [key] of store.entries("s:")) {
      const id = key.slice(2);
      if (ids.has(id) || !HASH.test(id)) continue;
      const item = this.snapshotRow(id, store);
      if (!item) continue;
      const archivedAt = this.archivedAt(item, store, { api, actor }), seen = store.stamp(key), stale = now - (archivedAt ?? seen) >= ARCHIVE_KEEP;
      const dropSnapshot = () => { writes[key] = null; if (titles[id]) { delete titles[id]; titlesDirty = true; } };
      const drop = () => { dropSnapshot(); if (store.get(`a:${id}`) !== undefined) writes[`a:${id}`] = null; };
      if (stale || subjects.has(subject(item)) || item.kind === "release") { drop(); continue; }
      // A page moved into Archive/ or hidden folders leaves the open/ended list without wiping its archive mark, so a
      // later restore out of Archive/ does not revive a previously archived review reminder.
      if (item.kind === "page") {
        const rawLive = this.livePath(item.targetId, api);
        if (rawLive && (archivedPath(rawLive, this.app) || protectedPath(rawLive))) { dropSnapshot(); continue; }
      }
      // A mention (or news) shown as a to-do by an earlier build is not a to-do any more. Its snapshot stays until it
      // expires (a device on an earlier build would only write it again), and its archive mark keeps it read in Activity.
      if (isNews(item)) continue;
      // A to-do whose subject is gone (a deleted task, decision, comment or page) leaves at once, archived or not. Its
      // snapshot and archive mark go when the deletion is certain (deleteConfirmed); a record that is only missing for
      // a moment (a rescan) keeps them, and its to-do comes back with it.
      const ended = this.endState(item, api, actor);
      if (ended === "removed") { if (this.deleteConfirmed(item, api)) drop(); continue; }
      const livePage = item.kind === "page" ? this.pageTarget(item.targetId, api) : "";
      const resolvedItem = livePage && livePage !== item.targetId ? { ...item, origin: item.origin || item.targetId, targetId: livePage, sourcePath: livePage, title: livePage.split("/").at(-1).replace(/\.md$/i, "") } : item;
      kept.push(item);
      // A reminder acknowledged through Identity is archived there (no Restore here) and keeps its snapshot's time.
      if (resolvedItem.acknowledged) done.push({ ...resolvedItem, archivedAt: archivedAt ?? seen, ended });
      else if (archivedAt !== undefined) done.push({ ...resolvedItem, archivedAt, ended });
      else open.push({ ...resolvedItem, ended });
    }
    if (kept.length > SNAPSHOT_MAX) for (const item of kept.sort((a, b) => b.at - a.at).slice(SNAPSHOT_MAX)) writes[`s:${item.id}`] = null;
    if (keep && Object.keys(writes).length) { try { store.setMany(writes); } catch (error) { console.error("Orbit Notify", error); } }
    if (keep && titlesDirty) this.saveDevice({ titles: Object.fromEntries(Object.entries(titles).slice(-SNAPSHOT_MAX)) }, { quiet: true });
    const result = { open, archived: done.sort((a, b) => b.archivedAt - a.archivedAt) };
    this.todoListMemo = { rows, api, actor, store, epoch: this.epoch, rev: this.markRevision || 0, now, recorded: keep, result };
    return result;
  }
  // Whether a removed subject is certainly gone, not just unread for a moment: a page or task note that no longer exists
  // in the vault, or a decision or comment thread hidden by its deletion receipt.
  deleteConfirmed(item, api) {
    // A page that Identity's document lifecycle records as deleted may be restored: its marks stay until they expire.
    const missing = path => typeof path === "string" && Boolean(path) && !this.app.vault.getAbstractFileByPath(path) && !deletedDocument(this.app, path);
    if (item.kind === "page") {
      const resolved = this.livePath(item.targetId, api);
      return !archivedPath(resolved, this.app) && !protectedPath(resolved) && missing(resolved);
    }
    if (item.kind === "task") return missing(item.sourcePath) || this.gone(api, "task", item.targetId, false, "");
    if (item.kind === "decision") return this.gone(api, "decision", item.targetId, false, "");
    if (item.kind === "document") return this.gone(api, "comment", item.targetId, false, "") || Boolean(item.commentId && (this.gone(api, "comment", item.commentId, false, "") || record(api, "comment", item.commentId)?.values?.deleted === true));
    return false;
  }
  // Why a to-do that is no longer listed went away, from the live records.
  endState(item, api, actor) {
    const id = item.targetId;
    if (item.kind === "sync") return "completed";
    if (item.kind === "page") {
      const resolved = this.pageTarget(id, api);
      if (!resolved || !this.app.vault.getAbstractFileByPath(resolved)) return "removed";
      // The review moved on (a verdict, a revision, a new round): not "completed", the card shows where it is now. A page
      // that is no longer under review has ended.
      const review = this.review(api, resolved);
      if (!review) return "ended";
      // A reader who is no longer one of its reviewers, authors or its requester is not part of the review any more.
      const owner = review.decisionId ? record(api, "decision", review.decisionId)?.values?.owner : "";
      return [...(review.reviewers || []), ...(review.authors || []), owner].includes(actor) ? "review" : "unassigned";
    }
    if (item.kind === "task") {
      const task = record(api, "task", id);
      if (!task) return "removed";
      if (task.values?.status === "canceled" || task.values?.archived) return "ended";
      if (task.values?.status === "done" || CANDIDATES.has(item.category)) return "completed";
      // An acceptance that left without the task being done (it went back to its assignees) has ended; a task submitted
      // for acceptance has handed in the assignee's part (the owner's acceptance to-do takes over).
      if (isAcceptance(item)) return "ended";
      if (task.values?.status === "in-review") return "submitted";
      return (task.assignees || [task.values?.assignee]).includes(actor) ? "completed" : "unassigned";
    }
    if (item.kind === "decision") {
      const decision = record(api, "decision", id);
      if (!decision || this.gone(api, "decision", id, false, "")) return "removed";
      // A document-bound decision of a deleted page leaves like a deleted subject; its snapshot stays (deleteConfirmed),
      // so a restored page brings the to-do back.
      if (!decision.archived && boundDecision(this.app, decision)) return "removed";
      if (item.category === "vote" && record(api, "ballot", `${id}--${actor}`)) return "completed";
      if (decision.values?.status === "closed" || decision.archived) return "ended";
      if (Array.isArray(decision.values?.eligible) && decision.values.eligible.length && !decision.values.eligible.includes(actor)) return "unassigned";
      return "completed";
    }
    if (item.kind === "document") {
      const root = record(api, "comment", id), comment = item.commentId ? record(api, "comment", item.commentId) : root;
      if (!root || !comment || comment.values?.deleted || this.gone(api, "comment", id, false, "")) return "removed";
      // A thread on a page that is deleted now leaves too; its snapshot stays until the page comes back or it expires.
      if (deletedThread(this.app, id)) return "removed";
      return "completed";
    }
    return "ended";
  }
  // Pending to-dos: acknowledged ones (an earlier build's "Remove from To-do") stay hidden, and mentions are not to-dos
  // (Activity shows them).
  todos(rows) { return rows.filter(row => !row.acknowledged && !isNews(row)); }
}
module.exports = { Lists };
