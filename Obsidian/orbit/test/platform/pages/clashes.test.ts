import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import { deviceClashes, minimalChanges, bothVersions, joinPages, takeBack, type Origin, type PageNow } from "../../../src/platform/pages/index.ts";
import { Orbit, Refusal } from "../../../src/kernel/index.ts";
import { MemoryPages } from "../../kit/pages/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const path = "Notes/Plan.md";
const orbit: Origin = { is: "orbit", by: { person: "ada" }, module: "docmodel" };
const never = () => new AbortController().signal;
const put = (find: string, by: string) => (now: PageNow) => ({ write: now.raw.replace(find, by), then: (saved: boolean) => saved });

function open(t: TestContext, raw: string) {
  const world = new World(1), device = new Device(world, []);
  const kit = new MemoryPages({ clock: device.clock, restMs: 100, composePollMs: 10 });
  t.after(() => kit.dispose());
  kit.seed(path, raw);
  const records = () => [...kit.files].filter(([key]) => key.startsWith("device:private/conflicts/")).map(([, text]) => JSON.parse(text) as Record<string, unknown>);
  return { world, device, kit, pane: kit.openPane(path), records };
}

describe("a passage that changed here and elsewhere", () => {
  it("is saved as the person wrote it, with every line that joins, after the other version is kept; he hears of it once", async t => {
    const { kit, pane, records } = open(t, "one\n\ntwo\n\nthree\n");
    pane.type(" TYPED", 3);
    await kit.externalWrite(path, "one SYNCED\n\ntwo\n\nthree came\n");
    const onDisk: [number, string | undefined][] = [];
    kit.beforeProcess = () => { onDisk.push([records().length, kit.readRaw(path)]); };
    assert.equal(await kit.save(path), true);
    kit.beforeProcess = null;
    assert.deepEqual(onDisk, [0, 1].map(kept => [kept, "one SYNCED\n\ntwo\n\nthree came\n"]), "kept before the note is saved");
    const text = "one TYPED\n\ntwo\n\nthree came\n";
    assert.deepEqual([kit.readRaw(path), pane.text, pane.dirty], [text, text, false]);
    const [record] = records();
    const { id, at, ...rest } = record!;
    assert.match(String(id), /^[0-9a-f-]{36}$/);
    assert.equal(typeof at, "number");
    assert.deepEqual(rest, {
      schema: 1, path, kind: "text", line: 0, from: 0, to: 10, quote: "one TYPED\n", prefix: "", suffix: "\ntwo\n\nthree came\n",
      base: "one\n", ours: "one TYPED\n", theirs: "one SYNCED\n", oursLogin: "", theirsLogin: "", copyPath: "",
    });

    for (const letter of " and on") {
      pane.type(letter, pane.text.indexOf("\n"));
      assert.equal(await kit.save(path), true);
    }
    assert.equal(records().length, 1, "typing on makes no second record");
    await kit.externalWrite(path, kit.readRaw(path)!.replace("two", "two again"));
    pane.type("!", pane.text.length - 1);
    assert.equal(await kit.save(path), true);
    assert.deepEqual([records().length, kit.told], [1, [{ path, others: ["one SYNCED\n"] }]]);
  });

  for (const [what, base, mine, theirs, other] of [
    ["the status in the properties", "---\nstatus: draft\ntitle: A\n---\nText\n", ["draft", "ready"], ["draft", "stopped"], "status: stopped\n"],
    ["a paragraph that went elsewhere while it grew here", "one\n\ntwo\n\nthree\n", ["two", "two and more"], ["two\n\n", ""], ""],
    ["a paragraph that went here while it grew elsewhere", "one\n\ntwo\n\nthree\n", ["two\n\n", ""], ["two", "two and more"], "two and more\n"],
  ] as const) {
    it("ends in the file, too: " + what, async t => {
      const { kit, pane, records } = open(t, base);
      const at = base.indexOf(mine[0]);
      pane.replace(at, at + mine[0].length, mine[1]);
      const typed = pane.text;
      await kit.externalWrite(path, base.replace(theirs[0], theirs[1]));
      assert.equal(await kit.closePane(pane), true);
      assert.equal(kit.readRaw(path), typed);
      assert.equal(records().length, 1);
      assert.ok(String(records()[0]!["theirs"]).startsWith(other), JSON.stringify(records()));
    });
  }

  it("keeps unsaved text after a failed clash load and saves both versions on retry", async t => {
    const { kit, pane, records } = open(t, "one\n");
    pane.type(" TYPED", 3);
    await kit.externalWrite(path, "one SYNCED\n");
    kit.fault = "device";
    await assert.rejects(kit.save(path), /storage of this device is not open/);
    assert.deepEqual([pane.text, pane.dirty, kit.readRaw(path), records()], ["one TYPED\n", true, "one SYNCED\n", []]);
    kit.fault = "";
    assert.equal(await kit.save(path), true);
    assert.deepEqual([pane.dirty, kit.readRaw(path)], [false, "one TYPED\n"]);
    assert.deepEqual(records().map(({ ours, theirs }) => [ours, theirs]), [["one TYPED\n", "one SYNCED\n"]]);
  });

  it("is written down once, however often the note can't be saved", async t => {
    const { kit, pane, records } = open(t, "one\n");
    pane.type(" TYPED", 3);
    await kit.externalWrite(path, "one SYNCED\n");
    for (let i = 0; i < 3; i++) {
      kit.fault = "write";
      await assert.rejects(kit.save(path), /EBUSY/);
      pane.type("x", pane.text.length - 1);
    }
    assert.equal(kit.told.length, 0);
    assert.equal(await kit.save(path), true);
    assert.deepEqual([records().length, kit.told.length, kit.readRaw(path)], [1, 1, "one TYPEDxxx\n"]);
  });

  it("leaves no record when it ends before the note is saved", async t => {
    const { kit, pane, records } = open(t, "one\n");
    pane.type(" TYPED", 3);
    await kit.externalWrite(path, "one SYNCED\n");
    kit.beforeProcess = () => {
      if (!records().length) return;
      kit.beforeProcess = null;
      kit.files.set(path, "one\n");
    };
    assert.equal(await kit.save(path), true);
    assert.deepEqual([kit.readRaw(path), records(), kit.told], ["one TYPED\n", [], []]);
  });

  it("can be read in both versions by the person and by an agent", async t => {
    const { kit, pane, device, world } = open(t, "one\n");
    const running = await world.finish(Orbit.open(device.host(), kit.modules, kit.setup({ person: "ada" })));
    pane.type(" TYPED", 3);
    await kit.externalWrite(path, "one SYNCED\n");
    await kit.save(path);
    const read = async (path: string) => (await world.finish(Promise.resolve(running.me.call(bothVersions, { path })))).out.versions;
    assert.deepEqual((await read(path)).map(({ before, yours, other }) => [before, yours, other]), [["one\n", "one TYPED\n", "one SYNCED\n"]]);
    assert.deepEqual(await read("Other.md"), []);
    assert.equal(running.offered({ person: "ada" }, "agent").some(({ id }) => id === bothVersions.id), true);
    const agentRead = (await world.finish(Promise.resolve(running.as({ person: "ada", agent: { id: "helper" } }, "agent").call(bothVersions, { path })))).out.versions;
    assert.deepEqual(agentRead.map(({ before, yours, other }) => [before, yours, other]), [["one\n", "one TYPED\n", "one SYNCED\n"]]);
    await world.finish(running.close());
  });

  it("is refused to a turn, which leaves note and records alone", async t => {
    const { kit, pane, records } = open(t, "one\n");
    pane.type(" TYPED", 3);
    await kit.externalWrite(path, "one SYNCED\n");
    assert.equal(await kit.service.turn(path, orbit, put("one", "ORBIT"), never()), null);
    assert.deepEqual([kit.readRaw(path), pane.text, records()], ["one SYNCED\n", "one TYPED\n", []]);
  });

  it("names the place of every clash in the joined text", () => {
    const joined = joinPages(path, "---\ns: 1\n---\na\n\nb\n", "---\ns: 2\n---\nnew\n\na1\n\nb1\n", "---\ns: 3\n---\na2\n\nb2\n");
    assert.equal(joined.clean, false);
    for (const { from, to, ours } of joined.clashes) assert.equal(joined.text.slice(from, to), ours);
    assert.deepEqual(joined.clashes.map(({ kind, theirs }) => [kind, theirs]), [["frontmatter", "s: 3\n"], ["text", "a2\n"], ["text", "b2\n"]]);
  });
});

describe("one way out of a turn", () => {
  it("takes back what docmodel dispatched when its work throws, and keeps what was typed", async t => {
    const { kit, pane, world } = open(t, "one\n\ntwo\n");
    pane.type(" typed", pane.text.indexOf("two") + 3);
    await assert.rejects(kit.service.turn(path, orbit, now => {
      for (const one of now.panes) one.dispatch({ changes: minimalChanges(now.raw, now.raw.replace("one", "one ORBIT")) });
      throw new Error("work failed");
    }, never()), /work failed/);
    await world.run(world.now + 1000);
    assert.equal(pane.text, "one\n\ntwo typed\n");
    assert.deepEqual(kit.events.map(({ origin, after }) => [origin.is, after]), [["typed", "one\n\ntwo typed\n"]]);
  });

  it("tells Orbit's words as Orbit's and never as saved when the write failed after somebody typed into them", async t => {
    const { kit, pane, world } = open(t, "one\n");
    kit.fault = "write";
    kit.beforeProcess = () => { kit.beforeProcess = null; pane.type("!", 6); };
    await assert.rejects(kit.service.turn(path, orbit, put("one", "one ORBIT"), never()), /EBUSY/);
    await world.run(world.now + 1000);
    assert.equal(pane.text, "one!\n");
    assert.deepEqual(kit.events.map(({ origin, before, after, saved }) => [origin.is, before, after, saved]), [
      ["orbit", "one\n", "one ORBIT\n", false],
      ["typed", "one ORBIT\n", "one OR!BIT\n", false],
      ["orbit", "one OR!BIT\n", "one!\n", false],
    ]);
  });

  it("puts a page back that a full disk cut off while the turn wrote", async t => {
    const { kit, pane } = open(t, "one two three four\n");
    kit.fault = "cut";
    await assert.rejects(kit.service.turn(path, orbit, put("four", "four ORBIT"), never()), /ENOSPC/);
    assert.deepEqual([kit.readRaw(path), pane.text], ["one two three four\n", "one two three four\n"]);
  });

  it("tells a change under the name that the note has by then", async t => {
    const { kit, pane, world } = open(t, "one\n");
    kit.beforeProcess = () => { kit.beforeProcess = null; kit.rename(path, "Notes/New.md"); };
    assert.equal(await kit.service.turn(path, orbit, put("one", "one ORBIT"), never()), true);
    await world.run(world.now + 1000);
    assert.deepEqual([kit.readRaw("Notes/New.md"), pane.text], ["one ORBIT\n", "one ORBIT\n"]);
    assert.deepEqual(kit.events.map(({ path, origin, saved }) => [path, origin.is, saved]), [["Notes/New.md", "orbit", true]]);
  });

  it("maps its way back over what came after", () => {
    assert.equal(takeBack("a b c", "a X c", "a X c d"), "a b c d");
    assert.equal(takeBack("a", "a XY", "a XzY"), "az");
    assert.equal(takeBack("a\nb\n", "b\n", "b typed\n"), "a\nb typed\n");
  });
});

describe("a file with a byte order mark and Windows line endings", () => {
  const raw = "\uFEFF# Mixed\r\n\r\none\r\n\r\ntwo\r\n";

  it("is written while closed, and keeps both", async t => {
    const { kit, pane } = open(t, raw);
    await kit.closePane(pane);
    assert.equal(await kit.service.turn(path, orbit, put("one", "one ORBIT"), never()), true);
    assert.equal(kit.readRaw(path), raw.replace("one", "one ORBIT"));
  });

  it("is written while open, with the unsaved words", async t => {
    const { kit, pane } = open(t, raw);
    pane.type(" typed", pane.text.indexOf("two") + 3);
    assert.equal(await kit.service.turn(path, orbit, put("one", "one ORBIT"), never()), true);
    assert.equal(kit.readRaw(path), raw.replace("one", "one ORBIT").replace("two", "two typed"));
    assert.deepEqual([pane.dirty, kit.engine.diskBase(path)], [false, raw.slice(1).replace("one", "one ORBIT").replace("two", "two typed")]);
  });

  it("keeps both when a clash is saved, and the record holds neither", async t => {
    const { kit, pane, records } = open(t, raw);
    pane.type(" typed", pane.text.indexOf("one") + 3);
    await kit.externalWrite(path, raw.replace("one", "one SYNCED"));
    assert.equal(await kit.save(path), true);
    assert.equal(kit.readRaw(path), raw.replace("one", "one typed"));
    assert.deepEqual(records().map(({ ours, theirs }) => [ours, theirs]), [["one typed\n", "one SYNCED\n"]]);
  });

  it("gets the mark back after a full disk cut the write off", async t => {
    const { kit } = open(t, raw);
    kit.fault = "cut";
    await assert.rejects(kit.service.turn(path, orbit, put("one", "one ORBIT"), never()), /ENOSPC/);
    assert.equal(kit.readRaw(path), raw);
  });
});

describe("what is open and what is gone", () => {
  it("counts words in a card that shows one section, and what came to the file meanwhile stays", async t => {
    const { kit, pane } = open(t, "# A\n\none\n\n# B\n\ntwo\n");
    await kit.closePane(pane);
    const card = kit.openSection(path);
    card.type("two", "two typed");
    await kit.externalWrite(path, "# A\n\none synced\n\n# B\n\ntwo\n");
    assert.equal(await kit.service.turn(path, orbit, put("# A", "# A ORBIT"), never()), true);
    assert.equal(kit.readRaw(path), "# A ORBIT\n\none synced\n\n# B\n\ntwo typed\n");
    assert.equal(card.lastSavedData, card.data);
  });

  it("does not call a note gone whose file can't be read, neither for a turn nor for a save", async t => {
    const { kit, pane } = open(t, "one\n\ntwo\n");
    pane.type(" typed", pane.text.indexOf("two") + 3);
    kit.fault = "read";
    await assert.rejects(kit.externalWrite(path, "one PULLED\n\ntwo\n"), /EBUSY/);
    kit.fault = "read";
    await assert.rejects(kit.service.turn(path, orbit, put("one", "ORBIT"), never()), /EBUSY/);
    assert.equal(kit.engine.diskBase(path), "one\n\ntwo\n");
    assert.equal(await kit.save(path), true);
    assert.equal(kit.readRaw(path), "one PULLED\n\ntwo typed\n");
  });

  it("never calls typed what came while nobody could read it", async t => {
    const { kit, pane, world } = open(t, "one\n");
    await kit.closePane(pane);
    kit.fault = "read";
    await assert.rejects(kit.externalWrite(path, "one SYNCED\n"), /EBUSY/);
    const again = kit.openPane(path);
    again.type("!", again.text.length - 1);
    await world.run(world.now + 1000);
    assert.deepEqual(kit.events.map(({ origin, before, after }) => [origin.is, before, after]), [
      ["other", null, "one SYNCED!\n"],
    ]);
  });

  it("retries a clash load after unavailable storage and a rejected read, sharing each attempt", async () => {
    let reads = 0;
    const local = {
      async keys() { return ["private/conflicts/saved.json"]; },
      async read() {
        if (++reads === 1) throw new Error("read interrupted");
        return new Map([["private/conflicts/saved.json", "saved"]]);
      },
      async write() {},
    };
    let ready = false;
    const store = deviceClashes(() => ready ? local : undefined);
    await assert.rejects(store.all(), /storage of this device is not open/);
    ready = true;
    await Promise.all([store.all(), store.all()].map(load => assert.rejects(load, /read interrupted/)));
    assert.deepEqual(await Promise.all([store.all(), store.all()]), [["saved"], ["saved"]]);
    assert.equal(reads, 2);
  });

  it("keeps clash records with the active profile when pages survive a restart", async () => {
    const device = () => ({
      async keys() { return []; },
      async read() { return new Map(); },
      async write() {},
    });
    let local = device();
    const store = deviceClashes(() => local);
    await store.write("private", "only on the first profile");
    assert.deepEqual(await store.all(), ["only on the first profile"]);
    local = device();
    assert.deepEqual(await store.all(), []);
  });

  it("reports full storage without losing the prior clash or leaving a ghost entry", async () => {
    const key = "private/conflicts/saved.json", original = JSON.stringify({ path });
    const local = {
      async read() { return new Map([[key, original]]); },
      async keys() { return [key]; },
      async write() { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); },
    };
    const store = deviceClashes(() => local);
    for (const id of ["new", "saved"]) {
      await assert.rejects(store.write(id, "replacement"), (error: unknown) => error instanceof Refusal && error.code === "full");
      assert.deepEqual(await store.all(), [original]);
    }
    await assert.rejects(store.move(path, "other.md"), /quota/);
    assert.deepEqual(await store.all(), [original]);
  });

  it("clears the pre-landing crash draft when undoing after a clean carrier merge returns the pane to disk", async t => {
    const { kit, pane, records } = open(t, "para1\n\npara2\n");
    pane.type(" ada", 5);
    const ok = await kit.engine.note(
      path,
      bytes => bytes !== null && new TextDecoder().decode(bytes) === "para1\n\npara2\n",
      new TextEncoder().encode("para1\n\npara2 ben\n"),
      {
        guard: { async beforeWrite() {} },
        async install() { kit.seed(path, "para1\n\npara2 ben\n"); },
      },
    );
    assert.equal(ok, true);
    assert.equal(pane.text, "para1 ada\n\npara2 ben\n");
    pane.undo();
    assert.equal(pane.text, "para1\n\npara2 ben\n");
    assert.deepEqual(records(), []);
  });
});
