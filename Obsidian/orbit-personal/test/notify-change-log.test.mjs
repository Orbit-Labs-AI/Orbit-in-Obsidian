import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { eventVault, hostPlugin, temporaryFolders } from "./helpers/notify-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { ChangeLog, openStats, LOCAL, OUTSIDE } = require("../plugins/orbit-notify/src/change-log.js");
const { pageRows } = require("../plugins/orbit-notify/src/activity-rows.js");

const temporary = temporaryFolders(after);
const later = ms => new Promise(resolve => setTimeout(resolve, ms));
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
  const stats = openStats(hostPlugin(run.app), run.log);
  await stats.start();
  await stats.settle();
  return stats;
}
const daysFile = folder => path.join(folder, "stats", "days.json");

describe("The daily statistics", () => {
  it("count every entry of a day that has no record yet, not only the first", async () => {
    const root = temporary(), folder = path.join(root, "log");
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "log.jsonl"), [1, 2, 3].map(n => `${JSON.stringify({ id: `e${n}`, at: NOON - DAY + n * 60000, source: LOCAL, changes: [["M", `${n}.md`]] })}\n`).join(""));
    const run = await startedLog({}, { root, folder }), stats = await startedStats(run);
    assert.equal(stats.days.get(dayOf(NOON - DAY)).local.changes, 3);
    await stats.dispose(); await run.log.dispose();
  });

  it("count the entries after the last one that was counted when Obsidian ended without writing them", async () => {
    const run = await startedLog({ "Draft.md": "one" }), stats = await startedStats(run);
    run.log.push(LOCAL, ["T", "t1", "completed"]);
    await stats.settle();
    await stats.dispose(); await run.log.dispose();
    appendFileSync(path.join(run.folder, "log.jsonl"), `${JSON.stringify({ id: "unseen", at: NOON + 5000, source: LOCAL, changes: [["T", "t2", "completed"]] })}\n`);
    const again = await startedLog({}, { folder: run.folder }), next = await startedStats(again);
    assert.equal(next.days.get(dayOf(NOON)).tasks.completed, 2);
    await next.dispose(); await again.log.dispose();
  });

  it("are set aside when their file is damaged, and never written over by an earlier version or after a failed read", async () => {
    const root = temporary(), folder = path.join(root, "log");
    mkdirSync(path.join(folder, "stats"), { recursive: true });
    writeFileSync(daysFile(folder), '{"version":2,"days":{"2026-12-0');
    const run = await startedLog({}, { root, folder }), stats = await startedStats(run);
    await stats.dispose();
    const aside = readdirSync(path.join(folder, "stats")).filter(name => name.includes("unreadable"));
    assert.equal(aside.length, 1);
    assert.equal(readFileSync(path.join(folder, "stats", aside[0]), "utf8"), '{"version":2,"days":{"2026-12-0');

    const later = JSON.stringify({ version: 3, days: { "2026-12-09": { kept: true } } });
    writeFileSync(daysFile(folder), later);
    const newer = await startedStats(run);
    run.log.push(LOCAL, ["A", "New.md"]);
    await newer.settle();
    assert.match(newer.coverage().note, /later version/);
    await newer.dispose(); await run.log.dispose();
    assert.equal(readFileSync(daysFile(folder), "utf8"), later);

    const locked = temporary(), lockedFolder = path.join(locked, "log");
    mkdirSync(daysFile(lockedFolder), { recursive: true });
    const blocked = await startedLog({}, { root: locked, folder: lockedFolder }), unread = await startedStats(blocked);
    blocked.log.push(LOCAL, ["A", "New.md"]);
    await unread.settle();
    assert.match(unread.coverage().note, /cannot be read/);
    await unread.dispose(); await blocked.log.dispose();
    assert.deepEqual(readdirSync(path.join(lockedFolder, "stats")), ["days.json"]);
  });

  it("keep the days of a year when the clock runs years ahead, and try again after a failed write", async () => {
    const run = await startedLog({ "Draft.md": "one two" }), stats = await startedStats(run);
    run.log.push(LOCAL, ["M", "Draft.md"]);
    await stats.settle();
    run.pass(3 * 365 * DAY);
    run.log.push(LOCAL, ["M", "Draft.md"]);
    await stats.settle();
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(daysFile(run.folder), "utf8")).days), [dayOf(NOON), dayOf(run.time.now)]);
    const real = stats.file;
    stats.file = path.join(real, "blocked.json");
    run.log.push(LOCAL, ["T", "t1", "completed"]);
    await stats.settle();
    stats.file = real;
    await stats.settle();
    assert.equal(JSON.parse(readFileSync(real, "utf8")).days[dayOf(run.time.now)].tasks.completed, 1);
    await stats.dispose(); await run.log.dispose();
  });

  it("count a word once for each page that holds it, and the words of a page's name", async () => {
    const run = await startedLog(), stats = await startedStats(run);
    for (const name of ["One", "Two", "Three"]) { run.write(`Notes/${name} telescope.md`, "The observatory opens. observatory again."); await run.log.flush(); await stats.settle(); }
    const terms = new Map(stats.days.get(dayOf(NOON)).terms.map(term => [term[0], term]));
    assert.deepEqual(terms.get("observatory").slice(0, 3), ["observatory", 3, 0]);
    assert.deepEqual(terms.get("telescope").slice(0, 3), ["telescope", 3, 1]);
    run.rename("Notes/One telescope.md", "Notes/First telescope.md");
    run.write("Notes/First telescope.md", "The observatory opens at night. observatory again.");
    await run.log.flush(); await stats.settle();
    assert.equal(new Map(stats.days.get(dayOf(NOON)).terms.map(term => [term[0], term[1]])).get("observatory"), 3, "a renamed page is one page");
    await stats.dispose(); await run.log.dispose();
  });

  it("count the words that you changed in a note you opened, not only how much longer it became", async () => {
    const plan = ["---", "status: draft", "---", "The quick brown fox jumps.", "", "A second paragraph stays."].join("\n");
    const run = await startedLog({ "Plan.md": plan, "Long.md": "one two three" }), stats = await startedStats(run);
    const type = async (name, text) => {
      run.app.workspace.trigger("editor-change", {}, { file: { path: name } });
      run.write(name, text);
      await run.log.flush(); await stats.settle();
      return stats.days.get(dayOf(NOON)).pages[name];
    };
    run.open("Plan.md");
    await later(5);
    assert.deepEqual(await type("Plan.md", plan.replace("brown", "red")), [1, 1, 0, 0, 4]);
    assert.deepEqual(await type("Plan.md", ["---", "status: review", "---", "A second paragraph stays.", "", "The quick red fox jumps."].join("\n")), [1, 1, 0, 0, 4], "a moved paragraph and a property add nothing");
    run.rename("Plan.md", "Work.md");
    await run.log.flush(); await stats.settle();
    assert.deepEqual(await type("Work.md", ["A new line.", "A second paragraph remains.", "", "The quick red fox jumps."].join("\n")), [5, 2, 0, 0, 4]);
    assert.deepEqual(await type("Long.md", "one two three four"), [1, 0, 0, 0, 4], "a note that was not open counts the difference");
    await stats.dispose(); await run.log.dispose();
  });

  it("keep the words of a page whose name another page takes on the same day", async () => {
    const run = await startedLog(), stats = await startedStats(run);
    run.write("Weekly.md", "one two three"); await run.log.flush(); await stats.settle();
    run.remove("Weekly.md"); await run.log.flush(); await stats.settle();
    run.write("Draft.md", "four five"); await run.log.flush(); await stats.settle();
    run.rename("Draft.md", "Weekly.md"); await run.log.flush(); await stats.settle();
    assert.equal(stats.days.get(dayOf(NOON)).pages["Weekly.md"][2], 5);
    await stats.dispose(); await run.log.dispose();
  });

  it("are written when Obsidian quits, with the words of the open batch, and the quit waits for them", async () => {
    const run = await startedLog({ "Draft.md": "one" });
    const stats = await startedStats(run), waiting = [];
    run.app.workspace.trigger("editor-change", {}, { file: { path: "Draft.md" } });
    run.write("Draft.md", "one two three");
    run.app.workspace.trigger("quit", { addPromise: work => waiting.push(work) });
    await Promise.all(waiting);
    assert.deepEqual(JSON.parse(readFileSync(daysFile(run.folder), "utf8")).days[dayOf(NOON)].pages["Draft.md"], [2, 0, 0, 0, 4]);
    await stats.dispose(); await run.log.dispose();
  });
});
