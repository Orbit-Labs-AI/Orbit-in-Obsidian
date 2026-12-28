import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { comments } from "../kit/world/contracts/comments.ts";
import { changeTask, createTask, tasks } from "../kit/world/contracts/tasks.ts";
import { Orbit } from "../../src/kernel/index.ts";
import { modules } from "../kit/world/modules/index.ts";
import { host, setup } from "../kit/world/platform/desktop/node.ts";
import { carrier } from "../kit/world/carriers.ts";
import { seeded } from "../kit/world/world.ts";

const scratch = async (work: (root: string) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "orbit-real-"));
  try { await work(root); } finally { await rm(root, { recursive: true, force: true }); }
};

test("a real program killed again and again in the middle of its work keeps all it had confirmed", async context => scratch(async root => {
  const said: string[] = [], random = seeded(1);
  for (let life = 0; life < 6; life++) {
    const child = spawn(process.execPath, [join(import.meta.dirname, "../kit/world/busy.ts"), join(root, "vault"), join(root, "local")], { stdio: ["ignore", "pipe", "inherit"] });
    let text = "";
    const ended = new Promise(resolve => child.once("close", resolve));
    await new Promise<void>(resolve => child.stdout.setEncoding("utf8").on("data", (some: string) => { text += some; if (text.length > 200) resolve(); }));
    await new Promise(resolve => setTimeout(resolve, random() * 60));
    child.kill("SIGKILL");
    await ended;
    said.push(...text.slice(0, text.lastIndexOf("\n")).split("\n"));
  }
  const orbit = await Orbit.open(host(join(root, "vault"), join(root, "local")), modules, setup(join(root, "vault")));
  await orbit.caughtUp();
  await orbit.part("comments").start();
  await orbit.still();
  for (const line of said) {
    const [what, id, task] = line.split(" ") as [string, string, string];
    if (what === "linked") { strictEqual(orbit.store.table(comments).get(id)?.task, task); ok(orbit.store.table(tasks).get(task)); }
    else strictEqual(orbit.store.table(tasks).get(id)?.status, "done");
  }
  for (const one of orbit.store.table(comments).all()) if (one.task && orbit.store.table(tasks).get(one.task)?.status === "done") strictEqual(one.solved, true, "what had to follow has followed");
  deepStrictEqual((await orbit.store.check()).unread, []);
  await orbit.close();
  context.diagnostic(`6 kills, ${said.length} confirmations`);
}));

const git = promisify(execFile);
const missing = await git("git", ["--version"]).then(() => false, () => "Git is not installed here");
test("two clones that work apart merge in real Git without a conflict, also while files are joined", { skip: missing }, async context => scratch(async root => {
  const run = (folder: string, ...args: string[]) => git("git", ["-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=true", ...args], { cwd: folder });
  await run(root, "init", "--quiet", "--bare", "-b", "main", "hub");
  const folders = ["mac", "mini"].map(name => join(root, name)) as [string, string];
  await run(root, "clone", "--quiet", "hub", folders[0]);
  await writeFile(join(folders[0], "note.md"), "A note\n");
  await run(folders[0], "add", "."); await run(folders[0], "commit", "--quiet", "-m", "start"); await run(folders[0], "push", "--quiet", "origin", "HEAD:main");
  await run(root, "clone", "--quiet", "hub", folders[1]);
  const pushed = new Set<string>();
  const orbits = await Promise.all(folders.map((folder, i) => Orbit.open({ ...host(folder, join(root, `local${i}`)), carrier: carrier(path => pushed.has(path)) }, modules, setup(folder))));
  const { out: { id } } = await orbits[0]!.me.call(createTask, { title: "Shared" });
  const sync = async (i: number): Promise<void> => {
    await run(folders[i]!, "add", "-A"); await run(folders[i]!, "commit", "--quiet", "--allow-empty", "-m", `from ${i}`);
    await run(folders[i]!, "pull", "--quiet", "--no-rebase", "--no-edit", "origin", "main"); await run(folders[i]!, "push", "--quiet", "origin", "HEAD:main");
    for (const path of orbits[i]!.store.log.files.keys()) pushed.add(path);
    await orbits[i]!.caughtUp();
  };
  for (const i of [0, 1]) await sync(i);
  for (let round = 0; round < 3; round++) {
    for (let k = 0; k < 7; k++) for (const [i, orbit] of orbits.entries()) await orbit.me.call(changeTask, { id, ...(i ? { title: `Title ${round}.${k}` } : { due: `2027-01-${10 + k}` }) });
    for (const orbit of orbits) await orbit.store.saveNow();
    for (const i of [0, 1, 0]) await sync(i);
  }
  const [mac, mini] = orbits.map(orbit => orbit.store.table(tasks).get(id)!);
  deepStrictEqual([mac!.title, mac!.due], ["Title 2.6", "2027-01-16"]);
  deepStrictEqual(mini, mac);
  for (const orbit of orbits) { deepStrictEqual((await orbit.store.check()).unread, []); await orbit.close(); }
  strictEqual((await readFile(join(folders[1], "note.md"), "utf8")).trim(), "A note");
  const files = (await run(folders[0], "ls-files", "log")).stdout.trim().split("\n");
  ok(files.some(name => name.includes("/joined.")));
  context.diagnostic(`${files.length} files after 43 acts, ${(await run(folders[0], "log", "--merges", "--oneline")).stdout.trim().split("\n").length} merges`);
}));
