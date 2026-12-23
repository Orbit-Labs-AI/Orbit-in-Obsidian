import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const { replaceFile, replaceAtOnce, place, removeEmptyFolders } = createRequire(import.meta.url)("../src/replace-file.js");

const NOTE = "notes/a.md", NEW = "scratch/new/a.md", OLD = "scratch/old/a.md";
const FILES = { [NOTE]: "the old text\n", [NEW]: "the new text\n" };
const NEVER_LINKS = ["ENOTSUP", "EPERM", "EXDEV"];
const SAVED = "saved in between\n", NEWEST = "saved once more\n";

const swap = (disk, { fresh = NEW, expected = FILES[NOTE], missing = true, replace = replaceFile, ...options } = {}) => replace(disk.fs.promises, {
  file: disk.at(NOTE), fresh: fresh && disk.at(fresh), claim: disk.at(OLD),
  holds: async taken => (taken === null ? missing : (await disk.fs.promises.readFile(taken, "utf8")) === expected), ...options,
});
const volumeOf = name => (name.startsWith("scratch/") ? "scratch" : "vault");
const onTwoDisks = disk => disk.faults.before(["link", "rename"], { times: Infinity }, ({ path, to }) => {
  if (volumeOf(path) !== volumeOf(to)) throw Object.assign(new Error("EXDEV: cross-device link not permitted"), { code: "EXDEV" });
});
const onWindows = disk => loader.createSandbox({}, { builtins: disk.builtins(), globals: disk.globals() }).source("orbit-sync/src/replace-file.js").replaceAtOnce;
const atOnce = (disk, options) => swap(disk, { replace: disk.platform === "win32" ? onWindows(disk) : replaceAtOnce, ...options });
const refuseLinks = (disk, code = "ENOTSUP") => { disk.faults.fail("link", { code, times: Infinity }); return disk; };
const everywhere = disk => disk.paths().map(name => disk.text(name));

async function atEveryStep(files, run) {
  for (let step = 1; ; step += 1) {
    const disk = createMemoryDisk(files);
    let reached = "";
    const save = text => disk.faults.before("*", { nth: step }, entry => { reached = entry.label; disk.outside.write(NOTE, text); });
    await run(disk, save, () => reached);
    if (!reached) return step - 1;
  }
}

describe("a file that is replaced", () => {
  it("is the new one afterwards, with the new one's permissions, and leaves nothing behind", async () => {
    const disk = createMemoryDisk(FILES);
    disk.fs.chmodSync(disk.at(NEW), 0o755);
    assert.equal(await swap(disk), true);
    assert.deepEqual(disk.tree(), { [NOTE]: FILES[NEW] });
    assert.equal(disk.fs.statSync(disk.at(NOTE)).mode & 0o777, 0o755);
  });

  it("goes away when there is no new one, and may have been missing before", async () => {
    const disk = createMemoryDisk(FILES);
    assert.equal(await swap(disk, { fresh: null }), true);
    assert.deepEqual(disk.tree("notes"), {});
    assert.equal(await swap(disk, { fresh: null }), true, "it is gone already");
    assert.equal(await swap(disk), true);
    assert.equal(disk.text(NOTE), FILES[NEW]);
  });

  it("stays away when it is missing and the caller does not expect that", async () => {
    const disk = createMemoryDisk({ [NEW]: FILES[NEW] });
    assert.equal(await swap(disk, { missing: false }), false);
    assert.deepEqual(disk.tree(), { [NEW]: FILES[NEW] });
  });

  it("stays as it is, down to the same file, when it holds something else", async () => {
    const disk = createMemoryDisk(FILES), before = disk.fs.statSync(disk.at(NOTE)).ino;
    assert.equal(await swap(disk, { expected: "another text\n" }), false);
    assert.deepEqual(disk.tree(), FILES);
    assert.equal(disk.fs.statSync(disk.at(NOTE)).ino, before);
  });

  for (const fresh of [NEW, null]) {
    it(`never costs a text that another program saves at any moment while it is ${fresh ? "replaced" : "deleted"}`, async () => {
      const steps = await atEveryStep(FILES, async (disk, save, reached) => {
        save("saved in between\n");
        const replaced = await swap(disk, { fresh });
        if (!reached()) return;
        assert.ok(everywhere(disk).includes("saved in between\n"), `saved before ${reached()}`);
        assert.equal(disk.text(NOTE), "saved in between\n", `saved before ${reached()}: the newest text is the one at the path`);
        if (!replaced) assert.ok(fresh === null || disk.text(NEW) === FILES[NEW], "the new text is still at hand for the next try");
      });
      assert.ok(steps >= 4, `the replacement takes several steps: ${steps}`);
    });
  }

  it("leaves nothing of the old one behind when a newer one took its place meanwhile, but keeps a text that nobody expected", async () => {
    for (const [expected, left] of [[FILES[NOTE], [NEW]], ["another text\n", [NEW, OLD]]]) {
      const disk = createMemoryDisk(FILES);
      disk.faults.after("rename", { path: NOTE }, () => disk.outside.write(NOTE, "saved in between\n"));
      assert.equal(await swap(disk, { expected }), false);
      assert.deepEqual([disk.text(NOTE), disk.paths("scratch")], ["saved in between\n", left]);
    }
  });

  it("is the old or the new one, or lies whole beside its place, wherever the program ends", async () => {
    const seen = new Set();
    await everyCrash({
      files: FILES,
      run: ({ disk }) => swap(disk),
      check: ({ disk }) => {
        const [there, beside] = [disk.text(NOTE), disk.text(OLD)];
        seen.add(there === null ? "beside" : there === FILES[NEW] ? "new" : "old");
        assert.ok([FILES[NOTE], FILES[NEW], null].includes(there), `half a file: ${there}`);
        if (there === null) assert.equal(beside, FILES[NOTE]);
      },
    });
    assert.deepEqual([...seen].sort(), ["beside", "new", "old"]);
  });

  for (const op of ["rename", "link"]) {
    it(`stays in its place when the disk refuses to ${op} it, and the reason is reported`, async () => {
      const disk = createMemoryDisk(FILES);
      disk.faults.fail("link", { code: "ENOTSUP", times: 9 });
      disk.faults.fail("rename", { code: "EBUSY", nth: op === "rename" ? 1 : 2 });
      await assert.rejects(swap(disk), { code: "EBUSY" });
      assert.equal(disk.text(NOTE), FILES[NOTE]);
      assert.equal(disk.text(NEW), FILES[NEW]);
    });
  }

  for (const code of NEVER_LINKS) {
    it(`is replaced also on a disk that keeps no second names (${code}), and a text saved meanwhile stays`, async () => {
      const disk = createMemoryDisk(FILES);
      disk.faults.fail("link", { code, times: 9 });
      assert.equal(await swap(disk), true);
      assert.deepEqual(disk.tree(), { [NOTE]: FILES[NEW] });
      disk.outside.write(NEW, "newer\n");
      disk.faults.after("rename", { path: NOTE }, () => disk.outside.write(NOTE, "saved in between\n"));
      assert.equal(await swap(disk, { expected: FILES[NEW] }), false);
      assert.equal(disk.text(NOTE), "saved in between\n");
    });
  }

  it("moves from one disk to another when the scratch folder lies elsewhere, and a text saved meanwhile stays", async () => {
    const disk = createMemoryDisk(FILES);
    onTwoDisks(disk);
    assert.equal(await swap(disk), true);
    assert.deepEqual(disk.tree(), { [NOTE]: FILES[NEW] });
    disk.outside.write(NEW, "newer\n");
    disk.faults.after("copyFile", { nth: 2 }, () => disk.outside.write(NOTE, "saved in between\n"));
    assert.equal(await swap(disk, { expected: FILES[NEW] }), false);
    assert.deepEqual(disk.tree(), { [NOTE]: "saved in between\n", [NEW]: "newer\n" });
  });

  it("is never half a file, also when the program ends while it is copied to another disk", async () => {
    let halves = 0;
    await everyCrash({
      files: FILES,
      run: ({ disk }) => { onTwoDisks(disk); return swap(disk); },
      check: ({ disk }) => {
        const whole = [FILES[NOTE], FILES[NEW], null];
        assert.ok(whole.includes(disk.text(NOTE)), `half a file: ${disk.text(NOTE)}`);
        assert.ok(whole.includes(disk.text(OLD)), `half of the old file: ${disk.text(OLD)}`);
        assert.ok([NOTE, OLD].some(name => disk.text(name) !== null), "one of the two is always there");
        const parts = disk.paths().filter(name => ![NOTE, NEW, OLD].includes(name));
        for (const name of parts) assert.match(name, /\/\.orbit-sync-[0-9a-f-]+\.tmp$/);
        halves += parts.filter(name => !whole.includes(disk.text(name))).length;
      },
    });
    assert.ok(halves > 0, "the copy was cut off as well");
  });

  it("is given back when it cannot be read, so that nobody guesses what it holds", async () => {
    const disk = createMemoryDisk(FILES);
    disk.faults.fail("readFile", { path: OLD, code: "EIO" });
    await assert.rejects(swap(disk), { code: "EIO" });
    assert.deepEqual(disk.tree(), FILES);
  });

  it("is a link or a folder when that is what stood there, and comes back as one", async () => {
    const disk = createMemoryDisk({ [NEW]: FILES[NEW], "notes/": "" });
    disk.outside.symlink("elsewhere.md", NOTE);
    assert.equal(await replaceFile(disk.fs.promises, { file: disk.at(NOTE), fresh: disk.at(NEW), claim: disk.at(OLD), holds: async () => false }), false);
    assert.equal(disk.fs.readlinkSync(disk.at(NOTE)), "elsewhere.md");
    disk.outside.remove(NOTE);
    disk.outside.write(`${NOTE}/inside.md`, "inside\n");
    assert.equal(await replaceFile(disk.fs.promises, { file: disk.at(NOTE), fresh: disk.at(NEW), claim: disk.at(OLD), holds: async () => false }), false);
    assert.equal(disk.text(`${NOTE}/inside.md`), "inside\n");
  });
});

describe("a file that is replaced at once, so that its name is never empty", () => {
  const DISKS = { "a Mac": () => createMemoryDisk(FILES), Windows: () => createMemoryDisk(FILES, { platform: "win32" }), "a disk that gives every file the number 0": () => createMemoryDisk(FILES, { numbersFiles: false }), ...Object.fromEntries([...NEVER_LINKS, "EISDIR", "UNKNOWN", "EMLINK"].map(code => [`a disk that keeps no second names (${code})`, () => refuseLinks(createMemoryDisk(FILES), code)])) };

  for (const [name, open] of Object.entries(DISKS)) {
    it(`is the new one afterwards, with the new one's permissions, and was the old or the new one at every moment (${name})`, async () => {
      const disk = open(), seen = new Set();
      disk.fs.chmodSync(disk.at(NEW), 0o755);
      disk.faults.after("*", { times: Infinity }, () => seen.add(disk.text(NOTE)));
      assert.equal(await atOnce(disk), true);
      assert.deepEqual([...seen], [FILES[NOTE], FILES[NEW]]);
      assert.deepEqual(disk.tree(), { [NOTE]: FILES[NEW] });
      assert.equal(disk.fs.statSync(disk.at(NOTE)).mode & 0o777, 0o755);
    });

    it(`is the old or the new one wherever the program ends (${name})`, async () => {
      const seen = new Set();
      await everyCrash({
        start: () => { const disk = open(); return { disk, restart: () => disk.restart() }; },
        run: ({ disk }) => atOnce(disk),
        check: ({ disk }) => { seen.add(disk.text(NOTE)); assert.ok([FILES[NOTE], FILES[NEW]].includes(disk.text(NOTE)), `it holds ${disk.text(NOTE)}`); },
      });
      assert.deepEqual([...seen].sort(), [FILES[NEW], FILES[NOTE]].sort());
    });

    it(`stays as it is, down to the same file, when it holds something else (${name})`, async () => {
      const disk = open(), before = disk.fs.statSync(disk.at(NOTE)).ino;
      assert.equal(await atOnce(disk, { expected: "another text\n" }), false);
      assert.deepEqual(disk.tree(), FILES);
      assert.equal(disk.fs.statSync(disk.at(NOTE)).ino, before);
    });
  }

  it("takes its place when there is none, unless the caller does not expect that", async () => {
    const disk = createMemoryDisk({ [NEW]: FILES[NEW] });
    assert.equal(await atOnce(disk, { missing: false }), false);
    assert.deepEqual(disk.tree(), { [NEW]: FILES[NEW] });
    assert.equal(await atOnce(disk), true);
    assert.deepEqual(disk.tree(), { [NOTE]: FILES[NEW] });
  });

  it("takes an empty place without taking away what appears there in that moment", async () => {
    const disk = createMemoryDisk({ [NEW]: FILES[NEW] }), moved = [];
    disk.faults.before("*", { path: NOTE, nth: 2 }, () => disk.outside.write(NOTE, SAVED));
    disk.faults.before("rename", { path: NOTE, times: Infinity }, ({ label }) => moved.push(label));
    assert.equal(await atOnce(disk), false);
    assert.deepEqual([disk.tree(), moved], [{ [NOTE]: SAVED, [NEW]: FILES[NEW] }, []]);
  });

  it("never costs a text that another program writes into it at any moment, not even one that comes while it is replaced", async () => {
    const steps = await atEveryStep(FILES, async (disk, save, reached) => {
      save(SAVED);
      const replaced = await atOnce(disk);
      if (!reached()) return;
      assert.equal(disk.text(NOTE), SAVED, `saved before ${reached()}`);
      assert.deepEqual(everywhere(disk).filter(text => text === FILES[NOTE]), [], `saved before ${reached()}: nothing old is left`);
      if (!replaced) assert.notEqual(reached(), "unlink scratch/new/a.md");
    });
    assert.ok(steps >= 9, `the replacement takes several steps: ${steps}`);
  });

  it("keeps the words of a program that opened it before and writes at any moment up to the last look at the old text", async () => {
    const found = [], late = [];
    for (let step = 1; ; step += 1) {
      const disk = createMemoryDisk(FILES), open = await disk.fs.promises.open(disk.at(NOTE), "a");
      let reached = "";
      disk.faults.before(["lstat", "stat", "mkdir", "link", "readFile", "rename", "unlink"], { nth: step }, async entry => { reached = entry.label; await open.write("written late\n"); });
      await atOnce(disk);
      await open.close();
      if (!reached) break;
      assert.ok([`${FILES[NOTE]}written late\n`, FILES[NEW]].includes(disk.text(NOTE)), `written before ${reached}: ${disk.text(NOTE)}`);
      (disk.text(NOTE) === FILES[NEW] ? late : found).push(reached);
    }
    assert.ok(found.includes("rename scratch/new/a.md.next -> notes/a.md") && found.includes("readFile scratch/old/a.md #2"), found.join());
    assert.deepEqual(late, ["unlink scratch/old/a.md", "unlink scratch/new/a.md"]);
  });

  for (const [name, open] of Object.entries(DISKS)) {
    it(`gives way to another file that a program puts there before the step, and to none that is gone (${name})`, async () => {
      for (const [change, left] of [[disk => disk.outside.replace(NOTE, SAVED), SAVED], [disk => disk.outside.remove(NOTE), null]]) {
        const disk = open();
        disk.faults.after("readFile", { path: OLD }, () => change(disk));
        const replaced = await atOnce(disk).catch(error => error.code);
        assert.equal(replaced, left === null ? "ENOENT" : false);
        assert.deepEqual(disk.tree(), { ...(left === null ? {} : { [NOTE]: left }), [NEW]: FILES[NEW] });
      }
    });
  }

  it("leaves the newest text at its name and the late one beside it when two programs save while it is replaced", async () => {
    const disk = createMemoryDisk(FILES);
    disk.faults.before("rename", { path: `${NEW}.next` }, () => disk.outside.write(NOTE, SAVED));
    disk.faults.after("rename", { path: `${NEW}.next` }, () => disk.outside.write(NOTE, NEWEST));
    assert.equal(await atOnce(disk), false);
    assert.deepEqual(disk.tree(), { [NOTE]: NEWEST, [OLD]: SAVED });
  });

  for (const code of ["EPERM", "EACCES", "EBUSY"]) {
    it(`stays whole in its place when Windows refuses to replace it (${code}), and the reason is reported`, async () => {
      for (const open of [DISKS["a Mac"], DISKS[`a disk that keeps no second names (EPERM)`]]) {
        const disk = open(), before = disk.fs.statSync(disk.at(NOTE)).ino;
        disk.faults.fail("rename", { code, times: Infinity });
        await assert.rejects(atOnce(disk), { code });
        assert.deepEqual(disk.tree(), FILES);
        assert.equal(disk.fs.statSync(disk.at(NOTE)).ino, before);
      }
    });
  }

  it("stays in its place on Windows while another program has it open, and is replaced once that has closed it", async () => {
    const disk = DISKS.Windows(), release = disk.outside.lock(NOTE);
    await assert.rejects(atOnce(disk), { code: "EBUSY" });
    assert.deepEqual(disk.tree(), { ...FILES, [OLD]: FILES[NOTE] }, "its second name cannot go either, until it is closed");
    release();
    await disk.fs.promises.unlink(disk.at(OLD));
    assert.equal(await atOnce(disk), true);
    assert.deepEqual(disk.tree(), { [NOTE]: FILES[NEW] });
  });

  it("is replaced on Windows although it is marked read-only, and keeps the mark when it cannot be", async () => {
    const disk = DISKS.Windows(), mode = () => disk.fs.statSync(disk.at(NOTE)).mode & 0o777;
    disk.fs.chmodSync(disk.at(NOTE), 0o444);
    const release = disk.outside.lock(NOTE);
    await assert.rejects(atOnce(disk), { code: "EBUSY" });
    assert.deepEqual([disk.text(NOTE), mode()], [FILES[NOTE], 0o444]);
    release();
    await disk.fs.promises.unlink(disk.at(OLD));
    disk.faults.fail("rename", { path: `${NEW}.next`, code: "EBUSY", nth: 2 });
    await assert.rejects(atOnce(disk), { code: "EBUSY" });
    assert.deepEqual([disk.tree(), mode()], [FILES, 0o444], "also when the mark was taken off already");
    assert.equal(await atOnce(disk), true);
    assert.deepEqual([disk.tree(), mode()], [{ [NOTE]: FILES[NEW] }, 0o644]);
  });

  it("stays whole, with no half copy beside it, when the disk is full", async () => {
    const disk = refuseLinks(createMemoryDisk(FILES));
    disk.faults.tear("copyFile", { path: OLD, keep: 0.5, code: "ENOSPC" });
    await assert.rejects(atOnce(disk), { code: "ENOSPC" });
    assert.deepEqual(disk.tree(), FILES);
  });

  it("is not guessed at when it cannot be read: before the step it stays, after it the old text stays beside it", async () => {
    for (const [nth, left] of [[1, FILES], [2, { [NOTE]: FILES[NEW], [OLD]: FILES[NOTE] }]]) {
      const disk = createMemoryDisk(FILES);
      disk.faults.fail("readFile", { path: OLD, code: "EIO", nth });
      await assert.rejects(atOnce(disk), { code: "EIO" });
      assert.deepEqual(disk.tree(), left);
    }
  });

  it("can be kept itself, so that a program which still has it open goes on writing into the kept file", async () => {
    const disk = createMemoryDisk({ ...FILES, "kept/": "" }), open = await disk.fs.promises.open(disk.at(NOTE), "a");
    assert.equal(await atOnce(disk, { retire: taken => disk.fs.promises.rename(taken, disk.at("kept/a.md")) }), true);
    await open.write("written late\n");
    await open.close();
    assert.deepEqual(disk.tree(), { [NOTE]: FILES[NEW], "kept/a.md": `${FILES[NOTE]}written late\n` });
  });

  it("is a link or a folder when that is what stood there, and stays one", async () => {
    const disk = createMemoryDisk({ [NEW]: FILES[NEW], "notes/": "" });
    disk.outside.symlink("elsewhere.md", NOTE);
    assert.equal(await atOnce(disk, { holds: async () => false }), false);
    assert.equal(disk.fs.readlinkSync(disk.at(NOTE)), "elsewhere.md");
    disk.outside.remove(NOTE);
    disk.outside.write(`${NOTE}/inside.md`, "inside\n");
    assert.equal(await atOnce(disk, { holds: async () => false }), false);
    assert.equal(disk.text(`${NOTE}/inside.md`), "inside\n");
  });
});

describe("a file that is put in an empty place", () => {
  it("creates the folders it needs and refuses a place that is taken", async () => {
    const disk = createMemoryDisk({ "from.md": "one\n", "again.md": "two\n" });
    await place(disk.fs.promises, disk.at("from.md"), disk.at("deep/er/a.md"));
    assert.deepEqual(disk.tree(), { "again.md": "two\n", "deep/er/a.md": "one\n" });
    await assert.rejects(place(disk.fs.promises, disk.at("again.md"), disk.at("deep/er/a.md")), { code: "EEXIST" });
    assert.deepEqual(disk.tree(), { "again.md": "two\n", "deep/er/a.md": "one\n" });
  });
});

describe("the folders that a deleted file leaves empty", () => {
  it("go, up to the first one that is a link: on Windows that would remove the junction with everything it shows", async () => {
    const disk = createMemoryDisk({ "team/one/two/": "", "elsewhere/deep/": "", "elsewhere/keep.md": "keep\n" });
    disk.outside.symlink("../elsewhere", "team/junction");
    disk.faults.before("rmdir", { path: "team/junction", times: Infinity }, () => disk.outside.remove("team/junction"));
    await removeEmptyFolders(disk.fs.promises, disk.at(""), "team/junction/deep/a.md");
    assert.deepEqual([disk.exists("elsewhere/deep"), disk.text("team/junction/keep.md")], [false, "keep\n"]);
    await removeEmptyFolders(disk.fs.promises, disk.at(""), "team/one/two/a.md");
    assert.deepEqual([disk.exists("team/one"), disk.exists("team/junction")], [false, true]);
  });
});
