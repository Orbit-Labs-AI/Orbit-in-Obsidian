import assert from "node:assert/strict";
import { test } from "node:test";
import type { RecordProof } from "../../src/contracts/identity.ts";
import type { Stamp } from "../../src/kernel/index.ts";
import { nameAuthor } from "../../src/shared/author.ts";
import {
  BEFORE_TEAM_SENTENCE,
  EARLIER_ORBIT_SENTENCE,
  isRecordProven,
  needsUnprovenSign,
  proofStandIn,
  recordProof,
  UNPROVEN_CHECK_DEVICE,
  UNPROVEN_LABEL,
  UNPROVEN_SENTENCE,
  UNPROVEN_SIGN,
} from "../../src/shared/record-proof.ts";
import { h, mount, ProofMark } from "../../src/ui/index.ts";
import { domHost } from "../ui/dom-host.ts";

const signedStamp = (act = "w1.1", key = "K".repeat(43)): Stamp => ({
  act,
  n: 1,
  at: "2026-12-30T01:00:00.000Z",
  by: { person: "bob" },
  device: "dev-bob",
  key,
});

const unsignedStamp = (act = "w1.2"): Stamp => ({
  act,
  n: 2,
  at: "2026-12-30T01:00:00.000Z",
  by: { person: "bob" },
  device: "dev-bob",
  group: "a".repeat(20),
});

test("recordProof handles solo/private, fail-closed team fallback, brought-along quiet records, and weakest-state combination", () => {
  const unsigned = unsignedStamp();
  assert.equal(isRecordProven(unsigned, { workspace: "solo" }), true);
  assert.equal(isRecordProven(unsigned, { workspace: "team", private: true }), true);

  const noSig = recordProof(unsigned, { workspace: "team" });
  assert.equal(noSig.state, "unproven");
  assert.equal(noSig.why, "unsigned");
  assert.equal(needsUnprovenSign(noSig), true);

  const signedOldStamp: Stamp = { act: "w0.1", n: 1, device: null, by: { person: "bob" }, key: "K".repeat(43), old: { from: "team/v23", place: "comments.json" } };
  const signedOld = recordProof(signedOldStamp, { workspace: "team" });
  assert.equal(signedOld.state, "unproven");
  assert.equal(signedOld.why, "old");
  assert.equal(needsUnprovenSign(signedOld), false);

  const forgedOldStamp: Stamp = { act: "w0.2", n: 1, device: null, by: { person: "bob" }, old: { from: "team/v23", place: "comments.json" } };
  const forgedOld = recordProof(forgedOldStamp, { workspace: "team" });
  assert.equal(forgedOld.state, "unproven");
  assert.equal(forgedOld.why, "unsigned");
  assert.equal(needsUnprovenSign(forgedOld), true);

  const standIn = proofStandIn({
    "w1.1": "proven",
    "w1.2": { state: "unproven", why: "unsigned" },
    "w1.3": { state: "unknown", deviceName: "Bob’s phone" },
    "w1.4": { state: "proven", why: "before-team", person: "alice" },
    "w0.1": { state: "unproven", why: "old" },
  });
  assert.equal(recordProof([signedOldStamp, unsignedStamp("w1.2")], { workspace: "team", proof: standIn }).why, "unsigned");
  assert.equal(recordProof([signedStamp("w1.1"), signedStamp("w1.3")], { workspace: "team", proof: standIn }).deviceName, "Bob’s phone");
  const preTeam = recordProof(signedStamp("w1.4"), { workspace: "team", identity: { proof: standIn } });
  assert.equal(preTeam.state, "proven");
  assert.equal(preTeam.why, "before-team");
  assert.equal(needsUnprovenSign(preTeam), false);
});

test("nameAuthor forwards act, key, and group to identity.byline", () => {
  let received: { act?: string | undefined; key?: string | undefined; group?: string | undefined } = {};
  nameAuthor({ ...signedStamp("w9.4", "Z".repeat(43)), group: "b".repeat(20) }, {
    me: "carol",
    workspace: "team",
    identity: {
      byline: wrote => {
        received = { act: wrote.act, key: wrote.key, group: wrote.group };
        return { you: false, name: "Bob", person: "bob", agent: null, sure: "known" };
      },
    },
  });
  assert.deepEqual(received, { act: "w9.4", key: "Z".repeat(43), group: "b".repeat(20) });
});

test("loading proof shows no sign and no words in lists or when opened; device and unsigned still show the sign and sentence", () => {
  const loading: RecordProof = { state: "unknown", why: "loading", device: "dev-bob", deviceName: "Bob’s phone", signer: "K".repeat(43), person: null };
  assert.equal(needsUnprovenSign(loading), false);
  const device: RecordProof = { state: "unknown", why: "device", device: "dev-bob", deviceName: "Bob’s phone", signer: "K".repeat(43), person: null };
  assert.equal(needsUnprovenSign(device), true);
  const unsigned: RecordProof = { state: "unproven", why: "unsigned", device: "dev-bob", deviceName: null, signer: null, person: null };
  assert.equal(needsUnprovenSign(unsigned), true);

  const env = domHost();
  const prevDoc = globalThis.document;
  (globalThis as unknown as { document: Document }).document = env.dom.document;
  try {
    const place = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(place);
    const render = (proof: RecordProof, mode: "icon" | "badge" | "line"): string => {
      const m = mount(env.host, place, () => h(ProofMark, { proof, mode }));
      env.flushFrames();
      const text = place.textContent?.trim() ?? "";
      m.end();
      return text;
    };
    for (const mode of ["icon", "badge", "line"] as const) {
      assert.equal(render(loading, mode), "", `loading shows nothing in ${mode} mode`);
      assert.equal(render(device, mode).includes(UNPROVEN_SENTENCE[1]), true, `device shows the sentence in ${mode} mode`);
    }
    assert.equal(render(unsigned, "icon").includes(UNPROVEN_SENTENCE[1]), true);
    assert.equal(render(unsigned, "line").includes(UNPROVEN_SENTENCE[1]), true);
  } finally {
    (globalThis as unknown as { document: Document }).document = prevDoc;
    env.dispose();
  }
});

test("ProofMark renders quietly per mode: no sign for proven/before-team/old in lists, quiet line when opened, sign+sentence for unproven/unknown", () => {
  const env = domHost();
  const prevDoc = globalThis.document;
  (globalThis as unknown as { document: Document }).document = env.dom.document;
  try {
    const place = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(place);
    const inspected: string[] = [];
    const standIn = proofStandIn({
      "w1.1": "proven",
      "w1.2": { state: "unproven", why: "unsigned" },
      "w1.3": { state: "unknown", why: "device", signer: "K".repeat(43) },
      "w1.4": { state: "proven", why: "before-team", person: "alice" },
      "w1.5": { state: "unproven", why: "old" },
    });

    const checkRender = (node: ReturnType<typeof h>, assertFn: (text: string) => void) => {
      const m = mount(env.host, place, () => node);
      env.flushFrames();
      assertFn(place.textContent?.trim() ?? "");
      m.end();
    };

    checkRender(h(ProofMark, { proof: standIn(signedStamp("w1.1")), mode: "line" }), text => assert.equal(text, ""));
    checkRender(h(ProofMark, { proof: standIn(signedStamp("w1.4")), mode: "icon" }), text => assert.equal(text, ""));
    checkRender(h(ProofMark, { proof: standIn(signedStamp("w1.4")), mode: "badge" }), text => assert.equal(text, ""));
    checkRender(h(ProofMark, { proof: standIn(signedStamp("w1.4")), mode: "line" }), text => assert.equal(text, BEFORE_TEAM_SENTENCE[1]));
    checkRender(h(ProofMark, { proof: standIn(signedStamp("w1.5")), mode: "icon" }), text => assert.equal(text, ""));
    checkRender(h(ProofMark, { proof: standIn(signedStamp("w1.5")), mode: "badge" }), text => assert.equal(text, ""));
    checkRender(h(ProofMark, { proof: standIn(signedStamp("w1.5")), mode: "line" }), text => assert.equal(text, EARLIER_ORBIT_SENTENCE[1]));
    checkRender(h(ProofMark, { proof: standIn(unsignedStamp("w1.2")), mode: "line" }), text => assert.ok(text.includes(UNPROVEN_SENTENCE[1])));
    checkRender(h(ProofMark, { proof: standIn(unsignedStamp("w1.2")), mode: "icon" }), text => {
      assert.ok(text.includes(UNPROVEN_SENTENCE[1]));
      assert.equal(UNPROVEN_SIGN, "shield-alert");
    });

    const m3 = mount(env.host, place, () => h(ProofMark, {
      proof: standIn(signedStamp("w1.3")),
      mode: "badge",
      onInspect: key => { inspected.push(key); },
    }));
    env.flushFrames();
    assert.ok(place.textContent?.includes(UNPROVEN_LABEL[1]));
    const btn = place.querySelector("button");
    assert.ok(btn && btn.textContent?.includes(UNPROVEN_CHECK_DEVICE[1]));
    btn.click();
    assert.deepEqual(inspected, ["K".repeat(43)]);
    m3.end();
  } finally {
    (globalThis as unknown as { document: Document }).document = prevDoc;
    env.dispose();
  }
});
