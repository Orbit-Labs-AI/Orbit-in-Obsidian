"use strict";
const { Notice, TFile, parseYaml } = require("obsidian");
const { todoSection, activitySection } = require("../../orbit-collab-core/notify-sections");
const { t } = require("../../orbit-core/runtime/i18n");
const { requestError, requestRefusal } = require("../../orbit-core/runtime/request-errors");
const { ERR, HASH, activityRows, fileOf, isObj, memberList, safely } = require("./common");
const { NOTIFY_REQUEST_FIELDS } = require("./request-fields");

const mdMod = () => require("../../orbit-core/collab/markdown");
const actMod = () => require("../../orbit-core/collab/activity");
const idsMod = () => require("../../orbit-core/collab/identities");
const docState = () => require("../../orbit-core/collab/document-state");
const refuse = (m, c = "INVALID_ARGUMENT") => requestRefusal(m, c);
const isArr = Array.isArray, hasOwn = Object.hasOwn;

class AgentRequests {
  constructor(plugin) { this.plugin = plugin; }
  async request(input) {
    try { return await this.handleRequest(input); }
    catch (e) { throw requestError(e); }
  }
  async handleRequest(input) {
    if (!isObj(input) || typeof input.operation !== "string") throw refuse("Provide a JSON request object with an operation.");
    const op = input.operation, fields = hasOwn(NOTIFY_REQUEST_FIELDS, op) ? NOTIFY_REQUEST_FIELDS[op] : null;
    if (!fields) throw refuse(`Unknown Orbit Notify operation: ${op}`, "UNKNOWN_OPERATION");
    const unknown = Object.keys(input).filter(k => !fields.includes(k));
    if (unknown.length) throw refuse(`Unknown ${op} fields: ${unknown.join(", ")}.`);
    if (input.read !== undefined && typeof input.read !== "boolean") throw refuse("read must be true or false.");
    switch (input.operation) {
      case "notify.review": return this.reviewRequest(input);
      case "notify.notice": return this.noticeRequest(input);
      case "notify.withdraw": return this.plugin.withdrawNotice(input.notice);
      case "notify.list": return this.listRequest();
      case "notify.stats": return this.plugin.statsRequest(input);
      case "notify.resend": return this.resendMentions(input.path, { notice: false });
      case "notify.read": return this.markReadIds(input.ids, input.read !== false);
      case "notify.archive": return this.archiveIds(input.ids);
      case "notify.restore": return this.restoreIds(input.ids);
      case "notify.board": return this.plugin.boardRequest(input);
      case "notify.get": return this.plugin.getRequest(input);
      case "notify.ack": return this.plugin.ackRequest(input);
      case "notify.identities": return this.plugin.identitiesRequest(input);
      default: throw refuse(`Unknown Orbit Notify operation: ${op}`, "UNKNOWN_OPERATION");
    }
  }
  checkIds(ids) {
    if (!isArr(ids) || !ids.length || ids.length > 500 || ids.some(id => typeof id !== "string" || !HASH.test(id))) {
      throw refuse("Invalid notification IDs.");
    }
    return [...new Set(ids)];
  }
  activityMap(actor, api, rem) { return new Map(this.plugin.activityEntries(actor, api, rem, { record: false }).flatMap(activityRows).map(r => [r.id, r])); }
  async batchIds(ids, member, fn) {
    const list = this.checkIds(ids), { actor, api, rows } = await this.plugin.snapshotOf(member);
    return { updated: fn(list, actor, api, rows, this.activityMap(actor, api, rows)) };
  }
  markReadIds(ids, read = true, member = this.plugin.actorNow()) {
    if (typeof read !== "boolean") return Promise.reject(refuse("read must be true or false."));
    return this.batchIds(ids, member, (list, actor, _api, _rows, act) => {
      const notices = new Map((this.plugin.noticeBoard(actor)?.items || []).filter(i => i.row).map(i => [i.row, i]));
      const rows = list.filter(id => (act.has(id) ? act.get(id).read !== read : notices.has(id) && notices.get(id).read !== read));
      const todos = list.filter(id => !act.has(id) && !notices.has(id) && this.plugin.todoRead(id, actor) !== read);
      if (rows.length) this.plugin.markActivity(rows, read, actor);
      if (todos.length) this.plugin.markTodos(todos, read, { actor });
      return rows.length + todos.length;
    });
  }
  archiveIds(ids, member = this.plugin.actorNow()) {
    return this.batchIds(ids, member, (list, actor, api, rows, act) => {
      const open = new Map(this.plugin.todoList(rows, api, actor, Date.now(), { record: false }).open.map(r => [r.id, r]));
      const wanted = list.filter(id => open.has(id)), news = list.filter(id => act.has(id) && !act.get(id).read);
      if (wanted.length) this.plugin.archiveTodos(wanted, [...open.values()], actor);
      if (news.length) this.plugin.markActivity(news, true, actor);
      return wanted.length + news.length;
    });
  }
  restoreIds(ids, member = this.plugin.actorNow()) {
    return this.batchIds(ids, member, (list, actor, api, rows, act) => {
      const arch = new Map(this.plugin.todoList(rows, api, actor, Date.now(), { record: false }).archived.filter(r => !r.acknowledged).map(r => [r.id, r]));
      const wanted = list.filter(id => arch.has(id)), news = list.filter(id => act.get(id)?.read === true);
      for (const id of wanted) this.plugin.restoreTodo(id, arch.get(id), actor);
      if (news.length) this.plugin.markActivity(news, false, actor);
      return wanted.length + news.length;
    });
  }
  async reviewRequest(input) { return this.noticeRequest(input, { review: true }); }
  async noticeRequest(input, { review = false } = {}) {
    if (!this.plugin.delivery) throw refuse("Notification state is unavailable. Review Orbit Notify before sending a notice.", "NOT_READY");
    const api = this.plugin.provider(), actor = api?.getActor();
    if (!actor || !this.plugin.current(actor, api)) {
      throw refuse(`No current Orbit identity: enable Orbit Identity with the operator's Git identity and resolve its diagnostics before ${input.operation}.`, "NOT_READY");
    }
    const agentId = require("../../orbit-core/collab/agent-identity");
    if (!review && input.agent === undefined) throw refuse("agent is required: name the agent that sends the notice as { harness, model }, with or without co-senders.");
    if (!review && !agentId.normalizeAgent(input.agent)) throw refuse(agentId.INVALID_AGENT);
    if (typeof input.key === "string" && input.key.startsWith("orbit:")) throw refuse("Keys that start with orbit: belong to Orbit's own notices.");
    const summary = typeof input.summary === "string" ? input.summary.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").trim() : "";
    if (review && (!summary || summary.length > 200)) throw refuse("summary must be 1–200 characters.");
    const list = (name, max) => {
      const v = input[name] ?? [];
      if (!isArr(v) || v.length > 20 || v.some(i => typeof i !== "string" || !i || i.length > max) || new Set(v).size !== v.length) {
        throw refuse(`${name} must be a list of at most 20 unique, non-empty strings.`);
      }
      return [...v];
    };
    const paths = list("paths", 1024), decisions = list("decisions", 256), tasks = list("tasks", 256);
    if (input.key !== undefined && (typeof input.key !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(input.key))) {
      throw refuse("key must be 1–128 characters from A–Z, a–z, 0–9, '.', '_', ':' and '-'.");
    }
    if (input.to !== undefined && input.to !== "*" && !isArr(input.to)) {
      throw refuse('to must be "*" for everyone or a list of identities: member logins, agents of members or patterns.');
    }
    const to = input.to === undefined ? [actor] : input.to === "*" ? ["*"] : input.to, I = idsMod(), recipients = I.parseIdentities(to);
    if (!recipients) throw refuse(I.INVALID_IDENTITY);
    const members = new Set(memberList(api).map(m => m.id));
    for (const { login } of recipients) if (login !== "*" && !members.has(login)) throw refuse(`Not a member of the team: ${login}`);
    const skipped = [];
    if (review) {
      if (input.with !== undefined) throw refuse("notify.review names no co-senders; use notify.notice.");
      for (const path of paths) {
        try {
          const pg = api.reviews?.check ? await api.reviews.check(path) : this.plugin.review(api, path);
          if (pg && pg.state !== "none" && pg.state !== "approved") await api.reviews?.ensureDecision?.(path);
        } catch (error) { skipped.push({ path, reason: error.message }); }
      }
    }
    if (!this.plugin.current(actor, api)) throw refuse(ERR.changed, "CONFLICT");
    const body = typeof input.body === "string" && input.body.trim() ? input.body : summary;
    const key = input.key || (review ? `c-${mdMod().digest(JSON.stringify([paths, decisions, tasks, summary, recipients.map(I.identityId).sort(), input.title || "", body])).slice(0, 32)}` : undefined);
    const posted = await this.plugin.postNotice({ to, with: input.with, title: input.title, body, paths, tasks, decisions, key, days: input.days, agent: input.agent ?? null, byAgent: true });
    const local = this.plugin.noticeRowOf(actor, posted.path, posted.notice, posted.recipients || undefined);
    const addressed = posted.recipients
      ? { recipients: posted.recipients.map(i => I.identityKey(i)), ...(posted.senders?.length > 1 ? { senders: posted.senders.map(i => I.identityKey(i)) } : {}) }
      : {};
    if (skipped.length) addressed.skipped = skipped;
    if (!local) return { notice: posted.notice.id, status: posted.duplicate ? "duplicate" : "posted", ...addressed };
    let ingested;
    try { ingested = await this.plugin.delivery.ingest(actor, { rows: [local] }, api); }
    catch (error) { this.plugin.logger?.warn?.("notify.notice-delivery-failed", { error: error?.name || "Error" }); }
    if (!ingested || ingested.status === "unavailable") return { id: local.id, notice: posted.notice.id, status: "pending", ...addressed };
    if (ingested.duplicates || posted.duplicate) return { id: local.id, notice: posted.notice.id, status: "duplicate", ...addressed };
    try { await this.plugin.refresh(); } catch {}
    const st = this.plugin.delivery.receipt(actor, local.id)?.status;
    return {
      id: local.id, notice: posted.notice.id,
      status: ["submitted", "folded", "failed"].includes(st) ? st : this.plugin.delivery.state.enabled ? "pending" : "disabled",
      ...addressed,
    };
  }
  async listRequest() {
    const { actor, api, rows } = await this.plugin.snapshot(), receipts = this.plugin.delivery?.state.actors[actor]?.receipts || {}, st = this.plugin.feed?.status || {};
    const strip = ({ title: _t, summary: _s, reminder: _r, rows: _w, parts: _parts, mentionChange: _change, editHeads: _heads, ...r }) => r;
    const stateOf = r => {
      const th = r.kind === "comment" && r.topicKind === "document" ? this.plugin.threadCache?.models.get(r.topicId)?.model : null;
      const info = th?.document && docState().DOCUMENT_STATE_LOOKS[th.document.state]
        ? th.document : this.plugin.itemFacts.documentStateOf(r.path || r.sourcePath || (r.kind === "page" ? r.targetId : ""));
      return info ? { state: info.state, ...(info.path && info.path !== r.path ? { statePath: info.path } : {}) } : {};
    };
    const activity = [...this.activityMap(actor, api, rows).values()].map(r => {
      const extra = r.reminder ? { targetId: r.reminder.targetId, sourcePath: r.reminder.sourcePath || "", ...(r.reminder.commentId ? { commentId: r.reminder.commentId } : {}) } : {};
      return { ...strip(r), ...extra, ...stateOf(r), section: activitySection(r) };
    });
    return {
      actor, feed: { state: st.state || "idle", reason: st.reason || "", at: st.at || 0, cursor: this.plugin.delivery?.cursor(actor)?.head || "" },
      activity,
      todo: this.plugin.todos(rows).map(r => ({
        ...strip(r), ...stateOf(r), section: todoSection(r) || "tasks",
        delivery: receipts[r.id]?.status || "", read: this.plugin.todoRead(r.id), archived: this.plugin.archivedAt(r) !== undefined,
      })),
    };
  }
  accessManaged(api) { return safely(() => api?.access?.enforce?.() === true || Object.keys(api?.access?.rules?.() || {}).length > 0, true); }
  async resendMentions(path, { notice = true } = {}) {
    const api = this.plugin.provider(), actor = api?.getActor();
    if (!actor || !this.plugin.current(actor, api)) throw refuse(ERR.identity, "NOT_READY");
    const file = fileOf(this.plugin.app, path), isPage = file instanceof TFile && file.extension === "md";
    if (!isPage || !this.plugin.allowed(file.path, api)) throw refuse("Choose a Markdown page that Orbit may read.", isPage ? "HIDDEN_PATH" : "NOT_FOUND");
    const refusal = require("../../orbit-core/collab/edit-refusal").editRefusal(safely(() => api.access?.can?.("edit", file.path) || null), { managed: this.accessManaged(api) });
    if (refusal?.pending) throw refuse(refusal.reason === "loading" ? "Access rules are still loading. Wait a moment and try again." : ERR.identity, "NOT_READY");
    if (refusal) {
      const members = memberList(api), owners = refusal.owners.map(l => `@${members.find(m => m.id === l)?.label || l}`);
      throw refuse(owners.length
        ? t("{owners} in charge of this page: only they can send its mentions again.", { owners: owners.join("、") })
        : t("You may not edit this page, so you cannot send its mentions again."), "FORBIDDEN");
    }
    const raw = await this.plugin.app.vault.read(file);
    let properties = {}, body = raw;
    try { ({ properties, body } = mdMod().splitFrontmatter(raw, parseYaml)); } catch { throw refuse("Fix this page's properties first.", "CONFLICT"); }
    if (!actMod().mayResend(actor, properties || {}, await this.plugin.maintainerLogins())) {
      throw refuse("Only the page's owner and contributors, the team's maintainers and the members its orbit_notify_senders lists can send its mentions again.", "FORBIDDEN");
    }
    const spans = mdMod().mentionSpans(body, api.getMembers());
    if (!spans.length) throw refuse("This page mentions nobody.", "CONFLICT");
    const comments = api.comments;
    if (typeof comments?.capture !== "function" || typeof comments.add !== "function") throw refuse(ERR.identity, "NOT_READY");
    const names = spans.some(s => s.all) ? ["@所有人"] : [...new Set(spans.filter(s => !s.all && s.login && s.login !== actor).map(s => s.login))].map(l => `@${l}`);
    if (!names.length) throw refuse("This page mentions nobody.", "CONFLICT");
    const anchor = await comments.capture({ path: file.path, expectedHash: mdMod().digest(raw), from: 0, to: 0 });
    if (!this.plugin.current(actor, api)) throw refuse(ERR.changed, "CONFLICT");
    const rec = await comments.add({ topicKind: "document", text: `${names.join(" ")} ${t("Please read the mentions on this page again.")}`, anchor, expectedSourceHash: anchor.documentHash });
    if (notice) new Notice(t("This page's mentions go out again as a comment on the page."));
    return { path: file.path, commentId: rec?.id || "" };
  }
}

module.exports = { AgentRequests };
