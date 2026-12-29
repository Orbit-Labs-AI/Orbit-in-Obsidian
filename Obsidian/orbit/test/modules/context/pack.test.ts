import assert from "node:assert/strict";
import { test } from "node:test";
import { commentModule, createComment, replyTo } from "../../../src/contracts/comment.ts";
import {
  contextModule, packContext, privacy,
  type Ask, type ContextPacket, type PrivacyClassifier, type Visibility,
} from "../../../src/contracts/context.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { documentModule, ensureFile, files } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { asks, type Handle } from "../../../src/contracts/mention.ts";
import { createProject, projectModule } from "../../../src/contracts/project.ts";
import { createTask, taskModule, updateTask } from "../../../src/contracts/task.ts";
import {
  contract, digest, give, implement, offer, Refusal,
  type By, type Guard, type Key, type Module, type Operation, type Options, type Setup,
} from "../../../src/kernel/index.ts";
import { modules as registeredModules } from "../../../src/modules/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { hashOf, placeOf, spotOf } from "../../../src/shared/markdown/place.ts";
import { Device, World } from "../../kit/world/world.ts";
import { VaultFiles } from "../document/harness.ts";

interface HarnessOptions {
  readonly person?: string;
  readonly workspace?: "solo" | "team";
  readonly classify?: (target: Key, path?: string) => Visibility;
  readonly guard?: Guard;
}

async function openHarness(options: HarnessOptions = {}) {
  const world = new World(42);
  const person = options.person ?? "me";
  const workspace = options.workspace ?? "solo";
  const vault = new VaultFiles(() => Math.floor(world.now), () => undefined);

  const privacyMod: Module | null = options.classify ? {
    of: contract({
      id: "test-privacy",
      name: { zh: "测试隐私", en: "Test privacy" },
      gives: [give(privacy, { id: "test-privacy.classifier", feature: "context.privacy", data: {} })],
    }),
    load: async () => ({
      default: implement(
        contract({
          id: "test-privacy",
          name: { zh: "测试隐私", en: "Test privacy" },
          gives: [give(privacy, { id: "test-privacy.classifier", feature: "context.privacy", data: {} })],
        }),
        () => ({
          gives: {
            "test-privacy.classifier": {
              classify: (target: Key, path?: string) => options.classify!(target, path),
            } satisfies PrivacyClassifier,
          },
        }),
      ),
    }),
  } : null;

  const guardMod: Module | null = options.guard ? {
    of: contract({
      id: "test-guard",
      guards: true,
      name: { zh: "测试权限", en: "Test guard" },
    }),
    load: async () => ({
      default: implement(
        contract({
          id: "test-guard",
          guards: true,
          name: { zh: "测试权限", en: "Test guard" },
        }),
        () => ({ guard: options.guard! }),
      ),
    }),
  } : null;

  const editorMod: Module = { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") };
  const detailMod: Module = { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") };
  const docMod: Module = { of: documentModule, load: () => import("../../../src/modules/document/index.ts") };
  const projMod: Module = { of: projectModule, load: () => import("../../../src/modules/project/index.ts") };
  const taskMod: Module = { of: taskModule, load: () => import("../../../src/modules/task/index.ts") };
  const commentMod: Module = {
    of: commentModule,
    load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }),
  };
  const ctxMod: Module = { of: contextModule, load: () => import("../../../src/modules/context/index.ts") };

  const allModules: Module[] = [
    detailMod,
    editorMod,
    docMod,
    projMod,
    taskMod,
    commentMod,
    ctxMod,
    ...(privacyMod ? [privacyMod] : []),
    ...(guardMod ? [guardMod] : []),
  ];

  class TestDevice extends Device {
    override setup(): Setup {
      return {
        ...super.setup(),
        workspace: { kind: workspace, name: workspace === "solo" ? "Personal" : "Orbit Team" },
        services: [offer(files, vault.service)],
      };
    }
  }

  const device = new TestDevice(world, allModules, person);
  const orbit = await device.open();
  for (const mod of allModules) {
    await world.finish(orbit.part(mod.of.id).start());
  }

  const call = <I, O>(operation: Operation<I, O, any>, input: I, callOptions: Options = {}) =>
    world.finish(orbit.me.call(operation, input, callOptions));
  const as = (by: By, via = "agent") => <I, O>(operation: Operation<I, O, any>, input: I, callOptions: Options = {}) =>
    world.finish(orbit.as(by, via).call(operation, input, callOptions));

  const addNote = async (path: string, text: string) => {
    vault.seed(path, text);
    const { out } = await call(ensureFile, { path });
    return out.file;
  };

  return {
    world,
    device,
    orbit,
    vault,
    call,
    as,
    addNote,
    close: () => device.close(),
  };
}

function makeAsk(
  words: string,
  about: readonly [Handle, ...Handle[]],
  options: { readonly key?: string; readonly asker?: string; readonly toPerson?: string; readonly agent?: string } = {},
): Ask {
  const asker = options.asker ?? "me";
  const toPerson = options.toPerson ?? asker;
  const agent = options.agent ?? "alphaino";
  return asks({
    key: options.key ?? `send:${digest(words + JSON.stringify(about))}`,
    asker,
    words,
    names: [],
    to: [{ agent: { person: toPerson, agent }, wish: null }],
    about,
    answer: "reply",
  })[0]!;
}

function assertPacketAccounting(packet: ContextPacket): void {
  const counted = packet.words.length + packet.sources.reduce((sum, src) => sum + src.chars, 0);
  assert.equal(packet.used, counted, "packet.used must equal words.length + sum(source.chars)");
  assert.ok(packet.used <= packet.limit, `packet.used (${packet.used}) must not exceed limit (${packet.limit})`);
  assert.equal(packet.hasPrivate, packet.sources.some(src => src.private));
  packet.sources.forEach((src, index) => {
    assert.equal(src.id, `S${index + 1}`);
    assert.equal(src.chars, src.text.length);
    assert.ok(src.revision.length > 0);
    assert.ok(src.address.length > 0);
    assert.ok(src.title.length > 0);
  });
}

test("contextModule is registered in src/modules/index.ts", { tags: ["context.pack"] }, () => {
  const found = registeredModules.find(entry => entry.of.id === "context");
  assert.ok(found, "contextModule must be registered in src/modules/index.ts");
});

test("packs Chinese and English note passage with ancestor headings and bounded surrounding blocks", { tags: ["context.pack", "context.budget"] }, async () => {
  const env = await openHarness();
  try {
    const note = [
      "# Q4 预算复盘 Budget Review",
      "",
      "Overview paragraph before the section.",
      "",
      "## 研发成本 R&D Costs",
      "",
      "### 云服务支出 Cloud Spend",
      "",
      "Before paragraph: 上月实际支出为 12,400 元。",
      "",
      "Target paragraph: 本月估算总额为 48,900 元，同比上涨 312%，请确认这个数字是否把测试环境算重了。",
      "",
      "After paragraph: Next week we will reconcile invoices with finance.",
      "",
      "## 其他事项 Other Notes",
      "",
      "Unrelated tail paragraph.",
    ].join("\n");
    const file = await env.addNote("Finance/Q4 复盘.md", note);
    const tree = parse(note);
    const targetBlock = tree.roots.find(block => tree.source(block).includes("48,900"))!;
    const place = placeOf(tree, file, spotOf([targetBlock]));
    const seen = `${digest(note)}:${hashOf(tree, spotOf([targetBlock]))}`;

    const ask = makeAsk("@AlphainO 这个数字对吗？Is 48,900 double-counted?", [
      { on: { to: "place", place }, seen, words: tree.source(targetBlock), why: "here" },
    ]);

    const t0 = performance.now();
    const { out: packet } = await env.call(packContext, { ask, limit: 4_000 });
    const ms = performance.now() - t0;

    assertPacketAccounting(packet);
    assert.equal(packet.request, ask.request);
    assert.equal(packet.words, ask.words);

    const passage = packet.sources.find(s => s.kind === "passage");
    assert.ok(passage, "must include primary passage");
    assert.equal(passage.why, "here");
    assert.equal(passage.changed, false);
    assert.equal(passage.private, false);
    assert.match(passage.text, /48,900/);

    const headings = packet.sources.find(s => s.kind === "headings");
    assert.ok(headings, "must include headings above the passage");
    assert.equal(headings.why, "parent");
    assert.match(headings.text, /Q4 预算复盘/);
    assert.match(headings.text, /研发成本/);
    assert.match(headings.text, /云服务支出/);
    assert.doesNotMatch(headings.text, /其他事项/);

    const around = packet.sources.filter(s => s.kind === "around");
    assert.ok(around.length >= 1, "must include surrounding blocks");
    const aroundText = around.map(s => s.text).join("\n");
    assert.match(aroundText, /12,400/);
    assert.match(aroundText, /reconcile invoices/);
    assert.ok(ms < 1_000, `expected fast bilingual pack, took ${ms.toFixed(1)} ms`);
  } finally {
    await env.close();
  }
});

test("packs a Markdown table cell or row with its column headers intact", { tags: ["context.pack", "context.budget"] }, async () => {
  const env = await openHarness();
  try {
    const note = [
      "# 季度报价表 Pricing Table",
      "",
      "Intro before table.",
      "",
      "| 项目 Item | 数量 Qty | 单价 Price | 小计 Subtotal |",
      "| --- | ---: | ---: | ---: |",
      "| GPU 节点 | 4 | 3200 | 12800 |",
      "| 对象存储 | 10 | 180 | 9999 |",
      "| 带宽流量 | 2 | 500 | 1000 |",
      "",
      "Summary after table.",
    ].join("\n");
    const file = await env.addNote("Finance/Pricing.md", note);
    const tree = parse(note);
    const tableBlock = tree.roots.find(block => block.kind === "table")!;
    const storageRow = tableBlock.children[2]!;
    const subtotalCell = storageRow.children[3]!;
    const cellPlace = placeOf(tree, file, spotOf([subtotalCell]));

    const ask = makeAsk("@AlphainO is 9999 right for 对象存储?", [
      { on: { to: "place", place: cellPlace }, seen: digest(note), words: "9999", why: "here" },
    ]);

    const t0 = performance.now();
    const { out: packet } = await env.call(packContext, { ask, limit: 3_000 });
    const ms = performance.now() - t0;

    assertPacketAccounting(packet);
    const tableSource = packet.sources.find(s => s.kind === "table");
    assert.ok(tableSource, "table cell handle must produce a table source");
    assert.equal(tableSource.why, "here");
    assert.match(tableSource.text, /小计 Subtotal/);
    assert.match(tableSource.text, /对象存储/);
    assert.match(tableSource.text, /9999/);
    assert.ok(ms < 1_000, `expected fast table pack, took ${ms.toFixed(1)} ms`);
  } finally {
    await env.close();
  }
});

test("packs a passage from a 500 KB note within budget without mid-sentence truncation and names omitted remainder", { tags: ["context.pack", "context.budget"] }, async () => {
  const env = await openHarness();
  try {
    const sections: string[] = ["# Large Engineering Spec 大型技术文档"];
    const sentence = "This sentence describes a verified checkpoint in the distributed pipeline, and 这里的中文说明也同样完整。";
    const para = Array.from({ length: 10 }, () => sentence).join(" ");
    for (let i = 0; i < 650; i++) {
      if (i % 50 === 0) sections.push(`## Section ${i / 50 + 1} 章节${i / 50 + 1}`);
      if (i === 325) {
        sections.push("Target sentence in the middle: 关键校验值 K-9042 对应的预算为 77,500 美元。");
      } else {
        sections.push(`Paragraph ${i}: ${para}`);
      }
    }
    const longNote = sections.join("\n\n");
    const bytes = new TextEncoder().encode(longNote).byteLength;
    assert.ok(bytes >= 500_000, `fixture must be >= 500 KB, got ${bytes}`);

    const file = await env.addNote("Specs/BigSpec.md", longNote);
    const tree = parse(longNote);
    const target = tree.roots.find(b => tree.source(b).includes("K-9042"))!;
    const place = placeOf(tree, file, spotOf([target]));
    const ask = makeAsk("@AlphainO is K-9042 right?", [
      { on: { to: "place", place }, seen: digest(longNote), words: tree.source(target), why: "here" },
    ]);

    const t0 = performance.now();
    const { out: packet } = await env.call(packContext, { ask, limit: 6_000 });
    const ms = performance.now() - t0;

    assertPacketAccounting(packet);
    assert.ok(ms < 2_500, `500 KB note pack took ${ms.toFixed(1)} ms`);
    const passage = packet.sources.find(s => s.kind === "passage");
    assert.ok(passage && passage.text.includes("K-9042"));
    const headings = packet.sources.find(s => s.kind === "headings");
    assert.ok(headings && headings.text.includes("Section 7"));
    const tooLong = packet.omitted.find(o => o.why === "too-long");
    assert.ok(tooLong, "must name omitted remainder of 500 KB note as too-long");
    for (const src of packet.sources) {
      if (src.kind === "around") {
        assert.ok(src.text.endsWith("。") || src.text.endsWith(".") || src.text.startsWith("#"), "around blocks must be whole blocks, never cut mid-sentence");
      }
    }
  } finally {
    await env.close();
  }
});

test("reports deleted passages and deleted files as omitted gone, and marks changed sources with new state and revision", { tags: ["context.freshness", "context.pack"] }, async () => {
  const env = await openHarness();
  try {
    const v1 = [
      "# Release Notes",
      "",
      "First paragraph stays untouched across both revisions of the release document.",
      "",
      "The quarterly infrastructure forecast currently lists a draft figure of 100 thousand dollars for winter capacity.",
      "",
      "Third paragraph will be removed completely from the next revision of this release note.",
      "",
      "Closing footer stays untouched at the end of the document.",
    ].join("\n");
    const file = await env.addNote("Docs/Release.md", v1);
    const tree1 = parse(v1);
    const second = tree1.roots.find(b => tree1.source(b).includes("draft figure of 100"))!;
    const third = tree1.roots.find(b => tree1.source(b).includes("removed completely"))!;
    const secondPlace = placeOf(tree1, file, spotOf([second]));
    const thirdPlace = placeOf(tree1, file, spotOf([third]));
    const seenV1 = digest(v1);

    const v2 = [
      "# Release Notes",
      "",
      "First paragraph stays untouched across both revisions of the release document.",
      "",
      "The quarterly infrastructure forecast currently lists an updated figure of 250 thousand dollars for winter capacity.",
      "",
      "Closing footer stays untouched at the end of the document.",
    ].join("\n");
    env.vault.edit("Docs/Release.md", v2);

    const ask = makeAsk("@AlphainO check these two passages", [
      { on: { to: "place", place: secondPlace }, seen: seenV1, words: tree1.source(second), why: "here" },
      { on: { to: "place", place: thirdPlace }, seen: seenV1, words: tree1.source(third), why: "chosen" },
      { on: { to: "file", file: "file:doesnotexist" as Key<"file"> }, seen: null, words: null, why: "chosen" },
    ]);

    const { out: packet } = await env.call(packContext, { ask, limit: 5_000 });
    assertPacketAccounting(packet);

    const changedPassage = packet.sources.find(s => s.kind === "passage");
    assert.ok(changedPassage, "changed passage must still be included in its new state");
    assert.equal(changedPassage.changed, true);
    assert.equal(changedPassage.seen, seenV1);
    assert.notEqual(changedPassage.revision, seenV1);
    assert.match(changedPassage.text, /updated figure of 250/);

    const deletedPassage = packet.omitted.find(o => o.address === thirdPlace);
    assert.ok(deletedPassage, "deleted passage must be listed in omitted");
    assert.equal(deletedPassage.why, "gone");

    const missingFile = packet.omitted.find(o => o.address === "file:doesnotexist");
    assert.ok(missingFile, "missing file must be listed in omitted");
    assert.equal(missingFile.why, "gone");
  } finally {
    await env.close();
  }
});

test("packs a comment thread with replies and the passage or note it hangs on, and detects new replies", { tags: ["context.pack", "context.freshness"] }, async () => {
  const env = await openHarness();
  try {
    const note = [
      "# API Design",
      "",
      "## Rate Limits",
      "",
      "Requests are capped at 60 per minute per workspace.",
    ].join("\n");
    const file = await env.addNote("Design/API.md", note);
    const tree = parse(note);
    const para = tree.roots.find(b => tree.source(b).includes("60 per minute"))!;
    const place = placeOf(tree, file, spotOf([para]));

    const created = await env.call(createComment, { on: { item: file }, text: "Should we raise 60 to 120?" });
    const threadKey = created.out.thread;
    const seenBeforeReply = env.orbit.me.get(commentModule.collections![1]!, threadKey)!.$!.revision;
    await env.call(replyTo, { thread: threadKey, text: "同意，建议提到 120，同时保留突发上限。" });

    const ask = makeAsk("@AlphainO summarize this discussion", [
      { on: { to: "item", item: threadKey }, seen: seenBeforeReply, words: null, why: "here" },
      { on: { to: "place", place }, seen: digest(note), words: tree.source(para), why: "chosen" },
    ]);

    const t0 = performance.now();
    const { out: packet } = await env.call(packContext, { ask, limit: 6_000 });
    const ms = performance.now() - t0;

    assertPacketAccounting(packet);
    const threadSrc = packet.sources.find(s => s.kind === "thread");
    assert.ok(threadSrc, "thread source must be included");
    assert.equal(threadSrc.why, "here");
    assert.equal(threadSrc.changed, true, "new reply after seen must mark thread as changed");
    assert.match(threadSrc.text, /Should we raise 60 to 120/);
    assert.match(threadSrc.text, /建议提到 120/);

    const passageSrc = packet.sources.find(s => s.kind === "passage");
    assert.ok(passageSrc && passageSrc.text.includes("60 per minute"));
    assert.ok(ms < 1_000, `thread pack took ${ms.toFixed(1)} ms`);
  } finally {
    await env.close();
  }
});

test("packs a task with full description, state, dates, parent, project, direct relations and comments", { tags: ["context.pack", "context.budget"] }, async () => {
  const env = await openHarness();
  try {
    const projectNote = await env.addNote("Projects/Orbit.md", "# Orbit 2026\n\nUnified plugin roadmap.");
    const { out: { project } } = await env.call(createProject, { name: "Orbit Unified", note: projectNote });
    const { out: { tasks: [prereq] } } = await env.call(createTask, { title: "Freeze schema", project });
    const { out: { tasks: [related] } } = await env.call(createTask, { title: "Write migration notes", project });
    const { out: { tasks: [parentTask] } } = await env.call(createTask, {
      title: "Ship agent context",
      project,
      description: "Parent goal: reliable local context packing.",
    });
    const longDesc = "Detailed requirements:\n" + Array.from({ length: 80 }, (_, i) => `Step ${i + 1}: validate case ${i + 1} cleanly.`).join("\n");
    assert.ok(longDesc.length > 2_500);
    const { out: { tasks: [childTask] } } = await env.call(createTask, {
      title: "Build ag-pack",
      parent: parentTask!,
      project,
      status: "in-progress",
      priority: "high",
      start: "2026-12-28",
      due: "2026-12-31",
      estimate: 2,
      tags: ["agent", "context"],
      prerequisites: [prereq!],
      related: [related!],
      description: longDesc,
    });
    await env.call(createComment, { on: { item: childTask! }, text: "Don't forget 500 KB note timing." });

    const ask = makeAsk("@AlphainO what is still blocking this task?", [
      { on: { to: "item", item: childTask! }, seen: null, words: null, why: "here" },
    ]);

    const t0 = performance.now();
    const { out: packet } = await env.call(packContext, { ask, limit: 16_000 });
    const ms = performance.now() - t0;

    assertPacketAccounting(packet);
    const mainTask = packet.sources.find(s => s.kind === "task" && s.address === childTask);
    assert.ok(mainTask, "primary task source must be included");
    assert.equal(mainTask.why, "here");
    assert.match(mainTask.text, /Build ag-pack/);
    assert.match(mainTask.text, /in-progress/);
    assert.match(mainTask.text, /2026-12-31/);
    assert.match(mainTask.text, /Step 80/);
    assert.match(mainTask.text, /Freeze schema/);
    assert.match(mainTask.text, /Write migration notes/);

    const parentSrc = packet.sources.find(s => s.kind === "task" && s.address === parentTask);
    assert.ok(parentSrc, "parent task must be included as a parent source");
    assert.equal(parentSrc.why, "parent");

    const projectSrc = packet.sources.find(s => s.kind === "project" && s.address === project);
    assert.ok(projectSrc, "project must be included as a parent source");
    assert.equal(projectSrc.why, "parent");
    assert.match(projectSrc.text, /Orbit Unified/);

    const commentSrc = packet.sources.find(s => s.kind === "thread");
    assert.ok(commentSrc, "task comments must be included");
    assert.match(commentSrc.text, /500 KB note timing/);
    assert.ok(ms < 1_000, `task pack took ${ms.toFixed(1)} ms`);
  } finally {
    await env.close();
  }
});

test("marks private notes for the owner's own agent and refuses private or forbidden sources to others without leaking titles", { tags: ["context.privacy"] }, async () => {
  const secretTitle = "TopSecretSalaryPlan2026";
  const secretTaskTitle = "ConfidentialBoardReview";
  let secretFileKey: Key<"file"> | undefined;
  let secretTaskKey: Key<"task"> | undefined;

  const env = await openHarness({
    person: "alice",
    workspace: "team",
    classify: target => (target === secretFileKey ? "private" : "shared"),
    guard: {
      may: () => ({ yes: true }),
      sees: (by, of, id) => {
        if (by.person !== "alice" && of.id === "task.tasks" && id === secretTaskKey) return false;
        return true;
      },
    },
  });
  try {
    secretFileKey = await env.addNote(`Private/${secretTitle}.md`, "# Private\n\nMy private numbers: 42.");
    const { out: { tasks: [tKey] } } = await env.call(createTask, { title: secretTaskTitle, description: "Internal only." });
    secretTaskKey = tKey!;

    const ownerAsk = makeAsk("@AlphainO check my private note", [
      { on: { to: "file", file: secretFileKey }, seen: null, words: null, why: "here" },
    ], { asker: "alice", toPerson: "alice" });

    const { out: ownerPacket } = await env.as({ person: "alice", agent: { id: "alphaino" } })(packContext, {
      ask: ownerAsk,
      limit: 4_000,
    });
    assertPacketAccounting(ownerPacket);
    assert.equal(ownerPacket.hasPrivate, true);
    assert.equal(ownerPacket.sources.length, 1);
    assert.equal(ownerPacket.sources[0]!.private, true);
    assert.match(ownerPacket.sources[0]!.text, /My private numbers: 42/);

    const otherAsk = makeAsk("@AlphainO read these", [
      { on: { to: "file", file: secretFileKey }, seen: null, words: null, why: "here" },
      { on: { to: "item", item: secretTaskKey }, seen: null, words: null, why: "chosen" },
    ], { asker: "bob", toPerson: "bob" });

    const { out: otherPacket } = await env.as({ person: "bob", agent: { id: "alphaino" } })(packContext, {
      ask: otherAsk,
      limit: 4_000,
    });
    assertPacketAccounting(otherPacket);
    assert.equal(otherPacket.sources.length, 0);
    assert.equal(otherPacket.hasPrivate, false);
    const fileOmitted = otherPacket.omitted.find(o => o.address === secretFileKey);
    assert.ok(fileOmitted, "private file must be omitted for another person");
    assert.equal(fileOmitted.why, "not-allowed");
    assert.equal(fileOmitted.title, null, "not-allowed omission must never disclose title");
    assert.equal(fileOmitted.private, false, "not-allowed omission must not disclose private flag");

    const serialized = JSON.stringify(otherPacket);
    assert.doesNotMatch(serialized, new RegExp(secretTitle));
    assert.doesNotMatch(serialized, new RegExp(secretTaskTitle));
    assert.doesNotMatch(serialized, /My private numbers/);
    assert.doesNotMatch(serialized, /Internal only/);
  } finally {
    await env.close();
  }
});

test("refuses request words that exceed limit and refuses tampered ask digest", { tags: ["context.budget", "context.freshness"] }, async () => {
  const env = await openHarness();
  try {
    const file = await env.addNote("Note.md", "Short body.");
    const ask = makeAsk("@AlphainO this question is much longer than ten characters", [
      { on: { to: "file", file }, seen: null, words: null, why: "here" },
    ]);
    await assert.rejects(
      env.call(packContext, { ask, limit: 10 }),
      (error: unknown) => error instanceof Refusal && error.code === "too-long",
    );

    const tampered: Ask = { ...ask, digest: "0".repeat(43) };
    await assert.rejects(
      env.call(packContext, { ask: tampered, limit: 1_000 }),
      (error: unknown) => error instanceof Refusal && error.code === "invalid",
    );
  } finally {
    await env.close();
  }
});

test("detects task edits after seen and returns the new state with changed=true and updated revision", { tags: ["context.freshness"] }, async () => {
  const env = await openHarness();
  try {
    const { out: { tasks: [taskKey] } } = await env.call(createTask, { title: "Draft report", description: "Version 1" });
    const firstAsk = makeAsk("@AlphainO review", [
      { on: { to: "item", item: taskKey! }, seen: null, words: null, why: "here" },
    ]);
    const { out: firstPacket } = await env.call(packContext, { ask: firstAsk, limit: 4_000 });
    const rev1 = firstPacket.sources[0]!.revision;

    await env.call(updateTask, { tasks: [taskKey!], set: { description: "Version 2 with updated figures" } });

    const secondAsk = makeAsk("@AlphainO review again", [
      { on: { to: "item", item: taskKey! }, seen: rev1, words: null, why: "here" },
    ]);
    const { out: secondPacket } = await env.call(packContext, { ask: secondAsk, limit: 4_000 });
    assertPacketAccounting(secondPacket);
    assert.equal(secondPacket.sources[0]!.changed, true);
    assert.equal(secondPacket.sources[0]!.seen, rev1);
    assert.notEqual(secondPacket.sources[0]!.revision, rev1);
    assert.match(secondPacket.sources[0]!.text, /Version 2 with updated figures/);
  } finally {
    await env.close();
  }
});
