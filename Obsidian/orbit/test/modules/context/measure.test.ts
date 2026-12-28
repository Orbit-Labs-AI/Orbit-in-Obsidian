import assert from "node:assert/strict";
import { test } from "node:test";
import { commentModule, createComment, replyTo } from "../../../src/contracts/comment.ts";
import { contextModule, packContext } from "../../../src/contracts/context.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { documentModule, ensureFile, files } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { asks, type Handle } from "../../../src/contracts/mention.ts";
import { createProject, projectModule } from "../../../src/contracts/project.ts";
import { createTask, taskModule } from "../../../src/contracts/task.ts";
import { digest, offer, type Module, type Setup } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts";
import { Device, World } from "../../kit/world/world.ts";
import { VaultFiles } from "../document/harness.ts";

interface Measurement {
  readonly scenario: string;
  readonly ms: number;
  readonly usedChars: number;
  readonly limitChars: number;
  readonly sources: number;
  readonly omitted: number;
}

test("measures wall time and packet size across all six required real-kernel scenarios", { tags: ["context.pack", "context.budget", "context.freshness"] }, async t => {
  const world = new World(101);
  const vault = new VaultFiles(() => Math.floor(world.now), () => undefined);
  const allModules: Module[] = [
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
    { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
    { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) },
    { of: contextModule, load: () => import("../../../src/modules/context/index.ts") },
  ];

  class MeasureDevice extends Device {
    override setup(): Setup {
      return {
        ...super.setup(),
        workspace: { kind: "solo", name: "Measure" },
        services: [offer(files, vault.service)],
      };
    }
  }

  const device = new MeasureDevice(world, allModules, "me");
  const orbit = await device.open();
  for (const mod of allModules) await world.finish(orbit.part(mod.of.id).start());

  const makeAsk = (words: string, about: readonly [Handle, ...Handle[]]) =>
    asks({
      key: `m:${digest(words + JSON.stringify(about))}`,
      asker: "me",
      words,
      names: [],
      to: [{ agent: { person: "me", agent: "alphaino" }, wish: null }],
      about,
      answer: "reply",
    })[0]!;

  const addNote = async (path: string, text: string) => {
    vault.seed(path, text);
    return (await world.finish(orbit.me.call(ensureFile, { path }))).out.file;
  };

  const results: Measurement[] = [];
  const runCase = async (scenario: string, words: string, about: readonly [Handle, ...Handle[]], limit: number) => {
    const ask = makeAsk(words, about);
    const t0 = performance.now();
    const { out } = await world.finish(orbit.me.call(packContext, { ask, limit }));
    const ms = Number((performance.now() - t0).toFixed(2));
    assert.ok(out.used <= out.limit);
    results.push({
      scenario,
      ms,
      usedChars: out.used,
      limitChars: out.limit,
      sources: out.sources.length,
      omitted: out.omitted.length,
    });
    return out;
  };

  try {
    const bilingual = [
      "# Q4 预算复盘 Budget Review",
      "",
      "## 研发成本 R&D",
      "",
      "Previous month spend was 12,400 CNY.",
      "",
      "本月估算总额为 48,900 元，同比上涨 312%，请核对是否重复计入测试集群。",
      "",
      "Next week finance will reconcile final invoices.",
    ].join("\n");
    const fBi = await addNote("Finance/Bilingual.md", bilingual);
    const tBi = parse(bilingual);
    const pBi = placeOf(tBi, fBi, spotOf([tBi.roots.find(b => tBi.source(b).includes("48,900"))!]));
    const rBi = await runCase("bilingual-note", "@AlphainO 这个数字对吗？", [{ on: { to: "place", place: pBi }, seen: digest(bilingual), words: null, why: "here" }], 4_000);
    assert.ok(rBi.sources.some(s => s.kind === "passage") && rBi.sources.some(s => s.kind === "headings"));

    const tableNote = [
      "# 报价表 Pricing",
      "",
      "| 项目 Item | 数量 Qty | 单价 Price | 小计 Subtotal |",
      "| --- | ---: | ---: | ---: |",
      "| GPU 节点 | 4 | 3200 | 12800 |",
      "| 对象存储 | 10 | 180 | 9999 |",
      "| 带宽流量 | 2 | 500 | 1000 |",
    ].join("\n");
    const fTab = await addNote("Finance/Table.md", tableNote);
    const tTab = parse(tableNote);
    const cell = tTab.roots.find(b => b.kind === "table")!.children[2]!.children[3]!;
    const pTab = placeOf(tTab, fTab, spotOf([cell]));
    const rTab = await runCase("table-cell", "@AlphainO is 9999 right?", [{ on: { to: "place", place: pTab }, seen: digest(tableNote), words: "9999", why: "here" }], 3_000);
    assert.ok(rTab.sources.some(s => s.kind === "table" && s.text.includes("小计 Subtotal")));

    const sentence = "Distributed verification checkpoint text for benchmark measurement with 完整中文段落内容。";
    const bigPara = Array.from({ length: 10 }, () => sentence).join(" ");
    const bigParts: string[] = ["# Large 500KB Spec 大型文档"];
    for (let i = 0; i < 650; i++) {
      if (i % 50 === 0) bigParts.push(`## Section ${i / 50 + 1} 章节${i / 50 + 1}`);
      bigParts.push(i === 325 ? "Middle target passage: 校验值 K-9042 对应预算 77,500 美元。" : `Block ${i}: ${bigPara}`);
    }
    const bigNote = bigParts.join("\n\n");
    assert.ok(new TextEncoder().encode(bigNote).byteLength >= 500_000);
    const fBig = await addNote("Specs/500KB.md", bigNote);
    const tBig = parse(bigNote);
    const pBig = placeOf(tBig, fBig, spotOf([tBig.roots.find(b => tBig.source(b).includes("K-9042"))!]));
    const rBig = await runCase("long-note-500kb", "@AlphainO check K-9042", [{ on: { to: "place", place: pBig }, seen: digest(bigNote), words: null, why: "here" }], 6_000);
    assert.ok(rBig.sources.some(s => s.kind === "passage") && rBig.omitted.some(o => o.why === "too-long"));

    const v1 = "# Draft\n\nStable intro paragraph.\n\nPassage to be deleted from note.\n\nStable ending paragraph.";
    const fDel = await addNote("Docs/Deleted.md", v1);
    const tDel = parse(v1);
    const pDel = placeOf(tDel, fDel, spotOf([tDel.roots[2]!]));
    vault.edit("Docs/Deleted.md", "# Draft\n\nStable intro paragraph.\n\nStable ending paragraph.");
    const rDel = await runCase("deleted-passage", "@AlphainO check deleted line", [{ on: { to: "place", place: pDel }, seen: digest(v1), words: null, why: "here" }], 4_000);
    assert.ok(rDel.omitted.some(o => o.address === pDel && o.why === "gone"));

    const c1 = await world.finish(orbit.me.call(createComment, { on: { item: fBi }, text: "Please double-check 48,900." }));
    await world.finish(orbit.me.call(replyTo, { thread: c1.out.thread, text: "已复核账单，测试集群确实重复计入了 18,000 元。" }));
    await world.finish(orbit.me.call(replyTo, { thread: c1.out.thread, text: "Confirmed: actual spend is 30,900." }));
    const rThr = await runCase("thread-with-replies", "@AlphainO summarize thread", [{ on: { to: "item", item: c1.out.thread }, seen: null, words: null, why: "here" }], 6_000);
    assert.ok(rThr.sources.some(s => s.kind === "thread") && rThr.sources.some(s => s.kind === "note" && s.why === "parent"));

    const { out: { project } } = await world.finish(orbit.me.call(createProject, { name: "Orbit Unified" }));
    const { out: { tasks: [parentTask] } } = await world.finish(orbit.me.call(createTask, { title: "Ship agent context", project }));
    const { out: { tasks: [childTask] } } = await world.finish(orbit.me.call(createTask, {
      title: "Build ag-pack",
      parent: parentTask!,
      project,
      status: "in-progress",
      due: "2026-12-31",
      description: "Implement local context packing with strict budget and privacy rules.",
    }));
    await world.finish(orbit.me.call(createComment, { on: { item: childTask! }, text: "Verified on real kernel." }));
    const rTask = await runCase("task-parent-project", "@AlphainO what is left?", [{ on: { to: "item", item: childTask! }, seen: null, words: null, why: "here" }], 8_000);
    assert.ok(rTask.sources.some(s => s.kind === "task" && s.why === "here"));
    assert.ok(rTask.sources.some(s => s.kind === "task" && s.why === "parent"));
    assert.ok(rTask.sources.some(s => s.kind === "project" && s.why === "parent"));
    assert.ok(rTask.sources.some(s => s.kind === "thread"));

    for (const row of results) {
      t.diagnostic(`${row.scenario}: ${row.ms}ms, ${row.usedChars}/${row.limitChars} chars, ${row.sources} sources, ${row.omitted} omitted`);
    }
    assert.equal(results.length, 6);
  } finally {
    await device.close();
  }
});
