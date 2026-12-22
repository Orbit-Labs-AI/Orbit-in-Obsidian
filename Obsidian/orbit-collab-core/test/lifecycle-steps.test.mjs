import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { explore } from "../../orbit-testkit/schedule.mjs";
import { createWorld, TRASH } from "./helpers/lifecycle-world.mjs";

const PAGE = "Notes/plan.md", OTHER = "Notes/other.md", FOLDER = "Project", INSIDE = "Project/page.md", PDF = "Project/quote.pdf", PICTURE = "Attachments/plan.png";
const TEXTS = { [PAGE]: "# Plan\n![[Attachments/plan.png]] [[Notes/other]]\n", [OTHER]: "# Other\n[[Notes/plan]]\n", [INSIDE]: "# Inside\n", [PDF]: "a quote", [PICTURE]: "a picture" };
const FOREIGN = "written by somebody else\n";
const archived = path => "Archive/2026-12-23-x/" + path;
const only = paths => Object.fromEntries(paths.map(path => [path, TEXTS[path]]));

const SHAPES = {
  "a page with its picture": { files: [PAGE, PICTURE], what: { roots: [PAGE], attachments: [PICTURE], items: ["of-plan"] }, pages: { "of-plan": [PAGE] } },
  "two pages with a common decision": { files: [PAGE, OTHER], what: { roots: [PAGE, OTHER], items: ["of-plan", "of-both"], belongs: { "decision:of-plan": [PAGE], "decision:of-both": [PAGE, OTHER] } }, pages: { "of-plan": [PAGE], "of-both": [PAGE, OTHER] } },
  "a folder": { files: [INSIDE, PDF], what: { roots: [FOLDER], items: ["of-inside"], belongs: { "decision:of-inside": [INSIDE] } }, pages: { "of-inside": [INSIDE] } },
};
const placesOf = ({ files, what }, action) => (action === "archive" ? [...files, ...[...what.roots, ...(what.attachments || [])].map(archived)] : files);
const write = (path, text) => ({ disk }) => { disk.outside.remove(path); disk.outside.write(path, text); };
const isThere = (world, path) => world.disk.text(path === FOLDER ? INSIDE : path) === TEXTS[path === FOLDER ? INSIDE : path];

const isBack = (path, change) => change.back === path || (path === FOLDER && change.back === INSIDE);

function changesWhileDown(shape, action) {
  const changes = [{ name: "nothing", act: () => {} }];
  for (const path of placesOf(shape, action)) if (path.includes(".")) changes.push({ name: "another file at " + path, foreign: path, act: write(path, FOREIGN) });
  if (action === "archive" && shape.what.roots.includes(FOLDER)) changes.push({ name: "another file in " + archived(FOLDER), foreign: archived(FOLDER) + "/new.md", act: write(archived(FOLDER) + "/new.md", FOREIGN) });
  for (const path of shape.files) {
    changes.push({ name: "the original back at " + path, back: path, act: write(path, TEXTS[path]) });
    changes.push({ name: path + " moved away", moved: path, act: ({ disk }) => { if (disk.exists(path)) disk.outside.rename(path, "Elsewhere.md"); } });
    changes.push({ name: path + " deleted", act: ({ disk }) => disk.outside.remove(path) });
  }
  return changes;
}

function assertHonest(world, shape, change, when) {
  if (change.foreign) assert.equal(world.disk.text(change.foreign), FOREIGN, when + ": the other file stays where it is");
  for (const item of world.taken()) assert.ok(shape.pages[item].every(path => !isThere(world, path) || isBack(path, change)), when + ": " + item + " went although its page is there");
  for (const operation of world.operations()) for (const entry of operation.documents) {
    if (operation.state === "rolled-back" || !world.steps.isTaken(operation, entry.path)) continue;
    assert.ok(!isThere(world, entry.path) || isBack(entry.path, change), when + ": the record says that " + entry.path + " went");
  }
}

describe("an operation that ends at any write, with any change while it is down", () => {
  for (const action of ["archive", "delete"]) for (const [title, shape] of Object.entries(SHAPES)) {
    it(action + ", " + title + ": takes only what was confirmed, says what is unknown, and finishes when the person tries again", async () => {
      for (const change of changesWhileDown(shape, action)) {
        try {
          await everyCrash({
            start: async () => Object.assign(await createWorld({ files: only(shape.files) }), { whileDown: change.act }),
            run: world => world.apply(action, shape.what),
            check: async world => {
              const before = change.back && isThere(world, change.back);
              await world.resume();
              assertHonest(world, shape, change, "after the start");
              const isElsewhere = change.moved && world.disk.text("Elsewhere.md") === TEXTS[change.moved];
              for (const item of isElsewhere ? world.taken() : []) assert.ok(!shape.pages[item].includes(change.moved), item + " went although its page only moved");
              if (before) assert.ok(isThere(world, change.back), "what somebody put back is not taken without asking");
              assert.ok(world.operations().every(operation => operation.state !== "planned"), "nothing is left half planned");
              await world.again();
              assertHonest(world, shape, change, "after trying again");
              assert.ok(world.operations().every(operation => ["applied", "rolled-back"].includes(operation.state)), "trying again ends it: " + JSON.stringify(world.operations().map(operation => [operation.state, operation.errors])));
            },
          });
        } catch (error) { error.message = change.name + ". " + error.message; throw error; }
      }
    });
  }
});

const LATE = "words written while Orbit works\n";
const WRITERS = {
  "words added through Obsidian": { words: LATE, act: ({ vault }) => vault.process(vault.getAbstractFileByPath(PAGE), text => text + LATE) },
  "a page saved over it": { words: LATE, act: ({ vault }) => vault.modify(vault.getAbstractFileByPath(PAGE), LATE) },
  "words typed in the open page and saved": { words: LATE, act: async ({ vault, typed }) => { typed.set(PAGE, TEXTS[PAGE] + LATE); await vault.modify(vault.getAbstractFileByPath(PAGE), TEXTS[PAGE] + LATE); } },
  "words that wait in the open page": { words: LATE, isTyped: true, act: async ({ typed }) => { typed.set(PAGE, TEXTS[PAGE] + LATE); } },
  "the page renamed": { act: ({ vault }) => vault.rename(vault.getAbstractFileByPath(PAGE), "Notes/better name.md") },
  "another program that writes": { words: LATE, isOutside: true, act: async ({ disk }) => disk.outside.write(PAGE, LATE) },
  "a new page at the place": { act: async ({ vault, disk }) => { if (!disk.exists(PAGE)) await vault.create(PAGE, FOREIGN); } },
};

describe("an operation and another writer, in every order", () => {
  for (const action of ["archive", "delete"]) for (const [title, writer] of Object.entries(WRITERS)) {
    const isInstant = action === "delete" && writer.isOutside;
    it(action + " and " + title + ": " + (isInstant ? "in the instant before the trash its words go to the trash with the file, and are never gone" : "what the writer wrote stays in the vault, and only the confirmed text goes"), async () => {
      await explore(async ({ clock, disk, run, step }) => {
        const world = await createWorld({ clock, disk: disk(only([PAGE, PICTURE])) }), confirmed = await world.plan(action, SHAPES["a page with its picture"].what);
        const wrote = run("writer", async () => { await step("begins"); await writer.act(world); }).then(() => true, () => false);
        const [operation, isWritten] = await Promise.all([run("orbit", () => world.carry(confirmed)), wrote]);
        const textsIn = folder => (world.disk.exists(folder) ? world.disk.paths(folder).map(path => world.disk.text(path)) : []), taken = operation.state !== "rolled-back" && world.steps.isTaken(operation, PAGE);
        const trash = [...textsIn(TRASH), ...textsIn(".trash")], kept = ["Notes", "Archive"].flatMap(textsIn);
        if (isWritten && writer.words && !writer.isTyped) assert.ok([...kept, ...(isInstant ? trash : [])].some(text => text.includes(writer.words)), "the words are there");
        if (taken && !isInstant) assert.ok([...trash, world.disk.text(archived(PAGE))].includes(TEXTS[PAGE]), "what went is what was confirmed");
        assert.ok(!world.wentWhileTyped, "no page goes while words wait in it");
        assert.equal(world.taken().length, taken ? 1 : 0, "the decision goes only with its page");
        world.dispose();
      }, { runs: 200 });
    });
  }
});
