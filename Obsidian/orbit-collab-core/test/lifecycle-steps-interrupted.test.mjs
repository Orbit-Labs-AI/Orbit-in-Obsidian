import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { archived, FOLDER, FOREIGN, INSIDE, only, SHAPES, TEXTS } from "./helpers/lifecycle-step-cases.mjs";
import { createWorld } from "./helpers/lifecycle-world.mjs";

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
