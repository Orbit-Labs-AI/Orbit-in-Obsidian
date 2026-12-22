import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClock } from "../../orbit-testkit/clock.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const RECORD = "records/list.json", busy = () => Object.assign(new Error("EBUSY"), { code: "EBUSY" });

function records(...answers) {
  const clock = createClock({ now: "2026-12-01T08:00:00.250Z" });
  const { source } = loader.createSandbox({}, { globals: clock.globals() });
  const { readRecord, asideName } = source("orbit-core/runtime/record-file.js"), { UNREADABLE_RETRY_MS } = source("orbit-core/runtime/plugin-data.js");
  const files = { read: async () => { const next = answers.length > 1 ? answers.shift() : answers[0]; if (next instanceof Error) throw next; return next; } };
  return { clock, asideName, wait: UNREADABLE_RETRY_MS, read: parse => readRecord(files, RECORD, parse) };
}

describe("a record of this device", () => {
  it("is read at once when it is there, and is missing only when the disk says so", async () => {
    assert.deepEqual(await records('{"a":1}').read(), { value: { a: 1 } });
    assert.deepEqual(await records(null).read(), { missing: true });
  });

  for (const [what, first] of [["another program holds it for a moment", busy()], ["it is caught half written", '{"a":']]) {
    it(`is read again, also after a moment, when ${what}`, async () => {
      assert.deepEqual(await records(first, '{"a":1}').read(), { value: { a: 1 } });
      const { clock, read, wait } = records(first, first, '{"a":1}'), answer = read();
      await clock.advance(wait - 1);
      assert.equal(await Promise.race([answer.then(() => "answered"), "waits"]), "waits");
      await clock.advance(1);
      assert.deepEqual(await answer, { value: { a: 1 } });
    });
  }

  it("that cannot be read is told apart from one that is damaged", async () => {
    const locked = busy(), held = records(locked), broken = records("\0\0\0");
    const [first, second] = [held.read(), broken.read()];
    await Promise.all([held.clock.advance(held.wait), broken.clock.advance(broken.wait)]);
    assert.ok((await first).unreadable && (await first).failed === locked);
    assert.deepEqual(await second, { unreadable: true });
  });

  it("that its reader does not recognize, or cannot take apart, is damaged", async () => {
    for (const parse of [() => null, value => value.no.such]) {
      const { clock, read, wait } = records('{"schema":9}'), answer = read(parse);
      await clock.advance(wait);
      assert.deepEqual(await answer, { unreadable: true });
    }
  });

  it("is set aside under a name that tells the time and that every file system takes", () => {
    const { asideName } = records(null), name = asideName(RECORD);
    assert.equal(name, `${RECORD}.unreadable-2026-12-01T08-00-00.250Z`);
    assert.doesNotMatch(name, /[<>:"\\|?*]/);
  });

  it("is flushed through a handle that is closed also when the flush fails", async t => {
    const { flushFile } = loader.createSandbox().source("orbit-core/storage/vault-paths.js");
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-record-")), file = path.join(folder, "a.json");
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
    fs.writeFileSync(file, "{}");
    await flushFile(fs.promises, file);
    const steps = [], handle = { sync: async () => { steps.push("sync"); throw busy(); }, close: async () => { steps.push("close"); } };
    await assert.rejects(flushFile({ open: async () => handle }, file), { code: "EBUSY" });
    assert.deepEqual([steps, fs.readFileSync(file, "utf8")], [["sync", "close"], "{}"]);
  });
});
