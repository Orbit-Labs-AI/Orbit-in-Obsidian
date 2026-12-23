"use strict";

const { digest } = require("../../../../orbit-core/markdown/markdown");
const { readPluginData, savePluginData } = require("../../../../orbit-core/runtime/plugin-data");
const { readDeviceJson, writeDeviceFile } = require("./device-file");
const { visibleText } = require("../../../../orbit-core/stats/stats");
const { t, language } = require("../../../../orbit-core/runtime/i18n");

const HASH = /^[a-f0-9]{64}$/, DAY = 86400000, TOUCH = 20 * DAY, COMMENT_ROWS = 100, MAX_PROVIDED = 200, MAX_NOTICES = 500;
const CID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, PID = /^[A-Za-z0-9._:-]{1,128}$/;
const PEOPLE = new Set("sender author authors owner owners assignee assignees member members mention mentions".split(" "));
const isObj = v => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const str = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const noticeId = parts => digest(JSON.stringify(["notice", parts]));
const settingsFrom = v => ({ schema: 5, enabled: v?.enabled !== false, previews: v?.previews === true, kinds: { review: v?.kinds?.review !== false,
  agent: v?.kinds?.agent !== false } });

function validRows(rows) {
  if (!Array.isArray(rows) || rows.some(r => !isObj(r) || !HASH.test(r.id) || !["task", "page", "choice"].includes(r.kind) || !r.targetId)) {
    throw new Error(t("The reminders could not be read. Update the Orbit plugins together."));
  }
  return [...new Map(rows.map(r => [r.id, r])).values()];
}

function isTableSep(line) {
  const s = String(line || "").trim();
  if (!s.includes("---")) return false;
  return s.replace(/^\|/, "").replace(/\|$/, "").split("|").every(c => {
    const x = c.trim(), a = x[0] === ":" ? 1 : 0, b = x.endsWith(":") ? x.length - 1 : x.length;
    if (b - a < 3) return false;
    for (let i = a; i < b; i++) if (x[i] !== "-") return false;
    return true;
  });
}

function plainText(md, limit = 160) {
  const raw = String(md ?? "").replace(/\r\n?/g, "\n").replace(/^[ \t]{0,3}(?:`{3,}|~{3,})[^\n]*$/gm, " ");
  const s = visibleText(raw.split("\n").map(l => (isTableSep(l) ? " " : l)).join("\n"))
    .replace(/^[ \t]{0,3}>[ \t]?\[![^\]]*\][+-]?[ \t]*|^[ \t]{0,3}(?:>[ \t]?)+|^[ \t]{0,3}#{1,6}[ \t]+|^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[.\][ \t]+)?/gm, "")
    .replace(/\|/g, " ").replace(/\\([\\`*_{}[\]()#+\-.!|~=<>])/g, "$1").replace(/(\*\*|__|~~|==|`+|\$\$)/g, "").replace(/\s+/g, " ").trim();
  const ch = [...s];
  return ch.length > limit ? `${ch.slice(0, Math.max(1, limit - 1)).join("").trimEnd()}…` : s;
}

const plainTitle = (v, limit = 80) => plainText(v, limit).replace(/^[\s:：,，;；、·.。\-–—]+/u, "");

const noticesOf = v => (Array.isArray(v?.notices) ? v.notices.filter(n => isObj(n) && HASH.test(n.id) && n.summary && Array.isArray(n.paths) && Array.isArray(n.tasks)) : []);
const receiptsOf = v => (isObj(v?.receipts) ? { ...v.receipts } : {});

class Delivery {
  constructor(p, { settings = null, settingsUnread = false, file = "", stored = null, unread = false } = {}) {
    Object.assign(this, { p, file, unread, settingsUnread, config: settingsFrom(settings), list: [], receipts: {}, tail: Promise.resolve() });
    this.takeIn(stored);
    this.takeIn(settings);
    if (settings?.notices || settings?.receipts) void this.p.run(() => this.moveOut(), false);
  }
  takeIn(kept) {
    const known = new Set(this.list.map(n => n.id));
    this.list = [...this.list, ...noticesOf(kept).filter(n => !known.has(n.id))].sort((a, b) => b.at - a.at);
    this.receipts = { ...receiptsOf(kept), ...this.receipts };
  }
  queue(work) { const run = this.tail.then(work); this.tail = run.catch(() => {}); return run; }
  settled() { return this.tail; }
  moveOut() { return this.queue(async () => { await this.write(); await savePluginData(this.p, this.config); }); }
  save() { return this.queue(() => this.write()); }
  async write() {
    if (!this.file) return;
    if (this.unread) {
      this.takeIn(await readDeviceJson(this.file));
      this.unread = false;
    }
    await writeDeviceFile(this.file, `${JSON.stringify({ notices: this.list, receipts: this.receipts })}\n`);
  }
  capped(list) {
    const st = this.p.store();
    let over = list.length - MAX_NOTICES;
    return list.toReversed().filter(n => !(over > 0 && st.get(`r:${n.id}`) === 1 && over--)).toReversed();
  }
  receipt(id) { return this.receipts[id] || ""; }
  notices() { return this.list.map(n => ({ ...n, delivery: this.receipts[n.id] || "" })); }
  settings(pt) {
    let before = this.config;
    const change = () => { this.config = settingsFrom({ ...before, ...pt, kinds: { ...before.kinds, ...pt?.kinds } }); };
    change();
    return this.queue(async () => {
      const found = this.settingsUnread && await this.readSettings();
      if (found) { before = found; change(); }
      await savePluginData(this.p, this.config);
    }).catch(e => { this.config = before; throw e; });
  }
  async readSettings() {
    const { state, data } = await readPluginData(this.p);
    if (state === "unreadable") return null;
    this.takeIn(data);
    await this.write();
    this.settingsUnread = false;
    return settingsFrom(data);
  }
  async ingest(inp) {
    if (this.receipts[inp.id]) return "duplicate";
    this.list = this.capped([inp, ...this.list].sort((a, b) => b.at - a.at));
    this.receipts[inp.id] = "pending";
    try { await this.save(); }
    catch (e) { this.list = this.list.filter(n => n.id !== inp.id); delete this.receipts[inp.id]; throw e; }
    return "added";
  }
  async pageRenamed(path, old) {
    if (!this.list.some(n => n.paths.includes(old))) return;
    this.list = this.list.map(n => (n.paths.includes(old) ? { ...n, paths: [...new Set(n.paths.map(p => (p === old ? path : p)))] } : n));
    await this.save();
  }
  async refresh(rows = []) {
    const p = this.p, now = Date.now(), cfg = this.config, st = p.store(), rc = this.receipts;
    if (this.disposed || !p.current()) return;
    const seen = (id, k) => st.get(`b:${id}`) === 1 || st.get(`${k}:${id}`) === 1, putOff = r => p.snoozedUntil(r);
    const list = this.list.filter(n => now - n.at < 30 * DAY), here = new Set([...list, ...rows].map(x => x.id)), gone = Object.keys(rc).filter(id => !here.has(id));
    const tidied = gone.length > 0 || list.length !== this.list.length;
    const rings = r => (putOff(r) ? putOff(r) <= now && st.stamp(`b:${r.id}`) < putOff(r) && rc[r.id] !== "failed" : !rc[r.id] && !seen(r.id, "t"));
    this.list = list;
    for (const id of gone) delete rc[id];
    const ban = cfg.enabled ? [
      ...this.list.filter(n => rc[n.id] === "pending" && cfg.kinds.agent && !seen(n.id, "r")).map(n => [1, n]),
      ...rows.filter(r => !r.acknowledged && p.archivedAt(r) === undefined && rings(r) && (r.kind !== "page" || cfg.kinds.review)).map(r => [0, r]),
    ] : [];
    if (!ban.length) return void (tidied && (await this.save()));
    for (const [, x] of ban) rc[x.id] = "submitted";
    const unsaved = await this.save().then(() => null, e => e);
    const [isN, r] = ban[0], ex = cfg.previews && isN ? plainText(r.summary, 120) : "";
    const hd = t(
      isN ? "Your agent finished a task: please review"
        : r.kind === "page" ? "This page waits for your review"
          : r.kind === "choice" ? "This choice is due for revisit"
            : r.reason === "Overdue" ? "This task is overdue" : "This task is due soon",
    );
    const tx = ex ? t("{text}: {excerpt}", { text: hd, excerpt: ex }) : hd, id = ban.length === 1 ? r.id : null;
    const body = id ? tx : t("{count} new updates · {text}", { count: ban.length, text: tx });
    let ok = false;
    try { ok = Boolean(p.notifier.notify({ title: plainTitle(isN ? r.summary : r.title, 40) || "Orbit", body, tag: "orbit-notify",
      onClick: () => !this.disposed && void p.run(() => p.openTarget(id)) })?.ok);
    } catch {}
    if (ok) {
      const marks = ban.flatMap(([isNotice, x]) => [[`b:${x.id}`, 1], ...(!isNotice && putOff(x) ? [[`t:${x.id}`, null]] : [])]);
      try { st.setMany(Object.fromEntries(marks)); } catch {}
    } else { for (const [, x] of ban) rc[x.id] = "failed"; await this.save(); }
    if (unsaved) throw unsaved;
  }
  retry() { const ls = new Set(this.list.map(n => n.id));
  for (const [id, v] of Object.entries(this.receipts)) if (v === "failed") ls.has(id) ? (this.receipts[id] = "pending") : delete this.receipts[id];
  return this.save();
  }
  dispose() { this.disposed = true; }
}

function commentRows(threads, read = () => false) {
  const rows = [];
  for (const th of threads || []) {
    const thH = th.comments?.[0]?.heads || [];
    for (const c of th.comments || []) {
      if (c.deleted || !c.authors?.includes?.("agent")) continue;
      const first = !c.depth, src = first ? th.anchor : c.origin;
      rows.push({
        id: c.id, threadId: th.id, parentId: c.parentId || null, first, text: String(c.body || ""), agent: c.agent || null,
        at: Date.parse(c.createdAt || "") || 0, path: th.path, quote: (first ? src?.quote || src?.original : src?.quote) || "",
        startLine: src?.startLine ?? null, headings: src?.headings || [], state: th.state, heads: c.heads || [],
        threadHeads: thH, gone: th.document?.state === "deleted", read: read(c.id),
      });
    }
  }
  return rows.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id)).slice(0, COMMENT_ROWS);
}

function cleanProvidedItem(pid, raw) {
  if (!isObj(raw) || Object.keys(raw).some(k => PEOPLE.has(k.toLowerCase()))) return null;
  const id = str(raw.id, 256), title = str(raw.title, 240), sec = raw.section === "todo" || raw.section === "activity" ? raw.section : "";
  if (!id || !sec || !title) return null;
  return {
    id: digest(JSON.stringify(["provided", pid, id])), rawId: id, providerId: pid, kind: "provided", section: sec, targetId: id,
    category: str(raw.category, 64) || "provided", title, reason: str(raw.reason, 160),
    at: Number.isFinite(raw.at) ? raw.at : Date.parse(raw.at || "") || 0, open: typeof raw.open === "function" ? raw.open : null,
  };
}

class Lists {
  bump() {
    this.epoch = (this.epoch || 0) + 1;
    this.changed?.();
    this.schedule?.();
  }
  provide(id, prov) {
    if (typeof id !== "string" || !PID.test(id) || typeof prov?.list !== "function") throw new Error("Invalid provider.");
    this.withdraw(id); this.providers ||= new Map();
    let off = null; try { off = prov.onChange?.(() => this.bump()); } catch {}
    this.providers.set(id, { prov, off: typeof off === "function" ? off : null });
    return (this.bump(), () => this.withdraw(id));
  }
  withdraw(id) {
    const e = this.providers?.get(id);
    if (!e) return false;
    try { e.off?.(); } catch {}
    this.providers.delete(id);
    if (!this.providers.size && !this.provider?.() && this.lastCount?.open) {
      this.updateCount?.(0, 0);
    }
    this.bump();
    return true;
  }
  providedRows(sec = "todo") {
    const out = [];
    for (const [id, e] of this.providers || []) {
      let raw; try { raw = e.prov.list(); } catch { continue; }
      for (let i = 0, n = 0, ls = Array.isArray(raw) ? raw : []; i < ls.length && n < MAX_PROVIDED; i++) {
        const c = cleanProvidedItem(id, ls[i]);
        if (c?.section === sec) { out.push(c); n++; }
      }
    }
    return out;
  }
  choiceRows() {
    try {
      return (this.provider?.()?.choices?.revisitDue?.() || []).filter(c => c && !c.deleted && typeof c.id === "string").map(c => ({
        id: digest(JSON.stringify(["choice", c.id, c.revisitAt || ""])), kind: "choice", category: "choice-revisit",
        targetId: c.id, title: String(c.title || ""), reason: "Revisit", due: String(c.revisitAt || ""), at: Date.parse(c.updatedAt || c.createdAt || "") || 0,
      }));
    } catch { return []; }
  }
  todoKey(r) {
    return r?.kind === "task" || r?.kind === "choice" ? digest(JSON.stringify([r.kind, r.targetId, r.due || ""])) : r?.id || "";
    }
  archivedAt(r, st = this.store()) { const at = st.get(`a:${this.todoKey(r)}`); return Number.isSafeInteger(at) ? at : undefined; }
  keepAlive(keys) { const st = this.store(), now = Date.now(); for (const k of keys) st.has(k) && now - st.stamp(k) > TOUCH && st.touch(k); }
  todoRead(id, st = this.store()) { return st.get(`t:${id}`) === 1; }
  todoList(rows, record = false) {
    const st = this.store(), open = [], archived = [];
    const seenChoices = new Set(
      (rows || []).filter(r => r?.kind === "choice").map(r => r.targetId),
    );
    const extraChoices = this.choiceRows().filter(c => !seenChoices.has(c.targetId));
    for (const r of [...(rows || []), ...extraChoices, ...this.providedRows("todo")]) {
      if (r.acknowledged) continue;
      if (record) this.keepAlive([`a:${this.todoKey(r)}`, `t:${r.id}`, `b:${r.id}`]);
      const at = this.archivedAt(r, st);
      at === undefined ? open.push(r) : archived.push({ ...r, archivedAt: at });
    }
    return { open, archived: archived.sort((a, b) => b.archivedAt - a.archivedAt) };
  }
  async todoRows(fresh = false) {
    try {
      return (await this.snapshot(fresh)).rows;
    } catch (e) {
      if (e?.notReady === true && this.providers?.size > 0) {
        await this.ensureStore?.().catch(() => {});
        return [];
      }
      throw e;
    }
  }
  markFlag(p, re, ids, read, quiet = false) {
    const st = this.store(), vals = {};
    for (const id of ids) if (re.test(id) && (st.get(`${p}:${id}`) === 1) !== read) vals[`${p}:${id}`] = read ? 1 : null;
    const n = Object.keys(vals).length;
    n && st.setMany(vals);
    quiet || this.changed();
    return n;
  }
  markTodos(ids, read, quiet = false) { this.markFlag("t", HASH, ids, read, quiet); }
  markNotices(ids, read) { this.markFlag("r", HASH, ids, read); }
  markComments(ids, read) {
    const n = this.markFlag("c", CID, ids, read);
    if (n && Number.isFinite(this._commentUnread)) this._commentUnread = Math.max(0, this._commentUnread + (read ? -n : n));
    }
  async markAll(tab) {
    if (tab === "todo") {
      const rows = await this.todoRows();
      this.markTodos(this.todoList(rows).open.map(r => r.id), true);
    } else if (tab === "comments") {
      this.markComments((await this.commentList()).filter(r => !r.read).map(r => r.id), true);
    } else {
      this.markNotices(this.noticeList().filter(n => !n.read).map(n => n.id), true);
    }
  }
  archiveTodos(rows) {
    const st = this.store(), now = Date.now(), vals = {};
    for (const r of rows) { const k = this.todoKey(r); if (k && st.get(`a:${k}`) === undefined) vals[`a:${k}`] = now; }
    this.markTodos(rows.map(r => r.id), true, true);
    Object.keys(vals).length && st.setMany(vals);
    this.changed();
  }
  restoreTodo(r) {
    const st = this.store(), k = this.todoKey(r);
    k && st.get(`a:${k}`) !== undefined && st.setMany({ [`a:${k}`]: null }); this.changed(); }
  noticeList() { const st = this.store(); return (this.delivery?.notices() || []).map(n => ({ ...n, read: st.get(`r:${n.id}`) === 1 })); }
  commentsApi() { const a = this.provider?.(); return a?.comments?.version === 1 ? a.comments : null; }
  async commentList() {
    const pg = await this.needComments().threads({ writer: "agent", limit: COMMENT_ROWS });
    const st = this.store(), rows = commentRows(pg?.threads, id => this.commentRead(id, st));
    this.keepAlive(rows.filter(r => r.read).map(r => `c:${r.id}`));
    return (this._commentUnread = rows.filter(r => !r.read).length, rows);
  }
  commentRead(id, st = this.store()) { return st.get(`c:${id}`) === 1; }
}

module.exports = {
  Delivery, isObj, settingsFrom, validRows, noticeId, plainText, plainTitle, isTableSep, HASH, DAY, Lists, commentRows, cleanProvidedItem, t, language };
