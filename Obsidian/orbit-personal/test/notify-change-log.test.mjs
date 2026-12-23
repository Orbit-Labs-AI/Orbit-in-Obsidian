import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { eventVault, hostPlugin, temporaryFolders } from "./helpers/notify-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { ChangeLog, ChangeStats, LOCAL, OUTSIDE } = require("../plugins/orbit-notify/src/change-log.js");
const { pageRows } = require("../plugins/orbit-notify/src/activity-rows.js");

const temporary = temporaryFolders(after);
const DAY = 86400000, HOUR = 3600000, NOON = new Date(2026, 11, 10, 12).getTime();
const dayOf = at => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

async function startedLog(notes = {}, { at = NOON, folder = "", root = temporary() } = {}) {
  const world = eventVault(root, notes), time = { now: at }, plugin = hostPlugin(world.app);
  const log = new ChangeLog({ app: world.app, folder: folder || path.join(root, "log"), clock: () => time.now });
  await log.start(plugin);
  return { ...world, time, plugin, log, folder: log.folder, pass: ms => { time.now += ms; } };
}
const saved = folder => readFileSync(path.join(folder, "log.jsonl"), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
const flat = entries => entries.flatMap(entry => entry.changes.map(change => [entry.source, ...change].join(" ")));

describe("The change log keeps what it saw", () => {
  it("writes the changes of both sources in the order in which they happened, so a page renamed in the same minute keeps its edit", async () => {
    const run = await startedLog({ "Draft.md": "one", "Log.md": "x" });
    run.log.push(LOCAL, ["M", "Log.md"]);
    run.log.push(OUTSIDE, ["M", "Draft.md"]);
    run.log.push(LOCAL, ["R", "Plan.md", "Draft.md"]);
    run.log.push(OUTSIDE, ["M", "Log.md"]);
    await run.log.flush();
    const rows = pageRows(run.log.entries);
    assert.deepEqual(rows.filter(row => row.path === "Draft.md"), []);
    assert.deepEqual(rows.filter(row => row.path === "Plan.md").map(row => [row.source, row.action]).sort(), [[LOCAL, "moved"], [OUTSIDE, "edited"]]);
    await run.log.dispose();
  });

  it("writes a minute after the first change of a batch, also while changes keep arriving", async t => {
    const run = await startedLog({ "Draft.md": "one" });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    for (let second = 0; second < 64; second += 4) { run.log.push(LOCAL, ["M", "Draft.md"]); t.mock.timers.tick(4000); }
    assert.ok(run.log.entries.length > 0, "nothing was written after a minute of steady typing");
    t.mock.timers.reset();
    await run.log.dispose();
  });

  it("keeps changes that could not be written and writes them with the next batch", async () => {
    const run = await startedLog({ "Draft.md": "one" }), real = run.log.folder;
    writeFileSync(path.join(real, "blocked"), "");
    run.log.folder = path.join(real, "blocked", "log");
    run.log.push(LOCAL, ["M", "Draft.md"]);
    await run.log.flush();
    run.log.folder = real;
    run.log.push(LOCAL, ["D", "Draft.md"]);
    await run.log.flush();
    assert.deepEqual(flat(saved(real)), ["local M Draft.md", "local D Draft.md"]);
    await run.log.dispose();
  });

  it("starts a new line after a line that a crash cut off", async () => {
    const root = temporary(), folder = path.join(root, "log");
    mkdirSync(folder, { recursive: true });
    appendFileSync(path.join(folder, "log.jsonl"), `${JSON.stringify({ id: "a", at: NOON - HOUR, source: LOCAL, changes: [["M", "Draft.md"]] })}\n{"id":"b","at":17`);
    const run = await startedLog({ "Draft.md": "one" }, { root, folder });
    run.log.push(LOCAL, ["D", "Draft.md"]);
    await run.log.dispose();
    const again = await startedLog({}, { root, folder });
    assert.deepEqual(flat(again.log.entries.slice(0, again.log.loaded)), ["local M Draft.md", "local D Draft.md"]);
    await again.log.dispose();
  });

  it("returns to the real time after the clock ran ahead for a while", async () => {
    const run = await startedLog({ "Draft.md": "one" });
    run.pass(2 * DAY);
    run.log.push(LOCAL, ["M", "Draft.md"]);
    await run.log.flush();
    run.pass(-2 * DAY);
    run.log.push(LOCAL, ["M", "Draft.md"]);
    await run.log.flush();
    assert.equal(dayOf(run.log.entries.at(-1).at), dayOf(NOON));
    await run.log.dispose();
  });

  it("files a change under the time it happened, also when the computer slept before the batch was written", async () => {
    const run = await startedLog({ "Draft.md": "one" }, { at: new Date(2026, 11, 10, 23, 50).getTime() });
    run.log.push(LOCAL, ["M", "Draft.md"]);
    await run.log.flush();
    run.log.push(LOCAL, ["M", "Draft.md"]);
    run.pass(9 * HOUR);
    await run.log.flush();
    assert.equal(dayOf(run.log.entries.at(-1).at), "2026-12-10");
    await run.log.dispose();
  });

  it("keeps 120 days, and a clock far ahead removes nothing of the last three months", async () => {
    const root = temporary(), folder = path.join(root, "log"), line = days => `${JSON.stringify({ id: `e${days}`, at: NOON - days * DAY, source: LOCAL, changes: [["M", `${days}.md`]] })}\n`;
    mkdirSync(folder, { recursive: true });
    const text = [200, 121, 119, 60, 0].map(line).join("");
    writeFileSync(path.join(folder, "log.jsonl"), text);
    const run = await startedLog({}, { root, folder });
    await run.log.dispose();
    assert.deepEqual(saved(folder).map(entry => entry.id), ["e119", "e60", "e0"]);
    writeFileSync(path.join(folder, "log.jsonl"), text);
    const ahead = await startedLog({}, { root, folder, at: NOON + 900 * DAY });
    await ahead.log.dispose();
    assert.deepEqual(saved(folder).map(entry => entry.id), ["e60", "e0"]);
  });

  it("writes the open batch when Obsidian quits and lets the quit wait for it", async () => {
    const run = await startedLog({ "Draft.md": "one" }), waiting = [];
    run.log.push(LOCAL, ["M", "Draft.md"]);
    run.app.workspace.trigger("quit", { addPromise: work => waiting.push(work) });
    assert.equal(waiting.length, 1, "the quit waits for the write");
    await Promise.all(waiting);
    assert.deepEqual(flat(saved(run.folder)), ["local M Draft.md"]);
    await run.log.dispose();
  });
});

describe("The change log tells the person's changes from the others", () => {
  it("counts a note you type in as yours for half a minute, in every window, and an agent's edit of the open note as outside", async () => {
    const run = await startedLog({ "Draft.md": "one", "Open.md": "one" });
    run.app.workspace.trigger("editor-change", {}, { file: { path: "Draft.md" } });
    run.open("Open.md");
    run.pass(20000);
    run.write("Draft.md", "one two");
    run.write("Open.md", "written by an agent");
    run.pass(20000);
    run.write("Draft.md", "written by an agent");
    await run.log.flush();
    assert.deepEqual(flat(run.log.entries), ["local M Draft.md", "outside M Open.md", "outside M Draft.md"]);
    await run.log.dispose();
  });

  it("counts a new note as yours when it opens right after it was created", async () => {
    const run = await startedLog();
    run.write("Untitled.md", "");
    run.pass(200);
    run.open("Untitled.md");
    run.write("From an agent.md", "text");
    await run.log.flush();
    assert.deepEqual(flat(run.log.entries), ["local A Untitled.md", "outside A From an agent.md"]);
    await run.log.dispose();
  });

  it("counts a file you add, rename or delete right after your own input as yours, also in a second window", async () => {
    const run = await startedLog({ "Draft.md": "one", "Old.md": "one", "Kept.md": "one" }), second = { name: "second" };
    run.app.workspace.trigger("window-open", {}, { document: second });
    run.plugin.act("keydown", second);
    run.pass(1000);
    run.rename("Draft.md", "Plan.md");
    run.write("Kept.md", "the links that Obsidian rewrites after the rename");
    run.pass(10000);
    run.rename("Old.md", "Moved by a sync tool.md");
    run.plugin.act("pointerdown");
    run.remove("Plan.md");
    await run.log.flush();
    assert.deepEqual(flat(run.log.entries), ["local R Plan.md Draft.md", "local M Kept.md", "outside R Moved by a sync tool.md Old.md", "local D Plan.md"]);
    await run.log.dispose();
  });
});

async function startedStats(run) {
  const stats = new ChangeStats(run.log);
  await stats.start();
  await stats.settle();
  return stats;
}
const daysFile = folder => path.join(folder, "stats", "days.json");
