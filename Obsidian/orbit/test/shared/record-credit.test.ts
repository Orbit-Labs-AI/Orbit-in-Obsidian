import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { ProofReason, RecordProof, Wrote } from "../../src/contracts/identity.ts";
import { changeStamp, creditedAuthor, creditsProof, isCredited, isCreditedTo, proofOf, proofWho, recordProofOf, recordStamps } from "../../src/shared/record-credit.ts";
import { needsUnprovenSign, proofStandIn } from "../../src/shared/record-proof.ts";

const made: Wrote = { act: "w1.1", by: { person: "ada" }, device: "mac", key: "K" };
const imported: Wrote = { ...made, act: "w1.2", old: { from: "dev.23", place: "board" } };
const saying = (state: RecordProof["state"], why?: ProofReason, person?: string | null) => ({ proof: proofStandIn({ state, ...why && { why }, ...person !== undefined && { person } }) });
const team = (identity: { readonly proof?: ((wrote: Wrote) => RecordProof) | undefined } | null) => ({ workspace: "team" as const, identity });

test("a change brought over speaks for its earlier author, and the person who brought it answers for the import", () => {
  strictEqual(changeStamp(made, undefined), made);
  const old = { from: "dev23", place: "old.md", by: { person: "bob" } };
  deepStrictEqual(changeStamp(made, old), { ...made, device: null, by: { person: "bob" }, old: { ...old, broughtBy: { person: "ada" } } });
  deepStrictEqual(changeStamp(made, { ...old, made: { by: { person: "dan" } } }).by, { person: "dan" });
  deepStrictEqual(changeStamp(made, { ...old, made: {} }).by, undefined);
});

test("a team credits what is proven and what a proven import brought over, and nothing else", () => {
  strictEqual(isCredited(made, team(saying("proven"))), true);
  strictEqual(isCredited(made, team(saying("proven", "before-team"))), true);
  strictEqual(isCredited(imported, team(saying("unproven", "old"))), true);
  for (const why of ["unsigned", "mismatch", "removed"] as const) for (const stamp of [made, imported]) strictEqual(isCredited(stamp, team(saying("unproven", why))), false, why);
  for (const why of ["device", "loading"] as const) for (const stamp of [made, imported]) strictEqual(isCredited(stamp, team(saying("unknown", why))), false, why);
  strictEqual(isCredited(null, team(saying("proven"))), false);
  for (const stamp of [made, imported]) for (const identity of [null, {}]) strictEqual(isCredited(stamp, team(identity)), false);
  for (const identity of [null, {}]) {
    const proof = proofOf([imported, imported], team(identity));
    deepStrictEqual([proof.why, creditsProof(proof), needsUnprovenSign(proof)], ["loading", false, false]);
  }
  strictEqual(creditsProof(proofOf([made, imported], team({ proof: proofStandIn({ "w1.1": "proven", "w1.2": { state: "unproven", why: "old" } }) }))), true);
  strictEqual(creditsProof(proofOf([made, imported], team({ proof: proofStandIn({ "w1.1": { state: "unproven", why: "mismatch" }, "w1.2": { state: "unproven", why: "old" } }) }))), false);
});

test("alone and in private everything counts, without an identity", () => {
  for (const context of [{ workspace: "solo" as const }, { workspace: "team" as const, private: true }]) {
    for (const stamp of [made, imported, null]) strictEqual(isCredited(stamp, context), true);
    strictEqual(proofOf(null, context).state, "proven");
  }
});

test("a record counts as a person's only if every stamp does, by the same hand", () => {
  const proven = team(saying("proven")), old = team(saying("unproven", "old"));
  strictEqual(isCreditedTo([made, null], { person: "ada" }, proven), true);
  strictEqual(isCreditedTo(made, { person: "bob" }, proven), false);
  strictEqual(isCreditedTo([], { person: "ada" }, proven), false);
  strictEqual(isCreditedTo(imported, { person: "ada" }, old), true);
  strictEqual(isCreditedTo(imported, { person: "bob" }, old), false);
  strictEqual(isCreditedTo([imported, made], { person: "ada" }, team({ proof: proofStandIn({ "w1.1": { state: "unproven", why: "unsigned" }, "w1.2": { state: "unproven", why: "old" } }) })), false);
  const founder: Wrote = { ...made, by: { person: "me" } };
  const beforeTeam = team(saying("proven", "before-team", "ada"));
  for (const [person, his] of [["ada", true], ["me", true], ["bob", false]] as const) strictEqual(isCreditedTo(founder, { person }, beforeTeam), his, person);
  strictEqual(isCreditedTo(made, { person: "me" }, proven), false);
  strictEqual(isCreditedTo(founder, { person: "me" }, team(saying("unproven", "unsigned"))), false);
  const byAgent: Wrote = { ...made, by: { person: "ada", agent: { id: "helper" } } };
  strictEqual(isCreditedTo(byAgent, { person: "ada" }, proven), false);
  strictEqual(isCreditedTo(byAgent, { person: "ada", agent: "helper" }, proven), true);
  strictEqual(isCreditedTo(made, { person: "ada", agent: "helper" }, proven), false);
});

test("a name in a field is read only under a credited stamp; what is being written now needs none", () => {
  const forged = proofWho("team", "ada", "mac", saying("unproven", "mismatch"), { old: true });
  strictEqual(forged("ada", made), null);
  strictEqual(forged("ada", { device: "mac" }), "ada");
  strictEqual(proofWho("team", "ada", "mac", saying("unproven", "old"), { old: true })("bob", imported), "bob");
  strictEqual(proofWho("team", "ada", "mac", saying("unproven", "old"))("bob", imported), null);
  strictEqual(proofWho("team", "ada", "mac", null, { private: true })("ada", made), "ada");
});

test("a credited author keeps the person the proof names and never an uncredited or forged last stamp", () => {
  const crafted = { ...made, by: { person: "me", agent: { id: "helper" } }, act: "a1" }, last = { ...crafted, act: "a2" };
  const beforeTeam = team(saying("proven", "before-team", "ada"));
  deepStrictEqual(creditedAuthor(crafted, last, beforeTeam), { person: "ada", agent: "helper" });
  strictEqual(creditedAuthor(made, made, team(saying("unproven", "unsigned"))), null);
  strictEqual(creditedAuthor(made, { ...made, act: "a2" }, team({ proof: proofStandIn(wrote => wrote.act === "a2" ? { state: "unproven", why: "unsigned" } : "proven") })), null);
  deepStrictEqual(creditedAuthor(imported, imported, team(saying("unproven", "old"))), { person: "ada", agent: null });
  const other = { ...made, act: "a3", by: { person: "bob" } };
  deepStrictEqual(creditedAuthor(made, other, team({ proof: proofStandIn(wrote => wrote.act === "a3" ? { state: "proven", why: "before-team", person: "bob" } : "proven") })), { person: "ada", agent: null });
  deepStrictEqual(creditedAuthor(made, made, { workspace: "solo" }), { person: "ada", agent: null });
  deepStrictEqual(creditedAuthor(made, made, { workspace: "team", private: true }), { person: "ada", agent: null });
});

const home = {
  id: "things",
  fields: {
    title: {}, tags: { merges: "names" }, people: { merges: "persons" },
    links: { merges: "each", keyOf: (one: { readonly id: string }) => one.id },
  },
};
const lookAt = (secret: boolean, gone = false) => {
  const asked: string[] = [], by = (act: string): Wrote => ({ ...made, act });
  const row = { title: "A", tags: { red: true }, people: { bob: true }, links: [{ id: "x" }, { id: "y" }], $: { made: by("a"), last: by("b"), private: secret } };
  return {
    asked,
    look: {
      get: () => gone ? undefined : row,
      deleted: () => gone ? row : undefined,
      wrote: (_of: typeof home, _key: string, field: string, member?: string) => { asked.push(member ? `${field}/${member}` : field); return field === "title" ? by("a") : by(member ?? field); },
    },
  };
};

test("a record's stamps are made, last, and each field and member, each act once; a deleted record keeps its own", () => {
  for (const gone of [false, true]) {
    const { look, asked } = lookAt(false, gone);
    deepStrictEqual(recordStamps(look, home, "thing:1").map(one => one.act), ["a", "b", "red", "bob", "x", "y"]);
    deepStrictEqual(asked, ["title", "tags/red", "people/bob", "links/x", "links/y"]);
  }
});

test("the proof of a whole record takes private from the record, and one forged member marks it", () => {
  const forgedMember = { proof: proofStandIn({ y: { state: "unproven", why: "unsigned" } }) };
  strictEqual(needsUnprovenSign(recordProofOf(lookAt(false).look, home, "thing:1", { workspace: "team", identity: forgedMember })), true);
  for (const gone of [false, true]) strictEqual(recordProofOf(lookAt(true, gone).look, home, "thing:1", { workspace: "team", identity: forgedMember }).state, "proven");
});
