import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { startDevice } from "./helpers/lifecycle-devices.mjs";

const board = "Notes/board.canvas", page = "Notes/a.md", image = "Attachments/photo.png";
const source = { [page]: "![[Attachments/photo.png]]", [image]: "photo" };
const canvas = nodes => JSON.stringify({ nodes, edges: [] });
const file = { type: "file", file: image };
const remove = { paths: [page], action: "delete", choices: { ["attachment:" + image]: "delete" } };

test("a large canvas and the last canvas of a large vault both keep a shared attachment", async t => {
  for (const extra of [{ [board]: canvas([file, { type: "text", text: "a".repeat(2100000) }]) }, {
    ...Object.fromEntries(Array.from({ length: 500 }, (_, i) => ["Boards/" + i + ".canvas", canvas([])])),
    [board]: canvas([file]),
  }]) {
    const d = await startDevice(t, { ...source, ...extra });
    const impact = await d.service.impact(remove);
    assert.deepEqual(impact.attachments.shared.map(a => a.path), [image]);
    assert.equal(impact.attachments.collected.length, 0);
  }
});

test("an unreadable canvas prevents claiming a picture is unused until the canvas can be checked", async t => {
  const d = await startDevice(t, { ...source, [board]: "{", "Attachments/maybe.png": "maybe" });
  const impact = await d.service.impact(remove);
  assert.equal(impact.attachments.collected.length, 0);
  assert.ok(impact.affected);
  assert.deepEqual(impact.attachments.unchecked, [board]);
  const host = createObsidian();
  t.after(() => host.dispose());
  const { openImpactDialog } = host.sandbox().require(fileURLToPath(new URL("../lifecycle-dialog.js", import.meta.url)));
  const answer = openImpactDialog(d.service, { ...remove, impact });
  const [modal] = host.modals;
  assert.ok(modal.contentEl.textContent.includes(board));
  modal.close();
  await answer;
  assert.equal((await d.service.scan()).counts["orphan-attachment"] || 0, 0);
  await d.service.apply(remove);
  assert.ok(d.has(image));
  d.put(board, canvas([{ type: "group", background: image }]));
  const { findings } = await d.service.scan();
  assert.deepEqual(findings.filter(f => f.type === "orphan-attachment").map(f => f.path), ["Attachments/maybe.png"]);
});

test("a canvas edited between two attachment deletions protects the second picture", async t => {
  const other = "Attachments/two.png";
  const d = await startDevice(t, { ...source, [other]: "two", [page]: source[page] + " ![[Attachments/two.png]]", [board]: canvas([]) });
  d.gate.faults.after("trash", { path: image }, () => d.put(board, canvas([{ type: "file", file: other }])));
  await d.service.apply({ ...remove, choices: { ...remove.choices, ["attachment:" + other]: "delete" } });
  assert.deepEqual([d.has(image), d.has(other)], [false, true]);
});
