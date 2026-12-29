import assert from "node:assert/strict";
import { test } from "node:test";
import { net, secrets, type Net, type Secrets } from "../../../src/contracts/services.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { changed, forgeModule, gitHubEntry, readGitHub } from "../../../src/contracts/forge.ts";
import { contract, implement, offer, point, type Gesture, type Module } from "../../../src/kernel/index.ts";
import { Orbit } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";
import { FakeGitHub, issue, repo, response } from "./fake-github.ts";
import { cardTarget, type GitHubSource } from "../../../src/modules/forge/cards.ts";
import { clearCopies } from "../../../src/contracts/forge-act.ts";

const githubSourcePoint = point<Record<never, never>, GitHubSource>({
  id: "card.github-sources", feature: "forge.cards", name: { zh: "GitHub 链接卡片来源", en: "GitHub link card source" },
});
const cardHostModule = contract({ id: "card", name: { zh: "链接卡片", en: "Link cards" }, what: { zh: "卡片", en: "Cards" }, points: [githubSourcePoint] });
const cardModuleEntry: Module = { of: cardHostModule, load: async () => ({ default: implement(cardHostModule, () => ({})) }) };

async function start(opts: { form?: "computer" | "phone" } = {}) {
  const world = new World(), fake = new FakeGitHub(), raw = new Map<string, string>();
  fake.items = [issue(1, true), issue(2, false)];
  fake.items[0]!.title = "Private pull card title";
  const modules: Module[] = [...taskModules, { of: documentModule, load: () => import("../../../src/modules/document/index.ts") }, { of: forgeModule, load: () => import("../../../src/modules/forge/index.ts") }, cardModuleEntry];
  const calls: { url: string; auth: string }[] = [];
  const netService: Net = {
    get online() { return fake.online; }, streams: true,
    fetch: (r, s) => fake.controller.service.fetch(r, s),
    open: async (req, signal) => {
      calls.push({ url: req.url, auth: String(req.headers?.authorization ?? "") });
      const u = new URL(req.url);
      if (u.pathname.endsWith(`/commits/${"b".repeat(40)}`)) {
        return response(200, { sha: "b".repeat(40), commit: { message: "Fix card title\n\nBody", author: { name: "Commit Author", date: "2026-12-29T08:00:00Z" } }, author: { login: "sam" } });
      }
      return fake.controller.service.open(req, signal);
    },
  };
  const vault: Secrets = { get: async k => raw.get(k), set: async (k, v) => { if (v === null) raw.delete(k); else raw.set(k, v); } };
  const device = new Device(world, modules, "ada");
  const form = opts.form ?? "computer";
  const settle = async <T,>(work: PromiseLike<T>): Promise<T> => {
    let done = false, value: T | undefined, error: unknown;
    void Promise.resolve(work).then(v => { value = v; done = true; }, e => { error = e; done = true; });
    for (let i = 0; i < 400 && !done; i++) await world.run(world.now + 5);
    if (!done) throw error ?? new Error("work did not settle");
    if (error) throw error;
    return value as T;
  };
  const orbit = await settle(Orbit.open(device.host(), modules, {
    ...device.setup(),
    environment: { device: form === "computer" ? "computer" as const : "phone" as const },
    services: [offer(net, netService), offer(secrets, vault)],
  }));
  await settle(orbit.caughtUp());
  await settle(orbit.me.call(createProject, { name: "Tools", repositories: [repo] }));

  let code: GitHubSource | undefined, load: (() => Promise<GitHubSource>) | undefined, seen = false;
  const stop = orbit.me.items(githubSourcePoint, items => {
    const item = items.find(i => i.module === "forge");
    seen = Boolean(item);
    if (item) { code = item.code; load = item.load; }
  });
  await world.run(world.now + 20);
  stop();
  assert.ok(seen, "forge gave to card.github-sources point");
  const source: GitHubSource = code ?? await settle(load!());

  const change = async (token: string | null = "synthetic-first-entry") => {
    let loadEntry: (() => Promise<{ change(t: string | null, s: unknown, p?: Gesture): Promise<{ login?: string; problem?: string }> }>) | undefined;
    const s = orbit.me.items(gitHubEntry, items => { loadEntry = items[0]?.load as typeof loadEntry; });
    await world.run(world.now + 10);
    s();
    const entry = await settle(loadEntry!());
    const result = await settle(entry.change(token, orbit.me, orbit.press()));
    if (!result.login) throw new Error("connect failed: " + result.problem);
    return result.login;
  };
  return { world, orbit, fake, calls, raw, source, change, settle };
}

test("card.github-sources is connected from session, looks up from copies, fetches through sign-in without asking to sign in, and keeps 404 gone for ten minutes", { tags: ["forge.cards"] }, async t => {
  const h = await start();
  t.after(() => h.settle(h.orbit.close()));
  const issueUrl = `https://github.com/${repo}/issues/2`;
  const prUrl = `https://github.com/${repo}/pull/1`;
  const commitUrl = `https://github.com/${repo}/commit/${"b".repeat(40)}`;
  const missingUrl = `https://github.com/${repo}/issues/999`;

  assert.equal(h.source.connected(), false);
  assert.equal(h.source.lookup(issueUrl), null);
  assert.equal(await h.source.fetchCard(issueUrl), null);
  assert.equal(h.calls.length, 0, "never asks anybody to sign in and never calls out while signed out");
  assert.equal(h.raw.size, 0);

  await h.change();
  assert.equal(h.source.connected(), true);
  await h.settle(h.orbit.me.call(readGitHub, { repository: repo, mode: "refresh" }));
  const beforeLookup = h.calls.length;
  const fromCopy = h.source.lookup(issueUrl);
  assert.ok(fromCopy);
  assert.equal(fromCopy.title, issue(2).title);
  assert.equal(fromCopy.number, 2);
  assert.equal(fromCopy.kind, "issue");
  assert.equal(h.calls.length, beforeLookup, "lookup comes from copies and makes no request");

  assert.equal(h.source.lookup("https://example.org/nope"), null);
  assert.equal(await h.source.fetchCard("https://example.org/nope"), null);
  assert.ok(h.calls.every(c => new URL(c.url).hostname === "api.github.com"), "only GitHub API is ever asked");

  const commitHit = await h.source.fetchCard(commitUrl);
  assert.ok(commitHit);
  assert.equal(commitHit.kind, "commit");
  assert.equal(commitHit.title, "Fix card title");
  assert.equal(h.source.lookup(commitUrl)?.sha, "b".repeat(40));

  const events: { repository?: string; number?: number; reset: boolean }[] = [];
  h.orbit.me.on(changed, v => { events.push(v); });
  const prHit = await h.source.fetchCard(prUrl, { force: true });
  assert.ok(prHit && prHit.repo?.toLowerCase() === repo.toLowerCase() && prHit.title === "Private pull card title");
  assert.ok(events.some(e => e.number === 1 && e.repository?.toLowerCase() === repo.toLowerCase()), "forge.changed tells cards the address may have a new answer");

  const gone1 = await h.source.fetchCard(missingUrl);
  assert.equal(gone1?.state, "gone");
  assert.equal(gone1?.status, 404);
  const missingCalls = () => h.calls.filter(c => c.url.endsWith("/issues/999")).length;
  assert.equal(missingCalls(), 1);
  assert.equal((await h.source.fetchCard(missingUrl))?.state, "gone");
  assert.equal((await h.source.fetchCard(missingUrl, { force: true }))?.state, "gone");
  assert.equal(h.source.lookup(missingUrl), null);
  assert.equal(missingCalls(), 1, "404 stays gone from memory for ten minutes without re-asking");

  await h.world.run(h.world.now + 600_001);
  await h.source.fetchCard(missingUrl);
  assert.equal(missingCalls(), 2, "after ten minutes it may ask again");

  const memoOnlyUrl = `https://github.com/${repo}/pull/1`;
  h.fake.items[0]!.title = "Alice memo title";
  assert.equal((await h.source.fetchCard(memoOnlyUrl, { force: true }))?.title, "Alice memo title");
  await h.change("synthetic-second-entry");
  const beforeBobFetch = h.calls.length;
  h.fake.items[0]!.title = "Bob fresh title";
  const bobHit = await h.source.fetchCard(memoOnlyUrl);
  assert.equal(bobHit?.title, "Bob fresh title", "account switch never serves Alice's memo");
  assert.equal(h.calls[beforeBobFetch]?.auth, "Bearer synthetic-second-entry");
});

test("card source works on a phone with the person's token", { tags: ["forge.cards"] }, async t => {
  const h = await start({ form: "phone" });
  t.after(() => h.settle(h.orbit.close()));
  await h.change();
  assert.equal(h.source.connected(), true);
  const hit = await h.source.fetchCard(`https://github.com/${repo}/pull/1`);
  assert.ok(hit && hit.title === "Private pull card title");
  assert.equal(cardTarget(`https://github.com/${repo}/pull/1`, "ghe.example.com"), null);
  const gheHit = cardTarget(`https://ghe.example.com/${repo}/pull/1`, "ghe.example.com");
  assert.ok(gheHit && gheHit.kind === "pull" && gheHit.number === 1);
  const ghePortHit = cardTarget(`https://ghe.example.com:8443/${repo}/pull/1`, "ghe.example.com:8443");
  assert.ok(ghePortHit && ghePortHit.kind === "pull" && ghePortHit.number === 1);
  assert.equal(cardTarget(`https://github.com:8443/${repo}/pull/1`, "github.com"), null);
  await h.settle(h.orbit.me.call(clearCopies, {}));
  assert.equal(h.source.lookup(`https://github.com/${repo}/pull/1`), null);
});
