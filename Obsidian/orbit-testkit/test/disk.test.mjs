import { describe, it } from "node:test";
import assert from "node:assert/strict";
import nodeFs from "node:fs";
import nodePath from "node:path";
import { setTimeout as realDelay } from "node:timers/promises";

import loader from "../loader.cjs";
import { createClock } from "../clock.mjs";
import { createFolderDisk, createMemoryDisk } from "../disk.mjs";
import { createRandom } from "../random.mjs";

const pendingAfter = async (promise, ms = 10) => {
  const waiting = Symbol("waiting");
  return (await Promise.race([promise.then(() => "settled", () => "settled"), realDelay(ms, waiting)])) === waiting;
};

const NAMES = Object.freeze(["a", "A", "b", "d", "D", "\u00e9.md", "e\u0301.md", "link", "中", "ß", "SS", "İ", "i"]);
const TWO_PATHS = new Set(["rename", "link", "copyFile"]);
const COMMANDS = Object.freeze([
  [6, random => ["writeFile", somePath(random), String(random.int(0, 99))]],
  [2, random => ["writeFile", somePath(random), "x", { flag: "wx" }]],
  [2, random => ["appendFile", somePath(random), "+"]],
  [4, random => ["mkdir", somePath(random)]],
  [3, random => ["mkdir", somePath(random), { recursive: true }]],
  [5, random => ["rename", somePath(random), somePath(random)]],
  [4, random => ["link", somePath(random), somePath(random)]],
  [3, random => ["unlink", somePath(random)]],
  [2, random => ["rmdir", somePath(random)]],
  [2, random => ["rm", somePath(random)]],
  [1, random => ["rm", somePath(random), { recursive: true, force: true }]],
  [3, random => ["readFile", somePath(random), "utf8"]],
  [3, random => ["readdir", somePath(random)]],
  [2, random => ["stat", somePath(random)]],
  [2, random => ["lstat", somePath(random)]],
  [2, random => ["copyFile", somePath(random), somePath(random)]],
  [1, random => ["copyFile", somePath(random), somePath(random), nodeFs.constants.COPYFILE_EXCL]],
  [2, random => ["symlink", "../".repeat(random.int(0, 1)) + random.pick(NAMES), somePath(random)]],
  [1, random => ["readlink", somePath(random)]],
  [2, random => ["realpath", somePath(random)]],
  [1, random => ["access", somePath(random)]],
  [1, random => ["truncate", somePath(random), 1]],
]);

function somePath(random) {
  return Array.from({ length: random.int(1, 3) }, () => random.pick(NAMES)).join("/");
}

async function outcomeOf(disk, [op, first, ...rest]) {
  const args = op === "symlink" ? [first, disk.at(rest[0])] : TWO_PATHS.has(op) ? [disk.at(first), disk.at(rest[0]), ...rest.slice(1)] : [disk.at(first), ...rest];
  try {
    const value = await disk.fs.promises[op](...args);
    if (op === "stat" || op === "lstat") return value.isDirectory() ? "folder" : value.isFile() ? `file of ${value.size}` : "link";
    if (op === "realpath") return disk.nameOf(value).startsWith("/") ? "outside" : disk.nameOf(value);
    if (op === "readdir") return value.sort().join("|");
    return op === "mkdir" && value !== undefined ? disk.nameOf(value) : value ?? "";
  } catch (error) {
    return `${error.code} from ${error.syscall}`;
  }
}

describe("the memory disk is the file system of this computer", () => {
  it("answers random operations as the real disk does: results, error codes, case, composed and decomposed names, links", { skip: process.platform === "win32" }, async t => {
    const probe = createFolderDisk(t, { Probe: "" });
    const ignoresCase = probe.exists("probe");
    for (let seed = 1; seed <= 120; seed += 1) {
      const random = createRandom(seed);
      const real = createFolderDisk(null);
      const memory = createMemoryDisk({}, { platform: process.platform, ignoresCase });
      try {
        for (let step = 0; step < 40; step += 1) {
          const command = random.weighted(COMMANDS)(random);
          assert.equal(await outcomeOf(memory, command), await outcomeOf(real, command), `seed ${seed}, step ${step}: ${JSON.stringify(command)}`);
        }
      } finally {
        real.dispose();
      }
    }
  });

  it("gives a file handle that reads, writes and reports sizes as Node's does", async t => {
    for (const disk of [createMemoryDisk({ "a.md": "0123456789" }), createFolderDisk(t, { "a.md": "0123456789" })]) {
      const handle = await disk.fs.promises.open(disk.at("a.md"), "r");
      const buffer = Buffer.alloc(4);
      assert.equal((await handle.read(buffer, 0, 4, 3)).bytesRead, 4);
      assert.equal(buffer.toString(), "3456");
      assert.equal((await handle.stat()).size, 10);
      assert.equal(disk.openHandles(), 1);
      await handle.close();
      const writer = await disk.fs.promises.open(disk.at("b.md"), "w");
      await writer.writeFile("whole");
      await writer.sync();
      await writer.close();
      assert.equal(disk.text("b.md"), "whole");
      disk.dispose();
    }
  });

  it("offers the promise, callback and synchronous forms of an operation, and existsSync", async () => {
    const disk = createMemoryDisk({ "notes/a.md": "a" });
    const { fs } = disk;
    assert.equal(await fs.promises.readFile(disk.at("notes/a.md"), "utf8"), "a");
    assert.equal(await new Promise((resolve, reject) => fs.readFile(disk.at("notes/a.md"), "utf8", (error, text) => (error ? reject(error) : resolve(text)))), "a");
    assert.equal(fs.readFileSync(disk.at("notes/a.md"), "utf8"), "a");
    assert.deepEqual([fs.existsSync(disk.at("notes")), fs.existsSync(disk.at("missing"))], [true, false]);
    assert.throws(() => fs.readFileSync(disk.at("missing")), { code: "ENOENT", syscall: "open", path: disk.at("missing") });
  });

  it("two writes within one millisecond differ in mtimeMs and are equal once rounded, as Obsidian rounds them", async () => {
    const disk = createMemoryDisk({}, { now: () => 1000 });
    const at = disk.at("a.md");
    await disk.fs.promises.writeFile(at, "one");
    const first = await disk.fs.promises.stat(at);
    await disk.fs.promises.writeFile(at, "two");
    const second = await disk.fs.promises.stat(at);
    assert.notEqual(first.mtimeMs, second.mtimeMs);
    assert.equal(Math.round(first.mtimeMs), Math.round(second.mtimeMs));
  });

  it("says so when a test needs an operation of fs that it lacks, instead of answering undefined", () => {
    const { fs } = createMemoryDisk();
    assert.throws(() => fs.createReadStream("/x"), /does not offer fs\.createReadStream/);
    assert.equal(fs.notInNode, undefined);
    assert.throws(() => fs.readFileSync("notes/a.md"), /needs an absolute path/);
  });

  it("the folder disk refuses to write outside its own temporary folder, also through a link", async t => {
    const disk = createFolderDisk(t);
    const elsewhere = createFolderDisk(t, { "keep.md": "keep" });
    await assert.rejects(disk.fs.promises.writeFile(elsewhere.at("keep.md"), "lost"), /writes only below/);
    disk.outside.symlink(elsewhere.base, "way-out");
    await assert.rejects(disk.fs.promises.writeFile(disk.at("way-out/keep.md"), "lost"), /writes only below/);
    assert.equal(elsewhere.text("keep.md"), "keep");
  });
});

describe("disks of other computers", () => {
  it("on a Mac two spellings of one name are one file, which keeps the first spelling", async () => {
    const disk = createMemoryDisk({ "Notes/Plan.md": "plan" }, { platform: "darwin" });
    assert.equal(disk.text("notes/plan.MD"), "plan");
    await disk.fs.promises.writeFile(disk.at("notes/PLAN.md"), "changed");
    assert.deepEqual(disk.tree(), { "Notes/Plan.md": "changed" });
    disk.outside.write("caf\u00e9.md", "composed");
    assert.equal(disk.text("cafe\u0301.md"), "composed");
    assert.equal(createMemoryDisk({ "Straße.md": "one file" }).text("STRASSE.md"), "one file");
  });

  it("on Linux they are two files", () => {
    const disk = createMemoryDisk({ "Plan.md": "one", "plan.md": "two" }, { platform: "linux" });
    assert.deepEqual(disk.tree(), { "Plan.md": "one", "plan.md": "two" });
  });

  it("on Windows paths use backslashes, both separators open a file, and decomposed names stay apart", async () => {
    const disk = createMemoryDisk({ "notes/a.md": "a" }, { platform: "win32" });
    assert.equal(disk.at("notes/a.md"), "C:\\Users\\member\\Vault\\notes\\a.md");
    assert.equal(await disk.fs.promises.readFile("C:/Users/member/Vault/NOTES/A.md", "utf8"), "a");
    assert.equal(disk.nameOf("C:\\Users\\member\\Vault\\notes\\a.md"), "notes/a.md");
    disk.outside.write("caf\u00e9.md", "composed");
    assert.equal(disk.text("cafe\u0301.md"), null);
  });

  it("Windows refuses names with < > : \" | ? and * (not checked on Windows: Node reports them as missing)", async () => {
    const disk = createMemoryDisk({}, { platform: "win32" });
    await assert.rejects(disk.fs.promises.writeFile(disk.at("what?.md"), ""), { code: "ENOENT" });
  });

  it("on Windows a file that another program holds open can be read and not renamed, replaced or deleted", async () => {
    const disk = createMemoryDisk({ "a.md": "a", "b.md": "b" }, { platform: "win32" });
    const release = disk.outside.lock("a.md");
    assert.equal(await disk.fs.promises.readFile(disk.at("a.md"), "utf8"), "a");
    await assert.rejects(disk.fs.promises.unlink(disk.at("a.md")), { code: "EBUSY" });
    await assert.rejects(disk.fs.promises.rename(disk.at("b.md"), disk.at("a.md")), { code: "EBUSY" });
    release();
    await disk.fs.promises.unlink(disk.at("a.md"));
    assert.equal(disk.exists("a.md"), false);
  });

  it("on Windows such a file can get a second name, none of its names goes, and a folder is removed except for it", async () => {
    const disk = createMemoryDisk({ "old/a.md": "a", "old/b.md": "b", "old/deep/c.md": "c" }, { platform: "win32" }), { promises } = disk.fs;
    const release = disk.outside.lock("old/a.md");
    await promises.link(disk.at("old/a.md"), disk.at("second.md"));
    await assert.rejects(promises.unlink(disk.at("second.md")), { code: "EBUSY" });
    await assert.rejects(promises.rename(disk.at("second.md"), disk.at("third.md")), { code: "EBUSY" });
    await assert.rejects(promises.rm(disk.at("old"), { recursive: true, force: true }), { code: "EBUSY" });
    assert.deepEqual(disk.paths(), ["old/a.md", "second.md"]);
    release();
    await promises.rm(disk.at("old"), { recursive: true, force: true });
    assert.deepEqual(disk.tree(), { "second.md": "a" });
  });

  it("on Windows a file marked read-only can be renamed and deleted but not replaced, as Git for Windows works around it (not checked on Windows)", async () => {
    const disk = createMemoryDisk({ "a.md": "a", "b.md": "b" }, { platform: "win32" }), { promises } = disk.fs;
    await promises.chmod(disk.at("a.md"), 0o444);
    await assert.rejects(promises.rename(disk.at("b.md"), disk.at("a.md")), { code: "EPERM" });
    await promises.rename(disk.at("a.md"), disk.at("c.md"));
    await promises.unlink(disk.at("c.md"));
    assert.deepEqual(disk.tree(), { "b.md": "b" });
    const mac = createMemoryDisk({ "a.md": "a", "b.md": "b" });
    mac.fs.chmodSync(mac.at("a.md"), 0o444);
    await mac.fs.promises.rename(mac.at("b.md"), mac.at("a.md"));
    assert.deepEqual(mac.tree(), { "a.md": "b" });
  });

  it("on Windows only stat({ bigint: true }) tells two files apart by their number (Node's documentation; not checked on Windows)", async () => {
    for (const [platform, sameNumber] of [["win32", true], ["darwin", false]]) {
      const disk = createMemoryDisk({ "a.md": "a", "b.md": "b" }, { platform }), { promises } = disk.fs, stats = options => Promise.all(["a.md", "b.md"].map(name => promises.stat(disk.at(name), options)));
      const [a, b] = await stats(), [exactA, exactB] = await stats({ bigint: true });
      assert.equal(a.ino === b.ino, sameNumber, platform);
      assert.notEqual(exactA.ino, exactB.ino, platform);
      assert.deepEqual([typeof exactA.size, typeof exactA.mtimeNs, exactA.isFile(), Number(exactA.size)], ["bigint", "bigint", true, a.size]);
      await promises.link(disk.at("a.md"), disk.at("second.md"));
      assert.equal((await promises.stat(disk.at("second.md"), { bigint: true })).ino, exactA.ino, platform);
    }
  });

  it("a disk that does not number its files gives every one the number 0", async () => {
    const disk = createMemoryDisk({ "a.md": "a", "b.md": "b" }, { numbersFiles: false }), { promises } = disk.fs;
    assert.deepEqual([(await promises.stat(disk.at("a.md"))).ino, (await promises.stat(disk.at("b.md"), { bigint: true })).ino], [0, 0n]);
  });

  it("gives product modules its own platform, path module and fs", () => {
    const disk = createMemoryDisk({}, { platform: "win32" });
    const sandbox = loader.createSandbox({}, { builtins: disk.builtins(), globals: disk.globals() });
    assert.equal(sandbox.globalThis.process.platform, "win32");
    assert.equal(disk.builtins().path, nodePath.win32);
    assert.equal(process.platform === "win32", false);
  });
});

describe("changes from outside", () => {
  it("writes, replaces, renames and removes files without the program's knowledge, also with CRLF and a byte-order mark", () => {
    const disk = createMemoryDisk({ "a.md": "one\ntwo\n" });
    disk.outside.write("a.md", "one\ntwo\n", { eol: "\r\n", bom: true });
    assert.equal(disk.text("a.md"), "\uFEFFone\r\ntwo\r\n");
    disk.outside.replace("a.md", "three\n");
    disk.outside.rename("a.md", "b.md");
    disk.outside.append("b.md", "four\n");
    assert.deepEqual(disk.tree(), { "b.md": "three\nfour\n" });
    disk.outside.remove("b.md");
    assert.deepEqual(disk.tree(), {});
    assert.deepEqual(disk.log, []);
  });

  it("lets a file change between two operations of the program", async () => {
    const disk = createMemoryDisk({ "a.md": "before" });
    disk.faults.before("writeFile", { path: "a.md" }, () => disk.outside.write("a.md", "from outside"));
    const readThenAppend = async () => {
      const text = await disk.fs.promises.readFile(disk.at("a.md"), "utf8");
      await disk.fs.promises.writeFile(disk.at("a.md"), `${text} + mine`);
    };
    await readThenAppend();
    assert.equal(disk.text("a.md"), "before + mine", "the program overwrote the outside change, and the test can see it");
  });

  it("tells a watcher after the delay of the file system's own events", async () => {
    const clock = createClock();
    const disk = createMemoryDisk({ "notes/a.md": "a" }, { clock });
    const seen = [];
    const watcher = disk.fs.watch(disk.base, { recursive: true }, (event, name) => seen.push([event, name]));
    disk.outside.write("notes/a.md", "b");
    await clock.advance(0);
    assert.deepEqual(seen, []);
    await clock.advance(50);
    assert.deepEqual(seen.at(-1), ["change", "notes/a.md"]);
    watcher.close();
    disk.outside.write("notes/a.md", "c");
    const before = seen.length;
    await clock.advance(50);
    assert.equal(seen.length, before);
  });
});

describe("faults", () => {
  const write = (disk, name, text) => disk.fs.promises.writeFile(disk.at(name), text);

  it("fails the n-th matching operation with the error Node gives, and only that one", async () => {
    const disk = createMemoryDisk();
    disk.faults.fail("writeFile", { path: /^log\//, nth: 2, code: "ENOSPC" });
    disk.outside.mkdir("log");
    await write(disk, "a.md", "not matched");
    await write(disk, "log/1.json", "1");
    await assert.rejects(write(disk, "log/2.json", "2"), { code: "ENOSPC", errno: -28, path: disk.at("log/2.json") });
    await write(disk, "log/3.json", "3");
    assert.deepEqual(disk.paths(), ["a.md", "log/1.json", "log/3.json"]);
  });

  it("tears a write: part of the text is on the disk, the error reaches the program", async () => {
    const disk = createMemoryDisk({ "a.md": "the old text" });
    disk.faults.tear("writeFile", { path: "a.md", keep: 4, code: "EIO" });
    await assert.rejects(write(disk, "a.md", "new text"), { code: "EIO" });
    assert.equal(disk.text("a.md"), "new ");
  });

  it("refuses to tear what the file system does in one step", async () => {
    const disk = createMemoryDisk({ "a.md": "a" });
    disk.faults.tear("rename", {});
    await assert.rejects(disk.fs.promises.rename(disk.at("a.md"), disk.at("b.md")), /happens in one step/);
  });

  it("holds an operation until the test lets it go, while others overtake it", async () => {
    const disk = createMemoryDisk({ "a.md": "a", "b.md": "b" });
    const hold = disk.faults.hold("readFile", { path: "a.md" });
    const slow = disk.fs.promises.readFile(disk.at("a.md"), "utf8");
    assert.equal((await hold.reached).label, "readFile a.md");
    assert.equal(await disk.fs.promises.readFile(disk.at("b.md"), "utf8"), "b");
    disk.outside.write("a.md", "changed meanwhile");
    assert.equal(await pendingAfter(slow), true);
    hold.release();
    assert.equal(await slow, "changed meanwhile");
  });

  it("delays an operation by time on the clock", async () => {
    const clock = createClock();
    const disk = createMemoryDisk({ "a.md": "a" }, { clock });
    disk.faults.delay("readFile", { ms: 800 });
    const before = clock.now();
    assert.equal(await clock.until(disk.fs.promises.readFile(disk.at("a.md"), "utf8")), "a");
    assert.equal(clock.now() - before, 800);
  });

  it("meets synchronous operations too, except that those cannot wait", () => {
    const disk = createMemoryDisk({ "a.md": "a" });
    disk.faults.fail("readFile", { code: "EACCES" });
    assert.throws(() => disk.fs.readFileSync(disk.at("a.md")), { code: "EACCES" });
    disk.faults.hold("stat");
    assert.throws(() => disk.fs.statSync(disk.at("a.md")), /synchronous and cannot wait/);
  });

  it("matches all writes, all reads or one activity, and an unmet fault fails the test that planned it", async () => {
    const disk = createMemoryDisk({ "a.md": "a" });
    disk.faults.fail("writes", { nth: 2, code: "EROFS" });
    await disk.fs.promises.readFile(disk.at("a.md"));
    await write(disk, "b.md", "b");
    await assert.rejects(disk.fs.promises.unlink(disk.at("b.md")), { code: "EROFS" });
    disk.faults.fail("rename", { path: "never.md" });
    assert.throws(() => disk.faults.assertUsed(), /tests nothing[\s\S]*fail rename never\.md/);
  });

  it("works the same on the folder disk", async t => {
    const disk = createFolderDisk(t, { "a.md": "the old text" });
    disk.faults.tear("writeFile", { path: "a.md", keep: 0.5 });
    await assert.rejects(write(disk, "a.md", "new text"), { code: "EIO" });
    assert.equal(disk.text("a.md"), "new ");
    disk.dispose();
    assert.equal(nodeFs.existsSync(disk.base), false);
  });
});

describe("the end of a program", () => {
  it("leaves its operations unanswered, and the next program finds what was written", async () => {
    for (const disk of [createMemoryDisk({ "a.md": "a" }), createFolderDisk(null, { "a.md": "a" })]) {
      const { fs } = disk;
      await fs.promises.writeFile(disk.at("b.md"), "b");
      disk.end();
      assert.equal(await pendingAfter(fs.promises.writeFile(disk.at("c.md"), "c")), true);
      assert.throws(() => fs.readFileSync(disk.at("a.md")), { name: "ProgramEnded" });
      disk.restart();
      assert.deepEqual(disk.tree(), { "a.md": "a", "b.md": "b" });
      assert.equal(await disk.fs.promises.readFile(disk.at("b.md"), "utf8"), "b");
      assert.equal(await pendingAfter(fs.promises.readFile(disk.at("a.md"))), true, "the old program stays silent after the restart");
      disk.dispose();
    }
  });

  it("dispose() reports a file handle and a watcher that a program left open", async () => {
    const disk = createMemoryDisk({ "a.md": "a" });
    const handle = await disk.fs.promises.open(disk.at("a.md"));
    assert.throws(() => disk.dispose(), /file handle was left open/);
    await handle.close();
    const watcher = disk.fs.watch(disk.base, () => {});
    assert.throws(() => disk.dispose(), /watcher was left open/);
    watcher.close();
    disk.dispose();
  });
});

describe("names of operations", () => {
  it("say who did what to which file, with random IDs and temporary names made stable", async () => {
    const disk = createMemoryDisk({}, { owner: "bob" });
    const id = "0c7e1a52-1111-4222-8333-444455556666";
    disk.outside.mkdir("log");
    await disk.fs.promises.writeFile(disk.at(`log/${id}.json.4711.k3j2h1.tmp`), "x");
    await disk.fs.promises.rename(disk.at(`log/${id}.json.4711.k3j2h1.tmp`), disk.at(`log/${id}.json`));
    await disk.fs.promises.readFile(disk.at(`log/${id}.json`));
    await disk.fs.promises.readFile(disk.at(`log/${id}.json`));
    assert.deepEqual(disk.gate.labels(), [
      "bob: writeFile log/<bob1>.json.tmp",
      "bob: rename log/<bob1>.json.tmp -> log/<bob1>.json",
      "bob: readFile log/<bob1>.json",
      "bob: readFile log/<bob1>.json #2",
    ]);
    assert.deepEqual(disk.gate.labels({ writes: true }).length, 2);
  });
});
