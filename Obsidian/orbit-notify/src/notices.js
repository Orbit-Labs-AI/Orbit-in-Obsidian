"use strict";
const { place, recordAt } = require("../../orbit-collab-core/store-layout");
const { rowId, activityText } = require("../../orbit-collab-core/notifications");
const { activitySection } = require("../../orbit-collab-core/notify-sections");

const model = () => require("../../orbit-core/collab/notices");
const identities = () => require("../../orbit-core/collab/identities");
const refusal = (message, code) => Object.assign(new Error(message), { code });
const NOTICES_MAX_AGE_MS = 30000, NOTICE_MONTHS = 4, NOTICES_LISTED_MAX = 500, NOTICE_FRESH_MS = 7 * 86400000;
const NOTICE_PRUNE_EVERY_MS = 86400000, ORPHAN_ADDRESSES_MS = 2 * 86400000, MONTH_FOLDER = /^\d{4}-\d{2}$/;
const NOTICE_GROUP = "message:", AGENT_NOTICE_GROUP = "agent:notice:";
const monthKey = time => { const d = new Date(time); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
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
      this.noticesMemo = { at: now, list, index: new Map(list.map(i => [i.record.id, i])) };
      if (!before || before.length !== list.length || before.some((i, n) => i.record !== list[n].record || i.path !== list[n].path || i.addresses !== list[n].addresses)) this.changed();
      return list;
    };
    try { if (!adapter?.exists || !await adapter.exists(folder)) return remember([]); }
    catch { return this.noticesMemo?.list || []; }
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
    try { addressFiles = await listFolder(place("noticeAddresses")); } catch {}
    const span = this.logger?.span?.("notify.notices"), M = model();
    const read = async (path, validate) => {
      const name = path.split("/").at(-1);
      if (!name.endsWith(".json")) return null;
      try {
        const stat = await adapter.stat(path), stamp = `${stat?.mtime}:${stat?.size}`;
        let entry = cache.get(path);
        if (entry?.stamp !== stamp) {
          if (!(stat?.size <= M.NOTICE_BYTES_MAX)) throw new Error("Notice too large.");
          entry = { stamp, record: validate(JSON.parse(await adapter.read(path)), name) };
          cache.set(path, entry);
        }
        return entry.record ? { path, record: entry.record } : null;
      } catch { cache.delete(path); return null; }
    };
    const [notices, addressed] = await Promise.all([Promise.all(files.map(p => read(p, M.validNotice))), Promise.all(addressFiles.map(p => read(p, M.validAddresses)))]);
    const addresses = new Map(addressed.filter(Boolean).map(i => [i.record.id, i]));
    const list = notices.filter(Boolean).map(item => {
      const found = addresses.get(item.record.id);
      return found && M.consistentAddresses(item.record, found.record) ? { ...item, addresses: found.record, addressesPath: found.path } : item;
    });
    const kept = M.withoutRepeatedSystemNotices(list).sort((a, b) => Date.parse(b.record.at) - Date.parse(a.record.at) || a.record.id.localeCompare(b.record.id)).slice(0, NOTICES_LISTED_MAX);
    const listed = new Set([...files, ...addressFiles]);
    for (const p of [...cache.keys()]) if (!listed.has(p)) cache.delete(p);
    const noticeIds = new Set(files.map(p => p.split("/").at(-1)).filter(n => n.endsWith(".json")).map(n => n.slice(0, -5)));
    this.orphanAddresses = addressed.filter(i => i && !noticeIds.has(i.record.id));
    span?.end?.({ files: files.length, notices: kept.length, addressed: addresses.size });
    return remember(kept);
  }

  noticeOf(row) { const id = typeof row === "string" ? row : noticeIdOf(row); return id ? this.noticesMemo?.index.get(id) || null : null; }
  noticeRecipientsOf(record) { const item = this.noticesMemo?.index.get(record?.id); return model().noticeRecipients(record, item?.record === record ? item.addresses || null : null); }
  noticeSendersOf(record) { const item = this.noticesMemo?.index.get(record?.id); return model().noticeSenders(record, item?.record === record ? item.addresses || null : null); }

  noticeRowOf(actor, path, record, recipients = this.noticeRecipientsOf(record)) {
    const M = model();
    if (!M.notifiesMember(record, recipients, actor)) return null;
    const at = Date.parse(record.at);
    if (M.sentBy(record, actor) && !M.systemNotice(record)) {
      const paths = record.paths || [];
      return {
        id: rowId(actor, "agent", record.key || record.id), group: `${AGENT_NOTICE_GROUP}${record.id}`, kind: "agent", reason: "agent-finished",
        sender: actor, senders: [actor], path: paths[0] || "", paths: [...paths], decisions: [...(record.decisions || [])], tasks: [...(record.tasks || [])],
        summary: (record.title || record.body).replace(/\s+/g, " ").slice(0, 200), agent: true, request: true, at, count: 1,
      };
    }
    return {
      id: rowId(actor, "message", record.id), group: `${NOTICE_GROUP}${record.id}`, kind: "message",
      reason: M.forEveryone(record) ? "notice-everyone" : "notice-you", sender: record.by, senders: [record.by], path, agent: M.fromAgent(record), at, count: 1,
    };
  }

  noticeOfAgentRow(actor, row) {
    const memo = this.noticesMemo;
    if (row?.kind !== "agent" || !actor || !memo) return null;
    if (memo.agentsOf !== actor) {
      const M = model(), agents = new Map();
      for (const { record } of memo.list) {
        if (!M.sentBy(record, actor) || !M.fromAgent(record)) continue;
        const id = rowId(actor, "agent", record.key || record.id);
        if (!agents.has(id)) agents.set(id, record);
      }
      memo.agents = agents; memo.agentsOf = actor;
    }
    return memo.agents.get(row.id) || null;
  }

  noticeRows(actor, list, now = Date.now()) {
    const M = model();
    return list.filter(({ record }) => M.shownUntil(record) > now).map(({ path, record }) => this.noticeRowOf(actor, path, record)).filter(Boolean);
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
    const unseen = this.noticeRows(actor, list, now).filter(r => !this.delivery.receipt(actor, r.id));
    if (!unseen.length) return;
    const fresh = unseen.filter(r => now - r.at < NOTICE_FRESH_MS), old = unseen.filter(r => now - r.at >= NOTICE_FRESH_MS);
    if (fresh.length) await this.delivery.ingest(actor, { rows: fresh }, api);
    if (old.length) await this.delivery.ingest(actor, { rows: old, quiet: true }, api);
  }

  async pruneNotices(actor, list, now = Date.now()) {
    const adapter = this.app?.vault?.adapter, M = model();
    const targets = [...list.filter(({ record }) => M.prunable(record, actor, now)), ...(this.orphanAddresses || []).filter(({ record }) => record.by === actor && now - Date.parse(record.at) > ORPHAN_ADDRESSES_MS)];
    let removed = 0;
    for (const { path, addressesPath } of targets) {
      try { if (addressesPath) await adapter.remove(addressesPath); await adapter.remove(path); removed++; }
      catch (e) { this.logger?.warn("notify.notice-prune-failed", { path, error: e?.code || e?.name || "Error" }); }
    }
    if (removed) { this.invalidateNotices(); this.logger?.info?.("notify.notices-pruned", { count: removed }); }
  }

  async postNotice({ to, with: cosenders, title = "", body, paths, tasks, decisions, key, days, agent = null, byAgent = false, system = false }) {
    const M = model(), I = identities(), storedKey = system ? M.systemKey(key) : key;
    if (system && !storedKey) throw refusal("An Orbit notice needs a key of 1–122 characters from A–Z, a–z, 0–9, '.', '_', ':' and '-' that does not start with orbit:.", "INVALID_ARGUMENT");
    if (!system && typeof key === "string" && key.startsWith(M.SYSTEM_KEY_PREFIX)) throw refusal("Keys that start with orbit: belong to Orbit's own notices.", "INVALID_ARGUMENT");
    if (system && cosenders !== undefined && !(Array.isArray(cosenders) && !cosenders.length)) throw refusal("An Orbit notice has no co-senders.", "INVALID_ARGUMENT");
    if (system) { agent = null; byAgent = false; }
    const recipients = I.parseIdentities(to);
    if (!recipients) throw refusal(I.INVALID_IDENTITY, "INVALID_ARGUMENT");
    const extra = cosenders === undefined || (Array.isArray(cosenders) && !cosenders.length) ? [] : I.parseIdentities(cosenders, { max: M.NOTICE_SENDERS_MAX - 1 });
    if (!extra) throw refusal(`with names 1–${M.NOTICE_SENDERS_MAX - 1} co-senders: ${I.INVALID_IDENTITY}`, "INVALID_ARGUMENT");
    if (extra.some(id => id.login === "*" || id.agent === "*")) throw refusal("A co-sender is a member or one agent of a member (harness and model), not a pattern.", "INVALID_ARGUMENT");
    if (extra.length && byAgent && !agent) throw refusal(require("../../orbit-core/collab/agent-identity").INVALID_AGENT, "INVALID_ARGUMENT");
    const api = this.provider(), actor = api?.getActor?.();
    if (!actor || !this.current(actor, api)) throw refusal("No current Orbit identity: enable Orbit Identity and resolve its diagnostics before posting a notice.", "NOT_READY");
    for (const p of paths || []) {
      const file = this.app.vault.getAbstractFileByPath(p);
      if (!file || file.extension !== "md" || file.path !== p) throw refusal(`Page is missing or outside the allowed scope: ${p}`, "NOT_FOUND");
      if (!this.allowed(p, api)) throw refusal(`Page is missing or outside the allowed scope: ${p}`, "HIDDEN_PATH");
    }
    const roster = new Set((api.getMembers?.() || []).map(m => m.id));
    for (const { login } of extra) if (!roster.has(login)) throw refusal(`Not a member of the team: ${login}`, "INVALID_ARGUMENT");
    for (const id of tasks || []) if (!api.get("task", id)) throw refusal(`Task not found: ${id}`, "NOT_FOUND");
    for (const id of decisions || []) if (!api.get("decision", id)) throw refusal(`Decision not found: ${id}`, "NOT_FOUND");
    const list = await this.notices({ force: true });
    if (storedKey) { const same = list.find(({ record }) => record.key === storedKey && (system || record.by === actor)); if (same) return { notice: same.record, path: same.path, duplicate: true }; }
    const id = globalThis.crypto.randomUUID(), adapter = this.app.vault.adapter;
    const record = M.createNotice({ id, at: new Date().toISOString(), by: actor, agent, byAgent, to: M.loginsOf(recipients), title, body, paths, tasks, decisions, key: storedKey, ...(days === undefined ? {} : { days }) });
    const path = recordAt("notices", id, record.at), poster = M.noticeSender(record);
    const from = [poster, ...extra.filter(i => I.identityId(i) !== I.identityId(poster))];
    const addressed = M.needsAddresses(recipients, from) ? M.createAddresses({ id, at: record.at, by: actor, from, to: recipients }) : null;
    if (addressed) {
      const addrPath = recordAt("noticeAddresses", id, record.at);
      await this.ensureFolders(adapter, addrPath.slice(0, addrPath.lastIndexOf("/")));
      await adapter.write(addrPath, `${JSON.stringify(addressed.record, null, 2)}\n`);
    }
    const folder = path.slice(0, path.lastIndexOf("/"));
    if (!await adapter.exists(folder)) await this.ensureFolders(adapter, folder);
    await adapter.write(path, `${JSON.stringify(record, null, 2)}\n`);
    this.invalidateNotices();
    this.changed();
    void this.refresh().catch(() => {});
    return { notice: record, path, duplicate: false, recipients: addressed ? addressed.valid.to : M.projectedRecipients(record), senders: addressed?.valid.from || [poster] };
  }

  async ensureFolders(adapter, folder) {
    const parts = folder.split("/");
    for (let i = 1; i <= parts.length; i++) { const cur = parts.slice(0, i).join("/"); if (!await adapter.exists(cur)) await adapter.mkdir(cur); }
  }

  async withdrawNotice(id) {
    const api = this.provider(), actor = api?.getActor?.();
    if (!actor || !this.current(actor, api)) throw refusal("No current Orbit identity: enable Orbit Identity and resolve its diagnostics before withdrawing a notice.", "NOT_READY");
    const item = (await this.notices({ force: true })).find(({ record }) => record.id === id);
    if (!item) throw refusal("This notice is no longer on the message board.", "NOT_FOUND");
    if (item.record.by !== actor) throw refusal("Only the member who sent a notice can withdraw it.", "FORBIDDEN");
    if (item.addressesPath) try { await this.app.vault.adapter.remove(item.addressesPath); } catch (e) { this.logger?.warn?.("notify.notice-addresses-remove-failed", { error: e?.code || e?.name || "Error" }); }
    await this.app.vault.adapter.remove(item.path);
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
    if ((!this.noticesMemo || Date.now() - this.noticesMemo.at >= NOTICES_MAX_AGE_MS) && !this.noticesRun) void this.notices().catch(() => {});
    const list = this.noticesMemo?.list || [], now = Date.now(), M = model(), I = identities(), me = I.memberIdentity(actor), store = this.store(actor);
    const items = list.filter(({ record }) => M.shownUntil(record) > now).map(({ path, record, addresses }) => {
      const recipients = M.noticeRecipients(record, addresses || null), senders = M.noticeSenders(record, addresses || null);
      const toMe = I.addressedTo(recipients, me), toMyAgents = M.toAgentsOf(recipients, actor), system = M.systemNotice(record);
      const mine = !system && (M.sentBy(record, actor) || M.sentByMember(record, actor, addresses || null));
      if (!toMe && !toMyAgents && !mine) return null;
      const row = this.noticeRowOf(actor, path, record, recipients), read = row ? this.activityRead({ id: row.id, at: row.at }, store) : true;
      return {
        id: record.id, kind: "notice", row: row?.id || "", path, record, mine, everyone: M.forEveryone(record), agent: M.fromAgent(record),
        read, expires: M.shownUntil(record), from: system ? null : senders[0], senders: system ? [] : senders, recipients, toMe, toMyAgents, system,
      };
    }).filter(Boolean);
    const listed = new Set(items.map(i => i.row).filter(Boolean));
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
    return {
      id: `${kind}:${row.id}`, kind, row: row.id, path: row.path || "", record: null, title, body: release?.summary || "",
      by: kind === "orbit" ? "" : row.sender || "", at: row.at, paths: [...(row.paths || [])], mine: kind === "report",
      everyone: kind === "release", agent: kind === "report", read: row.read === true, open: kind !== "orbit", expires: 0,
    };
  }
}

module.exports = { Notices, NOTICE_METHODS: Object.freeze(Object.getOwnPropertyNames(Notices.prototype).filter(name => name !== "constructor")) };
