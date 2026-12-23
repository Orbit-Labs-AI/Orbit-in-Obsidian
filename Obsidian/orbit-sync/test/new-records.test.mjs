import assert from "node:assert/strict";
import test from "node:test";
import loader from "../../orbit-testkit/loader.cjs";

const { nameKey, newRecords, readRecord } = loader.createSandbox().source("orbit-sync/src/new-records.js");
const AT = "2026-12-14T09:00:00.250Z", entry = sha => ({ mode: "100644", sha }), ID = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222", EVENTS = "Collaboration/log/events/2026-12";
const eventOf = patch => JSON.stringify({ schema: 1, id: ID, at: AT, patch }), names = (patch, page) => readRecord(eventOf(patch)).names.has(nameKey(page));

for (const [what, patch, page] of [
  ["a comment, by the place of its passage", { anchor: { path: "Notes/Plan.md", quote: "Alpha" } }, "Notes/Plan.md"],
  ["a task, by its links", { links: ["Notes/Other.md", "Notes/Plan.md"] }, "Notes/Plan.md"],
  ["a vote, by its linked pages", { links: [{ kind: "page", target: "Notes/Plan.md" }] }, "Notes/Plan.md"],
  ["a review, by the link in its text, which has no ending", { rationale: "Please read [[Notes/Plan|the plan]] by Friday." }, "Notes/Plan.md"],
  ["a link to a heading", { description: "See [[Notes/Plan#Budget]]." }, "Notes/Plan.md"],
  ["a place with a block", { note: "Notes/Plan.md#^orbit-1" }, "Notes/Plan.md"],
  ["a Chinese name in its other Unicode form", { links: ["Notes/Übersicht 计划.md".normalize("NFD")] }, "Notes/Übersicht 计划.md"],
  ["a whiteboard", { links: ["Boards/Plan.canvas"] }, "Boards/Plan.canvas"],
]) test(`a record names its page: ${what}`, () => assert.equal(names(patch, page), true));

test("a page whose name only begins alike, or that is only mentioned in words, is not named", () => {
  assert.deepEqual([names({ links: ["Notes/Plan 2.md"] }, "Notes/Plan.md"), names({ text: "The plan in Notes/Plan.md is ready." }, "Notes/Plan.md")], [false, false]);
});

test("only new events of the store count, each with the receipt of the maintainer who wrote it for somebody else, and one that cannot be read is left out", async () => {
  const receipt = `Collaboration/log/admin/2026-12/${ID}.json`, entries = [
    { path: `${EVENTS}/${ID}.json`, was: null, now: entry("a") }, { path: receipt, was: null, now: entry("b") }, { path: `${EVENTS}/${OTHER}.json`, was: null, now: entry("c") },
    { path: `${EVENTS}/33333333-3333-4333-8333-333333333333.json`, was: entry("d"), now: entry("e") }, { path: "Collaboration/state/accounts/alice.json", was: null, now: entry("f") }, { path: `Notes/${ID}.json`, was: null, now: entry("g") },
  ];
  const asked = [], found = await newRecords(entries, async blobs => { asked.push(...blobs); return new Map([["a", Buffer.from(eventOf({ links: ["Notes/Plan.md"] }))], ["c", Buffer.from("{ torn")]]); });
  assert.deepEqual([asked, found.map(({ at, files }) => [at, files])], [["a", "c"], [[Date.parse(AT), [[`${EVENTS}/${ID}.json`, entry("a")], [receipt, entry("b")]]]]]);
  assert.deepEqual(await newRecords(entries.slice(3), () => assert.fail("nothing to read")), []);
});

test("a record without a time of its own says nothing about an order", () => {
  for (const text of [undefined, "", "null", "[]", "{}", JSON.stringify({ at: "soon", patch: {} })]) assert.equal(readRecord(text), null, String(text));
});
