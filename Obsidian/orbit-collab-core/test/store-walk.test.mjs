import { test } from "node:test";
import assert from "node:assert/strict";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";

const RECORD = "Collaboration/log/events/2026-11/a.json";

function store() {
  const program = createProgram({ files: { [RECORD]: "{}" } }), { clock, disk } = program, adapter = createAdapter(disk, { clock });
  const { walk } = program.source("orbit-collab-core/store-move.js");
  return { faults: disk.faults, files: root => clock.until(walk(adapter, root)).then(({ files }) => files) };
}

test("a store folder that cannot be read, its root included, is an error and never an empty store", async () => {
  assert.deepEqual([await store().files("Collaboration"), await store().files("Agent/collaboration")], [[RECORD], []]);
  for (const path of ["Collaboration", "Collaboration/log", "Collaboration/log/events/2026-11"]) {
    const { faults, files } = store();
    faults.fail(/^(?:access|stat|readdir)$/, { path, code: "EBUSY", times: Infinity });
    await assert.rejects(files("Collaboration"), { code: "EBUSY" }, path);
  }
});
