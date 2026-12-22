import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { pastsOf } = require("../collab/document-owners.js");

const gives = (from, to, actor = from) => ({ op: "owner", actor, from, to });
const pasts = (owner, ...hands) => pastsOf(hands.map((hand, order) => ({ ...hand, order })), owner, ({ actor }) => (actor === "maybe" ? null : actor === "maint"))?.map(had => Object.fromEntries(had)) ?? null;

describe("who may have had a page before its present owner, and until which line", () => {
  it("nobody, while no line says how the page came to its owner", () => {
    assert.deepEqual(pasts("bob"), [{}]);
    assert.deepEqual(pasts("bob", gives("alice", "erin"), gives("bob", "bob")), [{}]);
    assert.deepEqual(pasts("", gives("alice", "")), [{}], "a page without an owner");
  });

  it("everybody who handed it on, until they did so last, and its past may begin with each of them", () => {
    assert.deepEqual(pasts("erin", gives("alice", "bob"), gives("bob", "erin")), [{ bob: 1, alice: 0 }, { bob: 1 }, {}]);
  });

  it("somebody who only claims to have had it adds a past of their own and takes none away, also in front of the first owner", () => {
    assert.deepEqual(pasts("bob", gives("alice", "bob"), gives("dave", "bob")), [{ dave: 1 }, { alice: 0 }, {}]);
    assert.deepEqual(pasts("bob", gives("dave", "alice"), gives("alice", "bob")), [{ alice: 1, dave: 0 }, { alice: 1 }, {}]);
    assert.deepEqual(pasts("bob", gives("alice", "bob"), gives("alice", "bob")), [{ alice: 1 }, { alice: 0 }, {}], "the same owner twice");
  });

  it("only who gives it or a maintainer can tell of a hand-over, and after a maintainer's word no other past is possible before it", () => {
    assert.deepEqual(pasts("bob", gives("alice", "bob", "dave")), [{}]);
    assert.deepEqual(pasts("bob", gives("dave", "bob"), gives("alice", "bob", "maint")), [{ alice: 1 }]);
    assert.deepEqual(pasts("erin", gives("alice", "bob", "maint"), gives("bob", "erin")), [{ bob: 1, alice: 0 }, {}]);
  });

  it("the word of somebody who may have been a maintainer adds a past and rules none out", () => {
    assert.deepEqual(pasts("bob", gives("dave", "bob"), gives("alice", "bob", "maybe")), [{ alice: 1 }, { dave: 0 }, {}]);
  });

  it("a page that the hand-overs themselves bring back begins a new turn, one that was given away in vain does not", () => {
    assert.deepEqual(pasts("bob", gives("alice", "bob"), gives("bob", "alice"), gives("alice", "bob")), [{ alice: 2 }, {}]);
    assert.deepEqual(pasts("bob", gives("dave", "bob"), gives("bob", "alice"), gives("alice", "erin"), gives("erin", "bob")), [{ erin: 3, alice: 2, dave: 0 }, { erin: 3, alice: 2 }, { erin: 3 }, {}]);
    assert.deepEqual(pasts("bob", gives("alice", "bob"), gives("bob", "erin")), [{ alice: 0 }, {}], "erin never got it");
    assert.deepEqual(pasts("erin", gives("alice", "bob"), gives("bob", "dave"), gives("bob", "erin")), [{ bob: 2, alice: 0 }, { bob: 2 }, {}], "dave never got it");
  });

  it("a page may go to and fro for years, but where the claims contradict each other without end there is no answer", () => {
    const turns = Array.from({ length: 150 }, (_, turn) => (turn % 2 ? gives("bob", "alice") : gives("alice", "bob")));
    assert.deepEqual(pasts("alice", ...turns), [{ bob: 149 }, {}]);
    const layers = ["dave", "erin", "frank", "grace", "heidi"].flatMap((login, layer, all) => Array.from({ length: 20 }, () => gives(login, all[layer + 1] || "alice")));
    assert.equal(pasts("alice", ...layers), null);
  });
});
