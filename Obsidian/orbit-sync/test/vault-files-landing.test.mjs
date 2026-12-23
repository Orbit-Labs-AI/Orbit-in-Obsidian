import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { printsAs } from "../../orbit-testkit/print.mjs";

const { VaultFiles } = createRequire(import.meta.url)("../src/vault-files.js");

const ID = "1", INDEX = ".git/next-index", LINK = "120000", GITLINK = "160000", KEPT = ".git/kept";
const oid = text => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0${text}`).digest("hex");
const text = content => (content === null ? null : { mode: "100644", sha: oid(content), content });
const program = content => ({ ...text(content), mode: "100755" });
const link = target => ({ ...text(target), mode: LINK });
const submodule = { mode: GITLINK, sha: "5".repeat(40), content: null };
const change = (path, was, now) => ({ path, was, now });

function vaultOf(files, changes, { platform = "darwin", crlf = false } = {}) {
  const disk = createMemoryDisk({ ".git/": "", ...files }, { platform }), fs = disk.fs.promises, byPath = new Map(changes.map(f => [f.path, f.now]));
  const stored = content => (crlf ? content.replace(/\n/g, "\r\n") : content);
  const git = {
    refused: new Set(),
    goesThrough: new Set(),
    async run(args, { env, input } = {}) {
      if (args[0] === "check-ignore") return { code: git.goesThrough.has(args.at(-1).split("/")[1]) ? 1 : 128 };
      assert.deepEqual(args.slice(0, 1), ["checkout-index"]);
      const at = name => disk.nameOf(`${env.GIT_WORK_TREE}${platform === "win32" ? "\\" : "/"}${name}`);
      let code = 0;
      for (const name of input.toString("utf8").split("\0").filter(Boolean)) {
        const entry = byPath.get(name);
        if (git.refused.has(name)) { code = 1; disk.outside.write(at(name), stored(entry.content).slice(0, 3)); continue; }
        if (entry.mode === GITLINK) disk.outside.mkdir(at(name));
        else if (entry.mode === LINK) { disk.outside.mkdir(at(name).split("/").slice(0, -1).join("/")); disk.outside.symlink(entry.content, at(name)); }
        else { disk.outside.write(at(name), stored(entry.content)); disk.fs.chmodSync(disk.at(at(name)), entry.mode === "100755" ? 0o755 : 0o644); }
      }
      return { code };
    },
    trimmed: async args => oid(disk.text(disk.nameOf(args.at(-1)))),
  };
  const vault = new VaultFiles({ fs, git, clock: { setTimeout: work => setImmediate(work) }, root: disk.at(""), gitDir: disk.at(".git") });
  const land = async ({ id = ID, ...options } = {}) => { await vault.stage(id, disk.at(INDEX), changes.filter(f => f.now)); return vault.land(id, changes, options); };
  const seen = () => Object.fromEntries(disk.paths().filter(name => !name.startsWith(".git/")).map(name => [name, disk.fs.lstatSync(disk.at(name)).isSymbolicLink() ? `-> ${disk.fs.readlinkSync(disk.at(name))}` : disk.text(name)]));
  return printsAs({ disk, gate: disk.gate, vault, git, land, seen, left: () => disk.paths(".git").filter(name => !name.startsWith(`${KEPT}/`)), restart: () => { disk.restart(); vault.fs = disk.fs.promises; } }, () => "a vault in memory");
}
const pathsOf = list => list.map(f => f.path).sort();

function readTaken(at) {
  const free = [];
  let reads = true;
  at.disk.faults.after("rename", { path: /landing\/taken\//, times: Infinity }, ({ to }) => { if (reads && /landing\/taken\//.test(to)) free.push(at.disk.outside.lock(to)); });
  return () => { reads = false; for (const release of free) release(); };
}
const putBack = async at => { const { back, kept } = await at.vault.returnTaken(at.disk.at(KEPT)); return [...back, ...kept]; };

const BEFORE = { "a.md": "one\n", "team/b.md": "two\n", "team/gone.md": "gone\n", "old/only.md": "only\n", "was-file": "file\n", "was-folder/x.md": "x\n", "run.sh": "#!/bin/sh\n", "own.md": "bob's\n" };
const EVERYTHING = [
  change("a.md", text("one\n"), text("one by the team\n")), change("team/b.md", text("two\n"), text("two by the team\n")), change("team/gone.md", text("gone\n"), null), change("old/only.md", text("only\n"), null),
  change("new/deep/c.md", null, text("three\n")), change("was-file", text("file\n"), null), change("was-file/inside.md", null, text("inside\n")),
  change("was-folder/x.md", text("x\n"), null), change("was-folder", null, text("now a file\n")), change("run.sh", text("#!/bin/sh\n"), program("#!/bin/sh\n")),
  change("design", null, submodule), change("link", null, link("a.md")),
];
const AFTER = { "a.md": "one by the team\n", "team/b.md": "two by the team\n", "new/deep/c.md": "three\n", "was-file/inside.md": "inside\n", "was-folder": "now a file\n", "run.sh": "#!/bin/sh\n", "own.md": "bob's\n", link: "-> a.md" };

function isAfter(at, where = "") {
  assert.deepEqual(at.seen(), AFTER, where);
  assert.equal(at.disk.exists("old"), false, `${where} the folder that is empty now is gone`);
  assert.equal(at.disk.fs.statSync(at.disk.at("design")).isDirectory(), true, `${where} the submodule has its folder`);
  if (at.disk.platform !== "win32") assert.equal(at.disk.fs.statSync(at.disk.at("run.sh")).mode & 0o777, 0o755, `${where} the program can be run`);
}

describe("the files of a pull", () => {
  for (const platform of ["darwin", "linux", "win32"]) {
    it(`land whatever changes between the two versions: text, folders, programs, links, submodules (${platform})`, async () => {
      const at = vaultOf(BEFORE, EVERYTHING, { platform });
      assert.deepEqual(await at.land(), { mine: [], waits: [], lent: [], codes: [] });
      isAfter(at);
      assert.deepEqual([...await at.vault.changed(EVERYTHING)], []);
      await at.vault.returnTaken(at.disk.at(KEPT));
      assert.deepEqual(at.left(), []);
    });
  }

  it("are not written again when they are there already, with either line end", async () => {
    for (const crlf of [false, true]) {
      const at = vaultOf({ "a.md": crlf ? "one\r\ntwo\r\n" : "one\ntwo\n", "b.md": "old\n" }, [change("a.md", text("one\n"), text("one\ntwo\n")), change("b.md", text("old\n"), text("new\n"))], { crlf });
      const { ino } = at.disk.fs.statSync(at.disk.at("a.md"));
      await at.land();
      assert.equal(at.disk.fs.statSync(at.disk.at("a.md")).ino, ino);
      assert.equal(at.disk.text("b.md"), crlf ? "new\r\n" : "new\n");
    }
  });

  it("leave a text of somebody else where it is, and name it", async () => {
    const at = vaultOf({ ...BEFORE, "a.md": "one, edited\n", "team/gone.md": "still needed\n", "new/deep/c.md": "bob's own c\n" }, EVERYTHING);
    const { mine, waits } = await at.land();
    assert.deepEqual([pathsOf(mine), waits], [["a.md", "new/deep/c.md", "team/gone.md"], []]);
    assert.deepEqual(at.seen(), { ...AFTER, "a.md": "one, edited\n", "team/gone.md": "still needed\n", "new/deep/c.md": "bob's own c\n" });
    assert.deepEqual([...(await at.vault.changed(EVERYTHING)).keys()].sort(), ["a.md", "new/deep/c.md", "team/gone.md"]);
  });

  it("bring back a page that somebody deleted while the team changed it", async () => {
    const { "a.md": _, ...rest } = BEFORE, at = vaultOf(rest, EVERYTHING);
    assert.deepEqual((await at.land()).mine, []);
    isAfter(at);
  });

  for (const [name, near] of Object.entries({ "a.md": ["team/b.md"], "team/gone.md": ["team/b.md"], "new/deep/c.md": ["run.sh"], "was-file": ["was-file/inside.md"], "was-folder": ["was-folder/x.md"] })) {
    it(`never cost a text that another program saves at any moment into ${name}`, async () => {
      const changes = EVERYTHING.filter(f => [name, ...near].includes(f.path));
      let saves = 0;
      for (let step = 1; ; step += 1) {
        const at = vaultOf(BEFORE, changes);
        let reached = "";
        at.disk.faults.before("*", { nth: step }, entry => { try { at.disk.outside.write(name, "saved in between\n"); reached = entry.label; } catch { reached = "impossible"; } });
        const { mine, waits } = await at.land();
        if (!reached) break;
        if (reached === "impossible") continue;
        saves += 1;
        const { kept } = await at.vault.returnTaken(at.disk.at(KEPT));
        assert.equal(at.disk.text(name), "saved in between\n", `saved before ${reached}`);
        assert.deepEqual(kept, [], `saved before ${reached}`);
        for (const path of near.filter(other => AFTER[other] && !other.startsWith(`${name}/`))) assert.equal(at.seen()[path], AFTER[path], `${path}, when ${name} is saved before ${reached}`);
        assert.ok(pathsOf([...mine, ...waits]).every(path => path === name || path.startsWith(`${name}/`)), `saved before ${reached}: ${pathsOf([...mine, ...waits])}`);
      }
      assert.ok(saves >= 8, `${saves} moments`);
    });
  }

  for (const [whose, edit] of Object.entries({ "nobody edits": null, "somebody edits a page before the next start": "a.md" })) {
    it(`are all there after the next start wherever the program ends, and ${whose}`, async () => {
      const { points } = await everyCrash({
        start: () => vaultOf(BEFORE, EVERYTHING),
        run: at => at.land(),
        check: async at => {
          const { back, kept } = await at.vault.returnTaken(at.disk.at(KEPT));
          for (const [path, content] of Object.entries(at.seen())) assert.ok([BEFORE[path], AFTER[path]].includes(content), `${path} is neither old nor new: ${content}`);
          assert.ok(back.length <= 1 && !kept.length);
          const own = edit && `${at.disk.text(edit)}bob adds this\n`;
          if (edit) at.disk.outside.write(edit, own);
          const { mine, waits } = await at.land({ cut: true });
          assert.deepEqual([pathsOf(mine), waits], [edit ? [edit] : [], []]);
          if (!edit) return isAfter(at);
          assert.equal(at.disk.text(edit), own);
        },
      });
      assert.ok(points > 60, `${points} points`);
    });
  }

  it("wait on Windows while another program has them open, and hold up no other file", async () => {
    const at = vaultOf(BEFORE, EVERYTHING, { platform: "win32" }), free = [at.disk.outside.lock("team/b.md"), at.disk.outside.lock("team/gone.md")];
    const { mine, waits, codes } = await at.land();
    assert.deepEqual([mine, pathsOf(waits), codes], [[], ["team/b.md", "team/gone.md"], ["EBUSY"]]);
    assert.deepEqual(at.seen(), { ...AFTER, "team/b.md": "two\n", "team/gone.md": "gone\n" });
    for (const release of free) release();
    assert.deepEqual((await at.land()).waits, []);
    isAfter(at);
  });

  it("stay as the team has them while another program on Windows still reads the old ones, whenever Obsidian starts anew", async () => {
    const at = vaultOf(BEFORE, EVERYTHING, { platform: "win32" }), stopReading = readTaken(at), { mine, waits } = await at.land();
    assert.deepEqual([mine, pathsOf(waits)], [[], ["was-file/inside.md"]], "only a folder that needs the place of an old file waits");
    for (const id of ["2", "3", "4"]) {
      if (id === "4") at.restart();
      assert.deepEqual(await putBack(at), [], id);
      for (const part of ["fresh", "taken", "spent"]) assert.deepEqual(at.disk.fs.readdirSync(at.disk.at(`.git/orbit-sync/landing/${part}`)).filter(name => name !== "1"), [], `${part}: nothing is left of the pulls that came after it`);
      assert.deepEqual((await at.land({ id })).waits, [], id);
      isAfter(at, id);
    }
    stopReading();
    assert.deepEqual(await putBack(at), []);
    isAfter(at);
    assert.deepEqual(at.left(), []);
  });

  it("are done with an old one also when Windows removes it only once its last reader closes it, and until then lets nobody look at it", async () => {
    const at = vaultOf(BEFORE, [change("team/gone.md", text("gone\n"), null), change("a.md", text("one\n"), text("one by the team\n"))], { platform: "win32" }), leaving = new Set();
    at.disk.faults.before("*", { times: Infinity }, ({ op, path, to }) => { if (leaving.has(path) || leaving.has(to)) throw Object.assign(new Error(`EPERM: operation not permitted, ${op}`), { code: "EPERM" }); });
    at.disk.faults.after("unlink", { path: /landing\/taken\//, times: Infinity }, ({ path }) => { at.disk.outside.write(path, "old\n"); leaving.add(path); });
    assert.deepEqual((await at.land()).waits, []);
    for (const when of ["at the end of the pull", "in the next cycle"]) assert.deepEqual([await putBack(at), at.seen()["team/gone.md"], at.seen()["a.md"]], [[], undefined, "one by the team\n"], when);
    for (const path of leaving) at.disk.outside.remove(path);
    leaving.clear();
    assert.deepEqual([await putBack(at), at.left()], [[], []]);
  });

  it("leave no old text that would take the place of a page which its writer moves or deletes afterwards", async () => {
    const at = vaultOf(BEFORE, EVERYTHING.filter(f => ["a.md", "team/b.md"].includes(f.path)), { platform: "win32" }), stopReading = readTaken(at), saved = "saved in between\n";
    at.disk.faults.before("rename", { path: "team/b.md" }, () => at.disk.outside.write("team/b.md", saved));
    assert.deepEqual(pathsOf((await at.land()).mine), ["team/b.md"]);
    assert.deepEqual([await putBack(at), at.disk.text("team/b.md")], [[], saved]);
    stopReading();
    at.disk.outside.rename("a.md", "moved.md");
    at.disk.outside.remove("team/b.md");
    const { "a.md": _, "team/b.md": __, ...rest } = BEFORE;
    assert.deepEqual([await putBack(at), at.seen()], [[], { ...rest, "moved.md": AFTER["a.md"] }]);
    assert.deepEqual(at.left(), []);
  });

  it("wait when an old one can neither be removed nor marked as done with, and land once it can", async () => {
    const at = vaultOf(BEFORE, [change("team/gone.md", text("gone\n"), null)], { platform: "win32" }), stopReading = readTaken(at);
    at.disk.faults.fail("writeFile", { path: /landing\/spent\//, times: Infinity, code: "ENOSPC" });
    assert.deepEqual(pathsOf((await at.land()).waits), ["team/gone.md"]);
    assert.deepEqual([await putBack(at), at.disk.text("team/gone.md")], [["team/gone.md"], "gone\n"]);
    at.disk.faults.clear();
    stopReading();
    assert.deepEqual(await putBack(at), []);
    assert.deepEqual((await at.land({ id: "2" })).waits, []);
    assert.deepEqual([await putBack(at), at.disk.exists("team/gone.md"), at.left()], [[], false, []]);
  });

  it("land at the second try when a virus scanner looks at a new file, or the disk refuses a look at a folder, for a moment", async () => {
    const at = vaultOf(BEFORE, EVERYTHING);
    at.disk.faults.fail("lstat", { path: "team", code: "EPERM" });
    at.disk.faults.fail("rename", { path: "a.md", code: "EPERM" });
    at.disk.faults.fail("link", { path: /fresh.*team\/b\.md/, code: "EACCES", nth: 1 });
    at.disk.faults.fail("rename", { path: /fresh.*team\/b\.md/, code: "EACCES", nth: 1 });
    assert.deepEqual((await at.land()).waits, []);
    isAfter(at);
  });

  it("wait when Git could not write them completely, and what it left of them is never used", async () => {
    const at = vaultOf(BEFORE, EVERYTHING);
    for (const name of ["a.md", "new/deep/c.md"]) at.git.refused.add(name);
    assert.deepEqual(pathsOf((await at.land()).waits), ["a.md", "new/deep/c.md"]);
    assert.equal(at.disk.text("a.md"), "one\n");
    assert.equal(at.disk.exists("new/deep/c.md"), false);
  });

  it("are never written through a folder that is a link to another place", async () => {
    const at = vaultOf({ "elsewhere/keep.md": "keep\n" }, [change("shared/keep.md", null, text("by the team\n")), change("shared/new.md", null, text("new\n"))]);
    at.disk.outside.symlink("elsewhere", "shared");
    const { mine, waits } = await at.land();
    assert.deepEqual([pathsOf(mine), pathsOf(waits)], [["shared/keep.md"], ["shared/new.md"]]);
    assert.deepEqual(at.disk.paths("elsewhere"), ["elsewhere/keep.md"]);
    assert.equal(at.disk.text("elsewhere/keep.md"), "keep\n");
    assert.deepEqual([...(await at.vault.changed([change("shared/new.md", null, text("new\n"))])).keys()], ["shared"], "what is in the way is named");
  });

  it("land through a link that Git goes through, as a junction on Windows, and the link itself stays when its last file goes", async () => {
    const files = { "elsewhere/one.md": "one\n", "elsewhere/two.md": "two\n", "elsewhere/deep/three.md": "three\n" };
    const at = vaultOf(files, [change("shared/one.md", text("one\n"), text("one by the team\n")), change("shared/two.md", text("two\n"), null), change("shared/deep/three.md", text("three\n"), null), change("shared/new/four.md", null, text("four\n"))]);
    at.disk.outside.symlink("elsewhere", "shared");
    at.git.goesThrough.add("shared");
    at.disk.faults.before("rmdir", { path: "shared", times: Infinity }, () => at.disk.outside.remove("shared"));
    assert.deepEqual(await at.land(), { mine: [], waits: [], lent: [], codes: [] });
    assert.deepEqual(at.disk.tree("elsewhere"), { "elsewhere/new/four.md": "four\n", "elsewhere/one.md": "one by the team\n" });
    const last = [change("shared/one.md", text("one by the team\n"), null), change("shared/new/four.md", text("four\n"), null)];
    assert.deepEqual((await at.vault.land("2", last)).waits, []);
    assert.deepEqual([at.disk.paths("elsewhere"), at.disk.fs.lstatSync(at.disk.at("shared")).isSymbolicLink()], [[], true]);
  });

  it("wait to be deleted while they lie behind a link or on a disk that is not connected, and are gone where a file has the place of their folder", async () => {
    const goes = ["shared/a.md", "shared/b.md", "away/c.md", "plan/d.md"].map(name => change(name, text("old\n"), null)), at = vaultOf({ "elsewhere/a.md": "old\n", plan: "a file\n" }, goes);
    at.disk.outside.symlink("elsewhere", "shared");
    at.disk.outside.symlink("not here", "away");
    at.git.goesThrough.add("away");
    assert.deepEqual(pathsOf((await at.land()).waits), ["away/c.md", "shared/a.md"]);
    assert.equal(at.disk.text("elsewhere/a.md"), "old\n");
    at.disk.outside.remove("shared");
    at.disk.outside.rename("elsewhere", "shared");
    at.disk.outside.remove("away");
    at.disk.outside.write("away/c.md", "old\n");
    assert.deepEqual((await at.land()).waits, []);
    assert.deepEqual(at.seen(), { plan: "a file\n" });
  });

  it("take the place of an empty folder, and name one with other files in it as the member's own, before and while they land", async () => {
    const changes = [change("empty", null, text("a file\n")), change("full", null, text("a file\n")), change("module", submodule, null), change("used-module", submodule, null), change("was-folder/x.md", text("x\n"), null), change("was-folder", null, text("now a file\n"))];
    const at = vaultOf({ "empty/": "", "full/own.md": "own\n", "module/": "", "used-module/own.md": "own\n", "was-folder/x.md": "x\n" }, changes);
    assert.deepEqual([...(await at.vault.changed(changes)).keys()], ["full"]);
    const { mine, waits } = await at.land();
    assert.deepEqual([pathsOf(mine), waits], [["full"], []]);
    assert.deepEqual(at.seen(), { empty: "a file\n", "full/own.md": "own\n", "used-module/own.md": "own\n", "was-folder": "now a file\n" });
    assert.equal(at.disk.exists("module"), false);
  });

  it("wait where a folder stands in the place of a page that only has to come back", async () => {
    const at = vaultOf({ "team/b.md/own.md": "own\n" }, [change("team/b.md", text("two\n"), text("two\n"))]), { mine, waits } = await at.land();
    assert.deepEqual([mine, pathsOf(waits), at.seen()], [[], ["team/b.md"], { "team/b.md/own.md": "own\n" }]);
  });

  it("take over a text that was saved under the old name, but only where the new page is as the team wrote it", async () => {
    const START = { "old.md": "saved in between\n" }, carried = (files, act = () => {}) => { const at = vaultOf({ ...START, ...files }, []); act(at); return at.vault.carry("old.md", "team/new.md", oid("new\n")).then(result => [result, at.seen()]); };
    const saved = oid(START["old.md"]);
    for (const there of ["new\n", START["old.md"]]) assert.deepEqual(await carried({ "team/new.md": there }), [{ oid: saved, gone: true }, { "team/new.md": START["old.md"] }], there);
    for (const files of [{ "team/new.md": "edited since\n" }, {}]) assert.deepEqual(await carried(files), [null, { ...START, ...files }]);
    const [result, seen] = await carried({ "team/new.md": "new\n" }, at => at.disk.faults.fail("rename", { path: "old.md", code: "EBUSY" }));
    assert.deepEqual([result, seen], [{ oid: saved, gone: false }, { ...START, "team/new.md": START["old.md"] }], "an old file that somebody reads goes later");
    const link = vaultOf({ "team/new.md": "new\n", "other.md": "other\n" }, []);
    link.disk.outside.symlink("other.md", "old.md");
    assert.equal(await link.vault.carry("old.md", "team/new.md", oid("new\n")), null);
  });

  for (const [from, to] of [["team/Plan.md", "team/plan.md"], ["drafts/plan.md", "Drafts/plan.md"], ["team/old/Plan.md", "Team/Old/plan.md"]]) {
    it(`change the letter case of ${from} to ${to} without a second copy, with the same text, a new one, or one that somebody edited`, async () => {
      for (const [content, next, mine] of [["plan\n", "plan\n", false], ["plan\n", "plan by the team\n", false], ["plan, edited\n", "plan by the team\n", true], ["plan, edited\n", "plan\n", true]]) {
        const at = vaultOf({ [from]: content }, [change(from, text("plan\n"), null), change(to, null, text(next))]);
        for (const again of [false, true]) {
          const result = await at.land({ cut: again });
          assert.deepEqual([pathsOf(result.mine), result.waits], [mine ? [to] : [], []]);
          assert.deepEqual(at.seen(), { [to]: mine ? content : next }, "the name is the team's");
          if (mine) assert.equal(result.mine[0].was.sha, oid("plan\n"), "the version its text rests on");
        }
      }
    });
  }

  it("leave a page under its old letter case when another program keeps the name, and hold nothing up for it", async () => {
    const at = vaultOf({ "team/Plan.md": "plan\n" }, [change("team/Plan.md", text("plan\n"), null), change("team/plan.md", null, text("plan\n"))]);
    at.disk.faults.fail("rename", { path: "team/Plan.md", code: "EBUSY" });
    assert.deepEqual(await at.land(), { mine: [], waits: [], lent: [], codes: [] });
    assert.deepEqual(at.seen(), { "team/Plan.md": "plan\n" });
  });

  it("take in a page that a power cut filled with zeros, but only after a cut", async () => {
    const whole = "one by the team\nand more\n";
    for (const start of [0, 5]) {
      const at = vaultOf({ "a.md": `${whole.slice(0, start)}${"\0".repeat(whole.length - start)}` }, [change("a.md", text("one\n"), text(whole))]);
      assert.deepEqual(pathsOf((await at.land()).mine), ["a.md"], "in an ordinary pull it is what somebody made of the page");
      assert.deepEqual((await at.land({ cut: true })).mine, []);
      assert.equal(at.disk.text("a.md"), whole);
    }
  });

  it("leave a page alone whose end somebody deleted, also after a cut: Orbit Sync puts only whole pages in place", async () => {
    const whole = "one by the team\nand more\n";
    for (const own of ["one by the team\n", "one b", "", "one by\nbob\n"]) {
      const at = vaultOf({ "a.md": own }, [change("a.md", text("one\n"), text(whole))]);
      assert.deepEqual(pathsOf((await at.land({ cut: true })).mine), ["a.md"]);
      assert.equal(at.disk.text("a.md"), own);
    }
  });

  it("take the place of a version that this device keeps on purpose, unless it changed since that was asked", async () => {
    const files = { "build.js": "kept build\n" }, changes = [change("build.js", text("old build\n"), text("new build\n"))];
    const at = vaultOf(files, changes), lends = await at.vault.changed(changes);
    assert.deepEqual([...lends], [["build.js", oid("kept build\n")]]);
    assert.deepEqual((await at.land({ lends })).lent, ["build.js"]);
    assert.equal(at.disk.text("build.js"), "new build\n");
    const raced = vaultOf(files, changes);
    raced.disk.outside.write("build.js", "installed just now\n");
    const { mine, lent } = await raced.land({ lends });
    assert.deepEqual([pathsOf(mine), lent, raced.disk.text("build.js")], [["build.js"], [], "installed just now\n"]);
  });
});
