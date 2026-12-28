import assert from "node:assert/strict";
import { test } from "node:test";
import { decideMention, type MentionEvent, type MentionProposal, type MentionState } from "../../../src/modules/mention/intent.ts";

const own = {
  kind: "agent", actorId: "ada", ownerId: "ada", agentId: "writer",
  content: "Review this paragraph", revision: "note:4",
} as const;
const other = { ...own, ownerId: "lin" } as const;
const tool = {
  kind: "external-tool", actorId: "ada", toolId: "publish",
  content: own.content, revision: own.revision,
} as const;

function decisions(...events: MentionEvent[]) {
  let state: MentionState = "ready";
  return events.map(event => {
    const step = decideMention(state, event);
    state = step.state;
    return step.decision;
  });
}

function local(proposal: MentionProposal) {
  const localId = Symbol("proposal");
  return {
    select: { kind: "select", localId, proposal },
    submit: { kind: "submit", localId, proposal },
    confirm: { kind: "confirm", localId, proposal },
    cancel: { kind: "cancel", localId },
  } as const;
}

test("receiving, opening, syncing, replaying, pasting or importing an @ never proposes work", () => {
  for (const kind of ["receive", "open", "sync", "replay", "paste", "import", "legacy", "undo", "redo"]) {
    const data = { kind, text: "@ada@writer", proposal: own, local: true, confirmed: true };
    assert.deepEqual(decisions(JSON.parse(JSON.stringify(data))), ["inert"], kind);
    const withLocalId = { ...JSON.parse(JSON.stringify(data)), localId: Symbol("proposal") };
    assert.deepEqual(decisions(withLocalId), ["inert"], kind);
  }
});

test("serialized local actions cannot request, prompt or answer a live confirmation", () => {
  const pending = local(other);
  const replay = (event: MentionEvent) => JSON.parse(JSON.stringify(event));
  assert.deepEqual(decisions(replay(local(own).submit), replay(pending.select)), ["inert", "inert"]);
  assert.deepEqual(decisions(pending.select, replay(pending.confirm), pending.confirm), ["confirm", "inert", "request"]);
});

test("selecting or submitting a reference is inert even if the words resemble a call", () => {
  const reference = { kind: "reference", content: "@ada@writer" } as const;
  const { select, submit } = local(reference);
  assert.deepEqual(decisions(select), ["inert"]);
  assert.deepEqual(decisions(submit), ["inert"]);
});

test("a local pick or submit of one's own agent requests once, including pick followed by send", () => {
  const { select, submit, confirm } = local(own);
  assert.deepEqual(decisions(select, submit, confirm), ["request", "inert", "inert"]);
  assert.deepEqual(decisions(submit, submit), ["request", "inert"]);
});

for (const proposal of [other, tool]) {
  const target = proposal.kind === "agent" ? "another person's agent" : "an external tool";
  test(`asking ${target} prompts once and only the first matching confirmation requests`, () => {
    const { select, submit, confirm } = local(proposal);
    assert.deepEqual(decisions(select, submit, confirm, confirm), ["confirm", "inert", "request", "inert"]);
    assert.deepEqual(decisions(submit, { ...confirm, proposal: { ...proposal } }), ["confirm", "request"]);
    assert.deepEqual(decisions(confirm), ["inert"]);
  });

  test(`a cancelled or superseded confirmation for ${target} cannot be reused for identical words and target`, () => {
    const { select, cancel, confirm } = local(proposal);
    assert.deepEqual(decisions(select, cancel, confirm, select), ["confirm", "inert", "inert", "inert"]);
    const next = local(proposal);
    assert.deepEqual(decisions(next.select, confirm, next.confirm), ["confirm", "inert", "request"]);
  });
}

test("a different local pick or send invalidates the pending proposal before a late answer", () => {
  const first = local(other);
  const replacement = local(tool);
  for (const event of [replacement.select, replacement.submit]) {
    assert.deepEqual(decisions(first.select, event, first.confirm), ["confirm", "inert", "inert"]);
  }
});

test("a changed actor, revision, content or target invalidates the proposal even after reverting", () => {
  const { submit, confirm } = local(other);
  const changes: MentionProposal[] = [
    { ...other, actorId: "lin" }, { ...other, revision: "note:5" }, { ...other, content: own.content + " " },
    { ...other, agentId: "reviewer" }, { ...other, ownerId: "sam" }, own, tool, { kind: "reference" },
  ];
  for (const proposal of changes) {
    assert.deepEqual(decisions(submit, { ...confirm, proposal }, confirm), ["confirm", "inert", "inert"]);
  }
  const ask = local(tool);
  const changed = { ...ask.confirm, proposal: { ...tool, toolId: "upload" } };
  assert.deepEqual(decisions(ask.select, changed, ask.confirm), ["confirm", "inert", "inert"]);
});

test("an edit between pick and send cannot recycle the pick or its confirmation", () => {
  const { select, submit, confirm } = local(other);
  const changed = { ...submit, proposal: { ...other, content: "Publish this paragraph" } };
  assert.deepEqual(decisions(select, changed, confirm), ["confirm", "inert", "inert"]);
});

test("changing the caller's object in place cannot change what the person was asked to confirm", () => {
  const draft = { ...other, content: "Review" };
  const { select, confirm } = local(draft);
  const pending = decideMention("ready", select);
  assert.equal(pending.decision, "confirm");
  draft.content = "Publish";
  assert.equal(decideMention(pending.state, confirm).decision, "inert");
});

test("an unresolved identity, a broadcast or a missing revision is not an explicit target", () => {
  const invalid: MentionProposal[] = [
    { ...own, actorId: "", ownerId: "" }, { ...own, ownerId: "*" }, { ...own, agentId: "*" },
    { ...own, agentId: " " }, { ...tool, toolId: "" }, { ...other, revision: "" },
  ];
  for (const proposal of invalid) assert.deepEqual(decisions(local(proposal).submit), ["inert"]);
});

test("solo workspace starts own agent directly while still requiring single confirmation for external tools", () => {
  const soloOwn = {
    kind: "agent", actorId: "me", ownerId: "me", agentId: "alphaino",
    content: "请总结这一段 🚀", revision: "doc:1@v3",
  } as const;
  const soloEmpty = { ...soloOwn, content: "" } as const;
  const soloLong = { ...soloOwn, content: "字".repeat(20_000) } as const;
  const soloTool = {
    kind: "external-tool", actorId: "me", toolId: "zotero.read",
    content: "Fetch citation", revision: "doc:1@v3",
  } as const;
  for (const proposal of [soloOwn, soloEmpty, soloLong]) {
    assert.deepEqual(decisions(local(proposal).select), ["request"]);
    assert.deepEqual(decisions(local(proposal).submit), ["request"]);
  }
  const ask = local(soloTool);
  assert.deepEqual(decisions(ask.select, ask.confirm, ask.confirm), ["confirm", "request", "inert"]);
  const askSend = local(soloTool);
  assert.deepEqual(decisions(askSend.submit, askSend.confirm, askSend.confirm), ["confirm", "request", "inert"]);
});

test("non-local events and restored pending states never authorize or disrupt a live local gesture", () => {
  const liveOwn = local(own);
  const syncedOwn = JSON.parse(JSON.stringify(liveOwn.select)) as MentionEvent;
  const legacyEvent = { kind: "legacy", localId: liveOwn.select.localId, proposal: own } as unknown as MentionEvent;
  assert.deepEqual(decisions(syncedOwn, legacyEvent, liveOwn.select), ["inert", "inert", "request"]);

  const liveOther = local(other);
  const inFlightNonLocal = ["receive", "open", "sync", "replay", "paste", "import", "undo", "redo"].map(
    kind => ({ kind, localId: liveOther.select.localId, proposal: other }) as unknown as MentionEvent,
  );
  assert.deepEqual(
    decisions(liveOther.select, ...inFlightNonLocal, liveOther.confirm, liveOther.confirm),
    ["confirm", ...inFlightNonLocal.map(() => "inert"), "request", "inert"],
  );

  const pending = decideMention("ready", liveOther.select);
  assert.equal(pending.decision, "confirm");
  const restored = JSON.parse(JSON.stringify(pending.state)) as MentionState;
  assert.equal(decideMention(restored, liveOther.confirm).decision, "inert");
  const afterSelect = decideMention(restored, liveOwn.select);
  assert.deepEqual(afterSelect, { state: "closed", decision: "inert" });
});

test("cross-editor confirmations and cancellations stay isolated per local proposal", () => {
  const editorA = local(other);
  const editorB = local(other);

  const startA = decideMention("ready", editorA.select);
  const startB = decideMention("ready", editorB.submit);
  assert.equal(startA.decision, "confirm");
  assert.equal(startB.decision, "confirm");

  const crossCancel = decideMention(startA.state, editorB.cancel);
  assert.equal(crossCancel.decision, "inert");
  const crossConfirm = decideMention(crossCancel.state, editorB.confirm);
  assert.equal(crossConfirm.decision, "inert");
  assert.equal(decideMention(crossConfirm.state, editorA.confirm).decision, "request");
  assert.equal(decideMention(startB.state, editorB.confirm).decision, "request");

  for (const competing of [local({ kind: "reference" }).select, local(own).select, local(own).submit]) {
    assert.deepEqual(decisions(editorA.select, competing, editorA.confirm), ["confirm", "inert", "inert"]);
  }
});

test("premature confirmation, repeated cancellation, and gesture order cannot authorize or escalate a proposal", () => {
  const ownGesture = local(own);
  assert.deepEqual(decisions(ownGesture.confirm, ownGesture.select), ["inert", "inert"]);
  assert.deepEqual(decisions(ownGesture.cancel, ownGesture.submit), ["inert", "inert"]);

  const ask = local(other);
  assert.deepEqual(decisions(ask.submit, ask.submit, ask.confirm, ask.confirm), ["confirm", "inert", "request", "inert"]);
  assert.deepEqual(decisions(ask.submit, ask.select, ask.confirm), ["confirm", "inert", "request"]);
  assert.deepEqual(decisions(ask.select, ask.cancel, ask.cancel, ask.confirm), ["confirm", "inert", "inert", "inert"]);
  assert.deepEqual(decisions(ask.select, ask.confirm, ask.cancel, ask.confirm), ["confirm", "request", "inert", "inert"]);

  const escalateToOwn = { kind: "submit", localId: ask.select.localId, proposal: own } as const;
  assert.deepEqual(decisions(ask.select, escalateToOwn, ask.confirm), ["confirm", "inert", "inert"]);
});

test("passive references with agent fields, unknown target kinds, and external-tool field changes are rejected", () => {
  const disguisedRef = { ...own, kind: "reference" } as unknown as MentionProposal;
  const personTarget = { ...own, kind: "person" } as unknown as MentionProposal;
  const groupTarget = { ...own, kind: "group" } as unknown as MentionProposal;
  for (const proposal of [disguisedRef, personTarget, groupTarget]) {
    const g = local(proposal);
    assert.deepEqual(decisions(g.select, g.confirm), ["inert", "inert"]);
    assert.deepEqual(decisions(g.submit, g.confirm), ["inert", "inert"]);
  }

  const toolChanges: MentionProposal[] = [
    { ...tool, actorId: "lin" }, { ...tool, revision: "note:5" },
    { ...tool, content: tool.content + "!" }, own, other, { kind: "reference" },
  ];
  for (const changed of toolChanges) {
    const g = local(tool);
    assert.deepEqual(decisions(g.submit, { ...g.confirm, proposal: changed }, g.confirm), ["confirm", "inert", "inert"]);
  }

  const mutableOther = { ...other, ownerId: "lin" as string };
  const askOther = local(mutableOther);
  const pendingOther = decideMention("ready", askOther.select);
  mutableOther.ownerId = "ada";
  assert.equal(decideMention(pendingOther.state, askOther.confirm).decision, "inert");

  const mutableTool = { ...tool, toolId: "publish" as string };
  const askTool = local(mutableTool);
  const pendingTool = decideMention("ready", askTool.submit);
  mutableTool.toolId = "delete";
  assert.equal(decideMention(pendingTool.state, askTool.confirm).decision, "inert");

  const malformed: MentionProposal[] = [
    { ...own, actorId: " ada" }, { ...own, ownerId: "ada " }, { ...own, revision: " note:4" },
    { ...own, actorId: "*" }, { ...own, revision: "*" }, { ...tool, toolId: "*" },
    { ...tool, toolId: " publish" }, { ...own, content: null as unknown as string },
  ];
  for (const proposal of malformed) {
    assert.deepEqual(decisions(local(proposal).select), ["inert"]);
  }
});
