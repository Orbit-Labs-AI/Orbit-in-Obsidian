"use strict";
const { createHash } = require("crypto");
const { memberList, record, fileOf, commentRef, safely } = require("./common");
const { activitySection, todoSection, MENTION_CATEGORIES, MENTION_REASONS } = require("../../orbit-collab-core/notify-sections");

const reqErr = () => require("../../orbit-core/runtime/request-errors");
const ids = () => require("../../orbit-core/collab/identities");
const noticesModel = () => require("../../orbit-core/collab/notices");
const agentId = () => require("../../orbit-core/collab/agent-identity");

const BOARD_BYTES_MAX = 32768;
const BOARD_ORDERS = Object.freeze(["newest", "oldest"]), BOARD_SCOPES = Object.freeze(["mine", "member", "sent", "all"]);
const CURSOR = /^(n|o):(\d{1,16}):([A-Za-z0-9._:-]{1,160})$/, ITEM_ID = /^[A-Za-z0-9._:-]{1,160}$/;
const READ_PREFIX = "ia:", SEEN_PREFIX = "ix:", SYSTEM_SENDER = Object.freeze({ key: "orbit", system: true });
const refuse = (msg, code = "INVALID_ARGUMENT") => reqErr().requestRefusal(msg, code);
const iso = t => (Number.isFinite(t) && t > 0 ? new Date(t).toISOString() : "");
const oneLine = (s, max) => Array.from(String(s || "").replace(/\s+/g, " ").trim()).slice(0, max).join("");
const jsonBytes = item => Buffer.byteLength(JSON.stringify(item.out ?? item));

const encodeCursor = (order, item) => `${order === "oldest" ? "o" : "n"}:${Math.max(0, Math.trunc(item.time))}:${item.id}`;
function decodeCursor(text) {
  if (text == null || text === "") return null;
  const m = typeof text === "string" ? CURSOR.exec(text) : null;
  return m ? { order: m[1] === "o" ? "oldest" : "newest", time: Number(m[2]), id: m[3] } : undefined;
}
const compare = (order, a, b) => (
  order === "oldest"
    ? a.time - b.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    : b.time - a.time || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
);

function pageOf(items, { order = "newest", limit = 20, cursor = null, maxBytes = BOARD_BYTES_MAX, sizeOf = jsonBytes } = {}) {
  const sorted = [...items].sort((a, b) => compare(order, a, b));
  const start = cursor ? sorted.findIndex(i => compare(order, i, cursor) > 0) : 0;
  const rest = start < 0 ? [] : sorted.slice(start), page = [];
  let bytes = 2;
  for (const item of rest) {
    if (page.length >= limit) break;
    const size = sizeOf(item) + (page.length ? 1 : 0);
    if (page.length && bytes + size > maxBytes) break;
    page.push(item);
    bytes += size;
  }
  const remaining = rest.length - page.length;
  return {
    items: page, next: remaining > 0 && page.length ? encodeCursor(order, page.at(-1)) : null,
    remaining, bytes, trimmed: remaining > 0 && page.length < limit,
  };
}

function boardQuery(input, fail) {
  const scope = input.scope ?? "all", order = input.order ?? "newest", limit = input.limit ?? 20;
  if (!BOARD_SCOPES.includes(scope)) throw fail(`scope must be one of ${BOARD_SCOPES.join(", ")}.`);
  if (!BOARD_ORDERS.includes(order)) throw fail("order must be newest or oldest.");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw fail("limit must be 1–100.");
  const cursor = decodeCursor(input.cursor);
  if (cursor === undefined) throw fail("cursor must be the next value of an earlier notify.board answer.");
  if (cursor && cursor.order !== order) throw fail("The cursor belongs to the other order.");
  if (input.unread !== undefined && typeof input.unread !== "boolean") throw fail("unread must be true or false.");
  const kinds = input.kind === undefined ? null : Array.isArray(input.kind) ? input.kind : [input.kind];
  if (kinds && (!kinds.length || kinds.length > 20 || kinds.some(k => typeof k !== "string" || !/^[a-z][a-z-]{0,31}$/.test(k)))) {
    throw fail("kind must be a kind or a list of kinds.");
  }
  for (const name of ["path", "thread"]) {
    if (input[name] !== undefined && (typeof input[name] !== "string" || !input[name] || input[name].length > 1024)) {
      throw fail(`${name} must be a nonempty string.`);
    }
  }
  return {
    scope, order, limit, cursor, unread: input.unread === true,
    kinds: kinds ? new Set(kinds) : null, path: input.path || "", thread: input.thread || "",
  };
}

const filterItems = (items, q) => items.filter(i => (
  (q.scope === "all" || i.scopes.has(q.scope)) && (!q.unread || !i.out.read)
  && (!q.kinds || q.kinds.has(i.out.kind)) && (!q.path || i.paths.includes(q.path)) && (!q.thread || i.thread === q.thread)
));

function identityOut(identity) {
  if (!identity) return null;
  const out = { key: ids().identityKey(identity), login: identity.login };
  if (identity.agent !== null) out.agent = identity.agent === "*" ? "*" : { harness: identity.agent.harness, model: identity.agent.model };
  return out;
}

function rowKind(row, todo) {
  if (todo) return row.kind === "page" ? "review" : row.kind === "document" ? "comment" : row.kind || "task";
  if (MENTION_CATEGORIES.includes(row.category) || MENTION_REASONS.includes(row.reason)) return row.reason === "decision-request" ? "request" : "mention";
  return row.kind === "summary" ? "edit" : row.kind === "notice" ? "orbit" : row.kind || "orbit";
}

class AgentBoard {
  requestIdentity(input, actor) {
    if (input.agent === undefined) return ids().memberIdentity(actor);
    const agent = agentId().normalizeAgent(input.agent);
    if (!agent) throw refuse(agentId().INVALID_AGENT);
    const id = ids().parseIdentity({ login: actor, agent });
    if (!id) throw refuse(ids().INVALID_IDENTITY);
    return id;
  }
  identityHash(id) { return createHash("sha256").update(ids().identityId(id)).digest("hex").slice(0, 16); }
  agentReadKey(id, itemId) { return `${READ_PREFIX}${this.identityHash(id)}:${itemId}`; }
  rememberIdentity(store, id) {
    const key = `${SEEN_PREFIX}${this.identityHash(id)}`;
    safely(() => { if (!store.get(key) || Date.now() - store.stamp(key) > 86400000) store.set(key, ids().serializeIdentity(id)); });
  }
  async boardContext(input) {
    if (!this.delivery) throw refuse("Notification state is unavailable. Review Orbit Notify before reading the board.", "NOT_READY");
    const api = this.provider(), actor = api?.getActor?.();
    if (!actor || !this.current(actor, api)) throw refuse(`No current Orbit identity: enable Orbit Identity with the operator's Git identity and resolve its diagnostics before ${input.operation}.`, "NOT_READY");
    const identity = this.requestIdentity(input, actor), snap = await this.snapshot();
    await this.notices();
    try { await this.warmCommentThreads?.([...this.activityMap(actor, snap.api, snap.rows).values(), ...this.todos(snap.rows)], { waitMs: 1500 }); } catch {}
    const store = this.store(actor);
    if (identity.agent !== null) this.rememberIdentity(store, identity);
    return { actor, api: snap.api, rows: snap.rows, identity, store };
  }
  boardEntries({ actor, api, rows, identity, store }) {
    const I = ids(), N = noticesModel(), me = I.memberIdentity(actor), agent = identity.agent !== null, now = Date.now(), entries = [];
    const readFor = (id, fb) => (agent ? store.get(this.agentReadKey(identity, id)) !== undefined : fb());
    for (const item of require("./notices").Notices.prototype.visibleNotices.call(this, actor, store, now, { agent })) {
      const { record: n, addr, recipients, senders, system, toMe, mine, row } = item;
      const sent = !system && (agent ? N.sentByIdentity(n, identity, addr) : mine);
      const scopes = new Set([...((agent ? I.addressedTo(recipients, identity) : toMe) ? ["mine"] : []), ...(toMe ? ["member"] : []), ...(sent ? ["sent"] : [])]);
      entries.push({
        id: n.id, time: Date.parse(n.at), scopes, paths: n.paths || [], thread: "", row: row?.id || "", notice: n, recipients,
        out: {
          id: n.id, source: "notice", kind: N.forEveryone(n) ? "announcement" : "message", at: n.at,
          from: system ? SYSTEM_SENDER : identityOut(senders[0]),
          ...(!system && senders.length > 1 ? { senders: senders.map(identityOut) } : {}),
          to: recipients.map(identityOut), title: n.title || "", summary: oneLine(n.title || n.body, 200),
          ...(n.paths?.length ? { paths: [...n.paths] } : {}),
          ...(n.tasks?.length ? { tasks: [...n.tasks] } : {}),
          ...(n.decisions?.length ? { decisions: [...n.decisions] } : {}),
          expires: n.expires || "", read: sent || readFor(n.id, () => item.read),
        },
      });
    }
    const todos = this.todos(rows), times = todos.length ? this.arrivals(actor, todos, { record: false }) : null;
    const all = [...this.activityMap(actor, api, rows).values()].map(r => [r, false]).concat(todos.map(r => [r, true]));
    for (const [row, todo] of all) {
      if (!todo && /^(?:message|agent:notice):/.test(String(row.group || ""))) continue;
      const link = commentRef(row), model = link ? this.threadCache?.models.get(link.topicId)?.model : null;
      const comment = model && link.commentId ? model.comments?.find(i => i.id === link.commentId) : null;
      const sender = comment ? I.identityOfAuthors(comment.authors, comment.agent || null, comment.author) : row.kind === "notice" ? null : I.identityOfAuthors(null, null, row.sender || "");
      const from = row.kind === "notice" ? SYSTEM_SENDER
        : sender && row.agent === true && sender.agent === null ? identityOut(I.parseIdentity({ login: sender.login, agent: "*" })) : identityOut(sender);
      const path = row.path || row.sourcePath || (row.kind === "page" ? row.targetId : "") || "";
      const time = Number(row.at) || (todo && times.get(row.id)) || 0;
      const task = row.kind === "task" || row.kind === "assignment" ? row.targetId || (row.topicKind === "task" ? row.topicId : "") : "";
      entries.push({
        id: row.id, time, scopes: new Set(["member"]), paths: path ? [path] : [],
        thread: link?.topicId || "", row: row.id, notice: null, recipients: [me],
        out: {
          id: row.id, source: todo ? "todo" : "activity", kind: rowKind(row, todo), section: todo ? todoSection(row) || "tasks" : activitySection(row),
          at: iso(time), from, to: [identityOut(me)], ...(path ? { path } : {}),
          ...(link ? { thread: link.topicId, ...(link.commentId ? { comment: link.commentId } : {}), ...(model?.state ? { threadState: model.state } : {}) } : {}),
          ...(task ? { task } : {}),
          ...(row.kind === "decision" ? { decision: row.targetId || row.decisionId || "" } : {}),
          ...(row.kind === "page" ? { review: path } : {}),
          read: readFor(row.id, () => (todo ? this.todoRead(row.id, actor) : row.read === true)),
        },
      });
    }
    return entries;
  }
  async boardRequest(input) {
    const query = boardQuery(input, m => refuse(m)), ctx = await this.boardContext(input);
    const matching = filterItems(this.boardEntries(ctx), query), page = pageOf(matching, query);
    return {
      identity: identityOut(ctx.identity), scope: query.scope, order: query.order, total: matching.length,
      unread: matching.filter(e => !e.out.read).length, items: page.items.map(e => e.out), next: page.next, remaining: page.remaining,
      ...(page.trimmed ? { note: `The page was cut at ${BOARD_BYTES_MAX} bytes; call notify.board again with cursor to read the next items.` } : {}),
    };
  }
  async getRequest(input) {
    if (typeof input.id !== "string" || !ITEM_ID.test(input.id)) throw refuse("id must name one item of notify.board.");
    const ctx = await this.boardContext(input), entry = this.boardEntries(ctx).find(i => i.id === input.id);
    if (!entry) throw refuse("This item is not on the board of this identity.", "NOT_FOUND");
    const { api } = ctx, out = { ...entry.out };
    const info = (kind, id) => { const r = record(api, kind, id); return r ? { title: r.values?.title || "", status: r.values?.status || "" } : { missing: true }; };
    if (entry.notice) {
      out.body = entry.notice.body;
      out.paths = (entry.notice.paths || []).map(p => {
        const rev = this.review(api, p);
        return { path: p, exists: Boolean(fileOf(this.app, p)), ...(rev ? { review: rev.state || "" } : {}) };
      });
      out.tasks = (entry.notice.tasks || []).map(id => {
        const tk = record(api, "task", id);
        return tk ? { id, title: tk.values?.title || "", status: tk.values?.status || "", assignees: [...(tk.assignees || tk.values?.assignees || [])] } : { id, missing: true };
      });
      out.decisions = (entry.notice.decisions || []).map(id => ({ id, ...info("decision", id) }));
    }
    if (entry.thread) out.thread = await this.threadOut(entry.thread, out.comment || entry.thread);
    if (typeof out.task === "string" && out.task) out.taskInfo = info("task", out.task);
    if (typeof out.decision === "string" && out.decision) out.decisionInfo = info("decision", out.decision);
    if (out.review) { const rev = this.review(api, out.review); out.reviewInfo = rev ? { state: rev.state || "", round: rev.round ?? null } : { missing: true }; }
    return out;
  }
  async threadOut(id, selected) {
    const comments = this.commentsPluginApi?.();
    const model = comments ? await Promise.resolve().then(() => comments.thread(id)).catch(() => null) : null;
    if (!model) return { id, available: false };
    const I = ids(), visible = (model.comments || []).filter(i => !i.deleted);
    const target = visible.find(i => i.id === selected);
    let remaining = Math.max(0, BOARD_BYTES_MAX - Buffer.byteLength(String(target?.body || "")));
    const textOf = comment => {
      const body = String(comment.body || "");
      if (comment === target) return { body };
      const size = Buffer.byteLength(body);
      if (size <= remaining) { remaining -= size; return { body }; }
      let end = 0;
      for (const char of body) {
        const bytes = Buffer.byteLength(char);
        if (bytes > remaining) break;
        end += char.length;
        remaining -= bytes;
      }
      return { body: body.slice(0, end), truncated: true, length: body.length };
    };
    return {
      id, available: true, path: model.path || "", state: model.state || "", deleted: Boolean(model.deleted),
      quote: model.anchor?.quote || model.anchor?.original || "",
      headings: (model.anchor?.headings || []).map(i => (typeof i === "string" ? i : i?.text || "")).filter(Boolean),
      line: model.anchor?.startLine ?? null,
      comments: visible.map(i => ({
        id: i.id, parent: i.parentId || "", from: identityOut(I.identityOfAuthors(i.authors, i.agent || null, i.author)),
        at: i.createdAt || "", ...textOf(i),
      })),
    };
  }
  async ackRequest(input) {
    if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 500 || input.ids.some(id => typeof id !== "string" || !ITEM_ID.test(id))) {
      throw refuse("ids must list 1–500 item IDs of notify.board.");
    }
    const read = input.read !== false, ctx = await this.boardContext(input), entries = new Map(this.boardEntries(ctx).map(e => [e.id, e]));
    const wanted = [...new Set(input.ids)].filter(id => entries.has(id)), unknown = input.ids.length - wanted.length;
    if (ctx.identity.agent === null) {
      const rows = wanted.map(id => entries.get(id).row).filter(Boolean);
      return { identity: identityOut(ctx.identity), updated: rows.length ? (await this.markReadIds(rows, read)).updated : 0, unknown };
    }
    const writes = {};
    for (const id of wanted) {
      const key = this.agentReadKey(ctx.identity, id);
      if (read !== (ctx.store.get(key) !== undefined)) writes[key] = read ? 1 : null;
    }
    const updated = Object.keys(writes).length;
    if (updated) ctx.store.setMany(writes);
    return { identity: identityOut(ctx.identity), updated, unknown };
  }
  collectAgents(store) {
    const I = ids(), N = noticesModel(), found = new Map();
    const add = id => { if (id && id.agent !== null && id.login !== "*" && id.agent !== "*") found.set(I.identityId(id), id); };
    safely(() => {
      for (const v of store.entries(SEEN_PREFIX).values()) {
        add(I.storedIdentity(v && Object.hasOwn(v, "device") && Object.hasOwn(v, "value") ? v.value : v));
      }
    });
    for (const { record: n, addresses } of this.noticesMemo?.list || []) {
      for (const id of [...N.noticeSenders(n, addresses || null), ...N.noticeRecipients(n, addresses || null)]) add(id);
    }
    for (const { model } of this.threadCache?.models.values() || []) {
      for (const c of model?.comments || []) add(I.identityOfAuthors(c.authors, c.agent || null, c.author));
    }
    return [...found.values()].sort((a, b) => I.identityKey(a).localeCompare(I.identityKey(b)));
  }
  knownIdentities() {
    const api = this.provider?.(), actor = api?.getActor?.() || "";
    const members = memberList(api).map(m => ({ login: m.id, name: m.values?.label || m.name || m.id }));
    const logins = new Set(members.map(m => m.login));
    return { actor, members, agents: this.collectAgents(this.store(actor)).filter(id => logins.has(id.login)) };
  }
  async identitiesRequest(input) {
    const ctx = await this.boardContext(input);
    const members = memberList(ctx.api).map(m => ({ login: m.id, name: m.name || m.displayName || m.id }));
    return {
      you: identityOut(ctx.identity), members, agents: this.collectAgents(ctx.store).map(identityOut),
      patterns: { member: "<login>", agent: "<login>@<harness>@<model>", everyAgentOf: "<login>@*", anyMember: "*@<harness>@<model>", everyone: "*" },
    };
  }
}

module.exports = { AgentBoard, decodeCursor, pageOf, boardQuery };
