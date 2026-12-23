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
});

async function startedStats(run) {
  const stats = new ChangeStats(run.log);
  await stats.start();
  await stats.settle();
  return stats;
}
const daysFile = folder => path.join(folder, "stats", "days.json");
