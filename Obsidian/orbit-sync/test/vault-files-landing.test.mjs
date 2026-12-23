import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

import { createClock } from "../../orbit-testkit/clock.mjs";
import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { printsAs } from "../../orbit-testkit/print.mjs";
import { createVault } from "../../orbit-testkit/vault.mjs";

const { VaultFiles } = createRequire(import.meta.url)("../src/vault-files.js");

const ID = "1", INDEX = ".git/next-index", LINK = "120000", GITLINK = "160000", KEPT = ".git/kept";
const oid = text => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0${text}`).digest("hex");
const text = content => (content === null ? null : { mode: "100644", sha: oid(content), content });
const program = content => ({ ...text(content), mode: "100755" });
const link = target => ({ ...text(target), mode: LINK });
const submodule = { mode: GITLINK, sha: "5".repeat(40), content: null };
const change = (path, was, now) => ({ path, was, now });

function vaultOf(files, changes, { platform = "darwin", crlf = false, numbersFiles, clock } = {}) {
  const disk = createMemoryDisk({ ".git/": "", ...files }, { platform, numbersFiles, ...(clock ? { clock } : {}) }), fs = disk.fs.promises, byPath = new Map(changes.map(f => [f.path, f.now]));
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
  const vault = new VaultFiles({ fs, git, clock: { now: () => (clock ?? Date).now(), setTimeout: work => setImmediate(work) }, root: disk.at(""), gitDir: disk.at(".git"), inConfig: p => p.startsWith(".obsidian/") });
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

  for (const [what, meets] of Object.entries({
    "a virus scanner takes away": at => at.disk.faults.before("open", { path: /landing\/fresh\/.*team\/b\.md$/ }, ({ path }) => at.disk.outside.remove(path)),
    "another program reads and lets nobody open": at => at.disk.faults.fail("open", { path: /landing\/fresh\/.*team\/b\.md$/, code: "EBUSY" }),
  })) {
    it(`hold up no other file when there is one that ${what}; it lands with the next try`, async () => {
      const at = vaultOf(BEFORE, EVERYTHING);
      meets(at);
      assert.deepEqual(await at.land().then(({ mine, waits }) => [mine, pathsOf(waits)]), [[], ["team/b.md"]]);
      assert.deepEqual(at.seen(), { ...AFTER, "team/b.md": BEFORE["team/b.md"] });
      await at.vault.returnTaken(at.disk.at(KEPT));
      assert.deepEqual((await at.land({ id: "2" })).waits, []);
      isAfter(at);
    });
  }

  it("are never half a page, not even when Git left one half written and a scanner on Windows holds just that one", async () => {
    const at = vaultOf(BEFORE, EVERYTHING, { platform: "win32" }), free = [];
    at.git.refused.add("a.md");
    at.disk.faults.before("lstat", { path: /landing\/fresh\/.*[/]a\.md$/ }, ({ path }) => { free.push(at.disk.outside.lock(path)); });
    assert.deepEqual(pathsOf((await at.land()).waits), ["a.md"]);
    assert.deepEqual(at.seen(), { ...AFTER, "a.md": BEFORE["a.md"] });
    for (const release of free) release();
  });

  it("cost no text on a disk that gives every file the number 0", async () => {
    const at = vaultOf(BEFORE, EVERYTHING, { numbersFiles: false }), TAKEN = ".git/orbit-sync/landing/taken/0/team/b.md";
    at.disk.outside.write(TAKEN, "only here\n");
    at.disk.outside.write(".git/orbit-sync/landing/fresh/0/team/b.md", "two by the team\n");
    assert.deepEqual((await at.vault.returnTaken(at.disk.at(KEPT))).kept, ["team/b.md"]);
    assert.equal(at.disk.text(`${KEPT}/team/b.md`), "only here\n");
    assert.deepEqual(await at.land(), { mine: [], waits: [], lent: [], codes: [] });
    isAfter(at);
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
describe("a synced folder that lies on another disk", () => {
  const FILES = { "notes/a.md": "one\n", "notes/b.md": "two\n", "here.md": "here\n" };
  const PULLED = [change("notes/a.md", text("one\n"), text("one by the team\n")), change("notes/b.md", text("two\n"), null), change("notes/new.md", null, text("three\n")), change("here.md", text("here\n"), text("here by the team\n"))];
  const apart = at => {
    const isAway = name => name.startsWith("notes/");
    at.disk.faults.before(["link", "rename"], { times: Infinity }, ({ path, to }) => { if (isAway(path) !== isAway(to)) throw Object.assign(new Error("EXDEV: cross-device link not permitted"), { code: "EXDEV" }); });
    return at;
  };

  it("holds no half copy once Orbit Sync has begun again, wherever Obsidian ended while files went there or back", async () => {
    let halves = 0;
    await everyCrash({
      start: () => apart(vaultOf(FILES, PULLED)),
      run: at => at.land(),
      check: async at => {
        const half = () => at.disk.paths().filter(name => /\.orbit-sync-/.test(name));
        halves += half().length;
        const { back, kept } = await at.vault.returnTaken(at.disk.at(KEPT));
        assert.deepEqual([half(), [...back, ...kept].filter(name => !(name in FILES))], [[], []]);
        await at.land({ cut: true });
        await at.vault.returnTaken(at.disk.at(KEPT));
        assert.deepEqual([at.seen(), at.left()], [{ "notes/a.md": "one by the team\n", "notes/new.md": "three\n", "here.md": "here by the team\n" }, []]);
      },
    });
    assert.ok(halves > 4, `${halves} half copies`);
  });
});

describe("a file of the member's own that makes way for the team's", () => {
  for (const path of ["team/plan.md", ".obsidian/snippets/own.css"]) {
    it(`is never lost wherever Obsidian ends: it is in its place, beside it as a copy, or kept (${path})`, async () => {
      const seen = new Set(), own = "written by bob, in no commit\n";
      await everyCrash({
        start: () => vaultOf({ [path]: own }, []),
        run: at => at.vault.makeWay(path, "copy.md", Buffer.from("by the team\n")),
        check: async at => {
          await at.vault.returnTaken(at.disk.at(KEPT));
          const places = at.disk.paths().filter(name => at.disk.text(name) === own);
          assert.equal(places.length, 1, `bob's text is at ${places.join(", ") || "no place at all"}`);
          seen.add(places[0]);
        },
      });
      assert.ok(seen.has(path) && seen.has("copy.md"), [...seen].join());
    });
  }
});

const LIST = ".obsidian/community-plugins.json", BUILD = ".obsidian/plugins/orbit-sync/main.js", MANIFEST = ".obsidian/plugins/orbit-sync/manifest.json", GONE = ".obsidian/plugins/old/main.js", ADDED = ".obsidian/plugins/new/main.js";
const INSTALLED = { "a.md": "one\n", [LIST]: "[\"orbit-sync\"]\n", [BUILD]: "the running build\n", [MANIFEST]: "{\"version\":\"1\"}\n", [GONE]: "old\n" };
const RELEASE = [
  change("a.md", text("one\n"), text("one by the team\n")), change(LIST, text(INSTALLED[LIST]), text("[\"new\",\"orbit-sync\"]\n")), change(BUILD, text(INSTALLED[BUILD]), text("the next build\n")),
  change(MANIFEST, text(INSTALLED[MANIFEST]), text("{\"version\":\"2\"}\n")), change(GONE, text("old\n"), null), change(ADDED, null, text("new\n")),
];
const LANDED = Object.fromEntries(RELEASE.filter(f => f.now).map(f => [f.path, f.now.content])), REPLACED = RELEASE.filter(f => f.was && f.now && f.path.startsWith(".obsidian/"));
const withoutLinks = (at, code) => { at.disk.faults.fail("link", { code, times: Infinity }); return at; };
const wholeSettings = (at, where = "") => { for (const { path, was, now } of REPLACED) assert.ok([was.content, now.content].includes(at.disk.text(path)), `${where} ${path} holds ${JSON.stringify(at.disk.text(path))}`); };

describe("the settings files and plugin builds of a pull", () => {
  for (const [disk, options, code] of [["a Mac", {}], ["Windows", { platform: "win32" }], ["a disk that refuses second names", {}, "ENOTSUP"]]) {
    it(`are there and whole wherever Obsidian ends, because it reads them before Orbit Sync can put anything back (${disk})`, async () => {
      const start = () => { const at = vaultOf(INSTALLED, RELEASE, options); return code ? withoutLinks(at, code) : at; };
      const { points } = await everyCrash({
        start,
        run: at => at.land(),
        check: async at => {
          wholeSettings(at);
          const { back, kept } = await at.vault.returnTaken(at.disk.at(KEPT));
          assert.ok(back.every(path => ["a.md", GONE].includes(path)), `put back: ${back}`);
          if (!code) assert.deepEqual(kept, [], "an old version that has been replaced is no text to keep");
          wholeSettings(at);
          assert.deepEqual(await at.land({ cut: true }), { mine: [], waits: [], lent: [], codes: [] });
          assert.deepEqual(at.seen(), LANDED);
          await at.vault.returnTaken(at.disk.at(KEPT));
          assert.deepEqual(at.left(), []);
        },
      });
      assert.ok(points > 40, `${points} points`);
    });
  }

  it("leave nothing behind to keep when Obsidian or Orbit Sync itself writes them anew at the next start, before the first sync", async () => {
    await everyCrash({
      start: () => vaultOf(INSTALLED, RELEASE),
      run: at => at.land(),
      check: async at => {
        for (const { path } of REPLACED) at.disk.outside.replace(path, "written at the start\n");
        assert.deepEqual((await at.vault.returnTaken(at.disk.at(KEPT))).kept, []);
        for (const { path } of REPLACED) assert.equal(at.disk.text(path), "written at the start\n");
      },
    });
  });

  it("are never away for a moment, whoever looks", async () => {
    const at = vaultOf(INSTALLED, RELEASE), empty = [];
    at.disk.faults.after("*", { times: Infinity }, ({ label }) => { for (const { path } of REPLACED) if (!at.disk.exists(path)) empty.push(`${path} after ${label}`); });
    await at.land();
    assert.deepEqual(empty, []);
    assert.deepEqual(at.seen(), LANDED);
  });

  it("stay as they are on Windows while another program has them open, however often the pull is tried, and land once it has closed them", async () => {
    const at = vaultOf(INSTALLED, RELEASE, { platform: "win32" }), free = [LIST, BUILD].map(path => at.disk.outside.lock(path));
    for (const id of ["1", "2", "3"]) {
      const { mine, waits, codes } = await at.land({ id });
      assert.deepEqual([mine, pathsOf(waits), codes], [[], [LIST, BUILD], ["EBUSY"]], id);
      assert.deepEqual([await putBack(at), at.seen()], [[], { ...LANDED, [LIST]: INSTALLED[LIST], [BUILD]: INSTALLED[BUILD] }], id);
    }
    for (const release of free) release();
    assert.deepEqual((await at.land({ id: "4" })).waits, []);
    assert.deepEqual([await putBack(at), at.seen(), at.left()], [[], LANDED, []]);
  });

  it("land at the second try when a virus scanner on Windows holds an installed file for a moment", async () => {
    const at = vaultOf(INSTALLED, RELEASE, { platform: "win32" }), free = [LIST, BUILD, MANIFEST].map(path => at.disk.outside.lock(path));
    at.vault.clock = { now: () => Date.now(), setTimeout: work => { for (const release of free) release(); setImmediate(work); } };
    assert.deepEqual(await at.land(), { mine: [], waits: [], lent: [], codes: [] });
    assert.deepEqual([await putBack(at), at.seen(), at.left()], [[], LANDED, []]);
  });

  it("land also when a file becomes a link, a link becomes a file, or a program becomes a plain file", async () => {
    const LINKED = ".obsidian/snippets/linked.css", PLAIN = ".obsidian/snippets/plain.css", RUN = ".obsidian/hooks/run.sh";
    const at = vaultOf({ [LINKED]: "a\n", [RUN]: "#!/bin/sh\n", ".obsidian/snippets/": "" }, [change(LINKED, text("a\n"), link("../../styles/a.css")), change(PLAIN, link("b.css"), text("b\n")), change(RUN, program("#!/bin/sh\n"), text("#!/bin/sh\n"))]);
    at.disk.outside.symlink("b.css", PLAIN);
    at.disk.fs.chmodSync(at.disk.at(RUN), 0o755);
    assert.deepEqual(await at.land(), { mine: [], waits: [], lent: [], codes: [] });
    assert.deepEqual(at.seen(), { [LINKED]: "-> ../../styles/a.css", [PLAIN]: "b\n", [RUN]: "#!/bin/sh\n" });
    assert.equal(at.disk.fs.statSync(at.disk.at(RUN)).mode & 0o777, 0o644);
    assert.deepEqual([await putBack(at), at.left()], [[], []]);
  });

  const RELOADS = {
    "only files newer than its own last save (1.15.1)": () => {},
    "the files whatever their time (1.16.2)": obsidian => Object.defineProperty(obsidian, "configTs", { get: () => -1, set() {} }),
  };
  for (const [rule, follow] of Object.entries(RELOADS)) for (const passed of [0, 15]) {
    it(`are read by Obsidian although it saved a setting ${passed} ms after Git had prepared them, and that setting stays: it reads ${rule}`, async () => {
      const APP = ".obsidian/app.json", LOOKS = ".obsidian/appearance.json", pretty = value => JSON.stringify(value, null, 2), clock = createClock();
      const at = vaultOf({ [APP]: pretty({ tabSize: 4 }), [LOOKS]: pretty({ accentColor: "red", showRibbon: true }) }, [change(APP, text(pretty({ tabSize: 4 })), text(pretty({ tabSize: 8 })))], { clock });
      const obsidian = createVault(at.disk, { clock }), runs = () => ["tabSize", "accentColor"].map(key => obsidian.getConfig(key));
      follow(obsidian);
      await clock.until(obsidian.setupConfig());
      await clock.until(obsidian.requestSaveConfig.run());
      obsidian.setConfig("accentColor", "blue");
      const { stage } = at.vault;
      at.vault.stage = async (...args) => { await stage.apply(at.vault, args); await clock.advance(passed); await obsidian.requestSaveConfig.run(); };
      assert.deepEqual((await clock.until(at.land())).mine, []);
      obsidian.reloadConfig();
      await clock.until(obsidian.reloadConfig.run());
      assert.deepEqual(runs(), [8, "blue"]);
      obsidian.setConfig("foldIndent", false);
      await clock.until(obsidian.requestSaveConfig.run());
      assert.deepEqual([JSON.parse(at.disk.text(APP)).tabSize, JSON.parse(at.disk.text(LOOKS)).accentColor], [8, "blue"]);
    });
  }

  for (const platform of ["darwin", "win32"]) {
    it(`carry the time at which they land, and land all the same on a disk that lets nobody set a time (${platform})`, async () => {
      const clock = createClock(), at = vaultOf(INSTALLED, RELEASE, { platform, clock }), { stage } = at.vault, timeOf = path => at.disk.fs.statSync(at.disk.at(path)).mtimeMs;
      at.vault.stage = async (...args) => { await stage.apply(at.vault, args); await clock.advance(5000); };
      assert.deepEqual(await clock.until(at.land()), { mine: [], waits: [], lent: [], codes: [] });
      for (const path of [LIST, BUILD, MANIFEST, ADDED]) assert.ok(timeOf(path) > clock.now(), path);
      assert.ok(timeOf("a.md") < clock.now(), "a page keeps the time of its text");
      const refused = vaultOf(INSTALLED, RELEASE, { platform });
      refused.disk.faults.fail("utimes", { code: "EPERM", times: Infinity });
      assert.deepEqual(await refused.land(), { mine: [], waits: [], lent: [], codes: [] });
      assert.deepEqual([await putBack(refused), refused.seen(), refused.left()], [[], LANDED, []]);
    });
  }

  it("never cost what is saved into them while they are replaced, and nothing stands still when it cannot be put back at once", async () => {
    const at = vaultOf(INSTALLED, RELEASE, { platform: "win32" }), saved = "installed just now\n";
    let release = null;
    at.disk.faults.before("rename", { path: /main\.js\.next$/, nth: 1 }, () => at.disk.outside.write(BUILD, saved));
    at.disk.faults.after("rename", { path: /main\.js\.next$/, nth: 1 }, () => { release = at.disk.outside.lock(`.git/orbit-sync/landing/taken/1/${BUILD}`); });
    assert.deepEqual(pathsOf((await at.land()).mine), [BUILD]);
    for (const when of ["at the end of the pull", "in the next cycle"]) assert.deepEqual([await putBack(at), at.disk.text(BUILD)], [[], LANDED[BUILD]], when);
    release();
    assert.deepEqual([await putBack(at), at.disk.text(`${KEPT}/${BUILD}`), at.left()], [[BUILD], saved, []]);
  });
});
