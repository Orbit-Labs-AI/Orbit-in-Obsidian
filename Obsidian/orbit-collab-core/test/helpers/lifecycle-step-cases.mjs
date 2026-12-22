import assert from "node:assert/strict";

import { explore } from "../../../orbit-testkit/schedule.mjs";
import { createWorld, TRASH } from "./lifecycle-world.mjs";

export const FOLDER = "Project", INSIDE = "Project/page.md";
const PAGE = "Notes/plan.md", OTHER = "Notes/other.md", PDF = "Project/quote.pdf", PICTURE = "Attachments/plan.png";
export const TEXTS = { [PAGE]: "# Plan\n![[Attachments/plan.png]] [[Notes/other]]\n", [OTHER]: "# Other\n[[Notes/plan]]\n", [INSIDE]: "# Inside\n", [PDF]: "a quote", [PICTURE]: "a picture" };
export const FOREIGN = "written by somebody else\n";
export const archived = path => "Archive/2026-12-23-x/" + path;
export const only = paths => Object.fromEntries(paths.map(path => [path, TEXTS[path]]));

export const SHAPES = {
  "a page with its picture": { files: [PAGE, PICTURE], what: { roots: [PAGE], attachments: [PICTURE], items: ["of-plan"] }, pages: { "of-plan": [PAGE] } },
  "two pages with a common decision": { files: [PAGE, OTHER], what: { roots: [PAGE, OTHER], items: ["of-plan", "of-both"], belongs: { "decision:of-plan": [PAGE], "decision:of-both": [PAGE, OTHER] } }, pages: { "of-plan": [PAGE], "of-both": [PAGE, OTHER] } },
  "a folder": { files: [INSIDE, PDF], what: { roots: [FOLDER], items: ["of-inside"], belongs: { "decision:of-inside": [INSIDE] } }, pages: { "of-inside": [INSIDE] } },
};

const LATE = "words written while Orbit works\n";
export const WRITERS = {
  "words added through Obsidian": { words: LATE, act: ({ vault }) => vault.process(vault.getAbstractFileByPath(PAGE), text => text + LATE) },
  "a page saved over it": { words: LATE, act: ({ vault }) => vault.modify(vault.getAbstractFileByPath(PAGE), LATE) },
  "words typed in the open page and saved": { words: LATE, act: async ({ vault, typed }) => { typed.set(PAGE, TEXTS[PAGE] + LATE); await vault.modify(vault.getAbstractFileByPath(PAGE), TEXTS[PAGE] + LATE); } },
  "words that wait in the open page": { words: LATE, isTyped: true, act: async ({ typed }) => { typed.set(PAGE, TEXTS[PAGE] + LATE); } },
  "the page renamed": { act: ({ vault }) => vault.rename(vault.getAbstractFileByPath(PAGE), "Notes/better name.md") },
  "a new page at the place": { act: async ({ vault, disk }) => { if (!disk.exists(PAGE)) await vault.create(PAGE, FOREIGN); } },
};
export const ANOTHER_PROGRAM = { words: LATE, act: async ({ disk }) => disk.outside.write(PAGE, LATE) };

export function besideAnotherWriter(action, writer, { mayGoToTrash = false } = {}) {
  return explore(async ({ clock, disk, run, step }) => {
    const world = await createWorld({ clock, disk: disk(only([PAGE, PICTURE])) }), confirmed = await world.plan(action, SHAPES["a page with its picture"].what);
    const wrote = run("writer", async () => { await step("begins"); await writer.act(world); }).then(() => true, () => false);
    const [operation, isWritten] = await Promise.all([run("orbit", () => world.carry(confirmed)), wrote]);
    const textsIn = folder => (world.disk.exists(folder) ? world.disk.paths(folder).map(path => world.disk.text(path)) : []), taken = operation.state !== "rolled-back" && world.steps.isTaken(operation, PAGE);
    const trash = [...textsIn(TRASH), ...textsIn(".trash")], kept = ["Notes", "Archive"].flatMap(textsIn);
    if (isWritten && writer.words && !writer.isTyped) assert.ok([...kept, ...(mayGoToTrash ? trash : [])].some(text => text.includes(writer.words)), "the words are there");
    if (taken && !mayGoToTrash) assert.ok([...trash, world.disk.text(archived(PAGE))].includes(TEXTS[PAGE]), "what went is what was confirmed");
    assert.ok(!world.wentWhileTyped, "no page goes while words wait in it");
    assert.equal(world.taken().length, taken ? 1 : 0, "the decision goes only with its page");
    world.dispose();
  }, { runs: 200 });
}
