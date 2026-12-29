import assert from "node:assert/strict";
import { test } from "node:test";
import { commentModule, createComment, replyTo } from "../../../src/contracts/comment.ts";
import {
  archiveDecision, createDecision, DECISION_DRAFT_UNDO_MS, decisionDrafts, decisionHistory,
  decisions, discardDecisionDraft, importLegacyDecisionDrafts, keepDecisionDraft,
  listDecisionDrafts, objectToDecision, restoreDecisionDraft, updateDecision, withdraw,
  type DecisionKey,
} from "../../../src/contracts/decision.ts";
import { contract, flag, implement, key as keyType, operation, Refusal, shape, whole, type Module, type Operation } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device } from "../../kit/world/world.ts";
import { Clock, desk, hands } from "./fixture.ts";

const decisionCommentModule: Module = {
  of: commentModule,
  async load() {
    return {
      default: createCommentModule({
        privacy: (target, eye) => {
          if (target.startsWith("decision:")) {
            const row = eye.get(decisions, target as DecisionKey);
            return row ? (row.$.private ? "private" : "shared") : "unknown";
          }
          return "shared";
        },
        currentPrivacy: (target, _change, eye) => {
          if (target.startsWith("decision:") && eye) {
            const row = eye.get(decisions, target as DecisionKey);
            return row ? (row.$.private ? "private" : "shared") : "unknown";
          }
          return "shared";
        },
      }),
    };
  },
};

test("decision.history puts changes, agent edits, votes, withdrawals, comments, objections and rule-derived steps on one chronological timeline", { tags: ["decision.history"] }, async () => {
  const agentTool = hands();
  const { a, b, decision, meet, start } = await desk({ quorum: 2 }, [agentTool.module]);

  const alpha = agentTool.open(a.me);
  const initial = await a.get();
  await a.device.world.finish(alpha.call(updateDecision, { decision, set: { background: "Compare offset vs digital print costs." } }, { expect: initial.revision }));
  await meet();

  const closes = new Date(a.device.world.now + 3_600_000).toISOString();
  await start(closes);

  const seenA = await a.get();
  await a.cast(0, seenA);
  await meet();

  const seenB = await b.get();
  await b.cast(1, seenB);
  await meet();
  const seenBAgain = await b.get();
  await b.call(withdraw, { decision, wording: seenBAgain.wording }, { expect: seenBAgain.revision });
  await meet();

  // Advance past initial deadline + 2-minute grace with only 1 voter (< quorum 2): triggers automatic 3-day extension.
  a.device.world.now = Date.parse(closes) + 180_000;
  await a.device.world.run();

  const mid = (await a.call(decisionHistory, { decision })).out;
  assert.equal(mid.decision, decision);
  assert.ok(mid.entries.some(e => e.kind === "created" && e.by.person === "ann" && e.by.agent === null), "records creator");
  assert.ok(mid.entries.some(e => e.kind === "changed" && e.by.person === "ann" && e.by.agent === "alphaino"), "credits agent on agent edit");
  assert.ok(mid.entries.some(e => e.kind === "started" && e.by.person === "ann"), "records vote start");
  assert.ok(mid.entries.some(e => e.kind === "vote" && e.by.person === "ann"), "records ann ballot");
  assert.ok(mid.entries.some(e => e.kind === "vote" && e.by.person === "bob"), "records bob ballot");
  assert.ok(mid.entries.some(e => e.kind === "withdrawn" && e.by.person === "bob"), "records bob withdrawal");
  assert.ok(mid.entries.some(e => e.kind === "extended" && e.rule === true && e.by.person === null), "records rule-derived 3-day extension");

  // Advance past all 3 extensions + grace so voting ends unanswered and owner decides, then bob objects and ann archives.
  a.device.world.now = Date.parse(closes) + 3 * 3 * 86_400_000 + 180_000;
  await a.device.world.run();
  const ended = await a.get();
  assert.equal(ended.state, "unanswered");
  const afterEnd = (await a.call(decisionHistory, { decision })).out;
  assert.ok(afterEnd.entries.some(e => e.kind === "ended" && e.rule === true), "records rule-derived vote end");
  assert.ok(afterEnd.entries.some(e => e.kind === "unanswered" && e.rule === true), "records rule-derived unanswered step");

  await a.end(0, ended);
  await meet();
  const decided = await b.get();
  await b.call(objectToDecision, { decision, wording: decided.wording, review: decided.revision, words: "Lead time is still tight." }, { expect: decided.revision });
  await meet();
  const withObj = await a.get();
  await a.call(archiveDecision, { decisions: [decision] }, { expect: withObj.revision });

  const full = (await a.call(decisionHistory, { decision })).out;
  assert.ok(full.entries.some(e => e.kind === "outcome" && e.by.person === "ann"), "records owner decision");
  assert.ok(full.entries.some(e => e.kind === "objection" && e.by.person === "bob" && e.summary.includes("Lead time")), "records objection");
  assert.ok(full.entries.some(e => e.kind === "archived" && e.by.person === "ann"), "records archive");

  const timestamps = full.entries.map(e => e.at).filter((t): t is string => t !== null);
  for (let i = 1; i < timestamps.length; i++) {
    assert.ok(timestamps[i]! >= timestamps[i - 1]!, `chronological order broken at ${i}: ${timestamps[i - 1]} > ${timestamps[i]}`);
  }

  await assert.rejects(
    () => a.call(decisionHistory, { decision: "decision:00000000-0000-4000-8000-000000000000" }),
    (error: unknown) => error instanceof Refusal && error.code === "missing",
  );
  await a.device.close();
  await b.device.close();

  // Verify comments + replies on a decision appear on decision.history with author & agent attribution.
  const cw = new Clock(88);
  const agentTool2 = hands();
  const cAll = [...modules.filter(m => m.of.id !== "comment" && m.of.id !== agentTool2.module.of.id), decisionCommentModule, agentTool2.module];
  class CommentTeam extends Device {
    override setup() { return { ...super.setup(), workspace: { kind: "team" as const, name: "Press" } }; }
  }
  const cd = new CommentTeam(cw, cAll, "ann");
  const co = await cd.open();
  await cw.finish(co.part("tool").start());
  await cw.finish(co.part("decision").start());
  await cw.finish(co.part("comment").start());
  const created = (await cw.finish(co.me.call(createDecision, { question: "Cover font?", options: [{ words: "Serif" }, { words: "Sans" }] }, { press: co.press() }))).out.decisions[0]!;
  const th = (await cw.finish(co.me.call(createComment, { on: { item: created }, text: "Serif matches the archival series." }, { press: co.press() }))).out;
  const ag = agentTool2.open(co.me);
  await cw.finish(ag.call(replyTo, { thread: th.thread, text: "Checked legibility at 9pt." }));
  const histWithComments = (await cw.finish(co.me.call(decisionHistory, { decision: created }))).out;
  const commentEntries = histWithComments.entries.filter(e => e.kind === "comment");
  assert.equal(commentEntries.length, 2, "lists thread root comment and agent reply");
  assert.ok(commentEntries.some(e => e.by.person === "ann" && e.by.agent === null && e.summary.includes("archival series")));
  assert.ok(commentEntries.some(e => e.by.person === "ann" && e.by.agent === "alphaino" && e.summary.includes("legibility")));
  await cd.close();
});

test("decision.unsaved keeps typed drafts across restart and account switches, imports legacy dev.23/Personal drafts idempotently, and restores discarded drafts only within 10 seconds", { tags: ["decision.unsaved"] }, async () => {
  const world = new Clock(100);
  let activePerson = "ada";
  class LocalTeamDevice extends Device {
    override setup() {
      return { ...super.setup(), person: activePerson, workspace: { kind: "team" as const, name: "Studio" } };
    }
  }
  const device = new LocalTeamDevice(world, modules, "ada");
  let orbit = await device.open();
  await world.finish(orbit.part("decision").start());

  const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>) =>
    world.finish(orbit.me.call(op, input, { press: orbit.press() }));

  // 1. Save a draft as ada.
  const kept = (await call(keepDecisionDraft, {
    question: "Which paper stock for edition 2?",
    options: ["Cotton 120g", "Recycled 100g"],
    background: "Budget cap is 4000.",
    ownWords: "Try hemp sample first",
    priority: "high",
  })).out;

  // 2. Import legacy dev.23 + Personal drafts: only ada's entries import when ada is signed in; bo's stays untouched for bo.
  const legacyEntries = [
    {
      key: "orbit-decisions-drafts:ada",
      raw: JSON.stringify([{
        id: "7d4e2a90-4c1b-4e8f-9a21-5f8b3c10d2e4",
        actor: "ada",
        creation: { typed: { title: "Legacy dev.23 vote draft", options: [{ id: "o1", label: "North" }, { id: "o2", label: "South" }], rationale: "From dev.23 localStorage", priority: "urgent" } },
      }]),
    },
    {
      key: "orbit-decisions-drafts:bo",
      raw: JSON.stringify([{
        id: "11111111-2222-4333-8444-555555555555",
        actor: "bo",
        title: "Bo's private legacy draft",
        options: ["X", "Y"],
      }]),
    },
    {
      key: "orbit-ui-draft:choice",
      raw: JSON.stringify({ title: "Personal choice draft", options: ["Morning", "Evening"], reason: "Better light" }),
    },
  ];
  const imp1 = (await call(importLegacyDecisionDrafts, { entries: legacyEntries })).out;
  assert.equal(imp1.imported.length, 2, "imports ada's dev.23 and Personal drafts, skips bo's");
  assert.equal(imp1.skipped, 1);
  const imp2 = (await call(importLegacyDecisionDrafts, { entries: legacyEntries })).out;
  assert.equal(imp2.imported.length, 0, "idempotent on repeated import");
  assert.equal(imp2.skipped, 3);

  // 3. Restart on the same device: ada still sees her 3 drafts (current + dev.23 + personal), never bo's.
  await device.close();
  orbit = await device.open();
  await world.finish(orbit.part("decision").start());

  const adaAfterRestart = (await call(listDecisionDrafts, {})).out.drafts;
  assert.equal(adaAfterRestart.length, 3);
  assert.ok(adaAfterRestart.some(d => d.draft === kept.draft && d.question === "Which paper stock for edition 2?" && d.background === "Budget cap is 4000." && d.ownWords === "Try hemp sample first"));
  assert.ok(adaAfterRestart.some(d => d.source === "legacy" && d.question === "Legacy dev.23 vote draft" && d.priority === "urgent"));
  assert.ok(adaAfterRestart.some(d => d.source === "legacy" && d.question === "Personal choice draft" && d.reason === "Better light"));
  assert.ok(!adaAfterRestart.some(d => d.question.includes("Bo's")), "never exposes another account's drafts");

  // 4. Discard as ada -> disappears immediately, restorable within 10s by ada, refused to bo.
  const discarded = (await call(discardDecisionDraft, { draft: kept.draft })).out;
  assert.ok(discarded.restorableUntil);
  assert.equal((await call(listDecisionDrafts, {})).out.drafts.some(d => d.draft === kept.draft), false);

  // Switch account to bo: bo imports bo's legacy draft, sees zero of ada's drafts, and cannot restore ada's discarded draft.
  await device.close();
  activePerson = "bo";
  orbit = await device.open();
  await world.finish(orbit.part("decision").start());
  await call(importLegacyDecisionDrafts, { entries: legacyEntries });

  const boDrafts = (await call(listDecisionDrafts, {})).out.drafts;
  assert.ok(boDrafts.some(d => d.question === "Bo's private legacy draft"), "bo sees own legacy draft");
  assert.ok(!boDrafts.some(d => d.question.includes("edition 2") || d.question.includes("Legacy dev.23")), "bo never sees ada's drafts");
  await assert.rejects(
    () => call(restoreDecisionDraft, { draft: kept.draft }),
    (error: unknown) => error instanceof Refusal && (error.code === "wrong-account" || error.code === "missing"),
  );

  // Switch back to ada within 10 seconds -> restore succeeds!
  world.now += 5_000;
  await device.close();
  activePerson = "ada";
  orbit = await device.open();
  await world.finish(orbit.part("decision").start());

  const restored = (await call(restoreDecisionDraft, { draft: kept.draft })).out;
  assert.equal(restored.question, "Which paper stock for edition 2?");
  assert.equal((await call(listDecisionDrafts, {})).out.drafts.some(d => d.draft === kept.draft), true);

  await call(discardDecisionDraft, { draft: kept.draft });
  world.now += DECISION_DRAFT_UNDO_MS + 1_000;
  await assert.rejects(
    () => call(restoreDecisionDraft, { draft: kept.draft }),
    (error: unknown) => error instanceof Refusal && (error.code === "expired" || error.code === "missing"),
  );

  const legacyDraft = (await call(listDecisionDrafts, {})).out.drafts.find(d => d.source === "legacy")!;
  assert.ok(legacyDraft);
  await call(discardDecisionDraft, { draft: legacyDraft.draft });
  await world.run(world.now + DECISION_DRAFT_UNDO_MS + 1_000);
  const purgedRow = orbit.me.get(decisionDrafts, legacyDraft.draft);
  assert.ok(purgedRow, "cleared legacy marker stays on device to prevent re-import");
  assert.equal(purgedRow.question, "");
  assert.deepEqual(purgedRow.options, []);
  assert.equal(purgedRow.background.length, 0);
  assert.equal(purgedRow.reason.length, 0);
  assert.equal(purgedRow.ownWords, "");
  const reimported = (await call(importLegacyDecisionDrafts, { entries: legacyEntries })).out;
  assert.equal(reimported.imported.length, 0);
  assert.equal((await call(listDecisionDrafts, { includeDiscarded: true })).out.drafts.some(d => d.draft === legacyDraft.draft), false);
  await assert.rejects(
    () => call(discardDecisionDraft, { draft: legacyDraft.draft }),
    (error: unknown) => error instanceof Refusal && error.code === "missing",
  );
  const keptAfterPurge = (await call(keepDecisionDraft, { draft: legacyDraft.draft, question: "Fresh draft" })).out;
  assert.notEqual(keptAfterPurge.draft, legacyDraft.draft);
  assert.equal((await call(importLegacyDecisionDrafts, { entries: legacyEntries })).out.imported.length, 0);

  await device.close();
});

test("decision.unsaved hides unsaved drafts and private reasons from own-chat agents", { tags: ["decision.unsaved"] }, async () => {
  const peekDrafts = operation({
    id: "probe.peek-drafts",
    feature: "decision.unsaved",
    does: "read",
    agent: "may",
    name: { zh: "探测草稿可见性", en: "Probe draft visibility" },
    what: { zh: "检查集合层对智能体的可见性。", en: "Checks collection-level visibility to agents." },
    input: shape({ draft: keyType("decision-draft") }),
    output: shape({ found: flag(), count: whole(0, 100) }),
  });
  const probeContract = contract({
    id: "probe-drafts",
    name: { zh: "草稿探测", en: "Draft probe" },
    what: { zh: "检查集合可见性。", en: "Checks collection visibility." },
    reads: [decisionDrafts],
    operations: { peekDrafts },
  });
  const probeModule: Module = {
    of: probeContract,
    async load() {
      return {
        default: implement(probeContract, () => ({
          operations: {
            peekDrafts({ draft }, eye) {
              return {
                found: eye.get(decisionDrafts, draft) !== undefined,
                count: [...eye.all(decisionDrafts)].length,
              };
            },
          },
        })),
      };
    },
  };

  const world = new Clock(105);
  const agentTool = hands();
  class LocalTeamDevice extends Device {
    override setup() {
      return { ...super.setup(), person: "ada", workspace: { kind: "team" as const, name: "Studio" } };
    }
  }
  const device = new LocalTeamDevice(world, [...modules.filter(m => m.of.id !== agentTool.module.of.id), agentTool.module, probeModule], "ada");
  const orbit = await device.open();
  await world.finish(orbit.part("tool").start());
  await world.finish(orbit.part("decision").start());
  await world.finish(orbit.part("probe-drafts").start());

  const kept = (await world.finish(orbit.me.call(keepDecisionDraft, {
    question: "Confidential hiring choice?",
    options: ["Candidate A", "Candidate B"],
    background: "Internal budget notes.",
    reason: "Private reason: salary band is confidential.",
    ownWords: "Revisit next quarter",
  }, { press: orbit.press() }))).out;

  const ownChat = agentTool.open(orbit.me, "own-chat");
  const agentSeen = (await world.finish(ownChat.call(peekDrafts, { draft: kept.draft }))).out;
  assert.deepEqual(agentSeen, { found: false, count: 0 }, "own-chat agent must not read personOnly decision drafts");

  await assert.rejects(
    () => world.finish(ownChat.call(listDecisionDrafts, {})),
    (error: unknown) => error instanceof Refusal && error.code === "person-only",
  );
  await assert.rejects(
    () => world.finish(ownChat.call(discardDecisionDraft, { draft: kept.draft })),
    (error: unknown) => error instanceof Refusal && error.code === "person-only",
  );
  await assert.rejects(
    () => world.finish(ownChat.call(keepDecisionDraft, { question: "Agent draft" })),
    (error: unknown) => error instanceof Refusal && error.code === "person-only",
  );
  await assert.rejects(
    () => world.finish(ownChat.call(restoreDecisionDraft, { draft: kept.draft })),
    (error: unknown) => error instanceof Refusal && error.code === "person-only",
  );

  const personSeen = (await world.finish(orbit.me.call(peekDrafts, { draft: kept.draft }))).out;
  assert.deepEqual(personSeen, { found: true, count: 1 }, "person still sees own drafts");
  const listedByPerson = (await world.finish(orbit.me.call(listDecisionDrafts, {}, { press: orbit.press() }))).out.drafts;
  assert.equal(listedByPerson.length, 1);
  assert.equal(listedByPerson[0]!.draft, kept.draft);
  assert.equal(listedByPerson[0]!.reason, "Private reason: salary band is confidential.");

  await device.close();
});
