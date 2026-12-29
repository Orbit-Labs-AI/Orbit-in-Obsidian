import assert from "node:assert/strict";
import test from "node:test";
import { HEAD, listRuns, RUNS, takeOver, tidyNote, undoTidy } from "../../../src/contracts/property.ts";
import { oldDevice } from "../../../src/contracts/transfer.ts";
import { offer } from "../../../src/kernel/index.ts";
import type { Setup } from "../../../src/kernel/index.ts";
import { TidyDesk } from "./tidying.ts";

const DELTA = "Projects/Delta.md", COAST = "Projects/Coast.md", SEA = "Notes/Sea.md", BARE = "Notes/Bare.md";
const first = "---\ncreated: 2026-12-28\n---\n", second = "---\nadded: 2026-12-28\nTypes: []\n---\n", third = "---\nadded: 2026-12-28\n---\n";
/** `properties/last-run.json` as Personal 0.0.12 wrote it. */
const OLD = JSON.stringify({ schema: 1, at: "2026-12-27T09:30:00.000Z", notes: [{ path: DELTA, before: second, after: third }, { path: SEA, before: first, after: third }], earlier: [
  { at: "2026-12-26T09:30:00.000Z", notes: [{ path: DELTA, before: first, after: second }, { path: COAST, before: first.replaceAll("\n", "\r\n"), after: third.replaceAll("\n", "\r\n") }, { path: BARE, before: "---\nproject: Estuary\n---\n", after: "" }] },
] }) + "\n";

class OldDesk extends TidyDesk {
  file: string | null = OLD;
  readonly asked: string[] = [];
  override setup(): Setup {
    const base = super.setup();
    return { ...base, services: [...base.services!, offer(oldDevice, { edition: "personal", login: null, ids: [], list: async () => [], entries: () => ({}), file: async (plugin, path) => { this.asked.push(`${plugin}/${path}`); return this.file; } })] };
  }
}

test("the runs of Personal come over once and can be taken back one after the other; a note that was changed since is named, and the old file is only read", { tags: ["property.undo"] }, async () => {
  const desk = await new OldDesk().start({ [DELTA]: third + "# Delta\n", [COAST]: (third + "# Coast\n").replaceAll("\n", "\r\n"), [SEA]: "---\nadded: 2026-12-20\n---\n# Sea\n", [BARE]: "# Another note\n" });
  const out = await desk.done(desk.orbit.me.call(takeOver, {}));
  assert.deepEqual([out.taken, out.left.map(({ what }) => what.replace(/^\S+ \S+/, "when")), desk.asked], [2, [`when · ${SEA}`, `when · ${BARE}`], ["orbit-personal/properties/last-run.json"]]);
  assert.equal((await desk.done(desk.orbit.me.call(takeOver, {}))).taken, 0);
  const { runs } = await desk.done(desk.orbit.me.call(listRuns, {}));
  assert.deepEqual(runs.map(({ name, notes, state }) => [name.slice(0, 10), notes, state]), [["2026-12-27", 1, "done"], ["2026-12-26", 2, "done"]]);
  for (const { run } of runs) assert.equal((await desk.done(desk.orbit.me.call(undoTidy, { run }))).left, 0);
  assert.deepEqual([desk.text(DELTA), desk.text(COAST), desk.text(BARE)], [first + "# Delta\n", (first + "# Coast\n").replaceAll("\n", "\r\n"), "# Another note\n"]);
  await desk.close();
});

test("one oversized head or path leaves the other steps of Personal usable, with their original time", { tags: ["property.undo"] }, async () => {
  const path = "Long/".repeat(250) + "Sea.md", huge = "x".repeat(HEAD + 1), at = "2026-12-27T09:30:00.000Z";
  const desk = await new OldDesk().start({ [DELTA]: third + "Delta", [COAST]: third + "Coast", [path]: third + "Sea", [SEA]: first + "Sea" });
  desk.file = JSON.stringify({ schema: 1, at, notes: [
    { path: DELTA, before: huge, after: third }, { path, before: first, after: third }, { path: COAST, before: first, after: third },
  ] });
  const recent = await desk.done(desk.orbit.me.call(tidyNote, { path: SEA }));
  const out = await desk.done(desk.orbit.me.call(takeOver, {}));
  assert.equal(out.taken, 1);
  assert.equal(out.left.length, 2);
  const { runs } = await desk.done(desk.orbit.me.call(listRuns, {}));
  assert.equal(runs[0]!.run, recent.run);
  assert.equal(runs[1]!.at, at);
  await desk.done(desk.orbit.me.call(undoTidy, { run: runs[1]!.run }));
  assert.equal(desk.text(COAST), first + "Coast");
  assert.equal(desk.text(DELTA), third + "Delta");
  await desk.close();
});

test("a full list of runs names the run of Personal it cannot keep", { tags: ["property.undo"] }, async () => {
  const desk = await new OldDesk().start({ [DELTA]: third + "Delta", [SEA]: first + "Sea" });
  desk.file = JSON.stringify({ schema: 1, at: "2026-12-27T09:30:00.000Z", notes: [{ path: DELTA, before: first, after: third }] });
  for (let i = 0; i < RUNS; i++) {
    desk.pages.outside(SEA, first + "Sea " + i);
    await desk.done(desk.orbit.me.call(tidyNote, { path: SEA }));
  }
  const out = await desk.done(desk.orbit.me.call(takeOver, {}));
  assert.deepEqual([out.taken, out.left.length, desk.all().length], [0, 1, RUNS]);
  assert.match(out.left[0]!.what, /2026-12-27/);
  await desk.close();
});

test("without an old file nothing comes, and one that can't be read is named", { tags: ["property.undo"] }, async () => {
  const desk = await new OldDesk().start({});
  for (const [file, left] of [[null, 0], ["{", 1], ["{\"schema\": 2}", 1]] as const) {
    desk.file = file;
    const out = await desk.done(desk.orbit.me.call(takeOver, {}));
    assert.deepEqual([out.taken, out.left.length], [0, left]);
  }
  await desk.close();
});
