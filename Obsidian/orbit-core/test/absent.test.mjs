import { test } from "node:test";
import assert from "node:assert/strict";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";

function device() {
  const program = createProgram({ files: { "Records/a.json": "{}" } }), { clock, disk } = program, adapter = createAdapter(disk, { clock });
  const { isAbsent, fileText } = program.source("orbit-core/storage/absent.js");
  return { faults: disk.faults, absent: path => clock.until(isAbsent(adapter, path)), text: path => clock.until(fileText(adapter, path)) };
}

test("a file or a folder is absent only when the disk says so", async () => {
  const { absent, text } = device();
  assert.deepEqual([await absent("Records"), await absent("Records/a.json"), await absent("Records/b.json"), await absent("Other")], [false, false, true, true]);
  assert.deepEqual([await text("Records/a.json"), await text("Records/b.json"), await text("Other/b.json")], ["{}", null, null]);
});

test("what the disk refuses to look at is an error and never absent, although Obsidian's exists() answers no", async () => {
  for (const code of ["EBUSY", "EACCES", "EPERM", "EIO"]) for (const path of ["Records", "Records/a.json"]) {
    const { faults, absent, text } = device();
    faults.fail(/^(?:access|stat|readFile)$/, { path, code, times: Infinity });
    await assert.rejects(absent(path), { code });
    if (path.endsWith(".json")) await assert.rejects(text(path), { code });
  }
});

test("a folder that only the first look missed is there", async () => {
  const { faults, absent } = device();
  faults.fail("access", { path: "Records", code: "EBUSY" });
  assert.equal(await absent("Records"), false);
  faults.assertUsed();
});
