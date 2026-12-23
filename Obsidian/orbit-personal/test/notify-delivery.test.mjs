import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { eventVault, temporaryFolders } from "./helpers/notify-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const OrbitNotifyPlugin = require("../plugins/orbit-notify/src/plugin.js");
const { digest } = require("../../orbit-core/markdown/markdown.js");

const temporary = temporaryFolders(after);
const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, NOON = new Date(2026, 11, 10, 12).getTime();
const id = name => digest(name);
const notice = (name, extra = {}) => ({ id: id(name), at: Date.now(), summary: name, paths: [], tasks: [], ...extra });
const review = (page, extra = {}) => ({ id: id(`review ${page}`), kind: "page", targetId: page, title: page, reason: "Page waits for review", category: "page-review", review: "pending", ...extra });

function clockedStore() {
  const entries = new Map();
  return {
    get: key => entries.get(key)?.value, has: key => entries.has(key), stamp: key => entries.get(key)?.at || 0, touch(key) { this.set(key, this.get(key)); },
    set(key, value) { if (value === null) entries.delete(key); else entries.set(key, { value, at: Date.now() }); },
    setMany(patch) { for (const [key, value] of Object.entries(patch)) this.set(key, value); },
  };
}

async function notifyHost({ root = temporary(), data = null, notes = {}, store = clockedStore(), banner = () => ({ ok: true }), locked = { now: false } } = {}) {
  const world = eventVault(root, notes), folder = path.join(root, ".obsidian", "plugins", "orbit-notify"), file = path.join(folder, "data.json");
  mkdirSync(folder, { recursive: true });
  if (data !== null) writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
  const inVault = name => { if (locked.now && name.endsWith("data.json")) throw Object.assign(new Error("busy"), { code: "EBUSY" }); return path.join(root, ...name.split("/")); };
  Object.assign(world.app.vault.adapter, {
    read: async name => readFileSync(inVault(name), "utf8"), readBinary: async name => readFileSync(inVault(name)),
    exists: async name => existsSync(inVault(name)), writeBinary: async (name, bytes) => writeFileSync(inVault(name), Buffer.from(bytes)), write: async (name, text) => writeFileSync(inVault(name), text),
  });
  const banners = [], state = { rows: [] }, api = { version: 1, ready: () => true, get: () => null, request: async () => state.rows };
  const plugin = Object.assign(Object.create(OrbitNotifyPlugin.prototype), {
    app: world.app, active: true, manifest: { id: "orbit-notify", name: "Orbit Notify", dir: ".obsidian/plugins/orbit-notify" }, device: {}, epoch: 0, lastError: "", listedPages: new Set(), providers: new Map(),
    loadData: async () => (inVault("data.json") && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null), saveData: async value => { writeFileSync(file, JSON.stringify(value, undefined, 2)); },
    notifier: { notify: input => { banners.push(input); return banner(input); }, requestPermission: async () => ({ ok: true }) },
    announce() {}, schedule() {}, store: () => store, ensureStore: async () => store,
    provider: () => api,
  });
  await plugin.openDelivery();
  return { ...world, plugin, banners, state, store, file, folder, root, settings: () => JSON.parse(readFileSync(file, "utf8")) };
}

describe("Notify's own files", () => {
  it("keeps the notices of agents on this device and only the person's choices in data.json, and moves what an earlier version kept there", async () => {
    const first = notice("From the earlier version");
    const run = await notifyHost({ data: { schema: 5, enabled: true, previews: true, kinds: { review: false, agent: true }, notices: [first], receipts: { [first.id]: "submitted" } } });
    await run.plugin.delivery.settled();
    assert.deepEqual(run.settings(), { schema: 5, enabled: true, previews: true, kinds: { review: false, agent: true } });
    await run.plugin.delivery.ingest(notice("Second"));
    assert.deepEqual(Object.keys(run.settings()), ["schema", "enabled", "previews", "kinds"]);
    assert.deepEqual(run.plugin.noticeList().map(item => item.summary).sort(), ["From the earlier version", "Second"]);
  });

  it("shows the notices again after a restart", async () => {
    const run = await notifyHost();
    await run.plugin.delivery.ingest(notice("Kept"));
    const device = run.app.loadLocalStorage("orbit-notify-device-id");
    const next = await notifyHost({ root: run.root });
    next.app.saveLocalStorage("orbit-notify-device-id", device);
    await next.plugin.openDelivery();
    assert.deepEqual(next.plugin.noticeList().map(item => item.summary), ["Kept"]);
  });

  it("does not put the defaults in place of settings that could not be read, until the person changes one, and keeps the damaged file", async () => {
    const damaged = '{"schema":5,"enabled":false,"kin';
    const run = await notifyHost({ data: damaged });
    await run.plugin.delivery.ingest(notice("Meanwhile"));
    assert.equal(readFileSync(run.file, "utf8"), damaged);
    await run.plugin.delivery.settings({ previews: true });
    assert.equal(run.settings().previews, true);
    const copies = readdirSync(run.folder).filter(name => name.startsWith("data.unreadable-"));
    assert.equal(copies.length, 1);
    assert.equal(readFileSync(path.join(run.folder, copies[0]), "utf8"), damaged);
  });

  it("takes over the notices and choices of an earlier version when data.json could not be read at the first start", async () => {
    const first = notice("From the earlier version"), settings = { schema: 5, enabled: false, previews: false, kinds: { review: false, agent: true } };
    const data = { ...settings, notices: [first], receipts: { [first.id]: "submitted" } }, titles = run => run.plugin.noticeList().map(item => item.summary).sort();
    for (const isRestarted of [true, false]) {
      const locked = { now: true }, run = await notifyHost({ data, locked });
      await run.plugin.delivery.ingest(notice("Second"));
      locked.now = false;
      if (isRestarted) await run.plugin.openDelivery();
      await run.plugin.delivery.settings({ previews: true });
      assert.deepEqual(titles(run), ["From the earlier version", "Second"], `restarted: ${isRestarted}`);
      assert.deepEqual(run.settings(), { ...settings, previews: true });
      await run.plugin.openDelivery();
      assert.deepEqual(titles(run), ["From the earlier version", "Second"]);
      assert.equal(run.plugin.delivery.receipt(first.id), "submitted");
    }
  });

  it("takes back a notice and a setting that could not be saved, so that the next try is not a duplicate", async () => {
    const run = await notifyHost(), item = notice("Try again");
    writeFileSync(path.join(run.folder, "delivery"), "in the way");
    await assert.rejects(run.plugin.delivery.ingest(item));
    assert.deepEqual(run.plugin.noticeList(), []);
    run.plugin.saveData = async () => { throw new Error("locked"); };
    await assert.rejects(run.plugin.delivery.settings({ enabled: false }));
    assert.equal(run.plugin.delivery.config.enabled, true);
  });

  it("drops read notices before unread ones when more than 500 are kept", async () => {
    const run = await notifyHost();
    const unread = notice("Unread and old", { at: Date.now() - 20 * DAY }), read = notice("Read", { at: Date.now() - DAY });
    run.store.set(`r:${read.id}`, 1);
    run.plugin.delivery.list = [read, ...Array.from({ length: 498 }, (_, n) => notice(`n${n}`)), unread];
    await run.plugin.delivery.ingest(notice("Newest"));
    const summaries = run.plugin.noticeList().map(item => item.summary);
    assert.ok(summaries.includes("Unread and old"));
    assert.equal(summaries.includes("Read"), false);
  });

  it("forgets the banner of a to-do that is gone", async () => {
    const run = await notifyHost(), row = review("Plan.md");
    await run.plugin.delivery.refresh([row]);
    assert.equal(run.plugin.delivery.receipt(row.id), "submitted");
    await run.plugin.delivery.refresh([]);
    assert.deepEqual(run.plugin.delivery.receipts, {});
  });
});

describe("A banner", () => {
  it("comes again with Retry after the system refused it, and only then counts as shown on the other devices", async () => {
    let allowed = false;
    const run = await notifyHost({ banner: () => ({ ok: allowed }) }), item = notice("Refused"), row = review("Plan.md");
    run.state.rows = [row];
    await run.plugin.delivery.ingest(item);
    await run.plugin.delivery.refresh([row]);
    assert.equal(run.plugin.failures([row]), 2);
    assert.equal(run.store.get(`b:${item.id}`), undefined);
    allowed = true;
    await run.plugin.delivery.retry();
    await run.plugin.delivery.refresh([row]);
    assert.equal(run.banners.length, 2);
    assert.equal(run.plugin.failures([row]), 0);
    assert.equal(run.store.get(`b:${item.id}`), 1);
    assert.equal(run.store.get(`b:${row.id}`), 1);
  });

  it("reminds of a to-do that was put off, although it was opened before, once on all devices", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: NOON });
    const run = await notifyHost(), row = review("Plan.md"), second = await notifyHost({ store: run.store });
    await run.plugin.delivery.refresh([row]);
    run.plugin.markTodos([row.id], true);
    await run.plugin.snooze(row, DAY);
    await run.plugin.delivery.refresh([row]);
    assert.equal(run.banners.length, 1);
    t.mock.timers.tick(DAY + MINUTE);
    await run.plugin.delivery.refresh([row]);
    assert.equal(run.banners.length, 2);
    assert.equal(run.plugin.todoRead(row.id), false, "it is unread again");
    t.mock.timers.tick(HOUR);
    await run.plugin.delivery.refresh([row]);
    await second.plugin.delivery.refresh([row]);
    assert.equal(run.banners.length, 2);
    assert.equal(second.banners.length, 0);
  });
});

describe("A page that is renamed or gone", () => {
  it("keeps its review archived, read, put off and announced under its new name, and a later review of that name starts afresh", async () => {
    const run = await notifyHost(), rows = ["Archived.md", "Read.md", "Later.md"].map(page => review(page));
    run.state.rows = rows;
    await run.plugin.refresh();
    run.plugin.archiveTodos([rows[0]]);
    run.plugin.markTodos([rows[1].id], true);
    await run.plugin.snooze(rows[2], DAY);
    const moved = rows.map(row => review(`Work/${row.targetId}`));
    for (const [index, row] of rows.entries()) run.plugin.pageRenamed(moved[index].targetId, row.targetId);
    run.state.rows = moved;
    await run.plugin.refresh();
    const { open, archived } = run.plugin.todoList(moved);
    assert.deepEqual(archived.map(row => row.targetId), ["Work/Archived.md"]);
    assert.deepEqual(open.map(row => [row.targetId, run.plugin.todoRead(row.id), run.plugin.snoozedUntil(row) > 0]), [["Work/Read.md", true, false], ["Work/Later.md", false, true]]);
    assert.equal(run.banners.length, 1);
    run.state.rows = [review("Work/Archived.md", { id: id("the next review") })];
    await run.plugin.refresh();
    assert.equal(run.plugin.todoList(run.state.rows).archived.length, 0);
  });

  it("keeps the link of an agent's notice, also when another page takes the old name", async () => {
    const run = await notifyHost({ notes: { "Weekly.md": "one" } }), opened = [];
    run.plugin.openPage = async page => { opened.push(page); };
    await run.plugin.delivery.ingest(notice("Please look", { paths: ["Gone.md", "Weekly.md"] }));
    run.app.vault.on("rename", (file, old) => run.plugin.pageRenamed(file.path, old));
    run.rename("Weekly.md", "Weekly 50.md");
    run.write("Weekly.md", "the next one");
    await run.plugin.delivery.settled();
    await run.plugin.openTarget(id("Please look"));
    assert.deepEqual(opened, ["Weekly 50.md"]);
    assert.equal(run.plugin.noticeList()[0].read, true);
  });

  it("opens the list of notices from the banner of a notice that has nothing to open, and leaves it unread", async () => {
    const run = await notifyHost(), tabs = [];
    run.plugin.openInbox = async tab => { tabs.push(tab); };
    await run.plugin.delivery.ingest(notice("Done"));
    await run.plugin.openTarget(id("Done"));
    assert.deepEqual(tabs, ["notices"]);
    assert.equal(run.plugin.noticeList()[0].read, false);
  });
});

describe("The comments of agents", () => {
  const comment = n => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
  const threads = [{ id: comment(1), path: "Plan.md", state: "open", comments: [{ id: comment(1), depth: 0, authors: ["agent", "me"], body: "One", createdAt: "2026-12-01T00:00:00.000Z" }] }];
  const withComments = (run, read) => { run.plugin.commentsApi = () => ({ version: 1, threads: read }); };

  it("are counted before their tab was opened", async () => {
    const run = await notifyHost();
    withComments(run, async () => ({ threads }));
    await run.plugin.refresh();
    assert.equal(run.plugin._commentUnread, 1);
  });

  it("stay read for as long as they are listed", async t => {
    t.mock.timers.enable({ apis: ["Date"], now: NOON });
    const run = await notifyHost();
    withComments(run, async () => ({ threads }));
    run.plugin.markComments([comment(1)], true);
    for (let day = 0; day < 200; day += 10) { t.mock.timers.tick(10 * DAY); await run.plugin.commentList(); }
    assert.ok(Date.now() - run.store.stamp(`c:${comment(1)}`) < 30 * DAY, "the read mark is never old enough to be removed");
  });

  it("say so when they cannot be read, instead of an empty list", async () => {
    const run = await notifyHost();
    withComments(run, async () => { throw new Error("locked"); });
    await assert.rejects(run.plugin.commentList(), /locked/);
    await assert.rejects(run.plugin.markAll("comments"), /locked/);
  });
});

describe("An agent's notice", () => {
  it("is told to try again while Orbit is starting", async () => {
    const run = await notifyHost();
    run.plugin.provider = () => null;
    await assert.rejects(run.plugin.request({ operation: "notify.review", summary: "Done" }), /仍在启动/);
  });
});
