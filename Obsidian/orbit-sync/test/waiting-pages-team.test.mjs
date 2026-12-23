import assert from "node:assert/strict";
import test from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";

const PAGE = "notes/What next.md", HERE = "notes/What next?.md", MOVED = "notes/Next steps.md";
const TEXT = `---\nadded: 2026-12-14\n---\n\n${Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of the plan.`).join("\n")}\n`;

async function teamOf(t) {
  const team = await createTeam(t, { devices: ["alice", "bob"], files: { "README.md": "init\n", [PAGE]: TEXT } }), [alice, bob] = team.devices;
  await team.run(["alice", "bob"]);
  return {
    team, alice, bob,
    pages: () => team.lab.remotePaths().filter(p => p !== "README.md"),
    notes: () => bob.paths().filter(p => p.startsWith("notes/")).sort(),
    rename(device, from, to) { device.rename(from, to); device.engine.noteRenames([[from, to]]); },
    async meet() { await team.run(["alice", "bob", "alice", "bob"]); },
  };
}

const changes = {
  moves: { act: ({ alice, rename }) => rename(alice, PAGE, MOVED), pages: [MOVED] },
  deletes: { act: ({ alice }) => alice.remove(PAGE), pages: [] },
};

test("a page that the team edits while its new name waits here takes that edit in under the new name, and stays one page", async t => {
  const at = await teamOf(t), { alice, bob, pages, notes, rename, meet } = at, edited = TEXT.replace("Line 3 of the plan.", "Line 3, as Alice wrote it.");
  rename(bob, PAGE, HERE);
  await meet();
  alice.write(PAGE, edited);
  await meet();
  assert.deepEqual([pages(), alice.text(PAGE), notes(), bob.text(HERE)], [[PAGE], edited, [HERE], edited]);
  assert.deepEqual([bob.status().state, bob.status().skipped.map(item => item.path).sort()], ["synced", [PAGE, HERE].sort()]);
  bob.restart();
  await bob.sync("startup");
  assert.deepEqual([pages(), notes(), bob.text(HERE)], [[PAGE], [HERE], edited]);
});

for (const [how, change] of Object.entries(changes)) {
  test(`a page that the team ${how} while its new name waits here stays on this device under that name alone`, async t => {
    const at = await teamOf(t), { bob, pages, notes, rename, meet } = at;
    rename(bob, PAGE, HERE);
    await meet();
    change.act(at);
    await meet();
    assert.deepEqual([pages(), bob.text(HERE), notes()], [change.pages, TEXT, [...change.pages, HERE].sort()]);
    assert.equal(bob.status().state, "synced");
  });

  test(`a page that the team ${how} while it waits empty here does not come back empty under its old name`, async t => {
    const at = await teamOf(t), { alice, bob, pages, notes, meet } = at;
    bob.disk.outside.write(PAGE, "");
    bob.restart();
    await bob.sync("startup");
    assert.deepEqual([bob.status().heldEmptied?.files.map(file => file.path), alice.text(PAGE)], [[PAGE], TEXT]);
    change.act(at);
    await meet();
    assert.deepEqual([pages(), notes(), bob.status().heldEmptied, bob.status().state], [change.pages, change.pages, null, "synced"]);
    for (const p of change.pages) assert.equal(bob.text(p), TEXT);
  });
}
