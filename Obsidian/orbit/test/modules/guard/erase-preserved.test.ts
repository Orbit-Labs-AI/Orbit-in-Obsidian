import { equal } from "node:assert/strict";
import { test } from "node:test";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { updateSettings } from "../../../src/kernel/index.ts";
import { orbitFolder } from "../../../src/shared/orbit-root.ts";
import { decode, encode } from "../../kernel/store/adapter.ts";
import { hash } from "../../kernel/store/disk.ts";
import { team } from "../store/erase-team.ts";

test("guard requires a proven erase of that exact target and an unchanged redaction, even under a fresh valid seal", { tags: ["store.erase-shared", "guard.mass-deletion"] }, async t => {
  const open = team(t), ann = await open("ann", { admin: "ann" }), bob = await open("bob", { admin: "ann" });
  await ann.orbit.me.call(updateSettings, { set: { [privateFolder.id]: "" }, for: "team" });
  const id = await ann.create("remove only me"), [old, body] = ann.piece(id);
  await bob.receive([[old, body]]);
  await ann.erase(id);
  const path = orbitFolder + old, removed = new Map([[path, body]]);
  const files = [{ path, gone: true, tracked: true, ignored: false, version: "old" }];
  const signal = new AbortController().signal;
  const replacement = ann.piece(id), kept = ann.pieces();
  await bob.receive([replacement]);
  equal((await bob.guard.coming(files, signal, { removed, kept: bob.pieces() })).get(path), "unexpected");
  const [act] = decode(replacement);
  const [marker, proof] = [...kept].find(([, text]) => decode(["", text]).some(one => one.erase))!;
  const [copyName, copy] = encode(decode([marker, proof]), "log/" + ann.store.device + "/joined");
  const lostProof = new Map([[marker, proof]]);
  const dropped = [{ ...files[0]!, path: marker }];
  const unsealed = new Map([[orbitFolder + copyName, copy]]);
  equal((await ann.guard.going(dropped, signal, { removed: lostProof, kept: unsealed })).get(marker), "unexpected");
  const lines = JSON.stringify({ ...act, n: act!.n + 1 }) + "\n";
  const raw = lines + JSON.stringify({ seal: ann.keys.id, of: 1, sum: hash(lines).slice(0, 20), sig: await ann.keys.sign("orbit/log/1\n" + lines) }) + "\n";
  kept.delete(orbitFolder + replacement[0]);
  kept.set(orbitFolder + replacement[0].replace(/[a-f0-9]{20}\.jsonl$/, hash(raw).slice(0, 20) + ".jsonl"), raw);
  for (const inspect of [ann.guard.going, ann.guard.coming]) {
    equal((await inspect(files, signal, { removed, kept })).get(path), "unexpected");
  }
});
