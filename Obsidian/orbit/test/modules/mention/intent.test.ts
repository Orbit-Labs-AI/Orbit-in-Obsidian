import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createMentionGate,
  type MentionDecision,
  type MentionProposal,
  type MentionTarget,
} from "../../../src/modules/mention/intent.ts";

const ownAgent: MentionTarget = { kind: "agent", ownerId: "ada", agentId: "writer" };
const linAgent: MentionTarget = { kind: "agent", ownerId: "lin", agentId: "writer" };
const samAgent: MentionTarget = { kind: "agent", ownerId: "sam", agentId: "reviewer" };
const publishTool: MentionTarget = { kind: "external-tool", toolId: "publish" };
const exaTool: MentionTarget = { kind: "external-tool", toolId: "exa" };

interface RichProposal extends MentionProposal {
  readonly wish?: Readonly<{ readonly model: string | null; readonly thinking: string | null }>;
  readonly answer?: "reply" | "below" | "instead";
  readonly about?: readonly Readonly<{ readonly place: string; readonly seen: string; readonly words: string }>[];
}

const ownProposal: RichProposal = {
  gesture: "send",
  requestId: "send:1",
  actorId: "ada",
  targets: [ownAgent],
  content: "Review this paragraph",
  revision: "block:p4@v1",
  wish: { model: "opus", thinking: "high" },
  answer: "reply",
  about: [{ place: "file:1/p4", seen: "v1", words: "The limit is 30 days." }],
};

const otherProposal: RichProposal = {
  ...ownProposal,
  requestId: "send:2",
  targets: [linAgent],
};

const toolProposal: RichProposal = {
  ...ownProposal,
  requestId: "send:3",
  targets: [publishTool],
};

async function runComposerSend<P extends MentionProposal>(
  build: () => P,
  askUser: (shown: Readonly<P>) => Promise<boolean>,
): Promise<Readonly<P> | null> {
  const gate = createMentionGate();
  let step: MentionDecision<P> = gate.propose(build());
  while (step.decision === "ask") {
    const yes = await askUser(step.proposal);
    if (!yes) {
      step.cancel();
      return null;
    }
    step = step.confirm(build());
  }
  return step.decision === "request" ? step.proposal : null;
}

test("composer flow: choosing a target does not ask; Send proposes the finished instruction once", async () => {
  let draftText = "@ao";
  const pickedTargets: MentionTarget[] = [{ kind: "agent", ownerId: "lin", agentId: "ao" }];
  const prompts: string[] = [];

  draftText = "@ao is this number right?";
  const ownSent = await runComposerSend(
    () => ({
      gesture: "send",
      requestId: "send:comment-1",
      actorId: "lin",
      targets: pickedTargets,
      content: draftText,
      revision: "comment:c1@v1",
    }),
    async () => {
      prompts.push("unexpected");
      return true;
    },
  );
  assert.equal(prompts.length, 0);
  assert.equal(ownSent?.content, "@ao is this number right?");
  assert.equal(ownSent?.requestId, "send:comment-1");

  let moDraft = "@mo-ao";
  const moTargets: MentionTarget[] = [{ kind: "agent", ownerId: "mo", agentId: "ao" }];
  moDraft = "@mo-ao is this number right?";
  const otherSent = await runComposerSend(
    () => ({
      gesture: "send",
      requestId: "send:comment-2",
      actorId: "lin",
      targets: moTargets,
      content: moDraft,
      revision: "comment:c2@v1",
    }),
    async shown => {
      prompts.push(shown.content);
      return true;
    },
  );
  assert.deepEqual(prompts, ["@mo-ao is this number right?"]);
  assert.equal(otherSent?.content, "@mo-ao is this number right?");
  assert.equal(otherSent?.requestId, "send:comment-2");
});

test("explicit note ask proposes work on existing context at once, while pick/select gestures stay inert", () => {
  const noteOwn: RichProposal = {
    gesture: "note-ask",
    requestId: "note-ask:1",
    actorId: "ada",
    targets: [ownAgent],
    content: "",
    revision: "block:p7@v3",
    answer: "below",
    about: [{ place: "file:1/p7", seen: "v3", words: "Target paragraph" }],
  };
  const ownStep = createMentionGate().propose(noteOwn);
  assert.equal(ownStep.decision, "request");
  assert.equal(ownStep.proposal.content, "");
  assert.equal(ownStep.proposal.gesture, "note-ask");
  assert.equal(ownStep.proposal.answer, "below");

  const noteOther: RichProposal = { ...noteOwn, requestId: "note-ask:2", targets: [linAgent] };
  const otherGate = createMentionGate();
  const askStep = otherGate.propose(noteOther);
  assert.equal(askStep.decision, "ask");
  const done = askStep.confirm(noteOther);
  assert.equal(done.decision, "request");
  assert.equal(done.proposal.requestId, "note-ask:2");

  for (const gesture of ["pick", "select", "open", "draft"]) {
    const pickLike = { ...noteOwn, gesture } as unknown as MentionProposal;
    assert.equal(createMentionGate().propose(pickLike).decision, "inert", gesture);
  }
});

test("one question covers all targets in a send, including own agent paired with remote agent or external tool", () => {
  const mixedAgents: RichProposal = {
    ...ownProposal,
    requestId: "send:mixed-1",
    targets: [ownAgent, linAgent, samAgent],
  };
  const gate1 = createMentionGate();
  const ask1 = gate1.propose(mixedAgents);
  assert.equal(ask1.decision, "ask");
  assert.equal(ask1.proposal.targets.length, 3);
  assert.equal(ask1.confirm(mixedAgents).decision, "request");

  const gateDecline = createMentionGate();
  const askDecline = gateDecline.propose(mixedAgents);
  assert.equal(askDecline.decision, "ask");
  askDecline.cancel();
  assert.equal(askDecline.confirm(mixedAgents).decision, "inert");

  const ownWithExternalTool: RichProposal = {
    ...ownProposal,
    requestId: "send:mixed-2",
    targets: [ownAgent, exaTool],
  };
  const gate2 = createMentionGate();
  const ask2 = gate2.propose(ownWithExternalTool);
  assert.equal(ask2.decision, "ask");
  assert.equal(ask2.confirm(ownWithExternalTool).decision, "request");
});

test("non-local and unknown gesture names are ignored and never disrupt a live confirmation", () => {
  const nonLocal = ["receive", "open", "sync", "replay", "paste", "import", "legacy", "undo", "redo", "restore", "pick", "select"];
  for (const gesture of nonLocal) {
    const raw = JSON.parse(JSON.stringify({ ...ownProposal, gesture, local: true, confirmed: true }));
    assert.equal(createMentionGate().propose(raw).decision, "inert", gesture);
  }

  const gate = createMentionGate();
  const pending = gate.propose(otherProposal);
  assert.equal(pending.decision, "ask");
  for (const gesture of nonLocal) {
    const incoming = { ...otherProposal, gesture } as unknown as MentionProposal;
    assert.equal(gate.propose(incoming).decision, "inert", gesture);
  }
  const confirmed = pending.confirm(otherProposal);
  assert.equal(confirmed.decision, "request");
  assert.equal(pending.confirm(otherProposal).decision, "inert");
});

test("serialized or restored drafts cannot carry a live confirmation, while explicit resend keeps requestId", () => {
  const gate = createMentionGate();
  const pending = gate.propose(otherProposal);
  assert.equal(pending.decision, "ask");

  const restoredStep = JSON.parse(JSON.stringify(pending)) as Record<string, unknown>;
  assert.equal(restoredStep.decision, "ask");
  assert.equal(typeof restoredStep.confirm, "undefined");
  assert.equal(typeof restoredStep.cancel, "undefined");

  const restoredDraft = JSON.parse(JSON.stringify(otherProposal)) as RichProposal;
  const freshGate = createMentionGate();
  const freshAsk = freshGate.propose(restoredDraft);
  assert.equal(freshAsk.decision, "ask");
  const retryDone = freshAsk.confirm(restoredDraft);
  assert.equal(retryDone.decision, "request");
  assert.equal(retryDone.proposal.requestId, otherProposal.requestId);

  const retryOwn = JSON.parse(JSON.stringify(ownProposal)) as RichProposal;
  const firstOwn = createMentionGate().propose(retryOwn);
  const retriedOwn = createMentionGate().propose(retryOwn);
  assert.equal(firstOwn.decision, "request");
  assert.equal(retriedOwn.decision, "request");
  assert.equal(firstOwn.proposal.requestId, retriedOwn.proposal.requestId);
});

test("duplicate callbacks, re-entrant handlers, and late answers after cancellation never double-send", () => {
  const ownGate = createMentionGate();
  assert.equal(ownGate.propose(ownProposal).decision, "request");
  assert.equal(ownGate.propose(ownProposal).decision, "inert");

  for (const proposal of [otherProposal, toolProposal]) {
    const gate = createMentionGate();
    const ask = gate.propose(proposal);
    assert.equal(ask.decision, "ask");
    assert.equal(gate.propose(proposal).decision, "inert");

    let fired = 0;
    const onYes = () => {
      const step = ask.confirm(proposal);
      if (step.decision === "request") {
        fired++;
        if (fired < 3) onYes();
      }
    };
    onYes();
    onYes();
    assert.equal(fired, 1);
    assert.equal(gate.propose(proposal).decision, "inert");

    const cancelledGate = createMentionGate();
    const cancelledAsk = cancelledGate.propose(proposal);
    assert.equal(cancelledAsk.decision, "ask");
    cancelledAsk.cancel();
    cancelledAsk.cancel();
    assert.equal(cancelledAsk.confirm(proposal).decision, "inert");
    assert.equal(cancelledGate.propose(proposal).decision, "inert");

    const tornDownGate = createMentionGate();
    const tornDownAsk = tornDownGate.propose(proposal);
    assert.equal(tornDownAsk.decision, "ask");
    tornDownGate.cancel();
    assert.equal(tornDownAsk.confirm(proposal).decision, "inert");
    assert.equal(tornDownGate.propose(proposal).decision, "inert");
  }
});

test("any change before confirmation re-asks with the new content and retires the stale dialog handle", async () => {
  const changes: RichProposal[] = [
    { ...otherProposal, actorId: "sam" },
    { ...otherProposal, requestId: "send:99" },
    { ...otherProposal, gesture: "note-ask" },
    { ...otherProposal, revision: "block:p4@v2" },
    { ...otherProposal, content: otherProposal.content + " " },
    { ...otherProposal, targets: [{ kind: "agent", ownerId: "lin", agentId: "reviewer" }] },
    { ...otherProposal, targets: [samAgent] },
    { ...otherProposal, targets: [linAgent, samAgent] },
    { ...otherProposal, targets: [ownAgent] },
    { ...otherProposal, targets: [publishTool] },
    { ...otherProposal, wish: { model: "sonnet", thinking: "high" } },
    { ...otherProposal, wish: { model: "opus", thinking: "low" } },
    { ...otherProposal, answer: "below" },
    { ...otherProposal, about: [{ place: "file:1/p4", seen: "v2", words: "The limit is 45 days." }] },
  ];

  for (const changed of changes) {
    const gate = createMentionGate();
    const first = gate.propose(otherProposal);
    assert.equal(first.decision, "ask");

    const reasked = first.confirm(changed);
    assert.equal(reasked.decision, "ask");
    assert.deepEqual(reasked.proposal, changed);

    assert.equal(first.confirm(otherProposal).decision, "inert");
    assert.equal(first.confirm(changed).decision, "inert");
    first.cancel();

    const approved = reasked.confirm(changed);
    assert.equal(approved.decision, "request");
    assert.deepEqual(approved.proposal, changed);
    assert.equal(reasked.confirm(changed).decision, "inert");
  }

  let passageWords = "The limit is 30 days.";
  const shownWords: string[] = [];
  const finalResult = await runComposerSend(
    () => ({
      ...otherProposal,
      about: [{ place: "file:1/p4", seen: passageWords === "The limit is 30 days." ? "v1" : "v2", words: passageWords }],
    }),
    async shown => {
      shownWords.push(shown.about![0]!.words);
      if (shownWords.length === 1) passageWords = "The limit is 45 days.";
      return true;
    },
  );
  assert.deepEqual(shownWords, ["The limit is 30 days.", "The limit is 45 days."]);
  assert.equal(finalResult?.about?.[0]?.words, "The limit is 45 days.");
});

test("confirming an invalid or reference-only change closes the gate and prevents reverting to the stale dialog", () => {
  const invalidUpdates: unknown[] = [
    { ...otherProposal, targets: [{ kind: "reference" }] },
    { ...otherProposal, targets: [] },
    { ...otherProposal, actorId: "" },
    { ...otherProposal, revision: "" },
    { ...otherProposal, gesture: "paste" },
    null,
    undefined,
  ];
  for (const update of invalidUpdates) {
    const gate = createMentionGate();
    const ask = gate.propose(otherProposal);
    assert.equal(ask.decision, "ask");
    assert.equal(ask.confirm(update as MentionProposal).decision, "inert");
    assert.equal(ask.confirm(otherProposal).decision, "inert");
    assert.equal(gate.propose(otherProposal).decision, "inert");
  }
});

test("an open confirmation gate cannot be silently escalated to own-agent request by re-proposing", () => {
  const gate = createMentionGate();
  const first = gate.propose(otherProposal);
  assert.equal(first.decision, "ask");

  const replaced = gate.propose(ownProposal);
  assert.equal(replaced.decision, "ask");
  assert.equal(first.confirm(otherProposal).decision, "inert");
  assert.equal(replaced.confirm(ownProposal).decision, "request");
});

test("returned proposals are deeply frozen and in-place caller mutations cannot alter judged values", () => {
  const mutableOwn = {
    gesture: "send" as const,
    requestId: "send:mut-1",
    actorId: "ada",
    targets: [{ kind: "agent" as const, ownerId: "ada", agentId: "writer" }],
    content: "Review",
    revision: "block:p1@v1",
    wish: { model: "small", thinking: "low" },
    about: [{ place: "file:1/p1", seen: "v1", words: "Before" }],
  };
  const stepOwn = createMentionGate().propose(mutableOwn);
  assert.equal(stepOwn.decision, "request");
  mutableOwn.content = "Publish";
  mutableOwn.wish.model = "large";
  mutableOwn.about[0]!.words = "After";
  assert.equal(stepOwn.proposal.content, "Review");
  assert.equal(stepOwn.proposal.wish.model, "small");
  assert.equal(stepOwn.proposal.about[0]!.words, "Before");
  assert.equal(Object.isFrozen(stepOwn.proposal), true);
  assert.equal(Object.isFrozen(stepOwn.proposal.targets), true);
  assert.equal(Object.isFrozen(stepOwn.proposal.targets[0]), true);
  assert.equal(Object.isFrozen(stepOwn.proposal.wish), true);
  assert.equal(Object.isFrozen(stepOwn.proposal.about[0]), true);

  const mutableOther = {
    gesture: "send" as const,
    requestId: "send:mut-2",
    actorId: "ada",
    targets: [{ kind: "agent" as const, ownerId: "lin" as string, agentId: "writer" }],
    content: "Review",
    revision: "block:p1@v1",
    wish: { model: "small", thinking: "low" },
  };
  const gate = createMentionGate();
  const ask = gate.propose(mutableOther);
  assert.equal(ask.decision, "ask");
  mutableOther.targets[0]!.ownerId = "ada";
  mutableOther.wish.model = "large";
  const next = ask.confirm(mutableOther);
  assert.equal(next.decision, "ask");
  assert.equal(ask.proposal.targets[0]!.kind, "agent");
  assert.equal(ask.proposal.targets[0]!.ownerId, "lin");
  assert.equal(ask.proposal.wish.model, "small");
});

test("equal-prefix person IDs and uncanonicalized former IDs never match as own agent", () => {
  const linToLinda: MentionProposal = {
    gesture: "send",
    requestId: "send:prefix-1",
    actorId: "lin",
    targets: [{ kind: "agent", ownerId: "linda", agentId: "ao" }],
    content: "Check",
    revision: "block:p1@v1",
  };
  const lindaToLin: MentionProposal = {
    ...linToLinda,
    requestId: "send:prefix-2",
    actorId: "linda",
    targets: [{ kind: "agent", ownerId: "lin", agentId: "ao" }],
  };
  const formerId: MentionProposal = {
    ...linToLinda,
    requestId: "send:former-1",
    actorId: "gh-yining",
    targets: [{ kind: "agent", ownerId: "me", agentId: "alphaino" }],
  };
  for (const proposal of [linToLinda, lindaToLin, formerId]) {
    const step = createMentionGate().propose(proposal);
    assert.equal(step.decision, "ask");
  }

  const emptyActor: MentionProposal = {
    ...linToLinda,
    actorId: "",
  };
  assert.equal(createMentionGate().propose(emptyActor).decision, "inert");
});

test("references, empty targets, unknown target kinds, and malformed or control-char IDs fail closed", () => {
  const refOnly: MentionProposal = { ...ownProposal, targets: [{ kind: "reference" }] };
  const disguisedRef = { ...ownProposal, targets: [{ ...ownAgent, kind: "reference" }] } as unknown as MentionProposal;
  const emptyTargets: MentionProposal = { ...ownProposal, targets: [] };
  const personTarget = { ...ownProposal, targets: [{ ...ownAgent, kind: "person" }] } as unknown as MentionProposal;
  const groupTarget = { ...ownProposal, targets: [{ ...ownAgent, kind: "group" }] } as unknown as MentionProposal;
  const mixedBadTarget = { ...ownProposal, targets: [ownAgent, { kind: "person", id: "bob" }] } as unknown as MentionProposal;

  for (const proposal of [refOnly, disguisedRef, emptyTargets, personTarget, groupTarget, mixedBadTarget]) {
    assert.equal(createMentionGate().propose(proposal).decision, "inert");
  }
  const ownWithRef: MentionProposal = { ...ownProposal, targets: [ownAgent, { kind: "reference" }] };
  assert.equal(createMentionGate().propose(ownWithRef).decision, "request");
  const otherWithRef: MentionProposal = { ...otherProposal, targets: [linAgent, { kind: "reference" }] };
  assert.equal(createMentionGate().propose(otherWithRef).decision, "ask");

  const malformed: MentionProposal[] = [
    { ...ownProposal, requestId: "" },
    { ...ownProposal, requestId: "*" },
    { ...ownProposal, requestId: " send:1" },
    { ...ownProposal, requestId: "send:1\n" },
    { ...ownProposal, actorId: "" },
    { ...ownProposal, actorId: "*" },
    { ...ownProposal, actorId: " ada" },
    { ...ownProposal, actorId: "ada\u200B" },
    { ...ownProposal, revision: "" },
    { ...ownProposal, revision: "*" },
    { ...ownProposal, revision: "block:1\0" },
    { ...ownProposal, targets: [{ kind: "agent", ownerId: "", agentId: "writer" }] },
    { ...ownProposal, targets: [{ kind: "agent", ownerId: "*", agentId: "writer" }] },
    { ...ownProposal, targets: [{ kind: "agent", ownerId: "ada ", agentId: "writer" }] },
    { ...ownProposal, targets: [{ kind: "agent", ownerId: "ada", agentId: "*" }] },
    { ...ownProposal, targets: [{ kind: "agent", ownerId: "ada", agentId: " " }] },
    { ...ownProposal, targets: [{ kind: "agent", ownerId: "ada", agentId: "writer\u202E" }] },
    { ...ownProposal, targets: [{ kind: "external-tool", toolId: "" }] },
    { ...ownProposal, targets: [{ kind: "external-tool", toolId: "*" }] },
    { ...ownProposal, targets: [{ kind: "external-tool", toolId: " publish" }] },
    { ...ownProposal, content: null as unknown as string },
  ];
  for (const proposal of malformed) {
    assert.equal(createMentionGate().propose(proposal).decision, "inert");
  }
});

test("solo workspace starts own agent directly while requiring single confirmation for external tools", () => {
  const soloOwn: MentionProposal = {
    gesture: "send",
    requestId: "solo:1",
    actorId: "me",
    targets: [{ kind: "agent", ownerId: "me", agentId: "alphaino" }],
    content: "请总结这一段 🚀",
    revision: "doc:1/p2@v3",
  };
  const soloEmpty: MentionProposal = { ...soloOwn, gesture: "note-ask", requestId: "solo:2", content: "" };
  const soloLong: MentionProposal = { ...soloOwn, requestId: "solo:3", content: "字".repeat(20_000) };
  for (const proposal of [soloOwn, soloEmpty, soloLong]) {
    const step = createMentionGate().propose(proposal);
    assert.equal(step.decision, "request");
    assert.equal(step.proposal.content, proposal.content);
  }

  const soloTool: MentionProposal = {
    ...soloOwn,
    requestId: "solo:4",
    targets: [{ kind: "external-tool", toolId: "zotero.read" }],
  };
  const soloOwnWithTool: MentionProposal = {
    ...soloOwn,
    requestId: "solo:5",
    targets: [{ kind: "agent", ownerId: "me", agentId: "alphaino" }, { kind: "external-tool", toolId: "exa" }],
  };
  for (const proposal of [soloTool, soloOwnWithTool]) {
    const ask = createMentionGate().propose(proposal);
    assert.equal(ask.decision, "ask");
    assert.equal(ask.confirm(proposal).decision, "request");
    assert.equal(ask.confirm(proposal).decision, "inert");
  }
});

test("separate gates stay isolated across editors and detached methods work without this", () => {
  const { propose: proposeA, cancel: cancelA } = createMentionGate();
  const { propose: proposeB } = createMentionGate();

  const askA = proposeA(otherProposal);
  const askB = proposeB(otherProposal);
  assert.equal(askA.decision, "ask");
  assert.equal(askB.decision, "ask");

  const { confirm: confirmA } = askA;
  const { confirm: confirmB, cancel: cancelB } = askB;

  cancelB();
  assert.equal(confirmB(otherProposal).decision, "inert");
  assert.equal(confirmA(otherProposal).decision, "request");
  cancelA();

  assert.equal(createMentionGate().propose(ownProposal).decision, "request");
});

test("prototype getters and Object.create proposals snapshot once and confirm consistently (talk-02)", () => {
  class ReadonlyTarget {
    readonly kind = "agent" as const;
    get ownerId() { return "lin"; }
    get agentId() { return "writer"; }
  }
  class ReadonlyProposal {
    readonly gesture = "send" as const;
    get requestId() { return "send:proto-1"; }
    get actorId() { return "ada"; }
    get targets() { return [new ReadonlyTarget()]; }
    get content() { return "Review this paragraph"; }
    get revision() { return "block:p4@v1"; }
    get wish() { return { model: "opus", thinking: "high" }; }
    ignoredMethod() { return "not data"; }
  }

  const classProposal = new ReadonlyProposal();
  const gate1 = createMentionGate();
  const p1 = gate1.propose(classProposal);
  assert.equal(p1.decision, "ask");
  const p2 = p1.confirm(classProposal);
  assert.equal(p2.decision, "request");
  assert.equal(p2.proposal.wish.model, "opus");

  const inherited = Object.create(otherProposal) as RichProposal;
  const gate2 = createMentionGate();
  const i1 = gate2.propose(inherited);
  assert.equal(i1.decision, "ask");
  assert.equal(i1.confirm(inherited).decision, "request");

  let ownerReads = 0;
  const toctou = {
    gesture: "send" as const,
    requestId: "send:toctou",
    actorId: "ada",
    targets: [{
      kind: "agent" as const,
      get ownerId() {
        ownerReads++;
        return ownerReads === 1 ? "lin" : "ada";
      },
      agentId: "writer",
    }],
    content: "Review",
    revision: "block:p4@v1",
  };
  const t1 = createMentionGate().propose(toctou);
  assert.equal(t1.decision, "ask");
  assert.equal(ownerReads, 1);
});

test("malformed runtime inputs, hostile objects, cycles, and global symbols fail closed without throwing (talk-03, talk-04)", () => {
  const circular: Record<string, unknown> = { ...ownProposal };
  circular.self = circular;
  const throwing = {
    ...ownProposal,
    get content() { throw new Error("boom"); },
  };
  const withGlobalSymbol = { ...ownProposal, tag: Symbol.for("pick:note:4") };
  const withFunction = { ...ownProposal, hook: () => {} };
  const withMap = { ...ownProposal, extra: new Map([["a", 1]]) };
  const withDate = { ...ownProposal, at: new Date(0) };

  for (const bad of [null, undefined, 42, "send", [], {}, circular, throwing, withGlobalSymbol, withFunction, withMap, withDate]) {
    assert.equal(createMentionGate().propose(bad as unknown as MentionProposal).decision, "inert");
  }

  const gate = createMentionGate();
  const ask = gate.propose(otherProposal);
  assert.equal(ask.decision, "ask");
  assert.equal(ask.confirm(null as unknown as MentionProposal).decision, "inert");

  const reentrantGate = createMentionGate();
  const reentrantProposal = {
    ...ownProposal,
    get content() {
      assert.equal(reentrantGate.propose(ownProposal).decision, "inert");
      reentrantGate.cancel();
      return "Review";
    },
  };
  assert.equal(reentrantGate.propose(reentrantProposal).decision, "inert");
});

test("inert says why: nobody to ask, a proposal that can't be used, a question that is still open, or a gate that is finished", () => {
  const why = (step: MentionDecision) => step.decision === "inert" ? step.why : step.decision;
  for (const targets of [[], [{ kind: "reference" }]] as MentionTarget[][]) assert.equal(why(createMentionGate().propose({ ...ownProposal, targets })), "nobody");
  for (const bad of [null, { ...ownProposal, gesture: "paste" }, { ...ownProposal, requestId: "" }, { ...ownProposal, extra: new Map() }, { ...ownProposal, targets: [ownAgent, { kind: "person" }] }]) {
    assert.equal(why(createMentionGate().propose(bad as unknown as MentionProposal)), "unusable");
  }
  const gate = createMentionGate(), open = gate.propose(otherProposal);
  assert.equal(open.decision, "ask");
  assert.equal(why(gate.propose(otherProposal)), "waiting");
  assert.equal(why(open.confirm(otherProposal)), "request");
  assert.equal(why(open.confirm(otherProposal)), "finished");
  assert.equal(why(gate.propose(ownProposal)), "finished");
  for (const [update, expected] of [[{ ...otherProposal, targets: [] }, "nobody"], [null, "unusable"]] as const) {
    const asked = createMentionGate().propose(otherProposal);
    assert.equal(asked.decision, "ask");
    assert.equal(why(asked.confirm(update as unknown as MentionProposal)), expected);
  }
});

test("somebody else's agent needs the question also when it stands before my own", () => {
  for (const targets of [[linAgent, ownAgent], [exaTool, ownAgent], [linAgent, { kind: "reference" }, ownAgent]] as MentionTarget[][]) assert.equal(createMentionGate().propose({ ...ownProposal, targets }).decision, "ask");
});

test("a model that is chosen for the first time while the question is open makes a new question", () => {
  const { wish: _wish, ...without } = otherProposal, first = createMentionGate().propose<RichProposal>(without);
  assert.equal(first.decision, "ask");
  const second = first.confirm(otherProposal);
  assert.equal(second.decision, "ask");
  assert.deepEqual(second.proposal.wish, otherProposal.wish);
  assert.equal(second.confirm(otherProposal).decision, "request");
});
