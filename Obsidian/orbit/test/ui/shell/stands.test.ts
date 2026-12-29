import assert from "node:assert/strict";
import { test } from "node:test";
import { archivedPath } from "../../../src/contracts/document.ts";
import { implement, operation, contract, shape, text, type Module } from "../../../src/kernel/index.ts";
import { presses } from "../../../src/ui/shell/press.ts";
import { standing } from "../../../src/ui/shell/stands.ts";
import { Device, World } from "../../kit/world/world.ts";

const same = { feature: "component.block", input: shape({ words: text(20) }) } as const, name = (en: string) => ({ zh: en, en });
const said: string[] = [];
const say = operation({ id: "sample.say", does: "reach", agent: "may", inNotes: true, name: name("Say"), what: name("Say"), says: ({ words }) => words, ...same });
const shut = operation({ id: "sample.shut", does: "reach", agent: "may", name: name("Shut"), what: name("Shut"), says: ({ words }) => words, ...same });
const of = contract({ id: "sample", name: name("Sample"), what: name("Sample"), operations: { say, shut } });
const sample: Module = { of, load: async () => ({ default: implement(of, () => ({ operations: { say: { run: async ({ words }) => { said.push(words); } }, shut: { run: async () => { said.push("shut"); } } } })) }) };

/** Node marks only its own events as real, and the end of a signal is one. */
function real(): Event {
  const end = new AbortController();
  let event: Event | undefined;
  end.signal.addEventListener("abort", one => { event = one; });
  end.abort();
  return event!;
}
async function open() {
  const world = new World(), device = new Device(world, [sample], "ada"), note = { path: "Birds/2026.md", excluded: new Set<string>() };
  await device.open();
  const section = { getSectionInfo: () => ({ text: "# Birds\n\n```orbit\ncontents\n```\n", lineStart: 2, lineEnd: 4 }) };
  const stands = standing({} as HTMLElement, section, {
    path: () => note.path, excluded: path => note.excluded.has(path), orbit: () => device.orbit, pressed: presses(() => device.orbit.press()),
  });
  return { world, device, note, stands };
}

test("a block gets a voice only from a person's own press; it starts one act that is opened to notes, once", { tags: ["component.block"] }, async () => {
  const { world, device, stands } = await open();
  for (const nobody of [undefined, new Event("click"), { isTrusted: true }]) assert.equal(stands.pressed(nobody), undefined);
  const event = real(), first = stands.pressed(event)!, twin = stands.pressed(event)!;
  await assert.rejects(world.finish(first.by.call(say, { words: "without a press" })), { code: "person-only" });
  await assert.rejects(world.finish(first.by.call(shut, { words: "closed" }, { press: first.press })), { code: "not-allowed" });
  await world.finish(first.by.call(say, { words: "once" }, { press: first.press }));
  await assert.rejects(world.finish(twin.by.call(say, { words: "twice" }, { press: twin.press })), { code: "person-only" });
  assert.deepEqual(said.splice(0), ["once"]);
  await device.close();
});

test("the place of a block goes along with its note, into the archive too, and text that is no note has none", { tags: ["component.block"] }, async () => {
  const { device, note, stands } = await open();
  assert.deepEqual([stands.path, stands.archived(), stands.around()?.from, stands.around()?.to], ["Birds/2026.md", false, 2, 4]);
  note.path = "Birds/Archive/2026.md";
  assert.deepEqual([stands.path, stands.archived()], ["Birds/Archive/2026.md", true]);
  note.path = "Old/2026.md";
  note.excluded.add("Old/2026.md");
  assert.equal(stands.archived(), true);
  note.path = "Birds.canvas";
  assert.equal(stands.around(), null);
  await device.close();
});

test("a note is archived by the name of a folder at any depth, never by its own name", { tags: ["component.block"] }, () => {
  for (const path of ["Archive/a.md", "Team/archived/2025/a.md", "Team/归档/a.md", "Team\\ARCHIVES\\a.md"]) assert.equal(archivedPath(path), true, path);
  for (const path of ["Archive.md", "Team/Archived.md", "Architecture/a.md", "Team/归档说明/a.md"]) assert.equal(archivedPath(path), false, path);
});
