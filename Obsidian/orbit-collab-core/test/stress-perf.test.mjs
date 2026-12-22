import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";

import { createRng } from "../../orbit-core/test/helpers/model-check.mjs";
import { createInstrumentedDiskAdapter, createMemoryAdapter, withTempDir } from "../../orbit-core/test/kit/vault-stub.mjs";
import { createCollabRequire } from "../../orbit-core/test/kit/plugin-loader.mjs";
import { assertBudget, compareBaseline, formatComparisonMarkdown, measureRun } from "./helpers/perf-bench.mjs";

const require = createRequire(import.meta.url);
const collabLoad = createCollabRequire();
const layout = require("../../orbit-core/collab/store-layout.js");
const { Journal } = require("../../orbit-core/collab/journal.js");
const { trackAnchor } = require("../../orbit-core/collab/anchor-track.js");
const { threadModel, threadFilter, threadMatches } = require("../../orbit-core/collab/comment-read-model.js");
const properties = require("../../orbit-core/collab/properties.js");
const markdown = require("../../orbit-core/collab/markdown.js");
const mentions = require("../../orbit-core/collab/mentions.js");
const structure = require("../../orbit-core/collab/structure.js");
const { computeReminders } = collabLoad("orbit-collab-core/reminders.js");
const relevance = require("../relevance.js");
const { ReadModel, applyTaskDelta } = require("../../orbit-board/src/read-model.js");
const entities = require("../../orbit-core/projects/entities.js");
const { parsePatch } = collabLoad("orbit-core/ui/diff-view.js");
const diffMod = require("../../orbit-core/ui/diff.js");

const ACTORS = ["yhyfhgs", "alice", "bob", "carol", "dave"];
const MEMBERS = ACTORS.map(id => ({ id, label: id, aliases: [] }));

function countReads(rows, key) {
  let reads = 0;
  for (const row of rows) {
    const value = row[key];
    Object.defineProperty(row, key, { get() { reads++; return value; } });
  }
  return () => reads;
}

function measureText(id, work) {
  return measureRun(id, () => {
    let splitChars = 0;
    const split = String.prototype.split;
    String.prototype.split = function (...args) {
      splitChars += this.length;
      return split.apply(this, args);
    };
    try { return { ...work(), splitChars }; }
    finally { String.prototype.split = split; }
  });
}

function detUuid(n) {
  const hex = n.toString(16).padStart(12, "0");
  const a = (n >>> 0).toString(16).padStart(8, "0");
  return `${a}-0000-4000-8000-${hex}`;
}

async function seedJournalDir(baseDir, eventCount) {
  const rng = createRng(20261204 + eventCount);
  const months = ["2026-08", "2026-09", "2026-10", "2026-11"];
  await fsp.mkdir(path.join(baseDir, "Collaboration"), { recursive: true });
  await fsp.writeFile(path.join(baseDir, "Collaboration/store.json"), JSON.stringify({ layout: 2 }));
  for (const m of months) {
    await fsp.mkdir(path.join(baseDir, `Collaboration/log/events/${m}`), { recursive: true });
  }
  const baseMs = Date.UTC(2026, 8, 1);
  let seq = 1;
  let written = 0;
  const writes = [];
  while (written < eventCount) {
    const month = rng.pick(months);
    const actor = rng.pick(ACTORS);
    const entityId = detUuid(100000 + seq++);
    const ev1 = {
      schema: 1,
      id: detUuid(seq++),
      entity: "task",
      entityId,
      actor,
      at: new Date(baseMs + written * 60000).toISOString(),
      parents: [],
      patch: {
        owner: actor,
        title: `Stress task ${written}`,
        description: `Description ${written}`,
        status: "todo",
        assignee: rng.pick(ACTORS),
        priority: rng.pick(["low", "medium", "high", "urgent"]),
        permission: "team",
        editors: [],
        parentId: "",
        labels: ["perf"],
        project: "orbit",
        cycle: "",
        due: "2026-12-20",
        note: `Notes/doc-${written % 100}.md`,
        decisionId: "",
        blockedBy: [],
        rank: written * 10,
        archived: false,
      },
    };
    writes.push(fsp.writeFile(path.join(baseDir, `Collaboration/log/events/${month}/${ev1.id}.json`), JSON.stringify(ev1)));
    written++;
    if (written < eventCount && rng.bool(0.5)) {
      const ev2 = {
        schema: 1,
        id: detUuid(seq++),
        entity: "task",
        entityId,
        actor,
        at: new Date(baseMs + written * 60000 + 30000).toISOString(),
        parents: [ev1.id],
        patch: { status: rng.bool(0.6) ? "done" : "in-progress" },
      };
      writes.push(fsp.writeFile(path.join(baseDir, `Collaboration/log/events/${month}/${ev2.id}.json`), JSON.stringify(ev2)));
      written++;
    }
    if (writes.length >= 256) await Promise.all(writes.splice(0, writes.length));
  }
  if (writes.length) await Promise.all(writes);
}

describe("Tier 4 extreme stress & performance regression suite (TR-47..TR-49)", () => {
  it("loads a 10,000-event store with bounded I/O and reuses its task records across queries", async () => {
    const prevLayout = layout.currentLayout();
    layout.setLayout(2);
    layout.setStoreRoot("Collaboration");
    try {
      await withTempDir("orbit-stress-10k-", async dir => {
        const events = 10000;
        await seedJournalDir(dir, events);
        const adapter = createInstrumentedDiskAdapter(dir);
        const journal = new Journal({
          adapter,
          actor: () => "yhyfhgs",
          isAdmin: login => login === "yhyfhgs",
          checkIgnore: async () => false,
        });
        try {
          const cold = await measureRun("store.load.10k.cold", async () => {
            await journal.load();
            return { records: journal.records.size, errors: journal.errors().length };
          }, { io: adapter.io });
          assert.ok(cold.detail.records >= 6000, `expected >= 6000 records, got ${cold.detail.records}`);
          assert.equal(cold.detail.errors, 0);
          assert.ok(adapter.io.read <= events, `read ${adapter.io.read} files for ${events} events`);
          assertBudget(cold, { maxHeapMB: 250, strictHeapMB: 60, maxIoOps: 2 * events + 20, strictIoOps: 2 * events });

          const query = await measureRun("store.query.10k", async () => {
            let seen = 0, first;
            for (let i = 0; i < 100; i++) {
              const tasks = journal.list("task");
              first ??= tasks;
              assert.ok(tasks.length === first.length && tasks.every((task, index) => task === first[index]), "an unchanged store reuses its records");
              seen += tasks.length;
              if (tasks.length) {
                const one = journal.get("task", tasks[i % tasks.length].id);
                if (one) seen++;
              }
            }
            return { seen };
          }, { io: adapter.io });
          assert.ok(query.detail.seen > 600000);
          assertBudget(query, { maxIoOps: 0 });
        } finally {
          journal.dispose();
        }
      });
    } finally {
      layout.setLayout(prevLayout);
    }
  });

  it("scans 5,000 notes for properties, tasks, mentions and structure within budgets", async () => {
    const notes = Array.from({ length: 5000 }, (_, i) => ({
      path: `Notes/folder-${i % 20}/note-${i}.md`,
      raw: `---\nadded: 2026-11-01\nupdated: 2026-12-04\nAuthor:\n  - alice\nOwner: alice\nAgent: none\nReviewer:\n  - bob\nTypes:\n  - Notes\n---\n\n# 笔记 ${i}\n\n正文内容包含 @bob 和 @carol 的协作讨论段落。\n\n- [ ] 执行任务 ${i} @alice\n`,
    }));

    const res = await measureText("scan.notes.5k", () => {
      let propCount = 0;
      let taskCount = 0;
      let mentionCount = 0;
      let blockCount = 0;
      for (const n of notes) {
        if (properties.parse(n.raw)?.frontmatter?.Owner) propCount++;
        taskCount += markdown.scanMarkdown(n.path, n.raw, MEMBERS).length;
        mentionCount += mentions.mentions(n.raw, MEMBERS).length;
        blockCount += structure.parseStructure(n.raw).blocks.length;
      }
      return { propCount, taskCount, mentionCount, blockCount };
    });

    assert.equal(res.detail.propCount, 5000);
    assert.ok(res.detail.taskCount >= 5000);
    assert.ok(res.detail.mentionCount >= 10000);
    assert.ok(res.detail.blockCount >= 10000);
    const chars = notes.reduce((sum, note) => sum + note.raw.length, 0);
    assert.ok(res.detail.splitChars <= 2 * chars, `split ${res.detail.splitChars} characters for ${chars} characters of notes`);
    assertBudget(res, { maxHeapMB: 350, strictHeapMB: 50 });
  });

  it("aggregates 5,000 Board/Notify items and filters threads within budgets", async () => {
    const tasks = Array.from({ length: 3000 }, (_, i) => ({
      id: `tsk-${i}`,
      kind: "task",
      nativeKind: i % 5 === 0 ? "mention" : "task",
      assignees: [ACTORS[i % ACTORS.length]],
      conflicts: {},
      history: [{ id: `ev-${i}`, at: "2026-12-01T00:00:00.000Z", actor: "yhyfhgs", patch: { status: "todo", assignee: ACTORS[i % ACTORS.length] } }],
      source: { path: `Notes/doc-${i % 100}.md`, structure: "item", text: `- [ ] Item ${i} @${ACTORS[i % ACTORS.length]}` },
      values: {
        owner: ACTORS[(i + 1) % ACTORS.length],
        title: `Board item ${i}`,
        status: i % 4 === 0 ? "done" : i % 7 === 0 ? "in-review" : "todo",
        assignee: ACTORS[i % ACTORS.length],
        priority: "medium",
        labels: [],
        due: i % 3 === 0 ? "2026-12-05" : "2026-12-25",
        note: `Notes/doc-${i % 100}.md`,
        archived: i % 20 === 0,
      },
    }));
    const decisions = Array.from({ length: 1000 }, (_, i) => ({
      id: detUuid(50000 + i),
      kind: "decision",
      archived: false,
      conflicts: {},
      history: [{ id: `dh-${i}`, at: "2026-12-01T00:00:00.000Z", actor: "yhyfhgs", parents: [], patch: { status: "open" } }],
      values: {
        owner: "yhyfhgs",
        title: `Decision ${i}`,
        options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
        mode: "single",
        allowOther: false,
        eligible: ACTORS,
        quorum: 2,
        closesAt: "2026-12-20T00:00:00.000Z",
        status: i % 3 === 0 ? "closed" : "open",
        outcome: "",
        rationale: "",
      },
    }));
    const comments = Array.from({ length: 1000 }, (_, i) => ({
      id: detUuid(60000 + i),
      kind: "comment",
      heads: [`ch-${i}`],
      conflicts: {},
      history: [{ id: `ch-${i}`, at: "2026-12-02T00:00:00.000Z", actor: "bob", parents: [], patch: { text: `Note @alice #${i}` } }],
      values: {
        owner: "bob",
        text: `Note @alice #${i}`,
        taskId: tasks[i % tasks.length].id,
        path: "Notes/doc-0.md",
        parentId: "",
        resolved: i % 2 === 0,
        deleted: false,
      },
    }));

    const records = [...tasks, ...decisions, ...comments];
    const reads = countReads(records, "values");
    const res = await measureRun("board_notify.5k", async () => {
      const now = new Date("2026-12-04T08:00:00.000Z");
      const reminders = computeReminders({ actor: "alice", tasks, decisions, ballots: [], comments, members: MEMBERS, now });
      const related = tasks.filter(t => relevance.relatedTo(t, "alice", { broadcast: true }));
      const rm = new ReadModel();
      const map = new Map(tasks.map(t => [t.id, t]));
      rm.store("tasks", "k1", applyTaskDelta(tasks, new Set(["tsk-0", "tsk-10", "tsk-20"]), id => map.get(id)));
      const spec = threadFilter({ state: "open" });
      let openThreads = 0;
      for (let i = 0; i < 200; i++) {
        const tm = threadModel(comments[i], [], { path: "Notes/doc-0.md", location: null, text: "" });
        if (threadMatches(tm, spec)) openThreads++;
      }
      return { rows: reminders.rows.length, related: related.length, openThreads };
    });

    assert.ok(res.detail.rows > 500);
    assert.ok(res.detail.related > 300);
    assert.equal(res.detail.openThreads, 100);
    assert.ok(reads() <= 12 * records.length, `read values ${reads()} times for ${records.length} items`);
    assertBudget(res, { maxHeapMB: 150, strictHeapMB: 30 });
  });

  it("tracks 50 comment anchors across 100 revisions within budgets (TR-48)", async () => {
    const paragraphs = Array.from({ length: 80 }, (_, i) => `段落 ${i}：这里是关于 Orbit Collab 锚点追踪与增量同步的详细说明文本，编号 ${i}。`);
    const baseDoc = `# 长文档测试\n\n${paragraphs.join("\n\n")}\n`;
    const versions = [];
    let cur = baseDoc;
    for (let v = 1; v <= 100; v++) {
      const targetIdx = (v * 7) % 80;
      cur = cur.replace(`编号 ${targetIdx}。`, `编号 ${targetIdx}（修订 ${v}）。`);
      if (v % 10 === 0) cur = `前言更新 ${v}\n\n${cur}`;
      versions.push({ id: `rev-${v}`, text: cur });
    }
    const starts = [];
    for (let i = 0; i < 50; i++) {
      const needle = `段落 ${i}：`;
      const idx = baseDoc.indexOf(needle);
      starts.push({ from: idx, to: idx + 32, mode: i % 3 === 0 ? "structure" : "text" });
    }

    const reads = countReads(versions, "text");
    const res = await measureRun("anchor.batch.50x100v", async () => {
      let live = 0;
      for (const s of starts) {
        const out = trackAnchor({
          base: { id: "rev-0", text: baseDoc, from: s.from, to: s.to },
          versions,
          kind: "paragraph",
          mode: s.mode,
        });
        if (out.state !== "ended") live++;
      }
      return { tracked: starts.length, live };
    });

    assert.equal(res.detail.live, 50);
    assert.equal(reads(), starts.length * versions.length, "each anchor reads each revision once");
    assertBudget(res, { maxHeapMB: 200, strictHeapMB: 40 });
  });

  it("merges 1,000 GitHub PR/Issue payloads and parses a 100-file / 20k-line PR diff within budgets", async () => {
    const rawItems = Array.from({ length: 1000 }, (_, i) => ({
      number: i + 1,
      title: `Item #${i + 1}: Performance overhaul`,
      state: i % 4 === 0 ? "closed" : "open",
      draft: false,
      user: { login: ACTORS[i % ACTORS.length] },
      assignees: [{ login: ACTORS[(i + 1) % ACTORS.length] }],
      labels: [{ name: "perf", color: "0e8a16" }],
      created_at: "2026-11-01T00:00:00Z",
      updated_at: "2026-12-04T00:00:00Z",
      html_url: `https://github.com/acme/widgets/issues/${i + 1}`,
      pull_request: i % 2 === 0 ? { url: `https://api.github.com/repos/acme/widgets/pulls/${i + 1}` } : undefined,
      body: `Summary body for item ${i + 1}`,
    }));
    const patches = Array.from({ length: 100 }, (_, f) => {
      const lines = ["@@ -1,100 +1,100 @@"];
      for (let l = 0; l < 100; l++) {
        lines.push(`-const oldVal_${f}_${l} = ${l};`);
        lines.push(`+const newVal_${f}_${l} = ${l + 1};`);
      }
      return { filename: `src/module-${f}.js`, patch: lines.join("\n") };
    });

    const reads = countReads(rawItems, "number");
    const res = await measureText("projects.payload_and_diff", () => {
      const map = new Map();
      for (const raw of rawItems) {
        const next = entities.slimItem(raw, "acme/widgets");
        map.set(next.number, entities.mergeEntity(map.get(next.number), next));
      }
      let diffRows = 0;
      let hunks = 0;
      for (const file of patches) {
        const parsed = parsePatch(file.patch, { path: file.filename });
        for (const pf of parsed.files) for (const h of pf.hunks) diffRows += h.lines.length;
        const aText = file.patch.split("\n").filter(l => !l.startsWith("+") && !l.startsWith("@@")).map(l => l.slice(1)).join("\n");
        const bText = file.patch.split("\n").filter(l => !l.startsWith("-") && !l.startsWith("@@")).map(l => l.slice(1)).join("\n");
        hunks += diffMod.lineDiff(aText, bText).hunks.length;
      }
      return { items: map.size, diffRows, hunks };
    });

    assert.equal(res.detail.items, 1000);
    assert.ok(res.detail.diffRows >= 20000);
    assert.ok(res.detail.hunks >= 100);
    const chars = patches.reduce((sum, file) => sum + file.patch.length, 0);
    assert.ok(reads() <= 3 * rawItems.length, `read item numbers ${reads()} times`);
    assert.ok(res.detail.splitChars <= 4 * chars, `split ${res.detail.splitChars} characters for ${chars} characters of patches`);
    assertBudget(res, { maxHeapMB: 200, strictHeapMB: 50 });
  });

  it("survives 100 load/refresh/dispose cycles with bounded heap and formats baseline comparisons cleanly", async () => {
    const prevLayout = layout.currentLayout();
    layout.setLayout(2);
    layout.setStoreRoot("Collaboration");
    const adapter = createMemoryAdapter();
    try {
      for (let i = 1; i <= 50; i++) {
        const ev = {
          schema: 1,
          id: detUuid(70000 + i),
          entity: "task",
          entityId: detUuid(80000 + i),
          actor: "alice",
          at: "2026-12-04T00:00:00.000Z",
          parents: [],
          patch: {
            owner: "alice",
            title: `Endurance ${i}`,
            description: "",
            status: "todo",
            assignee: "alice",
            priority: "low",
            permission: "team",
            editors: [],
            parentId: "",
            labels: [],
            project: "",
            cycle: "",
            due: "",
            note: "",
            decisionId: "",
            blockedBy: [],
            rank: i,
            archived: false,
          },
        };
        await adapter.write(`Collaboration/log/events/2026-12/${ev.id}.json`, JSON.stringify(ev));
      }

      for (let warm = 0; warm < 5; warm++) {
        const j = new Journal({ adapter });
        await j.load();
        j.dispose();
      }
      const res = await measureRun("endurance.100cycles", async () => {
        for (let c = 0; c < 100; c++) {
          const j = new Journal({ adapter });
          await j.load();
          assert.equal(j.list("task").length, 50);
          j.dispose();
        }
        return { cycles: 100 };
      }, { io: adapter.io });
      assertBudget(res, { maxHeapMB: 45, strictHeapMB: 10, maxIoOps: 110 * res.detail.cycles });

      const cmp = compareBaseline(
        [{ id: "store.load.10k.cold", wallMs: 20, cpuMs: 25, heapDeltaMB: 5, ioOps: 10 }],
        { results: [{ id: "store.load.10k.cold", wallMs: 200, cpuTotalMs: 500, heapDeltaMB: 25, ioOps: 20000 }] }
      );
      assert.equal(cmp.length, 1);
      assert.equal(cmp[0].wallSpeedup, 10);
      assert.equal(cmp[0].heapDeltaPct, 80);
      assert.ok(formatComparisonMarkdown(cmp).includes("10x"));
    } finally {
      layout.setLayout(prevLayout);
    }
  });
});
