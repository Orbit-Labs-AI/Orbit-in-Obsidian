import assert from "node:assert/strict";
import { test } from "node:test";
import { net, secrets, surroundings, type Net, type Secrets, type Surroundings } from "../../../src/contracts/services.ts";
import { screens } from "../../../src/ui/index.ts";
import type { Screens } from "../../../src/ui/host.ts";
import { createProject, listProjects } from "../../../src/contracts/project.ts";
import { changed, connection, forgeModule, gitHubEntry, readGitHub } from "../../../src/contracts/forge.ts";
import { checkRequests, getHead, rememberCheck, news, requests, pulls, newsKinds, tellNews, watchByItself } from "../../../src/contracts/forge-act.ts";
import { inboxModule, listWaiting, waiting } from "../../../src/contracts/inbox.ts";
import { happened } from "../../../src/contracts/activity.ts";
import { openItem } from "../../../src/contracts/detail.ts";
import { offer, updateSettings, type Gesture, type Module } from "../../../src/kernel/index.ts";
import { Orbit } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";
import { news as notifyNews } from "../../../src/modules/notify/news.ts";
import { pullTransitions } from "../../../src/modules/forge/asked.ts";
import { FakeGitHub, issue, repo, response } from "./fake-github.ts";

type SearchRow = ReturnType<typeof issue> & { number: number };
type OwnNode = Record<string, unknown>;

interface Harness {
  world: World;
  device: Device;
  orbit: Orbit;
  fake: FakeGitHub;
  raw: Map<string, string>;
  calls: { path: string; method: string; auth: string; body: string }[];
  searchRows: SearchRow[];
  ownNodes: OwnNode[];
  limitWhen: { value: string | null };
  front: { value: boolean };
  setFront(on: boolean): void;
  settle<T>(work: PromiseLike<T>): Promise<T>;
  run(ms: number): Promise<void>;
  connect(token?: string): Promise<string>;
  inboxEntries(): Promise<readonly { entry: string; kind: string; item: string; title: string; from: unknown; private: boolean }[]>;
}

async function harness(opts: { repos?: string[]; workspace?: "solo" | "team"; form?: "computer" | "phone" | "tablet"; front?: boolean; reposInProject?: boolean } = {}): Promise<Harness> {
  const world = new World(), fake = new FakeGitHub(), raw = new Map<string, string>();
  const modules: Module[] = [
    ...taskModules,
    { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
    { of: forgeModule, load: () => import("../../../src/modules/forge/index.ts") },
  ];
  const form = opts.form ?? "computer";
  const front = { value: opts.front ?? false };
  const fakeWin = {
    document: { get visibilityState() { return front.value ? "visible" : "hidden"; }, hasFocus: () => front.value },
    hasFocus: () => front.value,
  };
  const screenService = { here: { win: { peek: () => fakeWin } } } as unknown as Screens;
  const surroundingsService: Surroundings = {
    platform: form === "computer" ? "mac" : form === "tablet" ? "tablet" : "phone",
    system: form === "computer" ? "mac" : "ios", form, macKeys: form === "computer",
    language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier: null,
  };
  const calls: Harness["calls"] = [];
  const state = { searchRows: [] as SearchRow[], ownNodes: [] as OwnNode[], limitWhen: { value: null as string | null } };
  const netService: Net = {
    get online() { return fake.online; }, streams: true,
    fetch: (req, signal) => fake.controller.service.fetch(req, signal),
    open: async (req, signal) => {
      const url = new URL(req.url);
      const rawBody = typeof req.body === "function" ? req.body() : req.body;
      const bodyText = typeof rawBody === "string" ? rawBody : rawBody ? new TextDecoder().decode(rawBody) : "";
      calls.push({ path: url.pathname + url.search, method: req.method ?? "GET", auth: String(req.headers?.authorization ?? ""), body: bodyText });
      if (url.origin !== "https://api.github.com") return response(404);
      if (url.pathname === "/search/issues") {
        const q = url.searchParams.get("q") ?? "";
        if (state.limitWhen.value && q.includes(state.limitWhen.value))
          return response(403, { message: "API rate limit exceeded" }, { "x-ratelimit-remaining": "0", "retry-after": "60" });
        const wanted = [...q.matchAll(/repo:([^\s]+)/g)].map(m => m[1]!.toLowerCase());
        const matching = state.searchRows.filter(row => wanted.some(r => row.repository_url.toLowerCase() === `https://api.github.com/repos/${r}`));
        const page = Number(url.searchParams.get("page") ?? 1), per = Number(url.searchParams.get("per_page") ?? 50);
        return response(200, { total_count: matching.length, items: matching.slice((page - 1) * per, page * per) });
      }
      if (url.pathname === "/graphql" && bodyText.includes("type:ISSUE")) {
        const data = JSON.parse(bodyText) as { query?: string };
        if (!data.query?.includes("mutation")) return response(200, { data: { search: { nodes: state.ownNodes } } });
      }
      return fake.controller.service.open(req, signal);
    },
  };
  const vault: Secrets = { get: async key => raw.get(key), set: async (key, value) => { if (value === null) raw.delete(key); else raw.set(key, value); } };
  const device = new Device(world, modules, "ada");
  const settle = async <T,>(work: PromiseLike<T>): Promise<T> => {
    let done = false, value: T | undefined, error: unknown;
    void Promise.resolve(work).then(v => { value = v; done = true; }, e => { error = e; done = true; });
    for (let i = 0; i < 400 && !done; i++) await world.run(world.now + 5);
    if (!done) throw error ?? new Error("work did not settle");
    if (error) throw error;
    return value as T;
  };
  let orbit: Orbit;
  const setup = () => ({
    ...device.setup(), workspace: { kind: opts.workspace ?? "solo" as const, name: opts.workspace === "team" ? "Team" : "" },
    environment: { device: form === "computer" ? "computer" as const : "phone" as const },
    services: [offer(net, netService), offer(secrets, vault), offer(surroundings, surroundingsService), offer(screens, screenService)],
  });
  orbit = await settle(Orbit.open(device.host(), modules, setup()));
  await settle(orbit.caughtUp());
  const h: Harness = {
    world, device, get orbit() { return orbit; }, fake, raw, calls,
    searchRows: state.searchRows, ownNodes: state.ownNodes, limitWhen: state.limitWhen, front,
    setFront(on) { front.value = on; },
    settle,
    run: ms => world.run(world.now + ms),
    async connect(token = "synthetic-first-entry") {
      let load: (() => Promise<{ change(t: string | null, s: unknown, p?: Gesture): Promise<{ login?: string; problem?: string }> }>) | undefined;
      const stop = orbit.me.items(gitHubEntry, items => { load = items[0]?.load as typeof load; });
      await world.run(world.now + 10);
      stop();
      const entry = await settle(load!());
      const result = await settle(entry.change(token, orbit.me, orbit.press()));
      if (!result.login) throw new Error("connect failed: " + String(result.problem));
      return result.login;
    },
    async inboxEntries() {
      const { out } = await settle(orbit.me.call(listWaiting, { of: "waiting" }));
      return out.entries.filter(e => e.kind === "review");
    },
  };
  if (opts.reposInProject !== false) {
    const repos = opts.repos ?? [repo];
    await settle(orbit.me.call(createProject, { name: "Tools", repositories: repos }));
  }
  return h;
}

const searchRow = (number: number, ownerRepo = repo, title = `Review #${number}`, author = "sam", updated = "2026-12-29T10:00:00Z"): SearchRow => ({
  ...issue(number, true), number, title, user: { login: author }, updated_at: updated,
  repository_url: "https://api.github.com/repos/" + ownerRepo,
});

const ownNode = (number: number, over: OwnNode = {}, ownerRepo = repo, author = "alice"): OwnNode => ({
  number, title: "Own pull " + number, state: "OPEN", headRefOid: "a".repeat(40),
  reviewDecision: "REVIEW_REQUIRED", author: { login: author }, repository: { nameWithOwner: ownerRepo },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] }, ...over,
});

const sha = "c".repeat(40);

test("check-requests groups six repositories per search, throttles five minutes and puts reviews in Inbox until gone", { tags: ["forge.alerts"] }, async t => {
  const repos = Array.from({ length: 14 }, (_, i) => `owner/r${i}`);
  const h = await harness({ repos });
  t.after(() => h.settle(h.orbit.close()));
  for (let i = 0; i < 14; i++) h.searchRows.push(searchRow(100 + i, repos[i]!, `Title ${i}`, i % 2 ? "sam" : "kim", `2026-12-29T10:0${i}:00Z`));
  await h.connect();
  assert.equal(h.searchRows.length, 14);
  const first = (await h.settle(h.orbit.me.call(checkRequests, {}))).out;
  assert.deepEqual(first, { asked: true });
  const searches = h.calls.filter(c => c.path.startsWith("/search/issues"));
  assert.equal(searches.length, 3, "14 repositories make 3 groups of at most 6");
  assert.equal(new URLSearchParams(searches[0]!.path.split("?")[1]).get("q")?.match(/repo:/g)?.length, 6);
  assert.ok(searches.every(c => decodeURIComponent(c.path).includes("review-requested:@me") && decodeURIComponent(c.path).includes("is:pr")));

  const second = (await h.settle(h.orbit.me.call(checkRequests, {}))).out;
  assert.deepEqual(second, { asked: false });
  assert.equal(h.calls.filter(c => c.path.startsWith("/search/issues")).length, 3, "within five minutes GitHub is not asked again");

  const entries = await h.inboxEntries();
  assert.equal(entries.length, 14);
  assert.ok(entries.every(e => e.kind === "review" && e.from === null && e.private === true && e.item.startsWith("github:owner/r")));
  assert.ok(entries.every(e => !("person" in (e.from ?? {}))));

  let sources: { id: string; code?: { opens?: (one: unknown) => { by: unknown; input: { item: string } } } }[] = [];
  const stop = h.orbit.me.items(waiting, items => { sources = items as unknown as typeof sources; });
  await h.run(20);
  const mine = sources.find(s => s.id === "forge.waiting");
  assert.ok(mine);
  const src = mine.code ?? await h.settle((mine as unknown as { load(): Promise<NonNullable<typeof mine.code>> }).load());
  const opened = src.opens!(entries[0])!;
  assert.equal(opened.by, openItem);
  assert.equal((opened.by as { id: string }).id, "detail.open");
  assert.equal(opened.input.item, entries[0]!.item);
  stop();

  let latest = entries.length;
  const unwatch = h.orbit.me.answer(listWaiting, { of: "waiting" }, answer => { latest = answer.entries.filter(e => e.kind === "review").length; });
  await h.run(50);
  assert.equal(latest, 14);
  h.searchRows.splice(0, 5);
  await h.run(301_000);
  await h.settle(h.orbit.me.call(checkRequests, {}));
  assert.equal((await h.inboxEntries()).length, 9);
  await h.run(50);
  assert.equal(latest, 9, "gone from the list means gone from a live Inbox view");
  unwatch();
});

test("transitions are collab.js pullTransitions; first look is no news; activity.happened is newest first, 14 days, 50 rows and tells through tellNews", { tags: ["forge.alerts"] }, async t => {
  const s = { state: "open", sha: sha }, p = { ...s, decisionSeen: true, checksSeen: true };
  assert.deepEqual(pullTransitions({ ...p, state: "open" }, { ...s, state: "merged" }), ["merged"]);
  assert.deepEqual(pullTransitions({ ...p, state: "merged" }, { ...s, state: "merged" }), []);
  assert.deepEqual(pullTransitions({ ...p, decision: "none" }, { ...s, decision: "approved" }), ["approved"]);
  assert.deepEqual(pullTransitions({ ...p, decision: "none" }, { ...s, decision: "changes" }), ["changes"]);
  assert.deepEqual(pullTransitions({ ...p, decisionSeen: false, decision: "none" }, { ...s, decision: "approved" }), []);
  assert.deepEqual(pullTransitions({ ...p, checks: "failure", sha: s.sha }, { ...s, checks: "failure" }), []);
  assert.deepEqual(pullTransitions({ ...p, checks: "failure", sha: "e".repeat(40) }, { ...s, checks: "failure" }), ["failed"]);
  assert.deepEqual(pullTransitions({ ...p, checksSeen: false, checks: "success" }, { ...s, checks: "failure" }), []);

  const h = await harness();
  t.after(() => h.settle(h.orbit.close()));
  await h.connect();
  h.ownNodes.push(ownNode(7));
  await h.settle(h.orbit.me.call(checkRequests, {}));
  assert.equal([...h.orbit.me.all(news)].length, 0, "the first look at a pull request is no news");
  assert.equal([...h.orbit.me.all(pulls)].length, 1);

  h.ownNodes[0] = ownNode(7, { reviewDecision: "APPROVED" });
  await h.run(301_000);
  await h.settle(h.orbit.me.call(checkRequests, {}));
  h.ownNodes[0] = ownNode(7, { reviewDecision: "CHANGES_REQUESTED" });
  await h.run(301_000);
  await h.settle(h.orbit.me.call(checkRequests, {}));
  h.ownNodes[0] = ownNode(7, { reviewDecision: "CHANGES_REQUESTED", state: "MERGED" });
  await h.run(301_000);
  await h.settle(h.orbit.me.call(checkRequests, {}));

  const kinds = [...h.orbit.me.all(news)].map(r => r.kind).sort();
  assert.deepEqual(kinds, ["approved", "changes", "merged"]);

  let gifts: { id: string; data: { tells?: unknown }; code?: { read: (l: unknown, a: unknown) => { lines: never[]; end: boolean } }; load(): Promise<{ read: (l: unknown, a: unknown) => { lines: Record<string, unknown>[]; end: boolean } }> }[] = [];
  const stop = h.orbit.me.items(happened, items => { gifts = items as unknown as typeof gifts; });
  await h.run(20);
  const gift = gifts.find(g => g.id === "forge.happened")!;
  assert.equal(gift.data.tells, tellNews);
  const source = gift.code ?? await gift.load();
  const ask = { before: null, until: null, record: null, visit: null, most: 50 };
  const page = source.read(h.orbit.me, ask);
  assert.deepEqual(page.lines.map((l: { event: string }) => l.event), ["forge.merged", "forge.changes", "forge.approved"]);
  assert.ok(page.lines.every((l: { concerns: boolean; by: unknown; from: string }) => l.concerns === true && l.by === null && l.from === "outside"));

  const listed = (l: Record<string, unknown>) => ({ ...l, source: "forge.happened" });
  assert.ok(notifyNews(h.orbit.me, listed(page.lines[0]!) as never, tellNews), "notify tells news of my pull requests in solo");
  assert.deepEqual(page.lines[0].says, { zh: newsKinds.merged.zh, en: newsKinds.merged.en });

  const now = h.world.now;
  const seed = Array.from({ length: 50 }, (_, i) => ({
    repository: "orbit/tools", number: 50 + i, title: "Seed " + i, kind: (i % 2 ? "approved" : "merged") as "approved" | "merged",
    at: new Date(now - (i < 10 ? 15 : 1) * 86_400_000 - i * 60_000).toISOString(),
  }));
  const conn = h.orbit.me.get(connection, "connection:github")!.revision;
  const expect = [...[...h.orbit.me.all(requests)], ...[...h.orbit.me.all(news)], ...[...h.orbit.me.all(pulls)]].map(r => r.$.revision).concat([requests, news, pulls].map(col => JSON.stringify([col.id, "", {}, ""])) as never);
  await h.settle(h.orbit.me.call(rememberCheck, { connection: conn, news: seed }, { press: h.orbit.press(), expect }));
  const recent = source.read(h.orbit.me, ask);
  assert.equal(recent.lines.length, 40, "news older than 14 days never appears");
  const firstPage = source.read(h.orbit.me, { ...ask, most: 15 });
  const secondPage = source.read(h.orbit.me, { ...ask, most: 15, before: { at: firstPage.lines[14]!.at, line: firstPage.lines[14]!.line } });
  assert.equal(firstPage.lines.length, 15);
  assert.ok(secondPage.lines.length > 0 && secondPage.lines.every(l => !firstPage.lines.some(f => f.line === l.line)));
  stop();
});

test("point 14: 40 repositories with a limit in the middle keep what was read and go on after the limit", { tags: ["forge.alerts"] }, async t => {
  const repos = Array.from({ length: 40 }, (_, i) => `owner/r${i}`);
  const h = await harness({ repos });
  t.after(() => h.settle(h.orbit.close()));
  for (let i = 0; i < 40; i++) h.searchRows.push(searchRow(i + 1, repos[i]!, `Review ${i}`, "sam", "2026-12-29T09:00:00Z"));
  await h.connect();
  await h.settle(h.orbit.me.call(checkRequests, {}));
  assert.equal([...h.orbit.me.all(requests)].length, 40);

  for (let i = 0; i < 40; i++) Object.assign(h.searchRows[i]!, { title: `Updated ${i}`, updated_at: "2026-12-29T11:00:00Z" });
  const sorted = [...repos].sort(), completedSet = new Set(sorted.slice(0, 18));
  h.limitWhen.value = "repo:" + sorted[18];

  await h.run(301_000);
  const limited = (await h.settle(h.orbit.me.call(checkRequests, {}))).out;
  assert.equal(limited.asked, true);
  assert.equal(limited.problem, "limited");

  const stored = [...h.orbit.me.all(requests)];
  assert.equal(stored.length, 40);
  for (let i = 0; i < 40; i++) {
    const row = stored.find(r => r.repository === repos[i]);
    assert.equal(row?.title, completedSet.has(repos[i]) ? `Updated ${i}` : `Review ${i}`, `repo ${i} title reflects what was read`);
  }
  assert.equal((await h.inboxEntries()).length, 40);

  h.limitWhen.value = null;
  await h.run(61_000);
  h.calls.length = 0;
  const resumed = (await h.settle(h.orbit.me.call(checkRequests, {}))).out;
  assert.equal(resumed.asked, true);
  assert.equal(resumed.problem, undefined);
  const searched = h.calls.filter(c => c.path.startsWith("/search/issues")).map(c => {
    const q = new URL(c.path, "https://api.github.com").searchParams.get("q") ?? "";
    return q.split(" ").filter(part => part.startsWith("repo:")).map(part => part.slice(5));
  });
  assert.equal(searched.length, 4, "resume asks only the four unread groups");
  const doneRepos = new Set(sorted.slice(0, 18));
  assert.ok(searched.flat().every(r => !doneRepos.has(r)), "completed groups 0..2 were not re-searched");
  assert.ok(searched.flat().includes("owner/r39"));
  assert.ok([...h.orbit.me.all(requests)].every(r => r.title.startsWith("Updated ")));
});

test("two accounts never mix, and no colleague is guessed from a GitHub login alone or in a team", { tags: ["forge.alerts"] }, async t => {
  const h = await harness();
  t.after(() => h.settle(h.orbit.close()));
  await h.connect("synthetic-first-entry");
  h.searchRows.push(searchRow(1, repo, "Review for Ada", "ada"), searchRow(2, repo, "Review by Sam", "sam"));
  await h.settle(h.orbit.me.call(checkRequests, {}));
  assert.equal((await h.inboxEntries()).length, 2);
  assert.ok((await h.inboxEntries()).every(e => e.from === null), "author login equal to person ada is not guessed as a person");

  const rev1 = h.orbit.me.get(connection, "connection:github")!.revision;
  await h.connect("synthetic-second-entry");
  const rev2 = h.orbit.me.get(connection, "connection:github")!.revision;
  assert.notEqual(rev2, rev1);
  assert.equal((await h.inboxEntries()).length, 0, "account switch hides old reviews immediately");

  h.searchRows.splice(0, h.searchRows.length, searchRow(5, repo, "Bob review", "sam"));
  await h.settle(h.orbit.me.call(checkRequests, {}));
  assert.ok([...h.orbit.me.all(requests)].every(r => r.connection === rev2 && r.title === "Bob review"));
  assert.equal([...h.orbit.me.all(requests)].length, 1);

  const team = await harness({ workspace: "team" });
  t.after(() => team.settle(team.orbit.close()));
  await team.connect("synthetic-first-entry");
  team.searchRows.push(searchRow(3, repo, "Team review", "ada"));
  await team.settle(team.orbit.me.call(checkRequests, {}));
  const entries = await team.inboxEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0]!.from, null);
});

test("alarm rings only in front, watch on, connected with repository; asleep a day and awake again asks once", { tags: ["forge.alerts"] }, async t => {
  const h = await harness({ front: true });
  t.after(() => h.settle(h.orbit.close()));
  const searchCount = () => h.calls.filter(c => c.path.startsWith("/search/issues")).length;
  await h.run(10_000);
  assert.equal(searchCount(), 0, "not connected asks nothing");

  await h.connect();
  await h.run(20_000);
  const afterFirst = searchCount();
  assert.equal(afterFirst, 1, "first alarm pass searched once for one repository");
  await h.run(20_000);
  assert.equal(searchCount(), afterFirst, "five minutes between two");

  h.setFront(false);
  await h.run(600_000);
  assert.equal(searchCount(), afterFirst, "window not in front never rings");

  h.setFront(true);
  await h.run(61_000);
  const afterFront = searchCount();
  assert.equal(afterFront, afterFirst + 1, "coming back to front asks once");

  await h.settle(h.orbit.me.call(updateSettings, { set: { [watchByItself.id]: false }, for: "device" }));
  await h.run(600_000);
  assert.equal(searchCount(), afterFront, "watch-by-itself off never asks by itself");

  await h.settle(h.orbit.me.call(updateSettings, { set: { [watchByItself.id]: true }, for: "device" }));
  await h.run(600_000);
  const beforeSleep = searchCount();
  assert.ok(beforeSleep > afterFront);

  h.world.now += 86_400_000;
  h.device.wake();
  await h.run(15_000);
  assert.equal(searchCount(), beforeSleep + 1, "asleep for a day and awake again asks once");
  h.device.wake();
  await h.run(15_000);
  assert.equal(searchCount(), beforeSleep + 1);
  h.setFront(false);
  await h.run(50);
});

test("forge.get-head asks GitHub once on a computer, null when unsure, and never asks on a phone", { tags: ["forge.remote-head"] }, async t => {
  const h = await harness();
  t.after(() => h.settle(h.orbit.close()));
  h.fake.refs.set("heads/main", sha);
  const beforeConnect = (await h.settle(h.orbit.me.call(getHead, { repository: repo, branch: "main" }))).out;
  assert.deepEqual(beforeConnect, { head: null });
  assert.equal(h.calls.filter(c => c.path.includes("/git/ref/")).length, 0);

  await h.connect();
  assert.deepEqual((await h.settle(h.orbit.me.call(getHead, { repository: repo, branch: "main" }))).out, { head: sha });
  h.fake.refs.set("heads/feature/x", "d".repeat(40));
  assert.deepEqual((await h.settle(h.orbit.me.call(getHead, { repository: repo, branch: "feature/x" }))).out, { head: "d".repeat(40) });
  assert.deepEqual((await h.settle(h.orbit.me.call(getHead, { repository: repo, branch: "missing-branch" }))).out, { head: null });
  h.fake.online = false;
  assert.deepEqual((await h.settle(h.orbit.me.call(getHead, { repository: repo, branch: "main" }))).out, { head: null });
  h.fake.online = true;
  const refCalls = h.calls.filter(c => c.path.includes("/git/ref/")).length;
  assert.equal(refCalls, 3, "each computer probe is one question, offline never asks");

  const phone = await harness({ form: "phone" });
  t.after(() => phone.settle(phone.orbit.close()));
  phone.fake.refs.set("heads/main", sha);
  await phone.connect();
  assert.deepEqual((await phone.settle(phone.orbit.me.call(getHead, { repository: repo, branch: "main" }))).out, { head: null });
  assert.equal(phone.calls.filter(c => c.path.includes("/git/")).length, 0, "a phone never asks");

  const phoneEntries = await phone.inboxEntries();
  assert.ok(Array.isArray(phoneEntries));
});

test("forge.api: other modules read through project.list, forge.read and forge.changed and nothing else", { tags: ["forge.api"] }, async t => {
  const h = await harness();
  t.after(() => h.settle(h.orbit.close()));
  await h.connect();
  h.fake.items = [issue(1, true), issue(2, false)];
  const events: { reset: boolean; repository?: string; number?: number }[] = [];
  h.orbit.me.on(changed, value => { events.push(value); });

  const listed = (await h.settle(h.orbit.me.call(listProjects, {}))).out.projects;
  assert.equal(listed.length, 1);
  const reading = (await h.settle(h.orbit.me.call(readGitHub, { repository: repo, mode: "refresh" }))).out;
  assert.equal(reading.source, "live");
  assert.equal(reading.items.length, 2);
  assert.ok(events.some(e => e.reset === false && e.repository?.toLowerCase() === repo.toLowerCase()), "forge.changed names affected repository");
  const copy = (await h.settle(h.orbit.me.call(readGitHub, { repository: repo, mode: "copy" }))).out;
  assert.equal(copy.source, "copy");

  events.length = 0;
  await h.connect("synthetic-second-entry");
  assert.ok(events.some(e => e.reset === true && !e.repository), "only a connection change resets all views");
});
