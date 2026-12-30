import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { chmod, lstat, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { GitCarrier } from "../../../src/platform/desktop/git-carrier/index.ts";
import { clock } from "./git-carrier/two.ts";
import { ensurePrivateFolder, gitPrivateSession, provePrivateFolder } from "../../../src/platform/desktop/git/private.ts";

for (const folder of [".", "Vault"]) test(`Git excludes all private files from the index and history for vault at ${folder}`, async t => {
  const root = await mkdtemp(join(tmpdir(), "orbit-private-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, folder);
  await mkdir(cwd, { recursive: true });
  const git = {
    text(args: string[], { ok = [0] }: { ok?: number[] } = {}) {
      return new Promise<string>((resolve, reject) => {
        execFile("git", ["-c", "user.name=Writer", "-c", "user.email=writer@example.invalid", "-c", "core.hooksPath=/dev/null", ...args],
          { cwd, timeout: 5_000, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } },
          (error, stdout) => error && !ok.includes(Number(error.code)) ? reject(error) : resolve(stdout.trimEnd()));
      });
    },
  };
  await git.text(["init", "-b", "work", root]);
  const ignore = (pattern: string) => writeFile(join(cwd, ".gitignore"), pattern + "\n");
  const carrier = new GitCarrier({ root: cwd, clock: clock(), configDir: ".obsidian", deviceDir: async () => assert.fail("no device files needed") });
  const check = () => folder === "." ? carrier.privateFolderProof(new AbortController().signal) : provePrivateFolder(git);
  await ignore("/Orbit/private/");
  assert.equal(await check(), "missing");
  await ignore("/Orbit-Ob/private/");
  assert.equal(await check(), "missing");
  await ignore("/Orbit-Ob/private/\n/Orbit/private/log/");
  assert.equal(await check(), "missing");
  await ignore("/Orbit-Ob/private/\n/Orbit/private/\n!/Orbit/private/");
  assert.equal(await check(), "missing");
  await ignore("/Orbit-Ob/private/\n/Orbit/private/*\n!/Orbit/private/files/");
  assert.equal(await check(), "missing");
  if (folder !== ".") {
    await writeFile(join(root, ".gitignore"), "/Vault/Orbit/private/\n/Vault/Orbit-Ob/private/\n");
    assert.equal(await check(), "excluded");
  }
  await ignore("/Orbit/private/\n/Orbit-Ob/private/");
  assert.equal(await check(), "excluded");
  await git.text(["add", ".gitignore"]);
  await git.text(["commit", "-m", "Exclude private work"]);
  await git.text(["switch", "-c", "backup"]);
  const rootName = folder === "." ? "Orbit-Ob" : "Orbit";
  await mkdir(join(cwd, rootName, "private/files"), { recursive: true });
  const photo = rootName + "/private/files/image.jpg";
  await writeFile(join(cwd, photo), "photo");
  await git.text(["add", "-f", photo]);
  assert.equal(await check(), "tracked");
  await git.text(["commit", "-m", "An old backup"]);
  await git.text(["switch", "work"]);
  assert.equal(await check(), "history");
});

const teamHubIgnore = [".obsidian/*", ".trash/", ".DS_Store", "私有/", ""].join("\n");

async function initTeamRepo(root: string, cwd = root) {
  await mkdir(cwd, { recursive: true });
  const git = {
    text(args: string[], { ok = [0] }: { ok?: number[] } = {}) {
      return new Promise<string>((resolve, reject) => {
        execFile("git", ["-c", "user.name=Writer", "-c", "user.email=writer@example.invalid", "-c", "core.hooksPath=/dev/null", ...args],
          { cwd, timeout: 10_000, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } },
          (error, stdout) => error && !ok.includes(Number(error.code)) ? reject(error) : resolve(stdout.trimEnd()));
      });
    },
  };
  await git.text(["init", "-b", "work", root]);
  await writeFile(join(root, ".gitignore"), teamHubIgnore);
  await writeFile(join(cwd, "Note.md"), "shared\n");
  await git.text(["add", "-A"]);
  await git.text(["commit", "-m", "Initial TeamHub rules"]);
  return git;
}

const carrierFor = (root: string) => new GitCarrier({
  root,
  clock: clock(),
  configDir: ".obsidian",
  deviceDir: async () => assert.fail("no device files needed"),
});

test("Git adds Orbit private folder rules to info/exclude once, leaves git add -A clean, and repairs a partial block", async t => {
  const root = await mkdtemp(join(tmpdir(), "orbit-exclude-add-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = await initTeamRepo(root);
  const exclude = join(root, ".git", "info", "exclude");
  const original = await readFile(exclude);
  const carrier = carrierFor(root);
  const signal = new AbortController().signal;

  assert.equal(await carrier.privateFolderProof(signal), "missing");
  assert.deepEqual(await readFile(exclude), original);

  assert.equal(await carrier.ensurePrivateFolderExcluded(signal), "excluded");
  const once = await readFile(exclude);
  assert.ok(once.subarray(0, original.length).equals(original));
  const onceText = once.toString("utf8");
  assert.equal(onceText.match(/# BEGIN Orbit private folders/g)?.length, 1);
  assert.equal(onceText.match(/# END Orbit private folders/g)?.length, 1);
  assert.ok(onceText.includes("/Orbit-Ob/private/"));
  assert.ok(onceText.includes("/Orbit/private/"));
  assert.equal(await readFile(join(root, ".gitignore"), "utf8"), teamHubIgnore);

  await mkdir(join(root, "Orbit-Ob", "private"), { recursive: true });
  await writeFile(join(root, "Orbit-Ob", "private", "chat.jsonl"), "secret\n");
  await git.text(["add", "-A"]);
  assert.equal(await git.text(["diff", "--cached", "--name-only"]), "");

  let opens = 0;
  assert.equal(await ensurePrivateFolder(async () => { opens++; return gitPrivateSession(git); }, signal), "excluded");
  assert.equal(opens, 1);
  assert.equal(await carrier.ensurePrivateFolderExcluded(signal), "excluded");
  assert.deepEqual(await readFile(exclude), once);

  const damaged = onceText.replace("/Orbit/private/\n", "") + "# tail without eol";
  await writeFile(exclude, damaged);
  assert.equal(await carrier.ensurePrivateFolderExcluded(signal), "excluded");
  const repaired = await readFile(exclude, "utf8");
  assert.equal(repaired.match(/# BEGIN Orbit private folders/g)?.length, 1);
  assert.equal(repaired.match(/# END Orbit private folders/g)?.length, 1);
  assert.ok(repaired.includes("/Orbit-Ob/private/"));
  assert.ok(repaired.includes("/Orbit/private/"));
  assert.ok(repaired.endsWith("# tail without eol"));
});

test("rule missing with a private file in the index, history, or a shallow clone refuses with the right reason and leaves info/exclude untouched", async t => {
  const signal = new AbortController().signal;

  const trackedRoot = await mkdtemp(join(tmpdir(), "orbit-exclude-tracked-"));
  t.after(() => rm(trackedRoot, { recursive: true, force: true }));
  const trackedGit = await initTeamRepo(trackedRoot);
  const trackedExclude = join(trackedRoot, ".git", "info", "exclude");
  await rm(trackedExclude, { force: true });
  await mkdir(join(trackedRoot, "Orbit-Ob", "private"), { recursive: true });
  await writeFile(join(trackedRoot, "Orbit-Ob", "private", "leak.jsonl"), "secret\n");
  await trackedGit.text(["add", "-f", "Orbit-Ob/private/leak.jsonl"]);
  assert.equal(await carrierFor(trackedRoot).privateFolderProof(signal), "missing");
  assert.equal(await carrierFor(trackedRoot).ensurePrivateFolderExcluded(signal), "tracked");
  await assert.rejects(lstat(trackedExclude), { code: "ENOENT" });

  const historyRoot = await mkdtemp(join(tmpdir(), "orbit-exclude-history-"));
  t.after(() => rm(historyRoot, { recursive: true, force: true }));
  const historyGit = await initTeamRepo(historyRoot);
  const historyExclude = join(historyRoot, ".git", "info", "exclude");
  const keepBytes = Buffer.from("# keep exact bytes\r\n*.bak");
  await writeFile(historyExclude, keepBytes);
  await mkdir(join(historyRoot, "Orbit-Ob", "private"), { recursive: true });
  await writeFile(join(historyRoot, "Orbit-Ob", "private", "old.jsonl"), "old\n");
  await historyGit.text(["add", "-f", "Orbit-Ob/private/old.jsonl"]);
  await historyGit.text(["commit", "-m", "Leak"]);
  await historyGit.text(["rm", "--cached", "Orbit-Ob/private/old.jsonl"]);
  await historyGit.text(["commit", "-m", "Remove"]);
  assert.equal(await carrierFor(historyRoot).privateFolderProof(signal), "missing");
  assert.equal(await carrierFor(historyRoot).ensurePrivateFolderExcluded(signal), "history");
  assert.deepEqual(await readFile(historyExclude), keepBytes);

  const shallowParent = await mkdtemp(join(tmpdir(), "orbit-exclude-shallow-"));
  t.after(() => rm(shallowParent, { recursive: true, force: true }));
  const origin = join(shallowParent, "origin");
  const shallow = join(shallowParent, "shallow");
  const originGit = await initTeamRepo(origin);
  await writeFile(join(origin, "Second.md"), "two\n");
  await originGit.text(["add", "Second.md"]);
  await originGit.text(["commit", "-m", "Second"]);
  await originGit.text(["clone", "-q", "--depth=1", "file://" + origin, shallow]);
  const shallowExclude = join(shallow, ".git", "info", "exclude");
  await rm(shallowExclude, { force: true });
  assert.equal(await carrierFor(shallow).privateFolderProof(signal), "missing");
  assert.equal(await carrierFor(shallow).ensurePrivateFolderExcluded(signal), "history");
  await assert.rejects(lstat(shallowExclude), { code: "ENOENT" });
});

test("info/exclude handles subfolders, metacharacters, linked worktrees, missing info dir, CRLF, negation, safety refusals, and concurrent calls", async t => {
  const signal = new AbortController().signal;

  const subRoot = await mkdtemp(join(tmpdir(), "orbit-exclude-sub-"));
  t.after(() => rm(subRoot, { recursive: true, force: true }));
  const subVault = join(subRoot, "Vault");
  const subGit = await initTeamRepo(subRoot, subVault);
  assert.equal(await ensurePrivateFolder(async () => gitPrivateSession(subGit), signal), "excluded");
  const subExclude = await readFile(join(subRoot, ".git", "info", "exclude"), "utf8");
  assert.ok(subExclude.includes("/Vault/Orbit-Ob/private/"));
  assert.ok(subExclude.includes("/Vault/Orbit/private/"));

  const metaRoot = await mkdtemp(join(tmpdir(), "orbit-exclude-meta-"));
  t.after(() => rm(metaRoot, { recursive: true, force: true }));
  const metaVault = join(metaRoot, "Vault[1]");
  const metaGit = await initTeamRepo(metaRoot, metaVault);
  assert.equal(await ensurePrivateFolder(async () => gitPrivateSession(metaGit), signal), "missing");
  const metaOnce = await readFile(join(metaRoot, ".git", "info", "exclude"), "utf8");
  assert.ok(metaOnce.includes("/Vault\\[1\\]/Orbit-Ob/private/"));
  assert.equal(await ensurePrivateFolder(async () => gitPrivateSession(metaGit), signal), "missing");
  assert.equal(await readFile(join(metaRoot, ".git", "info", "exclude"), "utf8"), metaOnce);
  assert.equal(metaOnce.match(/# BEGIN Orbit private folders/g)?.length, 1);

  const wtParent = await mkdtemp(join(tmpdir(), "orbit-exclude-wt-"));
  t.after(() => rm(wtParent, { recursive: true, force: true }));
  const mainRepo = join(wtParent, "main");
  const linkedRepo = join(wtParent, "linked");
  const mainGit = await initTeamRepo(mainRepo);
  await mainGit.text(["worktree", "add", "-b", "side", linkedRepo]);
  assert.equal(await carrierFor(linkedRepo).ensurePrivateFolderExcluded(signal), "excluded");
  assert.ok((await readFile(join(mainRepo, ".git", "info", "exclude"), "utf8")).includes("/Orbit-Ob/private/"));
  await mkdir(join(linkedRepo, "Orbit-Ob", "private"), { recursive: true });
  await writeFile(join(linkedRepo, "Orbit-Ob", "private", "chat.jsonl"), "secret\n");
  await mainGit.text(["-C", linkedRepo, "add", "-A"]);
  assert.equal(await mainGit.text(["-C", linkedRepo, "diff", "--cached", "--name-only"]), "");

  const noInfoRoot = await mkdtemp(join(tmpdir(), "orbit-exclude-noinfo-"));
  t.after(() => rm(noInfoRoot, { recursive: true, force: true }));
  await initTeamRepo(noInfoRoot);
  await rm(join(noInfoRoot, ".git", "info"), { recursive: true, force: true });
  assert.equal(await carrierFor(noInfoRoot).ensurePrivateFolderExcluded(signal), "excluded");
  assert.ok((await readFile(join(noInfoRoot, ".git", "info", "exclude"), "utf8")).includes("/Orbit-Ob/private/"));

  const crlfRoot = await mkdtemp(join(tmpdir(), "orbit-exclude-crlf-"));
  t.after(() => rm(crlfRoot, { recursive: true, force: true }));
  await initTeamRepo(crlfRoot);
  const crlfExclude = join(crlfRoot, ".git", "info", "exclude");
  const crlfBefore = "# existing\r\n*.tmp";
  await writeFile(crlfExclude, crlfBefore);
  assert.equal(await carrierFor(crlfRoot).ensurePrivateFolderExcluded(signal), "excluded");
  const crlfAfter = await readFile(crlfExclude, "utf8");
  assert.ok(crlfAfter.startsWith(crlfBefore + "\r\n# BEGIN Orbit private folders"));
  assert.ok(!crlfAfter.replaceAll("\r\n", "").includes("\n"));

  const roRoot = await mkdtemp(join(tmpdir(), "orbit-exclude-ro-"));
  t.after(async () => {
    await chmod(join(roRoot, ".git", "info", "exclude"), 0o644).catch(() => {});
    await rm(roRoot, { recursive: true, force: true });
  });
  await initTeamRepo(roRoot);
  const roExclude = join(roRoot, ".git", "info", "exclude");
  await writeFile(roExclude, "# locked\n");
  await chmod(roExclude, 0o444);
  assert.equal(await carrierFor(roRoot).ensurePrivateFolderExcluded(signal), "missing");
  assert.equal(await readFile(roExclude, "utf8"), "# locked\n");

  const linkParent = await mkdtemp(join(tmpdir(), "orbit-exclude-link-"));
  t.after(() => rm(linkParent, { recursive: true, force: true }));
  const linkRepo = join(linkParent, "repo");
  const outside = join(linkParent, "outside.txt");
  await initTeamRepo(linkRepo);
  await writeFile(outside, "untouched\n");
  const linkExclude = join(linkRepo, ".git", "info", "exclude");
  await rm(linkExclude, { force: true });
  await symlink(outside, linkExclude);
  assert.equal(await carrierFor(linkRepo).ensurePrivateFolderExcluded(signal), "missing");
  assert.ok((await lstat(linkExclude)).isSymbolicLink());
  assert.equal(await readFile(outside, "utf8"), "untouched\n");

  const outsideInfo = join(linkParent, "outside-info");
  await mkdir(outsideInfo, { recursive: true });
  const infoDir = join(linkRepo, ".git", "info");
  await rm(infoDir, { recursive: true, force: true });
  await symlink(outsideInfo, infoDir);
  assert.equal(await carrierFor(linkRepo).ensurePrivateFolderExcluded(signal), "missing");
  assert.ok((await lstat(infoDir)).isSymbolicLink());
  await assert.rejects(lstat(join(outsideInfo, "exclude")), { code: "ENOENT" });

  const negRoot = await mkdtemp(join(tmpdir(), "orbit-exclude-neg-"));
  t.after(() => rm(negRoot, { recursive: true, force: true }));
  const negGit = await initTeamRepo(negRoot);
  await writeFile(join(negRoot, ".gitignore"), teamHubIgnore + "!/Orbit-Ob/private/\n");
  await negGit.text(["add", ".gitignore"]);
  await negGit.text(["commit", "-m", "Negate private"]);
  const negCarrier = carrierFor(negRoot);
  assert.equal(await negCarrier.ensurePrivateFolderExcluded(signal), "missing");
  const negOnce = await readFile(join(negRoot, ".git", "info", "exclude"), "utf8");
  assert.equal(negOnce.match(/# BEGIN Orbit private folders/g)?.length, 1);
  assert.equal(await negCarrier.ensurePrivateFolderExcluded(signal), "missing");
  assert.equal(await readFile(join(negRoot, ".git", "info", "exclude"), "utf8"), negOnce);

  const raceRoot = await mkdtemp(join(tmpdir(), "orbit-exclude-race-"));
  t.after(() => rm(raceRoot, { recursive: true, force: true }));
  await initTeamRepo(raceRoot);
  await rm(join(raceRoot, ".git", "info", "exclude"), { force: true });
  const raceCarrier = carrierFor(raceRoot);
  const [a, b] = await Promise.all([
    raceCarrier.ensurePrivateFolderExcluded(signal),
    raceCarrier.ensurePrivateFolderExcluded(signal),
  ]);
  assert.deepEqual([a, b], ["excluded", "excluded"]);
  const raceText = await readFile(join(raceRoot, ".git", "info", "exclude"), "utf8");
  assert.equal(raceText.match(/# BEGIN Orbit private folders/g)?.length, 1);

  const hookRoot = await mkdtemp(join(tmpdir(), "orbit-exclude-hooks-"));
  t.after(() => rm(hookRoot, { recursive: true, force: true }));
  const hookGit = await initTeamRepo(hookRoot);
  const hookExclude = join(hookRoot, ".git", "info", "exclude");
  const hookBefore = await readFile(hookExclude);
  const events: string[] = [];
  let writtenBefore: Buffer | null | undefined, writtenAfter: Buffer | undefined;
  assert.equal(await ensurePrivateFolder(async () => {
    events.push("open");
    return gitPrivateSession(hookGit);
  }, signal, {
    onWritten(write) { events.push("written"); writtenBefore = write.before; writtenAfter = write.after; },
    onProven() { events.push("proven"); },
  }), "excluded");
  assert.deepEqual(events, ["open", "written", "open", "proven"]);
  assert.ok(writtenBefore && writtenBefore.equals(hookBefore));
  assert.ok(writtenAfter && writtenAfter.equals(await readFile(hookExclude)));
});
