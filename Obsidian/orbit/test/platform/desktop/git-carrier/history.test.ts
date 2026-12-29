import assert from "node:assert/strict";
import fs, { readFile, readdir, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { clock, shared } from "./two.ts";
import { takeLock } from "../../../../src/platform/desktop/git-carrier/lock.ts";
import { simpleGuard } from "./simple-guard.ts";

test("an earlier boot or process with a reused pid is not a live owner, but a damaged lock is explained", { tags: ["sync.second-window-lock"] }, async t => {
  const s = await shared(t), { root } = await s.folder("A");
  const git = join(root, ".git"), lock = join(git, ".orbit-owner");
  const claim = () => takeLock(git, clock(), t.signal, ".orbit-owner");
  const release = await claim();
  const owner = JSON.parse(await readFile(lock, "utf8"));
  assert.equal(await claim(), null);
  await release!();
  for (const key of ["boot", "start"]) {
    await writeFile(lock, JSON.stringify({ ...owner, [key]: "earlier" }));
    const acquired = await claim();
    assert.ok(acquired);
    await acquired();
  }
  await writeFile(lock, "{");
  const a = await s.open("A");
  assert.equal((await a.now()).cause, "owner");
});

test("one window owns a vault; the other cannot publish an undo", { tags: ["sync.second-window-lock"] }, async t => {
  const s = await shared(t), first = await s.add("A");
  await first.now();
  const second = await s.open("A");
  assert.equal((await second.now()).phase, "paused");
  await first.write("Plan.md", "first");
  await first.now();
  await second.write("Plan.md", "one\n");
  await second.now();
  assert.deepEqual([await first.read("Plan.md"), await s.there("Plan.md")], ["one\n", "first"]);
  await first.stop();
  await second.now();
  assert.equal(await s.there("Plan.md"), "one");
});

test("Git restore and reset keep the last shared bytes", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A");
  await a.now();
  for (const verb of [["restore", "Plan.md"], ["reset", "--hard", "HEAD"]]) {
    await a.write("Plan.md", verb[0]!);
    await a.now();
    await a.git(...verb);
    await a.now();
    assert.equal(await s.there("Plan.md"), verb[0]);
    assert.equal(await a.read("Plan.md"), verb[0]);
    assert.equal(await a.git("status", "--porcelain"), "");
  }
});

test("discard removes only unshared work, not an incoming page", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A"), b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  await b.write("New.md", "peer");
  await b.now();
  await a.now();
  assert.equal(await a.git("status", "--porcelain"), "");
  await a.write("New.md", "unsent");
  await a.git("reset", "--hard", "HEAD");
  await a.git("clean", "-fd");
  await a.now();
  assert.equal(await a.read("New.md"), "peer");
  assert.equal(await s.there("New.md"), "peer");
});

test("an unpushed commit shares its contents without its private history; staging is untouched", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A");
  await a.now();
  await a.write("Plan.md", "manual");
  await a.git("commit", "-qam", "unpublished history");
  const head = await a.git("rev-parse", "HEAD");
  await a.write("Only.txt", "staged");
  await a.git("add", "Only.txt");
  const index = await a.git("write-tree");
  await a.write("Only.txt", "worktree");
  await a.now();
  assert.deepEqual([await s.there("Plan.md"), await s.there("Only.txt")], ["manual", "worktree"]);
  assert.equal(await a.git("rev-parse", "HEAD"), head);
  assert.equal(await a.git("write-tree"), index);
  assert.doesNotMatch(await s.at(s.server, "log", "--oneline", "main"), /unpublished history/);
});

test("discard on a divergent personal branch needs an explicit choice before it changes the server", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A"), b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  await a.write(".personal", "not shared");
  await a.git("add", ".personal");
  await a.git("commit", "-qm", "personal");
  await b.write("Peer.txt", "peer");
  await b.now(); await a.now();
  assert.match(a.carrier.state.says?.en ?? "", /branch/);
  await a.git("clean", "-fd");
  await a.now();
  assert.equal(await s.there("Peer.txt"), "peer");
  const review = a.carrier.choices("Peer.txt")!;
  assert.deepEqual(review.actions, ["send", "take"]);
  assert.equal(await a.carrier.choose("Peer.txt", review.version, "take", t.signal), true);
  assert.equal(await a.read("Peer.txt"), "peer");
});

test("a new exclusion in either copy never enters even the private snapshot", { tags: ["sync.skipped-files"] }, async t => {
  const s = await shared(t);
  let armed = false;
  const a = await s.add("A", { guard: { ...simpleGuard, async going(files, signal) {
    if (armed) {
      armed = false;
      await a.write(".gitignore", "local.txt\n");
      await a.write("local.txt", "new draft");
    }
    const held = new Map(await simpleGuard.going(files, signal));
    if (files.some(file => file.path === "restricted.txt")) held.set("restricted.txt", "private");
    return held;
  } } });
  await a.now();
  await writeFile(join(s.seed, ".gitignore"), "server.txt\n");
  await s.at(s.seed, "add", ".gitignore");
  await s.at(s.seed, "commit", "-qm", "exclude");
  await s.at(s.seed, "push", "-q", "origin", "main");
  const names = ["local.txt", "server.txt", "restricted.txt", "Orbit-Ob/private/a.txt"];
  for (const path of names) await a.write(path, path);
  armed = true;
  await a.now();
  const objects = await a.git("rev-list", "--objects", "--all");
  for (const path of names) {
    assert.equal(await s.there(path), null);
    assert.equal(objects.includes(" " + path), false);
  }
});

test("a zero-filled canvas and a note stripped down to properties do not replace good versions", { tags: ["sync.emptied-files"] }, async t => {
  const s = await shared(t, { "a.canvas": "draw", "b.md": "words" }), side = await s.folder("A");
  await writeFile(join(side.root, "a.canvas"), Buffer.alloc(9));
  await writeFile(join(side.root, "b.md"), "---\ncolor: red\n---\n");
  const a = await s.open("A");
  await a.now();
  assert.deepEqual([await s.there("a.canvas"), await s.there("b.md")], ["draw", "words"]);
  assert.equal(a.carrier.place("a.canvas")?.why, "emptied");
});

test("restoring one old version is an ordinary edit", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A");
  await a.now();
  for (const words of ["intermediate", "latest"]) {
    await a.write("Plan.md", words);
    await a.now();
  }
  await a.stop();
  await a.write("Plan.md", "intermediate");
  const again = await s.open("A");
  await again.now();
  assert.equal(await s.there("Plan.md"), "intermediate");
  assert.equal(await again.read("Plan.md"), "intermediate");
});

test("a checkout after incoming bytes are prepared invalidates the landing", { tags: ["git.fixed-branch", "sync.exact-commit"] }, async t => {
  const s = await shared(t);
  let active = false;
  const a = await s.add("A", { async passed(step) {
    if (active && step === "written") await a.git("switch", "-qc", "draft", "--track", "origin/main");
  } });
  const b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  await b.write("Plan.md", "peer");
  await b.now();
  active = true;
  assert.equal((await a.now()).cause, "moved");
  assert.equal(await a.read("Plan.md"), "one\n");
});

test("Git case folding and conflicting parent spellings apply before creating objects", { tags: ["sync.skipped-files"] }, async t => {
  const s = await shared(t, { ".gitignore": "*.secret\n", "Docs/plan.md": "old" });
  const side = await s.folder("A");
  await s.at(side.root, "config", "core.ignorecase", "true");
  const a = await s.open("A");
  await a.now();
  await a.write("PRIVATE.SECRET", "ignored");
  await writeFile(join(s.seed, "Docs", "other.md"), "peer");
  await s.at(s.seed, "add", "Docs/other.md");
  await s.at(s.seed, "commit", "-qm", "peer");
  await s.at(s.seed, "push", "-q", "origin", "main");
  await fs.rename(join(a.root, "Docs"), join(a.root, "docs"));
  await a.write("docs/local.md", "local");
  await a.now();
  assert.equal(await s.there("PRIVATE.SECRET"), null);
  assert.equal(await s.there("docs/local.md"), null);
  assert.equal(await s.there("Docs/plan.md"), "old");
});

test("a warning from Git leaves ignore coverage unknown even for a tracked name", { tags: ["sync.skipped-files"], skip: process.platform === "win32" }, async t => {
  const s = await shared(t), side = await s.folder("A");
  const seen: (boolean | null)[] = [];
  await fs.symlink("absent", join(side.root, ".gitignore"));
  const a = await s.open("A", { guard: { ...simpleGuard, async going(files, signal) {
    for (const file of files) if (file.path === "Plan.md") seen.push(file.ignored);
    return simpleGuard.going(files, signal);
  } } });
  await a.write("Plan.md", "local only");
  await a.now();
  assert.ok(seen.length);
  assert.equal(seen.at(-1), null);
  assert.equal(await s.there("Plan.md"), "one");
});

test("first start offline does not treat a partial checkout as a deliberate deletion", { tags: ["sync.offline-retry"] }, async t => {
  const s = await shared(t);
  const side = await s.folder("A");
  await fs.rm(join(side.root, "Plan.md"));
  await s.road.close("A");
  const a = await s.open("A");
  assert.equal((await a.now()).phase, "offline");
  await a.stop();
  await s.road.reopen("A");
  const b = await s.open("A");
  await b.now();
  assert.equal(await b.read("Plan.md"), "one\n");
  assert.equal(await s.there("Plan.md"), "one");
});

test("a partial failed scan cannot prove another edit or a deleted folder delivered", { tags: ["sync.delivery-status"] }, async t => {
  const s = await shared(t, { "a.txt": "a", "b.txt": "b", "Sub/c.txt": "c" }), a = await s.add("A");
  await a.now();
  for (const path of ["a.txt", "b.txt"]) {
    await a.write(path, "new");
    a.carrier.touched(path);
  }
  await fs.rm(join(a.root, "Sub"), { recursive: true });
  a.carrier.touched("Sub", { folder: true });
  assert.equal(a.carrier.place("Sub/c.txt")?.at, "here");
  const open = fs.open;
  try {
    fs.open = async (path, ...args) => {
      if (path === join(a.root, "b.txt")) throw Object.assign(new Error("busy"), { code: "EACCES" });
      return open(path, ...args);
    };
    syncBuiltinESMExports();
    assert.notEqual((await a.now()).phase, "failed");
    assert.equal(await s.there("a.txt"), "new");
    assert.equal(a.carrier.place("b.txt")?.why, "busy");
  } finally { fs.open = open; syncBuiltinESMExports(); }
  await a.now();
  assert.deepEqual(await Promise.all(["a.txt", "b.txt", "Sub/c.txt"].map(s.there)), ["new", "new", null]);
});

test("a busy file or a refused backup holds that file but does not stop a neighbour", { tags: ["git.busy-files", "sync.skipped-files"] }, async t => {
  const s = await shared(t, { "open.txt": "old", "full.txt": "old" });
  const a = await s.add("A", { guard: { ...simpleGuard, async beforeWrite(path) {
    if (path === "full.txt") throw Object.assign(new Error("full"), { code: "full" });
  } } }), b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  for (const path of ["open.txt", "full.txt", "new.txt"]) await b.write(path, "peer");
  await b.now();
  const handle = await fs.open(join(a.root, "open.txt"), "r+");
  try {
    await a.now();
    await handle.writeFile("editor");
  } finally { await handle.close(); }
  assert.deepEqual(await Promise.all(["open.txt", "full.txt", "new.txt"].map(a.read)), ["editor", "old", "peer"]);
  assert.equal(a.carrier.place("full.txt")?.why, "full");
  assert.equal(a.carrier.place("open.txt")?.why, "busy");
});

test("unsupported names are held on every platform", { tags: ["sync.skipped-files"], skip: process.platform === "win32" }, async t => {
  const s = await shared(t), a = await s.add("A");
  await a.now();
  await a.write("NUL.txt", "local");
  await a.now();
  assert.equal(await s.there("NUL.txt"), null);
  assert.equal(a.carrier.place("NUL.txt")?.why, "name");
  assert.deepEqual([...a.carrier.held()], [["NUL.txt", "name"]]);
});

for (const boundary of ["displace", "install"]) test("a save at " + boundary + " stays on disk and the peer keeps its version", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t, { "work.txt": "base" }), a = await s.add("A"), b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  await b.write("work.txt", "peer");
  await b.now();
  const file = join(a.root, "work.txt"), rename = fs.rename, link = fs.link;
  let wrote = false;
  try {
    if (boundary === "displace") fs.rename = async (from, to) => {
      if (from === file && !wrote) { wrote = true; await writeFile(file, "unsent"); }
      return rename(from, to);
    };
    else fs.link = async (from, to) => {
      if (to === file && !wrote) { wrote = true; await writeFile(file, "unsent"); }
      return link(from, to);
    };
    syncBuiltinESMExports();
    await a.now();
  } finally { fs.rename = rename; fs.link = link; syncBuiltinESMExports(); }
  assert.ok(wrote);
  assert.deepEqual([await a.read("work.txt"), await s.there("work.txt")], ["unsent", "peer"]);
  const pending = join(a.root, ".git/.orbit-landing");
  const [id] = await readdir(pending);
  assert.equal(await readFile(join(pending, id!, ".orbit-git-next.part"), "utf8"), "peer");
  await a.stop();
  const again = await s.open("A");
  assert.equal((await again.now()).phase, "settled");
  assert.equal(again.carrier.place("work.txt")?.why, "uncertain");
  assert.equal(await again.read("work.txt"), "unsent");
});

test("discard while an incoming note waits never withdraws a colleague's landed work", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t, { "a.txt": "base", "Plan.md": "old" });
  const a = await s.add("A", { waits: path => path === "Plan.md" ? "later" : null }), b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  for (const path of ["a.txt", "new.txt", "Plan.md"]) await b.write(path, "peer");
  await b.now();
  const state = await a.now();
  assert.deepEqual(await Promise.all(["a.txt", "new.txt", "Plan.md"].map(a.read)), ["peer", "peer", "old"]);
  await a.git("restore", "a.txt");
  await a.git("clean", "-fd");
  await a.now();
  assert.deepEqual(await Promise.all(["a.txt", "new.txt"].map(s.there)), ["peer", "peer"]);
  for (const path of ["a.txt", "new.txt"]) assert.equal(a.carrier.place(path)?.why, "checkout");
  assert.match(state.says?.en ?? "", /branch.*(held|wait|pending)/i);
});

test("detaching and losing the upstream have the same causes without restarting", { tags: ["sync.status-op"] }, async t => {
  const s = await shared(t), a = await s.add("A");
  await a.now();
  await a.git("switch", "--detach");
  const detached = await a.now();
  await a.git("switch", "main");
  await a.git("branch", "--unset-upstream");
  const missing = await a.now();
  assert.deepEqual([detached.cause, missing.cause], ["detached", "no-remote"]);
});

test("an editor opening after staging still owns its save after the round", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), b = await s.add("B");
  let editor: Awaited<ReturnType<typeof fs.open>> | undefined, armed = false;
  const a = await s.add("A", { async passed(step) {
    if (armed && step === "written") editor = await fs.open(join(a.root, "Plan.md"), "r+");
  } });
  await Promise.all([a.now(), b.now()]);
  await b.write("Plan.md", "peer");
  await b.now();
  armed = true;
  await a.now();
  assert.ok(editor);
  try { await editor.writeFile("editor words"); } finally { await editor.close(); }
  assert.equal(await a.read("Plan.md"), "editor words");
  assert.equal(a.carrier.place("Plan.md")?.why, "busy");
});

test("a deletion restores a competing save to its own name", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A"), b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  await b.remove("Plan.md");
  await b.now();
  const rename = fs.rename;
  try {
    fs.rename = async (from, to) => {
      if (from === join(a.root, "Plan.md")) await writeFile(from, "saved");
      return rename(from, to);
    };
    syncBuiltinESMExports();
    await a.now();
  } finally { fs.rename = rename; syncBuiltinESMExports(); }
  assert.equal(await a.read("Plan.md"), "saved");
  assert.equal(a.carrier.place("Plan.md")?.why, "uncertain");
  assert.equal(await s.there("Plan.md"), null);
});

for (const boundary of ["landed", "brought"] as const) test("a displaced save at " + boundary + " stays visible until a choice, even if the file matches the server", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), b = await s.add("B");
  let editor: Awaited<ReturnType<typeof fs.open>> | undefined, armed = false;
  const a = await s.add("A", { async passed(step) {
    if (!armed || step !== boundary) return;
    const stage = join(a.root, ".git/.orbit-landing");
    const [id] = await readdir(stage);
    editor = await fs.open(join(stage, id!, "prior"), "r+");
    if (boundary === "landed") await editor.writeFile("late save");
  } });
  await Promise.all([a.now(), b.now()]);
  await b.write("Plan.md", "peer");
  await b.now();
  armed = true;
  await a.now();
  assert.ok(editor);
  try { if (boundary === "brought") await editor.writeFile("late save"); } finally { await editor.close(); }
  const kept = (await readdir(a.root)).find(name => name.includes("Orbit kept"));
  assert.equal(kept && await a.read(kept), "late save");
  assert.equal(a.carrier.place("Plan.md")?.why, "uncertain");
  await a.stop();
  const again = await s.open("A");
  await again.now();
  assert.equal(again.carrier.place("Plan.md")?.why, "uncertain");
  const question = again.carrier.choices("Plan.md")!;
  assert.ok(await again.carrier.choose("Plan.md", question.version, "take", t.signal));
  await again.now();
  assert.equal(again.carrier.place("Plan.md")?.at, "elsewhere");
  assert.equal(await s.there(kept!), null);
});

test("unstaging lets a clean checkout catch up without losing the person's changes", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A"), b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  await a.write("mine.txt", "staged");
  await a.git("add", "mine.txt");
  await a.write("mine.txt", "newer");
  await b.write("Plan.md", "peer");
  await b.now();
  await a.now();
  assert.equal(await a.git("show", ":mine.txt"), "staged");
  await a.git("reset");
  await a.now();
  assert.equal(await a.git("rev-parse", "HEAD"), await s.at(s.server, "rev-parse", "main"));
  assert.equal(await a.read("mine.txt"), "newer");
  assert.equal(await a.git("status", "--short"), "");
});

test("an interrupted index install follows a later peer commit on restart", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A"), b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  const from = await a.git("rev-parse", "HEAD");
  await b.write("Plan.md", "peer one");
  await b.now();
  const rename = fs.rename;
  const index = join(a.root, ".git/index");
  try {
    fs.rename = async (source, dest) => {
      await rename(source, dest);
      if (dest === index) throw new Error("interrupted before branch update");
    };
    syncBuiltinESMExports();
    await a.now();
  } finally { fs.rename = rename; syncBuiltinESMExports(); }
  await a.stop();
  assert.equal(await a.git("rev-parse", "HEAD"), from);
  assert.equal(await a.git("show", ":Plan.md"), "peer one");
  await b.write("later.txt", "peer two");
  await b.now();
  const again = await s.open("A");
  await again.now();
  assert.equal(await again.git("rev-parse", "HEAD"), await b.git("rev-parse", "HEAD"));
  assert.equal(await again.git("status", "--short"), "");
});

test("a volume without hard links and a full disk never masquerade as another owner", { tags: ["sync.second-window-lock"] }, async t => {
  const s = await shared(t);
  await s.folder("A");
  const link = fs.link;
  const causes = [];
  try {
    for (const code of ["ENOTSUP", "EXDEV", "ENOSPC"]) {
      fs.link = async () => { throw Object.assign(new Error(code), { code }); };
      syncBuiltinESMExports();
      const a = await s.open("A");
      const state = await a.now();
      causes.push(state.cause);
      await a.stop();
    }
  } finally { fs.link = link; syncBuiltinESMExports(); }
  assert.deepEqual(causes, ["volume", "volume", "no-space"]);
});

test("stopping a lock claim preserves cancellation", { tags: ["sync.second-window-lock"] }, async t => {
  const s = await shared(t), a = await s.folder("A");
  const signal = AbortSignal.abort();
  await assert.rejects(takeLock(join(a.root, ".git"), clock(), signal), { name: "AbortError" });
});
