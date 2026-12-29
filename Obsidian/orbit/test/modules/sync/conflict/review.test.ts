import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConflictIssue, ConflictVersion } from "../../../../src/contracts/conflict.ts";
import { checksum } from "../../../../src/modules/sync/conflict/sources.ts";
import { alternatives } from "../../../../src/modules/sync/conflict/review.ts";

const by = { person: null, device: null, at: null };
const bytes = (s: string) => new TextEncoder().encode(s);
const words = (v?: { bytes: Uint8Array | null }) => v?.bytes && new TextDecoder("utf-8", { ignoreBOM: true }).decode(v.bytes);
async function seen(s: string | null): Promise<ConflictVersion> {
  return s === null ? { by, sum: null, bytes: null } : { by, sum: await checksum(bytes(s)), bytes: bytes(s) };
}
const side = (words: string | null, sum: string | null = "version") => ({ by, words, sum, copy: null });
const anchor = { reason: "changed" as const, quote: "Tue\r\n", prefix: "Start\r\n", suffix: "End", from: 7, to: 12, line: 1 };
const issue: ConflictIssue = { file: null, kind: "text", base: "Mon\r\n", anchor, first: side("Tue\r\n"), second: side("Wed\r\n") };

test("after either offline choice, both, or the base, choose again in LF without changing a BOM, Windows line ends or other paragraphs", { tags: ["sync.conflict-safe-choice"] }, async () => {
  for (const current of ["Tue", "Wed", "Mon", "Tue\r\n\r\nWed"]) {
    const input = await seen("\uFEFFIntro\r\nStart\r\n" + current + "\r\nEnd\nAfter");
    const { options, current: shown } = await alternatives(issue, input, new Map());
    assert.equal(shown, current.replaceAll("\r\n", "\n") + "\n");
    assert.equal(words(options.get("first")), "\uFEFFIntro\r\nStart\r\nTue\r\nEnd\nAfter");
    assert.equal(words(options.get("second")), "\uFEFFIntro\r\nStart\r\nWed\r\nEnd\nAfter");
    assert.equal(words(options.get("both")), "\uFEFFIntro\r\nStart\r\nTue\r\n\r\nWed\r\nEnd\nAfter");
    assert.equal(options.get("current")?.selected, input.sum);
  }
});

test("repeat index and count must agree; an unrelated edit or a duplicate cannot redirect a choice", { tags: ["sync.conflict-safe-choice"] }, async () => {
  const block = "Start\nTue\nEnd\n";
  const repeated = { ...issue, anchor: { ...anchor, repeat: { index: 1, count: 2 } } };
  const plan = await alternatives(repeated, await seen(block + block), new Map());
  assert.equal(words(plan.options.get("second")), block + "Start\nWed\nEnd\n");
  for (const [question, text] of [[repeated, block], [issue, block + block], [issue, block.replace("Tue", "New")],
    [issue, block + block.replace("Tue", "Wed")]] as const) {
    const { options } = await alternatives(question, await seen(text), new Map());
    assert.deepEqual([...options.keys()], ["current"]);
  }
});

test("a rival JSON choice follows a stable ID, not its array index, and refuses malformed pointers", { tags: ["sync.conflict-safe-choice"] }, async () => {
  const json = (field: string): ConflictIssue => ({
    ...issue, kind: "json", anchor: { ...anchor, quote: '"Tue"', prefix: "", suffix: "", pointer: ["nodes", { id: "n" }, field] },
    first: side('"Tue"'), second: side('"Wed"'), base: '"Mon"',
  });
  const now = '{"nodes":[{"id":"other","text":"Wed"},{"id":"n","text":"Wed"}],"after":7}';
  const { options } = await alternatives(json("text"), await seen(now), new Map());
  assert.equal(words(options.get("first")), now.replace('"n","text":"Wed"', '"n","text":"Tue"'));
  assert.equal(words(options.get("second")), now);
  assert.ok(!options.has("both"));
  for (const bad of ["__proto__", "constructor", "prototype"]) {
    const problem = json(bad);
    const live = await seen('{"nodes":[{"id":"n","' + bad + '":"Tue"}]}');
    assert.equal((await alternatives(problem, live, new Map())).options.size, 0);
  }
  assert.equal((await alternatives({ ...issue, kind: "json" }, await seen("Start\nTue\nEnd"), new Map())).options.size, 0);
});

test("an empty version is not deletion, which can remove only a file the conflict left", { tags: ["sync.conflict-safe-choice"] }, async () => {
  const empty = await seen("");
  const deleted: ConflictIssue = { ...issue, kind: "deleted", first: side("", empty.sum), second: side(null, null), anchor: null };
  assert.equal(words((await alternatives(deleted, empty, new Map())).options.get("first")), "");
  assert.equal((await alternatives(deleted, empty, new Map())).options.get("second")?.bytes, null);
  assert.equal((await alternatives(deleted, await seen(null), new Map())).options.get("first")?.bytes?.length, 0);
  assert.ok(!(await alternatives(deleted, await seen("typed"), new Map())).options.has("second"));
});

test("a binary choice requires the exact copies and never replaces a newer target", { tags: ["sync.conflict-safe-choice"] }, async () => {
  const a = await seen("A"), b = await seen("B");
  const binary: ConflictIssue = { ...issue, kind: "binary", anchor: null,
    first: { ...side(null, a.sum), copy: { path: "copy-a", sum: a.sum! } },
    second: { ...side(null, b.sum), copy: { path: "copy-b", sum: b.sum! } },
  };
  const copies = new Map([["copy-a", a], ["copy-b", b]]);
  const { options } = await alternatives(binary, a, copies);
  assert.equal(words(options.get("second")), "B");
  assert.equal(words(options.get("both")), "A");
  assert.ok(!(await alternatives(binary, await seen("new"), copies)).options.has("second"));
  copies.set("copy-b", await seen("newer"));
  assert.equal((await alternatives(binary, a, copies)).options.size, 0);
  copies.delete("copy-b");
  assert.equal((await alternatives(binary, a, copies)).options.size, 0);
});
