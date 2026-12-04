"use strict";
const { digest } = require("../../../../orbit-core/markdown/markdown");
const { t } = require("../../../../orbit-core/runtime/i18n");

const HASH = /^[a-f0-9]{64}$/;
const SETTINGS_SCHEMA = 5, STATE_SCHEMA = 1, LIMIT = 20000, MINUTE = 60000, DAY = 86400000;
const NOTICES = 500, RETENTION = 30 * DAY, CAP = 15000;
const FOLD_MS = 30 * MINUTE, PAGE_GRACE = 2 * MINUTE;
const ITEM_CHARS = 40, EXCERPT_CHARS = 120, SUMMARY_CHARS = 200, PATH_CHARS = 1024, ID_CHARS = 256, LIST_MAX = 20;
const KINDS = Object.freeze(["review", "agent"]);
const STATUSES = Object.freeze(["baseline", "pending", "submitted", "folded", "snoozed", "failed"]);
const REMINDER_KINDS = Object.freeze(["task", "page"]), CATEGORIES = Object.freeze(["deadline", "page-review"]);

const clone = value => JSON.parse(JSON.stringify(value));
const object = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const stamp = value => Number.isSafeInteger(value) && value >= 0;
const text = (value, max) => typeof value === "string" && value.length <= max;
const strings = max => value => Array.isArray(value) && value.length <= LIST_MAX && value.every(item => typeof item === "string" && item.length > 0 && item.length <= max)
  && new Set(value).size === value.length;
const receipt = (status, at, until = 0) => ({ status, at, until });
const validReceipt = (id, entry) => HASH.test(id) && object(entry) && Object.keys(entry).sort().join(",") === "at,status,until" && STATUSES.includes(entry.status)
  && stamp(entry.at) && stamp(entry.until);

function initialSettings() { return { schema: SETTINGS_SCHEMA, enabled: true, previews: false, kinds: { review: true, agent: true } }; }
function initialState() { return { schema: STATE_SCHEMA, receipts: {}, folds: {}, notices: [], rebaseline: true }; }
const noticeId = parts => digest(JSON.stringify(["notice", parts]));
const noticeGroup = (id, paths) => (paths.length ? `page:${paths[0]}` : `notice:${id}`);
function validNotice(value) {
  return object(value) && Object.keys(value).sort().join(",") === "at,group,id,paths,summary,tasks" && HASH.test(value.id) && text(value.group, PATH_CHARS + 8)
    && value.group.length > 0 && stamp(value.at) && text(value.summary, SUMMARY_CHARS) && value.summary.trim().length > 0 && strings(PATH_CHARS)(value.paths)
    && strings(ID_CHARS)(value.tasks);
}
function validateSettings(value) {
  if (!object(value) || Object.keys(value).sort().join(",") !== "enabled,kinds,previews,schema" || value.schema !== SETTINGS_SCHEMA || typeof value.enabled !== "boolean"
    || typeof value.previews !== "boolean" || !object(value.kinds) || Object.keys(value.kinds).sort().join(",") !== [...KINDS].sort().join(",")
    || !KINDS.every(kind => typeof value.kinds[kind] === "boolean")) throw new Error(t("Invalid notification preferences."));
  return clone(value);
}
function settingsFrom(value) {
  const next = initialSettings(), source = object(value) ? value : {};
  if (typeof source.enabled === "boolean") next.enabled = source.enabled;
  if (typeof source.previews === "boolean") next.previews = source.previews;
  for (const kind of KINDS) if (typeof source.kinds?.[kind] === "boolean") next.kinds[kind] = source.kinds[kind];
  return next;
}
function validateState(value) {
  const fail = () => { throw new Error(t("Notification state is unavailable.")); };
  if (!object(value) || Object.keys(value).sort().join(",") !== "folds,notices,rebaseline,receipts,schema" || value.schema !== STATE_SCHEMA || typeof value.rebaseline !== "boolean") fail();
  if (!object(value.receipts) || Object.keys(value.receipts).length > LIMIT || !Object.entries(value.receipts).every(([id, entry]) => validReceipt(id, entry))) fail();
  if (!object(value.folds) || Object.keys(value.folds).length > LIMIT || !Object.entries(value.folds).every(([group, at]) => group.length > 0 && group.length <= PATH_CHARS + 8 && stamp(at))) fail();
  if (!Array.isArray(value.notices) || value.notices.length > NOTICES || !value.notices.every(validNotice) || new Set(value.notices.map(notice => notice.id)).size !== value.notices.length) fail();
  return clone(value);
}
function stateFrom(value) { try { return validateState(value); } catch { return initialState(); } }
function readData(value) {
  if (!object(value)) return { settings: initialSettings(), state: null, rewrite: false };
  const settings = settingsFrom(value);
  if (value.schema === 4) {
    const state = { schema: STATE_SCHEMA, receipts: object(value.receipts) ? value.receipts : {}, folds: object(value.folds) ? value.folds : {},
      notices: Array.isArray(value.notices) ? value.notices : [], rebaseline: typeof value.rebaseline === "boolean" ? value.rebaseline : true };
    return { settings, state: stateFrom(state), rewrite: true };
  }
  if ([1, 2, 3].includes(value.schema)) return { settings, state: legacyState(value), rewrite: true };
  return { settings, state: null, rewrite: false };
}
function legacyState(value) {
  const next = initialState();
  const bucket = object(value.actors) && object(value.actors.me) ? value.actors.me : null;
  if (bucket) {
    const receipts = value.schema === 1 ? bucket : bucket.receipts;
    for (const [id, entry] of Object.entries(object(receipts) ? receipts : {})) if (validReceipt(id, entry)) next.receipts[id] = receipt(entry.status, entry.at, entry.until);
    for (const row of value.schema !== 1 && Array.isArray(bucket.inbox) ? bucket.inbox : []) {
      if (!object(row) || row.kind !== "agent" || !HASH.test(row.id) || !stamp(row.at) || next.notices.some(notice => notice.id === row.id)) continue;
      const summary = typeof row.summary === "string" ? row.summary.trim().slice(0, SUMMARY_CHARS) : "";
      const paths = strings(PATH_CHARS)(row.paths) ? [...row.paths] : [], tasks = strings(ID_CHARS)(row.tasks) ? [...row.tasks] : [];
      if (summary) next.notices.push({ id: row.id, group: noticeGroup(row.id, paths), at: row.at, summary, paths, tasks });
    }
    const kept = new Set(next.notices.map(notice => notice.id));
    for (const id of Object.keys(next.receipts)) if (!kept.has(id)) delete next.receipts[id];
  }
  next.rebaseline = true;
  next.notices.sort((a, b) => b.at - a.at).splice(NOTICES);
  const receipts = Object.entries(next.receipts);
  if (receipts.length > CAP) next.receipts = Object.fromEntries(receipts.sort((a, b) => b[1].at - a[1].at).slice(0, CAP));
  return stateFrom(next);
}
function validRows(rows) {
  if (!Array.isArray(rows) || rows.length > LIMIT || rows.some(row => !object(row) || !HASH.test(row.id) || !REMINDER_KINDS.includes(row.kind) || typeof row.targetId !== "string"
    || !row.targetId || typeof row.title !== "string" || typeof row.reason !== "string" || (row.category !== undefined && !CATEGORIES.includes(row.category))
    || (row.acknowledged !== undefined && typeof row.acknowledged !== "boolean") || (row.sourcePath !== undefined && typeof row.sourcePath !== "string")
    || (row.due !== undefined && typeof row.due !== "string") || (row.review !== undefined && typeof row.review !== "string"))) {
    throw new Error(t("The reminders could not be read. Update the Orbit plugins together."));
  }
  return [...new Map(rows.map(row => [row.id, row])).values()];
}
function prune(state, rows, now) {
  let changed = false;
  const notices = state.notices.filter(notice => now - notice.at < RETENTION);
  if (notices.length !== state.notices.length) { state.notices = notices; changed = true; }
  const keep = new Set([...rows.map(row => row.id), ...state.notices.map(notice => notice.id)]);
  const needed = (id, entry) => keep.has(id) || (entry.status === "snoozed" && entry.until > now);
  for (const [id, entry] of Object.entries(state.receipts)) if (!needed(id, entry) && now - entry.at > RETENTION) { delete state.receipts[id]; changed = true; }
  const all = Object.entries(state.receipts);
  if (all.length > CAP) {
    for (const [id] of all.filter(([id, entry]) => !needed(id, entry)).sort((a, b) => a[1].at - b[1].at).slice(0, all.length - CAP)) delete state.receipts[id];
    changed = true;
  }
  for (const [group, at] of Object.entries(state.folds)) if (now - at >= FOLD_MS) { delete state.folds[group]; changed = true; }
  return changed;
}
function plainText(markdown, limit = 160) {
  const kept = [], keep = value => `\u0000${kept.push(String(value).trim()) - 1}\u0000`;
  let text = String(markdown ?? "").replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?(?:-->|$)/g, " ").replace(/%%[\s\S]*?(?:%%|$)/g, " ")
    .replace(/(^|\n)(`{3,}|~{3,})[^\n]*\n([\s\S]*?)(?:\n\2[^\n]*(?=\n|$)|(?![\s\S]))/g, (_, lead, fence, code) => lead + keep(code))
    .replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, ticks, code) => keep(code)).replace(/\\\$/g, () => keep("$"))
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => keep(tex))
    .replace(/(^|[^\\$])\$(?=\S)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g, (_, lead, tex) => lead + keep(tex))
    .replace(/\\([\\`*_{}[\]()#+\-.!|~=<>])/g, (_, character) => keep(character));
  const page = target => target.replace(/\.md(?=#|$)/i, "").split("/").at(-1).replace(/#\^?/g, " > ");
  text = text.replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_, target) => page(target)).replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/\[\[([^\]]+)\]\]/g, (_, target) => page(target))
    .replace(/\[([^\]]+)\]\((?:[^()\s]|\([^)]*\))*(?:\s+"[^"]*")?\)/g, "$1").replace(/\[\^[^\]]+\]/g, "")
    .replace(/^[ \t]{0,3}>[ \t]?\[![^\]]*\][+-]?[ \t]*/gm, "").replace(/^[ \t]{0,3}(?:>[ \t]?)+/gm, "").replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[.\][ \t]+)?/gm, "").replace(/^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|?)+[ \t]*$/gm, " ")
    .replace(/^[ \t]*\|(.*)$/gm, (_, row) => row.replace(/\|/g, " "))
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2").replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, "$1$2").replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1$2")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1").replace(/==(?=\S)([\s\S]*?\S)==/g, "$1").replace(/<\/?[A-Za-z][^>]*>/g, "")
    .replace(/(^|\s)\^[A-Za-z0-9-]+(?=\s*$)/gm, "$1")
    .replace(/\u0000(\d+)\u0000/g, (_, index) => kept[Number(index)]).replace(/\s+/g, " ").trim();
  const characters = [...text];
  return characters.length > limit ? `${characters.slice(0, Math.max(1, limit - 1)).join("").trimEnd()}…` : text;
}
const plainTitle = (value, limit = 80) => plainText(value, limit).replace(/^[\s:：,，;；、·.。\-–—]+/u, "");
function bannerText(row, notice = false) {
  if (notice) return t("Your agent finished a task: please review");
  if (row?.kind === "page") return row.review === "revised" ? t("This page was revised: please review it again") : t("This page waits for your review");
  return row?.reason === "Overdue" ? t("This task is overdue") : t("This task is due soon");
}
const contextText = (parts = []) => parts.map(part => part?.text || "").filter(Boolean).join(" · ");

class NotificationDelivery {
  constructor({ settings = initialSettings(), state = initialState(), saveSettings = async () => {}, saveState = async () => {}, notify, current = () => true, open = async () => {},
    report = () => {}, facts = async () => ({}), preview = async () => "", clock = Date.now, shared = {} }) {
    this.config = validateSettings(settings); this.state = validateState(state); this.saveSettings = saveSettings; this.saveState = saveState;
    this.notify = notify; this.current = current; this.open = open; this.report = report; this.facts = facts; this.preview = preview; this.clock = clock;
    const call = (name, fallback) => (...args) => { try { return typeof shared[name] === "function" ? shared[name](...args) : fallback; } catch { return fallback; } };
    this.shared = { seen: call("seen", false), snooze: call("snooze", null), deliveredAt: call("deliveredAt", 0), delivered: call("delivered", undefined), archived: call("archived", false) };
    this.queue = Promise.resolve(); this.disposed = false;
  }
  serial(action) {
    const result = this.queue.then(() => { if (this.disposed) throw new Error(t("Orbit Notify is unloading.")); return action(); });
    this.queue = result.catch(() => {});
    return result;
  }
  async persist(next) { await this.saveState(validateState(next)); this.state = next; }
  receipt(id) { return this.state.receipts[id] || null; }
  notices() { return this.state.notices.map(notice => ({ ...clone(notice), delivery: this.state.receipts[notice.id]?.status || "" })); }
  settings(patch, { save = true } = {}) {
    return this.serial(async () => {
      const valid = object(patch) && Object.keys(patch).length > 0 && Object.entries(patch).every(([key, value]) => (["enabled", "previews"].includes(key) ? typeof value === "boolean"
        : key === "kinds" && object(value) && Object.entries(value).every(([kind, on]) => KINDS.includes(kind) && typeof on === "boolean")));
      if (!valid) throw new Error(t("Invalid notification preferences."));
      const next = { ...clone(this.config), ...clone(patch), kinds: { ...this.config.kinds, ...patch.kinds } };
      if (save) await this.saveSettings(validateSettings(next));
      this.config = validateSettings(next);
    });
  }
  ingest(input) {
    return this.serial(async () => {
      if (!validNotice(input)) throw new Error(t("Invalid notice."));
      if (this.state.receipts[input.id]) return { status: "duplicate" };
      const now = this.clock(), at = this.state.folds[input.group], folded = at !== undefined && now - at < FOLD_MS;
      const next = { ...this.state, receipts: { ...this.state.receipts, [input.id]: receipt(folded ? "folded" : "pending", now) }, notices: [clone(input), ...this.state.notices] };
      next.notices.sort((a, b) => b.at - a.at); next.notices.splice(NOTICES);
      await this.persist(next);
      return { status: folded ? "folded" : "added" };
    });
  }
  refresh({ reminders = [] } = {}) {
    return this.serial(async () => {
      if (!this.current()) return { status: "unavailable", count: 0 };
      const rows = validRows(reminders), now = this.clock();
      const next = { ...this.state, receipts: { ...this.state.receipts }, folds: { ...this.state.folds }, notices: [...this.state.notices] };
      let dirty = false, baseline = false;
      if (next.rebaseline) {
        for (const row of rows) if (!next.receipts[row.id]) next.receipts[row.id] = receipt("baseline", now);
        next.rebaseline = false; dirty = baseline = true;
      }
      if (prune(next, rows, now)) dirty = true;
      const config = this.config;
      if (!config.enabled) { if (dirty) await this.persist(next); return { status: baseline ? "baseline" : "disabled", count: 0 }; }
      const banner = [], quiet = [], previous = new Map(), shared = this.shared;
      const reserve = group => { if (!previous.has(group)) previous.set(group, next.folds[group]); next.folds[group] = now; };
      const recent = group => next.folds[group] !== undefined && now - next.folds[group] < FOLD_MS;
      for (const notice of next.notices) {
        if (next.receipts[notice.id]?.status === "pending") (config.kinds.agent && !shared.seen(notice.id, true) ? banner : quiet).push({ notice: true, row: notice });
      }
      for (const row of rows) {
        const snooze = shared.snooze(row), entry = next.receipts[row.id];
        if (!snooze || !Number.isSafeInteger(snooze.until)) continue;
        if (entry ? entry.at >= snooze.at || (entry.status === "snoozed" && entry.until === snooze.until) : snooze.until <= now) continue;
        next.receipts[row.id] = receipt("snoozed", now, snooze.until); dirty = true;
      }
      banner.sort((a, b) => b.row.at - a.row.at);
      for (const { row } of banner) { reserve(row.group); for (const path of row.paths) reserve(`review:${path}`); }
      for (const row of rows) {
        const entry = next.receipts[row.id];
        if (row.acknowledged) continue;
        if (row.kind === "page" && !entry && !recent(`review:${row.targetId}`)) { next.receipts[row.id] = receipt("pending", now, now + PAGE_GRACE); dirty = true; continue; }
        const waiting = row.kind === "page" && entry?.status === "pending";
        if (waiting && entry.until > now) continue;
        if (entry && !waiting && !(entry.status === "snoozed" && entry.until <= now)) continue;
        const snoozed = entry?.status === "snoozed", snooze = snoozed ? shared.snooze(row) : null;
        if (snoozed && snooze && shared.deliveredAt(row.id) > snooze.at) { quiet.push({ notice: false, row }); continue; }
        const silent = shared.archived(row) || (!snoozed && (shared.seen(row.id, false) || (row.kind === "page" && (!config.kinds.review || recent(`review:${row.targetId}`)))));
        (silent ? quiet : banner).push({ notice: false, row });
        if (!silent && row.kind === "page") reserve(`review:${row.targetId}`);
      }
      for (const { row } of quiet) next.receipts[row.id] = receipt("folded", now);
      if (!banner.length) { if (dirty || quiet.length) await this.persist(next); return { status: baseline ? "baseline" : "unchanged", count: 0 }; }
      const lead = banner[0];
      let facts = {}, excerpt = "";
      try { facts = (await this.facts(lead.row, lead.notice)) || {}; } catch { facts = {}; }
      if (config.previews) { try { excerpt = plainText(await this.preview(lead.row, lead.notice), EXCERPT_CHARS); } catch { excerpt = ""; } }
      if (this.disposed || !this.current()) return { status: "changed", count: 0 };
      for (const { row } of banner) next.receipts[row.id] = receipt("submitted", now);
      await this.persist(next);
      shared.delivered(banner.map(({ row }) => row.id));
      const fail = async () => {
        const failed = clone(next);
        for (const { row } of banner) failed.receipts[row.id].status = "failed";
        for (const [group, at] of previous) if (at === undefined) delete failed.folds[group]; else failed.folds[group] = at;
        await this.persist(failed);
      };
      if (this.disposed || !this.current()) { await fail(); return { status: "changed", count: 0 }; }
      const item = plainTitle(String(facts.item || ""), ITEM_CHARS), first = this.line(lead, config, facts, excerpt), id = banner.length === 1 ? lead.row.id : null;
      const body = banner.length === 1 ? first : t("{count} new updates · {text}", { count: banner.length, text: first });
      let result;
      try { result = this.notify({ title: item || "Orbit", body, tag: "orbit-notify", onClick: () => { if (!this.disposed) return this.open(id); } }); }
      catch { result = { ok: false, status: "error" }; }
      if (!result?.ok) {
        await fail();
        this.report(t("The system showed no banner. Your to-dos and notices stay in the panel; allow Obsidian to send notifications, then run Retry failed banners."));
      }
      return { status: result?.ok ? "submitted" : "failed", count: banner.length, ids: banner.map(({ row }) => row.id) };
    });
  }
  line({ row, notice }, config, facts = {}, excerpt = "") {
    const text = [bannerText(row, notice), contextText(facts.context)].filter(Boolean).join(" · ");
    return config.previews && excerpt ? t("{text}: {excerpt}", { text, excerpt }) : text;
  }
  snooze(id, milliseconds, rows) {
    return this.serial(async () => {
      if (!this.current() || !validRows(rows).some(row => row.id === id && !row.acknowledged)) throw new Error(t("This to-do changed. Refresh before snoozing it."));
      if (!Number.isSafeInteger(milliseconds) || milliseconds < MINUTE || milliseconds > 30 * DAY) throw new Error(t("Snooze must be between one minute and 30 days."));
      const now = this.clock(), until = now + milliseconds;
      await this.persist({ ...this.state, receipts: { ...this.state.receipts, [id]: receipt("snoozed", now, until) } });
      return until;
    });
  }
  retry(rows) {
    return this.serial(async () => {
      if (!this.current()) throw new Error(t("Orbit in Obsidian Personal is still starting. Try again in a moment."));
      const now = this.clock(), next = { ...this.state, receipts: { ...this.state.receipts } };
      for (const row of validRows(rows)) if (!row.acknowledged && next.receipts[row.id]?.status === "failed") delete next.receipts[row.id];
      for (const notice of next.notices) if (next.receipts[notice.id]?.status === "failed") next.receipts[notice.id] = receipt("pending", now);
      await this.persist(next);
    });
  }
  dispose() { this.disposed = true; }
}

module.exports = { NotificationDelivery, initialSettings, initialState, validateSettings, settingsFrom, validateState, stateFrom, readData, validRows, validNotice, noticeId,
  noticeGroup, plainText, plainTitle, bannerText, KINDS, NOTICES, SUMMARY_CHARS, LIST_MAX, PATH_CHARS, ID_CHARS };
