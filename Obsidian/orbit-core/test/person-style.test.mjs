import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { loadOrbitModule } from "./helpers/kit-dom.mjs";

const load = () => loadOrbitModule("collab/person-style.js");
const roster = ["zoe", "Alice", "bob", "carol"].map(id => ({ id }));

let previousApp;
afterEach(() => {
  if (previousApp === undefined) delete globalThis.app;
  else globalThis.app = previousApp;
  previousApp = undefined;
});

describe("person colours", () => {
  it("every plugin gives a member the same colour", () => {
    const first = load(), second = load();
    for (const member of roster) assert.equal(first.personColor(member.id, roster), second.personColor(member.id.toUpperCase(), roster));
    assert.notEqual(first.personColor("alice", roster), first.personColor("bob", roster));
    assert.equal(first.personColor("stranger", roster), first.personHue("stranger"));
  });

  it("reads a roster it was given once, however many avatars it colours", () => {
    const { personColor } = load();
    let reads = 0;
    const members = new Proxy(roster, { get(target, name, receiver) { if (name === "map") reads++; return Reflect.get(target, name, receiver); } });
    for (let index = 0; index < 1000; index++) personColor(roster[index % roster.length].id, members);
    assert.equal(reads, 1);
  });

  it("asks Identity for the roster once per turn, and again in the next one", async () => {
    previousApp = globalThis.app;
    let calls = 0;
    globalThis.app = { plugins: { plugins: { "orbit-identity": { api: { getMembers: () => { calls++; return roster.map(member => ({ ...member })); } } } } } };
    const { personColor } = load();
    const hues = Array.from({ length: 500 }, () => personColor("bob"));
    assert.equal(calls, 1);
    assert.equal(new Set(hues).size, 1);
    await Promise.resolve();
    personColor("bob");
    assert.equal(calls, 2);
  });
});
