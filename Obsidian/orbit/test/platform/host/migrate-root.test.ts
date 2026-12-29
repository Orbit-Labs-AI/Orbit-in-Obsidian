import assert from "node:assert/strict";
import { test } from "node:test";
import { renderStoreReadme } from "../../../src/contracts/store-pages.ts";
import { digest } from "../../../src/kernel/store/act.ts";
import { hash } from "../../../src/platform/host/device.ts";
import { phone } from "../../../src/platform/host/disk.ts";
import { projection } from "../../../src/platform/host/storage.ts";

function vault(files: Map<string, string>) {
  const dirs = new Set<string>();
  const addParents = (path: string) => {
    for (let at = path.indexOf("/"); at !== -1; at = path.indexOf("/", at + 1)) dirs.add(path.slice(0, at));
  };
  for (const path of files.keys()) addParents(path);
  return {
    files, dirs,
    put(path: string, text: string) { addParents(path); files.set(path, text); },
    async stat(path: string) {
      if (!files.has(path) && !dirs.has(path)) return null;
      return { type: files.has(path) ? "file" as const : "folder" as const, size: files.get(path)?.length ?? 0, mtime: 1, ctime: 1 };
    },
    async list(dir: string) {
      const within = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/"))) === dir;
      return { files: [...files.keys()].filter(within), folders: [...dirs].filter(within) };
    },
    async mkdir(dir: string) { dirs.add(dir); },
    async read(path: string) { return files.get(path)!; },
    async write(path: string, text: string) { files.set(path, text); },
    async remove(path: string) { files.delete(path); },
    async rename(from: string, to: string) {
      if (files.has(to) || dirs.has(to)) throw new Error("Destination file already exists!");
      files.set(to, files.get(from)!);
      files.delete(from);
    },
  };
}

async function previousLog() {
  const act = JSON.stringify({ v: 1, act: "abcdefghijkl.1", n: 1, at: "2026-12-01", by: { person: "ada" }, device: "me", via: "window", op: "test", do: [] }) + "\n";
  const log = act + JSON.stringify({ seal: "", of: 1, sum: (await hash(act)).slice(0, 20) }) + "\n";
  const path = "log/me/abcdefghijkl-1-1." + (await hash(log)).slice(0, 20) + ".jsonl";
  return { path, log };
}

async function logOf(device: string, writer: string, words: string, person = "bob") {
  const act = JSON.stringify({ v: 1, act: writer + ".1", n: 1, at: "2026-12-01", by: { person }, device, via: "window", op: words, do: [] }) + "\n";
  const log = act + JSON.stringify({ seal: "", of: 1, sum: (await hash(act)).slice(0, 20) }) + "\n";
  return { path: "log/" + device + "/" + writer + "-1-1." + (await hash(log)).slice(0, 20) + ".jsonl", log };
}

function receiptFiles(files: Map<string, string>, prefix: string) {
  return [...files.entries()].filter(([path]) => path.startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b));
}

function receiptPaths(files: Map<string, string>, prefix: string) {
  return receiptFiles(files, prefix).flatMap(([, text]) => {
    const parsed = JSON.parse(text) as { schema: number; copied: string[] };
    assert.equal(parsed.schema, 2);
    return parsed.copied;
  }).sort();
}

test("a second device never re-imports deleted or compacted legacy logs and gets no false collision", { tags: ["store.locate-folder"] }, async () => {
  const { path, log } = await previousLog();
  const source = "Orbit/" + path, target = "Orbit-Ob/" + path;
  const privateSource = "Orbit/private/" + path, privateTarget = "Orbit-Ob/private/" + path;
  const files = new Map([
    ["Orbit/README.md", renderStoreReadme("solo")],
    [source, log],
    [privateSource, log],
  ]);
  const adapter = vault(files);
  const first: string[] = [];
  await phone(adapter).migrateRoot(projection(), words => first.push(words.en), () => {}, () => true);
  assert.equal(files.get(target), log);
  assert.equal(files.get(privateTarget), log);
  assert.equal(files.get("Orbit-Ob/README.md"), renderStoreReadme("solo"));
  assert.deepEqual(receiptPaths(files, "Orbit-Ob/migration/orbit-ob/"), ["README.md", path].sort());
  assert.deepEqual(receiptPaths(files, "Orbit-Ob/private/migration/orbit-ob/"), ["private/" + path]);
  assert.deepEqual(first, []);

  files.delete(target);
  files.delete(privateTarget);
  adapter.put("Orbit-Ob/README.md", renderStoreReadme("team"));
  const second: string[] = [];
  await phone(adapter).migrateRoot(projection(), words => second.push(words.en), () => {}, () => true);
  assert.equal(files.has(target), false);
  assert.equal(files.has(privateTarget), false);
  assert.equal(files.get("Orbit-Ob/README.md"), renderStoreReadme("team"));
  assert.equal(files.get(source), log);
  assert.equal(files.get(privateSource), log);
  assert.deepEqual(second, []);
});

async function joinedOf(device: string, log: string) {
  return "log/" + device + "/joined." + (await hash(log)).slice(0, 20) + ".jsonl";
}

async function multiActLog(device: string, writer: string, ops: readonly string[], person = "ann") {
  const acts = ops.map((op, i) => JSON.stringify({ v: 1, act: writer + "." + (i + 1), n: i + 1, at: "2026-12-01", by: { person }, device, via: "window", op, do: [] }) + "\n").join("");
  const log = acts + JSON.stringify({ seal: "", of: ops.length, sum: (await hash(acts)).slice(0, 20) }) + "\n";
  return { path: "log/" + device + "/" + writer + "-1-" + ops.length + "." + (await hash(log)).slice(0, 20) + ".jsonl", log };
}

test("a device holding the old local completion marker records the vault receipt for later devices", { tags: ["store.locate-folder"] }, async () => {
  const { path, log } = await previousLog();
  const joined = await joinedOf("me", log);
  const late = await logOf("bob1", "bbbbbbbbbbbb", "later");
  const source = "Orbit/" + path, target = "Orbit-Ob/" + path;
  const files = new Map([[source, log], ["Orbit-Ob/" + joined, log]]);
  const adapter = vault(files);
  const oldDevice = projection();
  await oldDevice.write(new Map([["migration/orbit-ob/1", { collisions: ["private/conflicts/secret-note-42.json"], warned: ["private/log/me/abcdefghijkl-1-1.9aff6d12a77c1a6eb869.jsonl"] }]]));
  await phone(adapter).migrateRoot(oldDevice, () => assert.fail("unexpected notice"), () => {}, () => true);
  assert.equal(files.has(target), false);
  const sharedReceipts = receiptFiles(files, "Orbit-Ob/migration/orbit-ob/");
  assert.equal(sharedReceipts.length, 1);
  assert.deepEqual(JSON.parse(sharedReceipts[0]![1]), { schema: 2, copied: [path] });
  assert.equal(sharedReceipts[0]![1].includes("private/"), false);
  assert.equal(sharedReceipts[0]![1].includes("secret-note-42"), false);

  const second: string[] = [];
  await phone(adapter).migrateRoot(projection(), words => second.push(words.en), () => {}, () => true);
  assert.equal(files.has(target), false);
  assert.deepEqual(second, []);

  adapter.put("Orbit/" + late.path, late.log);
  const third: string[] = [];
  await phone(adapter).migrateRoot(projection(), words => third.push(words.en), () => {}, () => true);
  assert.equal(files.get("Orbit-Ob/" + late.path), late.log);
  assert.equal(files.has(target), false);
  assert.deepEqual(third, []);
});

test("the shared receipt never skips a device's own local private migration", { tags: ["store.locate-folder"] }, async () => {
  const { path, log } = await previousLog();
  const source = "Orbit/private/" + path, target = "Orbit-Ob/private/" + path;
  const files = new Map([["Orbit/README.md", renderStoreReadme("solo")], [source, log]]);
  const adapter = vault(files);
  await phone(adapter).migrateRoot(projection(), () => {}, () => {}, path => !path.includes("private/"));
  assert.equal(files.get("Orbit-Ob/README.md"), renderStoreReadme("solo"));
  assert.deepEqual(receiptPaths(files, "Orbit-Ob/migration/orbit-ob/"), ["README.md"]);
  assert.deepEqual(receiptFiles(files, "Orbit-Ob/private/migration/orbit-ob/"), []);
  assert.equal(files.has(target), false);

  adapter.put("Orbit-Ob/README.md", renderStoreReadme("team"));
  const notices: string[] = [];
  await phone(adapter).migrateRoot(projection(), words => notices.push(words.en), () => {}, () => true);
  assert.equal(files.get(target), log);
  assert.deepEqual(receiptPaths(files, "Orbit-Ob/private/migration/orbit-ob/"), ["private/" + path]);
  assert.equal(files.get("Orbit-Ob/README.md"), renderStoreReadme("team"));
  assert.deepEqual(notices, []);
});

test("migration receipts never leak private paths, collision names, or warnings into the shared receipt", { tags: ["store.locate-folder"] }, async () => {
  const { path, log } = await previousLog();
  const secret = "secret-note-42.json";
  const conflict = JSON.stringify({ schema: 1, id: "secret-note-42", path: "N.md", kind: "text", at: 1, from: 0, to: 1, base: "a", ours: "b", theirs: "c" });
  const partial = log + '{"v":1';
  const files = new Map([
    ["Orbit/README.md", renderStoreReadme("solo")],
    ["Orbit/private/" + path, partial],
    ["Orbit/private/conflicts/" + secret, conflict],
    ["Orbit-Ob/private/conflicts/" + secret, "different"],
  ]);
  const adapter = vault(files), notices: string[] = [];
  await phone(adapter).migrateRoot(projection(), words => notices.push(words.en), () => {}, () => true);
  const sharedReceipts = receiptFiles(files, "Orbit-Ob/migration/orbit-ob/");
  const privateReceipts = receiptFiles(files, "Orbit-Ob/private/migration/orbit-ob/");
  assert.equal(sharedReceipts.length, 1);
  assert.equal(privateReceipts.length, 1);
  assert.deepEqual(JSON.parse(sharedReceipts[0]![1]), { schema: 2, copied: ["README.md"] });
  assert.equal(sharedReceipts[0]![1].includes("private"), false);
  assert.equal(sharedReceipts[0]![1].includes(secret), false);
  assert.equal(sharedReceipts[0]![1].includes("warned"), false);
  assert.equal(sharedReceipts[0]![1].includes("collisions"), false);
  assert.deepEqual(JSON.parse(privateReceipts[0]![1]), { schema: 2, copied: ["private/" + path] });
  assert.equal(privateReceipts[0]![1].includes(secret), false);
  assert.equal(files.get("Orbit-Ob/private/log/" + path.slice("log/".length)), partial);
  assert.equal(files.get("Orbit-Ob/private/conflicts/" + secret), "different");
  assert.ok(notices.some(line => line.includes(secret)));
  assert.ok(notices.some(line => line.includes("private/log/")));
});

test("records an old build wrote after the first device migrated still move over and previousLog stays independent", { tags: ["store.locate-folder"] }, async () => {
  const a = await logOf("ann1", "aaaaaaaaaaaa", "first", "ann");
  const late = await logOf("bob1", "bbbbbbbbbbbb", "comment-written-on-the-old-build", "bob");
  const ann = vault(new Map([["Orbit/" + a.path, a.log]]));
  await phone(ann).migrateRoot(projection(), () => {}, () => {}, () => false);

  const bob = vault(new Map([...ann.files, ["Orbit/" + late.path, late.log]]));
  const bobLocal = projection();
  assert.equal(await phone(bob).previousLog(bobLocal, late.path), late.log);

  const said: string[] = [];
  await phone(bob).migrateRoot(bobLocal, words => said.push(words.en), () => {}, () => false);
  assert.equal(bob.files.get("Orbit-Ob/" + late.path), late.log);
  assert.deepEqual(said, []);
  assert.equal(await phone(bob).previousLog(bobLocal, late.path), undefined);
  assert.equal(await phone(bob).previousLog(projection(), late.path), late.log);
  assert.equal(receiptFiles(bob.files, "Orbit-Ob/migration/orbit-ob/").length, 2);
  assert.deepEqual(receiptPaths(bob.files, "Orbit-Ob/migration/orbit-ob/"), [a.path, late.path].sort());
});

test("a stale device moves its own late record without resurrecting an already-migrated deleted file", { tags: ["store.locate-folder"] }, async () => {
  const a = await logOf("ann1", "aaaaaaaaaaaa", "first", "ann");
  const late = await logOf("bob1", "bbbbbbbbbbbb", "late-record", "bob");
  const ann = vault(new Map([["Orbit/" + a.path, a.log]]));
  await phone(ann).migrateRoot(projection(), () => {}, () => {}, () => false);
  ann.files.delete("Orbit-Ob/" + a.path);

  const bob = vault(new Map([...ann.files, ["Orbit/" + late.path, late.log]]));
  const bobNotices: string[] = [];
  await phone(bob).migrateRoot(projection(), words => bobNotices.push(words.en), () => {}, () => false);
  assert.equal(bob.files.has("Orbit-Ob/" + a.path), false);
  assert.equal(bob.files.get("Orbit-Ob/" + late.path), late.log);
  assert.deepEqual(bobNotices, []);

  bob.files.delete("Orbit-Ob/" + late.path);
  const carol = vault(new Map(bob.files));
  const carolNotices: string[] = [];
  await phone(carol).migrateRoot(projection(), words => carolNotices.push(words.en), () => {}, () => false);
  assert.equal(carol.files.has("Orbit-Ob/" + a.path), false);
  assert.equal(carol.files.has("Orbit-Ob/" + late.path), false);
  assert.deepEqual(carolNotices, []);
});

test("concurrent offline migrations keep disjoint receipts without dropping entries or leaking private paths", { tags: ["store.locate-folder"] }, async () => {
  const a = await logOf("ann1", "aaaaaaaaaaaa", "ann-shared", "ann");
  const b = await logOf("bob1", "bbbbbbbbbbbb", "bob-shared", "bob");
  const pA = await logOf("ann1", "cccccccccccc", "ann-private", "ann");
  const pB = await logOf("bob1", "dddddddddddd", "bob-private", "bob");

  const ann = vault(new Map([
    ["Orbit/README.md", renderStoreReadme("solo")],
    ["Orbit/" + a.path, a.log],
    ["Orbit/private/" + pA.path, pA.log],
  ]));
  const bob = vault(new Map([
    ["Orbit/README.md", renderStoreReadme("solo")],
    ["Orbit/" + a.path, a.log],
    ["Orbit/" + b.path, b.log],
    ["Orbit/private/" + pB.path, pB.log],
  ]));
  await phone(ann).migrateRoot(projection(), () => {}, () => {}, () => true);
  await phone(bob).migrateRoot(projection(), () => {}, () => {}, () => true);

  const annSharedReceipts = receiptFiles(ann.files, "Orbit-Ob/migration/orbit-ob/");
  const bobSharedReceipts = receiptFiles(bob.files, "Orbit-Ob/migration/orbit-ob/");
  assert.equal(annSharedReceipts.length, 1);
  assert.equal(bobSharedReceipts.length, 1);
  assert.notEqual(annSharedReceipts[0]![0], bobSharedReceipts[0]![0]);
  for (const [, text] of [...annSharedReceipts, ...bobSharedReceipts]) {
    assert.equal(text.includes("private"), false);
  }

  const merged = new Map<string, string>();
  for (const source of [ann.files, bob.files]) {
    for (const [path, text] of source) {
      if (path.startsWith("Orbit-Ob/private/") || path.startsWith("Orbit/private/")) continue;
      if (merged.has(path)) assert.equal(merged.get(path), text, "concurrent shared file clash on " + path);
      merged.set(path, text);
    }
  }
  merged.delete("Orbit-Ob/" + a.path);
  merged.delete("Orbit-Ob/" + b.path);
  merged.set("Orbit-Ob/README.md", renderStoreReadme("team"));

  const carol = vault(merged);
  const carolNotices: string[] = [];
  await phone(carol).migrateRoot(projection(), words => carolNotices.push(words.en), () => {}, () => false);
  assert.equal(carol.files.has("Orbit-Ob/" + a.path), false);
  assert.equal(carol.files.has("Orbit-Ob/" + b.path), false);
  assert.equal(carol.files.get("Orbit-Ob/README.md"), renderStoreReadme("team"));
  assert.deepEqual(carolNotices, []);

  const twinA = vault(new Map([["Orbit/" + a.path, a.log]]));
  const twinB = vault(new Map([["Orbit/" + a.path, a.log]]));
  await phone(twinA).migrateRoot(projection(), () => {}, () => {}, () => false);
  await phone(twinB).migrateRoot(projection(), () => {}, () => {}, () => false);
  assert.deepEqual(
    receiptFiles(twinA.files, "Orbit-Ob/migration/orbit-ob/"),
    receiptFiles(twinB.files, "Orbit-Ob/migration/orbit-ob/"),
  );
});

test("synced private receipts skip deleted copied private records while moving later private records", { tags: ["store.locate-folder"] }, async () => {
  const first = await logOf("dev1", "aaaaaaaaaaaa", "private-first", "ada");
  const late = await logOf("dev2", "bbbbbbbbbbbb", "private-late", "ada");
  const laptop = vault(new Map([["Orbit/private/" + first.path, first.log]]));
  await phone(laptop).migrateRoot(projection(), () => {}, () => {}, () => true);
  laptop.files.delete("Orbit-Ob/private/" + first.path);

  const syncedPhone = vault(new Map([...laptop.files, ["Orbit/private/" + late.path, late.log]]));
  const notices: string[] = [];
  await phone(syncedPhone).migrateRoot(projection(), words => notices.push(words.en), () => {}, () => true);
  assert.equal(syncedPhone.files.has("Orbit-Ob/private/" + first.path), false);
  assert.equal(syncedPhone.files.get("Orbit-Ob/private/" + late.path), late.log);
  assert.deepEqual(receiptFiles(syncedPhone.files, "Orbit-Ob/migration/orbit-ob/"), []);
  assert.deepEqual(receiptPaths(syncedPhone.files, "Orbit-Ob/private/migration/orbit-ob/"), ["private/" + first.path, "private/" + late.path].sort());
  assert.deepEqual(notices, []);
});

test("legacy blanket receipts and malformed or cross-scope receipts never skip uncopied records", { tags: ["store.locate-folder"] }, async () => {
  const shared = await logOf("ann1", "aaaaaaaaaaaa", "shared-ok", "ann");
  const priv = await logOf("bob1", "bbbbbbbbbbbb", "private-ok", "bob");
  const files = new Map([
    ["Orbit/" + shared.path, shared.log],
    ["Orbit/private/" + priv.path, priv.log],
    ["Orbit-Ob/migration/orbit-ob/1", '{"schema":1}\n'],
    ["Orbit-Ob/private/migration/orbit-ob/1", '{"schema":1}\n'],
    ["Orbit-Ob/migration/orbit-ob/22222222222222222222.json", '{"schema":1}\n'],
    ["Orbit-Ob/migration/orbit-ob/00000000000000000000.json", "{not-json"],
    ["Orbit-Ob/migration/orbit-ob/11111111111111111111.json", JSON.stringify({ schema: 2, copied: ["private/" + priv.path, "../outside.md"] }) + "\n"],
  ]);
  const adapter = vault(files);
  const notices: string[] = [];
  await phone(adapter).migrateRoot(projection(), words => notices.push(words.en), () => {}, () => true);
  assert.equal(files.get("Orbit-Ob/" + shared.path), shared.log);
  assert.equal(files.get("Orbit-Ob/private/" + priv.path), priv.log);
  assert.deepEqual(notices, []);
});

test("an earlier build backfill only receipts files held in Orbit-Ob by bytes or act ids, never a colleague's later records", { tags: ["store.locate-folder"] }, async () => {
  const compacted = await logOf("ann1", "aaaaaaaaaaaa", "ann-first", "ann");
  const late = await logOf("bob1", "bbbbbbbbbbbb", "bob-late", "bob");
  const joined = await joinedOf("ann1", compacted.log);
  const ann = vault(new Map([
    ["Orbit/" + compacted.path, compacted.log],
    ["Orbit-Ob/" + joined, compacted.log],
    ["Orbit/" + late.path, late.log],
  ]));
  const earlierLocal = projection();
  await earlierLocal.write(new Map([["migration/orbit-ob/1", { collisions: [], warned: [] }]]));
  await phone(ann).migrateRoot(earlierLocal, () => assert.fail("unexpected notice"), () => {}, () => false);
  assert.deepEqual(receiptPaths(ann.files, "Orbit-Ob/migration/orbit-ob/"), [compacted.path]);
  assert.equal(ann.files.has("Orbit-Ob/" + late.path), false);

  const said: string[] = [];
  const bob = vault(new Map(ann.files));
  await phone(bob).migrateRoot(projection(), words => said.push(words.en), () => {}, () => false);
  assert.equal(bob.files.get("Orbit-Ob/" + late.path), late.log);
  assert.equal(bob.files.has("Orbit-Ob/" + compacted.path), false);
  assert.deepEqual(said, []);
});

test("an earlier build backfill never claims damaged, unreadable, or partially covered logs unless Orbit-Ob holds exact bytes", { tags: ["store.locate-folder"] }, async () => {
  const heldAct = await logOf("ann1", "aaaaaaaaaaaa", "held-act", "ann");
  const joined = await joinedOf("ann1", heldAct.log);
  const damagedUnheld = {
    path: "log/ann1/cccccccccccc-1-1." + (await hash(heldAct.log + "unheld")).slice(0, 20) + ".jsonl",
    log: heldAct.log + '{"v":1',
  };
  const damagedHeld = {
    path: "log/ann1/dddddddddddd-1-1." + (await hash(heldAct.log + "held")).slice(0, 20) + ".jsonl",
    log: heldAct.log + '{"v":1',
  };
  const unreadable = {
    path: "log/ann1/eeeeeeeeeeee-1-1." + (await hash("broken")).slice(0, 20) + ".jsonl",
    log: '{"v":1,"act":"eeeeeeeeeeee.1"}\n',
  };
  const twoActs = await multiActLog("ann1", "aaaaaaaaaaaa", ["held-act", "missing-second-act"], "ann");
  const files = new Map([
    ["Orbit/" + heldAct.path, heldAct.log],
    ["Orbit-Ob/" + joined, heldAct.log],
    ["Orbit/" + damagedUnheld.path, damagedUnheld.log],
    ["Orbit/" + damagedHeld.path, damagedHeld.log],
    ["Orbit-Ob/" + damagedHeld.path, damagedHeld.log],
    ["Orbit/" + unreadable.path, unreadable.log],
    ["Orbit-Ob/" + unreadable.path, unreadable.log],
    ["Orbit/" + twoActs.path, twoActs.log],
  ]);
  const adapter = vault(files);
  adapter.dirs.add("Orbit-Ob/log/ann1/ffffffffffff-1-1.0123456789abcdef0123.jsonl");
  const earlierLocal = projection();
  await earlierLocal.write(new Map([["migration/orbit-ob/1", { collisions: [], warned: [] }]]));
  await phone(adapter).migrateRoot(earlierLocal, () => assert.fail("unexpected notice"), () => {}, () => false);
  assert.deepEqual(receiptPaths(files, "Orbit-Ob/migration/orbit-ob/"), [damagedHeld.path, heldAct.path].sort());
});

test("an interrupted first migration resumes cleanly at every write, rename, and local commit step", { tags: ["store.locate-folder"] }, async () => {
  const a = await logOf("ann1", "aaaaaaaaaaaa", "one", "ann");
  const b = await logOf("bob1", "bbbbbbbbbbbb", "two", "bob");
  const p = await logOf("ann1", "cccccccccccc", "mine", "ann");
  const start = () => new Map([
    ["Orbit/README.md", renderStoreReadme("solo")],
    ["Orbit/" + a.path, a.log],
    ["Orbit/" + b.path, b.log],
    ["Orbit/private/" + p.path, p.log],
  ]);
  const clean = (files: Map<string, string>) => [...files].filter(([path]) => path.startsWith("Orbit-Ob/")).sort(([x], [y]) => x < y ? -1 : 1);
  const whole = vault(start());
  await phone(whole).migrateRoot(projection(), () => {}, () => {}, () => true);
  const wanted = clean(whole.files);
  let cuts = 0;
  for (let nth = 0; ; nth++) {
    const adapter = vault(start()), local = projection();
    let left = nth, dead = false;
    const step = () => { if (dead || left-- <= 0) { dead = true; throw new Error("power"); } };
    const cut = {
      ...adapter,
      async mkdir(d: string) { step(); return adapter.mkdir(d); },
      async write(x: string, t: string) { if (!dead && left === 0) await adapter.write(x, t.slice(0, 5)); step(); return adapter.write(x, t); },
      async rename(x: string, y: string) { step(); return adapter.rename(x, y); },
      async remove(x: string) { step(); return adapter.remove(x); },
    };
    const dying = { ...local, read: local.read.bind(local), write: async (...args: Parameters<typeof local.write>) => { step(); return local.write(...args); } } as typeof local;
    const died = await phone(cut).migrateRoot(dying, () => {}, () => {}, () => true).then(() => false, () => true);
    if (!died) break;
    cuts++;
    const said: string[] = [];
    await phone(adapter).migrateRoot(local, words => said.push(words.en), () => {}, () => true);
    const got = clean(adapter.files).filter(([x]) => !/\/\.orbit-[0-9a-f-]+\.part$/.test(x));
    const extra = clean(adapter.files).length - got.length;
    assert.deepEqual(got, wanted);
    assert.deepEqual(said, []);
    assert.ok(extra <= 1);
  }
  assert.ok(cuts > 0);
});

test("a sleeping device moves its new lines across whether colleagues upgraded before or after those lines arrived", { tags: ["store.locate-folder"] }, async () => {
  const old = await logOf("carol1", "cccccccccccc", "before-sleep", "carol");
  const fresh = await logOf("carol1", "dddddddddddd", "written-while-asleep", "carol");
  for (const mode of ["this-build", "earlier-before", "earlier-after"] as const) {
    const vaultA = vault(new Map([["Orbit/" + old.path, old.log]])), local = projection();
    if (mode !== "this-build") {
      await local.write(new Map([["migration/orbit-ob/1", { collisions: [], warned: [] }]]));
      vaultA.put("Orbit-Ob/" + old.path, old.log);
    }
    if (mode === "earlier-after") vaultA.put("Orbit/" + fresh.path, fresh.log);
    await phone(vaultA).migrateRoot(local, () => {}, () => {}, () => false);
    vaultA.put("Orbit/" + fresh.path, fresh.log);
    await phone(vaultA).migrateRoot(local, () => {}, () => {}, () => false);
    const carol = vault(new Map(vaultA.files));
    await phone(carol).migrateRoot(projection(), () => {}, () => {}, () => false);
    assert.equal(carol.files.get("Orbit-Ob/" + fresh.path), fresh.log, mode);
  }
});

test("an earlier build backfill counts regenerated or deleted generated pages as held, never colliding user files", { tags: ["store.locate-folder"] }, async () => {
  const tasksPage = (body: string) => "<!-- orbit-readable:begin -->\n<!-- " + digest(body + "\n") + " -->\n" + body + "\n\n<!-- orbit-readable:end -->\n";
  const log = await logOf("ann1", "aaaaaaaaaaaa", "task-act", "ann");
  const joined = await joinedOf("ann1", log.log);
  const oldPage = tasksPage("## Todo\n- **First** · 进行中");
  const newPage = tasksPage("## Todo\n- **First** · 进行中\n- **Second** · 进行中");

  const regenAnn = vault(new Map([
    ["Orbit/" + log.path, log.log],
    ["Orbit-Ob/" + joined, log.log],
    ["Orbit/Tasks.md", oldPage],
    ["Orbit-Ob/Tasks.md", newPage],
    ["Orbit/README.md", renderStoreReadme("solo")],
    ["Orbit-Ob/README.md", renderStoreReadme("team")],
  ]));
  const earlierRegen = projection();
  await earlierRegen.write(new Map([["migration/orbit-ob/1", { collisions: [], warned: [] }]]));
  await phone(regenAnn).migrateRoot(earlierRegen, () => assert.fail("unexpected notice"), () => {}, () => false);
  assert.deepEqual(receiptPaths(regenAnn.files, "Orbit-Ob/migration/orbit-ob/"), ["README.md", "Tasks.md", log.path].sort());
  const bobRegen = vault(new Map(regenAnn.files));
  const bobRegenSaid: string[] = [];
  await phone(bobRegen).migrateRoot(projection(), words => bobRegenSaid.push(words.en), () => {}, () => false);
  assert.deepEqual(bobRegenSaid, []);
  assert.equal(bobRegen.files.get("Orbit-Ob/Tasks.md"), newPage);
  assert.equal(bobRegen.files.get("Orbit-Ob/README.md"), renderStoreReadme("team"));

  const deletedAnn = vault(new Map([
    ["Orbit/" + log.path, log.log],
    ["Orbit-Ob/" + joined, log.log],
    ["Orbit/Tasks.md", oldPage],
    ["Orbit/README.md", renderStoreReadme("solo")],
  ]));
  const earlierDeleted = projection();
  await earlierDeleted.write(new Map([["migration/orbit-ob/1", { collisions: [], warned: [] }]]));
  await phone(deletedAnn).migrateRoot(earlierDeleted, () => assert.fail("unexpected notice"), () => {}, () => false);
  assert.deepEqual(receiptPaths(deletedAnn.files, "Orbit-Ob/migration/orbit-ob/"), ["README.md", "Tasks.md", log.path].sort());
  const bobDeleted = vault(new Map(deletedAnn.files));
  const bobDeletedSaid: string[] = [];
  await phone(bobDeleted).migrateRoot(projection(), words => bobDeletedSaid.push(words.en), () => {}, () => false);
  assert.equal(bobDeleted.files.has("Orbit-Ob/Tasks.md"), false);
  assert.equal(bobDeleted.files.has("Orbit-Ob/README.md"), false);
  assert.deepEqual(bobDeletedSaid, []);

  const clashAnn = vault(new Map([
    ["Orbit/README.md", renderStoreReadme("team")],
    ["Orbit-Ob/README.md", "my own readme"],
  ]));
  const earlierClash = projection();
  await earlierClash.write(new Map([["migration/orbit-ob/1", { collisions: [], warned: [] }]]));
  await phone(clashAnn).migrateRoot(earlierClash, () => assert.fail("unexpected notice"), () => {}, () => false);
  assert.deepEqual(receiptPaths(clashAnn.files, "Orbit-Ob/migration/orbit-ob/"), []);
});
