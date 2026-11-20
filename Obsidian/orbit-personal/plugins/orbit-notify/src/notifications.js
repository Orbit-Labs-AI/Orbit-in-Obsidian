"use strict";
// Orbit Notify's delivery and its rules for system banners. Two files hold it:
//   - the settings, in Notify's data.json: { schema: 5, enabled, previews, kinds: { review, agent } }, what the person sets
//     and what a sync tool may carry to their other devices;
//   - the delivery state, this device's own (delivery-file.js): { schema: 1, receipts, folds, notices, rebaseline }, one
//     receipt per to-do and notice (whether and how its banner went out), the fold times that keep repeated notices about
//     one page to one banner, the notices that agents sent with notify.review, and whether the next cycle records the
//     open to-dos quietly.
// What the person's devices must agree on (read marks, delivered banners, snoozes, archived to-dos) lives in Notify's
// state in Orbit/data/state; the plugin passes it in through the `shared` hooks. A notice holds IDs, paths, a time and
// the agent's summary; no note text is kept.
const { digest } = require("../../../../orbit-core/markdown/markdown");
const { t } = require("../../../../orbit-core/runtime/i18n");

const HASH = /^[a-f0-9]{64}$/;
const SETTINGS_SCHEMA = 5, STATE_SCHEMA = 1, LIMIT = 20000, MINUTE = 60000, DAY = 86400000;
// Notices stay 30 days, at most NOTICES of them. Receipts that no listed to-do, notice or running snooze needs leave after
// RETENTION, and beyond CAP the oldest of them leave first, so the file never stops accepting writes.
const NOTICES = 500, RETENTION = 30 * DAY, CAP = 15000;
// A notice about a page whose earlier notice had its banner within FOLD_MS folds into that banner. A page that starts to
// wait for review waits PAGE_GRACE for the agent's notice, which then carries the one banner for both.
const FOLD_MS = 30 * MINUTE, PAGE_GRACE = 2 * MINUTE;
// A banner's title names the item in about ITEM_CHARS characters; a preview adds EXCERPT_CHARS of a notice's summary.
const ITEM_CHARS = 40, EXCERPT_CHARS = 120, SUMMARY_CHARS = 200, PATH_CHARS = 1024, ID_CHARS = 256, LIST_MAX = 20;
// The banner switches: pages that wait for review, and agents' notices. Due dates always raise their banner.
const KINDS = Object.freeze(["review", "agent"]);
const STATUSES = Object.freeze(["baseline", "pending", "submitted", "folded", "snoozed", "failed"]);
// The reminder rows of the record service (its reminders.js).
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
// A notice's ID: the same request (the same `key`, else the same summary, pages and tasks) gives the same ID, so a repeated
// request is recognized and raises no second banner.
const noticeId = parts => digest(JSON.stringify(["notice", parts]));
// The group whose banner a notice folds into: its first page, else the notice alone.
const noticeGroup = (id, paths) => (paths.length ? `page:${paths[0]}` : `notice:${id}`);
function validNotice(value) {
  return object(value) && Object.keys(value).sort().join(",") === "at,group,id,paths,summary,tasks" && HASH.test(value.id) && text(value.group, PATH_CHARS + 8)
    && value.group.length > 0 && stamp(value.at) && text(value.summary, SUMMARY_CHARS) && value.summary.trim().length > 0 && strings(PATH_CHARS)(value.paths)
    && strings(ID_CHARS)(value.tasks);
}
// The settings exactly as data.json holds them; a copy is returned.
function validateSettings(value) {
  if (!object(value) || Object.keys(value).sort().join(",") !== "enabled,kinds,previews,schema" || value.schema !== SETTINGS_SCHEMA || typeof value.enabled !== "boolean"
    || typeof value.previews !== "boolean" || !object(value.kinds) || Object.keys(value.kinds).sort().join(",") !== [...KINDS].sort().join(",")
    || !KINDS.every(kind => typeof value.kinds[kind] === "boolean")) throw new Error(t("Invalid notification preferences."));
  return clone(value);
}
// The settings from what data.json holds, of any shape: each switch that is missing or of another type is at its default.
function settingsFrom(value) {
  const next = initialSettings(), source = object(value) ? value : {};
  if (typeof source.enabled === "boolean") next.enabled = source.enabled;
  if (typeof source.previews === "boolean") next.previews = source.previews;
  for (const kind of KINDS) if (typeof source.kinds?.[kind] === "boolean") next.kinds[kind] = source.kinds[kind];
  return next;
}
// The delivery state exactly as this device's file holds it; a copy is returned.
function validateState(value) {
  const fail = () => { throw new Error(t("Notification state is unavailable.")); };
  if (!object(value) || Object.keys(value).sort().join(",") !== "folds,notices,rebaseline,receipts,schema" || value.schema !== STATE_SCHEMA || typeof value.rebaseline !== "boolean") fail();
  if (!object(value.receipts) || Object.keys(value.receipts).length > LIMIT || !Object.entries(value.receipts).every(([id, entry]) => validReceipt(id, entry))) fail();
  if (!object(value.folds) || Object.keys(value.folds).length > LIMIT || !Object.entries(value.folds).every(([group, at]) => group.length > 0 && group.length <= PATH_CHARS + 8 && stamp(at))) fail();
  if (!Array.isArray(value.notices) || value.notices.length > NOTICES || !value.notices.every(validNotice) || new Set(value.notices.map(notice => notice.id)).size !== value.notices.length) fail();
  return clone(value);
}
// The delivery state from this device's file: as it is when it is valid, else the initial state (a missing or damaged
// file starts anew, quietly).
function stateFrom(value) { try { return validateState(value); } catch { return initialState(); } }
// What data.json holds, in any shape it had: { settings, state, rewrite }. `state` is the delivery state that a data.json
// of an earlier build still holds (null when none), for this device's file; `rewrite` asks for data.json in the current
// shape. Schema 4 kept the delivery state beside the settings. Schemas 1 to 3 (Orbit Personal 0.0.1) kept it per account
// (`actors`), `me` being the only one: its agents' notices and their receipts come over, and the open to-dos are recorded
// quietly at the first refresh. A file of an unknown shape gives the switches it can, and is left as it is.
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
    // Schema 1 kept only the receipts.
    const receipts = value.schema === 1 ? bucket : bucket.receipts;
    for (const [id, entry] of Object.entries(object(receipts) ? receipts : {})) if (validReceipt(id, entry)) next.receipts[id] = receipt(entry.status, entry.at, entry.until);
    for (const row of value.schema !== 1 && Array.isArray(bucket.inbox) ? bucket.inbox : []) {
      if (!object(row) || row.kind !== "agent" || !HASH.test(row.id) || !stamp(row.at) || next.notices.some(notice => notice.id === row.id)) continue;
      const summary = typeof row.summary === "string" ? row.summary.trim().slice(0, SUMMARY_CHARS) : "";
      const paths = strings(PATH_CHARS)(row.paths) ? [...row.paths] : [], tasks = strings(ID_CHARS)(row.tasks) ? [...row.tasks] : [];
      if (summary) next.notices.push({ id: row.id, group: noticeGroup(row.id, paths), at: row.at, summary, paths, tasks });
    }
    // Only the receipts of the notices stay. A to-do has another ID in this version, so its old receipt would never
    // match again.
    const kept = new Set(next.notices.map(notice => notice.id));
    for (const id of Object.keys(next.receipts)) if (!kept.has(id)) delete next.receipts[id];
  }
  // The to-dos that are open at the first start after the update count as known: the update itself raises no banner.
  next.rebaseline = true;
  next.notices.sort((a, b) => b.at - a.at).splice(NOTICES);
  const receipts = Object.entries(next.receipts);
  if (receipts.length > CAP) next.receipts = Object.fromEntries(receipts.sort((a, b) => b[1].at - a[1].at).slice(0, CAP));
  return stateFrom(next);
}
// The record service's reminder rows (reminders.list), each ID once.
function validRows(rows) {
  if (!Array.isArray(rows) || rows.length > LIMIT || rows.some(row => !object(row) || !HASH.test(row.id) || !REMINDER_KINDS.includes(row.kind) || typeof row.targetId !== "string"
    || !row.targetId || typeof row.title !== "string" || typeof row.reason !== "string" || (row.category !== undefined && !CATEGORIES.includes(row.category))
    || (row.acknowledged !== undefined && typeof row.acknowledged !== "boolean") || (row.sourcePath !== undefined && typeof row.sourcePath !== "string")
    || (row.due !== undefined && typeof row.due !== "string") || (row.review !== undefined && typeof row.review !== "string"))) {
    throw new Error(t("The reminders could not be read. Update the Orbit plugins together."));
  }
  return [...new Map(rows.map(row => [row.id, row])).values()];
}
// Receipts of listed to-dos, of notices and of running snoozes stay; other receipts leave after RETENTION, and beyond CAP
// the oldest of them leave first. Notices leave after RETENTION (their read marks expire then too), fold times after
// FOLD_MS. Changes `state` (a working copy) and says whether anything left.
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
// Plain text for system banners: Markdown syntax goes, code and math keep their literal text ($x$ becomes x), whitespace
// collapses and the result stays within `limit` characters. Banners cannot render Markdown, so they never show syntax.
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
// A title as one plain line, without a separator left at its start.
const plainTitle = (value, limit = 80) => plainText(value, limit).replace(/^[\s:：,，;；、·.。\-–—]+/u, "");
// A banner's sentence, under a title that names the task, the page or what an agent's notice names first.
function bannerText(row, notice = false) {
  if (notice) return t("Your agent finished a task: please review");
  if (row?.kind === "page") return row.review === "revised" ? t("This page was revised: please review it again") : t("This page waits for your review");
  return row?.reason === "Overdue" ? t("This task is overdue") : t("This task is due soon");
}
// One line of context after the sentence (a due date, a priority), as plain text.
const contextText = (parts = []) => parts.map(part => part?.text || "").filter(Boolean).join(" · ");

class NotificationDelivery {
  // saveSettings(settings) writes data.json, saveState(state) this device's delivery file; notify(input) shows a system
  // banner (native-notification.js); current() says whether the record service is ready; open(id) opens a row (null: the
  // panel); report(text) shows a failure in the panel. facts(row, notice) reads what a banner names, live: { item,
  // context: [{ text }] }; preview(row, notice) the text a preview shows. shared, the person's state on all their devices:
  // seen(id, notice) is true when another device delivered the banner or the person read the row; snooze(row) is { until,
  // at } of the to-do's snooze; deliveredAt(id) is when a device last delivered the banner; delivered(ids) records banners;
  // archived(row) is true for an archived to-do.
  constructor({ settings = initialSettings(), state = initialState(), saveSettings = async () => {}, saveState = async () => {}, notify, current = () => true, open = async () => {},
    report = () => {}, facts = async () => ({}), preview = async () => "", clock = Date.now, shared = {} }) {
    this.config = validateSettings(settings); this.state = validateState(state); this.saveSettings = saveSettings; this.saveState = saveState;
    this.notify = notify; this.current = current; this.open = open; this.report = report; this.facts = facts; this.preview = preview; this.clock = clock;
    const call = (name, fallback) => (...args) => { try { return typeof shared[name] === "function" ? shared[name](...args) : fallback; } catch { return fallback; } };
    this.shared = { seen: call("seen", false), snooze: call("snooze", null), deliveredAt: call("deliveredAt", 0), delivered: call("delivered", undefined), archived: call("archived", false) };
    this.queue = Promise.resolve(); this.disposed = false;
  }
  // Changes run one after another, each on the state the one before left.
  serial(action) {
    const result = this.queue.then(() => { if (this.disposed) throw new Error(t("Orbit Notify is unloading.")); return action(); });
    this.queue = result.catch(() => {});
    return result;
  }
  // A checked copy goes to this device's file; `next` becomes the state.
  async persist(next) { await this.saveState(validateState(next)); this.state = next; }
  receipt(id) { return this.state.receipts[id] || null; }
  // The notices, newest first, each with its banner's status.
  notices() { return this.state.notices.map(notice => ({ ...clone(notice), delivery: this.state.receipts[notice.id]?.status || "" })); }
  // Changes switches. `save: false` takes settings that data.json holds already (another device's, brought by a sync tool).
  settings(patch, { save = true } = {}) {
    return this.serial(async () => {
      const valid = object(patch) && Object.keys(patch).length > 0 && Object.entries(patch).every(([key, value]) => (["enabled", "previews"].includes(key) ? typeof value === "boolean"
        : key === "kinds" && object(value) && Object.entries(value).every(([kind, on]) => KINDS.includes(kind) && typeof on === "boolean")));
      if (!valid) throw new Error(t("Invalid notification preferences."));
      const next = { ...clone(this.config), ...clone(patch), kinds: { ...this.config.kinds, ...(patch.kinds || {}) } };
      if (save) await this.saveSettings(validateSettings(next));
      this.config = validateSettings(next);
    });
  }
  // Adds an agent's notice. A notice whose ID arrived before is a duplicate and changes nothing; a notice about a page whose
  // earlier notice had its banner within FOLD_MS waits as `folded`, without a banner of its own.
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
  // One cycle: decides which to-dos (`reminders`, the record service's rows) and notices raise a banner, and raises at most
  // one. A to-do that another device delivered or the person read, an archived to-do, a page review whose switch is off and
  // a page that an agent's notice has just announced stay quiet.
  refresh({ reminders = [] } = {}) {
    return this.serial(async () => {
      if (!this.current()) return { status: "unavailable", count: 0 };
      const rows = validRows(reminders), now = this.clock();
      const next = { ...this.state, receipts: { ...this.state.receipts }, folds: { ...this.state.folds }, notices: [...this.state.notices] };
      let dirty = false, baseline = false;
      // The first cycle records the to-dos that are there already, quietly: only what arrives later raises a banner.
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
      // A to-do's snooze holds its row here too: one set on another device once it is newer than this device's receipt,
      // and a running one for a row that has no receipt yet (a task's row of a new day).
      for (const row of rows) {
        const snooze = shared.snooze(row), entry = next.receipts[row.id];
        if (!snooze || !Number.isSafeInteger(snooze.until)) continue;
        if (entry ? entry.at >= snooze.at || (entry.status === "snoozed" && entry.until === snooze.until) : snooze.until <= now) continue;
        next.receipts[row.id] = receipt("snoozed", now, snooze.until); dirty = true;
      }
      banner.sort((a, b) => b.row.at - a.row.at);
      // A notice's banner also announces the pages it names: their review to-dos fold into it.
      for (const { row } of banner) { reserve(row.group); for (const path of row.paths) reserve(`review:${path}`); }
      for (const row of rows) {
        const entry = next.receipts[row.id];
        if (row.acknowledged) continue;
        // A page that starts to wait for review waits briefly for the agent's notice, which then carries the banner.
        if (row.kind === "page" && !entry && !recent(`review:${row.targetId}`)) { next.receipts[row.id] = receipt("pending", now, now + PAGE_GRACE); dirty = true; continue; }
        const waiting = row.kind === "page" && entry?.status === "pending";
        if (waiting && entry.until > now) continue;
        if (entry && !waiting && !(entry.status === "snoozed" && entry.until <= now)) continue;
        // An expired snooze is the person's own request: its banner comes once, not again from another device that
        // delivered it after the snooze was set.
        const snoozed = entry?.status === "snoozed", snooze = snoozed ? shared.snooze(row) : null;
        if (snoozed && snooze && shared.deliveredAt(row.id) > snooze.at) { quiet.push({ notice: false, row }); continue; }
        const silent = shared.archived(row) || (!snoozed && (shared.seen(row.id, false) || (row.kind === "page" && (!config.kinds.review || recent(`review:${row.targetId}`)))));
        (silent ? quiet : banner).push({ notice: false, row });
        if (!silent && row.kind === "page") reserve(`review:${row.targetId}`);
      }
      for (const { row } of quiet) next.receipts[row.id] = receipt("folded", now);
      if (!banner.length) { if (dirty || quiet.length) await this.persist(next); return { status: baseline ? "baseline" : "unchanged", count: 0 }; }
      // The banner names its item and adds one line of context; a preview (off by default) adds the start of a notice's
      // summary. Both are read before anything is reserved.
      const lead = banner[0];
      let facts = {}, excerpt = "";
      try { facts = (await this.facts(lead.row, lead.notice)) || {}; } catch { facts = {}; }
      if (config.previews) { try { excerpt = plainText(await this.preview(lead.row, lead.notice), EXCERPT_CHARS); } catch { excerpt = ""; } }
      if (this.disposed || !this.current()) return { status: "changed", count: 0 };
      // Receipts are kept before the banner goes out: a reload or a crash never repeats a burst of banners (it can lose one).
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
      // One system banner per cycle, however many rows arrived; every row stays in the panel.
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
  // A banner's body: what it is about, then one line of context ("This task is due soon · Due Nov 28 · High"); with
  // previews on, the start of a notice's summary. Plain text only: banners cannot render Markdown.
  line({ row, notice }, config, facts = {}, excerpt = "") {
    const text = [bannerText(row, notice), contextText(facts.context)].filter(Boolean).join(" · ");
    return config.previews && excerpt ? t("{text}: {excerpt}", { text, excerpt }) : text;
  }
  // Holds a listed to-do's banner until then (between one minute and 30 days).
  snooze(id, milliseconds, rows) {
    return this.serial(async () => {
      if (!this.current() || !validRows(rows).some(row => row.id === id && !row.acknowledged)) throw new Error(t("This to-do changed. Refresh before snoozing it."));
      if (!Number.isSafeInteger(milliseconds) || milliseconds < MINUTE || milliseconds > 30 * DAY) throw new Error(t("Snooze must be between one minute and 30 days."));
      const now = this.clock(), until = now + milliseconds;
      await this.persist({ ...this.state, receipts: { ...this.state.receipts, [id]: receipt("snoozed", now, until) } });
      return until;
    });
  }
  // Banners that failed are tried again in the next cycle.
  retry(rows) {
    return this.serial(async () => {
      if (!this.current()) throw new Error(t("Orbit Personal is still starting. Try again in a moment."));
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
