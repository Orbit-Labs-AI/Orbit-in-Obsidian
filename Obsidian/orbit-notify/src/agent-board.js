"use strict";
const { createHash } = require("crypto");
const { memberList, record, safely } = require("./common");
const { activitySection, todoSection, MENTION_CATEGORIES, MENTION_REASONS } = require("../../orbit-collab-core/notify-sections");

const requestErrors = () => require("../../orbit-core/runtime/request-errors");
const identities = () => require("../../orbit-core/collab/identities");
const noticesModel = () => require("../../orbit-core/collab/notices");
const agentIdentity = () => require("../../orbit-core/collab/agent-identity");
const pages = () => require("./board-page");

const READ_PREFIX = "ia:", SEEN_PREFIX = "ix:", SEEN_REFRESH_MS = 86400000, SUMMARY_MAX = 200, COMMENT_MAX = 2000;
const ITEM_ID = /^[A-Za-z0-9._:-]{1,160}$/, SYSTEM_SENDER = Object.freeze({ key: "orbit", system: true });
const refuse = (msg, code = "INVALID_ARGUMENT") => requestErrors().requestRefusal(msg, code);
const iso = time => (Number.isFinite(time) && time > 0 ? new Date(time).toISOString() : "");
const oneLine = (text, max) => String(text || "").replace(/\s+/g, " ").trim().slice(0, max);

function identityOut(identity) {
  if (!identity) return null;
  const out = { key: identities().identityKey(identity), login: identity.login };
  if (identity.agent !== null) out.agent = identity.agent === "*" ? "*" : { harness: identity.agent.harness, model: identity.agent.model };
  return out;
}

function rowKind(row, todo) {
  if (todo) return row.kind === "page" ? "review" : row.kind === "document" ? "comment" : row.kind || "task";
  if (MENTION_CATEGORIES.includes(row.category) || MENTION_REASONS.includes(row.reason)) return row.reason === "decision-request" ? "request" : "mention";
  return row.kind === "summary" ? "edit" : row.kind === "notice" ? "orbit" : row.kind || "orbit";
}

function threadOf(row) {
  if (row.kind === "comment" && row.topicKind === "document" && row.topicId) return { thread: row.topicId, comment: row.commentId || "" };
  const r = row.reminder || row;
  return r.kind === "document" && r.commentId && r.targetId ? { thread: r.targetId, comment: r.commentId } : null;
}

class AgentBoard {
  requestIdentity(input, actor) {
    if (input.agent === undefined) return identities().memberIdentity(actor);
    const agent = agentIdentity().normalizeAgent(input.agent);
    if (!agent) throw refuse(agentIdentity().INVALID_AGENT);
    const id = identities().parseIdentity({ login: actor, agent });
    if (!id) throw refuse(identities().INVALID_IDENTITY);
    return id;
  }
  identityHash(id) { return createHash("sha256").update(identities().identityId(id)).digest("hex").slice(0, 16); }
  agentReadKey(id, itemId) { return `${READ_PREFIX}${this.identityHash(id)}:${itemId}`; }
  rememberIdentity(store, id) {
    const key = `${SEEN_PREFIX}${this.identityHash(id)}`;
    safely(() => { if (!store.get(key) || Date.now() - store.stamp(key) > SEEN_REFRESH_MS) store.set(key, identities().serializeIdentity(id)); });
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
    const I = identities(), N = noticesModel(), me = I.memberIdentity(actor), agent = identity.agent !== null, now = Date.now(), entries = [];
    const readFor = (id, memberRead) => (agent ? store.get(this.agentReadKey(identity, id)) !== undefined : memberRead());
    for (const { path, record: n, addresses } of this.noticesMemo?.list || []) {
      if (N.shownUntil(n) <= now) continue;
      const recipients = N.noticeRecipients(n, addresses || null), senders = N.noticeSenders(n, addresses || null);
      const sys = N.systemNotice(n), toMember = I.addressedTo(recipients, me), toAgents = N.toAgentsOf(recipients, actor), byMember = !sys && (n.by === actor || N.sentByMember(n, actor, addresses || null));
      if (!toMember && !toAgents && !byMember) continue;
      const sent = !sys && (agent ? N.sentByIdentity(n, identity, addresses || null) : byMember);
      const scopes = new Set([...(agent ? (I.addressedTo(recipients, identity) ? ["mine"] : []) : (toMember ? ["mine"] : [])), ...(toMember ? ["member"] : []), ...(sent ? ["sent"] : [])]);
      const row = agent ? null : this.noticeRowOf(actor, path, n, recipients);
      const read = sent || readFor(n.id, () => (row ? this.activityRead({ id: row.id, at: row.at }, store) : true));
      entries.push({
        id: n.id, time: Date.parse(n.at), scopes, paths: n.paths || [], thread: "", row: row?.id || "", notice: n, recipients,
        out: {
          id: n.id, source: "notice", kind: N.forEveryone(n) ? "announcement" : "message", at: n.at,
          from: sys ? SYSTEM_SENDER : identityOut(senders[0]), ...(!sys && senders.length > 1 ? { senders: senders.map(identityOut) } : {}),
          to: recipients.map(identityOut), title: n.title || "", summary: oneLine(n.title || n.body, SUMMARY_MAX),
          ...(n.paths?.length ? { paths: [...n.paths] } : {}), ...(n.tasks?.length ? { tasks: [...n.tasks] } : {}),
          ...(n.decisions?.length ? { decisions: [...n.decisions] } : {}), expires: n.expires || "", read,
        },
      });
    }
    const memberRows = [...this.activityMap(actor, api, rows).values()].map(r => [r, false]).concat(this.todos(rows).map(r => [r, true]));
    for (const [row, todo] of memberRows) {
      if (!todo && (String(row.group || "").startsWith("message:") || String(row.group || "").startsWith("agent:notice:"))) continue;
      const link = threadOf(row), model = link ? this.threadCache?.models.get(link.thread)?.model : null;
      const comment = model && link.comment ? model.comments?.find(i => i.id === link.comment) : null;
      const sender = comment ? I.identityOfAuthors(comment.authors, comment.agent || null, comment.author) : row.kind === "notice" ? null : I.identityOfAuthors(null, null, row.sender || "");
      const from = row.kind === "notice" ? SYSTEM_SENDER : sender && row.agent === true && sender.agent === null ? identityOut(I.parseIdentity({ login: sender.login, agent: "*" })) : identityOut(sender);
      const path = row.path || row.sourcePath || (row.kind === "page" ? row.targetId : "") || "";
      entries.push({
        id: row.id, time: Number(row.at) || 0, scopes: new Set(["member"]), paths: path ? [path] : [], thread: link?.thread || "", row: row.id, notice: null, recipients: [me],
        out: {
          id: row.id, source: todo ? "todo" : "activity", kind: rowKind(row, todo), section: todo ? todoSection(row) || "tasks" : activitySection(row),
          at: iso(Number(row.at)), from, to: [identityOut(me)], ...(path ? { path } : {}),
          ...(link ? { thread: link.thread, ...(link.comment ? { comment: link.comment } : {}), ...(model?.state ? { threadState: model.state } : {}) } : {}),
          ...(row.kind === "task" || row.kind === "assignment" ? { task: row.targetId || "" } : {}),
          ...(row.kind === "decision" ? { decision: row.targetId || row.decisionId || "" } : {}),
          ...(row.kind === "page" ? { review: path } : {}),
          read: readFor(row.id, () => (todo ? this.todoRead(row.id, actor) : row.read === true)),
        },
      });
    }
    return entries;
  }

  async boardRequest(input) {
    const P = pages(), query = P.boardQuery(input, m => refuse(m)), ctx = await this.boardContext(input);
    const matching = P.filterItems(this.boardEntries(ctx), query), page = P.pageOf(matching, query);
    return {
      identity: identityOut(ctx.identity), scope: query.scope, order: query.order, total: matching.length,
      unread: matching.filter(e => !e.out.read).length, items: page.items.map(e => e.out), next: page.next, remaining: page.remaining,
      ...(page.trimmed ? { note: `The page was cut at ${P.BOARD_BYTES_MAX} bytes; call notify.board again with cursor to read the next items.` } : {}),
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
      out.paths = (entry.notice.paths || []).map(p => ({ path: p, exists: Boolean(this.app.vault.getAbstractFileByPath(p)), ...(this.review(api, p) ? { review: this.review(api, p).state || "" } : {}) }));
      out.tasks = (entry.notice.tasks || []).map(id => { const tk = record(api, "task", id); return tk ? { id, title: tk.values?.title || "", status: tk.values?.status || "", assignees: [...(tk.assignees || tk.values?.assignees || [])] } : { id, missing: true }; });
      out.decisions = (entry.notice.decisions || []).map(id => { const d = record(api, "decision", id); return d ? { id, title: d.values?.title || "", status: d.values?.status || "" } : { id, missing: true }; });
    }
    if (entry.thread) out.thread = await this.threadOut(entry.thread);
    if (out.task && typeof out.task === "string") out.taskInfo = info("task", out.task);
    if (out.decision && typeof out.decision === "string") out.decisionInfo = info("decision", out.decision);
    if (out.review) { const rev = this.review(api, out.review); out.reviewInfo = rev ? { state: rev.state || "", round: rev.round ?? null } : { missing: true }; }
    return out;
  }

  async threadOut(id) {
    const comments = this.commentsPluginApi?.();
    const model = comments ? await Promise.resolve().then(() => comments.thread(id)).catch(() => null) : null;
    if (!model) return { id, available: false };
    const I = identities();
    return {
      id, available: true, path: model.path || "", state: model.state || "", deleted: Boolean(model.deleted),
      quote: model.anchor?.quote || model.anchor?.original || "",
      headings: (model.anchor?.headings || []).map(i => (typeof i === "string" ? i : i?.text || "")).filter(Boolean),
      line: model.anchor?.startLine ?? null,
      comments: (model.comments || []).filter(i => !i.deleted).map(i => ({ id: i.id, parent: i.parentId || "", from: identityOut(I.identityOfAuthors(i.authors, i.agent || null, i.author)), at: i.createdAt || "", body: String(i.body || "").slice(0, COMMENT_MAX) })),
    };
  }

  async ackRequest(input) {
    if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 500 || input.ids.some(id => typeof id !== "string" || !ITEM_ID.test(id))) throw refuse("ids must list 1–500 item IDs of notify.board.");
    const read = input.read !== false, ctx = await this.boardContext(input), entries = new Map(this.boardEntries(ctx).map(e => [e.id, e]));
    const wanted = [...new Set(input.ids)].filter(id => entries.has(id)), unknown = input.ids.length - wanted.length;
    if (ctx.identity.agent === null) {
      const rows = wanted.map(id => entries.get(id).row).filter(Boolean);
      const res = rows.length ? await this.markReadIds(rows, read) : { updated: 0 };
      return { identity: identityOut(ctx.identity), updated: res.updated, unknown };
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
    const I = identities(), N = noticesModel(), found = new Map();
    const add = id => { if (id && id.agent !== null && id.login !== "*" && id.agent !== "*") found.set(I.identityId(id), id); };
    safely(() => { for (const v of store.entries(SEEN_PREFIX).values()) add(I.storedIdentity(v && Object.hasOwn(v, "device") && Object.hasOwn(v, "value") ? v.value : v)); });
    for (const { record: n, addresses } of this.noticesMemo?.list || []) for (const id of [...N.noticeSenders(n, addresses || null), ...N.noticeRecipients(n, addresses || null)]) add(id);
    for (const { model } of this.threadCache?.models.values() || []) for (const c of model?.comments || []) add(I.identityOfAuthors(c.authors, c.agent || null, c.author));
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

module.exports = { AgentBoard };
