import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createLanding } = require("../src/landing.js");
const { createGit } = require("../src/git.js");

const turns = async (count = 40) => { for (let turn = 0; turn < count; turn++) await new Promise(resolve => setImmediate(resolve)); };

function testClock() {
  const timers = new Map();
  let now = 0, serial = 0;
  return {
    now: () => now,
    setTimeout: (run, ms) => { timers.set(++serial, { at: now + ms, run }); return serial; },
    clearTimeout: id => { timers.delete(id); },
    pending: () => timers.size,
    async pass(ms) {
      now += ms;
      for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.run(); }
      await turns();
    },
  };
}

function obsidianWith(files = {}, { queues = true } = {}) {
  const disk = new Map(Object.entries(files)), index = new Map(disk), order = [], logged = [], clock = testClock();
  let giveUp = null;
  const adapter = {
    promise: Promise.resolve(),
    queue(work) {
      const run = () => Promise.race([new Promise((_, reject) => { giveUp = () => reject(new Error("File system operation timed out.")); }), work()]);
      return (this.promise = this.promise.then(run, run));
    },
    process(path, change) {
      return this.queue(async () => {
        const before = disk.get(path);
        await turns(3);
        const after = change(before);
        if (after === before) return before;
        await turns(3);
        disk.set(path, after);
        await this.reconcileInternalFile(path);
        return after;
      });
    },
    write(path, text) { return this.queue(async () => { disk.set(path, text); await this.reconcileInternalFile(path); }); },
    async reconcileInternalFile(path) { if (disk.has(path)) index.set(path, disk.get(path)); else index.delete(path); },
  };
  const fileManager = {
    updateQueue: { promise: Promise.resolve(), queue(work) { return (this.promise = this.promise.then(work, work)); } },
    rename(name, { links = async () => {} } = {}) {
      return this.updateQueue.queue(async () => {
        order.push(`${name}: links recorded from ${[...index.values()].join("|")}`);
        await links();
        order.push(`${name}: done`);
      });
    },
  };
  if (!queues) { delete adapter.queue; delete fileManager.updateQueue; }
  const app = { vault: { adapter }, fileManager };
  const log = level => (event, data) => logged.push([level, event, data]);
  return {
    app, adapter, fileManager, disk, index, order, logged, clock, giveUp: () => giveUp(),
    landing: createLanding(app, { logger: { warn: log("warn"), info: log("info") }, clock }),
    pull: changes => async () => { order.push("git: begins"); for (const [path, text] of Object.entries(changes)) { await turns(2); disk.set(path, text); } order.push("git: ends"); return "merged"; },
  };
}
const gate = () => { let open; const passed = new Promise(resolve => { open = resolve; }); return { open, passed }; };

describe("Git commands that change files take their turn in Obsidian's file queue", () => {
  it("a task edited while a pull lands keeps the text the pull brought, whichever comes first", async () => {
    for (const first of ["edit", "pull"]) {
      const h = obsidianWith({ "a.md": "- [ ] Task\nFirst draft\n" });
      const edit = () => h.adapter.process("a.md", text => text.replace("[ ]", "[x]"));
      const pull = () => h.landing.write(h.pull({ "b.md": "new\n", ...(first === "pull" ? { "a.md": "- [ ] Task\nApproved\n" } : {}) }));
      const running = first === "edit" ? [edit(), pull()] : [pull(), edit()];
      await Promise.all(running);
      assert.equal(h.disk.get("a.md"), first === "edit" ? "- [x] Task\nFirst draft\n" : "- [x] Task\nApproved\n", first);
      assert.equal(h.disk.get("b.md"), "new\n");
    }
  });

  it("nothing of Obsidian's runs between two files of one pull", async () => {
    const h = obsidianWith({ "a.md": "old a", "b.md": "old b" }), seen = [];
    const pull = h.landing.write(h.pull({ "a.md": "new a", "b.md": "new b" }));
    const read = h.adapter.queue(async () => { seen.push(h.disk.get("a.md"), h.disk.get("b.md")); });
    await Promise.all([pull, read]);
    assert.deepEqual(seen, ["new a", "new b"]);
  });

  it("answers with Git's own result, also when Obsidian gives the wait up after a minute, and passes Git's error on", async () => {
    const h = obsidianWith(), end = gate();
    const slow = h.landing.write(async () => { await end.passed; return "merged"; });
    await turns();
    h.giveUp();
    const next = h.adapter.queue(async () => "Obsidian goes on");
    assert.equal(await next, "Obsidian goes on");
    end.open();
    assert.equal(await slow, "merged");
    assert.deepEqual(h.logged.map(entry => entry[1]), ["sync.file-queue-given-up"]);

    const failure = Object.assign(new Error("would be overwritten by merge"), { code: 1 });
    await assert.rejects(h.landing.write(async () => { throw failure; }), error => error === failure);
    assert.equal(await h.landing.write(async () => "again"), "again", "a failed command leaves the queue free");
  });

  it("what Obsidian has not saved yet of its settings is on the disk before a turn begins, and no turn waits when nothing is to be saved", async () => {
    const h = obsidianWith({ "app.json": "old", "core.json": "old", "list.json": "old" }), saver = (path, text) => {
      let due = true;
      return { requestSaveConfig: { run: () => { if (!due) return undefined; due = false; return turns(2).then(() => h.adapter.write(path, text)); } } };
    };
    Object.assign(h.app.vault, saver("app.json", "a setting changed just now"));
    Object.assign(h.app, { internalPlugins: saver("core.json", "a core plugin just turned on"), plugins: saver("list.json", "the list read at the start") });
    const seen = [], look = async () => { seen.push(Object.fromEntries(h.disk)); };
    await h.landing.write(look);
    await h.landing.write(h.pull({ "list.json": "the team's new list" }));
    const next = h.landing.write(look);
    void h.adapter.write("app.json", "asked for later");
    await next;
    assert.deepEqual(seen, [
      { "app.json": "a setting changed just now", "core.json": "a core plugin just turned on", "list.json": "the list read at the start" },
      { "app.json": "a setting changed just now", "core.json": "a core plugin just turned on", "list.json": "the team's new list" },
    ]);
  });

  it("a turn comes also when Obsidian cannot save its settings", async () => {
    const h = obsidianWith({ "a.md": "old" });
    h.app.plugins = { requestSaveConfig: { run: () => Promise.reject(new Error("disk full")) } };
    assert.equal(await h.landing.write(h.pull({ "a.md": "new" })), "merged");
    assert.equal(h.disk.get("a.md"), "new");
  });

  it("runs Git at once when Obsidian has no such queues any more, and reports that once", async () => {
    const h = obsidianWith({}, { queues: false });
    assert.equal(await h.landing.write(async () => "merged"), "merged");
    assert.equal(await h.landing.write(async () => "merged"), "merged");
    await (await h.landing.holdRenames())(["a.md"]);
    await (await h.landing.holdRenames())(["a.md"]);
    assert.deepEqual(h.logged.map(entry => entry[1]), ["sync.file-queue-missing", "sync.rename-queue-missing"]);
  });
});

describe("Orbit Sync's Git commands and the file queue", () => {
  function gitWith(land) {
    const order = [];
    const execFile = (binary, args, options, done) => {
      order.push(args[args.indexOf("--literal-pathspecs") + 1]);
      setImmediate(() => done(null, Buffer.alloc(0), Buffer.alloc(0)));
      return { stdin: { on() {}, end() {} } };
    };
    return { order, git: createGit({ execFile, cwd: "/vault", ...(land ? { land: land(order) } : {}) }) };
  }
  const turn = order => async work => { order.push("turn begins"); try { return await work(); } finally { order.push("turn ends"); } };

  it("merge and checkout change files and wait for a turn; every other command runs beside the queue", async () => {
    const { order, git } = gitWith(turn);
    await git.run(["status"]);
    await git.run(["merge", "--ff-only", "abc"]);
    await git.chunked(["checkout", "HEAD"], ["a.md"]);
    await git.run(["commit-tree", "abc"]);
    assert.deepEqual(order, ["status", "turn begins", "merge", "turn ends", "turn begins", "checkout", "turn ends", "commit-tree"]);
  });

  it("a check and the command that relies on it share one turn, and the command inside does not wait for itself", async () => {
    const { order, git } = gitWith(turn);
    await git.land(async () => { order.push("check"); await git.chunked(["checkout", "HEAD"], ["a.md"], { queued: true }); });
    assert.deepEqual(order, ["turn begins", "check", "checkout", "turn ends"]);
  });

  it("without a file queue the same calls run at once", async () => {
    const { order, git } = gitWith(null);
    await git.run(["merge", "abc"]);
    assert.equal(await git.land(async () => { await git.run(["checkout", "HEAD", "--", "a.md"], { queued: true }); return "done"; }), "done");
    assert.deepEqual(order, ["merge", "checkout"]);
  });
});

describe("a pull and a rename with its link updates wait for each other", () => {
  it("a rename that has begun writes its links before the pull starts", async () => {
    const h = obsidianWith({ "a.md": "old" }), writing = gate();
    const rename = h.fileManager.rename("rename", { links: () => writing.passed });
    await turns();
    const pull = (async () => { const release = await h.landing.holdRenames(); await h.landing.write(h.pull({ "a.md": "new" })); await release(["a.md"]); })();
    await turns();
    assert.deepEqual(h.order, ["rename: links recorded from old"]);
    writing.open();
    await Promise.all([rename, pull]);
    assert.deepEqual(h.order, ["rename: links recorded from old", "rename: done", "git: begins", "git: ends"]);
  });

  it("a rename begun during a pull starts when Obsidian's index shows every pulled, moved and deleted file", async () => {
    const h = obsidianWith({ "a.md": "old", "Docs/plan.md": "plan" });
    const release = await h.landing.holdRenames();
    const rename = h.fileManager.rename("rename");
    await h.landing.write(h.pull({ "a.md": "new", "Docs/2026/plan.md": "plan" }));
    h.disk.delete("Docs/plan.md");
    await turns();
    assert.deepEqual(h.order, ["git: begins", "git: ends"], "Obsidian has not heard of the pulled files yet");
    await release(["a.md", "Docs/2026/plan.md", "Docs/plan.md", ".obsidian/app.json"]);
    await rename;
    assert.equal(h.order[2], "rename: links recorded from new|plan");
    assert.deepEqual([...h.index.keys()], ["a.md", "Docs/2026/plan.md"]);
    assert.equal(h.clock.pending(), 0);
  });

  it("a rename that waits for an answer of the member holds up one pull for ten seconds at most and the next ones not at all, and the turn that comes later holds nobody", async () => {
    const h = obsidianWith({ "a.md": "old" }), answer = gate();
    const rename = h.fileManager.rename("rename", { links: () => answer.passed });
    let release = null;
    void h.landing.holdRenames().then(given => { release = given; });
    await turns();
    await h.clock.pass(9000);
    assert.equal(release, null);
    await h.clock.pass(1000);
    assert.equal(typeof release, "function");
    await release(["a.md"]);
    await (await h.landing.holdRenames())(["a.md"]);
    assert.equal(h.clock.pending(), 0, "while the question stands, a pull does not wait again");
    answer.open();
    await rename;
    await h.fileManager.rename("next");
    assert.deepEqual(h.order.at(-1), "next: done");

    release = await h.landing.holdRenames();
    void h.fileManager.rename("later");
    await turns();
    assert.deepEqual(h.order.at(-1), "next: done", "once the queue moves again, renames wait for pulls again");
    await release([]);
    assert.equal(h.clock.pending(), 0);
  });

  it("a pull that never ends gives renames free after 30 seconds, and an unload does at once", async () => {
    for (const end of ["limit", "unload"]) {
      const h = obsidianWith({ "a.md": "old" });
      await h.landing.holdRenames();
      const rename = h.fileManager.rename("rename");
      await h.clock.pass(29000);
      assert.deepEqual(h.order, []);
      if (end === "limit") await h.clock.pass(1000); else h.landing.dispose();
      await rename;
      assert.deepEqual(h.order.at(-1), "rename: done", end);
      assert.equal(h.clock.pending(), 0, end);
    }
  });
});
