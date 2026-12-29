import assert from "node:assert/strict";
import test from "node:test";
import { ensureFile } from "../../../src/contracts/document.ts";
import { archiveNote, deleteNote, impact, lifecycleModule, moves, outcomes, result } from "../../../src/contracts/lifecycle.ts";
import { createTask, tasks } from "../../../src/contracts/task.ts";
import { undo } from "../../../src/kernel/index.ts";
import { show } from "../../../src/modules/lifecycle/dialog.ts";
import { domHost } from "../../ui/dom-host.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";
import { only, taskModules } from "../task/fixture.ts";

const path = "Plans/Launch.md", to = "Archive/" + path;
const lifecycle = { of: lifecycleModule, load: () => import("../../../src/modules/lifecycle/index.ts") };

async function start() {
  const world = new World(29);
  const device = new VaultDevice(world, [...taskModules, lifecycle]);
  const { vault } = device;
  vault.seed(path, "![[map.png]]");
  vault.seed("map.png", "image");
  const { me } = await device.open();
  const { out: { file } } = await world.finish(me.call(ensureFile, { path }));
  const add = async (title: string) => (await world.finish(me.call(createTask, { title, files: [file] }))).out.tasks[0]!;
  const task = await add("Pack");
  const preview = async (action: "archive" | "delete") => (await world.finish(me.call(impact, { path, action }))).out;
  return { world, device, vault, me, task, add, preview };
}

test("the archive preview puts the original and destination paths in separate rows before the linked choices", { tags: ["lifecycle.preview-impact"] }, async t => {
  const { world, device } = await start(), dom = domHost(), end = new AbortController();
  t.after(async () => { end.abort(); dom.dispose(); await device.close(); });
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  const screen = { el, input: { path }, signal: end.signal, host: dom.host, title() {}, close: () => end.abort(), pressed: () => device.orbit.press() };
  await world.finish(show("archive", screen, device.orbit.stay(device.orbit.me, end.signal)));
  dom.flushFrames();
  const rows = [...el.querySelectorAll(".orbit-property-list-line")];
  assert.deepEqual(rows.map(row => row.textContent), ["Selection" + path, "Move to" + to]);
  assert.ok(el.querySelector("[data-fold=along]"), "related content still has its own controls");
});

test("the linked fold opens and its select-all choice follows and sets every offered item", { tags: ["lifecycle.preview-impact"] }, async t => {
  const { world, device, add } = await start(), dom = domHost(), end = new AbortController();
  t.after(async () => { end.abort(); dom.dispose(); await device.close(); });
  await add("Print the maps");
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  const screen = { el, input: { path }, signal: end.signal, host: dom.host, title() {}, close: () => end.abort(), pressed: () => device.orbit.press() };
  await world.finish(show("archive", screen, device.orbit.stay(device.orbit.me, end.signal)));
  dom.flushFrames();
  el.querySelector<HTMLButtonElement>('button[data-fold="along"]')!.click();
  await world.run();
  dom.flushFrames();
  assert.deepEqual(dom.errors.map(error => String(error instanceof Error ? error.stack : error)), []);
  assert.equal(el.querySelector(".orbit-broken"), null);
  const alongBody = el.querySelector('[role="region"]')!, text = alongBody?.textContent ?? "";
  assert.ok(text.includes("Pack") && text.includes("Print the maps"), text);
  const inputs = [...alongBody.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  assert.ok(inputs.length >= 3, "select-all plus at least the two tasks");
  assert.ok(inputs.every(input => input.checked));

  inputs[1]!.click();
  await world.run();
  dom.flushFrames();
  assert.equal(inputs[0]!.checked, false);
  assert.equal(inputs[0]!.getAttribute("aria-checked"), "mixed");

  inputs[0]!.click();
  await world.run();
  dom.flushFrames();
  assert.ok(inputs.every(input => input.checked), "select-all from mixed checks every offered item");

  inputs[0]!.click();
  await world.run();
  dom.flushFrames();
  assert.ok(inputs.every(input => !input.checked), "select-all from all checked clears every offered item");
  assert.deepEqual(dom.errors, []);
});

test("an unregistered note gets a key on approval and an absent task module stays unknown", { tags: ["lifecycle.archive", "lifecycle.reference-registry"] }, async () => {
  const world = new World(2), device = new VaultDevice(world, [lifecycle]);
  device.vault.seed(path, "New note");
  device.vault.seed(to, "Already archived");
  const { me } = await device.open();
  const register = await device.register();
  const { out: { stamp, unknown, roots } } = await world.finish(me.call(impact, { path, action: "archive" }));
  assert.ok(unknown.includes("task"));
  assert.equal(register.keyOf(path, me), undefined);
  const { destination } = roots[0]!;
  assert.match(destination, /^Archive\/Plans\/Launch \(archived \d{4}-\d\d-\d\d\)\.md$/);
  const { out, act } = await world.finish(me.call(archiveNote, { path, stamp }));
  await world.run();
  assert.deepEqual((await world.finish(me.call(result, { ticket: out.tickets[0]! }))).out, { state: "applied", destination, act });
  assert.ok(register.keyOf(destination, me));
  assert.equal(await device.vault.service.read(to), "Already archived");
  await device.close();
});

test("only the tasks shown go with their note; keeping one leaves it alone and absent providers are named", { tags: ["lifecycle.preview-impact", "lifecycle.reference-registry", "lifecycle.archive", "task.follows-page"] }, async () => {
  const { world, device, vault, me, task, add, preview } = await start();
  const other = await add("Leave this one");
  const { records, unknown, stamp, expect, roots: [root] } = await preview("archive");
  assert.equal(root!.destination, to);
  assert.deepEqual(records.map(row => row.id).sort(), [task, other].sort());
  assert.ok(unknown.includes("decision") && unknown.includes("comment"));
  assert.equal([...me.all(moves)].length, 0);
  const archive = () => world.finish(me.call(archiveNote, { path, stamp, keep: [other] }, { expect, key: "send-once" }));
  const first = await archive();
  await world.run();
  assert.equal((await archive()).act, first.act);
  assert.equal([...me.all(moves)].length, 1);
  assert.equal(me.get(tasks, task)?.archived, true);
  assert.equal(me.get(tasks, task)?.$.last.act, first.act);
  assert.equal(me.get(tasks, other)?.archived, false);
  assert.ok(vault.service.get(to) && !vault.service.get(path));
  await device.close();
});

test("a checklist goes with its note but a task used by two notes stays", { tags: ["task.follows-page", "lifecycle.reference-registry"] }, async () => {
  const { world, device, vault, me, preview } = await start();
  vault.seed("Other.md", "# Also here");
  const { out: { file } } = await world.finish(me.call(ensureFile, { path }));
  const other = await world.finish(me.call(ensureFile, { path: "Other.md" }));
  const line = await world.finish(me.call(createTask, { title: "Print", home: { file, as: "line", at: "1", words: "Print" } }));
  const shared = await world.finish(me.call(createTask, { title: "Shared", files: [file, other.out.file] }));
  const { stamp, expect, records } = await preview("delete");
  assert.equal(records.find(entry => entry.id === shared.out.tasks[0])?.stays?.en, "Another note uses it too.");
  await world.finish(me.call(deleteNote, { path, stamp }, { expect }));
  await world.run();
  assert.equal(me.fate(tasks, line.out.tasks[0]!), "deleted");
  assert.equal(me.fate(tasks, shared.out.tasks[0]!), "here");
  await device.close();
});

test("a replacement with the same size and time or a task not shown in the dialog stops deletion", { tags: ["lifecycle.delete"] }, async () => {
  const { world, device, vault, me, task, add, preview } = await start();
  const { stamp, expect } = await preview("delete");
  const remove = () => world.finish(me.call(deleteNote, { path, stamp }, { expect }));
  const time = vault.service.get(path)!.changed;
  vault.seed(path, "![[dog.png]]", time);
  await assert.rejects(remove(), only("outdated"));
  vault.seed(path, "![[map.png]]", time);
  await add("New");
  await assert.rejects(remove(), only("outdated"));
  assert.ok(vault.service.get(path) && me.get(tasks, task));
  await device.close();
});

test("an agent needs the person's agreement and deleting uses Obsidian's trash once", { tags: ["lifecycle.delete", "lifecycle.crash-safe"] }, async () => {
  const { world, device, vault, task, me, preview } = await start();
  const { stamp, expect } = await preview("delete");
  const agent = device.orbit.as({ person: me.by.person, agent: { id: "alphaino" } }, "agent");
  const input = { path, stamp }, options = { expect, key: "delete-once" };
  const { plan } = await world.finish(agent.call(deleteNote, input, { ...options, dry: true }));
  await assert.rejects(world.finish(agent.call(deleteNote, input, options)), only("ask-first"));
  assert.ok(vault.service.get(path) && me.get(tasks, task));
  const trash = vault.service.trash;
  let calls = 0;
  vault.service.trash = async name => { calls++; await trash(name); };
  await world.finish(agent.call(deleteNote, input, { ...options, plan: plan!.seal, press: device.orbit.press(plan!.seal) }));
  await world.run();
  assert.equal(calls, 1);
  assert.equal(me.fate(tasks, task), "deleted");
  assert.ok(!vault.service.get(path));
  await device.close();
});

test("an archive collision after consent uses the next free destination and records the actual path", { tags: ["lifecycle.crash-safe", "lifecycle.archive"] }, async () => {
  const { world, device, vault, task, me, preview } = await start();
  const { stamp, expect } = await preview("archive");
  const move = vault.service.move;
  vault.service.move = async (from, target) => {
    if (target === to) vault.seed(to, "rival");
    return move(from, target);
  };
  const { out: { tickets: [ticket] } } = await world.finish(me.call(archiveNote, { path, stamp }, { expect }));
  await world.run();
  assert.equal(await vault.service.read(to), "rival");
  const actual = me.get(outcomes, ticket!)!.destination;
  assert.match(actual, /^Archive\/Plans\/Launch \(archived \d{4}-\d\d-\d\d\)\.md$/);
  assert.equal(await vault.service.read(actual), "![[map.png]]");
  assert.equal(me.get(outcomes, ticket!)?.destination, actual);
  assert.equal(me.get(outcomes, ticket!)?.state, "applied");
  assert.equal(me.get(tasks, task)?.archived, true);
  await device.close();
});

for (const byAgent of [false, true]) test(`after ${byAgent ? "agent" : "human"} consent a replacement stays and only a person takes the approved edits back`, { tags: ["lifecycle.crash-safe", "lifecycle.delete"] }, async () => {
  const { world, device, vault, task, me, preview } = await start();
  const { stamp, expect } = await preview("delete");
  const actor = byAgent ? device.orbit.as({ person: me.by.person, agent: { id: "alphaino" } }, "agent") : me;
  const options = { expect, key: "confirmed" };
  const { plan } = await world.finish(actor.call(deleteNote, { path, stamp }, { ...options, dry: true }));
  const read = vault.service.read;
  let reads = 0;
  vault.service.read = async name => {
    if (++reads === 2) vault.seed(path, "![[dog.png]]", vault.service.get(path)!.changed);
    return read(name);
  };
  const { out: { tickets: [ticket] } } = await world.finish(actor.call(deleteNote, { path, stamp }, { ...options, plan: plan!.seal, press: device.orbit.press(plan!.seal) }));
  await world.run();
  assert.equal(await read(path), "![[dog.png]]");
  const row = me.get(moves, ticket!)!;
  assert.equal(me.get(outcomes, ticket!)?.state, "changed");
  assert.equal(me.fate(tasks, task), "deleted");
  await world.finish(me.call(undo, { act: row.$.made.act }, { press: device.orbit.press() }));
  assert.equal(me.fate(tasks, task), "here");
  device.cut("killed");
  const after = await device.open();
  await world.finish(after.part("task").start());
  await world.run();
  assert.equal(await read(path), "![[dog.png]]");
  assert.equal(after.me.fate(tasks, task), "here");
  await device.close();
});

for (const locked of [1, Infinity]) test(`a file held for ${locked} attempts retries without losing its approved edits`, { tags: ["lifecycle.crash-safe"] }, async () => {
  const { world, device, vault, task, me, preview } = await start();
  const { stamp, expect } = await preview("delete");
  const trash = vault.service.trash;
  let calls = 0;
  vault.service.trash = async name => {
    if (++calls <= locked) throw new Error("file in use");
    return trash(name);
  };
  const { out: { tickets: [ticket] } } = await world.finish(me.call(deleteNote, { path, stamp }, { expect }));
  await world.run();
  assert.ok(calls >= 2);
  assert.equal(me.get(outcomes, ticket!)?.state, locked === 1 ? "applied" : "blocked");
  assert.equal(!!vault.service.get(path), locked !== 1);
  assert.equal(me.fate(tasks, task), "deleted");
  await device.close();
});

for (const action of ["archive", "delete"] as const) for (const cut of ["killed", "power"] as const)
  test(`after ${cut} at every disk boundary, ${action} takes both note and task or neither`, { tags: ["lifecycle.crash-safe"] }, async t => {
    for (let at = 0; at < 70; at++) {
      const { world, device, vault, task, me, preview } = await start();
      const { stamp, expect } = await preview(action);
      await world.run();
      device.fuse.left = at;
      let saved = false;
      void me.call(action === "archive" ? archiveNote : deleteNote, { path, stamp }, { expect, key: "first" }).then(() => { saved = true; });
      await world.run();
      const done = saved && !device.fuse.dead;
      device.cut(cut);
      const after = await device.open();
      await world.finish(after.part("task").start());
      await world.run();
      const gone = !vault.service.get(path);
      assert.equal(action === "archive" ? after.me.get(tasks, task)?.archived : after.me.fate(tasks, task) === "deleted", gone, `cut ${at}`);
      if (saved) assert.ok(gone, `cut ${at}`);
      if (action === "archive") assert.equal(!!vault.service.get(to), gone);
      await device.close();
      if (done) { t.diagnostic(`checked ${at + 1} boundaries`); return; }
    }
    assert.fail("the action never finished");
  });

test("lifecycle dialog disposes its stay.answer subscription once a ticket settles", { tags: ["lifecycle.archive"] }, async t => {
  const { world, device, vault } = await start(), dom = domHost(), end = new AbortController();
  t.after(async () => { end.abort(); dom.dispose(); await device.close(); });
  vault.service.move = async () => { throw new Error("locked"); };
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  const baseStay = device.orbit.stay(device.orbit.me, end.signal);
  let activeAnswers = 0;
  let totalAnswers = 0;
  const trackedStay: typeof baseStay = {
    ...baseStay,
    answer(op, input, showFn, failed) {
      totalAnswers++;
      activeAnswers++;
      let stopped = false;
      const stop = baseStay.answer(op, input, showFn, failed);
      return () => {
        if (!stopped) {
          stopped = true;
          activeAnswers--;
        }
        stop();
      };
    },
  };
  const screen = { el, input: { path }, signal: end.signal, host: dom.host, title() {}, close: () => end.abort(), pressed: () => device.orbit.press() };
  await world.finish(show("archive", screen, trackedStay));
  dom.flushFrames();
  const buttons = [...el.querySelectorAll("button")];
  const archiveBtn = buttons.find(b => b.textContent?.trim() === "Archive");
  assert.ok(archiveBtn);
  archiveBtn.click();
  await world.run();
  dom.flushFrames();
  assert.ok(totalAnswers >= 1);
  assert.equal(activeAnswers, 0);
});
