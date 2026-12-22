import { test } from "node:test";
import assert from "node:assert/strict";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";

const ID = "4e8f2130-d8fc-47ae-838a-1e17db5987aa", OTHER = "5e8f2130-d8fc-47ae-838a-1e17db5987aa", MONTH = "Collaboration/log/lifecycle/2026-11";

function vault(state, { folder = MONTH, text = null } = {}) {
  const program = createProgram({ files: { "notes/a.md": "one\n" } }), { clock, disk } = program, adapter = createAdapter(disk, { clock });
  program.source("orbit-core/collab/store-layout.js").setStoreRoot("Collaboration");
  const { createOperation, withState, operationText } = program.source("orbit-collab-core/lifecycle-records.js"), { stateOnDisk } = program.source("orbit-collab-core/operation-state.js");
  const record = id => operationText(withState(createOperation({ id, action: "delete", actor: "bob", device: "bob-device", at: "2026-11-02T08:00:00.000Z", documents: [{ path: "notes/a.md" }] }), state || "planned"));
  if (state) disk.outside.write(`${folder}/${ID}.json`, text ?? record(ID));
  return { disk, record, ask: () => clock.until(stateOnDisk(adapter, ID)) };
}

test("the state of an operation is what its own file says, in either layout, and nothing when it was never written", async () => {
  for (const state of ["planned", "partial", "applied", "rolled-back"]) for (const folder of [MONTH, "Collaboration/log/lifecycle/2025-01", "Agent/collaboration/lifecycle"]) assert.equal(await vault(state, { folder }).ask(), state);
  assert.equal(await vault("").ask(), "");
  const others = vault("");
  others.disk.outside.write(`${MONTH}/${OTHER}.json`, others.record(OTHER));
  others.disk.outside.write(`${MONTH}/broken.json`, "{");
  assert.equal(await others.ask(), "", "the records of other operations have no say");
});

test("a record, a month or a place that cannot be read is an error and no answer", async () => {
  for (const path of [`${MONTH}/${ID}.json`, MONTH, "Collaboration/log/lifecycle"]) {
    const { disk, ask } = vault("planned");
    disk.faults.fail(/^(?:access|stat|readFile|readdir)$/, { path, code: "EBUSY", times: Infinity });
    await assert.rejects(ask(), { code: "EBUSY" }, path);
  }
  for (const text of ["", "{\"schema\": 1, \"id\"", "null"]) await assert.rejects(vault("planned", { text }).ask());
});
