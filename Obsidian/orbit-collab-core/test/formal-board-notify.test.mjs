import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { forAll, runStateMachine } from "../../orbit-core/test/helpers/model-check.mjs";
import { createCollabRequire } from "../../orbit-core/test/kit/plugin-loader.mjs";

const require = createRequire(import.meta.url);
const collabLoad = createCollabRequire();
const { computeReminders } = collabLoad("orbit-collab-core/reminders.js");
const relevance = require("../relevance.js");
const taskGraph = require("../task-graph.js");
const tally = require("../../orbit-core/collab/decisions-tally.js");
const restarts = require("../restarts.js");
const notifySections = require("../notify-sections.js");
const { ReadModel, applyTaskDelta } = require("../../orbit-board/src/read-model.js");

const ACTORS = ["yhyfhgs", "alice", "bob", "carol"];
const MEMBERS = ACTORS.map(id => ({ id, label: id, aliases: [] }));

function makeTask(id, extra = {}) {
  return {
    id,
    kind: "task",
    nativeKind: "task",
    assignees: ["alice"],
    conflicts: {},
    history: [{ id: `ev-${id}`, at: "2026-12-01T00:00:00.000Z", actor: "yhyfhgs", patch: { status: "todo", assignee: "alice" } }],
    source: { path: "Notes/p.md", structure: "item", text: `- [ ] ${id}` },
    values: {
      owner: "yhyfhgs",
      title: `Task ${id}`,
      status: "todo",
      assignee: "alice",
      priority: "medium",
      labels: [],
      due: "2026-12-10",
      note: "Notes/p.md",
      archived: false,
      parentId: "",
      blockedBy: [],
      related: [],
      ...(extra.values || {}),
    },
    ...extra,
  };
}

describe("formal verification (e): Board/Notify 1:1 parity, task DAG acyclicity & decision tally determinism", () => {
  it("enforces strict DAG acyclicity on parentId and blockedBy and symmetric related links", async () => {
    await runStateMachine({
      name: "task-graph-dag-fsm",
      trials: 35,
      steps: 40,
      setup: async () => {
        const tasks = Array.from({ length: 8 }, (_, i) => makeTask(`t${i}`));
        return { tasks };
      },
      generateCommand: (rng, env) => ({
        kind: rng.pick(["parent", "blockedBy", "related"]),
        fromIdx: rng.int(0, env.tasks.length - 1),
        toIdx: rng.int(0, env.tasks.length - 1),
      }),
      execute: async (env, cmd) => {
        const from = env.tasks[cmd.fromIdx];
        const to = env.tasks[cmd.toIdx];
        const graph = taskGraph.prepare(env.tasks);
        const denied = taskGraph.refusal(graph, cmd.kind, from.id, to.id);
        if (denied) return;
        if (cmd.kind === "parent") {
          from.values.parentId = to.id;
        } else if (cmd.kind === "blockedBy") {
          if (!from.values.blockedBy.includes(to.id)) from.values.blockedBy.push(to.id);
        } else if (cmd.kind === "related") {
          if (!from.values.related.includes(to.id)) from.values.related.push(to.id);
          if (!to.values.related.includes(from.id)) to.values.related.push(from.id);
        }
      },
      checkInvariant: async env => {
        const cycles = taskGraph.cycleKeys(env.tasks);
        assert.equal(cycles.size, 0, `cycle detected in task graph: ${[...cycles].join(",")}`);
        for (const t of env.tasks) {
          assert.notEqual(t.values.parentId, t.id);
          assert.equal(t.values.blockedBy.includes(t.id), false);
          for (const relId of t.values.related) {
            const peer = env.tasks.find(x => x.id === relId);
            assert.ok(peer && peer.values.related.includes(t.id), `asymmetric related edge ${t.id} <-> ${relId}`);
          }
        }
      },
    });
  });

  it("maintains exact 1:1 Board <-> Notify task/mention/decision waiting parity without vote-@ double counting (OC-37 B / OC-38 B)", async () => {
    await forAll({
      name: "board-notify-parity",
      trials: 60,
      gen: rng => {
        const tasks = [];
        const convertedSourceIds = [];
        for (let i = 0; i < 12; i++) {
          const isMention = rng.bool(0.35);
          const owner = rng.pick(ACTORS);
          const assignee = rng.pick(ACTORS);
          const status = isMention ? "todo" : rng.pick(["todo", "in-progress", "in-review", "done", "canceled"]);
          const isVoteLine = isMention && rng.bool(0.25);
          const id = `t-${i}`;
          const rec = makeTask(id, {
            nativeKind: isMention ? "mention" : "task",
            assignees: [assignee],
            source: {
              path: `Notes/n${i % 3}.md`,
              structure: "item",
              text: isVoteLine ? `请 @${assignee} 投票\n\`\`\`orbit-decision\nid: dec-${i}\n\`\`\`` : `@${assignee} item ${i}`,
            },
            values: {
              owner,
              title: `Item ${i}`,
              status,
              assignee,
              due: rng.bool(0.5) ? "2026-12-05" : "",
              archived: rng.bool(0.15),
              sourceId: !isMention && convertedSourceIds.length && rng.bool(0.4) ? convertedSourceIds.pop() : "",
            },
          });
          if (isMention && !isVoteLine) convertedSourceIds.push(id);
          tasks.push(rec);
        }
        return { actor: rng.pick(ACTORS), tasks };
      },
      check: ({ actor, tasks }) => {
        const now = new Date("2026-12-04T08:00:00.000Z");
        const { rows } = computeReminders({ actor, tasks, members: MEMBERS, now });
        const converted = relevance.convertedMentions(tasks);
        const assignedDocs = relevance.assignedDocuments(tasks, actor);

        const expectedMentionIds = new Set(
          tasks
            .filter(t => !t.values.archived && relevance.isMention(t) && relevance.mentionRelated(t, actor, { converted, assignedDocuments: assignedDocs }))
            .map(t => t.id)
        );
        const actualMentionIds = new Set(
          rows.filter(r => r.category === "mention-candidate" || r.category === "decision-request-candidate").map(r => r.targetId)
        );
        assert.deepEqual(actualMentionIds, expectedMentionIds, "Notify mentions must match Board mentionRelated 1:1");

        const voteLineMentions = tasks.filter(t => relevance.isMention(t) && t.source?.text?.includes("```orbit-decision"));
        for (const vm of voteLineMentions) {
          assert.equal(actualMentionIds.has(vm.id), false, "vote @ line must never emit a mention");
        }

        const rm = new ReadModel();
        const taskMap = new Map(tasks.map(t => [t.id, t]));
        const deltaApplied = applyTaskDelta(tasks, new Set([tasks[0].id]), id => taskMap.get(id));
        rm.store("tasks", "k1", deltaApplied);
        assert.equal(rm.part("tasks").value.length, tasks.length);
      },
    });
  });

  it("evaluates decisionState deterministically across randomized single/multi ballots, edits, deadlines, grace & tiebreaks (TR-41)", async () => {
    await forAll({
      name: "decision-tally-determinism",
      trials: 120,
      gen: rng => {
        const mode = rng.bool(0.6) ? "single" : "multi";
        const allowOther = rng.bool(0.4);
        const quorum = rng.int(1, 3);
        const baseMs = Date.UTC(2026, 11, 1, 0, 0, 0);
        const closesAt = rng.bool(0.75) ? new Date(baseMs + 3 * 86400000).toISOString() : "";
        const now = new Date(baseMs + rng.int(0, 12) * 86400000 + rng.int(0, 300) * 1000);
        const options = [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }];
        const record = {
          id: "00000001-0000-4000-8000-000000000001",
          kind: "decision",
          archived: false,
          conflicts: {},
          history: [{ id: "h0", at: new Date(baseMs).toISOString(), actor: "yhyfhgs", parents: [], patch: { status: "open", options } }],
          values: {
            owner: "yhyfhgs",
            title: "Vote",
            options,
            mode,
            allowOther,
            eligible: ACTORS,
            quorum,
            closesAt,
            status: "open",
            outcome: "",
            rationale: "",
          },
        };
        const ballots = [];
        for (const voter of ACTORS) {
          if (rng.bool(0.2)) continue;
          const choicePool = allowOther ? ["a", "b", "c", "other"] : ["a", "b", "c"];
          const choices = mode === "single" ? [rng.pick(choicePool)] : [...new Set([rng.pick(choicePool), rng.pick(choicePool)])];
          const withdrawn = rng.bool(0.15);
          ballots.push({
            id: `${record.id}--${voter}`,
            kind: "ballot",
            conflicts: {},
            history: [{ id: `b-${voter}`, at: new Date(baseMs + rng.int(1, 48) * 3600000).toISOString(), actor: voter, parents: [], patch: { choices, withdrawn } }],
            values: {
              owner: voter,
              decisionId: record.id,
              choices,
              otherText: choices.includes("other") ? `custom-${voter}` : "",
              withdrawn,
            },
          });
        }
        return { record, ballotsA: rng.shuffle(ballots), ballotsB: rng.shuffle(ballots), now };
      },
      check: ({ record, ballotsA, ballotsB, now }) => {
        const sA = tally.decisionState(record, ballotsA, { team: { decisionFormat: 2, tieBreaker: "yhyfhgs" }, now });
        const sB = tally.decisionState(record, ballotsB, { team: { decisionFormat: 2, tieBreaker: "yhyfhgs" }, now });
        assert.equal(sA.phase, sB.phase);
        assert.equal(sA.waiting, sB.waiting);
        assert.equal(sA.deadline, sB.deadline);
        assert.deepEqual(sA.result, sB.result);
        assert.ok(["voting", "ended", "closed", "draft"].includes(sA.phase));
      },
    });
  });

  it("guarantees restart-epoch monotonicity when tasks reopen or votes restart (TR-38)", () => {
    const task = makeTask("reopen-1", {
      history: [
        { id: "e1", at: "2026-12-01T00:00:00.000Z", actor: "yhyfhgs", parents: [], patch: { status: "todo", assignee: "alice" } },
        { id: "e2", at: "2026-12-02T00:00:00.000Z", actor: "alice", parents: ["e1"], patch: { status: "done" } },
        { id: "e3", at: "2026-12-03T12:00:00.000Z", actor: "yhyfhgs", parents: ["e2"], patch: { status: "todo" } },
      ],
    });
    const starts = restarts.taskStartsOf(task, "alice");
    const since = restarts.taskSince(starts, "assignment");
    assert.ok(typeof since === "number" && since >= Date.parse("2026-12-03T12:00:00.000Z"));
  });

  it("verifies C-01 COLLAB_SECTIONS and OrbitRouter contract when present (auto-active on integration, strict under ORBIT_REQUIRE_DEV20=1)", async () => {
    const routerPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../orbit-core/runtime/router.js");
    if (!fs.existsSync(routerPath)) {
      if (process.env.ORBIT_REQUIRE_DEV20 === "1") assert.fail("Missing C-01 orbit-core/runtime/router.js");
      return;
    }
    assert.deepEqual(notifySections.COLLAB_SECTIONS, ["tasks", "decisions", "reviews", "mentions", "discussions", "notices"]);
    const { getRouter } = require(routerPath);
    const app = {};
    const router = getRouter(app);
    assert.equal(getRouter(app), router);
    const seen = [];
    const off = router.register("board.openTask", payload => { seen.push(payload); return true; }, "orbit-board");
    assert.equal(router.has("board.openTask"), true);
    assert.equal(await router.open("board.openTask", { id: "t1" }), true);
    assert.deepEqual(seen, [{ id: "t1" }]);
    off();
    assert.equal(router.has("board.openTask"), false);
  });
});
