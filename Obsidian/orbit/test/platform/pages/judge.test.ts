import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { minimalChanges, type Origin, type PageNow } from "../../../src/platform/pages/index.ts";
import { MemoryPages } from "../../kit/pages/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const path = "Judge.md";
const orbit: Origin = { is: "orbit", by: { person: "ada" }, module: "docmodel" };

function open(raw: string) {
  const world = new World(1);
  const kit = new MemoryPages({ clock: new Device(world, []).clock, restMs: 100, composePollMs: 10 });
  kit.seed(path, raw);
  return { world, kit };
}

const put = (find: string, by: string) => (now: PageNow) => ({ write: now.raw.replace(find, by), then: (saved: boolean) => saved });
const never = () => new AbortController().signal;

describe("judge of the one door into notes", () => {
  it("never calls Orbit's words typed when a person types while the turn writes", async () => {
    const { world, kit } = open("one\n\ntwo\n");
    const pane = kit.openPane(path);
    kit.beforeProcess = () => { kit.beforeProcess = null; pane.type("!", pane.text.indexOf("two") + 3); };
    await kit.service.turn(path, orbit, put("one", "one ORBIT"), never());
    await world.run(world.now + 1000);
    const typed = kit.events.filter(e => e.origin.is === "typed");
    assert.deepEqual(typed.filter(e => !(e.before ?? "").includes("ORBIT") && e.after.includes("ORBIT")), []);
    for (let i = 1; i < kit.events.length; i++) assert.equal(kit.events[i]!.before, kit.events[i - 1]!.after, "chain " + i);
    assert.equal(kit.events.at(-1)?.after, pane.text);
  });

  it("keeps words typed while a turn that is cancelled was writing", async () => {
    const { world, kit } = open("one\n\ntwo\n");
    const pane = kit.openPane(path);
    const stop = new AbortController();
    kit.beforeProcess = () => { kit.beforeProcess = null; pane.type(" typed", pane.text.indexOf("two") + 3); stop.abort(); };
    assert.equal(await kit.service.turn(path, orbit, put("one", "one ORBIT"), stop.signal), null);
    await world.run(world.now + 1000);
    assert.ok(pane.text.includes("two typed"), JSON.stringify(pane.text));
  });

  it("does not leave its text in the editor and later call it typed when docmodel dispatched and the signal ended", async () => {
    const { world, kit } = open("one\n\ntwo\n");
    const pane = kit.openPane(path);
    const stop = new AbortController();
    kit.beforeProcess = () => { kit.beforeProcess = null; stop.abort(); };
    const out = await kit.service.turn(path, orbit, now => {
      const write = now.raw.replace("one", "one ORBIT");
      for (const p of now.panes) p.dispatch({ changes: minimalChanges(now.raw, write) });
      return { write, then: saved => saved };
    }, stop.signal);
    assert.equal(out, null);
    pane.type("!", pane.text.indexOf("two") + 3);
    await world.run(world.now + 1000);
    assert.deepEqual(kit.events.filter(e => e.origin.is === "typed" && e.after.includes("ORBIT") && !e.before?.includes("ORBIT")), []);
  });

  it("does not keep the write in the editor when the disk refused and the turn failed", async () => {
    const { world, kit } = open("one\n");
    const pane = kit.openPane(path);
    kit.fault = "write";
    await assert.rejects(kit.service.turn(path, orbit, put("one", "one ORBIT"), never()));
    await world.run(world.now + 1000);
    assert.equal(pane.text, "one\n");
  });

  it("keeps what Git brought when the note cannot be read for a moment under unsaved words", async () => {
    const { world, kit } = open("one\n\ntwo\n");
    const pane = kit.openPane(path);
    pane.type(" typed", pane.text.indexOf("two") + 3);
    kit.files.delete(path);
    await kit.engine.onExternalDiskChange(path);
    await kit.externalWrite(path, "one PULLED\n\ntwo\n");
    await kit.save(path);
    await world.run(world.now + 1000);
    assert.equal(kit.readRaw(path), "one PULLED\n\ntwo typed\n");
  });

  const records = (kit: MemoryPages) => [...kit.files].filter(([key]) => key.startsWith("device:private/conflicts/"))
    .map(([, record]) => JSON.parse(record) as { path: string; ours: string; theirs: string });

  it("keeps unsaved words on the disk when their note is deleted, and tells the person once", async () => {
    const { kit } = open("one\n\ntwo\n");
    const pane = kit.openPane(path);
    const other = kit.openPane(path, "second");
    pane.type(" typed", 3);
    kit.delete(path);
    await kit.closePane(pane);
    await kit.closePane(other);
    assert.deepEqual(records(kit).map(record => record.ours), ["one typed\n\ntwo\n"]);
    assert.deepEqual(kit.outlived, [path]);
    assert.equal(kit.readRaw(path), undefined);
    kit.seed(path, "another note\n");
    const next = kit.openPane(path);
    await kit.save(path);
    assert.equal(next.text, "another note\n");
    assert.equal(kit.readRaw(path), "another note\n");
  });

  it("keeps nothing and says nothing when a note without unsaved words is deleted", async () => {
    const { kit } = open("one\n");
    const pane = kit.openPane(path);
    pane.type(" typed", 3);
    await kit.save(path);
    kit.delete(path);
    await kit.closePane(pane);
    assert.deepEqual([records(kit), kit.outlived], [[], []]);
  });

  it("keeps the words of a closing note on the disk when it cannot be written, until a later save holds them", async () => {
    const { kit } = open("one\n");
    const pane = kit.openPane(path);
    pane.type(" typed", 3);
    kit.fault = "write";
    await assert.rejects(kit.closePane(pane), /EBUSY/);
    assert.deepEqual(records(kit).map(record => record.ours), ["one typed\n"]);
    kit.openPane(path);
    await kit.save(path);
    assert.equal(kit.readRaw(path), "one typed\n");
    assert.deepEqual(records(kit), []);
  });

  it("keeps both versions somewhere durable when the same line was typed and synced and the note is closed", async () => {
    const { world, kit } = open("one\n");
    const pane = kit.openPane(path);
    pane.replace(0, 3, "TYPED");
    await kit.externalWrite(path, "SYNCED\n");
    const saved = await kit.save(path);
    const closed = await kit.closePane(pane);
    await world.run(world.now + 5000);
    kit.dispose();
    const disk = [...kit.files.values()].join("");
    assert.ok(disk.includes("TYPED") && disk.includes("SYNCED"), JSON.stringify({ saved, closed, disk }));
  });
});
