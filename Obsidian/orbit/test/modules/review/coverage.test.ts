import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { noteLinks, type NoteLinks } from "../../../src/contracts/lifecycle.ts";
import {
  approveReview, checkReview, freeProperties, listReviews, reviews, reviewTexts, submitReview, versionOf,
  type ReviewCheckOutput,
} from "../../../src/contracts/review.ts";
import { offer, updateSettings, type Module, type Operation, type Setup } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { changesOf, comparedWith, shownWords } from "../../../src/modules/review/diff.ts";
import { asked } from "../../../src/modules/review/follow.ts";
import { Versions } from "../../../src/modules/review/versions.ts";
import { reviewFor } from "../../../src/modules/review/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";

const path = "Brief.md", picture = "Map.png", caption = "# Route\n\n![[Map.png|320]]\n";
const alice = "gh-alice", bob = "gh-bob", carol = "gh-carol";
const members = [alice, bob, carol].map(key => ({ key, ids: [key], name: key, also: [], left: false }));
const team = modules.filter(m => m.of.id !== "document").map((m): Module => {
  if (m.of.id !== "review") return m;
  const { when: _solo, ...of } = m.of;
  return { of, load: async () => ({ default: reviewFor(() => members) }) };
});

function desk(t: TestContext, body: string, assets: Record<string, string> = {}) {
  const world = new World(173), hub = new Hub(world);
  const open = async (person: string, resolveNames = false) => {
    const device = new VaultDevice(world, team, person), { vault } = device;
    const setup = device.setup.bind(device);
    const links: NoteLinks = {
      complete: true, usedBy: () => [], uses: () => [], watch: () => () => {},
      leads(target) {
        const filename = target.includes(".") ? target : target + ".md";
        return [...vault.service.all()].find(file => file.path.endsWith("/" + filename))?.path ?? null;
      },
      follow(target, from, mayRead) {
        const found = links.leads(target, from);
        return found && mayRead(found) ? { path: found, found: true } : null;
      },
      write: target => target,
    };
    device.setup = (): Setup => {
      const base = setup();
      return { ...base, workspace: { kind: "team", name: "Maps" }, services: [...base.services ?? [], ...resolveNames ? [offer(noteLinks, links)] : []] };
    };
    for (const [file, words] of Object.entries({ [path]: body, ...assets })) vault.seed(file, words, 1000);
    const start = async () => {
      const orbit = await device.open();
      for (const id of ["access", "guard", "review"]) await world.finish(orbit.part(id).start());
      return orbit;
    };
    let orbit = await start();
    t.after(() => device.close());
    const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>) => world.finish(orbit.me.call(op, input, { press: orbit.press() }));
    const configure = async (set: Record<string, string | string[]>) => {
      orbit.setRole("maintainer");
      try { await call(updateSettings, { for: "team", set }); }
      finally { orbit.setRole(null); }
    };
    await configure({ [privateFolder.id]: "" });
    const check = async (withText = true) => (await call(checkReview, { path, withText })).out;
    const other = person === alice ? bob : alice;
    const submit = async (people = [other]) => (await call(submitReview, { path, people, enough: "every" })).out;
    const approve = async (version: string, by = person) =>
      (await world.finish(orbit.as({ person: by }, "window").call(approveReview, { path, version }, { press: orbit.press() }))).out;
    const sign = async () => { await submit(); return approve((await check()).currentVersion!, other); };
    const list = async () => (await call(listReviews, {})).out.reviews.find(r => r.path === path)!;
    return {
      device, vault, call, configure, check, submit, approve, sign, list, get me() { return orbit.me; },
      colleague: (who: string) => world.finish(orbit.as({ person: who }, "window").call(checkReview, { path })),
      restart: async () => { await device.close(); orbit = await start(); },
    };
  };
  type Desk = Awaited<ReturnType<typeof open>>;
  const meet = async (a: Desk, b: Desk) => {
    for (const { device } of [a, b, a, b]) await world.finish(hub.meet(device, "sync"));
  };
  return { world, open, meet };
}

const comparison = (row: ReviewCheckOutput) => JSON.stringify(changesOf(row, true));

test("a synced picture with unchanged size and time is checked independently of the list; restoring the bytes restores approval", { tags: ["review.shown", "review.check"] }, async t => {
  const { open, meet, world } = desk(t, caption, { [picture]: "north" }), a = await open(alice), b = await open(bob);
  await a.sign();
  await meet(a, b);
  await b.restart();
  assert.equal((await b.check()).approved, true);
  assert.equal((await b.list()).state, "approved");
  const versions = new Versions(() => b.vault.service);
  await versions.read([path], b.me, await b.device.register());
  const states: (ReviewCheckOutput | null)[] = [];
  const watcher = asked(versions, b.me, () => ({ path }), out => states.push(out));
  t.after(() => watcher.end());
  await world.run();
  assert.equal(states.at(-1)?.approved, true);
  b.vault.seed(picture, "south", 1000);
  await b.list();
  b.vault.edit(picture, "south", { is: "carrier" }, 1000);
  await world.run();
  const line = states.at(-1);
  assert.equal(line?.state, "changed");
  assert.match(JSON.stringify(shownWords(line!, true)), /Map\.png/);
  const changed = await b.check();
  assert.equal(changed.approved, false);
  assert.equal(changed.state, "changed");
  assert.ok(comparedWith(changed));
  assert.match(comparison(changed), /Map\.png/);
  assert.equal((await a.check()).approved, true);
  b.vault.edit(picture, "north", { is: "carrier" });
  await world.run();
  assert.equal(states.at(-1)?.approved, true);
  assert.equal((await b.check()).approved, true);
});

test("the same Markdown with two different maps is not a unanimous approval on either device", { tags: ["review.shown", "review.two-devices"] }, async t => {
  const { open, meet } = desk(t, caption, { [picture]: "north" }), a = await open(alice), b = await open(bob);
  await a.submit([bob, carol]);
  await meet(a, b);
  b.vault.edit(picture, "south", { is: "carrier" });
  await a.approve((await a.check()).currentVersion!, carol);
  await b.approve((await b.check()).currentVersion!);
  await meet(a, b);
  for (const device of [a, b]) {
    await device.restart();
    assert.equal((await device.check()).approved, false, device.device.person);
  }
});

test("a map replaced between opening a review and pressing Approve is not signed unseen", { tags: ["review.shown", "review.in-order"] }, async t => {
  const { open } = desk(t, caption, { [picture]: "north" }), a = await open(alice);
  const { review } = await a.submit();
  const before = await a.check();
  a.vault.edit(picture, "south", { is: "carrier" });
  await assert.rejects(a.approve(before.currentVersion!, bob), { code: "changed" });
  assert.equal(a.me.get(reviews, review)!.decisions.length, 0);
  await a.approve((await a.check()).currentVersion!, bob);
  assert.equal((await a.check()).approved, true);
});

test("a note embed is not a code example: edits, restoration, a missing note and an embedding circle", { tags: ["review.shown"] }, async t => {
  const root = "![[Fees]]\n\n`![[NotAnEmbed.png]]`\n", name = "Fees.md", old = "Adults: 20\n";
  const { open } = desk(t, root, { [name]: old }), a = await open(alice);
  await a.sign();
  assert.equal((await a.check()).approved, true);
  a.vault.edit(name, "Adults: 25\n");
  const changed = await a.check();
  assert.equal(changed.approved, false);
  assert.match(comparison(changed), /Fees/);
  a.vault.edit(name, old);
  assert.equal((await a.check()).approved, true);
  a.vault.remove(name);
  const missing = await a.check();
  assert.equal(missing.approved, false);
  assert.match(comparison(missing), /missing|not found|cannot|couldn.t|unavailable|缺失|找不到|无法|未能/i);
  a.vault.create(name, old + "![[Brief]]\n");
  const loop = await a.check();
  assert.equal(loop.approved, false);
  await a.approve(loop.currentVersion!, bob);
  await a.restart();
  const circular = await a.check();
  assert.equal(circular.approved, false, "the back-reference must not silently pass the publishing check");
  assert.ok(circular.unchecked?.length, "name the part that could not be checked");
});

test("the free list matches exact top-level property names, not spelling variants or body text; changing it never rewrites an answer", { tags: ["review.what-counts"] }, async t => {
  const base = "---\nupdated: Initial\nFee: 20\n---\nOpen\n", withStatus = base.replace("Fee:", "Status: Ready\nFee:");
  const { open } = desk(t, base), a = await open(alice);
  const original = await a.sign();
  const stamp = () => [a.me.get(reviews, original.review)!.$.revision, ...[...a.me.all(reviewTexts)].map(r => r.$.revision)];
  const signed = stamp();
  const verify = async (next: string, approved: boolean) => {
    a.vault.edit(path, next);
    const now = await a.check();
    assert.equal(now.approved, approved, next);
    assert.equal(now.approvedVersion, original.version);
  };
  assert.notEqual(versionOf(withStatus), versionOf(base));
  await verify(base.replace("updated: Initial\n", ""), true);
  await verify(withStatus, true);
  await verify(withStatus.replace("Ready", "Done"), true);
  await verify(withStatus.replace("Status", "status"), false);
  await verify(withStatus.replace("Open", "Closed"), false);
  await verify(withStatus.replace("Fee: 20", "Fee: 25"), false);
  await verify(base, true);
  await a.configure({ [freeProperties.id]: [] });
  await verify(withStatus, false);
  await a.configure({ [freeProperties.id]: ["Status"] });
  await a.restart();
  assert.equal((await a.check()).approved, true);
  assert.deepEqual(stamp(), signed);
});

test("a private embed and an absent one give the same public answer without probing the private note or image", { tags: ["review.shown", "ops.check-access"] }, async t => {
  const hidden = "Private/Acquisition/Forecast.md", image = "Private/Acquisition/Seal.png", secret = "not for circulation";
  const body = "![[Forecast]]\n![[Seal.png]]\n";
  const { open, meet } = desk(t, body), a = await open(alice), b = await open(bob, true);
  await a.submit([bob]);
  await meet(a, b);
  const read = b.vault.service.read, bytes = b.vault.service.bytes, opened: string[] = [];
  t.mock.method(b.vault.service, "read", (p: string) => { if (p !== path) opened.push(p); return read(p); });
  t.mock.method(b.vault.service, "bytes", (p: string) => { opened.push(p); return bytes(p); });
  const absent = (await b.colleague(alice)).out;
  b.vault.seed(hidden, secret);
  b.vault.seed(image, secret);
  const present = (await b.colleague(alice)).out;
  assert.deepEqual(present, absent);
  assert.doesNotMatch(JSON.stringify(present), /Acquisition|Private|not for circulation/);
  await b.approve(present.currentVersion!);
  b.vault.edit(hidden, "revised private forecast");
  b.vault.edit(image, "new private seal");
  const after = (await b.colleague(alice)).out;
  assert.equal(after.currentVersion, absent.currentVersion);
  assert.equal(after.approved, false);
  assert.deepEqual(opened, []);
  await meet(b, a);
  assert.equal((await a.check(false)).approved, false);
  assert.doesNotMatch(b.device.disk.names("log/").map(key => b.device.disk.peek(key)).join(""), /Acquisition|not for circulation/);
});

test("unverified parts beyond either budget are reported instead of passing an exact publishing check", { tags: ["review.shown", "review.check"] }, async t => {
  const files = Array.from({ length: 501 }, (_, i) => "Map-" + i + ".png");
  for (const large of [false, true]) {
    const names = large ? [picture] : files;
    const { open } = desk(t, names.map(name => "![[" + name + "]]").join("\n")), a = await open(alice);
    if (large) a.vault.seedMeta(picture, 52_428_801, 1000);
    else for (const file of names) a.vault.seed(file, "x", 1000);
    await a.submit();
    const version = (await a.check()).currentVersion!, before = a.vault.counts.bytes;
    await a.approve(version, bob);
    assert.ok(a.vault.counts.bytes - before <= (large ? 0 : 500));
    const answer = await a.check();
    assert.equal(answer.approved, false);
    assert.ok(answer.unchecked?.includes(names.at(-1)!));
    assert.match(comparison(answer), /couldn.t be checked|无法核对/i);
  }
});

test("a live task block without its provider is described as unchecked and the time of day does not change its version", { tags: ["review.shown"] }, async t => {
  const { open, world } = desk(t, "```orbit\ntasks: Orders\ndue: today\n```\n"), a = await open(alice);
  await a.sign();
  const before = await a.check();
  await world.run(world.now + 61_000);
  const later = await a.check();
  assert.equal(later.currentVersion, before.currentVersion);
  assert.equal(later.approved, false);
  assert.ok(later.unchecked?.includes("orbit"));
  assert.match(comparison(later), /couldn.t be checked|无法核对/i);
});
