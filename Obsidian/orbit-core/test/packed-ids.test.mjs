import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { packedIds } = createRequire(import.meta.url)("../collab/packed-ids.js");

const ID = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222", FILE = `Collaboration/log/packs/events/${ID}.json`;
const pack = (list, { id = ID, key = "events" } = {}) => {
  const body = `${JSON.stringify({ schema: 1, id, [key]: list.map(record => ({ id: record, text: "一条记录" })) })}\n`;
  return { file: FILE, body, index: `${JSON.stringify({ schema: 1, id, count: list.length, bytes: Buffer.byteLength(body) })}\n` };
};

test("a whole pack names the records it holds, events and history alike, also with Windows line ends", () => {
  assert.deepEqual(packedIds(pack(["a", "b"])), ["a", "b"]);
  assert.deepEqual(packedIds(pack(["a", "b"], { key: "records" })), ["a", "b"]);
  const { file, index, body } = pack(["a"]);
  assert.deepEqual(packedIds({ file, index: index.replace("\n", "\r\n"), body: body.replace("\n", "\r\n") }), ["a"]);
});

test("a pack that is cut, unreadable, under another name or beside another pack's index holds nothing", () => {
  const whole = pack(["a", "b"]), longer = pack(["a", "b", "c"]);
  for (const [name, broken] of Object.entries({
    "a cut body": { ...whole, body: whole.body.slice(0, 40) },
    "no body": { ...whole, body: "" },
    "no index": { ...whole, index: "" },
    "the index of a longer pack": { ...whole, index: longer.index },
    "the index of another pack": { ...whole, index: pack(["a", "b"], { id: OTHER }).index },
    "another pack's name": { ...whole, file: FILE.replace(ID, OTHER) },
    "no list of records": { ...whole, body: JSON.stringify({ id: ID }) },
  })) assert.deepEqual(packedIds(broken), [], name);
});
