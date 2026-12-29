import assert from "node:assert/strict";
import { test } from "node:test";
import { exportReport, getRun, listEntries, logsModule, recordIncident, recordRun } from "../../../src/contracts/logs.ts";
import type { Context, Day, Module, Moment } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";

test("a journal page, run and report show only the caller's records and strip content unless the owner includes it", { tags: ["logs.acts", "logs.runs", "logs.report", "logs.agent-read"] }, async () => {
  let own!: Context["own"];
  const logs: Module = { of: logsModule, load: async () => {
    const { default: start } = await import("../../../src/modules/logs/index.ts");
    return { default: (context, caller) => { own = context.own; return start(context, caller); } };
  } };
  const world = new World(225), device = new Device(world, [logs], "alex");
  const orbit = await device.open(), { me } = orbit;
  try {
    await world.finish(orbit.part("logs").start());
    const at = new Date(world.now).toISOString() as Moment, day = at.slice(0, 10) as Day;
    await world.finish(own.call(recordIncident, { kind: "job", at, code: "disk", message: "Report /Users/alex/Folder/note.md", where: "worker", person: "alex" }));
    await world.finish(own.call(recordRun, {
      run: "run:plan", request: "request:one", person: "alex", agent: "writer", started: at, outcome: "answered",
      ended: new Date(Date.parse(at) + 250).toISOString() as Moment, question: "Schedule Tuesday",
      read: [{ title: "Plan", at: "file:plan", private: true, kind: "note" }],
    }));
    const first = (await world.finish(me.call(listEntries, { day, limit: 1 }))).out;
    assert.ok(first.next);
    const second = (await world.finish(me.call(listEntries, { day, before: first.next }))).out;
    assert.equal(second.next, null);
    assert.deepEqual([first.entries[0]!.source, second.entries[0]!.source].sort(), ["incident", "run"]);
    const detail = (await world.finish(me.call(getRun, { request: "request:one" }))).out;
    assert.equal(detail.durationMs, 250);
    assert.equal(detail.read[0]?.title, "Plan");
    const outsider = orbit.as({ person: "sam" }, "cli");
    const hidden = (await world.finish(outsider.call(listEntries, { day }))).out;
    assert.deepEqual([hidden.entries.length, hidden.daysAvailable.length, hidden.droppedOnDay], [0, 0, 0]);
    await assert.rejects(world.finish(outsider.call(getRun, { run: "run:plan" })), { code: "not-found" });
    const input = { day, runs: ["run:plan" as const] };
    const clean = (await world.finish(me.call(exportReport, input))).out;
    assert.equal(clean.counts.entries, 2);
    assert.equal(clean.counts.runs, 1);
    assert.equal(clean.bytes, new TextEncoder().encode(clean.text).length);
    assert.doesNotMatch(clean.text, /alex|writer|Schedule|Tuesday|Plan|Folder|Users|Report/);
    const explicit = (await world.finish(me.call(exportReport, { ...input, includeContents: true, includeNames: true }))).out;
    assert.match(explicit.text, /Schedule Tuesday/);
    assert.doesNotMatch(explicit.text, /\/Users\/alex/);
    const agent = orbit.as({ person: "alex", agent: { id: "writer" } }, "agent");
    await assert.rejects(world.finish(agent.call(exportReport, { ...input, includeNames: true })), { code: "agent-unredacted" });
    orbit.report("worker", new Error("never write this prompt"));
    await world.finish(orbit.still());
    const failures = (await world.finish(me.call(listEntries, { day, kind: "failed" }))).out.entries;
    assert.equal(failures.length, 2);
    assert.ok(failures.some(one => one.private && one.reason === "failed"));
    assert.doesNotMatch(JSON.stringify(failures), /never write this prompt/);
  } finally { await device.close(); }
});
