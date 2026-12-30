import assert from "node:assert/strict";
import { test } from "node:test";
import type { ActId, Stamp } from "../../../src/kernel/index.ts";
import type { ProofSource } from "../../../src/shared/record-credit.ts";
import { creditedBy } from "../../../src/shared/record-credit.ts";
import { extractDeletionMeta } from "../../../src/modules/document/index-state.ts";

const at = "2026-12-29T10:00:00.000Z", none = { device: "phone", deviceName: null, signer: null, person: null };
const wrote = (more: object): Stamp => ({ act: "a.1" as ActId, n: 1, at, by: { person: "chenmo" }, device: "phone", ...more }) as Stamp;
const identity: ProofSource = { proof: stamp => stamp.old ? { ...none, state: "unproven", why: "old" }
  : stamp.group === "before" ? { ...none, state: "proven", why: "before-team", person: "chenmo" }
  : stamp.key === "key" ? { ...none, state: "proven", signer: "key", person: "chenmo" } : { ...none, state: "unproven", why: "unsigned" } };
const by = (stamp: Stamp, kind: "solo" | "team" = "team", source: ProofSource | undefined = identity, isPrivate = false) =>
  extractDeletionMeta(stamp, creditedBy({ workspace: { kind }, isPrivateAct: () => isPrivate }, () => source)).by;

test("core-198: a deleted file names only the member whom the proof names", { tags: ["identity.trust"] }, () => {
  assert.equal(by(wrote({})), undefined, "nobody signed it");
  assert.equal(by(wrote({ key: "key" })), "chenmo");
  assert.equal(by(wrote({ group: "before" })), "chenmo", "from before the team");
  assert.equal(by(wrote({ key: "key", old: { from: "team:files", place: "a.json" } })), "chenmo", "imported");
  assert.equal(by(wrote({ key: "key" }), "team", undefined), undefined, "nobody is named while the identity is loading");
  assert.equal(by(wrote({ key: "key", old: { from: "team:files", place: "a.json" } }), "team", undefined), undefined);
  assert.equal(by(wrote({}), "solo"), "chenmo");
  assert.equal(by(wrote({}), "team", identity, true), "chenmo", "a private record is one's own");
  assert.equal(extractDeletionMeta(wrote({}), () => null).at, at, "the time stays");
});
