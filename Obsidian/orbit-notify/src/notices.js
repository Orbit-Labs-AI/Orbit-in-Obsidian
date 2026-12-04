"use strict";
const { place, recordAt } = require("../../orbit-collab-core/store-layout");
const { rowId, activityText } = require("../../orbit-collab-core/notifications");
const { activitySection } = require("../../orbit-collab-core/notify-sections");
const model = () => require("../../orbit-core/collab/notices");
const identities = () => require("../../orbit-core/collab/identities");
const refusal = (message, code) => Object.assign(new Error(message), { code });

const NOTICES_MAX_AGE_MS = 30000;
const NOTICE_MONTHS = 4;
const NOTICES_LISTED_MAX = 500;
const NOTICE_FRESH_MS = 7 * 86400000;
const NOTICE_PRUNE_EVERY_MS = 86400000;
const MONTH_FOLDER = /^\d{4}-\d{2}$/;
const NOTICE_GROUP = "message:";
const ORPHAN_ADDRESSES_MS = 2 * 86400000;
const AGENT_NOTICE_GROUP = "agent:notice:";
const monthKey = time => { const date = new Date(time); return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`; };
const noticeIdOf = row => (typeof row?.group === "string" && row.group.startsWith(NOTICE_GROUP) ? row.group.slice(NOTICE_GROUP.length) : "");

class Notices {
  invalidateNotices() { if (this.noticesMemo) this.noticesMemo = { ...this.noticesMemo, at: 0 }; }
  notices({ force = false } = {}) {
    if (force) this.invalidateNotices();
    return (this.noticesRun ||= this.readNotices().finally(() => { this.noticesRun = null; }));
  }
  async readNotices() {
    const now = Date.now(), memo = this.noticesMemo;
    if (memo && now - memo.at < NOTICES_MAX_AGE_MS) return memo.list;
    const adapter = this.app?.vault?.adapter, folder = place("notices"), cache = (this.noticeCache ||= new Map());
    const remember = list => {
      const before = this.noticesMemo?.list;
      this.noticesMemo = { at: now, list, index: new Map(list.map(item => [item.record.id, item])) };
      if (!before || before.length !== list.length || before.some((item, index) => item.record !== list[index].record || item.path !== list[index].path || item.addresses !== list[index].addresses)) this.changed();
      return list;
    };
    try { if (!adapter?.exists || !await adapter.exists(folder)) return remember([]); } catch { return this.noticesMemo?.list || []; }
    const cutoff = monthKey(now - (NOTICE_MONTHS - 1) * 31 * 86400000);
    const listFolder = async root => {
      const found = [];
      if (!await adapter.exists(root)) return found;
      const top = await adapter.list(root);
      found.push(...(top.files || []));
      for (const sub of top.folders || []) {
        const name = sub.split("/").at(-1);
        if (MONTH_FOLDER.test(name) && name >= cutoff) found.push(...((await adapter.list(sub)).files || []));
      }
      return found;
    };
    let files, addressFiles = [];
    try { files = await listFolder(folder); } catch { return this.noticesMemo?.list || []; }
    try { addressFiles = await listFolder(place("noticeAddresses")); } catch { addressFiles = []; }
    const span = this.logger?.span?.("notify.notices");
    const read = async (path, validate) => {
      const name = path.split("/").at(-1);
      if (!name.endsWith(".json")) return null;
      try {
        const stat = await adapter.stat(path), stamp = `${stat?.mtime}:${stat?.size}`;
        let entry = cache.get(path);
        if (entry?.stamp !== stamp) {
          if (!(stat?.size <= model().NOTICE_BYTES_MAX)) throw new Error("Notice too large.");
          entry = { stamp, record: validate(JSON.parse(await adapter.read(path)), name) };
          cache.set(path, entry);
        }
        return entry.record ? { path, record: entry.record } : null;
      } catch { cache.set(path, { stamp: "", record: null }); return null; }
    };
    const [notices, addressed] = await Promise.all([Promise.all(files.map(path => read(path, model().validNotice))), Promise.all(addressFiles.map(path => read(path, model().validAddresses)))]);
    const addresses = new Map(addressed.filter(Boolean).map(item => [item.record.id, item]));
    const list = notices.filter(Boolean).map(item => {
      const found = addresses.get(item.record.id), consistent = found && model().consistentAddresses(item.record, found.record);
      return consistent ? { ...item, addresses: found.record, addressesPath: found.path } : item;
    });
    const kept = model().withoutRepeatedSystemNotices(list).sort((a, b) => Date.parse(b.record.at) - Date.parse(a.record.at) || a.record.id.localeCompare(b.record.id)).slice(0, NOTICES_LISTED_MAX);
    const listed = new Set([...files, ...addressFiles]);
    for (const path of [...cache.keys()]) if (!listed.has(path)) cache.delete(path);
    const noticeFiles = new Set(files.map(path => path.split("/").at(-1)).filter(name => name.endsWith(".json")).map(name => name.slice(0, -5)));
    this.orphanAddresses = addressed.filter(item => item && !noticeFiles.has(item.record.id));
    span?.end?.({ files: files.length, notices: kept.length, addressed: addresses.size });
    return remember(kept);
  }
  noticeOf(row) {
    const id = typeof row === "string" ? row : noticeIdOf(row);
    return id ? this.noticesMemo?.index.get(id) || null : null;
  }
  noticeRecipientsOf(record) {
    const item = this.noticesMemo?.index.get(record?.id);
    return model().noticeRecipients(record, item?.record === record ? item.addresses || null : null);
  }
  noticeSendersOf(record) {
    const item = this.noticesMemo?.index.get(record?.id);
    return model().noticeSenders(record, item?.record === record ? item.addresses || null : null);
  }
  noticeRowOf(actor, path, record, recipients = this.noticeRecipientsOf(record)) {
    const { notifiesMember, forEveryone, fromAgent, sentBy, systemNotice } = model();
    if (!notifiesMember(record, recipients, actor)) return null;
    const at = Date.parse(record.at);
    if (sentBy(record, actor) && !systemNotice(record)) {
      const id = rowId(actor, "agent", record.key || record.id), paths = record.paths || [];
      return { id, group: `${AGENT_NOTICE_GROUP}${record.id}`, kind: "agent", reason: "agent-finished", sender: actor, senders: [actor], path: paths[0] || "",
        paths: [...paths], decisions: [...(record.decisions || [])], tasks: [...(record.tasks || [])], summary: (record.title || record.body).replace(/\s+/g, " ").slice(0, 200), agent: true, request: true, at, count: 1 };
    }
    return { id: rowId(actor, "message", record.id), group: `${NOTICE_GROUP}${record.id}`, kind: "message", reason: forEveryone(record) ? "notice-everyone" : "notice-you",
      sender: record.by, senders: [record.by], path, agent: fromAgent(record), at, count: 1 };
  }
  noticeOfAgentRow(actor, row) {
    const memo = this.noticesMemo;
    if (row?.kind !== "agent" || !actor || !memo) return null;
    if (memo.agentsOf !== actor) {
      const { sentBy, fromAgent } = model(), agents = new Map();
      for (const { record } of memo.list) {
        if (!sentBy(record, actor) || !fromAgent(record)) continue;
        const id = rowId(actor, "agent", record.key || record.id);
        if (!agents.has(id)) agents.set(id, record);
      }
      memo.agents = agents; memo.agentsOf = actor;
    }
    return memo.agents.get(row.id) || null;
  }
  noticeRows(actor, list, now = Date.now()) {
    const { shownUntil } = model();
    return list.filter(({ record }) => shownUntil(record) > now).map(({ path, record }) => this.noticeRowOf(actor, path, record)).filter(Boolean);
  }
  noticeShown(row, now = Date.now(), actor = row?.sender) {
    if ((row?.kind !== "message" && row?.kind !== "agent") || !this.noticesMemo) return true;
    const record = row.kind === "message" ? this.noticeOf(row)?.record : this.noticeOfAgentRow(actor, row);
    if (!record) return row.kind === "agent" && !String(row.group || "").startsWith(AGENT_NOTICE_GROUP);
    return model().shownUntil(record) > now;
  }
  async ingestNotices(actor, api, { force = false } = {}) {
    if (!this.delivery) return;
    const list = await this.notices({ force }), now = Date.now();
    if (now - (this.noticesPrunedAt || 0) >= NOTICE_PRUNE_EVERY_MS) { this.noticesPrunedAt = now; await this.pruneNotices(actor, list, now); }
    const unseen = this.noticeRows(actor, list, now).filter(row => !this.delivery.receipt(actor, row.id));
    if (!unseen.length) return;
    const fresh = unseen.filter(row => now - row.at < NOTICE_FRESH_MS), old = unseen.filter(row => now - row.at >= NOTICE_FRESH_MS);
    if (fresh.length) await this.delivery.ingest(actor, { rows: fresh }, api);
    if (old.length) await this.delivery.ingest(actor, { rows: old, quiet: true }, api);
  }
  async pruneNotices(actor, list, now = Date.now()) {
    const adapter = this.app?.vault?.adapter, old = list.filter(({ record }) => model().prunable(record, actor, now));
    const orphans = (this.orphanAddresses || []).filter(({ record }) => record.by === actor && now - Date.parse(record.at) > ORPHAN_ADDRESSES_MS);
    let removed = 0;
    for (const { path, addressesPath } of old) {
      try { if (addressesPath) await adapter.remove(addressesPath); await adapter.remove(path); removed++; }
      catch (error) { this.logger?.warn("notify.notice-prune-failed", { path, error: error?.code || error?.name || "Error" }); }
    }
    for (const { path } of orphans) { try { await adapter.remove(path); removed++; } catch (error) { this.logger?.warn("notify.notice-prune-failed", { path, error: error?.code || error?.name || "Error" }); } }
    if (removed) { this.invalidateNotices(); this.logger?.info?.("notify.notices-pruned", { count: removed }); }
  }
  async postNotice({ to, with: cosenders, title = "", body, paths, tasks, decisions, key, days, agent = null, byAgent = false, system = false }) {
    const storedKey = system ? model().systemKey(key) : key;
    if (system && !storedKey) throw refusal("An Orbit notice needs a key of 1–122 characters from A–Z, a–z, 0–9, '.', '_', ':' and '-' that does not start with orbit:.", "INVALID_ARGUMENT");
    if (!system && typeof key === "string" && key.startsWith(model().SYSTEM_KEY_PREFIX)) throw refusal("Keys that start with orbit: belong to Orbit's own notices.", "INVALID_ARGUMENT");
    if (system && cosenders !== undefined && !(Array.isArray(cosenders) && !cosenders.length)) throw refusal("An Orbit notice has no co-senders.", "INVALID_ARGUMENT");
    if (system) { agent = null; byAgent = false; }
    const recipients = identities().parseIdentities(to);
    if (!recipients) throw refusal(identities().INVALID_IDENTITY, "INVALID_ARGUMENT");
    const extra = cosenders === undefined || (Array.isArray(cosenders) && !cosenders.length) ? [] : identities().parseIdentities(cosenders, { max: model().NOTICE_SENDERS_MAX - 1 });
    if (!extra) throw refusal(`with names 1–${model().NOTICE_SENDERS_MAX - 1} co-senders: ${identities().INVALID_IDENTITY}`, "INVALID_ARGUMENT");
    if (extra.some(identity => identity.login === "*" || identity.agent === "*")) throw refusal("A co-sender is a member or one agent of a member (harness and model), not a pattern.", "INVALID_ARGUMENT");
    if (extra.length && byAgent && !agent) throw refusal(require("../../orbit-core/collab/agent-identity").INVALID_AGENT, "INVALID_ARGUMENT");
    const api = this.provider(), actor = api?.getActor?.();
    if (!actor || !this.current(actor, api)) throw refusal("No current Orbit identity: enable Orbit Identity and resolve its diagnostics before posting a notice.", "NOT_READY");
    for (const path of paths || []) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!file || file.extension !== "md" || file.path !== path) throw refusal(`Page is missing or outside the allowed scope: ${path}`, "NOT_FOUND");
      if (!this.allowed(path, api)) throw refusal(`Page is missing or outside the allowed scope: ${path}`, "HIDDEN_PATH");
    }
    const roster = new Set((api.getMembers?.() || []).map(member => member.id));
    for (const { login } of extra) if (!roster.has(login)) throw refusal(`Not a member of the team: ${login}`, "INVALID_ARGUMENT");
    for (const id of tasks || []) if (!api.get("task", id)) throw refusal(`Task not found: ${id}`, "NOT_FOUND");
    for (const id of decisions || []) if (!api.get("decision", id)) throw refusal(`Decision not found: ${id}`, "NOT_FOUND");
    const list = await this.notices({ force: true });
    if (storedKey) {
      const same = list.find(({ record }) => record.key === storedKey && (system || record.by === actor));
      if (same) return { notice: same.record, path: same.path, duplicate: true };
    }
    const now = new Date(), id = globalThis.crypto.randomUUID();
    const record = model().createNotice({ id, at: now.toISOString(), by: actor, agent, byAgent, to: model().loginsOf(recipients), title, body, paths, tasks, decisions, key: storedKey, ...(days === undefined ? {} : { days }) });
    const path = recordAt("notices", id, record.at), adapter = this.app.vault.adapter, folder = path.slice(0, path.lastIndexOf("/"));
    const poster = model().noticeSender(record), from = [poster, ...extra.filter(identity => identities().identityId(identity) !== identities().identityId(poster))];
    const addressed = model().needsAddresses(recipients, from) ? model().createAddresses({ id, at: record.at, by: actor, from, to: recipients }) : null;
    if (addressed) {
      const addressesPath = recordAt("noticeAddresses", id, record.at), addressesFolder = addressesPath.slice(0, addressesPath.lastIndexOf("/"));
      await this.ensureFolders(adapter, addressesFolder);
      await adapter.write(addressesPath, `${JSON.stringify(addressed.record, null, 2)}\n`);
    }
    if (!await adapter.exists(folder)) await this.ensureFolders(adapter, folder);
    await adapter.write(path, `${JSON.stringify(record, null, 2)}\n`);
    this.invalidateNotices();
    this.changed();
    void this.refresh().catch(() => {});
    return { notice: record, path, duplicate: false, recipients: addressed ? addressed.valid.to : model().projectedRecipients(record), senders: addressed?.valid.from || [poster] };
  }
  async ensureFolders(adapter, folder) {
    const parts = folder.split("/");
    for (let index = 1; index <= parts.length; index++) {
      const current = parts.slice(0, index).join("/");
      if (!await adapter.exists(current)) await adapter.mkdir(current);
    }
  }
  async withdrawNotice(id) {
    const api = this.provider(), actor = api?.getActor?.();
    if (!actor || !this.current(actor, api)) throw refusal("No current Orbit identity: enable Orbit Identity and resolve its diagnostics before withdrawing a notice.", "NOT_READY");
    const item = (await this.notices({ force: true })).find(({ record }) => record.id === id);
    if (!item) throw refusal("This notice is no longer on the message board.", "NOT_FOUND");
    if (item.record.by !== actor) throw refusal("Only the member who sent a notice can withdraw it.", "FORBIDDEN");
    if (item.addressesPath) { try { await this.app.vault.adapter.remove(item.addressesPath); } catch (error) { this.logger?.warn?.("notify.notice-addresses-remove-failed", { error: error?.code || error?.name || "Error" }); } }
    await this.app.vault.adapter.remove(item.path);
    const memo = this.noticesMemo;
    if (memo) { const list = memo.list.filter(entry => entry.record.id !== id); this.noticesMemo = { at: 0, list, index: new Map(list.map(entry => [entry.record.id, entry])) }; }
    this.changed();
    void this.refresh().catch(() => {});
    return { withdrawn: id };
  }
  noticeBoard(actor = this.provider()?.getActor?.()) {
    if (!actor) return null;
    if ((!this.noticesMemo || Date.now() - this.noticesMemo.at >= NOTICES_MAX_AGE_MS) && !this.noticesRun) void this.notices().catch(() => {});
    const list = this.noticesMemo?.list || [], now = Date.now(), { sentBy, sentByMember, shownUntil, forEveryone, fromAgent, noticeRecipients, noticeSenders, toAgentsOf } = model();
    const { addressedTo, memberIdentity } = identities(), me = memberIdentity(actor);
    const store = this.store(actor);
    const items = list.filter(({ record }) => shownUntil(record) > now).map(({ path, record, addresses }) => {
      const recipients = noticeRecipients(record, addresses || null), senders = noticeSenders(record, addresses || null), toMe = addressedTo(recipients, me), toMyAgents = toAgentsOf(recipients, actor);
      const system = model().systemNotice(record), mine = !system && (sentBy(record, actor) || sentByMember(record, actor, addresses || null));
      if (!toMe && !toMyAgents && !mine) return null;
      const row = this.noticeRowOf(actor, path, record, recipients);
      const read = row ? this.activityRead({ id: row.id, at: row.at }, store) : true;
      return { id: record.id, kind: "notice", row: row?.id || "", path, record, mine, everyone: forEveryone(record), agent: fromAgent(record), read, expires: shownUntil(record),
        from: system ? null : senders[0], senders: system ? [] : senders, recipients, toMe, toMyAgents, system };
    }).filter(Boolean);
    const listed = new Set(items.map(item => item.row).filter(Boolean));
    for (const row of this.delivery ? this.activity(actor) : []) {
      if (listed.has(row.id) || activitySection(row) !== "notices") continue;
      const item = this.noticeItemOf(row);
      if (item) items.push(item);
    }
    return { actor, items };
  }
  noticeItemOf(row) {
    const kind = row.kind === "release" ? "release" : row.kind === "notice" ? "orbit" : row.kind === "agent" ? "report" : "message";
    const release = kind === "release" ? this.releaseOf?.(row.path) || null : null;
    const title = kind === "release" ? release?.title || "" : kind === "orbit" ? activityText(row, "") : row.summary || row.title || "";
    return { id: `${kind}:${row.id}`, kind, row: row.id, path: row.path || "", record: null, title, body: release?.summary || "", by: kind === "orbit" ? "" : row.sender || "", at: row.at,
      paths: [...(row.paths || [])], mine: kind === "report", everyone: kind === "release", agent: kind === "report", read: row.read === true, open: kind !== "orbit", expires: 0 };
  }
}

module.exports = { Notices, NOTICE_GROUP, noticeIdOf, NOTICE_METHODS: Object.freeze(Object.getOwnPropertyNames(Notices.prototype).filter(name => name !== "constructor")) };
