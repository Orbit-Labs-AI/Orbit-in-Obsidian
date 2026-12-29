import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { readLine, type Act } from "../../../src/kernel/store/act.ts";
import { hash } from "./disk.ts";
import { logRoot, open } from "./adapter.ts";

test("the frozen log keeps every line, group, request and signature, also on a device that sees the last file first", { tags: ["store.task-event-log"] }, async () => {
  const root = new URL("./golden/", import.meta.url);
  const lines: Act[] = [], files: [string, string][] = [];
  let signed = 0;
  for (const name of (await readdir(root, { recursive: true })).filter(path => path.endsWith(".jsonl")).sort()) {
    const path = name.replaceAll("\\", "/"), body = await readFile(new URL(path, root), "utf8");
    assert.ok(path.endsWith("." + hash(body).slice(0, 20) + ".jsonl"));
    files.push([path, body]);
    let group = "";
    for (const raw of body.slice(0, -1).split("\n")) {
      const item = readLine(raw);
      assert.ok(typeof item === "object", raw);
      assert.equal(JSON.stringify(item), raw);
      if ("act" in item) { lines.push(item); group += raw + "\n"; continue; }
      assert.equal(item.of, group.split("\n").length - 1);
      assert.equal(item.sum, hash(group).slice(0, 20));
      if (item.seal) {
        const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: item.seal }, format: "jwk" });
        assert.ok(verify(null, Buffer.from("orbit/log/1\n" + group), key, Buffer.from(item.sig!, "base64url")));
        signed++;
      }
      group = "";
    }
    assert.equal(group, "");
  }
  assert.deepEqual([files.length, lines.length, signed], [5, 9, 2]);
  const reader = await open(130);
  for (const file of files.reverse()) await reader.receive([file]);
  assert.ok(lines.every(line => reader.store.knows(line.act)));
  assert.deepEqual((await reader.status()).unread, []);
  await reader.close();
});

test("a request hashes the author and canonical input but never becomes an act name", async () => {
  const writer = await open(131, { person: "gh-ben" });
  const result = await writer.post("Both languages, please.", undefined, { key: "draft:7f3k" });
  const act = (await writer.act(result.act!))!;
  const req = hash(JSON.stringify(["gh-ben", null, "draft:7f3k"])).slice(0, 20);
  assert.equal(act.req, req);
  const input = { on: "note", ...(logRoot.startsWith("private/") && { private: true }), text: "Both languages, please." };
  assert.equal(act.sum, hash(JSON.stringify(["comments.post", input])).slice(0, 20));
  assert.equal(result.out.id, "comment:" + req);
  assert.match(act.act, /^[a-z0-9]{12}\.1$/);
  assert.ok(!("key" in act || "writer" in act));
  assert.deepEqual(act.do[0]!.seen, []);
  await writer.close();
});
