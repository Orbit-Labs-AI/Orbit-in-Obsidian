import assert from "node:assert/strict";
import { test } from "node:test";
import { createComment, replyTo } from "../../../src/contracts/comment.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts";
import { Packet } from "../../../src/modules/context/budget.ts";
import { makeAsk, openHarness } from "./harness.ts";
import type { ContextPacket } from "../../../src/contracts/context.ts";
import { createTask, taskModule } from "../../../src/contracts/task.ts";
import { switchModule, type Key } from "../../../src/kernel/index.ts";

function assertInvariants(packet: ContextPacket): void {
  assert.equal(packet.used, JSON.stringify(packet).length);
  assert.ok(packet.used <= packet.limit);
  assert.equal(packet.hasPrivate, packet.sources.some(s => s.private));
  for (const item of packet.omitted) {
    if (item.why === "not-allowed") {
      assert.equal(item.title, null);
      assert.equal(item.private, false);
      assert.equal(item.detail, "not allowed");
    }
  }
}

test("whole 500 KB file handle fits leading whole blocks without mid-sentence cuts and names omitted tail", { tags: ["context.budget"] }, async () => {
  const env = await openHarness();
  try {
    const blocks = Array.from(
      { length: 700 },
      (_, i) => `Paragraph ${i + 1}: Deterministic verification text for block ${i + 1} with 完整中文结尾。`,
    );
    const body = blocks.join("\n\n");
    assert.ok(new TextEncoder().encode(body).byteLength >= 50_000);
    const file = await env.addNote("Docs/WholeLong.md", body);
    const ask = makeAsk("@AlphainO summarize", [
      { on: { to: "file", file }, seen: await env.version(file), words: null, why: "here" },
    ]);
    const packet = await env.pack(ask, 1_500);
    assertInvariants(packet);
    assert.equal(packet.sources.length, 1);
    assert.equal(packet.sources[0]!.kind, "note");
    assert.ok(packet.sources[0]!.text.endsWith("完整中文结尾。"));
    const omitted = packet.omitted.find(o => o.address === file && o.why === "too-long");
    assert.ok(omitted, "must name omitted remainder of whole note");
  } finally {
    await env.close();
  }
});

test("single atomic block larger than remaining budget is omitted as too-long instead of sliced mid-sentence", { tags: ["context.budget"] }, async () => {
  const env = await openHarness();
  try {
    const hugeParagraph = "Alpha ".repeat(300) + "end.";
    const file = await env.addNote("Docs/Atomic.md", hugeParagraph);
    const tree = parse(hugeParagraph);
    const place = placeOf(tree, file, spotOf([tree.roots[0]!]));
    const ask = makeAsk("@AlphainO check", [
      { on: { to: "place", place }, seen: null, words: null, why: "here" },
    ]);
    const packet = await env.pack(ask, 300);
    assertInvariants(packet);
    assert.equal(packet.sources.length, 0);
    const omitted = packet.omitted.find(o => o.why === "too-long");
    assert.ok(omitted, "oversized atomic block must be omitted as too-long");
  } finally {
    await env.close();
  }
});

test("ambiguous duplicated passage is omitted as changed rather than guessed", { tags: ["context.freshness"] }, async () => {
  const env = await openHarness();
  try {
    const v1 = [
      "# Log",
      "",
      "Unique lead paragraph explaining the experiment setup.",
      "",
      "Repeated checkpoint value is 42.",
      "",
      "Unique tail paragraph closing the experiment.",
    ].join("\n");
    const file = await env.addNote("Docs/Dup.md", v1);
    const tree1 = parse(v1);
    const mid = tree1.roots[2]!;
    const place = placeOf(tree1, file, spotOf([mid]));

    const v2 = [
      "# Log",
      "",
      "Different intro paragraph.",
      "",
      "Repeated checkpoint value is 42.",
      "",
      "Separator paragraph.",
      "",
      "Repeated checkpoint value is 42.",
      "",
      "Different outro paragraph.",
    ].join("\n");
    const seen = await env.version(file);
    env.edit("Docs/Dup.md", v2);

    const ask = makeAsk("@AlphainO which one?", [
      { on: { to: "place", place }, seen, words: tree1.source(mid), why: "here" },
    ]);
    const packet = await env.pack(ask, 4_000);
    assertInvariants(packet);
    assert.equal(packet.sources.length, 0);
    const omitted = packet.omitted.find(o => o.address === place);
    assert.ok(omitted);
    assert.equal(omitted.why, "changed");
  } finally {
    await env.close();
  }
});

test("huge table under tight budget preserves header and whole rows and names omitted rows", { tags: ["context.budget", "context.pack"] }, async () => {
  const env = await openHarness();
  try {
    const rows = [
      "| Region | Metric | Value |",
      "| --- | --- | ---: |",
      ...Array.from({ length: 40 }, (_, i) => `| Region-${i + 1} | Latency | ${100 + i}ms |`),
    ];
    const note = `# Metrics\n\n${rows.join("\n")}`;
    const file = await env.addNote("Docs/Table.md", note);
    const tree = parse(note);
    const table = tree.roots.find(b => b.kind === "table")!;
    const place = placeOf(tree, file, spotOf([table]));
    const ask = makeAsk("@AlphainO inspect latency", [
      { on: { to: "place", place }, seen: await env.version(file), words: null, why: "here" },
    ]);
    const packet = await env.pack(ask, 850);
    assertInvariants(packet);
    const tableSrc = packet.sources.find(s => s.kind === "table");
    assert.ok(tableSrc);
    assert.match(tableSrc.text, /\| Region \| Metric \| Value \|/);
    assert.ok(tableSrc.text.split("\n").every((line: string) => line.startsWith("|") && line.endsWith("|")));
    assert.ok(packet.omitted.some(o => o.kind === "table" && o.why === "too-long"));
  } finally {
    await env.close();
  }
});

test("long comment thread under tight budget keeps root, focal comment, and newest replies and names omitted ones", { tags: ["context.budget", "context.pack"] }, async () => {
  const env = await openHarness();
  try {
    const { out: { tasks: [taskKey] } } = await env.call(createTask, { title: "Audit budget" });
    const first = await env.call(createComment, { on: { item: taskKey! }, text: "Root question about Q4 totals." });
    const threadKey = first.out.thread;
    let focalComment = first.out.comment;
    for (let i = 1; i <= 8; i++) {
      const r = await env.call(replyTo, {
        thread: threadKey,
        text: `Reply ${i}: ${"detail ".repeat(35)}end-${i}.`,
      });
      if (i === 3) focalComment = r.out.comment;
    }

    const ask = makeAsk("@AlphainO review reply 3", [
      { on: { to: "item", item: focalComment }, seen: null, words: null, why: "here" },
    ]);
    const packet = await env.pack(ask, 1_550);
    assertInvariants(packet);
    const threadSrc = packet.sources.find(s => s.kind === "thread");
    assert.ok(threadSrc);
    assert.match(threadSrc.text, /Root question/);
    assert.match(threadSrc.text, /\[focus\]/);
    assert.match(threadSrc.text, /Reply 8:/);
    assert.ok(packet.omitted.some(o => o.kind === "thread" && o.why === "too-long"));

    assert.ok(
      packet.sources.some(s => s.kind === "task" && s.address === taskKey)
      || packet.omitted.some(o => o.address === taskKey && o.why === "too-long"),
      "parent task must either fit or be explicitly named as too-long",
    );

    const roomy = await env.pack(ask, 4_000);
    assertInvariants(roomy);
    const parentTask = roomy.sources.find(s => s.kind === "task" && s.address === taskKey);
    assert.ok(parentTask, "comment on a task must pull the task as parent when budget allows");
    assert.equal(parentTask.why, "parent");
  } finally {
    await env.close();
  }
});

test("a known shared team note reaches its packet without a private mark", { tags: ["context.privacy"] }, async () => {
  const env = await openHarness({ person: "alice", workspace: "team", shared: true });
  try {
    const file = await env.addNote("Team/Shared.md", "# Draft\n\nTeam draft note.");
    const ask = makeAsk("@AlphainO read draft", [
      { on: { to: "file", file }, seen: null, words: null, why: "here" },
    ], { asker: "alice", toPerson: "alice" });
    const packet = await env.pack(ask, 4_000, env.orbit.as({ person: "alice", agent: { id: "alphaino" } }, "agent"));
    assertInvariants(packet);
    assert.equal(packet.hasPrivate, false);
    assert.equal(packet.sources[0]!.private, false);
  } finally {
    await env.close();
  }
});

test("team workspace defaults unknown note visibility to private and hides forbidden parents or projects of a visible task", { tags: ["context.privacy"] }, async () => {
  const hiddenParentTitle = "SecretExecutiveParent";
  const hiddenProjectName = "SecretExecutiveProject";
  let hiddenParent: Key<"task"> | undefined;
  let hiddenProject: Key<"project"> | undefined;

  const env = await openHarness({
    person: "alice",
    workspace: "team",
    shared: "without classifier",
    guard: {
      may: () => ({ yes: true }),
      sees: (by, of, id) => {
        if (by.person !== "alice") {
          if (of.id === "task.tasks" && id === hiddenParent) return false;
          if (of.id === "project.projects" && id === hiddenProject) return false;
        }
        return true;
      },
    },
  });
  try {
    const file = await env.addNote("Team/Unclassified.md", "# Draft\n\nTeam draft note.");
    const ownerAsk = makeAsk("@AlphainO read draft", [
      { on: { to: "file", file }, seen: null, words: null, why: "here" },
    ], { asker: "alice", toPerson: "alice" });
    const ownerPacket = await env.pack(ownerAsk, 4_000, env.orbit.as({ person: "alice", agent: { id: "alphaino" } }, "agent"));
    assertInvariants(ownerPacket);
    assert.equal(ownerPacket.hasPrivate, true, "unclassified team note fails closed as private");
    assert.equal(ownerPacket.sources[0]!.private, true);

    const { out: { project } } = await env.call(createProject, { name: hiddenProjectName });
    hiddenProject = project;
    const { out: { tasks: [pTask] } } = await env.call(createTask, { title: hiddenParentTitle, project });
    hiddenParent = pTask!;
    const { out: { tasks: [child] } } = await env.call(createTask, { title: "PublicSubtask", parent: hiddenParent, project });

    const bobAsk = makeAsk("@AlphainO check PublicSubtask", [
      { on: { to: "item", item: child! }, seen: null, words: null, why: "here" },
    ], { asker: "bob", toPerson: "bob" });
    const bobPacket = await env.pack(bobAsk, 4_000, env.orbit.as({ person: "bob", agent: { id: "alphaino" } }, "agent"));
    assertInvariants(bobPacket);
    const dumped = JSON.stringify(bobPacket);
    assert.doesNotMatch(dumped, new RegExp(hiddenParentTitle));
    assert.doesNotMatch(dumped, new RegExp(hiddenProjectName));
  } finally {
    await env.close();
  }
});

test("deduplicates repeated handles keeping highest priority, supports selected words, and respects switched-off modules", { tags: ["context.pack", "context.privacy"] }, async () => {
  const env = await openHarness();
  try {
    const note = "# Notes\n\nTotal cost is 42,000 yuan for the whole cluster.";
    const file = await env.addNote("Notes/Cost.md", note);
    const tree = parse(note);
    const para = tree.roots[1]!;
    const from = note.indexOf("42,000 yuan");
    const wordPlace = placeOf(tree, file, spotOf([para], false, { from, to: from + "42,000 yuan".length }));
    const { out: { tasks: [taskKey] } } = await env.call(createTask, { title: "Check billing" });

    const ask = makeAsk("@AlphainO verify 42,000 yuan", [
      { on: { to: "place", place: wordPlace }, seen: null, words: "42,000 yuan", why: "here" },
      { on: { to: "place", place: wordPlace }, seen: null, words: "42,000 yuan", why: "chosen" },
    ]);
    const packet = await env.pack(ask, 4_000);
    assertInvariants(packet);
    const passages = packet.sources.filter(s => s.kind === "passage");
    assert.equal(passages.length, 1);
    assert.equal(passages[0]!.why, "here");
    assert.match(passages[0]!.text, /Selected: 42,000 yuan/);
    assert.match(passages[0]!.text, /whole cluster/);

    await env.call(switchModule, { module: "task", on: false, for: "device" }, { press: env.orbit.press() });
    const offAsk = makeAsk("@AlphainO check task while module off", [
      { on: { to: "item", item: taskKey! }, seen: null, words: null, why: "here" },
    ]);
    const offPacket = await env.pack(offAsk, 4_000);
    assertInvariants(offPacket);
    assert.equal(offPacket.sources.length, 0);
    assert.equal(offPacket.omitted[0]!.why, "not-allowed");
    assert.equal(offPacket.omitted[0]!.title, null);
  } finally {
    await env.close();
  }
});

test("a source displaced by an omission summary is counted, without naming private material", { tags: ["context.budget", "context.privacy"] }, () => {
  const ask = makeAsk("Which?", [{ on: { to: "item", item: "thread:boats" }, seen: null, words: null, why: "here" }]);
  for (const hidden of [false, true]) {
    const full = new Packet(ask, 1000);
    full.add({ kind: "thread", address: "thread:sensitive", why: "here", title: "PrivateTitle", revision: "v", seen: null, changed: false, private: hidden }, ["x".repeat(615)]);
    assert.equal(full.end, 1);
    full.omit("task", "task:else", "gone");
    const packet = full.finish();
    assertInvariants(packet);
    assert.equal(packet.sources.length, 0);
    assert.deepEqual(packet.omitted.map(o => o.kind), ["task", "thread"]);
    assert.equal(packet.omitted[1]?.address, hidden ? "" : "thread:sensitive");
    if (hidden) assert.doesNotMatch(JSON.stringify(packet), /sensitive|PrivateTitle/);
  }
});
