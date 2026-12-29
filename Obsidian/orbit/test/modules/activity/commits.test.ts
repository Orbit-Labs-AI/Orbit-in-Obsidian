import assert from "node:assert/strict";
import { test } from "node:test";
import { listActivity } from "../../../src/contracts/activity.ts";
import { vaultHistory, type VaultCommit, type VaultHistory } from "../../../src/contracts/services.ts";
import { offer, type Of, type Setup } from "../../../src/kernel/index.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";
import { activity, DAY, HOUR } from "./fixture.ts";

const quick = { timeout: 45_000 };

/** Git as it is seen through the provider: newest first by descent, and it counts how often a program would have begun. */
class History implements VaultHistory {
  readonly commits_: VaultCommit[] = [];
  readonly texts = new Map<string, string>();
  readonly count = { head: 0, commits: 0, read: 0, contents: 0, ended: 0 };
  add(id: string, at: number, name: string, ...changes: readonly { readonly path: string; readonly was?: string; readonly before?: string; readonly after?: string }[]): void {
    const keep = (text: string | undefined) => { if (text === undefined) return null; const key = `blob:${text}`; this.texts.set(key, text); return key; };
    this.commits_.unshift({ id, at, author: { name, email: `${name}@example.org` }, message: id, changes: changes.map(({ path, was, before, after }) => ({ path, was: was ?? null, before: keep(before), after: keep(after) })) });
  }
  async head() { this.count.head++; return this.commits_[0]?.id ?? null; }
  async *commits(_head: string, _after: string | null, signal: AbortSignal) {
    this.count.commits++;
    try { for (const one of this.commits_) { signal.throwIfAborted(); this.count.read++; yield one; } } finally { this.count.ended++; }
  }
  async *contents(ids: readonly string[]) { this.count.contents++; for (const id of ids) { const text = this.texts.get(id); yield text === undefined ? null : new TextEncoder().encode(text); } }
}
class GitDevice extends VaultDevice {
  readonly git = new History();
  team = true;
  override setup(): Setup { const base = super.setup(); return { ...base, workspace: { kind: this.team ? "team" : "solo", name: "" }, services: [...base.services ?? [], offer(vaultHistory, this.git)] }; }
}
/** Loaded before the first question: the clock of the test runs on while Node still reads a module from the disk. */
await Promise.all([import("../../../src/modules/document/index.ts"), import("../../../src/modules/activity/index.ts")]);
async function repository(team: boolean, fill: (git: History, now: number) => void) {
  const world = new World(51), device = new GitDevice(world, [activity], team ? "gh-ada" : "ada");
  device.team = team;
  fill(device.git, world.now);
  const orbit = await device.open();
  for (const part of ["document", "activity"]) await world.finish(orbit.part(part).start());
  await world.run(world.now + 1_000);
  const list = async (asked: Of<typeof listActivity.input> = {}, who: Pick<typeof orbit.me, "call"> = orbit.me) => (await world.finish(who.call(listActivity, { what: ["document"], ...asked }))).out;
  return { world, device, orbit, git: device.git, list };
}

test("in a team Git says who changed a note; no program begins before somebody looks, and it ends when nobody reads on", quick, async () => {
  const { world, git, list } = await repository(true, (git, now) => {
    git.add("c1", now - 3 * DAY, "Bo", { path: "Tides.md", after: "one" });
    git.add("c2", now - 2 * DAY, "Bo", { path: "Tides.md", before: "one", after: "two" }, { path: "Templates/Letter.md", after: "x" }, { path: "map.png", after: "x" });
    git.add("c3", now - DAY, "Cy", { path: "Guide/Tides.md", was: "Tides.md", before: "two", after: "two" }, { path: "Old.md", before: "x" });
  });
  assert.deepEqual([git.count.head, git.count.commits], [0, 0]);
  const { lines, next, missing } = await list({ each: true });
  assert.deepEqual(lines.map(one => [one.by?.person, one.says.en, one.path, one.from]), [["Cy", "Deleted", "Old.md", "others"], ["Bo", "Edited", "Tides.md", "others"], ["Bo", "Created", "Tides.md", "others"]]);
  assert.deepEqual([next, missing], [null, []]);
  assert.equal((await list({ each: true, what: ["document.moved"] })).lines[0]!.path, "Guide/Tides.md");
  await world.run(world.now + 31_000);
  assert.equal(git.count.ended, git.count.commits);
});

test("page by page every change stands once, also where a clock was wrong, and a page reads no further than it has to", quick, async () => {
  const { git, list } = await repository(true, (git, now) => {
    for (let n = 0; n < 400; n++) git.add(`c${n}`, now - 30 * DAY + n * HOUR + (n % 7 === 3 ? 5 * HOUR : 0), "Bo", { path: `${n % 90}.md`, ...n >= 90 && { before: `t${n - 90}` }, after: `t${n}` });
  });
  const found: string[] = [];
  for (let before: string | null = null; ;) {
    const page: Awaited<ReturnType<typeof list>> = await list({ each: true, limit: 60, ...before && { before } });
    found.push(...page.lines.map(one => one.line));
    if (found.length === 60) assert.ok(git.count.read < 400, "the first page doesn’t read them all");
    if (!(before = page.next)) break;
  }
  assert.deepEqual([found.length, new Set(found).size], [400, 400]);
});

test("a change of properties alone is no line, and an agent hears nothing of a private note", quick, async () => {
  const { orbit, git, list } = await repository(true, (git, now) => {
    git.add("c1", now - 2 * DAY, "Bo", { path: "A.md", before: "---\nstatus: open\n---\nThe same.", after: "---\nstatus: done\n---\nThe same.\n" }, { path: "B.md", before: "The old one", after: "The new one" });
    git.add("c2", now - DAY, "Bo", { path: "private/Diary.md", after: "x" });
  });
  assert.deepEqual((await list({ each: true })).lines.map(one => one.path), ["private/Diary.md", "B.md"]);
  assert.equal(git.count.contents, 1, "asked for in one batch");
  assert.deepEqual((await list({ each: true }, orbit.as({ person: "gh-ada", agent: { id: "alphaino" } }, "agent"))).lines.map(one => one.path), ["B.md"]);
});

test("alone Git only tells of the time before this device kept its own record, and names nobody", quick, async () => {
  const { world, device, git, list } = await repository(false, (git, now) => { git.add("c1", now - 9 * DAY, "Somebody", { path: "A.md", after: "one" }); });
  device.vault.seed("A.md", "one");
  device.vault.edit("A.md", "two", { is: "typed" });
  await world.run(world.now + 31_000);
  git.add("c2", world.now, "Somebody", { path: "A.md", before: "one", after: "two" });
  const { lines } = await list({ each: true });
  assert.deepEqual(lines.map(one => [one.says.en, one.by?.person ?? null]), [["Edited", "ada"], ["Created", null]]);
  assert.equal(JSON.stringify(lines).includes("Somebody"), false);
});
