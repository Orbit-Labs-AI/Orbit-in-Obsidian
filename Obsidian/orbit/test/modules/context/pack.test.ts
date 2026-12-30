import assert from "node:assert/strict";
import { test } from "node:test";
import { assertSteps, countSteps } from "../../kit/count-steps.ts";
import { comments, createComment, replyTo, threads, type CommentKey, type ThreadKey } from "../../../src/contracts/comment.ts";
import type { Wrote } from "../../../src/contracts/identity.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts";
import { proofStandIn, type ProofStandInAnswer } from "../../../src/shared/record-proof.ts";
import { makeAsk, openHarness, proofIdentity } from "./harness.ts";
import { contextModule, type Ask, type ContextPacket } from "../../../src/contracts/context.ts";
import { createTask, updateTask } from "../../../src/contracts/task.ts";
import { Refusal, type Key } from "../../../src/kernel/index.ts";
import { modules as registeredModules } from "../../../src/modules/index.ts";

function assertPacketAccounting(packet: ContextPacket): void {
  assert.equal(packet.used, JSON.stringify(packet).length);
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

test("packs Chinese and English note passage with ancestor headings and bounded surrounding blocks", { tags: ["context.pack", "context.budget"] }, async t => {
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
    const seen = await env.version(file);

    const ask = makeAsk("@AlphainO 这个数字对吗？Is 48,900 double-counted?", [
      { on: { to: "place", place }, seen, words: tree.source(targetBlock), why: "here" },
    ]);

    const steps = countSteps();
    const packet = await env.pack(ask, 4_000);
    const cost = steps();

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
    assertSteps(t, cost, 20_000, "packing a passage in two languages");
  } finally {
    await env.close();
  }
});

test("packs a Markdown table cell or row with its column headers intact", { tags: ["context.pack", "context.budget"] }, async t => {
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
      { on: { to: "place", place: cellPlace }, seen: await env.version(file), words: "9999", why: "here" },
    ]);

    const steps = countSteps();
    const packet = await env.pack(ask, 3_000);
    const cost = steps();

    assertPacketAccounting(packet);
    const tableSource = packet.sources.find(s => s.kind === "table");
    assert.ok(tableSource, "table cell handle must produce a table source");
    assert.equal(tableSource.why, "here");
    assert.match(tableSource.text, /小计 Subtotal/);
    assert.match(tableSource.text, /对象存储/);
    assert.match(tableSource.text, /9999/);
    assertSteps(t, cost, 20_000, "packing a table");
  } finally {
    await env.close();
  }
});

test("packs a passage from a 500 KB note within budget without mid-sentence truncation and names omitted remainder", { tags: ["context.pack", "context.budget"] }, async t => {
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
      { on: { to: "place", place }, seen: await env.version(file), words: tree.source(target), why: "here" },
    ]);

    const steps = countSteps();
    const packet = await env.pack(ask, 6_000);
    const cost = steps();

    assertPacketAccounting(packet);
    assertSteps(t, cost, 3_000_000, "packing from a note of 500 KB");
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
    const seenV1 = await env.version(file);

    const v2 = [
      "# Release Notes",
      "",
      "First paragraph stays untouched across both revisions of the release document.",
      "",
      "The quarterly infrastructure forecast currently lists an updated figure of 250 thousand dollars for winter capacity.",
      "",
      "Closing footer stays untouched at the end of the document.",
    ].join("\n");
    env.edit("Docs/Release.md", v2);

    const ask = makeAsk("@AlphainO check these two passages", [
      { on: { to: "place", place: secondPlace }, seen: seenV1, words: tree1.source(second), why: "here" },
      { on: { to: "place", place: thirdPlace }, seen: seenV1, words: tree1.source(third), why: "chosen" },
      { on: { to: "file", file: "file:doesnotexist" as Key<"file"> }, seen: null, words: null, why: "chosen" },
    ]);

    const packet = await env.pack(ask, 5_000);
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

test("packs a comment thread with replies and the passage or note it hangs on, and detects new replies", { tags: ["context.pack", "context.freshness"] }, async t => {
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
    const seenBeforeReply = env.orbit.me.get(threads, threadKey)!.$.revision;
    await env.call(replyTo, { thread: threadKey, text: "同意，建议提到 120，同时保留突发上限。" });

    const ask = makeAsk("@AlphainO summarize this discussion", [
      { on: { to: "item", item: threadKey }, seen: seenBeforeReply, words: null, why: "here" },
      { on: { to: "place", place }, seen: await env.version(file), words: tree.source(para), why: "chosen" },
    ]);

    const steps = countSteps();
    const packet = await env.pack(ask, 6_000);
    const cost = steps();

    assertPacketAccounting(packet);
    const threadSrc = packet.sources.find(s => s.kind === "thread");
    assert.ok(threadSrc, "thread source must be included");
    assert.equal(threadSrc.why, "here");
    assert.equal(threadSrc.changed, true, "new reply after seen must mark thread as changed");
    assert.match(threadSrc.text, /Should we raise 60 to 120/);
    assert.match(threadSrc.text, /建议提到 120/);

    const passageSrc = packet.sources.find(s => s.kind === "passage");
    assert.ok(passageSrc && passageSrc.text.includes("60 per minute"));
    assertSteps(t, cost, 27_000, "packing a thread");
  } finally {
    await env.close();
  }
});

test("packs a task with full description, state, dates, parent, project, direct relations and comments", { tags: ["context.pack", "context.budget"] }, async t => {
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

    const steps = countSteps();
    const packet = await env.pack(ask, 16_000);
    const cost = steps();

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
    assertSteps(t, cost, 40_000, "packing a task");
  } finally {
    await env.close();
  }
});

test("a comment in a team names its author only when the proof credits the stamp, and keeps the words of a forged one", { tags: ["context.pack", "context.privacy"] }, async t => {
  const rule: { answer: (wrote: Wrote) => ProofStandInAnswer | undefined } = { answer: () => undefined };
  const env = await openHarness({
    person: "alice", workspace: "team", shared: true,
    extra: [proofIdentity("alice", proofStandIn(wrote => rule.answer(wrote)))],
  });
  t.after(env.close);
  const task = (await env.call(createTask, { title: "Check the fee table" })).out.tasks[0]!;
  const bob = env.orbit.as({ person: "bob" }, "window");
  const signed = (await env.world.finish(bob.call(createComment, { on: { item: task }, text: "Signed words" }))).out.comment;
  const forged = (await env.world.finish(bob.call(createComment, { on: { item: task }, text: "Forged words" }))).out.comment;
  const oldThread = "thread:oldimport01" as ThreadKey, oldComment = "comment:oldimport01" as CommentKey;
  const origin = { from: "dev23", place: "old.md", at: "2026-09-01T10:00:00.000Z", by: { person: "bob" }, made: { by: { person: "bob" }, at: "2026-09-01T10:00:00.000Z" } };
  const threadSet = { on: task, anchors: [], last: oldComment };
  const commentSet = { thread: oldThread, after: null, said: { text: "Old words", names: [] } };
  const oldOf = async (values: unknown) => ({ ...origin, sum: await env.orbit.store.hash([origin.place, origin.by, origin.at, origin.made, values]) });
  await env.world.finish(env.orbit.store.commit({ by: origin.by, via: "window", op: createComment.id, do: [
    { in: threads.id, id: oldThread, made: true, seen: [], set: threadSet, old: await oldOf(threadSet) },
    { in: comments.id, id: oldComment, made: true, seen: [], set: commentSet, old: await oldOf(commentSet) },
  ] }));
  const forgedAct = env.orbit.me.get(comments, forged)!.$.made.act;
  rule.answer = wrote => wrote.old ? { state: "unproven", why: "old" } : wrote.act === forgedAct ? { state: "unproven", why: "unsigned" } : undefined;
  const packet = await env.pack(makeAsk("?", [{ on: { to: "item", item: task }, why: "here", seen: null, words: null }], { asker: "alice", toPerson: "alice" }), 8_000);
  const lines = packet.sources.filter(s => s.kind === "thread").flatMap(s => s.text.split("\n"));
  const headerFor = (words: string) => {
    const at = lines.indexOf(words);
    assert.ok(at > 0, "the packet keeps the words: " + words);
    return lines[at - 1]!;
  };
  assert.match(headerFor("Signed words"), /\[comment:[^\]]+\] bob \(/);
  assert.match(headerFor("Forged words"), /\[comment:[^\]]+\] unknown author \(/);
  assert.doesNotMatch(headerFor("Forged words"), /bob/);
  assert.match(headerFor("Old words"), /\[comment:[^\]]+\] bob \(/);
  assert.ok(signed && forged);
});

test("marks private notes for the owner's own agent and refuses private or forbidden sources to others without leaking titles", { tags: ["context.privacy"] }, async () => {
  const secretTitle = "TopSecretSalaryPlan2026";
  const secretTaskTitle = "ConfidentialBoardReview";
  let secretFileKey: Key<"file"> | undefined;
  let secretTaskKey: Key<"task"> | undefined;

  const env = await openHarness({
    person: "alice",
    workspace: "team",
    shared: true,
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
    secretFileKey = await env.addNote(`Plans/${secretTitle}.md`, "# Private\n\nMy private numbers: 42.");
    const { out: { tasks: [tKey] } } = await env.call(createTask, { title: secretTaskTitle, description: "Internal only." });
    secretTaskKey = tKey!;

    const ownerAsk = makeAsk("@AlphainO check my private note", [
      { on: { to: "file", file: secretFileKey }, seen: null, words: null, why: "here" },
    ], { asker: "alice", toPerson: "alice" });

    const ownerPacket = await env.pack(ownerAsk, 4_000, env.orbit.as({ person: "alice", agent: { id: "alphaino" } }, "agent"));
    assertPacketAccounting(ownerPacket);
    assert.equal(ownerPacket.hasPrivate, true);
    assert.equal(ownerPacket.sources.length, 1);
    assert.equal(ownerPacket.sources[0]!.private, true);
    assert.match(ownerPacket.sources[0]!.text, /My private numbers: 42/);

    const otherAsk = makeAsk("@AlphainO read these", [
      { on: { to: "file", file: secretFileKey }, seen: null, words: null, why: "here" },
      { on: { to: "item", item: secretTaskKey }, seen: null, words: null, why: "chosen" },
    ], { asker: "bob", toPerson: "bob" });

    const otherPacket = await env.pack(otherAsk, 4_000, env.orbit.as({ person: "bob", agent: { id: "alphaino" } }, "agent"));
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
      env.pack(ask, 10),
      (error: unknown) => error instanceof Refusal && error.code === "too-long",
    );

    const tampered: Ask = { ...ask, digest: "0".repeat(43) };
    await assert.rejects(
      env.pack(tampered, 1_000),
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
    const firstPacket = await env.pack(firstAsk, 4_000);
    const rev1 = firstPacket.sources[0]!.revision;

    await env.call(updateTask, { tasks: [taskKey!], set: { description: "Version 2 with updated figures" } });

    const secondAsk = makeAsk("@AlphainO review again", [
      { on: { to: "item", item: taskKey! }, seen: rev1, words: null, why: "here" },
    ]);
    const secondPacket = await env.pack(secondAsk, 4_000);
    assertPacketAccounting(secondPacket);
    assert.equal(secondPacket.sources[0]!.changed, true);
    assert.equal(secondPacket.sources[0]!.seen, rev1);
    assert.notEqual(secondPacket.sources[0]!.revision, rev1);
    assert.match(secondPacket.sources[0]!.text, /Version 2 with updated figures/);
  } finally {
    await env.close();
  }
});
