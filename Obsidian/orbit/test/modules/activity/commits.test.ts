import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { listActivity, markSeen, type Listed } from "../../../src/contracts/activity.ts";
import { vaultHistory, type VaultCommit, type VaultHistory } from "../../../src/contracts/services.ts";
import { offer, Refusal, type Of, type Origin, type Setup } from "../../../src/kernel/index.ts";
import { World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { documentEntry, sharedRegister, VaultDevice } from "../document/harness.ts";
import { activity, activityPage, DAY, HOUR } from "./fixture.ts";

const quick = { timeout: 45_000 }, sync: Origin = { is: "carrier" }, typed: Origin = { is: "typed" };
interface Was { readonly path: string; readonly was?: string; readonly before?: string; readonly after?: string }

/** Git as its provider shows it: newest first by descent. It counts how often a program would have begun. */
class History {
  readonly all: VaultCommit[] = [];
  readonly texts = new Map<string, string>();
  readonly count = { head: 0, commits: 0, read: 0, contents: 0, ended: 0 };
  broken = false;
  /** As the engine fails, in its own words. */
  kind: string | null = null;
  add(id: string, at: number, name: string, ...changes: readonly Was[]): void { this.from(id, at, { name, email: `${name.toLowerCase()}@example.org` }, ...changes); }
  from(id: string, at: number, author: VaultCommit["author"], ...changes: readonly Was[]): void {
    const keep = (text: string | undefined) => { if (text === undefined) return null; const key = `blob:${text}`; this.texts.set(key, text); return key; };
    this.all.unshift({ id, at, author, message: id, changes: changes.map(({ path, was, before, after }) => ({ path, was: was ?? null, before: keep(before), after: keep(after) })) });
  }
  readonly service: VaultHistory = {
    head: async () => { this.count.head++; if (this.kind) throw Object.assign(new Error(`Git: ${this.kind} (rev-parse, exit 128)`), { name: "GitError", kind: this.kind }); if (this.broken) throw new Refusal("failed", { zh: "Git 没有回答。", en: "Git did not answer." }); return this.all[0]?.id ?? null; },
    self: async () => ({ name: "Ada", email: "ada@example.org" }),
    commits: (_head, _after, signal) => this.#commits(signal),
    contents: ids => this.#contents(ids),
  };
  async *#commits(signal: AbortSignal) {
    this.count.commits++;
    try { for (const one of [...this.all]) { signal.throwIfAborted(); this.count.read++; yield one; } } finally { this.count.ended++; }
  }
  async *#contents(ids: readonly string[]) { this.count.contents++; for (const id of ids) { const text = this.texts.get(id); yield text === undefined ? null : new TextEncoder().encode(text); } }
}
class GitDevice extends VaultDevice {
  readonly git = new History();
  readonly #team: boolean;
  constructor(world: World, team: boolean) { super(world, [activity], team ? "gh-ada" : "ada", team ? sharedRegister : documentEntry); this.#team = team; }
  override setup(): Setup { const base = super.setup(); return { ...base, workspace: { kind: this.#team ? "team" : "solo", name: "" }, services: [...base.services ?? [], offer(vaultHistory, this.git.service)] }; }
}
async function repository(team: boolean, fill: (git: History, now: number) => void) {
  const world = new World(51), device = new GitDevice(world, team);
  fill(device.git, world.now);
  const orbit = await device.open();
  await world.finish(orbit.part("activity").start());
  await world.run(world.now + 1_000);
  const list = async (asked: Of<typeof listActivity.input> = {}, who: Pick<typeof orbit.me, "call"> = orbit.me) => {
    const asks = who.call(listActivity, { what: ["document"], each: true, git: true, ...asked });
    await world.run(world.now + 1_000);
    const answer = (await asks).out;
    assert.deepEqual(orbit.problems.map(one => [one.where, String(one.error)]), []);
    return answer;
  };
  return { world, orbit, git: device.git, files: device.vault, list, rest: () => world.run(world.now + 31_000) };
}
const told = (lines: readonly Listed[]) => lines.map(one => [one.by?.person ?? null, one.says.en, one.path, one.from]);

test("in a team Git says who changed a note; no program begins before somebody looks, and it ends when nobody reads on", { ...quick, tags: ["activity.history-catchup"] }, async () => {
  const { git, list, rest } = await repository(true, (git, now) => {
    git.add("c1", now - 3 * DAY, "Bo", { path: "Tides.md", after: "one" });
    git.add("c2", now - 2 * DAY, "Bo", { path: "Tides.md", before: "one", after: "two" }, { path: "Templates/Letter.md", after: "x" }, { path: "map.png", after: "x" });
    git.add("c3", now - DAY, "Cy", { path: "Old.md", before: "x" });
  });
  await list({ git: false });
  assert.deepEqual([git.count.head, git.count.commits], [0, 0], "what asks by itself, such as notify, starts nothing");
  const { lines, next, missing } = await list();
  assert.deepEqual(told(lines), [["git:Cy", "Deleted", "Old.md", "others"], ["git:Bo", "Edited", "Tides.md", "others"], ["git:Bo", "Created", "Tides.md", "others"]]);
  assert.deepEqual([next, missing], [null, []]);
  await rest();
  assert.equal(git.count.ended, git.count.commits);
});

test("one’s own commits stay out in a team, by the address under which Git writes here or the one of GitHub", { ...quick, tags: ["activity.history-catchup"] }, async () => {
  const { list } = await repository(true, (git, now) => {
    const by = (id: string, ago: number, name: string, email: string) => git.from(id, now + ago, { name, email }, { path: `${id}.md`, after: id });
    by("before", -DAY, "Ada", "ADA@example.org");
    by("others", 500, "Bo", "7+bo@users.noreply.github.com");
    by("mine", 600, "Ada L.", "ada@example.org");
    by("github", 700, "Ada L.", "12345+Ada@users.noreply.github.com");
  });
  assert.deepEqual(told((await list()).lines), [["git:Bo", "Created", "others.md", "others"], ["gh-ada", "Created", "before.md", "outside"]], "only what is older than the record of this device");
});

test("page by page every change stands once, also where a clock was wrong, and a page reads no further than it has to", { ...quick, tags: ["activity.history-catchup", "activity.partial-history"] }, async () => {
  const { git, list } = await repository(true, (git, now) => {
    for (let n = 0; n < 900; n++) git.add(`c${n}`, now - 60 * DAY + n * HOUR + (n % 7 === 3 ? 5 * HOUR : 0), "Bo", { path: `${n % 90}.md`, ...n >= 90 && { before: `t${n - 90}` }, after: `t${n}` });
  });
  const found: string[] = [];
  for (let before: string | null = null; ;) {
    const page: Awaited<ReturnType<typeof list>> = await list({ limit: 60, ...before && { before } });
    found.push(...page.lines.map(one => one.line));
    if (found.length === 60) assert.ok(git.count.read < 400, `the first page has read ${git.count.read} of 900`);
    if (!(before = page.next)) break;
  }
  assert.deepEqual([found.length, new Set(found).size, git.count.commits], [900, 900, 1]);
});

test("a change of properties alone is no line, all texts of a page are asked for at once, and an agent hears nothing of a private note", { ...quick, tags: ["activity.aggregate"] }, async () => {
  const { orbit, git, list } = await repository(true, (git, now) => {
    git.add("c1", now - 2 * DAY, "Bo", { path: "A.md", before: "---\nstatus: open\n---\nThe same.", after: "---\nstatus: done\n---\nThe same.\n" }, { path: "B.md", before: "The old one", after: "The new one" });
    git.add("c2", now - DAY, "Bo", { path: "private/Diary.md", before: "x", after: "y" });
    git.add("c3", now - DAY, "Bo", { path: "Was/private/Letter.md", before: "x" });
  });
  assert.deepEqual((await list()).lines.map(one => [one.path, one.private]), [["Was/private/Letter.md", true], ["private/Diary.md", true], ["B.md", false]]);
  assert.equal(git.count.contents, 1);
  assert.deepEqual((await list({}, orbit.as({ person: "gh-ada", agent: { id: "alphaino" } }, "agent"))).lines.map(one => one.path), ["B.md"]);
});

test("a note stands under the name it has today, also where it was moved twice, and that it was moved is told only when asked for", { ...quick, tags: ["activity.aggregate"] }, async () => {
  const { orbit, list } = await repository(true, (git, now) => {
    git.add("c1", now - 5 * DAY, "Bo", { path: "private/Tides.md", after: "one" });
    git.add("c2", now - 4 * DAY, "Bo", { path: "Tides.md", was: "private/Tides.md", before: "one", after: "one" });
    git.add("c3", now - 3 * DAY, "Cy", { path: "Guide/Tides.md", was: "Tides.md", before: "one", after: "one, and more" });
    git.add("c4", now - 2 * DAY, "Bo", { path: "Tides.md", after: "another note" });
  });
  assert.deepEqual(told((await list()).lines), [["git:Bo", "Created", "Tides.md", "others"], ["git:Cy", "Edited", "Guide/Tides.md", "others"], ["git:Bo", "Created", "Guide/Tides.md", "others"]]);
  assert.deepEqual(told((await list({ what: ["document.moved"] })).lines), [["git:Bo", "Moved or renamed", "Guide/Tides.md", "others"]]);
  const heard = (await list({}, orbit.as({ person: "gh-ada", agent: { id: "alphaino" } }, "agent"))).lines;
  assert.deepEqual(heard.map(one => [one.says.en, one.path]), [["Created", "Tides.md"], ["Edited", "Guide/Tides.md"]], "what a note was while it was private an agent doesn’t hear");
});

test("what came in is told once: by whoever committed it, as his own other device, or as another device where no commit explains it", { ...quick, tags: ["activity.history-catchup"] }, async () => {
  const { world, orbit, git, files, list, rest } = await repository(true, () => {});
  const paths = ["Bo.md", "Mine.md", "Mine, long ago.md", "Phone.md"];
  for (const path of paths) files.seed(path, "before");
  await world.finish(orbit.me.call(markSeen, { arrived: (await list()).arrived }));
  world.now += HOUR;
  git.add("c1", world.now - 2 * DAY, "Bo", { path: "Bo.md", before: "before", after: "after" });
  git.add("c2", world.now - DAY, "Ada", { path: "Mine, long ago.md", before: "before", after: "after" });
  git.add("c3", world.now - HOUR / 2, "Ada", { path: "Mine.md", before: "before", after: "after" });
  for (const path of paths) files.edit(path, "after", sync);
  await rest();
  const { lines } = await list();
  assert.deepEqual(told(lines).sort(), [["git:Bo", "Edited", "Bo.md", "others"], ["gh-ada", "Edited", "Mine.md", "mine"], ["gh-ada", "Edited", "Mine, long ago.md", "mine"], [null, "Edited", "Phone.md", "away"]].sort());
  assert.ok(lines.every(one => one.fresh), "Bo wrote it before the last visit, but it has come only now");
  assert.deepEqual(told((await list({ git: false })).lines).map(one => one[3]), ["away", "away", "away", "away"], "without Git this device says what it knows");
});

async function slowGit(t: TestContext) {
  const { world, orbit, git, files, rest } = await repository(true, (git, now) => {
    git.add("c1", now - DAY, "Bo", { path: "Tides.md", after: "one" });
  });
  const author = Promise.withResolvers<VaultCommit["author"] | null>();
  t.mock.method(git.service, "self", () => author.promise);
  files.edit("Harbour.md", "x", sync);
  await rest();
  const dom = domHost(), end = new AbortController();
  t.after(async () => { author.resolve(null); end.abort(); dom.dispose(); await world.finish(orbit.close()); });
  const show = await activityPage(world, orbit, dom, end.signal);
  const pending = (await show()).textContent!;
  assert.match(pending, /Harbour/);
  assert.match(pending, /Git is still being read/);
  assert.doesNotMatch(pending, /Activity could not be read|the callback is over|Tides/);
  return { world, show, git, author };
}

test("the open Activity page keeps local records visible until slow Git history joins them", { ...quick, tags: ["activity.delivery-retry"] }, async t => {
  const { show, git, author } = await slowGit(t);
  author.resolve(null);
  const complete = (await show()).textContent!;
  assert.match(complete, /Harbour/);
  assert.match(complete, /Tides/);
  assert.doesNotMatch(complete, /still being read|could not be read/);
  assert.deepEqual([git.count.head, git.count.commits], [2, 1]);
});

test("the open Activity page offers a retry instead of saying Git is still loading after the final wait", { ...quick, tags: ["activity.delivery-retry"] }, async t => {
  const { world, show, git, author } = await slowGit(t);
  await world.run(world.now + 11_000);
  const el = await show(), stopped = el.textContent!;
  assert.match(stopped, /Harbour/);
  assert.doesNotMatch(stopped, /still being read|the callback is over/);
  assert.match(stopped, /Git.*timed out/);
  assert.equal(git.count.head, 2);
  const retry = [...el.querySelectorAll("button")].find(button => button.textContent === "Try again");
  assert.ok(retry);
  author.resolve(null);
  retry.click();
  const recovered = (await show()).textContent!;
  assert.match(recovered, /Tides/);
  assert.doesNotMatch(recovered, /timed out|still being read|could not be read/);
});

test("Git that fails is named, and what this device has noted stands there all the same", { ...quick, tags: ["activity.delivery-retry"] }, async () => {
  const { world, git, files, list, rest } = await repository(true, () => {});
  files.edit("Phone.md", "x", sync);
  await world.run(world.now + 1_000);
  files.create("Tides.md", "x", typed);
  await rest();
  git.broken = true;
  const { lines, missing } = await list();
  assert.deepEqual(told(lines), [["gh-ada", "Created", "Tides.md", "here"], [null, "Edited", "Phone.md", "away"]]);
  assert.deepEqual(missing.map(({ source, why }) => [source, /Git (没有回答|did not answer)/.test(why)]), [["activity.commits", true]]);
});

test("alone Git only tells of the time before this device kept its own record, is asked only by who reads that far, and names nobody", { ...quick, tags: ["activity.history-catchup"] }, async () => {
  const { world, git, files, list, rest } = await repository(false, (git, now) => {
    git.add("c1", now - 9 * DAY, "Somebody", { path: "A.md", after: "one" });
    git.add("c2", now - 8 * DAY, "Ada", { path: "A.md", before: "one", after: "two" });
    git.add("c3", now - HOUR, "Ada", { path: "From the laptop.md", after: "x" });
  });
  files.create("From the laptop.md", "x", sync);
  for (let n = 0; n < 120; n++) files.create(`${n}.md`, "x", typed);
  await rest();
  git.add("c4", world.now, "Ada", { path: "0.md", after: "x" });
  const first = await list({ limit: 100 });
  assert.deepEqual([first.lines.length, git.count.head], [100, 0], "a page that is full needs no program");
  const rest_ = await list({ limit: 100, before: first.next! });
  assert.deepEqual(told(rest_.lines.slice(-3)), [["ada", "Created", rest_.lines.at(-3)!.path, "here"], ["ada", "Edited", "A.md", "outside"], [null, "Created", "A.md", "outside"]]);
  assert.deepEqual([rest_.lines.length, JSON.stringify([first, rest_]).includes("Somebody")], [23, false]);
  assert.deepEqual(told([...first.lines, ...rest_.lines]).filter(one => one[2] === "From the laptop.md"), [["ada", "Created", "From the laptop.md", "mine"]], "what has come in since then is told once");
});

test("alone a Git that isn't set up is nobody's failure, and what really fails is named in words rather than in the engine's", { ...quick, tags: ["activity.delivery-retry"] }, async () => {
  /** Further back than any record of this device, where alone Git is asked. */
  const far = `${new Date(0).toISOString()} x`;
  for (const kind of ["not-repository", "subfolder", "no-git", "too-old"]) {
    const { git, list } = await repository(false, () => {});
    git.kind = kind;
    const { missing } = await list({ before: far });
    assert.deepEqual([git.count.head, missing], [1, []], `alone ${kind} is ordinary`);
  }
  const alone = await repository(false, () => {});
  alone.git.kind = "damaged";
  const hurt = (await alone.list({ before: far })).missing;
  assert.deepEqual([alone.git.count.head, hurt.map(({ source, why }) => [source, /损坏|damaged/.test(why), /GitError|exit 128/.test(why)])], [1, [["activity.commits", true, false]]]);
  const team = await repository(true, () => {});
  team.git.kind = "not-repository";
  const wanted = (await team.list()).missing;
  assert.deepEqual([team.git.count.head, wanted.map(({ source, why }) => [source, /不是 Git 仓库|isn't a Git repository/.test(why), /GitError|exit 128/.test(why)])], [1, [["activity.commits", true, false]]]);
});
