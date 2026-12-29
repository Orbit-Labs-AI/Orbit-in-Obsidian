import assert from "node:assert/strict";
import test from "node:test";
import { operation, shape, signal, text } from "../../../src/kernel/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { words } from "../../../src/shared/block/words.ts";
import { Questions, type AskResult } from "../../../src/modules/component/ask.ts";
import { archivedPath, blockBody, calledTable, headingsOf, locateBlockInTree, orbitBlocksOf, tableBlock, tableTarget } from "../../../src/modules/component/world.ts";

const sampleRead = operation({
  id: "demo.sample",
  feature: "demo.sample",
  does: "read",
  agent: "may",
  name: words("Sample", "示例"),
  what: words("Sample read", "示例读取"),
  input: shape({ filter: text(40) }),
  output: shape({ n: text(40) }),
});
const turned = signal<null>({ id: "demo.turned", feature: "demo.sample", name: words("Turned", "已变更") });

test("Questions shares one subscription for equal wants, batches to one frame, renews on signal, and stops when the last leaves", { tags: ["component.block"] }, () => {
  const followed: string[] = [];
  const tells: ((result: AskResult) => void)[] = [];
  const frames: (() => void)[] = [];
  const signalListeners = new Set<() => void>();
  let stopped = 0;

  const questions = new Questions(
    (ask, tell) => {
      followed.push(`${ask.read.id}:${JSON.stringify(ask.with)}`);
      tells.push(tell);
      return () => { stopped += 1; };
    },
    run => { frames.push(run); },
    (_sig, hear) => {
      signalListeners.add(hear);
      return () => { signalListeners.delete(hear); };
    },
  );

  const gotA: AskResult[] = [];
  const gotB: AskResult[] = [];
  const stopA = questions.near({ read: sampleRead, with: { filter: "open" }, renews: turned }, r => gotA.push(r));
  const stopB = questions.near({ read: sampleRead, with: { filter: "open" }, renews: turned }, r => gotB.push(r));

  assert.equal(followed.length, 1);
  assert.equal(questions.open, 1);

  tells[0]!({ ok: true, answer: { n: "1" } });
  tells[0]!({ ok: true, answer: { n: "2" } });
  assert.equal(gotA.length, 0, "coalesced until frame");
  assert.equal(frames.length, 1);
  frames.shift()!();
  assert.deepEqual(gotA, [{ ok: true, answer: { n: "2" } }]);
  assert.deepEqual(gotB, [{ ok: true, answer: { n: "2" } }]);

  const gotC: AskResult[] = [];
  const stopC = questions.near({ read: sampleRead, with: { filter: "open" }, renews: turned }, r => gotC.push(r));
  assert.deepEqual(gotC, [{ ok: true, answer: { n: "2" } }], "late subscriber gets cached value immediately");

  for (const listener of [...signalListeners]) listener();
  assert.equal(stopped, 1, "renews stops the old subscription");
  assert.equal(followed.length, 2, "renews starts a fresh subscription");
  tells[1]!({ ok: true, answer: { n: "3" } });
  frames.shift()!();
  assert.deepEqual(gotA.at(-1), { ok: true, answer: { n: "3" } });

  stopA();
  stopB();
  assert.equal(questions.open, 1);
  stopC();
  assert.equal(questions.open, 0);
  assert.equal(stopped, 2);
  assert.equal(signalListeners.size, 0);
});

test("table resolution names tables under headings, distinguishes two tables in one note, and respects archived paths", { tags: ["component.block"] }, () => {
  const md = [
    "# 东滩",
    "",
    "| 物种 | 数量 |",
    "| --- | ---: |",
    "| 黑腹滨鹬 | 14 |",
    "",
    "```orbit",
    "form: 东滩记录",
    "```",
    "",
    "| 日期 | 备注 |",
    "| --- | --- |",
    "| 2026-12-29 | 晴 |",
    "",
    "```orbit",
    "form: 备注记录",
    "```",
  ].join("\n") + "\n";

  const tree = parse(md);
  const blocks = orbitBlocksOf(tree);
  assert.equal(blocks.length, 2);
  assert.equal(blockBody(tree, blocks[0]!), "form: 东滩记录");

  const first = locateBlockInTree(tree, "form: 东滩记录", null)!;
  const second = locateBlockInTree(tree, "form: 备注记录", null)!;
  const t1 = tableBlock(tree, tree.locate(first).from, { table: "above" })!;
  const t2 = tableBlock(tree, tree.locate(second).from, { table: "above" })!;
  assert.notEqual(t1, t2);

  const target1 = tableTarget(tree, "Birds.md", "v1", t1, "zh")!;
  const target2 = tableTarget(tree, "Birds.md", "v1", t2, "zh")!;
  assert.equal(target1.target!.called, "“东滩”下面的表");
  assert.equal(target2.target!.called, "“东滩”下面的第 2 张表");
  assert.equal(calledTable(tree, t2, target2.table.columns, "en"), "the table no. 2 under “东滩”");

  assert.deepEqual(headingsOf(tree), [{ text: "东滩", level: 1, line: 0 }]);
  assert.equal(archivedPath("Archive/2025/Notes.md"), true);
  assert.equal(archivedPath("项目/归档/旧笔记.md"), true);
  assert.equal(archivedPath("Projects/Active.md"), false);
});
