import assert from "node:assert/strict";
import { test } from "node:test";
import { approveReview, checkReview, freeProperties, listReviews, reviewTexts, reviews, submitReview, versionOf } from "../../../src/contracts/review.ts";
import { updateSettings } from "../../../src/kernel/index.ts";
import { only } from "../task/fixture.ts";
import { desk } from "./desk.ts";

const path = "Notes/Plan.md", logo = "Notes/plan.png";
type Device = Awaited<ReturnType<typeof desk>>["a"];
const check = async (a: Device) => (await a.call(checkReview, { path, withText: true })).out;
const listed = async (a: Device) => (await a.call(listReviews, {})).out.reviews.find(row => row.path === path)!;
const approve = async (a: Device) => {
  const { version } = (await a.call(submitReview, { path })).out;
  return (await a.call(approveReview, { path, version })).out;
};

test("a picture replacement changes the displayed version, survives sync and restart and needs a new answer", { tags: ["review.shown", "review.two-devices"] }, async t => {
  const { a, open, meet, world } = await desk();
  const plan = "![[plan.png|120]]\n", before = "123", after = "321";
  a.vault.seed(path, plan, 1000);
  a.vault.seed(logo, before, 1000);
  const first = await approve(a);
  assert.equal((await check(a)).approved, true);
  const b = await open(undefined, { [path]: plan, [logo]: before });
  await meet(b);
  assert.equal((await check(b)).approved, true);
  const initial = await listed(b), bytes = b.vault.counts.bytes;
  assert.equal((await listed(b)).version, initial.version);
  assert.equal(b.vault.counts.bytes, bytes);
  b.vault.edit(logo, after, { is: "carrier" }, 2000);
  await world.run();
  assert.equal((await listed(b)).state, "changed");
  assert.equal(b.vault.counts.bytes, bytes + 1);
  const now = await check(b);
  assert.equal(now.approved, false);
  assert.equal(now.answeredText, plan);
  assert.notEqual(now.currentVersion, first.version);
  assert.deepEqual(now.changedParts, ["plan.png"]);
  await assert.rejects(b.call(approveReview, { path, version: first.version }), only("changed"));
  const next = await b.call(approveReview, { path, version: now.currentVersion! });
  assert.equal(next.out.state, "approved");
  assert.deepEqual([...b.me.all(reviewTexts)].map(x => x.parts.length), [1, 1]);
  a.vault.edit(logo, after, { is: "typed" }, 1000);
  assert.equal((await check(a)).state, "changed", "the open note reads bytes even if size and time did not change");
  await meet(b);
  await a.device.close();
  const again = await open(a);
  assert.equal((await check(again)).approved, true);
  assert.equal((await check(again)).approvedVersion, now.currentVersion);
  t.after(() => again.device.close());
  t.after(() => b.device.close());
});

test("the exact property allowlist determines standing, not the digest, the saved decision or whether a list was open", { tags: ["review.what-counts"] }, async t => {
  const { a, world } = await desk();
  t.after(() => a.device.close());
  const plan = (properties: string, body = "Original") => "---\n" + properties + "\n---\n" + body + "\n";
  const draft = plan("Status: Draft\nOwner: Bob"), final = plan("Status: Final\nOwner: Bob");
  a.vault.seed(path, draft, 1000);
  const approved = await approve(a), before = a.me.get(reviews, approved.review)!.$.revision;
  a.vault.edit(path, final);
  await world.run();
  const out = await check(a);
  assert.equal(out.state, "approved");
  assert.equal(out.currentVersion, versionOf(final));
  assert.equal(out.approvedVersion, versionOf(draft));
  assert.equal(out.approved, true);
  assert.equal(out.waiting, false);
  assert.deepEqual(out.turn, []);
  assert.deepEqual(out.changedProperties, ["Status"]);
  assert.equal((await listed(a)).state, "approved");
  await a.call(updateSettings, { for: "team", set: { [freeProperties.id]: [] } });
  assert.equal((await check(a)).approved, false);
  assert.equal((await listed(a)).waiting, true);
  await a.call(updateSettings, { for: "team", set: { [freeProperties.id]: ["Status", "Tags"] } });
  for (const [properties, holds] of [
    ["Owner: Bob", true], ["Owner: Bob\nTags: [new]", true], ["status: Final\nOwner: Bob", false],
    ["Status: Final\nOwner: Carol", false], ["Status: Final\nAuthor: Bob", false], ["Status: Final", false],
    ["Status: Final\nOwner: Bob\nOther: true", false], ["Status: Draft\nStatus: Final\nOwner: Bob", false],
  ] as const) {
    a.vault.edit(path, plan(properties));
    assert.equal((await check(a)).approved, holds, properties);
  }
  a.vault.edit(path, plan("Status: Final\nOwner: Bob", "Changed a word"));
  const mixed = await check(a);
  assert.equal(mixed.state, "changed");
  assert.equal(mixed.approved, false);
  assert.deepEqual(mixed.changedProperties, ["Status"]);
  assert.equal(a.me.get(reviews, approved.review)!.$.revision, before);
});

test("a note embedded by section can refer back without recursion; unrelated sections do not count", { tags: ["review.shown"] }, async t => {
  const { a } = await desk();
  t.after(() => a.device.close());
  a.vault.seed(path, "![[Spec#Terms]]");
  const spec = (fee: string, other: string) => "# Terms\n![[Plan]]\n" + fee + "\n# Notes\n" + other;
  a.vault.seed("Notes/Spec.md", spec("20", "first"));
  await approve(a);
  a.vault.edit("Notes/Spec.md", spec("20", "second"));
  assert.equal((await check(a)).approved, true);
  a.vault.edit("Notes/Spec.md", spec("30", "second"));
  assert.equal((await check(a)).state, "changed");
  a.vault.remove("Notes/Spec.md");
  const gone = await check(a);
  assert.equal(gone.approved, false);
  assert.deepEqual(gone.unchecked, ["Spec#Terms"]);
});

test("a missing file and a live block without a frozen view are named but not certified; literal examples are ignored", { tags: ["review.shown"] }, async t => {
  const { a } = await desk();
  t.after(() => a.device.close());
  a.vault.seed(path, "![[missing.png]]\n\n`![[sample.png]]`\n\n~~~orbit-clock\ntoday\n~~~\n");
  await approve(a);
  const now = await check(a);
  assert.deepEqual(now.unchecked, ["missing.png", "orbit-clock"]);
  assert.equal(now.approved, false);
  assert.equal(now.currentVersion, (await check(a)).currentVersion);
});
