import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { FromIndex, Wanted } from "../../../src/shared/search/types.ts";
import { Meaning } from "../../../src/workers/index/meaning.ts";
import { sheetOf } from "../../../src/workers/index/note.ts";
import { meaningOf } from "../../kit/model-server.ts";
import { VectorDisk } from "../../kit/vectors.ts";

const tags = { tags: ["search.meaning"] };
const vectorOf = (words: string) => { const all = meaningOf(words), most = Math.max(...all); return Int8Array.from(all, value => Math.round(value / most * 127)); };
const by = (fingerprint: string) => ({ do: "meaning", home: "home", by: { fingerprint, most: 400 } }) as const;

/** The part of the worker that knows vectors, with notes that a test writes and a disk that outlives it. */
function open(disk = new VectorDisk(), notes = new Map<string, string>()) {
  const asked: (readonly Wanted[])[] = [], told: Exclude<FromIndex, { is: "passages" }>[] = [];
  const meaning = new Meaning({
    store: disk.store(), now: () => 0, wake: () => undefined, whose: path => ({ path, revision: 1 }),
    read: path => { const text = notes.get(path); return text === undefined ? undefined : { title: "Log", sheet: sheetOf(path, text, () => null) }; },
    send: message => { if (message.is === "passages") asked.push(message.passages); else told.push(message); },
  });
  const settle = async () => { for (let turn = 0; turn < 30; turn++) { meaning.step(1); await new Promise(setImmediate); } };
  const write = (path: string, text: string) => { notes.set(path, text); meaning.offer(path, "notes", true); };
  const remove = (path: string) => { notes.delete(path); meaning.drop(path); };
  const lacking = async (most = 64) => { asked.length = 0; meaning.ask({ do: "lacking", most, characters: 48_000 }); await settle(); return asked.flat(); };
  const make = (wanted: readonly Wanted[]) => meaning.made({ do: "vectors", made: wanted.map(({ digest, words }) => [digest, vectorOf(words)] as const), refused: [] });
  const fill = async () => { for (let wanted = await lacking(); wanted.length; wanted = await lacking()) make(wanted); await settle(); };
  const near = (words: string, fits: (id: string) => boolean = () => true) => { const scan = meaning.near(vectorOf(words), fits); let step = scan.next(); while (!step.done) step = scan.next(); return step.value; };
  return { asked, disk, fill, lacking, make, meaning, near, notes, remove, settle, told, write };
}

test("the same words in two notes are asked for once, count for both, and stay while one of them has them", tags, async () => {
  const it = open(), text = "Whales rest.";
  it.meaning.switch(by("one"), []);
  for (const path of ["A", "B"]) it.write(path, text);
  const wanted = await it.lacking();
  deepStrictEqual(wanted.map(({ words }) => words), ["Log\nWhales rest."]);
  it.make(wanted);
  await it.settle();
  deepStrictEqual([it.meaning.ready, it.disk.size("notes"), [...it.near("whales").keys()]], [2, 1, ["A", "B"]]);
  it.remove("A");
  deepStrictEqual([it.meaning.ready, [...it.near("whales").keys()]], [1, ["B"]]);
  it.write("A", text);
  deepStrictEqual([await it.lacking(), it.meaning.ready], [[], 2]);
});

test("a vector that arrives after its words have changed belongs to nobody and isn't kept", tags, async () => {
  const it = open();
  it.meaning.switch(by("one"), []);
  it.write("A", "Whales rest.");
  const wanted = await it.lacking();
  strictEqual(wanted.length, 1);
  it.write("A", "Bread and a storm.");
  await it.settle();
  it.make(wanted);
  await it.settle();
  deepStrictEqual([it.disk.size("notes"), it.meaning.ready, it.near("whales rest").size], [0, 0, 0]);
  await it.fill();
  deepStrictEqual([it.disk.size("notes"), it.meaning.ready, [...it.near("bread").keys()]], [1, 1, ["A"]]);
});

test("what the disk answers after a switch is nobody's any more, and vectors of another model never meet", tags, async () => {
  const it = open(), slow = Promise.withResolvers<void>();
  it.meaning.switch(by("one"), []);
  it.write("A", "Whales rest.");
  await it.fill();
  it.disk.waits = slow.promise;
  it.write("B", "A storm.");
  await it.settle();
  it.meaning.switch(by("two"), it.notes.keys());
  slow.resolve();
  await it.settle();
  deepStrictEqual([it.meaning.ready, it.disk.size("notes"), it.disk.homes.get("home")!.fingerprint], [0, 0, "two"]);
  deepStrictEqual((await it.lacking()).map(({ of }) => of), [{ path: "A", revision: 1 }, { path: "B", revision: 1 }]);
  it.meaning.switch({ do: "meaning", home: "home", by: null, forget: true }, []);
  await it.settle();
  deepStrictEqual([it.disk.homes.size, it.meaning.isOn, it.near("whales").size], [0, false, 0]);
});

test("only what may be found is near, and the nearest comes with the place that is meant", tags, async () => {
  const it = open(), text = "# Food\n\nThey eat krill.\n\n# Night\n\nWhales rest.";
  it.meaning.switch(by("one"), []);
  it.write("Sea", text);
  it.write("Sky", "A storm.");
  it.write("Den", "Whales nap.");
  await it.fill();
  const near = it.near("whales rest");
  deepStrictEqual([...near.keys()].toSorted(), ["Den", "Sea"]);
  strictEqual(near.get("Sea")!.spans[0]!.from, text.indexOf("Whales"));
  deepStrictEqual([...it.near("whales rest", id => id !== "Sea").keys()], ["Den"]);
});

test("vectors go from the disk with the words they were made from, and only once every text has been looked up", tags, async () => {
  const it = open();
  it.meaning.switch(by("one"), []);
  for (const [path, text] of [["A", "Whales rest."], ["B", "A storm."], ["C", "Bread."]] as const) it.write(path, text);
  await it.fill();
  ok(it.meaning.sweep("notes"));
  await it.settle();
  strictEqual(it.disk.size("notes"), 3);
  const later = open(it.disk, it.notes);
  later.meaning.switch(by("one"), ["A", "B"]);
  strictEqual(later.meaning.sweep("notes"), false);
  await later.settle();
  deepStrictEqual([later.meaning.ready, (await later.lacking()).length], [2, 0]);
  ok(later.meaning.sweep("notes"));
  await later.settle();
  strictEqual(it.disk.size("notes"), 2);
});

test("a disk that fails is said once, and nothing more is asked for", tags, async () => {
  const it = open();
  it.disk.isFull = true;
  it.meaning.switch(by("one"), []);
  it.write("A", "Whales rest.");
  it.write("B", "A storm.");
  it.make(await it.lacking(1));
  await it.settle();
  deepStrictEqual(it.told, [{ is: "unkept", why: "disk" }]);
  deepStrictEqual(await it.lacking(), []);
});

test("whatever is written, removed and answered in between, the count of notes that are ready is right and nothing is asked twice at once", tags, async () => {
  let seed = 7;
  const next = (below: number) => { seed = (seed * 48_271) % 2_147_483_647; return seed % below; };
  const texts = ["Whales rest.", "A storm.", "Bread.", "# A\n\nMoney.\n\n# B\n\nLoan.", "Launch the boat.", ""];
  for (let round = 0; round < 12; round++) {
    const it = open(), made = new Set<string>(), under: Wanted[][] = [];
    it.meaning.switch(by("one"), []);
    for (let turn = 0; turn < 40; turn++) {
      const path = `N${next(6)}`;
      switch (next(5)) {
        case 0: case 1: it.write(path, texts[next(texts.length)]!); break;
        case 2: it.remove(path); break;
        case 3: {
          if (under.length) break;
          const wanted = await it.lacking(1 + next(3));
          strictEqual(new Set(wanted.map(({ digest }) => digest)).size, wanted.length);
          ok(wanted.every(({ digest }) => !made.has(digest) || !it.disk.homes.get("home")!.notes.has(digest)));
          if (wanted.length) under.push([...wanted]);
          break;
        }
        case 4: { const wanted = under.pop(); if (wanted) { it.make(wanted); for (const { digest } of wanted) made.add(digest); } break; }
      }
    }
    for (const wanted of under) it.make(wanted);
    await it.fill();
    deepStrictEqual([it.meaning.ready, it.told], [it.notes.size, []]);
  }
});
