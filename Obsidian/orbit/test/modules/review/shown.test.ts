import assert from "node:assert/strict";
import { test } from "node:test";
import { approveReview, checkReview, freeProperties, listReviews, reviewTexts, reviews, submitReview, versionOf } from "../../../src/contracts/review.ts";
import { updateSettings } from "../../../src/kernel/index.ts";
import { only } from "../task/fixture.ts";
import { desk } from "./desk.ts";
import { Versions } from "../../../src/modules/review/versions.ts";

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
  a.orbit.setRole("maintainer");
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

test("a note embedded by section only counts that section; unrelated sections do not count", { tags: ["review.shown"] }, async t => {
  const { a } = await desk();
  t.after(() => a.device.close());
  a.vault.seed(path, "![[Spec#Terms]]");
  const spec = (fee: string, other: string) => "# Terms\n" + fee + "\n# Notes\n" + other;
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

test("cyclic embeds mark the back-reference unchecked and never certify approval, while independent duplicates stay deduplicated", { tags: ["review.shown", "review.check"] }, async t => {
  const { a, open } = await desk();
  t.after(() => a.device.close());
  a.vault.seed(path, "![[Left]]\n![[Right]]\n![[plan.png]]\n![[plan.png]]");
  a.vault.seed("Notes/Left.md", "![[Shared]]\nLeft");
  a.vault.seed("Notes/Right.md", "![[Shared]]\nRight");
  a.vault.seed("Notes/Shared.md", "Common");
  a.vault.seed(logo, "image-bytes");
  await approve(a);
  const before = { ...a.vault.counts };
  const diamond = await check(a);
  assert.equal(diamond.approved, true);
  assert.equal(diamond.unchecked, undefined);
  assert.equal(a.vault.counts.bytes - before.bytes, 1);
  assert.equal(a.vault.counts.reads - before.reads, 4);
  a.vault.seed(path, "![[Plan]]");
  const selfLoop = await check(a);
  assert.equal(selfLoop.approved, false);
  assert.deepEqual(selfLoop.unchecked, ["Plan"]);
  a.vault.seed(path, "![[Spec#Terms]]");
  a.vault.seed("Notes/Spec.md", "# Terms\n![[Plan]]\n20\n# Notes\nfirst");
  await a.call(approveReview, { path, version: (await check(a)).currentVersion! });
  const sectionLoop = await check(a);
  assert.equal(sectionLoop.approved, false);
  assert.deepEqual(sectionLoop.unchecked, ["Plan"]);
  a.vault.seed(path, "![[Left]]\n![[Right]]");
  a.vault.seed("Notes/Left.md", "![[Right]]");
  a.vault.seed("Notes/Right.md", "![[Left]]");
  await a.call(approveReview, { path, version: (await check(a)).currentVersion! });
  await a.device.close();
  const again = await open(a);
  t.after(() => again.device.close());
  const mutual = await check(again);
  assert.equal(mutual.approved, false);
  assert.deepEqual(mutual.unchecked, ["Left"]);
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

test("an embedded note or file behind a privacy boundary stays unread, even while reviewing from the owner's window", { tags: ["review.shown", "review.check"] }, async t => {
  const { a } = await desk();
  t.after(() => a.device.close());
  a.vault.seed(path, "![[Private/Fees]]\n![[Private/image.png]]\n![[Orbit/private/value]]");
  a.vault.seed("Private/Fees.md", "Sensitive words");
  a.vault.seed("Private/image.png", "Sensitive bytes");
  a.vault.seed("Orbit/private/value.md", "Sensitive record");
  const before = a.vault.counts.reads;
  const out = await check(a);
  assert.equal(a.vault.counts.reads - before, 1);
  assert.equal(a.vault.counts.bytes, 0);
  assert.deepEqual(out.unchecked, ["Private/Fees", "Private/image.png", "Orbit/private/value"]);
  const { version } = (await a.call(submitReview, { path })).out;
  await assert.rejects(a.call(approveReview, { path, version }), only("private"));
  a.vault.seed(path, "![[Private/Fees]]\n![[Private/image.png]]");
  await a.call(approveReview, { path, version: (await check(a)).currentVersion! });
  const shared = (await a.agentCall(checkReview, { path })).out;
  assert.equal(shared.approved, false);
  assert.deepEqual(shared.unchecked, ["Private/Fees", "Private/image.png"]);
  const saved = [...a.me.all(reviewTexts)];
  assert.equal(saved.length, 1);
  assert.ok(saved[0]!.parts.every(part => !part.version));
});

test("the byte budget applies across the whole note and the next part past 500 is named without a read", { tags: ["review.shown"] }, async t => {
  const { a } = await desk();
  t.after(() => a.device.close());
  a.vault.seed(path, "![figure](first.png)\n\n![[second.pdf]]");
  a.vault.seedMeta("Notes/first.png", 30_000_000, 1000);
  a.vault.seedMeta("Notes/second.pdf", 21_000_000, 1000);
  assert.deepEqual((await check(a)).unchecked, ["second.pdf"]);
  assert.equal(a.vault.counts.bytes, 1);
  const clips = Array.from({ length: 501 }, (_, i) => "![[clip-" + i + ".md]]");
  a.vault.seed(path, clips.join("\n"));
  for (const i of clips.keys()) a.vault.seed("Notes/clip-" + i + ".md", "Item " + i);
  const before = a.vault.counts.reads;
  assert.deepEqual((await check(a)).unchecked, ["clip-500.md"]);
  assert.equal(a.vault.counts.reads - before, 501);
});

test("list refresh does not read an unchanged attachment again when another part changes", { tags: ["review.shown", "review.list"] }, async t => {
  const { a } = await desk();
  t.after(() => a.device.close());
  a.vault.seed(path, "![[plan.png]]\n![[terms.pdf]]", 1000);
  a.vault.seed(logo, "old", 1000);
  a.vault.seed("Notes/terms.pdf", "terms", 1000);
  await approve(a);
  assert.equal((await listed(a)).state, "approved");
  const before = a.vault.counts.bytes;
  a.vault.edit(logo, "new", { is: "other" }, 2000);
  assert.equal((await listed(a)).state, "changed");
  assert.equal(a.vault.counts.bytes - before, 1);
  const out = await check(a);
  assert.deepEqual(out.changedParts, ["plan.png"]);
  assert.equal(a.vault.counts.bytes - before, 3);
});

test("a shared logo is read once per change for 2,000 referring notes, with no wake-up for an unrelated note", { tags: ["review.shown", "review.list"] }, async t => {
  const { a, world } = await desk();
  t.after(() => a.device.close());
  const paths = Array.from({ length: 2_000 }, (_, i) => "Notes/Ref-" + i + ".md"), unrelated = "Notes/Other.md";
  const views = new Versions(() => a.vault.service);
  for (const one of paths) a.vault.seed(one, "![[plan.png]]", 1000);
  a.vault.seed(unrelated, "[[plan.png]]", 1000);
  a.vault.seed(logo, "old", 1000);
  const read = () => views.read([...paths, unrelated], a.me, a.reg());
  await read();
  const before = views.peek(paths[0]!, a.me, a.reg()), first = { ...a.vault.counts };
  assert.equal(first.bytes, 1);
  await read();
  assert.deepEqual(a.vault.counts, first);
  a.vault.edit(logo, "new", { is: "carrier" }, 2000);
  await world.run();
  const news = new Set([logo]), start = performance.now();
  assert.equal(views.affected(unrelated, news), false);
  assert.equal(paths.filter(p => views.affected(p, news)).length, paths.length);
  await read();
  const elapsed = performance.now() - start;
  assert.equal(a.vault.counts.bytes, 2);
  assert.equal(a.vault.counts.reads, first.reads);
  assert.notEqual(views.peek(paths[0]!, a.me, a.reg()), before);
  assert.equal(views.peek(paths.at(-1)!, a.me, a.reg()), views.peek(paths[0]!, a.me, a.reg()));
  t.diagnostic("Updating 2,000 views of one logo: " + elapsed.toFixed(1) + " ms");
  assert.ok(elapsed < 1_000);
});
