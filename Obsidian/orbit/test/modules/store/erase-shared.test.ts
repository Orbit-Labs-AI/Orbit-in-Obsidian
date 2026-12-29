import { equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { decode, encode } from "../../kernel/store/adapter.ts";
import { comments } from "../../../src/contracts/comment.ts";
import { hash } from "../../kernel/store/disk.ts";
import { team } from "./erase-team.ts";

test("the author's shared erase wins on a peer and a cold rebuild; an unsigned twin or marker cannot replace a signed act", { tags: ["store.erase-shared"] }, async t => {
  const open = team(t), author = await open("ann"), peer = await open("bob");
  const id = await author.create("shared words"), whole = author.piece(id);
  await peer.receive([whole]);
  equal(peer.title(id), "shared words");
  equal((await author.preview(id)).scope, "shared");
  await author.erase(id);
  equal(author.title(id), undefined);
  const masked = author.piece(id), marker = author.files().find(f => decode(f).some(a => a.erase))!;
  ok(decode(masked)[0]?.redacted);
  const signed = decode(marker)[0]!;
  const falseClaim = JSON.stringify({ ...signed, by: { person: "bob" }, device: peer.store.device }) + "\n";
  const raw = falseClaim + JSON.stringify({ seal: peer.keys.id, of: 1, sum: hash(falseClaim).slice(0, 20),
    sig: await peer.keys.sign("orbit/log/1\n" + falseClaim) }) + "\n";
  await peer.receive([["log/" + peer.store.device + "/joined." + hash(raw).slice(0, 20) + ".jsonl", raw]]);
  equal(peer.title(id), "shared words");
  const forged = [masked, marker].map(file => encode(decode(file), "log/" + author.store.device + "/joined"));
  const missingErase = decode(marker).map(({ erase, ...rest }) => rest);
  await peer.receive([encode(missingErase, "log/" + author.store.device + "/joined")]);
  equal(peer.title(id), "shared words");
  await peer.receive(forged);
  equal(peer.title(id), "shared words");
  const restored = await open("cy");
  await restored.receive([...forged, whole]);
  equal(restored.title(id), "shared words");
  await peer.receive([masked, marker]);
  equal(peer.title(id), undefined);
  equal((await peer.store.log.find(decode(whole)[0]!.act))?.words, undefined);
  equal(peer.title(id + "-sibling"), "still here");
  const delayed = await open("eve");
  await delayed.receive([marker]);
  equal(delayed.store.isErased("task.tasks", id), false);
  await delayed.receive([masked]);
  ok(delayed.store.isErased("task.tasks", id));
  equal(delayed.title(id + "-sibling"), "still here");
  const cold = await open("dee", { disk: author.disk.fork() });
  ok(cold.store.isErased("task.tasks", id));
  equal(cold.title(id + "-sibling"), "still here");
  await cold.receive([whole]);
  equal(cold.title(id), undefined);
});

test("a shared task requires its author or a verified maintainer, on both press and replay", { tags: ["store.erase-shared"] }, async t => {
  const open = team(t), author = await open("ann", { admin: "bob" }), admin = await open("bob", { admin: "bob" });
  const other = await open("cy", { admin: "bob" }), unknown = await open("dee");
  const id = await author.create("belongs to Ann");
  for (const device of [admin, other, unknown]) await device.receive(author.files());
  for (const device of [other, unknown]) {
    await rejects(device.preview(id), { code: "not-allowed" });
    await rejects(device.erase(id), { code: "not-allowed" });
  }
  equal((await admin.preview(id)).scope, "shared");
  await admin.erase(id);
  await author.receive(admin.files());
  equal(author.title(id), undefined);
  ok(!author.piece(id)[1].includes("belongs to Ann"));
  await unknown.receive(admin.files());
  equal(unknown.title(id), "belongs to Ann");
  const comment = await author.comment("a shared reply");
  await admin.receive(author.files());
  ok(admin.store.table(comments).get(comment));
  await admin.erase(comment, comments.id);
  await author.receive(admin.files());
  equal(author.store.table(comments).fate(comment), "erased");
  equal(author.files().some(([, body]) => body.includes("a shared reply")), false);
});
