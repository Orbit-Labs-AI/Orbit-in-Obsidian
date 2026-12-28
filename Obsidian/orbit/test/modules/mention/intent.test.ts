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
