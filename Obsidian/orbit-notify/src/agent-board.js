"use strict";
const { createHash } = require("crypto");
const { memberList, record } = require("./common");
const { activitySection, todoSection, MENTION_CATEGORIES, MENTION_REASONS } = require("../../orbit-collab-core/notify-sections");
const requestErrors = () => require("../../orbit-core/runtime/request-errors");
const identities = () => require("../../orbit-core/collab/identities");
const noticesModel = () => require("../../orbit-core/collab/notices");
const agentIdentity = () => require("../../orbit-core/collab/agent-identity");
const pages = () => require("./board-page");

const READ_PREFIX = "ia:";
const SEEN_PREFIX = "ix:";
const SEEN_REFRESH_MS = 86400000;
const SUMMARY_MAX = 200;
const COMMENT_MAX = 2000;
const ITEM_ID = /^[A-Za-z0-9._:-]{1,160}$/;
const SYSTEM_SENDER = Object.freeze({ key: "orbit", system: true });
const refuse = (message, code = "INVALID_ARGUMENT") => requestErrors().requestRefusal(message, code);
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
  const reminder = row.reminder || row;
  if (reminder.kind === "document" && reminder.commentId && reminder.targetId) return { thread: reminder.targetId, comment: reminder.commentId };
  return null;
}

class AgentBoard {
  requestIdentity(input, actor) {
    if (input.agent === undefined) return identities().memberIdentity(actor);
    const agent = agentIdentity().normalizeAgent(input.agent);
    if (!agent) throw refuse(agentIdentity().INVALID_AGENT);
    const identity = identities().parseIdentity({ login: actor, agent });
    if (!identity) throw refuse(identities().INVALID_IDENTITY);
    return identity;
  }
  identityHash(identity) { return createHash("sha256").update(identities().identityId(identity)).digest("hex").slice(0, 16); }
  agentReadKey(identity, id) { return `${READ_PREFIX}${this.identityHash(identity)}:${id}`; }
  rememberIdentity(store, identity) {
    const key = `${SEEN_PREFIX}${this.identityHash(identity)}`;
    try { if (!store.get(key) || Date.now() - store.stamp(key) > SEEN_REFRESH_MS) store.set(key, identities().serializeIdentity(identity)); } catch {}
  }
  async boardContext(input) {
    if (!this.delivery) throw refuse("Notification state is unavailable. Review Orbit Notify before reading the board.", "NOT_READY");
    const api = this.provider(), actor = api?.getActor?.();
    if (!actor || !this.current(actor, api)) throw refuse(`No current Orbit identity: enable Orbit Identity with the operator's Git identity and resolve its diagnostics before ${input.operation}.`, "NOT_READY");
    const identity = this.requestIdentity(input, actor);
    const snapshot = await this.snapshot();
    await this.notices();
    try { await this.warmCommentThreads?.([...this.activityMap(actor, snapshot.api, snapshot.rows).values(), ...this.todos(snapshot.rows)], { waitMs: 1500 }); } catch {}
    const store = this.store(actor);
    if (identity.agent !== null) this.rememberIdentity(store, identity);
    return { actor, api: snapshot.api, rows: snapshot.rows, identity, store };
  }
  boardEntries(context) {
    const { actor, api, rows, identity, store } = context, I = identities(), N = noticesModel();
    const me = I.memberIdentity(actor), agent = identity.agent !== null, now = Date.now(), entries = [];
    const readFor = (id, memberRead) => (agent ? store.get(this.agentReadKey(identity, id)) !== undefined : memberRead());
    for (const { path, record: notice, addresses } of this.noticesMemo?.list || []) {
      if (N.shownUntil(notice) <= now) continue;
      const recipients = N.noticeRecipients(notice, addresses || null), senders = N.noticeSenders(notice, addresses || null), sender = senders[0];
      const system = N.systemNotice(notice), toMember = I.addressedTo(recipients, me), toAgents = N.toAgentsOf(recipients, actor), byMember = !system && (notice.by === actor || N.sentByMember(notice, actor, addresses || null));
      if (!toMember && !toAgents && !byMember) continue;
      const sent = !system && (agent ? N.sentByIdentity(notice, identity, addresses || null) : byMember);
      const scopes = new Set([...(agent ? (I.addressedTo(recipients, identity) ? ["mine"] : []) : (toMember ? ["mine"] : [])), ...(toMember ? ["member"] : []), ...(sent ? ["sent"] : [])]);
      const row = agent ? null : this.noticeRowOf(actor, path, notice, recipients);
      const read = sent || readFor(notice.id, () => (row ? this.activityRead({ id: row.id, at: row.at }, store) : true));
      entries.push({ id: notice.id, time: Date.parse(notice.at), scopes, paths: notice.paths || [], thread: "", row: row?.id || "", notice, recipients,
        out: { id: notice.id, source: "notice", kind: N.forEveryone(notice) ? "announcement" : "message", at: notice.at, from: system ? SYSTEM_SENDER : identityOut(sender), ...(!system && senders.length > 1 ? { senders: senders.map(identityOut) } : {}), to: recipients.map(identityOut),
          title: notice.title || "", summary: oneLine(notice.title || notice.body, SUMMARY_MAX), ...(notice.paths?.length ? { paths: [...notice.paths] } : {}),
          ...(notice.tasks?.length ? { tasks: [...notice.tasks] } : {}), ...(notice.decisions?.length ? { decisions: [...notice.decisions] } : {}), expires: notice.expires || "", read } });
    }
    const memberRows = [...this.activityMap(actor, api, rows).values()].map(row => [row, false]).concat(this.todos(rows).map(row => [row, true]));
    for (const [row, todo] of memberRows) {
      if (!todo && (String(row.group || "").startsWith("message:") || String(row.group || "").startsWith("agent:notice:"))) continue;
      const link = threadOf(row), model = link ? this.threadCache?.models.get(link.thread)?.model : null;
      const comment = model && link.comment ? model.comments?.find(item => item.id === link.comment) : null;
      const sender = comment ? I.identityOfAuthors(comment.authors, comment.agent || null, comment.author) : row.kind === "notice" ? null : I.identityOfAuthors(null, null, row.sender || "");
      const from = row.kind === "notice" ? SYSTEM_SENDER : sender && row.agent === true && sender.agent === null ? identityOut(I.parseIdentity({ login: sender.login, agent: "*" })) : identityOut(sender);
      const path = row.path || row.sourcePath || (row.kind === "page" ? row.targetId : "") || "";
      const memberRead = () => (todo ? this.todoRead(row.id, actor) : row.read === true);
      entries.push({ id: row.id, time: Number(row.at) || 0, scopes: new Set(["member"]), paths: path ? [path] : [], thread: link?.thread || "", row: row.id, notice: null, recipients: [me],
        out: { id: row.id, source: todo ? "todo" : "activity", kind: rowKind(row, todo), section: todo ? todoSection(row) || "tasks" : activitySection(row), at: iso(Number(row.at)), from, to: [identityOut(me)],
          ...(path ? { path } : {}), ...(link ? { thread: link.thread, ...(link.comment ? { comment: link.comment } : {}), ...(model?.state ? { threadState: model.state } : {}) } : {}),
          ...(row.kind === "task" || row.kind === "assignment" ? { task: row.targetId || "" } : {}), ...(row.kind === "decision" ? { decision: row.targetId || row.decisionId || "" } : {}),
          ...(row.kind === "page" ? { review: path } : {}), read: readFor(row.id, memberRead) } });
    }
    return entries;
  }
  async boardRequest(input) {
    const query = pages().boardQuery(input, message => refuse(message));
    const context = await this.boardContext(input), all = this.boardEntries(context);
    const matching = pages().filterItems(all, query);
    const page = pages().pageOf(matching, { order: query.order, limit: query.limit, cursor: query.cursor });
    return { identity: identityOut(context.identity), scope: query.scope, order: query.order, total: matching.length, unread: matching.filter(entry => !entry.out.read).length,
      items: page.items.map(entry => entry.out), next: page.next, remaining: page.remaining,
      ...(page.trimmed ? { note: `The page was cut at ${pages().BOARD_BYTES_MAX} bytes; call notify.board again with cursor to read the next items.` } : {}) };
  }
  async getRequest(input) {
    if (typeof input.id !== "string" || !ITEM_ID.test(input.id)) throw refuse("id must name one item of notify.board.");
    const context = await this.boardContext(input), entry = this.boardEntries(context).find(item => item.id === input.id);
    if (!entry) throw refuse("This item is not on the board of this identity.", "NOT_FOUND");
    const { api } = context, out = { ...entry.out };
    if (entry.notice) {
      out.body = entry.notice.body;
      out.paths = (entry.notice.paths || []).map(path => ({ path, exists: Boolean(this.app.vault.getAbstractFileByPath(path)), ...(this.review(api, path) ? { review: this.review(api, path).state || "" } : {}) }));
      out.tasks = (entry.notice.tasks || []).map(id => { const task = record(api, "task", id); return task ? { id, title: task.values?.title || "", status: task.values?.status || "", assignees: [...(task.assignees || task.values?.assignees || [])] } : { id, missing: true }; });
      out.decisions = (entry.notice.decisions || []).map(id => { const decision = record(api, "decision", id); return decision ? { id, title: decision.values?.title || "", status: decision.values?.status || "" } : { id, missing: true }; });
    }
    if (entry.thread) out.thread = await this.threadOut(entry.thread);
    if (out.task && typeof out.task === "string") { const task = record(api, "task", out.task); out.taskInfo = task ? { title: task.values?.title || "", status: task.values?.status || "" } : { missing: true }; }
    if (out.decision && typeof out.decision === "string") { const decision = record(api, "decision", out.decision); out.decisionInfo = decision ? { title: decision.values?.title || "", status: decision.values?.status || "" } : { missing: true }; }
    if (out.review) { const review = this.review(api, out.review); out.reviewInfo = review ? { state: review.state || "", round: review.round ?? null } : { missing: true }; }
    return out;
  }
  async threadOut(id) {
    const comments = this.commentsPluginApi?.();
    if (!comments) return { id, available: false };
    let model = null;
    try { model = await comments.thread(id); } catch { model = null; }
    if (!model) return { id, available: false };
    const I = identities();
    return { id, available: true, path: model.path || "", state: model.state || "", deleted: Boolean(model.deleted), quote: model.anchor?.quote || model.anchor?.original || "",
      headings: (model.anchor?.headings || []).map(item => (typeof item === "string" ? item : item?.text || "")).filter(Boolean), line: model.anchor?.startLine ?? null,
      comments: (model.comments || []).filter(item => !item.deleted).map(item => ({ id: item.id, parent: item.parentId || "", from: identityOut(I.identityOfAuthors(item.authors, item.agent || null, item.author)),
        at: item.createdAt || "", body: String(item.body || "").slice(0, COMMENT_MAX) })) };
  }
  async ackRequest(input) {
    if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 500 || input.ids.some(id => typeof id !== "string" || !ITEM_ID.test(id))) throw refuse("ids must list 1–500 item IDs of notify.board.");
    const read = input.read !== false, context = await this.boardContext(input), entries = new Map(this.boardEntries(context).map(entry => [entry.id, entry]));
    const wanted = [...new Set(input.ids)].filter(id => entries.has(id));
    if (context.identity.agent === null) {
      const rows = wanted.map(id => entries.get(id).row).filter(Boolean);
      const result = rows.length ? await this.markReadIds(rows, read) : { updated: 0 };
      return { identity: identityOut(context.identity), updated: result.updated, unknown: input.ids.length - wanted.length };
    }
    const writes = {};
    for (const id of wanted) {
      const key = this.agentReadKey(context.identity, id), was = context.store.get(key) !== undefined;
      if (read !== was) writes[key] = read ? 1 : null;
    }
    const updated = Object.keys(writes).length;
    if (updated) context.store.setMany(writes);
    return { identity: identityOut(context.identity), updated, unknown: input.ids.length - wanted.length };
  }
  knownIdentities() {
    const api = this.provider?.(), actor = api?.getActor?.() || "", I = identities(), N = noticesModel(), found = new Map();
    const add = identity => { if (identity && identity.agent !== null && identity.login !== "*" && identity.agent !== "*") found.set(I.identityId(identity), identity); };
    try { for (const value of this.store(actor).entries(SEEN_PREFIX).values()) add(I.storedIdentity(value && Object.hasOwn(value, "device") && Object.hasOwn(value, "value") ? value.value : value)); } catch {}
    for (const { record: notice, addresses } of this.noticesMemo?.list || []) for (const identity of [...N.noticeSenders(notice, addresses || null), ...N.noticeRecipients(notice, addresses || null)]) add(identity);
    for (const { model } of this.threadCache?.models.values() || []) for (const comment of model?.comments || []) add(I.identityOfAuthors(comment.authors, comment.agent || null, comment.author));
    const members = memberList(api).map(member => ({ login: member.id, name: member.values?.label || member.name || member.id }));
    return { actor, members, agents: [...found.values()].filter(identity => members.some(member => member.login === identity.login)).sort((a, b) => I.identityKey(a).localeCompare(I.identityKey(b))) };
  }
  async identitiesRequest(input) {
    const context = await this.boardContext(input), I = identities(), N = noticesModel(), found = new Map();
    const add = identity => { if (identity && identity.agent !== null && identity.login !== "*" && identity.agent !== "*") found.set(I.identityId(identity), identity); };
    for (const value of context.store.entries(SEEN_PREFIX).values()) add(I.storedIdentity(value && Object.hasOwn(value, "device") && Object.hasOwn(value, "value") ? value.value : value));
    for (const { record: notice, addresses } of this.noticesMemo?.list || []) { for (const identity of [...N.noticeSenders(notice, addresses || null), ...N.noticeRecipients(notice, addresses || null)]) add(identity); }
    for (const { model } of this.threadCache?.models.values() || []) for (const comment of model?.comments || []) add(I.identityOfAuthors(comment.authors, comment.agent || null, comment.author));
    const members = memberList(context.api).map(member => ({ login: member.id, name: member.name || member.displayName || member.id }));
    return { you: identityOut(context.identity), members, agents: [...found.values()].sort((a, b) => I.identityKey(a).localeCompare(I.identityKey(b))).map(identityOut),
      patterns: { member: "<login>", agent: "<login>@<harness>@<model>", everyAgentOf: "<login>@*", anyMember: "*@<harness>@<model>", everyone: "*" } };
  }
}

module.exports = { AgentBoard, identityOut, rowKind, READ_PREFIX, SEEN_PREFIX };
