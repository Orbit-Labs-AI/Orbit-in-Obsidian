import { deepStrictEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { diagnosticFields, diagnosticRow } from "../../../src/contracts/system.ts";

test("system.diagnostics-log accepts only known codes, levels, bounded measurements and the device time", () => {
  const good = { step: "store.aside", level: "warning", count: 1, at: 1234567890 };
  deepStrictEqual(diagnosticRow.check(good), { ok: true, value: good });
  for (const extra of [
    { step: "note-MARK" }, { level: "user-MARK" }, { at: "token-MARK" }, { ms: -1 },
    { count: 1.5 }, { title: "title-MARK" }, { path: "/path-MARK" }, { message: "text-MARK" },
  ]) equal(diagnosticRow.check({ ...good, ...extra }).ok, false);
  equal(diagnosticFields.check(good).ok, false);
});
