import assert from "node:assert/strict";
import { test } from "node:test";
import type { CellTable, Here, Kind } from "../../../src/contracts/component.ts";
import { contentsKind } from "../../../src/contracts/genui.ts";
import { contentsCode } from "../../../src/modules/genui/contents.ts";
import { read } from "../../../src/shared/block/read.ts";
import { place } from "../../../src/shared/block/place.ts";

const kinds: Kind[] = [{ ...contentsKind.data, ...contentsCode }];
const here: Here = { note: "Birds.md", archived: false, workspace: "alone", me: "ada", myAgents: [], today: "2026-12-29", language: "en", nameOf: id => id };
function parsed(source: string, table: CellTable | null = null) {
  const act = () => null;
  return place(read(source, { kinds, workspace: here.workspace, act, acts: () => [] }), here, {
    act, names: () => null, table: () => table && { table, target: null },
  });
}

test("genui.contents follows the shallowest level and keeps repeated headings distinct by line", () => {
  const block = parsed("contents: Birds\ndepth: 2");
  assert.deepEqual(block.findings, []);
  assert.deepEqual(block.kind?.wants(block.values, here), { headings: true });
  const headings = [2, 3, 4, 2].map((level, line) => ({ level, line, text: "Birds" }));
  const part = block.kind?.shows(block.values, { headings, table: null, answer: null }, here, block.title).parts[0];
  assert.ok(part?.part === "outline");
  assert.deepEqual(part.items.map(item => [item.level, item.line]), [[0, 0], [1, 1], [0, 3]]);
  assert.equal(new Set(part.items.map(item => item.id)).size, 3);
});
