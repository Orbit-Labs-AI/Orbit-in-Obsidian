import assert from "node:assert/strict";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { GitCarrier } from "../../../../src/platform/desktop/git-carrier/index.ts";
import { simpleGuard } from "./simple-guard.ts";
import { clock, shared, type Side } from "./two.ts";

const line = (n: number) => `Orbit-Ob/log/device-a/abcdefghijkl-${n}-${n}.${"0".repeat(20)}.jsonl`;
const sum = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 20);

test("both write at once, and each has what the other wrote", { tags: ["sync.delivery-status"] }, async t => {
  const { add } = await shared(t);
  const [ann, ben] = await Promise.all([add("Ann"), add("Ben")]);
  await Promise.all([ann.now(), ben.now()]);
  await ann.write(line(1), "from Ann\n");
  await ben.write(line(2).replace("device-a", "device-b"), "from Ben\n");
  await ann.write("Ann.md", "a page\n");
  await Promise.all([ann.now(), ben.now()]);
  await Promise.all([ann.now(), ben.now()]);
  await ann.now();
  assert.equal(await ben.read(line(1)), "from Ann\n");
  assert.equal(await ann.read(line(2).replace("device-a", "device-b")), "from Ben\n");
  assert.equal(await ben.read("Ann.md"), "a page\n");
  assert.ok(ben.brought.includes(line(1)));
  assert.deepEqual([ann.carrier.state.phase, ann.carrier.state.says, ann.carrier.state.waiting], ["settled", null, 0]);
  assert.deepEqual(ann.carrier.place("Ann.md"), { at: "elsewhere", why: null });
  assert.equal(ann.carrier.place("Nowhere.md"), null);
});

test("a file has arrived only when the server took the commit that holds exactly it", { tags: ["sync.delivery-status"] }, async t => {
  const { add, server } = await shared(t);
  const ann = await add("Ann"), text = "one act\n", piece = { path: line(1), bytes: 8, sum: sum(text) };
  await ann.now();
  await ann.write(line(1), text);
  assert.equal(ann.carrier.state.phase, "settled");
  ann.carrier.touched(line(1));
  assert.deepEqual([ann.carrier.state.phase, ann.carrier.state.waiting, ann.states.at(-1)!.waiting], ["working", 1, 1]);
  assert.equal(ann.carrier.arrived(piece), "not-yet");
  assert.deepEqual(ann.carrier.place(line(1)), { at: "here", why: null });
  await ann.now();
  assert.equal(ann.carrier.arrived(piece), "yes");
  assert.equal(ann.carrier.arrived({ ...piece, sum: sum("other") }), "not-yet");
  assert.equal(await ann.git("--git-dir", server, "show", "main:" + line(1)), text.trim());
});

test("a page that only one side changed is replaced, and a deletion comes and goes", async t => {
  const { add } = await shared(t, { "Plan.md": "one\n", "Old.md": "old\n" });
  const [ann, ben] = await Promise.all([add("Ann"), add("Ben")]);
  await Promise.all([ann.now(), ben.now()]);
  await ann.write("Plan.md", "two\n");
  await ann.remove("Old.md");
  await ann.now();
  await ben.now();
  assert.equal(await ben.read("Plan.md"), "two\n");
  assert.equal(await ben.read("Old.md"), null);
  assert.deepEqual(ben.brought, ["-Old.md", "Plan.md"]);
});

test("when both changed a page both versions are kept, and the one here stays", { tags: ["sync.conflict-records"] }, async t => {
  const { add, server } = await shared(t);
  const [ann, ben] = await Promise.all([add("Ann"), add("Ben")]);
  await Promise.all([ann.now(), ben.now()]);
  await ann.write("Plan.md", "Ann's\n");
  await ben.write("Plan.md", "Ben's\n");
  await ann.now();
  await ben.now();
  await ben.now();
  assert.equal(await ben.read("Plan.md"), "Ben's\n");
  assert.equal(await ben.git("--git-dir", server, "show", "main:Plan.md"), "Ann's");
  assert.deepEqual(ben.clashes, [{ path: "Plan.md", base: "one\n", ours: "Ben's\n", theirs: "Ann's\n" }]);
  assert.deepEqual(ben.carrier.place("Plan.md"), { at: "held-back", why: "clash" });
  await ben.write("Plan.md", "Ben's new text\n");
  await ben.now();
  assert.deepEqual(ben.clashes.map(row => row.ours), ["Ben's\n", "Ben's new text\n"]);
  await ben.stop();
});

test("whoever goes on writing keeps a page that the other deleted", async t => {
  const { add } = await shared(t);
  const [ann, ben] = await Promise.all([add("Ann"), add("Ben")]);
  await Promise.all([ann.now(), ben.now()]);
  await ann.remove("Plan.md");
  await ben.write("Plan.md", "more\n");
  await ann.now();
  await ben.now();
  await ann.now();
  assert.equal(await ann.read("Plan.md"), "more\n");
  assert.equal(await ben.read("Plan.md"), "more\n");
});

test("an open page waits and says so, and comes in when it is closed", { tags: ["sync.open-canvas-merge"] }, async t => {
  const { add } = await shared(t);
  let open = true;
  const ann = await add("Ann"), ben = await add("Ben", { waits: path => open && path === "Plan.md" ? "open" : null });
  await Promise.all([ann.now(), ben.now()]);
  await ann.write("Plan.md", "two\n");
  await ann.now();
  await ben.now();
  assert.equal(await ben.read("Plan.md"), "one\n");
  assert.deepEqual(ben.carrier.place("Plan.md"), { at: "held-back", why: "open" });
  assert.equal(await ben.git("show", "HEAD:Plan.md"), "one");
  assert.equal(await ben.git("show", ":Plan.md"), "one");
  open = false;
  await ben.now();
  assert.equal(await ben.read("Plan.md"), "two\n");
  assert.equal(await ben.git("show", "HEAD:Plan.md"), "two");
});

test("the host moves an incoming note before the other texts and installs through the staged writer", async t => {
  const { add } = await shared(t), order: string[] = [];
  const ann = await add("Ann"), ben: Side = await add("Ben", {
    async carriedMoves(pairs, verify) {
      await verify();
      const moved = new Map<string, null>();
      for (const { from, to } of pairs) {
        order.push(from + ":" + to);
        await rename(join(ben.root, from), join(ben.root, to));
        moved.set(from, null);
      }
      return moved;
    },
    async note(path, _seen, _bytes, install) {
      order.push(path);
      await install();
      return true;
    },
  });
  await Promise.all([ann.now(), ben.now()]);
  await ann.write("Next.md", "one\n");
  await ann.remove("Plan.md");
  await ann.write("New.canvas", "{}");
  await ann.now();
  await ben.now();
  assert.deepEqual(order, ["Plan.md:Next.md", "New.canvas"]);
  assert.deepEqual([await ben.read("Plan.md"), await ben.read("Next.md"), await ben.read("New.canvas")], [null, "one\n", "{}"]);
});

test("a note goes only through the door of the host, and waits when the door says no", async t => {
  const { add } = await shared(t), asked: [string, boolean, string | null][] = [];
  let yes = false;
  const ann = await add("Ann"), ben: Side = await add("Ben", { async note(path, seen, bytes) {
    asked.push([path, seen !== null, bytes && Buffer.from(bytes).toString()]);
    if (yes) await (bytes ? ben.write(path, bytes) : ben.remove(path));
    return yes;
  } });
  await Promise.all([ann.now(), ben.now()]);
  await ann.write("Plan.md", "\ufefftwo\n");
  await ann.write("New.canvas", "{}");
  await ann.write("Picture.png", "bytes");
  await ann.now();
  await ben.now();
  assert.deepEqual([await ben.read("Plan.md"), await ben.read("New.canvas"), await ben.read("Picture.png")], ["one\n", null, "bytes"]);
  assert.deepEqual(ben.carrier.place("Plan.md"), { at: "held-back", why: "open" });
  yes = true;
  await ben.now();
  assert.deepEqual([await ben.read("Plan.md"), await ben.read("New.canvas")], ["\ufefftwo\n", "{}"]);
  assert.deepEqual(asked.slice(-2), [["New.canvas", false, "{}"], ["Plan.md", true, "\ufefftwo\n"]]);
  assert.equal(ben.carrier.state.says, null);
});

test("private folders, hidden and ignored files and the old records never go out", { tags: ["sync.skipped-files"] }, async t => {
  const { add, server } = await shared(t, { "Plan.md": "one\n", ".gitignore": "*.tmp\n", "Collaboration/a.json": "{}\n" });
  const ann = await add("Ann");
  await ann.now();
  for (const path of ["Orbit-Ob/private/secret.json", "私有/日记.md", "Work/Private/x.md", ".obsidian/app.json", "x.tmp", "Collaboration/b.json", "Fine.md"]) await ann.write(path, "words\n");
  await ann.write("Collaboration/a.json", "changed\n");
  await ann.now();
  const names = (await ann.git("-c", "core.quotePath=false", "--git-dir", server, "ls-tree", "-r", "--name-only", "main")).split("\n");
  assert.deepEqual(names, [".gitignore", "Collaboration/a.json", "Fine.md", "Plan.md"]);
  assert.equal(await ann.git("--git-dir", server, "show", "main:Collaboration/a.json"), "{}");
  assert.deepEqual(["Orbit-Ob/private/secret.json", "x.tmp", "Collaboration/b.json"].map(path => ann.carrier.place(path)?.why), ["private", "excluded", "excluded"]);
});

test("a private file present while Git starts stays on this device even when carries answers yes", { tags: ["sync.skipped-files"] }, async t => {
  const { folder, at, server } = await shared(t);
  const { root, device } = await folder("Ann");
  const carrier = new GitCarrier({ root, configDir: ".obsidian", deviceDir: async () => device, clock: clock() });
  const stop = new AbortController();
  const ended = carrier.start({ brought() {}, proven() {}, state() {} }, stop.signal);
  const path = "Orbit-Ob/private/log/device-a/abcdefghijkl-1-1." + "0".repeat(20) + ".jsonl";
  const other = "Orbit-Ob/private/files/" + "a".repeat(64) + ".bin";
  for (const [file, words] of [[path, "private log\n"], [other, "private bytes\n"]] as const) {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), words);
  }
  assert.equal(carrier.kind, "folder");
  assert.deepEqual(carrier.carries(path, 12), { yes: true });
  carrier.touched(path);
  carrier.nudge();
  carrier.use(true, simpleGuard);
  assert.equal(carrier.kind, "git");
  await carrier.now(AbortSignal.timeout(15_000));
  const names = (await at(root, "-c", "core.quotePath=false", "--git-dir", server, "ls-tree", "-r", "--name-only", "main")).split("\n");
  assert.deepEqual(names, ["Plan.md"]);
  const history = await at(root, "--git-dir", server, "log", "--all", "--name-only", "--format=");
  assert.equal(history.includes("Orbit-Ob/private"), false);
  assert.deepEqual(carrier.place(path), { at: "held-back", why: "private" });
  stop.abort();
  await ended;
});

test("nothing starts beside the old Orbit Sync, without somebody who says what may leave, or past the repository's own checks", { tags: ["sync.second-window-lock"] }, async t => {
  const { add, open } = await shared(t);
  const team = await add("Team", { guard: null });
  assert.match((await team.now()).says!.en, /what may leave this device/);
  assert.equal(team.carrier.state.cause, "unguarded");
  team.carrier.use(false, null);
  assert.equal(team.carrier.state.cause, "off");
  team.carrier.use(true, null);
  assert.equal(team.carrier.state.cause, "unguarded");
  const old = await add("Old");
  await old.now();
  await old.stop();
  await old.write(".obsidian/community-plugins.json", '["orbit-sync"]');
  const beside = await open("Old");
  await beside.write("Plan.md", "two\n");
  assert.match((await beside.now()).says!.en, /old Orbit Sync/);
  const hooked = await add("Hooked");
  await hooked.now();
  await hooked.stop();
  await writeFile(join(hooked.root, ".git/hooks/pre-push"), "#!/bin/sh\nexit 1\n");
  assert.match((await (await open("Hooked")).now()).says!.en, /own checks/);
});

test("Git carries unchanged bytes under text=auto eol=lf, but not a real conversion", { tags: ["sync.skipped-files"] }, async t => {
  const { add, there } = await shared(t, { ".gitattributes": "* text=auto eol=lf\n*.filter filter=driver\n*.raw -text\n" });
  const ann = await add("Ann"), ben = await add("Ben");
  await Promise.all([ann.now(), ben.now()]);
  for (const [path, data] of [["Plan.md", "page\n"], [line(1), "record\n"], ["a.bin", "\0\r\n"], ["a.raw", "as-is\r\n"], ["other.md", "CRLF\r\n"], ["a.filter", "filtered\n"]])
    await ann.write(path!, data!);
  await ann.now();
  await ben.now();
  assert.deepEqual([...ann.carrier.held()].sort(), [["a.filter", "type-off"], ["other.md", "type-off"]]);
  assert.equal(await there("other.md"), null);
  assert.equal(await there("a.filter"), null);
  await ann.write(".gitattributes", "* -text\n");
  await ann.now();
  assert.equal(await there("other.md"), null, "the fetched attributes alone would normalize these bytes");
  for (const path of ["Plan.md", line(1), "a.bin", "a.raw"]) assert.equal(await ben.read(path), await ann.read(path), path);
});

test("after takeover changes to the old Collaboration folder stay untouched on each device", { tags: ["sync.skipped-files"] }, async t => {
  const original = "Collaboration/first.json", extra = "Collaboration/late.json";
  const s = await shared(t, { [original]: "original", "Plan.md": "plan" }), a = await s.add("A");
  await a.now();
  await writeFile(join(s.seed, original), "late edit");
  await writeFile(join(s.seed, extra), "late file");
  await writeFile(join(s.seed, "Plan.md"), "new plan");
  await s.at(s.seed, "add", "-A");
  await s.at(s.seed, "commit", "-qm", "late peer");
  await s.at(s.seed, "push", "-q", "origin", "main");
  await a.now();
  assert.deepEqual(await Promise.all([original, extra, "Plan.md"].map(a.read)), ["original", null, "new plan"]);
  assert.equal(await a.git("rev-parse", "HEAD"), await s.at(s.seed, "rev-parse", "HEAD"));
  assert.deepEqual([...a.carrier.held()], []);
  await a.write(original, "local");
  await a.write("New.md", "new file");
  await a.now();
  assert.deepEqual(await Promise.all([original, "New.md"].map(s.there)), ["late edit", "new file"]);
});
