import assert from "node:assert/strict";
import fs, { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { pathPrivacy, type Guard, type GuardReason, type Moving } from "../../../../src/contracts/guard.ts";
import { collection, contract, implement, key, operation, Orbit, shape, text, writes, type Module } from "../../../../src/kernel/index.ts";
import { computer } from "../../../../src/platform/desktop/disk.ts";
import { device, hash, random } from "../../../../src/platform/host/device.ts";
import { kernel, type Host as PlatformHost } from "../../../../src/platform/host/kernel.ts";
import type { Local } from "../../../../src/platform/host/local.ts";
import { vaultPrivacy } from "../../../../src/platform/host/privacy.ts";
import { offline } from "../../../../src/platform/host/storage.ts";
import { Time } from "../../../kernel/store/disk.ts";
import { shared } from "./two.ts";
import { simpleGuard } from "./simple-guard.ts";

const pages = Object.fromEntries(Array.from({ length: 120 }, (_, n) => [`Old/${n}.md`, "page " + n + "\n"]));
const asked = (answer: (file: Moving, way: "going" | "coming") => GuardReason | undefined) => {
  const seen: { going: Moving[][]; coming: Moving[][] } = { going: [], coming: [] };
  const say = (way: "going" | "coming"): Guard["going"] => async files => {
    seen[way].push([...files]);
    return new Map(files.flatMap(file => { const why = answer(file, way); return why ? [[file.path, why] as const] : []; }));
  };
  return { seen, guard: { ...simpleGuard, going: say("going"), coming: say("coming") } satisfies Guard };
};

test("a commit without a GitHub noreply address is audited without exposing its email", { tags: ["access.crossings"] }, async t => {
  const { add } = await shared(t);
  const seen: [string | null, string][] = [];
  const ann = await add("Ann"), ben = await add("Ben", { guard: { ...simpleGuard, async audit({ person, files }) {
    for (const file of files) seen.push([person, file.path]);
  } } });
  await ann.now();
  await ben.now();
  seen.length = 0;
  await ann.write("Plan.md", "Updated\n");
  await ann.now();
  await ben.now();
  assert.equal(await ben.read("Plan.md"), "Updated\n");
  assert.deepEqual(seen, [[null, "Plan.md"]]);
});

test("more than 100 deletions wait on both sides, and everything else goes on", { tags: ["sync.skipped-files"] }, async t => {
  const { add, there } = await shared(t, pages);
  const ann = await add("Ann");
  await ann.now();
  await Promise.all(Object.keys(pages).map(path => ann.remove(path)));
  await ann.write("New.md", "new\n");
  await ann.now();
  assert.equal(await there("Old/7.md"), "page 7");
  assert.equal(await there("New.md"), "new");
  assert.deepEqual(ann.carrier.place("Old/7.md"), { at: "held-back", why: "many" });
  const { guard } = asked(() => undefined), ben = await add("Ben"), all = await add("All", { guard });
  await Promise.all([ben.now(), all.now()]);
  await Promise.all(Object.keys(pages).map(path => all.remove(path)));
  await all.now();
  assert.equal(await there("Old/7.md"), null);
  await ben.now();
  assert.equal((await readdir(join(ben.root, "Old"))).length, 120);
});

test("the guard brings back what vanished here, and sends again what vanished there", async t => {
  const { add, there } = await shared(t, { "Kept.md": "kept\n", "Both.md": "both\n" });
  const back = asked(({ gone }) => gone ? "restore" : undefined), free = asked(() => undefined);
  const ann = await add("Ann", { guard: back.guard }), ben = await add("Ben", { guard: free.guard });
  await Promise.all([ann.now(), ben.now()]);
  await ann.remove("Kept.md");
  await ann.now();
  assert.equal(await ann.read("Kept.md"), "kept\n");
  await ben.remove("Both.md");
  await ben.now();
  assert.equal(await there("Both.md"), null);
  await ann.now();
  assert.deepEqual([await ann.read("Both.md"), await there("Both.md")], ["both\n", "both"]);
  assert.equal(ann.carrier.state.says, null);
});

test("an older changed file and a restored deletion go to one review; additions carry their blob in both directions", { tags: ["sync.skipped-files"] }, async t => {
  const s = await shared(t, { "one.txt": "one", "two.txt": "two" });
  const { guard, seen } = asked(file => file.earlier ? "many" : undefined);
  const a = await s.add("A", { guard: { ...guard, limit: 1 } }), b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  await b.write("one.txt", "new");
  await b.remove("two.txt");
  await b.write("new.txt", "new");
  await b.now(); await a.now();
  const added = seen.coming.flat().find(f => f.path === "new.txt");
  assert.ok(added?.created && added.version);
  await a.write("one.txt", "one");
  await a.write("two.txt", "two");
  await a.now();
  const back = seen.going.at(-1)!.filter(f => f.earlier);
  assert.deepEqual(back.map(f => [f.path, !!f.created, f.version?.length]), [["one.txt", false, 40], ["two.txt", true, 40]]);
  assert.deepEqual([await s.there("one.txt"), await s.there("two.txt")], ["new", null]);
});

test("the guard is asked in every round, and sees what Orbit itself removed and which version goes", async t => {
  const { add, open, there } = await shared(t, { "Orbit-Ob/log/a/1.jsonl": "act\n", "Plan.md": "one\n", ".gitignore": "*.tmp\n" });
  const { seen, guard } = asked(({ path }) => path.startsWith("Later") ? "unknown" : undefined);
  const ann = await add("Ann", { guard });
  await ann.now();
  assert.ok(seen.going.length && seen.coming.length);
  await ann.remove("Orbit-Ob/log/a/1.jsonl");
  ann.carrier.touched("Orbit-Ob/log/a/1.jsonl", { byOrbit: true });
  await ann.stop();
  await ann.remove("Plan.md");
  await ann.write("Later.tmp", "x\n");
  const from = seen.going.length, again = await open("Ann", { guard });
  await again.now();
  const [first] = seen.going.slice(from) as [Moving[]];
  assert.deepEqual(first.map(({ version, previous, before, ...file }) => [file, version?.length, previous?.length, typeof before]), [
    [{ path: "Later.tmp", gone: false, ignored: true, tracked: false, created: true }, 40, undefined, "undefined"],
    [{ path: "Orbit-Ob/log/a/1.jsonl", gone: true, ignored: false, tracked: true, byOrbit: true, topLevelChange: true }, 40, 40, "undefined"],
    [{ path: "Plan.md", gone: true, ignored: false, tracked: true }, 40, 40, "function"],
  ]);
  assert.deepEqual([await there("Plan.md"), await there("Later.tmp")], [null, null]);
  assert.deepEqual(again.carrier.place("Later.tmp"), { at: "held-back", why: "unknown" });
});

test("a changed policy revokes a frozen batch before the push and supplies live ignore coverage", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t, { "Plan.md": "old", ".gitignore": "*.secret\n" });
  let generation = 0, lookup: Parameters<Guard["ignoresChanged"]>[0];
  const guard: Guard = {
    ...simpleGuard, get generation() { return generation; },
    ignoresChanged(read) { lookup = read; generation++; },
  };
  let active = false;
  const a = await s.add("A", { guard, passed(step) {
    if (active && step === "built") { active = false; generation++; }
  } });
  await a.now();
  await a.write("personal.secret", "mine");
  await a.now();
  assert.equal(lookup?.("personal.secret"), true);
  assert.equal(lookup?.("Plan.md"), false);
  assert.equal(lookup?.("not-scanned.md"), null);
  await a.write(".gitignore", "*.secret\nPlan.md\n");
  await a.now();
  assert.equal(lookup?.("Plan.md"), true);
  await a.write(".gitignore", "*.secret\n");
  a.carrier.touched(".gitignore");
  assert.equal(lookup?.("Plan.md"), null);
  await a.now();
  assert.equal(lookup?.("Plan.md"), false);
  await a.write("Plan.md", "pending");
  active = true;
  await a.now();
  assert.equal(await s.there("Plan.md"), "old");
  const rejected = await a.git("hash-object", "Plan.md");
  await assert.rejects(a.git("cat-file", "-e", rejected));
  await a.now();
  assert.equal(await s.there("Plan.md"), "pending");
});

for (const stop of ["restart", "five vetoes"] as const) {
  test("take-back interrupted by " + stop + " keeps the original question and sends nothing", { tags: ["sync.skipped-files"] }, async t => {
    const path = "Finance/Budget.md", record = "Orbit-Ob/log/ann/receipt.jsonl";
    const s = await shared(t, { [path]: "maintainer" }), b = await s.add("Bob");
    const { guard } = asked((file, way) => way === "coming" && file.path === path ? "incoming-rights" : undefined);
    let stopped: Promise<void> | undefined, attempts = 0, pending = false;
    const a = await s.add("Ann", {
      guard: {
        ...guard,
        async attestOutgoing(batch) {
          if (!batch.files.some(file => file.path === path)) return null;
          pending = true;
          attempts++;
          await a.write(record, "receipt " + attempts);
          return { device: "ann" };
        },
      },
      passed(step) {
        if (!pending || step !== "built") return;
        pending = false;
        if (stop === "restart") stopped = a.stop();
        else a.carrier.touched(record);
      },
    });
    await a.now();
    await b.write(path, "member");
    await b.now();
    await a.now();
    const version = a.carrier.choices(path)!.version;
    assert.equal(await a.carrier.choose(path, version, "send", t.signal), false);
    await stopped;
    const current = stopped ? await s.open("Ann", { guard }) : a;
    if (stopped) { await current.now(); await current.now(); }
    assert.deepEqual([attempts, current.carrier.place(path)?.why], [stop === "restart" ? 1 : 5, "incoming-rights"]);
    assert.equal(current.carrier.choices(path)?.version, version);
    assert.equal(await current.read(path), "maintainer");
    assert.equal(await s.there(path), "member");
  });
}

test("a spurious saved checkout never hides the incoming decision after restart", { tags: ["sync.skipped-files"] }, async t => {
  const path = "Finance/Budget.md", s = await shared(t, { [path]: "maintainer" });
  const { guard } = asked((file, way) => way === "coming" && file.path === path ? "incoming-rights" : undefined);
  const a = await s.add("Ann", { guard }), b = await s.add("Bob");
  await a.now();
  await b.write(path, "member");
  await b.now();
  await a.now();
  assert.equal(a.carrier.place(path)?.why, "incoming-rights");
  await a.stop();
  const position = join(a.device, (await readdir(a.device)).find(name => name.startsWith("position-"))!);
  const saved = JSON.parse(await readFile(position, "utf8"));
  saved.checkouts = [[path, await a.git("rev-parse", "HEAD:" + path)]];
  await writeFile(position, JSON.stringify(saved));
  const again = await s.open("Ann", { guard });
  await again.now();
  assert.equal(again.carrier.place(path)?.why, "incoming-rights");
  assert.equal(await s.there(path), "member");
  assert.equal(await again.read(path), "maintainer");
});

for (const changed of ["attestation", "note", "remote", "incoming version"] as const) {
  test("take back an incoming edit when the " + changed + " changes before push", { tags: ["sync.skipped-files"] }, async t => {
    const path = "Finance/Budget.md", record = "Orbit-Ob/log/ann/receipt.jsonl";
    const s = await shared(t, { [path]: "maintainer" }), b = await s.add("Bob");
    const { guard } = asked((file, way) => way === "coming" && file.path === path ? "incoming-rights" : undefined);
    let pending = false, interrupted = false;
    const a = await s.add("Ann", {
      guard: {
        ...guard,
        async attestOutgoing(batch) {
          if (!batch.files.some(file => file.path === path) || interrupted) return null;
          await a.write(record, "receipt");
          pending = true;
          return { device: "ann" };
        },
      },
      async passed(step) {
        if (!pending || step !== "built") return;
        pending = false;
        interrupted = true;
        if (changed === "attestation") a.carrier.touched(record);
        if (changed === "note") {
          await a.write(path, "later edit");
          a.carrier.touched(path);
        }
        if (changed === "remote" || changed === "incoming version") {
          await b.write(changed === "remote" ? "Unrelated.md" : path, "new tip");
          await b.now();
        }
      },
    });
    await a.now();
    await b.write(path, "member");
    await b.now();
    await a.now();
    assert.equal(a.carrier.place(path)?.why, "incoming-rights");
    const offered = a.carrier.choices(path)!;
    const accepted = await a.carrier.choose(path, offered.version, "send", t.signal);
    assert.ok(interrupted);
    await a.now();
    const revised = changed === "note" || changed === "incoming version";
    assert.equal(accepted, !revised);
    assert.equal(a.carrier.place(path)?.why, revised ? "incoming-rights" : null);
    assert.equal(await a.read(path), changed === "note" ? "later edit" : "maintainer");
    assert.equal(await s.there(path), changed === "incoming version" ? "new tip" : changed === "note" ? "member" : "maintainer");
    if (changed === "remote") assert.equal(await s.there("Unrelated.md"), "new tip");
  });
}

test("a script can remove a file first published by this copy; log losses still need approval", { tags: ["sync.skipped-files"] }, async t => {
  const s = await shared(t), record = "Orbit-Ob/log/a/later.jsonl";
  const { seen, guard } = asked(({ path, gone }) => path === record && gone ? "unexpected" : undefined);
  const a = await s.add("A", { guard });
  await a.now();
  await a.write("later.txt", "later");
  await a.write(record, "act");
  await a.now();
  await a.remove("later.txt");
  await a.remove(record);
  a.carrier.touched(record, { byOrbit: true });
  await a.now();
  assert.equal(await s.there("later.txt"), null);
  assert.equal(await s.there(record), "act");
  assert.ok(seen.going.some(batch => batch.some(file => file.path === record && file.gone)));
  assert.equal(a.carrier.place(record)?.why, "unexpected");
});

test("a lost log piece is judged against the exact surviving records of its device", { tags: ["sync.skipped-files"] }, async t => {
  const lost = "Orbit-Ob/log/d/loose.jsonl", kept = "Orbit-Ob/log/d/joined.jsonl";
  const s = await shared(t, { [lost]: "one\n", [kept]: "one\ntwo\n", "Orbit-Ob/log/other/joined.jsonl": "three\n" });
  const seen: string[] = [];
  const check = (where: string): Guard["going"] => async (files, signal, logs) => {
    if (files.some(file => file.gone && file.path === lost)) {
      assert.deepEqual([...logs!.removed], [[lost, "one\n"]]);
      assert.deepEqual([...logs!.kept], [[kept, "one\ntwo\n"]]);
      seen.push(where);
    }
    return simpleGuard.going(files, signal);
  };
  const guard: Guard = { ...simpleGuard, going: check("send"), coming: check("land"), delivered: direction => seen.push(direction) };
  const [a, b] = await Promise.all(["A", "B"].map(name => s.add(name, { guard })));
  await Promise.all([a!.now(), b!.now()]);
  await a!.remove(lost);
  await a!.now();
  await b!.now();
  assert.deepEqual(seen, ["send", "going", "land", "coming"]);
  assert.equal(await b!.read(lost), null);
});

test("status subscribers see holds, a clash cannot be sent over another version, and a stale empty-file choice is refused", { tags: ["sync.skipped-files"] }, async t => {
  const s = await shared(t, { "note.txt": "base" }), kept: string[] = [], updates: number[] = [];
  const a = await s.add("A", { guard: { ...simpleGuard, async beforeWrite(path, bytes) { kept.push(path + ":" + Buffer.from(bytes)); } } });
  const b = await s.add("B");
  const unsubscribe = a.carrier.watch(() => updates.push([...a.carrier.held()].length));
  await Promise.all([a.now(), b.now()]);
  await a.write("note.txt", "local");
  await b.write("note.txt", "remote");
  await b.now(); await a.now();
  const pick = () => a.carrier.choices("note.txt")!;
  assert.equal(pick(), null);
  assert.ok(updates.includes(1));
  await a.write("note.txt", "remote");
  await a.now();
  await a.write("note.txt", "");
  await a.now();
  const old = pick().version;
  assert.deepEqual(pick().actions, ["send", "take"]);
  await a.write("note.txt", "\u0000");
  assert.equal(await a.carrier.choose("note.txt", old, "take", t.signal), false);
  await a.now();
  assert.equal(await a.carrier.choose("note.txt", pick().version, "take", t.signal), true);
  assert.deepEqual(kept, ["note.txt:\u0000"]);
  assert.equal(await a.read("note.txt"), "remote");
  await a.write("note.txt", "");
  await a.now();
  assert.equal(await a.carrier.choose("note.txt", pick().version, "send", t.signal), true);
  assert.equal(await s.there("note.txt"), "");
  unsubscribe();
});

test("a private folder stays here even if the guard says nothing about it", async t => {
  const { add, there } = await shared(t);
  const ann = await add("Ann", { guard: asked(() => undefined).guard });
  await ann.now();
  for (const path of ["Orbit-Ob/private/a.json", "Work/私有/b.md"]) await ann.write(path, "secret\n");
  await ann.now();
  assert.deepEqual([await there("Orbit-Ob/private/a.json"), await there("Work/私有/b.md")], [null, null]);
  assert.deepEqual(ann.carrier.place("Orbit-Ob/private/a.json"), { at: "held-back", why: "private" });
});

test("a fetched log must land and be read before anything leaves on older rules", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), record = "log/team/policy.jsonl", log = "Orbit-Ob/" + record, secret = "Restricted/salary.txt";
  let busy = true, received = false, attempts = 0;
  const guard: Guard = { ...simpleGuard, privacy: path => received && path === secret ? "private" : "shared" };
  const a = await s.add("A", { guard, waits: path => busy && path === log ? "busy" : null }), b = await s.add("B");
  const readLog = async (paths: readonly string[]) => {
    if (!paths.includes(record) || await a.read(log) !== "restrict") return;
    if (++attempts === 1) throw new Error("store not ready");
    received = true;
  };
  a.carrier.use(true, guard, readLog);
  await Promise.all([a.now(), b.now()]);
  await b.write(log, "restrict");
  await b.write("arrives.txt", "from peer");
  await b.now();
  await a.write(secret, "private");
  await a.write("public.txt", "public");
  const first = await a.now();
  assert.equal(await s.there(secret), null);
  assert.equal(await s.there("public.txt"), null);
  assert.equal(await a.read("arrives.txt"), "from peer");
  assert.match(first.says?.en ?? "", /(?:log|record).*nothing|nothing.*(?:log|record)/i);
  busy = false;
  await a.now();
  assert.equal(await s.there(secret), null);
  assert.equal(await s.there("public.txt"), null);
  await a.stop();
  const again = await s.open("A", { guard });
  again.carrier.use(true, guard, readLog);
  await again.now();
  assert.equal(received, true);
  assert.equal(await s.there(secret), null);
  assert.equal(await s.there("public.txt"), "public");
});

test("nonportable names get live Git ignore answers without being sent", { tags: ["sync.skipped-files"], skip: process.platform === "win32" }, async t => {
  let lookup: Parameters<Guard["ignoresChanged"]>[0];
  const s = await shared(t, { ".gitignore": "*.secret\n" });
  const a = await s.add("A", { guard: { ...simpleGuard, ignoresChanged(read) { lookup = read; } } });
  await a.write("Why?.md", "local");
  await a.write("Why?.secret", "private");
  await a.now();
  assert.deepEqual([lookup?.("Why?.md"), lookup?.("Why?.secret")], [false, true]);
  assert.equal(await s.at(s.server, "ls-tree", "-r", "--name-only", "main"), ".gitignore");
  assert.equal(a.carrier.place("Why?.md")?.why, "name");
});

test("whoever hears that the rules have changed may set the carrier again at once, also while it is switched off", { tags: ["sync.skipped-files"], skip: process.platform === "win32" }, async t => {
  let told = 0, again = () => {};
  const s = await shared(t, { "Plan.md": "plan" }), a = await s.add("A", { guard: { ...simpleGuard, ignoresChanged() { told += 1; again(); } } });
  await a.now();
  told = 0;
  again = () => a.carrier.use(false, null);
  a.carrier.use(false, null);
  assert.equal(told, 1);
  assert.equal(a.carrier.state.phase, "not-set-up");
});

for (const path of ["rules", "policy"]) {
  test("guard refresh failure stops Git and permits a clean restart: " + path, { tags: ["sync.skipped-files"] }, async t => {
    const s = await shared(t, { "File.md": "before", ".gitignore": "*.secret\n" });
    let fail = false, change = false, generation = 0;
    let lookup: Parameters<Guard["ignoresChanged"]>[0];
    const guard: Guard = {
      ...simpleGuard, get generation() { return generation; },
      ignoresChanged(read) {
        if (fail && read) throw new Error("lookup failed");
        lookup = read;
        generation++;
      },
    };
    const a = await s.add("A", { guard, passed(step) {
      if (step === "built" && change) { fail = true; change = false; generation++; }
    } });
    await a.now();
    const prior = lookup;
    if (path === "rules") {
      fail = true;
      assert.throws(() => a.carrier.touched(".gitignore"), /lookup failed/);
    } else {
      await a.write("File.md", "after");
      change = true;
      await a.now();
    }
    assert.equal(a.carrier.kind, "folder");
    assert.equal(prior?.("File.md"), null);
    assert.equal(await s.there("File.md"), "before");
    fail = false;
    a.carrier.use(true, guard);
    await a.now();
    assert.equal(a.carrier.state.phase, "settled");
    assert.equal(prior?.("File.md"), null);
  });
}

test("a guard that disables Git during a replacement cannot leave a live ignore lookup behind", { tags: ["sync.skipped-files"] }, async t => {
  const s = await shared(t, { "Plan.md": "plan" });
  let stop = () => {};
  const a = await s.add("A", { guard: { ...simpleGuard, ignoresChanged: () => stop() } });
  await a.now();
  let lookup: Parameters<Guard["ignoresChanged"]>[0];
  stop = () => a.carrier.use(false, null);
  a.carrier.use(true, { ...simpleGuard, ignoresChanged(read) { lookup = read; } });
  assert.equal(a.carrier.kind, "folder");
  assert.equal(lookup, undefined);
});

test("a failing old guard still stops or hands over its ignore lookup", { tags: ["sync.skipped-files"] }, async t => {
  const s = await shared(t, { ".gitignore": "*.secret\n" });
  let lookup: Parameters<Guard["ignoresChanged"]>[0];
  const bad: Guard = { ...simpleGuard, ignoresChanged(read) { if (!read) throw new Error("old guard failed"); } };
  const a = await s.add("A", { guard: bad });
  await a.now();
  assert.throws(() => a.carrier.use(true, { ...simpleGuard, ignoresChanged(read) { lookup = read; } }), /old guard failed/);
  assert.equal(typeof lookup, "function");
  a.carrier.use(true, bad);
  assert.throws(() => a.carrier.use(false, null), /old guard failed/);
  assert.equal(a.carrier.kind, "folder");
  assert.doesNotThrow(() => a.carrier.touched(".gitignore"));
});

test("a guard that cancels or throws while enabling Git cannot leave a half-started carrier", { tags: ["sync.skipped-files"] }, async t => {
  const s = await shared(t, { "Plan.md": "plan" }), a = await s.add("A");
  await a.now();
  a.carrier.use(false, null);
  const cancel: Guard = { ...simpleGuard, ignoresChanged(read) { if (read) a.carrier.use(false, null); } };
  assert.doesNotThrow(() => a.carrier.use(true, cancel));
  assert.equal(a.carrier.kind, "folder");
  assert.throws(() => a.carrier.use(true, { ...simpleGuard, ignoresChanged(read) { if (read) throw new Error("bad lookup"); } }), /bad lookup/);
  assert.equal(a.carrier.kind, "folder");
  a.carrier.use(true, simpleGuard);
  await a.now();
  assert.equal(a.carrier.state.phase, "settled");
});

test("a guard re-entering configure cannot restart before the previous loop has drained", { tags: ["sync.skipped-files"] }, async t => {
  const s = await shared(t, { "Plan.md": "plan" });
  let wired = false;
  const guard: Guard = { ...simpleGuard, ignoresChanged() { if (wired) { a.carrier.use(true, guard); a.carrier.nudge(); } } };
  const a = await s.add("A", { guard });
  const choice = { backup: false, sync: true, runner: "orbit" as const, interval: 30, branch: "", program: "", probe: null };
  await a.carrier.configure(choice);
  await a.now();
  wired = true;
  await a.carrier.configure({ ...choice, interval: 60 });
  assert.notEqual(a.carrier.state.phase, "not-set-up");
  wired = false;
  await a.now();
  assert.equal(a.carrier.state.phase, "settled");
});

test("switching Git sync on or swapping guards does not overflow when ignoresChanged calls use again", { tags: ["sync.skipped-files"] }, async t => {
  const s = await shared(t, { "Plan.md": "plan" }), a = await s.add("A");
  await a.now();
  a.carrier.use(false, null);
  let calls = 0;
  let active: Guard = simpleGuard;
  const first: Guard = { ...simpleGuard, ignoresChanged(read) { if (read) { calls++; a.carrier.use(true, active); } } };
  const second: Guard = { ...simpleGuard, ignoresChanged(read) { if (read) { calls++; a.carrier.use(true, active); } } };
  active = first;
  a.carrier.use(true, first);
  assert.equal(calls, 1);
  active = second;
  a.carrier.use(true, second);
  assert.equal(calls, 2);
  await a.now();
  assert.equal(a.carrier.state.phase, "settled");
});
test("a path the scan has not seen gets a live Git answer when asked, and stays unknown outside the vault", { tags: ["sync.skipped-files"] }, async t => {
  let lookup: Parameters<Guard["ignoresChanged"]>[0];
  const s = await shared(t, { "Plan.md": "old", ".gitignore": "*.secret\n" });
  const a = await s.add("A", { guard: { ...simpleGuard, ignoresChanged(read) { lookup = read; } } });
  await a.now();
  assert.equal(lookup?.("not-scanned.md"), null);
  assert.equal(await a.carrier.ignored("Fresh.md"), false);
  assert.equal(await a.carrier.ignored("Notes/fresh.secret"), true);
  assert.deepEqual([lookup?.("Fresh.md"), lookup?.("Notes/fresh.secret")], [false, true]);
  for (const outside of ["../outside.md", "/etc/passwd", "Notes/../../outside.md", ".git/config", "C:\\Windows\\win.ini", ""]) {
    assert.equal(await a.carrier.ignored(outside), null, outside);
  }
  await a.write(".gitignore", "*.secret\nFresh.md\n");
  a.carrier.touched(".gitignore");
  assert.equal(lookup?.("Fresh.md"), null);
  assert.equal(await a.carrier.ignored("Fresh.md"), true);
  await a.stop();
  assert.equal(await a.carrier.ignored("Fresh.md"), null);
});

test("a question about an unscanned path warms the answer for the next question", { tags: ["sync.skipped-files"] }, async t => {
  let lookup: Parameters<Guard["ignoresChanged"]>[0];
  const s = await shared(t, { "Plan.md": "old", ".gitignore": "*.secret\n" });
  const a = await s.add("A", { guard: { ...simpleGuard, ignoresChanged(read) { lookup = read; } } });
  await a.now();
  for (const [path, answer] of [["Warm.md", false], ["Warm.secret", true]] as const) {
    assert.equal(lookup?.(path), null);
    for (let round = 0; round < 250 && lookup?.(path) === null; round++) await new Promise(done => setTimeout(done, 20));
    assert.equal(lookup?.(path), answer, path);
  }
});
test("a symlink file or folder that leads out of the vault never gets an ignore answer", { tags: ["sync.skipped-files"] }, async t => {
  let lookup: Parameters<Guard["ignoresChanged"]>[0];
  const s = await shared(t, { "Plan.md": "old", ".gitignore": "*.secret\n" });
  const a = await s.add("A", { guard: { ...simpleGuard, ignoresChanged(read) { lookup = read; } } });
  await a.now();
  const { symlink, mkdir, writeFile } = await import("node:fs/promises");
  const outside = join(a.root, "..", "outside");
  await mkdir(join(outside, "dir"), { recursive: true });
  await writeFile(join(outside, "passwd.md"), "secret");
  await symlink(join(outside, "passwd.md"), join(a.root, "link.md"));
  await symlink(join(outside, "dir"), join(a.root, "linkdir"));
  for (const path of ["link.md", "linkdir/passwd.md"]) {
    assert.equal(await a.carrier.ignored(path), null, path);
    assert.equal(lookup?.(path), null, path);
  }
});

test("an answer cached while the rules change is dropped, and an invalid path does not poison the batch", { tags: ["sync.skipped-files"] }, async t => {
  let lookup: Parameters<Guard["ignoresChanged"]>[0];
  const s = await shared(t, { "Plan.md": "old", ".gitignore": "*.secret\n" });
  const a = await s.add("A", { guard: { ...simpleGuard, ignoresChanged(read) { lookup = read; } } });
  await a.now();
  a.carrier.touched(".gitignore");
  assert.equal(await a.carrier.ignored("Stale.md"), false);
  await a.write(".gitignore", "*.secret\nStale.md\n");
  await a.now();
  assert.equal(await a.carrier.ignored("Stale.md"), true);
  assert.equal(lookup?.("bad\0warm.md"), null);
  assert.equal(lookup?.("GoodWarm.md"), null);
  for (let round = 0; round < 250 && lookup?.("GoodWarm.md") === null; round++) await new Promise(done => setTimeout(done, 20));
  assert.equal(lookup?.("GoodWarm.md"), false);
});
test("a nested repository asked for itself is unknown, like a file in it", { tags: ["sync.skipped-files"] }, async t => {
  const s = await shared(t, { "Plan.md": "old" });
  const a = await s.add("A");
  await a.now();
  const { mkdir, writeFile } = await import("node:fs/promises");
  await mkdir(join(a.root, "subrepo", ".git"), { recursive: true });
  await writeFile(join(a.root, "subrepo", "note.md"), "note");
  assert.equal(await a.carrier.ignored("subrepo"), null);
  assert.equal(await a.carrier.ignored("subrepo/note.md"), null);
});

test("ignore rules that change in a round reach the guard at once, and the round still ends well", { tags: ["sync.skipped-files"] }, async t => {
  let lookup: Parameters<Guard["ignoresChanged"]>[0], calls = 0, generation = 0;
  const guard: Guard = {
    ...simpleGuard,
    get generation() { return generation; },
    ignoresChanged(read) { lookup = read; calls++; generation++; },
    privacy(path) { const ignored = lookup?.(path) ?? null; return ignored === null ? "unknown" : ignored ? "private" : "shared"; },
  };
  const s = await shared(t, { "Plan.md": "old", "Salary.md": "pay", "Bonus.md": "bonus", ".gitignore": "*.secret\n" });
  const a = await s.add("A", { guard });
  await a.now();
  assert.equal(guard.privacy("Salary.md"), "shared");
  const seen = { calls, generation };
  await a.write(".gitignore", "*.secret\nSalary.md\n");
  assert.equal((await a.now()).phase, "settled");
  assert.ok(calls > seen.calls && generation > seen.generation);
  assert.equal(guard.privacy("Salary.md"), "private");
  await a.write(".git/info/exclude", "Plan.md\n");
  assert.equal((await a.now()).phase, "settled");
  assert.equal(guard.privacy("Plan.md"), "private");
  const { writeFile } = await import("node:fs/promises");
  await s.at(s.seed, "fetch", "-q", "origin");
  await s.at(s.seed, "reset", "-q", "--hard", "origin/main");
  await writeFile(join(s.seed, ".gitignore"), (await a.read(".gitignore")) + "Bonus.md\n");
  await s.at(s.seed, "add", ".gitignore");
  await s.at(s.seed, "commit", "-qm", "ignore bonus");
  await s.at(s.seed, "push", "-q", "origin", "main");
  const before = { calls, generation };
  for (let round = 0; round < 3 && guard.privacy("Bonus.md") !== "private"; round++) assert.equal((await a.now()).phase, "settled");
  assert.ok(calls > before.calls && generation > before.generation);
  assert.equal(guard.privacy("Bonus.md"), "private");
});

test("Orbit's own private-folder exclude write keeps known shared notes shared across the write and two full rounds while marking private folders ignored", { tags: ["guard.private-folder", "sync.skipped-files"] }, async t => {
  const teamHubIgnore = [".obsidian/*", ".trash/", ".DS_Store", "私有/", ""].join("\n");
  for (const absentBefore of [false, true]) {
    let lookup: Parameters<Guard["ignoresChanged"]>[0], calls = 0, generation = 0;
    const seenPlan: (boolean | null)[] = [];
    const seenPrivacy: ("private" | "unknown" | "shared")[] = [];
    const sample = () => {
      if (!lookup) return;
      const ignored = lookup("Plan.md");
      seenPlan.push(ignored);
      seenPrivacy.push(pathPrivacy("Plan.md", { folder: "", ignored }));
    };
    const guard: Guard = {
      ...simpleGuard,
      get generation() { return generation; },
      ignoresChanged(read) { lookup = read; calls++; generation++; sample(); },
      privacy(path) { return pathPrivacy(path, { folder: "", ignored: lookup?.(path) ?? null }); },
    };
    const s = await shared(t, { "Plan.md": "shared\n", ".gitignore": teamHubIgnore });
    let running = false;
    const bob = await s.add("Bob", { guard, passed() { if (running) sample(); } });
    if (absentBefore) await rm(join(bob.root, ".git", "info", "exclude"), { force: true });
    await bob.now();
    assert.equal(lookup?.("Plan.md"), false);
    assert.equal(guard.privacy("Plan.md"), "shared");
    assert.equal(await bob.carrier.ignored("Orbit-Ob/private/x"), false);

    const beforeCalls = calls, beforeGen = generation;
    seenPlan.length = 0;
    seenPrivacy.length = 0;
    running = true;
    const timer = setInterval(sample, 5);
    try {
      const signal = AbortSignal.timeout(15_000);
      assert.equal(await bob.carrier.ensurePrivateFolderExcluded(signal), "excluded");
      sample();
      assert.equal(lookup?.("Plan.md"), false);
      assert.equal(guard.privacy("Plan.md"), "shared");
      assert.equal(lookup?.("Orbit-Ob/private/x"), true);
      assert.equal(lookup?.("Orbit/private/old.jsonl"), true);
      assert.equal(guard.privacy("Orbit-Ob/private/x"), "private");
      assert.equal(await bob.carrier.ignored("Orbit-Ob/private/x"), true);

      await bob.write("Plan.md", "shared v2\n");
      assert.equal((await bob.now()).phase, "settled");
      sample();
      await bob.write("Plan.md", "shared v3\n");
      assert.equal((await bob.now()).phase, "settled");
      sample();
    } finally {
      clearInterval(timer);
      running = false;
    }

    assert.ok(seenPlan.length > 0);
    assert.ok(seenPlan.every(v => v === false), `Plan.md flickered during own exclude write (absentBefore=${absentBefore}): ${JSON.stringify(seenPlan)}`);
    assert.ok(seenPrivacy.every(v => v === "shared"), `Plan.md privacy flickered (absentBefore=${absentBefore}): ${JSON.stringify(seenPrivacy)}`);
    assert.equal(calls, beforeCalls);
    assert.equal(generation, beforeGen);
    assert.equal(lookup?.("Orbit-Ob/private/x"), true);
  }
});

test("an in-flight look that opened the old info/exclude inode across Orbit's own exclude write never regresses policy or invalidates the guard", { tags: ["guard.private-folder", "sync.skipped-files"], timeout: 30_000 }, async t => {
  const teamHubIgnore = [".obsidian/*", ".trash/", ".DS_Store", "私有/", ""].join("\n");
  const seen: (boolean | null)[] = [];
  let lookup: Parameters<Guard["ignoresChanged"]>[0], calls = 0, generation = 0, armed = false;
  const guard: Guard = {
    ...simpleGuard,
    get generation() { return generation; },
    ignoresChanged(read) {
      lookup = read;
      calls++;
      generation++;
      if (armed) seen.push(read ? read("Plan.md") : null);
    },
    privacy(path) { return pathPrivacy(path, { folder: "", ignored: lookup?.(path) ?? null }); },
  };
  const s = await shared(t, { "Plan.md": "shared\n", ".gitignore": teamHubIgnore });
  const bob = await s.add("Bob", { guard });
  await bob.now();
  assert.equal(lookup?.("Plan.md"), false);

  const originalOpen = fs.open;
  let holdExcludeOpen = false, markOpened!: () => void, releaseHandle!: () => void;
  const excludeOpened = new Promise<void>(resolve => { markOpened = resolve; });
  const handleGate = new Promise<void>(resolve => { releaseHandle = resolve; });
  fs.open = async (path, ...args) => {
    const handle = await originalOpen(path, ...args);
    if (holdExcludeOpen && String(path).endsWith(".git/info/exclude")) {
      holdExcludeOpen = false;
      markOpened();
      await handleGate;
    }
    return handle;
  };
  syncBuiltinESMExports();

  holdExcludeOpen = true;
  armed = true;
  const round = bob.now();
  try {
    await excludeOpened;
    const beforeCalls = calls, beforeGen = generation;
    assert.equal(await bob.carrier.ensurePrivateFolderExcluded(AbortSignal.timeout(15_000)), "excluded");
    releaseHandle();
    assert.equal((await round).phase, "settled");
    assert.equal((await bob.now()).phase, "settled");
    assert.equal((await bob.now()).phase, "settled");
    assert.equal(calls, beforeCalls, "an overlapping own exclude write must not invalidate the guard");
    assert.equal(generation, beforeGen);
    assert.equal(seen.length, 0, "the guard must not see Plan.md become unknown during or after the own write");
    assert.equal(lookup?.("Plan.md"), false);
    assert.equal(guard.privacy("Plan.md"), "shared");
    assert.equal(await bob.carrier.ignored("Orbit-Ob/private/x"), true);
  } finally {
    releaseHandle();
    holdExcludeOpen = false;
    fs.open = originalOpen;
    syncBuiltinESMExports();
    await round.catch(() => {});
  }
});

test("a foreign line in info/exclude at the same moment or later, or removing Orbit's block, makes shared notes unknown until Git is asked", { tags: ["guard.private-folder", "sync.skipped-files"] }, async t => {
  const teamHubIgnore = [".obsidian/*", ".trash/", ".DS_Store", "私有/", ""].join("\n");
  const signal = AbortSignal.timeout(15_000);

  // 1. Foreign line already written to info/exclude when Orbit appends its own block (same moment before write)
  {
    let lookup: Parameters<Guard["ignoresChanged"]>[0], calls = 0, generation = 0;
    let sawUnknownInCallback = false;
    const guard: Guard = {
      ...simpleGuard,
      get generation() { return generation; },
      ignoresChanged(read) {
        lookup = read;
        calls++;
        generation++;
        if (read && calls > 1 && pathPrivacy("Plan.md", { folder: "", ignored: read("Plan.md") }) === "unknown") {
          sawUnknownInCallback = true;
        }
      },
      privacy(path) { return pathPrivacy(path, { folder: "", ignored: lookup?.(path) ?? null }); },
    };
    const s = await shared(t, { "Plan.md": "shared\n", ".gitignore": teamHubIgnore });
    const bob = await s.add("Bob", { guard });
    await bob.now();
    assert.equal(guard.privacy("Plan.md"), "shared");
    const beforeCalls = calls, beforeGen = generation;

    const excludePath = join(bob.root, ".git", "info", "exclude");
    const beforeBytes = await readFile(excludePath, "utf8");
    await writeFile(excludePath, beforeBytes + "\nPlan.md\n");

    assert.equal(await bob.carrier.ensurePrivateFolderExcluded(signal), "excluded");
    assert.ok(calls > beforeCalls && generation > beforeGen);
    assert.ok(sawUnknownInCallback, "Plan.md must become unknown immediately when a foreign line was added");
    assert.equal(await bob.carrier.ignored("Plan.md"), true);
    assert.equal(guard.privacy("Plan.md"), "private");
  }

  // 2. Foreign line added later after Orbit wrote its block, and reverting Orbit's block
  {
    let lookup: Parameters<Guard["ignoresChanged"]>[0], calls = 0, generation = 0;
    let sawUnknown = false;
    const guard: Guard = {
      ...simpleGuard,
      get generation() { return generation; },
      ignoresChanged(read) {
        lookup = read;
        calls++;
        generation++;
        if (read && calls > 1 && read("Plan.md") === null) sawUnknown = true;
      },
      privacy(path) { return pathPrivacy(path, { folder: "", ignored: lookup?.(path) ?? null }); },
    };
    const s = await shared(t, { "Plan.md": "shared\n", ".gitignore": teamHubIgnore });
    const bob = await s.add("Bob", { guard });
    await bob.now();
    const excludePath = join(bob.root, ".git", "info", "exclude");
    const original = await readFile(excludePath);
    assert.equal(await bob.carrier.ensurePrivateFolderExcluded(signal), "excluded");
    assert.equal(guard.privacy("Plan.md"), "shared");

    const beforeCalls = calls, beforeGen = generation;
    const afterOwn = await readFile(excludePath, "utf8");
    await writeFile(excludePath, afterOwn + "Plan.md\n");
    assert.equal((await bob.now()).phase, "settled");
    assert.ok(calls > beforeCalls && generation > beforeGen);
    assert.ok(sawUnknown, "Plan.md must become unknown until Git is asked after a later foreign edit");
    assert.equal(guard.privacy("Plan.md"), "private");

    const callsBeforeRevert = calls;
    await writeFile(excludePath, original);
    assert.equal((await bob.now()).phase, "settled");
    assert.ok(calls > callsBeforeRevert);
    assert.equal(guard.privacy("Plan.md"), "shared");
    assert.equal(await bob.carrier.ignored("Orbit-Ob/private/x"), false);
  }

  // 3. End-to-end member private write through Orbit keeps guard.privacy("Plan.md") === "shared" throughout and across two rounds
  {
    let lookup: Parameters<Guard["ignoresChanged"]>[0], calls = 0, generation = 0;
    const observed: ("private" | "unknown" | "shared")[] = [];
    const guard: Guard = {
      ...simpleGuard,
      get generation() { return generation; },
      ignoresChanged(read) { lookup = read; calls++; generation++; if (read) observed.push(pathPrivacy("Plan.md", { folder: "", ignored: read("Plan.md") })); },
      privacy(path) { return pathPrivacy(path, { folder: "", ignored: lookup?.(path) ?? null }); },
    };
    const s = await shared(t, { "Plan.md": "shared\n", ".gitignore": teamHubIgnore });
    const bob = await s.add("Bob", { guard });
    await bob.now();
    assert.equal(guard.privacy("Plan.md"), "shared");

    const chats = collection({ id: "chat.turns", key: { id: key("turn") }, fields: { body: text(200) }, shownAs: "body", feature: "chat.ask" });
    const ask = operation({
      id: "chat.ask", name: { en: "Ask", zh: "提问" }, what: { en: "Ask", zh: "提问" }, feature: "chat.ask",
      does: "write", agent: "may", says: input => input.body, input: shape({ body: text(200) }), output: key("turn"),
      writes: [writes(chats, { create: true })],
    });
    const chatContract = contract({ id: "chat", name: { en: "Chat", zh: "对话" }, collections: [chats], operations: { ask } });
    const chatModule: Module = {
      of: chatContract,
      load: async () => ({ default: implement(chatContract, () => ({ operations: { ask: (tx, { body }) => tx.create(chats, { body }, { private: true }) } })) }),
    };
    const store = new Map<string, unknown>();
    const local: Local = {
      async read(keys) { return new Map(keys.filter(k => store.has(k)).map(k => [k, store.get(k)])); },
      async keys(prefix) { return [...store.keys()].filter(k => k.startsWith(prefix)); },
      async write(put, remove = []) { for (const k of remove) store.delete(k); for (const [k, v] of put) store.set(k, v); },
    };
    const files = computer(bob.root);
    const host: PlatformHost = {
      local, ...offline({ ...files, watch() {} }, () => "git"), device: await device(local),
      person: { id: "bob", name: "Bob" }, clock: new Time(), lacks: null, form: "computer", hash, random,
      privacy: vaultPrivacy(bob.carrier, () => "git", signal, () => {}, { workspace: "team", hasGitDir: async () => true }),
    };
    const orbit = await Orbit.open(kernel(host), [chatModule], { person: "bob", workspace: { kind: "team", name: "TeamHub" } });
    t.after(() => orbit.close());
    await orbit.caughtUp();
    await orbit.part("chat").start();

    const beforeCalls = calls, beforeGen = generation;
    observed.length = 0;
    const timer = setInterval(() => { observed.push(guard.privacy("Plan.md")); }, 5);
    try {
      const saved = await orbit.me.call(ask, { body: "Explain Plan.md" });
      assert.equal(orbit.me.get(chats, saved.out)?.body, "Explain Plan.md");
      observed.push(guard.privacy("Plan.md"));
      assert.equal(guard.privacy("Plan.md"), "shared");
      assert.equal(lookup?.("Orbit-Ob/private/x"), true);
      assert.equal((await bob.now()).phase, "settled");
      observed.push(guard.privacy("Plan.md"));
      assert.equal((await bob.now()).phase, "settled");
      observed.push(guard.privacy("Plan.md"));
    } finally { clearInterval(timer); }

    assert.ok(observed.length > 0 && observed.every(state => state === "shared"));
    assert.equal(calls, beforeCalls);
    assert.equal(generation, beforeGen);

    // Foreign .gitignore change after Orbit's own write still invalidates immediately
    const callsBeforeGitignore = calls;
    await bob.write(".gitignore", teamHubIgnore + "Plan.md\n");
    assert.equal((await bob.now()).phase, "settled");
    assert.ok(calls > callsBeforeGitignore);
    assert.equal(guard.privacy("Plan.md"), "private");
  }
});
