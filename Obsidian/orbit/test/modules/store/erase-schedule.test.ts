import { test } from "node:test";
import assert from "node:assert/strict";
import {
  collection, contract, flag, gift, give, implement, key, offer, operation, Orbit, shape, text, undo, writes,
  type Host, type Module, type Revision,
} from "../../../src/kernel/index.ts";
import {
  cancelErase, eraseCopies, eraseDependents, eraseNow, eraseStatus, erased, keptVersionPurge, pendingErases, previewErase, scheduleErase,
  type EraseRecordTarget,
} from "../../../src/contracts/erase.ts";
import { storeModule } from "../../../src/contracts/store.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";

const words = (en: string, zh = en) => ({ en, zh });
const secret = "SensitiveMemoryPhrase";

const memories = collection({
  id: "demo.memories",
  feature: "store.erase-private",
  name: words("Memories"),
  key: { id: key("mem") },
  fields: { title: text(200), body: text(2000) },
  shownAs: "title",
});

const summaries = collection({
  id: "demo.summaries",
  feature: "store.erase-private",
  name: words("Summaries"),
  key: { id: key("sum") },
  fields: { parent: text(100), text: text(1000) },
  shownAs: "text",
});

const createMemory = operation({
  id: "demo.create-memory",
  feature: "store.erase-private",
  does: "write",
  agent: "may",
  name: words("Create memory"),
  what: words("Create private memory"),
  says: ({ title }) => title,
  input: shape({ id: key("mem"), title: text(200), body: text(2000), summaryId: text(100), private: flag() }),
  writes: [writes(memories, { create: true }), writes(summaries, { create: true })],
});

const editMemory = operation({
  id: "demo.edit-memory",
  feature: "store.erase-private",
  does: "write",
  agent: "may",
  name: words("Edit memory"),
  what: words("Edit memory"),
  says: ({ title }) => title,
  input: shape({ id: key("mem"), title: text(200) }),
  writes: [writes(memories, { fields: ["title"] })],
});

const forgetMemory = operation({
  id: "demo.forget-memory",
  feature: "store.erase-private",
  does: "write",
  agent: "may",
  name: words("Forget memory"),
  what: words("Soft delete memory"),
  says: () => "Forget",
  input: shape({ id: key("mem") }),
  writes: [writes(memories, { delete: true })],
});

const noteProxy = operation({
  id: "demo.note-proxy",
  feature: "store.erase-private",
  does: "reach",
  agent: "may",
  inNotes: true,
  name: words("Note proxy"),
  what: words("Try calling erase from a note step"),
  says: () => "Proxy",
  input: shape({ id: key("mem"), revision: text(4000), later: flag() }),
  output: shape({ ok: flag() }),
});

const demoContract = contract({
  id: "demo",
  name: words("Demo"),
  what: words("Demo module for erase scheduling"),
  collections: [memories, summaries],
  operations: { createMemory, editMemory, forgetMemory, noteProxy },
  gives: [
    give(eraseDependents, { id: "demo.memory-dependents", feature: "store.erase-private", data: { of: memories.id } }),
    give(eraseCopies, { id: "demo.memory-copies", feature: "store.erase-copies", data: { collections: [memories.id], label: words("Demo copies") } }),
  ],
});

function harness(seed: number, existing?: { disk?: Disk; local?: Disk; clock?: Time; carrier?: Host["carrier"]; beforeScrub?: () => void }) {
  const disk = existing?.disk ?? new Disk();
  const local = existing?.local ?? new Disk();
  const clock = existing?.clock ?? new Time();
  const pick = random(seed);
  const scrubbed: EraseRecordTarget[][] = [];
  const purged: string[][] = [];
  const host: Host = {
    disk, local, clock,
    hash: async s => hash(s),
    random: n => Array.from({ length: n }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
    ...(existing?.carrier && { carrier: existing.carrier }),
  };
  let session: Orbit;
  const demoMod: Module = {
    of: demoContract,
    load: async () => ({
      default: implement(demoContract, context => ({
        operations: {
          createMemory: (tx, input) => {
            tx.create(memories, { title: input.title, body: input.body }, { key: input.id, private: input.private });
            if (input.summaryId) tx.create(summaries, { parent: input.id, text: "Summary of " + input.title }, { key: input.summaryId, private: input.private });
          },
          editMemory: (tx, input) => {
            tx.change(memories, input.id, { title: input.title });
          },
          forgetMemory: (tx, input) => {
            tx.delete(memories, input.id);
          },
          noteProxy: {
            async run(input, turn) {
              const targets = [{ of: memories.id, key: input.id, revision: input.revision }];
              const press = session.press();
              if (input.later) await turn.call(scheduleErase, { scope: "private", targets, deleteActs: [], delayMs: 60_000, label: "proxy" }, { press });
              else await turn.call(eraseNow, { scope: "private", targets }, { press });
              return { ok: true };
            },
          },
        },
        gives: {
          "demo.memory-dependents": {
            dependents: keys => [...context.all(summaries)].filter(row => keys.includes(row.parent)).map(row => ({ of: summaries.id, key: row.id })),
          },
          "demo.memory-copies": {
            count: targets => targets.length,
            async scrub(targets, signal) {
              signal.throwIfAborted();
              existing?.beforeScrub?.();
              scrubbed.push([...targets]);
              return { scrubbed: targets.length, projectionPaths: targets.map(t => "Orbit/Notes/" + t.id + ".md") };
            },
          },
        },
      })),
    }),
  };
  const storeMod: Module = { of: storeModule, load: () => import("../../../src/modules/store/index.ts") };
  const openOrbit = async () => {
    const orbit = await Orbit.open(host, [storeMod, demoMod], {
      workspace: { kind: "solo", name: "Solo" },
      person: "ann",
      services: [
        offer(keptVersionPurge, {
          async purge({ paths }) {
            purged.push([...paths]);
            return paths.length;
          },
        }),
      ],
    });
    await orbit.caughtUp();
    await orbit.still();
    session = orbit;
    return orbit;
  };
  return { disk, local, clock, scrubbed, purged, openOrbit };
}

test("store.erase and store.schedule-erase require a person press in the window and refuse agents, CLI and notes", { tags: ["store.erase-private"] }, async () => {
  const env = harness(301);
  const orbit = await env.openOrbit();
  try {
    await orbit.me.call(createMemory, { id: "mem:one", title: secret, body: "hidden", summaryId: "sum:one", private: true });
    const preview = await orbit.me.call(previewErase, { targets: [{ of: memories.id, key: "mem:one" }] });
    assert.equal(preview.out.scope, "private");
    assert.equal(preview.out.items.length, 2);
    assert.equal(preview.out.items[0]!.dependent, false);
    assert.equal(preview.out.items[1]!.dependent, true);
    assert.equal(preview.out.localCopies, 2);

    const targets = preview.out.items.map(({ of, key: k, revision }) => ({ of, key: k, revision }));
    const agent = orbit.as({ person: "ann", agent: { id: "helper" } }, "agent");
    const cli = orbit.as({ person: "ann" }, "cli");
    const note = orbit.as({ person: "ann" }, "note");

    await assert.rejects(Promise.resolve(orbit.me.call(eraseNow, { scope: "private", targets })), { code: "person-only" });
    await assert.rejects(Promise.resolve(agent.call(eraseNow, { scope: "private", targets }, { press: orbit.press() })), { code: "person-only" });
    await assert.rejects(Promise.resolve(cli.call(eraseNow, { scope: "private", targets }, { press: orbit.press() })), { code: "person-only" });
    await assert.rejects(Promise.resolve(note.call(eraseNow, { scope: "private", targets }, { press: orbit.press() })), { code: "not-allowed" });

    for (const later of [false, true]) {
      const input = { id: "mem:one", revision: targets[0]!.revision, later };
      const notePlan = await note.call(noteProxy, input, { dry: true, press: orbit.press() });
      await assert.rejects(
        Promise.resolve(note.call(noteProxy, input, { plan: notePlan.plan!.seal, press: orbit.press() })),
        { code: "person-only" },
      );
    }
    assert.equal([...orbit.me.all(pendingErases)].length, 0);
    assert.equal(orbit.me.get(memories, "mem:one")?.title, secret);

    await assert.rejects(Promise.resolve(orbit.me.call(scheduleErase, { scope: "private", targets, deleteActs: [], delayMs: 60_000, label: "x" })), { code: "person-only" });
    await assert.rejects(Promise.resolve(agent.call(scheduleErase, { scope: "private", targets, deleteActs: [], delayMs: 60_000, label: "x" }, { press: orbit.press() })), { code: "person-only" });
    await assert.rejects(Promise.resolve(cli.call(scheduleErase, { scope: "private", targets, deleteActs: [], delayMs: 60_000, label: "x" }, { press: orbit.press() })), { code: "person-only" });
    await assert.rejects(Promise.resolve(note.call(scheduleErase, { scope: "private", targets, deleteActs: [], delayMs: 60_000, label: "x" }, { press: orbit.press() })), { code: "not-allowed" });

    const notices: unknown[] = [];
    const sub = orbit.me.call(eraseNow, { scope: "private", targets }, { press: orbit.press(), key: "erase-req-1" });
    const done = await sub;
    assert.equal(done.out.erased, 2);
    assert.equal(done.out.scrubbedCopies, 2);
    assert.equal(done.out.purgedVersions, 2);
    assert.equal(env.scrubbed.length, 1);
    assert.equal(env.purged.length, 1);
    assert.ok(![...env.disk.data.values()].some(v => v.includes(secret)));
    assert.ok(![...env.local.data.values()].some(v => v.includes(secret)));

    const replay = await orbit.me.call(eraseNow, { scope: "private", targets }, { press: orbit.press(), key: "erase-req-1" });
    assert.equal(replay.again, true);
    assert.equal(replay.out.act, done.out.act);
    assert.equal(env.scrubbed.length, 1);

    await assert.rejects(
      Promise.resolve(orbit.me.call(eraseNow, { scope: "private", targets }, { press: orbit.press(), key: "erase-req-2" })),
      { code: "erased" },
    );
    assert.equal(notices.length, 0);
  } finally {
    await orbit.close();
  }
});

test("scheduled erase runs after the grace window, survives restart/wake, and cancels automatically on undo or later edit", { tags: ["store.erase-private", "store.erase-status"] }, async () => {
  const env = harness(302);
  const orbit = await env.openOrbit();
  try {
    await orbit.me.call(createMemory, { id: "mem:undo", title: secret + "Undo", body: "keep after undo", summaryId: "", private: true });
    await orbit.me.call(createMemory, { id: "mem:due", title: secret + "Due", body: "erase after grace", summaryId: "", private: true });
    await orbit.me.call(createMemory, { id: "mem:edit", title: secret + "Edit", body: "keep after edit", summaryId: "", private: true });

    const delUndo = await orbit.me.call(forgetMemory, { id: "mem:undo" }, { expect: orbit.store.table(memories).revision("mem:undo") });
    const delDue = await orbit.me.call(forgetMemory, { id: "mem:due" }, { expect: orbit.store.table(memories).revision("mem:due") });
    const revUndo = orbit.store.table(memories).revision("mem:undo");
    const revDue = orbit.store.table(memories).revision("mem:due");
    const revEdit = orbit.store.table(memories).revision("mem:edit");

    const tUndo = await orbit.me.call(scheduleErase, {
      scope: "private",
      targets: [{ of: memories.id, key: "mem:undo", revision: revUndo }],
      deleteActs: [delUndo.act!],
      delayMs: 3_600_000,
      label: "Undo me",
    }, { press: orbit.press() });
    const tDue = await orbit.me.call(scheduleErase, {
      scope: "private",
      targets: [{ of: memories.id, key: "mem:due", revision: revDue }],
      deleteActs: [delDue.act!],
      delayMs: 3_600_000,
      label: "Erase me",
    }, { press: orbit.press() });
    await orbit.me.call(scheduleErase, {
      scope: "private",
      targets: [{ of: memories.id, key: "mem:edit", revision: revEdit }],
      deleteActs: [],
      delayMs: 3_600_000,
      label: "Stale edit",
    }, { press: orbit.press() });

    const status1 = await orbit.me.call(eraseStatus, {});
    assert.equal(status1.out.scheduled, 3);
    assert.ok(status1.out.says);

    await orbit.me.call(undo, { act: delUndo.act! });
    await orbit.still();
    assert.equal(orbit.store.lookUp.get(memories, "mem:undo")?.title, secret + "Undo");
    const afterUndo = await orbit.me.call(eraseStatus, {});
    assert.equal(afterUndo.out.scheduled, 2, "undoing the soft-delete must cancel the scheduled erase ticket");

    await orbit.me.call(editMemory, { id: "mem:edit", title: "FreshEditAfterSchedule" });
    env.clock.advance(-600_000);
    await orbit.still();
    assert.equal(orbit.store.isErased(memories.id, "mem:due"), false, "backward clock jump must not erase early");

    assert.ok(tUndo.out.ticket && tDue.out.ticket);
  } finally {
    await orbit.close();
  }

  env.clock.advance(4_500_000);
  const restarted = await env.openOrbit();
  try {
    await restarted.still();
    assert.equal(restarted.store.isErased(memories.id, "mem:due"), true, "past-deadline scheduled erase runs on restart");
    assert.equal(restarted.store.isErased(memories.id, "mem:undo"), false);
    assert.equal(restarted.store.isErased(memories.id, "mem:edit"), false, "reloaded stale revision must never erase a later edit");
    assert.equal(restarted.store.lookUp.get(memories, "mem:edit")?.title, "FreshEditAfterSchedule");
    assert.ok(![...env.disk.data.values()].some(v => v.includes(secret + "Due")));
    const status2 = await restarted.me.call(eraseStatus, {});
    assert.equal(status2.out.scheduled, 0);
    assert.equal(status2.out.erasedRecords, 1);
  } finally {
    await restarted.close();
  }
});

test("cancel-erase asks for agents, works for person, and onNextStart erases on next startup", { tags: ["store.erase-private"] }, async () => {
  const env = harness(303);
  const orbit = await env.openOrbit();
  try {
    await orbit.me.call(createMemory, { id: "mem:cancel", title: secret + "Cancel", body: "c", summaryId: "", private: true });
    await orbit.me.call(createMemory, { id: "mem:next", title: secret + "Next", body: "n", summaryId: "", private: true });
    const revCancel = orbit.store.table(memories).revision("mem:cancel");
    const revNext = orbit.store.table(memories).revision("mem:next");

    const tCancel = await orbit.me.call(scheduleErase, {
      scope: "private",
      targets: [{ of: memories.id, key: "mem:cancel", revision: revCancel }],
      deleteActs: [],
      delayMs: 3_600_000,
      label: "Cancel target",
    }, { press: orbit.press() });
    await orbit.me.call(scheduleErase, {
      scope: "private",
      targets: [{ of: memories.id, key: "mem:next", revision: revNext }],
      deleteActs: [],
      delayMs: 3_600_000,
      onNextStart: true,
      label: "Next start target",
    }, { press: orbit.press() });

    const ticketRev = orbit.store.table(pendingErases).revision(tCancel.out.ticket);
    const agent = orbit.as({ person: "ann", agent: { id: "helper" } }, "agent");
    await assert.rejects(Promise.resolve(agent.call(cancelErase, { ticket: tCancel.out.ticket }, { key: "agent-cancel", expect: ticketRev })), { code: "ask-first" });

    await orbit.me.call(cancelErase, { ticket: tCancel.out.ticket }, { expect: ticketRev });
    await assert.rejects(Promise.resolve(orbit.me.call(cancelErase, { ticket: tCancel.out.ticket }, { expect: ticketRev })), { code: "not-found" });
    assert.equal(orbit.store.isErased(memories.id, "mem:next"), false);
  } finally {
    await orbit.close();
  }

  const next = await env.openOrbit();
  try {
    await next.still();
    assert.equal(next.store.isErased(memories.id, "mem:next"), true, "onNextStart ticket erases immediately on next startup");
    assert.equal(next.store.isErased(memories.id, "mem:cancel"), false);
    assert.ok(![...env.disk.data.values()].some(v => v.includes(secret + "Next")));
  } finally {
    await next.close();
  }
});

test("offline erase scrubs this device after startup and does not repeat after a clean restart", async () => {
  const source = harness(371), sender = await source.openOrbit();
  try {
    await sender.me.call(createMemory, { id: "mem:offline", title: secret, body: "offline", summaryId: "", private: true });
    const targets = [{ of: memories.id, key: "mem:offline", revision: sender.store.table(memories).revision("mem:offline") }];
    await sender.me.call(eraseNow, { scope: "private", targets }, { press: sender.press() });
  } finally { await sender.close(); }
  const other = harness(372, { disk: source.disk.fork() });
  const received = await other.openOrbit();
  try {
    assert.ok(received.store.isErased(memories.id, "mem:offline"));
    assert.deepEqual(other.scrubbed, [[{ in: memories.id, id: "mem:offline" }]]);
    assert.equal(other.purged.length, 1);
  } finally { await received.close(); }
  const again = await other.openOrbit();
  try { assert.equal(other.scrubbed.length, 1); } finally { await again.close(); }
});

test("a failed erase scrub is retried at wake and acknowledged only after success", async () => {
  let fail = true;
  const env = harness(373, { beforeScrub: () => { if (fail) throw new Error("scrub interrupted"); } });
  const orbit = await env.openOrbit();
  try {
    await orbit.me.call(createMemory, { id: "mem:scrub", title: secret, body: "retry", summaryId: "", private: true });
    const targets = [{ of: memories.id, key: "mem:scrub", revision: orbit.store.table(memories).revision("mem:scrub") }];
    await assert.rejects(Promise.resolve(orbit.me.call(eraseNow, { scope: "private", targets }, { press: orbit.press() })));
    assert.ok(orbit.store.isErased(memories.id, "mem:scrub"));
    assert.equal(env.scrubbed.length, 0);
    fail = false;
    env.clock.advance(1);
    await orbit.still();
    assert.deepEqual(env.scrubbed, [[{ in: memories.id, id: "mem:scrub" }]]);
    env.clock.advance(1);
    await orbit.still();
    assert.equal(env.scrubbed.length, 1);
  } finally { await orbit.close(); }
});

for (const when of ["erase", "schedule", "due"] as const) test(`a dependent added after review prevents erasure at ${when}`, async () => {
  const env = harness(374), orbit = await env.openOrbit();
  try {
    const id = "mem:parent";
    await orbit.me.call(createMemory, { id, title: secret, body: "parent", summaryId: "", private: true });
    const { out } = await orbit.me.call(previewErase, { targets: [{ of: memories.id, key: id }] });
    const targets = out.items.map(({ of, key, revision }) => ({ of, key, revision }));
    const schedule = () => Promise.resolve(orbit.me.call(scheduleErase, {
      scope: "private", targets, deleteActs: [], delayMs: 60_000, label: "Parent",
    }, { press: orbit.press() }));
    if (when === "due") await schedule();
    const table = orbit.store.table(summaries);
    await orbit.store.commit({ by: orbit.me.by, via: "window", op: "demo.summary",
      do: [table.change("sum:late", { parent: id, text: "New summary" }, true)],
    }, undefined, undefined, true);
    assert.equal(orbit.store.table(memories).revision(id), targets[0]!.revision);
    if (when === "erase") {
      await assert.rejects(Promise.resolve(orbit.me.call(eraseNow, { scope: "private", targets }, { press: orbit.press() })), { code: "stale" });
    } else if (when === "schedule") await assert.rejects(schedule(), { code: "stale" });
    else { env.clock.advance(60_001); await orbit.still(); }
    assert.equal(orbit.store.isErased(memories.id, id), false);
    assert.equal(orbit.me.get(summaries, "sum:late")?.text, "New summary");
    assert.equal([...orbit.me.all(pendingErases)].length, 0);
  } finally { await orbit.close(); }
});

test("store.erase refuses a reach retry when the record changed after preview", { tags: ["store.erase-private"] }, async () => {
  const env = harness(304);
  const orbit = await env.openOrbit();
  try {
    await orbit.me.call(createMemory, { id: "mem:retry", title: secret, body: "v1", summaryId: "", private: true });
    const rev1 = orbit.store.table(memories).revision("mem:retry");
    await orbit.me.call(editMemory, { id: "mem:retry", title: "NewerEditMustSurvive" });

    await assert.rejects(
      Promise.resolve(orbit.me.call(eraseNow, { scope: "private", targets: [{ of: memories.id, key: "mem:retry", revision: rev1 }] }, { press: orbit.press(), key: "stale-retry" })),
      { code: "stale" },
    );
    assert.equal(orbit.store.isErased(memories.id, "mem:retry"), false);
    assert.equal(orbit.store.lookUp.get(memories, "mem:retry")?.title, "NewerEditMustSurvive");
  } finally {
    await orbit.close();
  }
});
