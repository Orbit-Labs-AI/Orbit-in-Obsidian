import { ok, rejects, strictEqual } from "node:assert";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { part } from "../kit/world/platform/parts.ts";

test("a heavy part sleeps in main.js as compressed text and runs on first need, once", { tags: ["runtime.staged-startup"] }, async context => {
  const filler = Array.from({ length: 20_000 }, (_, i) => `exports.f${i} = function (a, b) { return a * ${i % 97} + b.length + ${JSON.stringify(`text ${i * 7919}`)}.length; };`).join("\n");
  const code = `globalThis.partRuns = (globalThis.partRuns ?? 0) + 1;\n${filler}\nexports.answer = () => 42;`;
  const packed = deflateRawSync(code, { level: 9 }).toString("base64"), load = part<{ answer(): number }>(packed);
  strictEqual((globalThis as any).partRuns, undefined);
  const start = performance.now(), [one, two] = await Promise.all([load(), load()]), ms = performance.now() - start;
  strictEqual(one, two);
  strictEqual(one.answer(), 42);
  strictEqual((globalThis as any).partRuns, 1);
  ok(packed.length < code.length / 2);
  await rejects(part(deflateRawSync("throw new Error('broken')").toString("base64"))());
  context.diagnostic(`${(code.length / 2 ** 20).toFixed(1)} MB of code in ${(packed.length / 2 ** 20).toFixed(2)} MB, awake after ${ms.toFixed(0)} ms`);
});
