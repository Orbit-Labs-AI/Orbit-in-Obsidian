"use strict";
const { place, recordAt } = require("../../orbit-collab-core/store-layout");
const { monthOf, monthFolder } = require("../../orbit-core/storage/store-layout");
const { rowId, activityText } = require("../../orbit-collab-core/notifications");
const { activitySection } = require("../../orbit-collab-core/notify-sections");
const { statMtimeMs } = require("../../orbit-core/storage/vault-paths");
const { DAY, mdFile, errCode, readJsonCached } = require("./common");

const model = () => require("../../orbit-core/collab/notices");
const ids = () => require("../../orbit-core/collab/identities");
const refuse = (msg, code = "INVALID_ARGUMENT") => Object.assign(new Error(msg), { code });
const NOTICE_GROUP = "message:", AGENT_GROUP = "agent:notice:";
const noticeIdOf = row => (typeof row?.group === "string" && row.group.startsWith(NOTICE_GROUP) ? row.group.slice(NOTICE_GROUP.length) : "");

const monthFiles = async (adapter, folder) => folder ? ((await adapter.list(folder)).files || []).filter(p => p.endsWith(".json")) : [];

async function readNoticeFiles(adapter, files, addrFiles, cache = new Map()) {
  const M = model();
  let failed;
  const read = (p, validate) => readJsonCached(adapter, cache, p, M.NOTICE_BYTES_MAX, (raw, fp) => validate(raw, fp.split("/").at(-1)), error => { failed ||= error; })
    .then(e => (e ? { path: p, record: e.record } : null));
  const [notices, addressed] = await Promise.all([
    Promise.all(files.map(p => read(p, M.validNotice))),
    Promise.all(addrFiles.map(p => read(p, M.validAddresses))),
  ]);
  if (failed) throw failed;
  const addresses = new Map(addressed.filter(Boolean).map(i => [i.record.id, i]));
  const list = notices.filter(Boolean).map(item => {
    const a = addresses.get(item.record.id);
    return a && M.consistentAddresses(item.record, a.record) ? { ...item, addresses: a.record, addressesPath: a.path } : item;
  });
  const noticeIds = new Set(files.map(p => p.split("/").at(-1).slice(0, -5)));
  return { list, orphans: addressed.filter(i => i && !noticeIds.has(i.record.id)), addressCount: addresses.size };
}

async function hereSince(adapter, path) {
  try { return statMtimeMs(await adapter.stat(path)); } catch { return NaN; }
}

async function removeNotice(app, item, logger) {
  const { removeRecord } = require("../../orbit-core/collab/store-removals");
  await removeRecord(app, item.path);
  if (item.addressesPath) {
    try { await removeRecord(app, item.addressesPath); }
    catch (e) { logger?.warn?.("notify.notice-addresses-remove-failed", { error: errCode(e) }); }
  }
}

class Notices {
  invalidateNotices() { if (this.noticesMemo) this.noticesMemo = { ...this.noticesMemo, at: 0 }; }
  notices({ force = false } = {}) {
    if (force) this.invalidateNotices();
    return (this.noticesRun ||= this.readNotices().finally(() => { this.noticesRun = null; }));
  }
  async readNotices() {
    const now = Date.now(), memo = this.noticesMemo;
    if (memo && !memo.incomplete && now - memo.at < 30000) return memo.list;
    const adapter = this.app?.vault?.adapter, cache = (this.noticeCache ||= new Map());
    const remember = (list, keys = new Map()) => {
      const prev = this.noticesMemo?.list;
      this.noticesMemo = { at: now, list, keys, index: new Map(list.map(i => [i.record.id, i])) };
      if (!prev || prev.length !== list.length || prev.some((i, n) => i.record !== list[n].record || i.path !== list[n].path || i.addresses !== list[n].addresses)) this.changed();
      return list;
    };
    const incomplete = error => {
      this.noticesMemo = { list: [], index: new Map(), ...memo, at: 0, incomplete: true };
      this.logger?.warn?.("notify.notice-read-failed", { error: errCode(error) });
      return this.noticesMemo.list;
    };
    if (!adapter?.exists) return remember([]);
    const cutoff = monthOf(now - 3 * 31 * DAY), older = new Map();
    const listFolder = async key => {
      const root = place(key);
      if (!await adapter.exists(root)) return [];
      const top = await adapter.list(root), found = (top.files || []).filter(p => p.endsWith(".json"));
      for (const sub of top.folders || []) {
        const name = sub.split("/").at(-1);
        if (!monthFolder(name)) continue;
        if (name >= cutoff) found.push(...await monthFiles(adapter, sub));
        else {
          if (!older.has(name)) older.set(name, {});
          older.get(name)[key] = sub;
        }
      }
      return found;
    };
    const span = this.logger?.span?.("notify.notices");
    let files, addrFiles, records;
    try {
      files = await listFolder("notices");
      addrFiles = await listFolder("noticeAddresses");
      records = await readNoticeFiles(adapter, files, addrFiles, cache);
    } catch (error) { span?.end?.({ failed: true }); return incomplete(error); }
    const { unique, keys } = model().uniqueNotices(records.list);
    unique.sort((a, b) => Date.parse(b.record.at) - Date.parse(a.record.at) || a.record.id.localeCompare(b.record.id));
    const listed = new Set([...files, ...addrFiles]);
    for (const p of [...cache.keys()]) if (!listed.has(p)) cache.delete(p);
    this.orphanAddresses = records.orphans;
    this.olderNoticeMonths = older;
    span?.end?.({ files: files.length, notices: unique.length, addressed: records.addressCount });
    return remember(unique, keys);
  }
  noticeOf(row) { const id = typeof row === "string" ? row : noticeIdOf(row); return id ? this.noticesMemo?.index.get(id) || null : null; }
  noticeRecipientsOf(rec) { const i = this.noticesMemo?.index.get(rec?.id); return model().noticeRecipients(rec, i?.record === rec ? i.addresses || null : null); }
  noticeSendersOf(rec) { const i = this.noticesMemo?.index.get(rec?.id); return model().noticeSenders(rec, i?.record === rec ? i.addresses || null : null); }
  noticeRowOf(actor, path, rec, recipients = this.noticeRecipientsOf(rec)) {
    const M = model();
    if (!M.notifiesMember(rec, recipients, actor)) return null;
    const at = Date.parse(rec.at);
    if (M.sentBy(rec, actor) && !M.systemNotice(rec)) {
      const paths = rec.paths || [];
      return {
        id: rowId(actor, "agent", rec.key || rec.id), group: `${AGENT_GROUP}${rec.id}`, kind: "agent", reason: "agent-finished",
        sender: actor, senders: [actor], path: paths[0] || "", paths: [...paths], decisions: [...(rec.decisions || [])], tasks: [...(rec.tasks || [])],
        summary: (rec.title || rec.body).replace(/\s+/g, " ").slice(0, 200), agent: true, request: true, at, count: 1,
      };
    }
    return {
      id: rowId(actor, "message", rec.id), group: `${NOTICE_GROUP}${rec.id}`, kind: "message",
      reason: M.forEveryone(rec) ? "notice-everyone" : "notice-you", sender: rec.by, senders: [rec.by], path, agent: M.fromAgent(rec), at, count: 1,
    };
  }
  noticeOfAgentRow(actor, row) {
    const memo = this.noticesMemo;
    if (row?.kind !== "agent" || !actor || !memo) return null;
    if (memo.agentsOf !== actor) {
      const M = model(), agents = new Map();
      for (const { record: r } of memo.list) {
        if (!M.sentBy(r, actor) || !M.fromAgent(r)) continue;
        const id = rowId(actor, "agent", r.key || r.id);
        if (!agents.has(id)) agents.set(id, r);
      }
      memo.agents = agents;
      memo.agentsOf = actor;
    }
    return memo.agents.get(row.id) || null;
  }
  noticeRows(actor, list, now = Date.now()) {
    const M = model();
    return list.filter(({ record: r }) => M.shownUntil(r) > now).map(({ path, record: r, addresses }) => this.noticeRowOf(actor, path, r, M.noticeRecipients(r, addresses))).filter(Boolean);
  }
  noticeShown(row, now = Date.now(), actor = row?.sender) {
    if ((row?.kind !== "message" && row?.kind !== "agent") || !this.noticesMemo) return true;
    const rec = row.kind === "message" ? this.noticeOf(row)?.record : this.noticeOfAgentRow(actor, row);
    if (!rec) return row.kind === "agent" && !String(row.group || "").startsWith(AGENT_GROUP);
    return model().shownUntil(rec) > now;
  }
  visibleNotices(actor, store, now = Date.now(), { agent = false } = {}) {
    const M = model(), I = ids(), me = I.memberIdentity(actor), out = [];
    for (const { path, record: r, addresses } of this.noticesMemo?.list || []) {
      const expires = M.shownUntil(r);
      if (expires <= now) continue;
      const addr = addresses || null, recipients = M.noticeRecipients(r, addr), senders = M.noticeSenders(r, addr);
      const system = M.systemNotice(r), toMe = I.addressedTo(recipients, me), toMyAgents = M.toAgentsOf(recipients, actor);
      const mine = !system && (M.sentBy(r, actor) || M.sentByMember(r, actor, addr));
      if (!toMe && !toMyAgents && !mine) continue;
      const row = agent ? null : this.noticeRowOf(actor, path, r, recipients);
      const read = row ? this.activityRead({ id: row.id, at: row.at }, store) : true;
      out.push({ path, record: r, addr, recipients, senders, system, toMe, toMyAgents, mine, row, read, expires });
    }
    return out;
  }
  async ingestNotices(actor, api, { force = false } = {}) {
    if (!this.delivery) return;
    const list = await this.notices({ force }), now = Date.now();
    if (this.noticesMemo?.incomplete || list !== this.noticesMemo?.list) return;
    if (now - (this.noticesPrunedAt || 0) >= DAY) { this.noticesPrunedAt = now; await this.pruneNotices(actor, list, now); }
    const unseen = this.noticeRows(actor, list, now).filter(r => !this.delivery.receipt(actor, r.id));
    await this.ingestAged(actor, unseen, api, now);
  }
  async pruneNotices(actor, list, now = Date.now()) {
    const adapter = this.app?.vault?.adapter, M = model();
    let removed = 0;
    const prune = async (items, orphans) => {
      const targets = items.filter(({ record: r }) => M.prunable(r, actor, now));
      for (const orphan of orphans) if (orphan.record.by === actor && now - await hereSince(adapter, orphan.path) > 2 * DAY) targets.push(orphan);
      for (const item of targets) {
        if (this.provider()?.getActor?.() !== actor) return;
        try { await removeNotice(this.app, item, this.logger); removed++; }
        catch (e) { this.logger?.warn("notify.notice-prune-failed", { path: item.path, error: errCode(e) }); }
      }
    };
    await prune(list, this.orphanAddresses || []);
    for (const { notices, noticeAddresses } of this.olderNoticeMonths?.values() || []) {
      try {
        const records = await readNoticeFiles(adapter, await monthFiles(adapter, notices), await monthFiles(adapter, noticeAddresses));
        await prune(records.list, records.orphans);
      } catch (error) { this.logger?.warn?.("notify.notice-read-failed", { error: errCode(error) }); }
    }
    if (removed) { this.invalidateNotices(); this.logger?.info?.("notify.notices-pruned", { count: removed }); }
  }
  async postNotice({ to, with: cosenders, title = "", body, paths, tasks, decisions, key, days, agent = null, byAgent = false, system = false }) {
    const M = model(), I = ids(), storedKey = system ? M.systemKey(key) : key;
    if (system && !storedKey) throw refuse("An Orbit notice needs a key of 1–122 characters from A–Z, a–z, 0–9, '.', '_', ':' and '-' that does not start with orbit:.");
    if (!system && typeof key === "string" && key.startsWith(M.SYSTEM_KEY_PREFIX)) throw refuse("Keys that start with orbit: belong to Orbit's own notices.");
    if (system && cosenders !== undefined && !(Array.isArray(cosenders) && !cosenders.length)) throw refuse("An Orbit notice has no co-senders.");
    if (system) { agent = null; byAgent = false; }
    const recipients = I.parseIdentities(to);
    if (!recipients) throw refuse(I.INVALID_IDENTITY);
    const extra = cosenders === undefined || (Array.isArray(cosenders) && !cosenders.length) ? [] : I.parseIdentities(cosenders, { max: M.NOTICE_SENDERS_MAX - 1 });
    if (!extra) throw refuse(`with names 1–${M.NOTICE_SENDERS_MAX - 1} co-senders: ${I.INVALID_IDENTITY}`);
    if (extra.some(id => id.login === "*" || id.agent === "*")) throw refuse("A co-sender is a member or one agent of a member (harness and model), not a pattern.");
    if (extra.length && byAgent && !agent) throw refuse(require("../../orbit-core/collab/agent-identity").INVALID_AGENT);
    const api = this.provider(), actor = api?.getActor?.();
    if (!actor || !this.current(actor, api)) throw refuse("No current Orbit identity: enable Orbit Identity and resolve its diagnostics before posting a notice.", "NOT_READY");
    for (const p of paths || []) {
      if (!mdFile(this.app, p)) throw refuse(`Page is missing or outside the allowed scope: ${p}`, "NOT_FOUND");
      if (!this.allowed(p, api)) throw refuse(`Page is missing or outside the allowed scope: ${p}`, "HIDDEN_PATH");
    }
    const roster = new Set((api.getMembers?.() || []).map(m => m.id));
    for (const { login } of extra) if (!roster.has(login)) throw refuse(`Not a member of the team: ${login}`);
    for (const id of tasks || []) if (!api.get("task", id)) throw refuse(`Task not found: ${id}`, "NOT_FOUND");
    for (const id of decisions || []) if (!api.get("decision", id)) throw refuse(`Decision not found: ${id}`, "NOT_FOUND");
    const post = async () => {
      if (this.noticesRun) await this.noticesRun;
      await this.notices({ force: true });
      const check = () => { if (!this.current(actor, api)) throw refuse("Identity changed. Refresh before acting on notifications.", "CONFLICT"); };
      check();
      if (storedKey) {
        if (this.noticesMemo?.incomplete) throw refuse("The notice list could not be checked, so nothing was sent. Please try again.", "NOT_READY");
        const same = this.noticesMemo?.keys?.get(M.noticeKey(storedKey, system ? "" : actor));
        if (same) return { notice: same.record, path: same.path, duplicate: true };
      }
      const id = globalThis.crypto.randomUUID(), adapter = this.app.vault.adapter;
      const rec = M.createNotice({
        id, at: new Date().toISOString(), by: actor, agent, byAgent, to: M.loginsOf(recipients),
        title, body, paths, tasks, decisions, key: storedKey, ...(days === undefined ? {} : { days }),
      });
      const path = recordAt("notices", id, rec.at), poster = M.noticeSender(rec);
      const from = [poster, ...extra.filter(i => I.identityId(i) !== I.identityId(poster))];
      const addressed = M.needsAddresses(recipients, from) ? M.createAddresses({ id, at: rec.at, by: actor, from, to: recipients }) : null;
      const write = async (p, v) => {
        await this.ensureFolders(adapter, p.slice(0, p.lastIndexOf("/")));
        check();
        await adapter.write(p, `${JSON.stringify(v, null, 2)}\n`);
      };
      if (addressed) await write(recordAt("noticeAddresses", id, rec.at), addressed.record);
      await write(path, rec);
      this.invalidateNotices();
      this.changed();
      void this.refresh().catch(() => {});
      return {
        notice: rec, path, duplicate: false,
        recipients: addressed ? addressed.valid.to : M.projectedRecipients(rec),
        senders: addressed?.valid.from || [poster],
      };
    };
    const run = (this.noticePosts || Promise.resolve()).then(post);
    this.noticePosts = run.catch(() => {});
    return run;
  }
  async ensureFolders(adapter, folder) {
    const parts = folder.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const cur = parts.slice(0, i).join("/");
      if (!await adapter.exists(cur)) await adapter.mkdir(cur);
    }
  }
  async withdrawNotice(id) {
    const api = this.provider(), actor = api?.getActor?.();
    if (!actor || !this.current(actor, api)) throw refuse("No current Orbit identity: enable Orbit Identity and resolve its diagnostics before withdrawing a notice.", "NOT_READY");
    const item = (await this.notices({ force: true })).find(({ record: r }) => r.id === id);
    if (!item) throw refuse("This notice is no longer on the message board.", "NOT_FOUND");
    if (item.record.by !== actor) throw refuse("Only the member who sent a notice can withdraw it.", "FORBIDDEN");
    if (!this.current(actor, api)) throw refuse("Identity changed. Refresh before acting on notifications.", "CONFLICT");
    await removeNotice(this.app, item, this.logger);
    if (this.noticesMemo) {
      const list = this.noticesMemo.list.filter(e => e.record.id !== id);
      this.noticesMemo = { at: 0, list, index: new Map(list.map(e => [e.record.id, e])) };
    }
    this.changed();
    void this.refresh().catch(() => {});
    return { withdrawn: id };
  }
  noticeBoard(actor = this.provider()?.getActor?.()) {
    if (!actor) return null;
    if ((!this.noticesMemo || Date.now() - this.noticesMemo.at >= 30000) && !this.noticesRun) void this.notices().catch(() => {});
    const M = model();
    const items = this.visibleNotices(actor, this.store(actor)).map(n => ({
      id: n.record.id, kind: "notice", row: n.row?.id || "", path: n.path, record: n.record, mine: n.mine,
      everyone: M.forEveryone(n.record), agent: M.fromAgent(n.record), read: n.read, expires: n.expires,
      from: n.system ? null : n.senders[0], senders: n.system ? [] : n.senders, recipients: n.recipients,
      toMe: n.toMe, toMyAgents: n.toMyAgents, system: n.system,
    }));
    const listed = new Set(items.map(i => i.row).filter(Boolean));
    for (const row of this.delivery ? this.activity(actor) : []) {
      if (!listed.has(row.id) && activitySection(row) === "notices") items.push(this.noticeItemOf(row));
    }
    return { actor, items };
  }
  noticeItemOf(row) {
    const kind = row.kind === "release" ? "release" : row.kind === "notice" ? "orbit" : row.kind === "agent" ? "report" : "message";
    const rel = kind === "release" ? this.releaseOf?.(row.path) || null : null;
    const title = kind === "release" ? rel?.title || "" : kind === "orbit" ? activityText(row, "") : row.summary || row.title || "";
    return {
      id: `${kind}:${row.id}`, kind, row: row.id, path: row.path || "", record: null, title, body: rel?.summary || "",
      by: kind === "orbit" ? "" : row.sender || "", at: row.at, paths: [...(row.paths || [])], mine: kind === "report",
      everyone: kind === "release", agent: kind === "report", read: row.read === true, open: kind !== "orbit", expires: 0,
    };
  }
}

module.exports = { Notices, NOTICE_METHODS: Object.freeze(Object.getOwnPropertyNames(Notices.prototype).filter(n => n !== "constructor")) };
