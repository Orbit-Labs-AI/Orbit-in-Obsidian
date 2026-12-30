import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { commentModule, createComment } from "../../../src/contracts/comment.ts";
import { createDecision, decisionModule, decisions } from "../../../src/contracts/decision.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { ensureFile, updateRegister, type FileKey } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { countWaiting, inboxModule, listWaiting, updateEntries } from "../../../src/contracts/inbox.ts";
import {
  archiveDays, archiveNote, impact, kept, lifecycleModule, listFinds, listMoves, moves, noteLinks, outcomes,
  result, retryMove, settle, type NoteLinks,
} from "../../../src/contracts/lifecycle.ts";
import type { Wrote } from "../../../src/contracts/identity.ts";
import { createProject, projectModule, projects } from "../../../src/contracts/project.ts";
import { reference, type Reference, type References } from "../../../src/contracts/reference.ts";
import { reviewModule, submitReview } from "../../../src/contracts/review.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { archiveTask, createTask, taskModule, tasks, updateTask } from "../../../src/contracts/task.ts";
import {
  agree, contract, files, give, implement, offer, Orbit, questions, Refusal, updateSettings, type Files, type Module, type Setup, type Stay, type Tx,
} from "../../../src/kernel/index.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { showFinds } from "../../../src/modules/lifecycle/finds-dialog.ts";
import { proofStandIn, type ProofStandInAnswer } from "../../../src/shared/record-proof.ts";
import { VaultDevice } from "../document/harness.ts";
import { proofSeat } from "../task/fixture.ts";

const lifecycleMod: Module = { of: lifecycleModule, load: () => import("../../../src/modules/lifecycle/index.ts") };
const anchorMod: Module = { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") };
const taskMod: Module = { of: taskModule, load: () => import("../../../src/modules/task/index.ts") };
const detailMod: Module = { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") };
const editorMod: Module = { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") };
const decisionMod: Module = { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") };
const reviewMod: Module = { of: reviewModule, load: () => import("../../../src/modules/review/index.ts") };
const projectMod: Module = { of: projectModule, load: () => import("../../../src/modules/project/index.ts") };
const commentWireMod: Module = { of: commentModule, load: () => import("../../../src/modules/comment/wire.ts") };
const inboxMod: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };

const DAY = 86_400_000;

class CustomVaultDevice extends VaultDevice {
  readonly options: {
    extraServices?: Setup["services"];
    wrapVault?: (inner: Files) => Files;
    workspace?: "solo" | "team";
    extra?: readonly Module[];
  };

  constructor(world: World, modules: readonly Module[], options: CustomVaultDevice["options"] = {}) {
    super(world, modules, "me");
    this.options = options;
  }

  override setup(): Setup {
    const base = super.setup();
    const { wrapVault, extraServices = [] } = this.options;
    const wrapped = (base.services ?? []).map(pair =>
      wrapVault && pair[0] === files ? offer(files, wrapVault(pair[1] as Files)) : pair);
    return { ...base, ...(this.options.workspace === "team" && { workspace: { kind: "team" as const, name: "Team" } }), services: [...wrapped, ...extraServices] };
  }
}

function makeHider(hidden: Set<string>): Module {
  const mod = contract({
    id: "hider",
    name: { en: "Hider", zh: "隐藏" },
    what: { en: "Hides selected records.", zh: "隐藏指定记录。" },
    guards: true,
  });
  return {
    of: mod,
    load: async () => ({
      default: implement(mod, () => ({
        guard: { may: () => ({ yes: true }), sees: (_by, _of, id) => !hidden.has(id) },
      })),
    }),
  };
}

function makeFakeLinks(): { service: NoteLinks; setComplete(v: boolean): void; setUsage(usedBy: Record<string, string[]>): void } {
  let complete = false;
  let usage: Record<string, string[]> = {};
  const listeners = new Set<() => void>();
  return {
    service: {
      get complete() { return complete; },
      usedBy: path => usage[path] ?? [],
      uses: () => [],
      leads: () => null,
      follow: () => null,
      write: path => path,
      markdown: () => null,
      watch(changed) {
        listeners.add(changed);
        return () => { listeners.delete(changed); };
      },
    },
    setComplete(v) {
      complete = v;
      for (const fn of [...listeners]) fn();
    },
    setUsage(next) {
      usage = next;
      for (const fn of [...listeners]) fn();
    },
  };
}

async function openFull(options: {
  seed?: number;
  hidden?: Set<string>;
} & CustomVaultDevice["options"] = {}) {
  const world = new World(options.seed ?? 31);
  const mods: Module[] = [
    lifecycleMod, anchorMod, taskMod, detailMod, editorMod, decisionMod, reviewMod, projectMod, commentWireMod, inboxMod,
    ...(options.hidden ? [makeHider(options.hidden)] : []), ...options.extra ?? [],
  ];
  const device = new CustomVaultDevice(world, mods, options);
  device.vault.seed("Plans/Launch.md", "# Launch");
  device.vault.seed("Plans/Other.md", "# Other");
  device.vault.seed("Plans/Target.md", "# Target");
  const orbit = await device.open();
  return { world, device, orbit, me: orbit.me };
}

for (const timing of ["wait for", "cancel before", "cancel immediately after"]) test(`startup checks ${timing} shell attachment`, { tags: ["lifecycle.health-check"] }, async () => {
  const world = new World(162);
  const owner = contract({ id: "startup", gives: [give(reference, { id: "startup.reference", feature: "lifecycle.health-check", data: {} })] });
  let starts = 0, attach: ((session: AbortSignal) => void) | undefined;
  const provider: Module = { of: owner, load: async () => {
    starts++;
    return { default: implement(owner, () => ({ gives: { "startup.reference": () => [] } })) };
  } };
  const ui = { whenAttached(run: (session: AbortSignal) => void) { attach = run; return () => { attach = undefined; }; } } as Screens;
  const device = new CustomVaultDevice(world, [lifecycleMod, provider], { extraServices: [offer(screens, ui)] });
  const orbit = await device.open();
  try {
    assert.equal(starts, 0);
    assert.ok(attach);
    if (timing !== "cancel before") {
      const session = new AbortController();
      attach(session.signal);
      if (timing === "cancel immediately after") session.abort();
      await world.run();
      assert.equal(starts, session.signal.aborted ? 0 : 1);
      const { out } = await world.finish(orbit.me.call(listFinds, { of: "loose" }));
      assert.equal(out.waits !== null, session.signal.aborted);
      assert.deepEqual(orbit.problems.map(problem => problem.where), []);
    }
  } finally {
    await device.close();
  }
  assert.equal(attach, undefined);
  assert.equal(starts, timing === "wait for" ? 1 : 0);
});

test("nothing is read before the start is over", { tags: ["lifecycle.health-check", "lifecycle.notice-digest"] }, async () => {
  const world = new World(101);
  let providerCalls = 0;
  let allVaultCalls = 0;

  const spyRefModContract = contract({
    id: "spyref",
    name: { en: "Spy ref", zh: "探测引用" },
    what: { en: "Counts reference reads.", zh: "统计引用读取次数。" },
    gives: [give(reference, { id: "spyref.reference", feature: "lifecycle.health-check", data: {} })],
  });
  const spyRefMod: Module = {
    of: spyRefModContract,
    load: async () => ({
      default: implement(spyRefModContract, () => ({
        gives: {
          "spyref.reference": ((keys, _look, _action): readonly Reference[] => {
            providerCalls++;
            return keys.map(file => ({
              id: `spy:${file}`,
              title: { en: "Spy item", zh: "探测条目" },
              files: [file],
              revisions: [],
              stays: null,
              take() {},
            }));
          }) satisfies References,
        },
      })),
    }),
  };

  const device = new CustomVaultDevice(world, [lifecycleMod, inboxMod, spyRefMod], {
    wrapVault: inner => ({
      all: () => { allVaultCalls++; return inner.all(); },
      get: p => inner.get(p),
      read: p => inner.read(p),
      bytes: p => inner.bytes(p),
      write: (p, s, t) => inner.write(p, s, t),
      move: (f, t) => inner.move(f, t),
      trash: p => inner.trash(p),
    }),
  });
  device.vault.seed("Plans/Boot.md", "# Boot");
  const orbit = await world.finish(Orbit.open(device.host(), device.modules, device.setup()));
  device.orbit = orbit;

  assert.equal(providerCalls, 0);
  assert.equal(allVaultCalls, 0);

  const beforeFinds = (await world.finish(orbit.me.call(listFinds, {}))).out;
  assert.ok(beforeFinds.waits !== null);
  assert.deepEqual(beforeFinds.loose, []);
  assert.deepEqual(beforeFinds.files, []);
  assert.equal(providerCalls, 0);
  assert.equal(allVaultCalls, 0);

  const beforeInbox = (await world.finish(orbit.me.call(listWaiting, {}))).out;
  assert.equal(beforeInbox.entries.filter(e => e.kind === "settle").length, 0);
  assert.equal(providerCalls, 0);

  const fileKey = (await world.finish(orbit.me.call(ensureFile, { path: "Plans/Boot.md" }))).out.file;
  await device.vault.service.trash("Plans/Boot.md");
  await world.finish(orbit.me.call(updateRegister, { deleted: ["Plans/Boot.md"] }));
  assert.equal(providerCalls, 0);

  await world.finish(orbit.caughtUp());
  assert.ok(providerCalls > 0, "the idle startup check did not inspect a gone file");

  const afterFinds = (await world.finish(orbit.me.call(listFinds, {}))).out;
  assert.ok(providerCalls > 0);
  assert.ok(afterFinds.loose.some(item => item.id === `spy:${fileKey}`));

  const afterInbox = (await world.finish(orbit.me.call(listWaiting, {}))).out;
  assert.equal(afterInbox.entries.filter(e => e.kind === "settle").length, 1);

  await device.close();
});

test("loose items appear when a note disappears outside Orbit, kept items are not asked again unless another file goes, and entries vanish when the note returns", { tags: ["lifecycle.health-check", "lifecycle.settle-and-retry", "lifecycle.notice-digest"] }, async () => {
  const { world, device, me } = await openFull({ seed: 102 });
  device.vault.seed("Plans/Proper.md", "# Properly archived");
  device.vault.seed("Plans/Second.md", "# Second");

  const fileProper = (await world.finish(me.call(ensureFile, { path: "Plans/Proper.md" }))).out.file;
  const properTask = (await world.finish(me.call(createTask, { title: "Archived with note", files: [fileProper] }))).out.tasks[0]!;
  const properComment = (await world.finish(me.call(createComment, { on: { item: fileProper }, text: "Stays on archived note" }))).out.thread;
  const prevProper = (await world.finish(me.call(impact, { path: "Plans/Proper.md", action: "archive" }))).out;
  await world.finish(me.call(archiveNote, { path: "Plans/Proper.md", stamp: prevProper.stamp }, { expect: prevProper.expect }));
  await world.run();

  const fileLaunch = (await world.finish(me.call(ensureFile, { path: "Plans/Launch.md" }))).out.file;
  const t1 = (await world.finish(me.call(createTask, { title: "Loose task", files: [fileLaunch] }))).out.tasks[0]!;
  const d1 = (await world.finish(me.call(createDecision, { question: "Loose decision", related: [fileLaunch] }))).out.decisions[0]!;
  const p1 = (await world.finish(me.call(createProject, { name: "Loose project", note: fileLaunch }))).out.project;
  const c1 = (await world.finish(me.call(createComment, { on: { item: fileLaunch }, text: "Loose thread" }))).out.thread;
  await world.finish(me.call(submitReview, { path: "Plans/Launch.md" }));

  const beforeDelete = (await world.finish(me.call(listFinds, {}))).out;
  assert.equal(beforeDelete.loose.length, 0);
  assert.equal(beforeDelete.loose.find(x => x.id === properTask || x.id === properComment), undefined);

  device.vault.remove("Plans/Launch.md");
  await world.run();

  const afterDelete = (await world.finish(me.call(listFinds, {}))).out;
  const ids = afterDelete.loose.map(x => x.id).sort();
  assert.deepEqual(ids, [c1, d1, p1, t1].sort());
  assert.equal(afterDelete.counts.find(c => c.of === "loose")?.count, 4);
  assert.deepEqual(afterDelete.loose.find(x => x.id === c1)?.choices, ["delete", "keep"]);
  assert.deepEqual(afterDelete.loose.find(x => x.id === d1)?.choices, ["archive", "delete", "keep", "attach"]);
  assert.deepEqual(afterDelete.loose.find(x => x.id === p1)?.choices, ["archive", "delete", "keep", "attach"]);

  const inbox1 = (await world.finish(me.call(listWaiting, {}))).out;
  const settleEntry1 = inbox1.entries.find(e => e.kind === "settle");
  assert.ok(settleEntry1);
  assert.equal(settleEntry1.read, false);
  assert.equal((await world.finish(me.call(countWaiting, {}))).out.count, 2, "the loose items as one entry, and the loose task that is due");

  await world.finish(me.call(updateEntries, { entries: [{ entry: settleEntry1.entry, round: settleEntry1.round }], set: { away: true } }));
  assert.equal((await world.finish(me.call(listWaiting, {}))).out.entries.filter(e => e.kind === "settle").length, 0);

  await world.finish(me.call(settle, {
    stamp: afterDelete.stamp,
    items: [
      { id: d1, choice: "archive" },
      { id: p1, choice: "keep" },
    ],
  }, { expect: afterDelete.expect }));
  assert.equal(me.get(decisions, d1)?.archived, true);
  assert.ok(me.get(kept, p1)?.files.includes(fileLaunch));

  const afterSettle = (await world.finish(me.call(listFinds, {}))).out;
  assert.deepEqual(afterSettle.loose.map(x => x.id).sort(), [c1, t1].sort());
  assert.equal((await world.finish(me.call(listWaiting, {}))).out.entries.filter(e => e.kind === "settle").length, 0);

  await world.finish(me.call(settle, { stamp: afterSettle.stamp, items: [{ id: c1, choice: "delete" }] }, { expect: afterSettle.expect }));
  assert.deepEqual((await world.finish(me.call(listFinds, { of: "loose" }))).out.loose.map(one => one.id), [t1]);

  const fileSecond = (await world.finish(me.call(ensureFile, { path: "Plans/Second.md" }))).out.file;
  const t2 = (await world.finish(me.call(createTask, { title: "Second loose task", files: [fileSecond] }))).out.tasks[0]!;
  device.vault.remove("Plans/Second.md");
  await world.run();

  const inboxAdded = (await world.finish(me.call(listWaiting, {}))).out;
  const settleEntryAdded = inboxAdded.entries.find(e => e.kind === "settle");
  assert.ok(settleEntryAdded);
  assert.equal(settleEntryAdded.read, false);

  const findsWithSecond = (await world.finish(me.call(listFinds, {}))).out;
  await world.finish(me.call(settle, {
    stamp: findsWithSecond.stamp,
    items: [{ id: t2, choice: "delete" }],
  }, { expect: findsWithSecond.expect }));
  assert.equal(me.fate(tasks, t2), "deleted");

  device.vault.create("Plans/Launch.md", "# Launch");
  await world.run();

  const afterReturn = (await world.finish(me.call(listFinds, {}))).out;
  assert.equal(afterReturn.loose.length, 0);
  assert.equal((await world.finish(me.call(listWaiting, {}))).out.entries.filter(e => e.kind === "settle").length, 0);

  await device.close();
});

test("judge case: an item hanging on two lost notes appears once, can attach both to a new note, or be kept across both", { tags: ["lifecycle.health-check", "lifecycle.settle-and-retry"] }, async () => {
  const { world, device, me } = await openFull({ seed: 103 });
  const fileA = (await world.finish(me.call(ensureFile, { path: "Plans/Launch.md" }))).out.file;
  const fileB = (await world.finish(me.call(ensureFile, { path: "Plans/Other.md" }))).out.file;

  const taskBoth = (await world.finish(me.call(createTask, { title: "Shared task", files: [fileA, fileB] }))).out.tasks[0]!;
  const decBoth = (await world.finish(me.call(createDecision, { question: "Shared decision", related: [fileA, fileB] }))).out.decisions[0]!;
  const projBoth = (await world.finish(me.call(createProject, { name: "Shared project", note: fileA, files: [fileB] }))).out.project;

  device.vault.remove("Plans/Launch.md");
  await world.run();

  const onlyOneGone = (await world.finish(me.call(listFinds, {}))).out;
  assert.equal(onlyOneGone.loose.length, 0);

  device.vault.remove("Plans/Other.md");
  await world.run();

  const bothGone = (await world.finish(me.call(listFinds, {}))).out;
  assert.equal(bothGone.loose.length, 3);
  for (const id of [taskBoth, decBoth, projBoth]) {
    const entry = bothGone.loose.find(x => x.id === id);
    assert.ok(entry);
    assert.equal(entry.files.length, 2);
    assert.deepEqual(entry.files.map(f => f.file).sort(), [fileA, fileB].sort());
  }

  await world.finish(me.call(settle, {
    stamp: bothGone.stamp,
    items: [
      { id: taskBoth, choice: "keep" },
      { id: decBoth, choice: "attach", to: "Plans/Target.md" },
      { id: projBoth, choice: "attach", to: "Plans/Target.md" },
    ],
  }, { expect: bothGone.expect }));

  const targetKey = (await world.finish(me.call(ensureFile, { path: "Plans/Target.md" }))).out.file;
  assert.deepEqual([...me.get(kept, taskBoth)!.files].sort(), [fileA, fileB].sort());
  assert.deepEqual(me.get(decisions, decBoth)!.related, [targetKey]);
  assert.equal(me.get(projects, projBoth)!.note, targetKey);
  assert.deepEqual(me.get(projects, projBoth)!.files, [targetKey]);

  const afterAll = (await world.finish(me.call(listFinds, {}))).out;
  assert.equal(afterAll.loose.length, 0);

  await device.close();
});

test("finds dialog filters on a chip press and offers deleting a loose thread", { tags: ["lifecycle.health-check", "lifecycle.settle-and-retry"] }, async () => {
  const { world, device, orbit, me } = await openFull({ seed: 134 });
  const dom = domHost();
  const flushed = async () => {
    for (let i = 0; i < 8; i += 1) { await world.run(); dom.flushFrames(); await new Promise(done => setImmediate(done)); }
    dom.flushFrames();
  };
  try {
    const file = (await world.finish(me.call(ensureFile, { path: "Plans/Launch.md" }))).out.file;
    const task = (await world.finish(me.call(createTask, { title: "Loose task", files: [file] }))).out.tasks[0]!;
    const thread = (await world.finish(me.call(createComment, { on: { item: file }, text: "Loose thread" }))).out.thread;
    device.vault.remove("Plans/Launch.md");
    await world.run();

    const calls: [string, unknown][] = [];
    const el = dom.win.document.createElement("div");
    dom.win.document.body.appendChild(el);
    const end = new AbortController();
    const base = orbit.stay(orbit.me, end.signal);
    const stay = { ...base, call: (op: any, input: any, options?: any) => { calls.push([op.id, input]); return base.call(op, input, options); } } as unknown as Stay;
    const screen = { el, input: {}, signal: end.signal, host: dom.host, title: () => {}, pressed: () => orbit.press(), close: () => end.abort() } as never;
    await showFinds(screen, stay);
    await flushed();
    assert.deepEqual(dom.errors, []);

    const chips = [...el.querySelectorAll<HTMLButtonElement>(".orbit-filter-chip")];
    const all = chips[0]!, loose = chips[1]!;
    assert.equal(all.getAttribute("aria-pressed"), "true");
    assert.notEqual(loose.getAttribute("aria-pressed"), "true");
    loose.click();
    await flushed();
    assert.equal(loose.getAttribute("aria-pressed"), "true");
    assert.notEqual(all.getAttribute("aria-pressed"), "true");
    assert.ok(calls.some(([id, input]) => id === "lifecycle.list-finds" && (input as { of?: string } | undefined)?.of === "loose"), "the list is asked again for the chosen filter");
    all.click();
    await flushed();
    assert.equal(all.getAttribute("aria-pressed"), "true");

    const row = [...el.querySelectorAll<HTMLElement>("[data-id]")].find(one => one.dataset.id === thread);
    assert.ok(row, "the loose thread is listed");
    const remove = [...row.querySelectorAll<HTMLButtonElement>("button")].find(one => one.textContent?.trim() === "Delete");
    assert.ok(remove, "a loose thread can be deleted");
    remove.click();
    await flushed();
    assert.equal((await world.finish(me.call(listFinds, { of: "loose" }))).out.loose.some(one => one.id === thread), false);
    assert.equal((await world.finish(me.call(listFinds, { of: "loose" }))).out.loose.some(one => one.id === task), true);
  } finally {
    dom.dispose();
    await device.close();
  }
});

test("judge case: a record the person may not see never appears in finds or inbox and cannot be settled", { tags: ["lifecycle.health-check", "lifecycle.settle-and-retry", "lifecycle.notice-digest"] }, async () => {
  const hidden = new Set<string>();
  const { world, device, me } = await openFull({ seed: 104, hidden });
  const fileA = (await world.finish(me.call(ensureFile, { path: "Plans/Launch.md" }))).out.file;
  const visibleTask = (await world.finish(me.call(createTask, { title: "Visible", files: [fileA] }))).out.tasks[0]!;
  const hiddenTask = (await world.finish(me.call(createTask, { title: "Hidden task", files: [fileA] }))).out.tasks[0]!;
  const hiddenDec = (await world.finish(me.call(createDecision, { question: "Hidden decision", related: [fileA] }))).out.decisions[0]!;
  hidden.add(hiddenTask);
  hidden.add(hiddenDec);

  device.vault.remove("Plans/Launch.md");
  await world.run();

  const found = (await world.finish(me.call(listFinds, {}))).out;
  assert.deepEqual(found.loose.map(x => x.id), [visibleTask]);
  assert.equal(found.counts.find(c => c.of === "loose")?.count, 1);
  hidden.add(visibleTask);
  const inbox = (await world.finish(me.call(listWaiting, {}))).out;
  assert.deepEqual(inbox.missing, []);
  assert.equal(inbox.entries.some(e => e.kind === "settle"), false);
  hidden.delete(visibleTask);

  await assert.rejects(
    () => world.finish(me.call(settle, { stamp: found.stamp, items: [{ id: hiddenTask, choice: "delete" }] }, { expect: found.expect })),
    (err: unknown) => err instanceof Refusal && err.code === "outdated",
  );

  await device.close();
});

test("judge case: an agent that settles must get personal confirmation first and respects stale previews", { tags: ["lifecycle.settle-and-retry"] }, async () => {
  const { world, device, orbit, me } = await openFull({ seed: 105 });
  const agent = orbit.as({ person: device.person, agent: { id: "alphaino" } }, "agent");
  const fileA = (await world.finish(me.call(ensureFile, { path: "Plans/Launch.md" }))).out.file;
  const d1 = (await world.finish(me.call(createDecision, { question: "Agent settle decision", related: [fileA] }))).out.decisions[0]!;

  device.vault.remove("Plans/Launch.md");
  await world.run();

  const found = (await world.finish(agent.call(listFinds, {}))).out;
  assert.equal(found.loose.length, 1);

  let seal = "";
  await assert.rejects(
    () => world.finish(agent.call(settle, { stamp: found.stamp, items: [{ id: d1, choice: "archive" }] }, { expect: found.expect, key: "ag-settle-1" })),
    (err: unknown) => {
      if (err instanceof Refusal && err.code === "ask-first") {
        seal = (err.detail as { seal?: string })?.seal ?? "";
        return seal.length > 0;
      }
      return false;
    },
  );
  assert.equal(me.get(decisions, d1)?.archived, false);

  const [q] = [...me.all(questions)];
  assert.ok(q);
  await world.finish(me.call(agree, { question: q.key }, { press: orbit.press() }));
  const done = (await world.finish(agent.call(settle, { stamp: found.stamp, items: [{ id: d1, choice: "archive" }] }, { expect: found.expect, key: "ag-settle-1", plan: seal }))).out;
  assert.equal(done.settled, 1);
  assert.equal(me.get(decisions, d1)?.archived, true);

  await assert.rejects(
    () => world.finish(agent.call(settle, { stamp: found.stamp, items: [{ id: d1, choice: "delete" }] }, { expect: found.expect, key: "ag-settle-2" })),
    (err: unknown) => err instanceof Refusal && err.code === "outdated",
  );

  await device.close();
});

test("judge case: the same note in a private and a shared folder keeps private finds and kept records out of the shared log", { tags: ["lifecycle.health-check", "lifecycle.settle-and-retry", "lifecycle.notice-digest"] }, async () => {
  const { world, device, me } = await openFull({ seed: 106 });
  device.vault.seed("Private/Launch.md", "# Private launch");

  const sharedFile = (await world.finish(me.call(ensureFile, { path: "Plans/Launch.md" }))).out.file;
  const privateFile = (await world.finish(me.call(ensureFile, { path: "Private/Launch.md" }))).out.file;
  const sharedDec = (await world.finish(me.call(createDecision, { question: "Shared launch", related: [sharedFile] }))).out.decisions[0]!;
  const privThread = (await world.finish(me.call(createComment, { on: { item: privateFile }, text: "Private note secret" }))).out.thread;

  device.vault.remove("Private/Launch.md");
  await world.run();

  const foundPriv = (await world.finish(me.call(listFinds, {}))).out;
  assert.deepEqual(foundPriv.loose.map(x => x.id), [privThread]);
  assert.equal(foundPriv.loose.find(x => x.id === sharedDec), undefined);
  const digest = (await world.finish(me.call(listWaiting, {}))).out.entries.find(e => e.kind === "settle");
  assert.ok(digest?.private);
  await world.finish(me.call(updateEntries, {
    entries: [{ entry: digest.entry, round: digest.round }], private: digest.private, set: { away: true },
  }));

  await world.finish(me.call(settle, { stamp: foundPriv.stamp, items: [{ id: privThread, choice: "keep" }] }, { expect: foundPriv.expect }));
  assert.equal(me.get(kept, privThread)?.$.private, true);

  const logNames = await world.finish(device.disk.list("log"));
  const sharedLog = (await world.finish(Promise.all(logNames.map(name => device.disk.read(name))))).filter(Boolean).join("\n");
  for (const secret of [privThread, privateFile, "Private note secret", digest.round]) {
    assert.ok(!sharedLog.includes(secret), `shared log leaked ${secret}`);
  }

  device.vault.remove("Plans/Launch.md");
  await world.run();

  device.vault.create("Private/Launch.md", "# Private launch");
  await world.run();

  const foundShared = (await world.finish(me.call(listFinds, {}))).out;
  assert.deepEqual(foundShared.loose.map(x => x.id), [sharedDec]);

  await assert.rejects(
    () => world.finish(me.call(settle, { stamp: foundShared.stamp, items: [{ id: sharedDec, choice: "attach", to: "Private/Launch.md" }] }, { expect: foundShared.expect })),
    (err: unknown) => err instanceof Refusal && err.code === "private",
  );

  await device.close();
});

test("a new note awaiting its file event invalidates the old settlement preview", { tags: ["lifecycle.settle-and-retry"] }, async t => {
  const { world, device, orbit, me } = await openFull({ seed: 830 });
  t.after(() => device.close());
  const path = "Plans/Launch.md";
  const file = (await world.finish(me.call(ensureFile, { path }))).out.file;
  const id = (await world.finish(me.call(createDecision, { question: "Approve catering?", related: [file] }))).out.decisions[0]!;
  device.vault.remove(path);
  await world.run();
  const page = (await world.finish(me.call(listFinds, {}))).out;
  assert.equal(page.loose[0]?.id, id);
  const request = { stamp: page.stamp, items: [{ id, choice: "delete" as const }] };
  const agent = orbit.as({ person: device.person, agent: { id: "alphaino" } }, "agent");
  await assert.rejects(world.finish(agent.call(settle, request, { expect: page.expect, key: "agent-delete" })), { code: "ask-first" });
  assert.equal(me.fate(decisions, id), "here");

  device.vault.seed(path, "# Returned while Obsidian was asleep");
  const before = { ...device.vault.counts };
  await assert.rejects(world.finish(me.call(settle, request, { expect: page.expect })), { code: "outdated" });
  assert.equal(me.fate(decisions, id), "here");
  assert.equal(device.vault.textOf(path), "# Returned while Obsidian was asleep");
  assert.deepEqual(device.vault.counts, before);
});

test("a preview is limited to what was shown, and a returning file invalidates it", { tags: ["lifecycle.settle-and-retry"] }, async () => {
  const { world, device, me } = await openFull({ seed: 109 });
  const path = "Plans/Launch.md";
  const file = (await world.finish(me.call(ensureFile, { path }))).out.file;
  const a = (await world.finish(me.call(createDecision, { question: "First", related: [file] }))).out.decisions[0]!;
  const b = (await world.finish(me.call(createDecision, { question: "Second", related: [file] }))).out.decisions[0]!;
  device.vault.remove(path);
  await world.run();
  const page = (await world.finish(me.call(listFinds, { of: "loose", limit: 1 }))).out;
  const id = page.loose[0]!.id;
  const apply = (...ids: string[]) => world.finish(me.call(settle, {
    stamp: page.stamp, items: ids.map(id => ({ id, choice: "archive" as const })),
  }, { expect: page.expect }));
  await assert.rejects(apply(id === a ? b : a), { code: "outdated" });
  await assert.rejects(apply(id, id), { code: "outdated" });
  device.vault.create(path, "New text");
  await world.run();
  await assert.rejects(apply(id), { code: "outdated" });
  assert.equal(me.get(decisions, a)?.archived, false);
  assert.equal(me.get(decisions, b)?.archived, false);
  await device.close();
});

test("a shared choice can be made from a mixed preview without copying private references to the shared log", { tags: ["lifecycle.settle-and-retry", "lifecycle.notice-digest"] }, async () => {
  const { world, device, me } = await openFull({ seed: 110 });
  const secret = "Private/Launch.md", common = "Plans/Launch.md";
  device.vault.seed(secret, "Hidden");
  const file = (await world.finish(me.call(ensureFile, { path: common }))).out.file;
  const local = (await world.finish(me.call(ensureFile, { path: secret }))).out.file;
  const d = (await world.finish(me.call(createDecision, { question: "Shared", related: [file] }))).out.decisions[0]!;
  const c = (await world.finish(me.call(createComment, { on: { item: local }, text: "Private matter" }))).out.thread;
  device.vault.remove(common);
  device.vault.remove(secret);
  await world.run();
  const page = (await world.finish(me.call(listFinds, { of: "loose" }))).out;
  assert.deepEqual(page.loose.map(row => row.id).sort(), [d, c].sort());
  await world.finish(me.call(settle, { stamp: page.stamp, items: [{ id: d, choice: "keep" }] }, { expect: page.expect }));
  assert.equal(me.get(kept, d)?.$.private, false);
  assert.deepEqual((await world.finish(me.call(listFinds, { of: "loose" }))).out.loose.map(row => row.id), [c]);
  const logs = await world.finish(device.disk.list("log"));
  for (const log of logs) {
    const data = await world.finish(device.disk.read(log));
    assert.ok(![secret, local, c, "Private matter"].some(word => data?.includes(word)));
  }
  await device.close();
});

test("stopped moves, twice notes, unused attachments with NoteLinks complete gate, expired archived files, listMoves and retryMove", { tags: ["lifecycle.health-check", "lifecycle.settle-and-retry", "lifecycle.notice-digest"] }, async () => {
  const fakeLinks = makeFakeLinks();
  let blockMove = true;
  const { world, device, me } = await openFull({
    seed: 107,
    extraServices: [offer(noteLinks, fakeLinks.service)],
    wrapVault: inner => ({
      all: () => inner.all(),
      get: p => inner.get(p),
      read: p => inner.read(p),
      bytes: p => inner.bytes(p),
      write: (p, s, t) => inner.write(p, s, t),
      move: async (f, t) => blockMove && f === "Plans/Launch.md" ? false : inner.move(f, t),
      trash: p => inner.trash(p),
    }),
  });

  device.vault.seed("Plans/Dup.md", "# Live copy");
  device.vault.seed("Archive/Plans/Dup.md", "# Archived copy");
  device.vault.seed("Assets/orphan.png", "png-orphan");
  device.vault.seed("Assets/used.png", "png-used");
  fakeLinks.setUsage({ "Assets/used.png": ["Plans/Other.md"] });

  const prevStop = (await world.finish(me.call(impact, { path: "Plans/Launch.md", action: "archive" }))).out;
  const { tickets: [stoppedTicket] } = (await world.finish(me.call(archiveNote, { path: "Plans/Launch.md", stamp: prevStop.stamp }, { expect: prevStop.expect }))).out;
  await world.run();
  assert.equal((await world.finish(me.call(result, { ticket: stoppedTicket! }))).out.state, "blocked");

  const prevExp = (await world.finish(me.call(impact, { path: "Plans/Other.md", action: "archive" }))).out;
  const { tickets: [expTicket] } = (await world.finish(me.call(archiveNote, { path: "Plans/Other.md", stamp: prevExp.stamp }, { expect: prevExp.expect }))).out;
  await world.run();
  assert.equal((await world.finish(me.call(result, { ticket: expTicket! }))).out.state, "applied");

  const openMoves = (await world.finish(me.call(listMoves, { state: "open" }))).out;
  assert.deepEqual(openMoves.rows.map(r => r.ticket), [stoppedTicket]);
  const awayMoves = (await world.finish(me.call(listMoves, { state: "away" }))).out;
  assert.deepEqual(awayMoves.rows.map(r => r.ticket), [expTicket]);

  const findsPendingLinks = (await world.finish(me.call(listFinds, {}))).out;
  assert.ok(findsPendingLinks.waits !== null);
  assert.equal(findsPendingLinks.counts.find(c => c.of === "unused")?.count, 0);
  assert.equal(findsPendingLinks.counts.find(c => c.of === "stopped")?.count, 1);
  assert.equal(findsPendingLinks.counts.find(c => c.of === "twice")?.count, 1);
  assert.equal(findsPendingLinks.counts.find(c => c.of === "expired")?.count, 0);

  fakeLinks.setComplete(true);
  const findsReady = (await world.finish(me.call(listFinds, {}))).out;
  assert.equal(findsReady.waits, null);
  assert.equal(findsReady.counts.find(c => c.of === "unused")?.count, 1);
  assert.equal(findsReady.files.find(f => f.of === "unused")?.path, "Assets/orphan.png");
  assert.equal(findsReady.files.find(f => f.of === "twice")?.path, "Plans/Dup.md");
  assert.equal(findsReady.files.find(f => f.of === "twice")?.other, "Archive/Plans/Dup.md");

  blockMove = false;
  await world.finish(me.call(retryMove, { ticket: stoppedTicket! }));
  await world.run();
  assert.equal((await world.finish(me.call(result, { ticket: stoppedTicket! }))).out.state, "applied");
  assert.equal((await world.finish(me.call(listFinds, { of: "stopped" }))).out.counts.find(c => c.of === "stopped")?.count, 0);

  world.now += 40 * DAY;
  const findsZeroDays = (await world.finish(me.call(listFinds, { of: "expired" }))).out;
  assert.equal(findsZeroDays.counts.find(c => c.of === "expired")?.count, 0);

  await world.finish(me.call(updateSettings, { for: archiveDays.for, set: { [archiveDays.id]: 30 } }));
  const findsExpired = (await world.finish(me.call(listFinds, { of: "expired" }))).out;
  assert.equal(findsExpired.counts.find(c => c.of === "expired")?.count, 2);
  assert.ok(findsExpired.files.some(f => f.of === "expired" && f.ticket === expTicket));

  await device.close();
});

test("the list of archived and deleted files credits a move's author only by proof and compares only the credited person with the reader", { tags: ["lifecycle.settle-and-retry", "lifecycle.health-check"] }, async t => {
  const rule: { answer: (wrote: Wrote) => ProofStandInAnswer | undefined } = { answer: () => undefined };
  const { world, device, me, orbit } = await openFull({ seed: 141, workspace: "team", extra: [proofSeat("me", proofStandIn(wrote => rule.answer(wrote)))] });
  t.after(() => device.close());
  const move = (path: string, destination: string) => ({ path, folder: false, action: "archive" as const, destination, evidence: "", along: [], taken: [] });
  const signed = "move:signed00001", forged = "move:forged00001", old = "move:old000001";
  const outcome = (destination: string) => ({ state: "blocked", destination, left: [], routes: [], returning: [], back: {} });
  await world.finish(orbit.store.commit({ by: { person: "me" }, via: "window", op: "lifecycle.test", do: [
    { in: moves.id, id: signed, made: true, seen: [], set: move("Plans/Signed.md", "Archive/Plans/Signed.md") },
    { in: outcomes.id, id: signed, made: true, seen: [], set: outcome("Archive/Plans/Signed.md") },
  ] }));
  await world.finish(orbit.store.commit({ by: { person: "me" }, via: "window", op: "lifecycle.test", do: [
    { in: moves.id, id: forged, made: true, seen: [], set: move("Plans/Forged.md", "Archive/Plans/Forged.md") },
    { in: outcomes.id, id: forged, made: true, seen: [], set: outcome("Archive/Plans/Forged.md") },
  ] }));
  const origin = { from: "dev23", place: "old.md", at: "2026-09-01T10:00:00.000Z", by: { person: "bob" }, made: { by: { person: "bob" }, at: "2026-09-01T10:00:00.000Z" } };
  const oldSet = move("Plans/Old.md", "Archive/Plans/Old.md");
  const oldSum = await orbit.store.hash([origin.place, origin.by, origin.at, origin.made, oldSet]);
  await world.finish(orbit.store.commit({ by: { person: "me" }, via: "window", op: "lifecycle.test", do: [
    { in: moves.id, id: old, made: true, seen: [], set: oldSet, old: { ...origin, sum: oldSum } },
  ] }));
  const rows = [...me.all(moves)];
  const acted = (id: string) => rows.find(row => row.ticket === id)!.$.made.act;
  const unsigned = new Set([acted(forged)]);
  rule.answer = wrote => wrote.old ? { state: "unproven", why: "old" } : wrote.act && unsigned.has(wrote.act) ? { state: "unproven", why: "unsigned" } : undefined;
  await world.run();
  const listed = (await world.finish(me.call(listMoves, { limit: 100 }))).out.rows;
  const personOf = (ticket: string) => {
    const row = listed.find(one => one.ticket === ticket);
    return row ? [row.person, row.agent] : ["missing", "missing"];
  };
  assert.deepEqual(personOf(signed), ["me", null]);
  assert.deepEqual(personOf(forged), [null, null]);
  assert.deepEqual(personOf(old), ["bob", null]);
  const stopped = (await world.finish(me.call(listFinds, { of: "stopped" }))).out;
  assert.deepEqual(stopped.files.map(issue => issue.ticket), [signed]);
});

test("a loose task links to its notes once per read and shares its revision across actions without building a schedule", { tags: ["lifecycle.health-check"] }, async t => {
  const { world, device, me } = await openFull();
  t.after(() => device.close());
  const { file } = (await world.finish(me.call(ensureFile, { path: "Plans/Launch.md" }))).out;
  await world.finish(me.call(createTask, { title: "Plan", files: [file], subtasks: [{ title: "Step" }] }));
  let read: References | undefined;
  const stop = me.items(reference, items => { read = items.find(item => item.module === "task")?.code; });
  await world.run();
  stop();
  assert.ok(read);
  let files = 0, revisions = 0, schedules = 0;
  const rows = [...me.all(tasks)].map(row => ({
    ...row,
    get files() { files++; return row.files; },
    get prerequisites() { schedules++; return row.prerequisites; },
    $: { ...row.$, get revision() { revisions++; return row.$.revision; } },
  }));
  const look = Object.create(me, { all: { value: (of: typeof tasks) => of === tasks ? rows : me.all(of) } }) as typeof me;
  const keys = [file];
  const archive = read(keys, look, "archive")[0]!;
  const remove = read(keys, look, "delete")[0]!;
  assert.equal(revisions, 0, "unopened entries need no revisions");
  assert.equal(archive.revisions[0], remove.revisions[0]);
  assert.equal(remove.revisions.length, 2);
  assert.deepEqual(remove.along?.map(title => title.en), ["Step"]);
  assert.deepEqual({ files, revisions, schedules }, { files: rows.length, revisions: 2, schedules: 0 });
  const changed = Object.create(look, { all: { value: () => [] } }) as typeof me;
  assert.equal(read(keys, changed, "delete").length, 0);
});

test("task deletion captures the original family and revisions without consulting the expired eye or reading unrelated leaf stamps", { tags: ["lifecycle.health-check"] }, async t => {
  const { world, device, me } = await openFull();
  t.after(() => device.close());
  const { file } = (await world.finish(me.call(ensureFile, { path: "Plans/Launch.md" }))).out;
  for (const title of ["First", "Second", "Archived"]) {
    await world.finish(me.call(createTask, { title, files: [file], subtasks: [{ title: title + " child" }] }));
  }
  let read: References | undefined;
  const stop = me.items(reference, items => { read = items.find(item => item.module === "task")?.code; });
  await world.run();
  stop();
  assert.ok(read);
  const checked = new Set<string>();
  const look = Object.create(me, { wrote: { value: (...args: Parameters<typeof me.wrote>) => {
    checked.add(args[1]);
    return me.wrote(...args);
  } } }) as typeof me;
  const children = [...me.all(tasks)].filter(row => row.parent);
  const first = children.find(row => row.title === "First child")!, second = children.find(row => row.title === "Second child")!;
  const archived = children.find(row => row.title === "Archived child")!;
  await world.finish(me.call(archiveTask, { tasks: [archived.key] }, { expect: archived.$.revision }));
  const { proxy, revoke } = Proxy.revocable(look, {});
  const rows = read([file], proxy, "delete");
  revoke();
  assert.equal(rows.length, 3);
  const firstRow = rows.find(row => row.title.en === "First")!, secondRow = rows.find(row => row.title.en === "Second")!;
  const deleted: string[] = [];
  const tx = Object.create(me, { do: { value: (_op: unknown, input: { tasks: string[] }) => deleted.push(...input.tasks) } }) as Tx;
  await world.finish(me.call(updateTask, { tasks: [first.key], set: { title: "Edited" } }, { expect: first.$.revision }));
  assert.throws(() => firstRow.take(tx, "delete"), { code: "changed" });
  assert.deepEqual(deleted, []);
  secondRow.take(tx, "delete");
  assert.deepEqual(deleted, [secondRow.id, second.key]);
  assert.deepEqual(firstRow.along?.map(one => one.en), ["First child"]);
  assert.ok(firstRow.revisions.includes(first.$.revision));
  assert.equal(rows.find(row => row.title.en === "Archived")!.along, undefined);
  assert.equal(checked.has(second.key), false);
});

async function checkTaskScale(t: TestContext, linked: number): Promise<number> {
  const paths = Array.from({ length: 500 }, (_, i) => `Gone/Note-${i}.md`);
  const { world, device, me } = await openFull({ seed: 108 });
  t.after(() => device.close());
  const keys: FileKey[] = [];
  for (const path of paths) {
    device.vault.seed(path, "# Original");
    keys.push((await world.finish(me.call(ensureFile, { path }))).out.file);
  }
  const task = (index: number) => ({
    title: `Task ${index}`,
    ...(index < linked ? { files: [keys[index % paths.length]!] } : {}),
  });
  for (let i = 0; i < 10_000; i += 100) {
    await world.finish(me.call(createTask, {
      ...task(i), subtasks: Array.from({ length: 99 }, (_, j) => task(i + j + 1)),
    }));
  }
  assert.equal([...me.all(tasks)].length, 10_000);
  for (const path of paths) device.vault.removeSilent(path);
  await world.finish(me.call(updateRegister, { deleted: paths }));
  await world.run();

  const before = { ...device.vault.counts };
  const elapsed: number[] = [];
  for (let pass = 0; pass < 4; pass++) {
    const start = performance.now();
    const page = (await world.finish(me.call(listFinds, { of: "loose" }))).out;
    elapsed.push(performance.now() - start);
    assert.equal(page.counts.find(c => c.of === "loose")?.count, linked);
    assert.equal(new Set(page.loose.map(row => row.id)).size, Math.min(linked, 200));
  }
  const best = Math.min(...elapsed.slice(1));
  t.diagnostic(`${linked} loose items, listFinds cold + warm ms: ${elapsed.map(ms => ms.toFixed(1)).join(", ")}`);
  assert.deepEqual(device.vault.counts, before);
  return best;
}

test("10,000 tasks on 500 missing notes: complete count, unique visible rows, no body reads, and ten thousand loose items cost little more than twenty-five",
  { tags: ["lifecycle.health-check"] }, async t => {
    const few = await checkTaskScale(t, 25), many = await checkTaskScale(t, 10_000);
    assert.ok(many < few * 10, `fastest warm check of 10,000 loose items ${many.toFixed(1)} ms against ${few.toFixed(1)} ms for 25`);
  });
