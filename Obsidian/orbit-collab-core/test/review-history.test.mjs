import { test } from "node:test";
import assert from "node:assert/strict";
import { MINUTE, PAGE, pageText, reviewTeam } from "./helpers/review-team.mjs";
import { recordedHistory } from "./helpers/review-history.mjs";
import { decisionAbout, threadOn, uuid } from "./helpers/lifecycle-devices.mjs";

const OLD = "Docs/report W50.md", UNREAD = "Nobody has read this", REWRITTEN = "Rewritten from top to bottom";
const check = (device, path) => device.run(reviews => reviews.check(path));

async function approvedReport(t, options) {
  const team = reviewTeam(t, options), alice = await team.device("alice"), bob = await team.device("bob"), git = recordedHistory(team);
  await git.commit(["A", PAGE]);
  await alice.run(reviews => reviews.request(PAGE));
  await git.commit(["M", PAGE]);
  await bob.step("approved");
  await git.commit(["M", PAGE]);
  return { team, alice, bob, git };
}

async function renamedReport(t) {
  const session = await approvedReport(t), { alice, git } = session;
  alice.rename(PAGE, OLD);
  await git.commit(["R", PAGE, OLD]);
  return session;
}

async function shows({ team }, path, review) {
  for (const device of team.devices) {
    assert.equal(device.review(path), review, device.name);
    assert.equal((await check(device, path)).state, review.split(",")[0], device.name);
  }
}
const waits = (session, path) => shows(session, path, "pending, round 1");

test("a renamed report keeps its approval on every device, and the next report at its old path waits for its own review", async t => {
  const session = await renamedReport(t), { team, alice, git } = session;
  alice.write(PAGE, pageText(["bob"], { body: "Next week" }));
  await git.commit(["A", PAGE]);
  await shows(session, OLD, "approved, round 1");
  await waits(session, PAGE);
  for (const device of team.devices) assert.equal(device.row().decisionId, "");
});

test("a device that knows the rename from Git alone keeps a copy at the old path unapproved after the original loses its line", async t => {
  const session = await renamedReport(t), { alice, git } = session;
  alice.write(PAGE, alice.text(OLD).replace("Body", UNREAD));
  await git.commit(["A", PAGE]);
  alice.write(OLD, pageText(["bob"], { line: "" }));
  await git.commit(["M", OLD]);
  await waits(session, PAGE);
});

test("a new report at the old path still waits for its reviewer after the renamed original is deleted", async t => {
  const session = await renamedReport(t), { alice, git } = session;
  alice.write(PAGE, pageText(["bob"], { body: UNREAD }));
  await git.commit(["A", PAGE]);
  alice.remove(OLD);
  await git.commit(["D", OLD]);
  await waits(session, PAGE);
});

for (const [name, change, status] of [
  ["is deleted", alice => alice.remove(OLD), "D"],
  ["loses its line", alice => alice.write(OLD, pageText(["bob"], { line: "" })), "M"],
]) test(`a copy that was renamed away from the old path stays unapproved after the original ${name}`, async t => {
  const session = await renamedReport(t), { alice, git } = session, NEXT = "Docs/report W51.md";
  alice.write(PAGE, alice.text(OLD).replace("Body", UNREAD));
  await git.commit(["A", PAGE]);
  alice.rename(PAGE, NEXT);
  await git.commit(["R", PAGE, NEXT]);
  await waits(session, NEXT);
  change(alice);
  assert.equal(alice.review(NEXT), "pending, round 1", "before the commit as well");
  await git.commit([status, OLD]);
  await waits(session, NEXT);
});

test("the timeline of a page lists its own comments, also once it was written anew, and none of a deleted page that had its name before", async t => {
  const { team, alice, git } = await approvedReport(t), EARLIER = uuid(1), LATER = uuid(2);
  const say = (id, path) => team.settle(alice.plugin.api.mutate("comment", id, threadOn(id, path)));
  const rootsOn = (device, path) => [...device.load("orbit-core/collab/history-paths.js").reviewRoots(device.plugin.api, device.journal.list("comment"), path).keys()];
  const lists = (...ids) => { for (const device of team.devices) assert.deepEqual([rootsOn(device, PAGE), rootsOn(device, OLD)], [[], ids], device.name); };
  await say(EARLIER, PAGE);
  alice.rename(PAGE, OLD);
  await git.commit(["R", PAGE, OLD]);
  lists(EARLIER);
  alice.remove(OLD);
  await git.commit(["D", OLD]);
  alice.write(OLD, pageText(["bob"], { body: UNREAD }));
  await git.commit(["A", OLD]);
  lists();
  await say(LATER, OLD);
  alice.remove(OLD);
  await git.commit(["D", OLD]);
  alice.write(OLD, pageText(["bob"], { body: REWRITTEN }));
  await git.commit(["A", OLD]);
  lists(LATER);
});

test("the change history of a decision lists the renames of its page, also after that page was deleted, and none of the page that has its name now", async t => {
  const { team, alice, git } = await approvedReport(t), DECISION = uuid(3), DRAFT = "Docs/draft.md";
  for (const device of team.devices) device.journal.team = () => ({ decisionFormat: 2 });
  await team.settle(alice.plugin.api.mutate("decision", DECISION, decisionAbout(PAGE)));
  alice.rename(PAGE, OLD);
  await git.commit(["R", PAGE, OLD]);
  alice.remove(OLD);
  await git.commit(["D", OLD]);
  alice.write(DRAFT, pageText(["bob"], { body: UNREAD }));
  await git.commit(["A", DRAFT]);
  alice.rename(DRAFT, PAGE);
  await git.commit(["R", DRAFT, PAGE]);
  for (const device of team.devices) {
    const { events } = await team.settle(device.load("orbit-core/collab/trajectory.js").decisionTimeline(device.plugin.api, DECISION));
    assert.deepEqual(events.filter(({ type }) => type === "moved").map(({ from, to }) => [from, to]), [[PAGE, OLD]], device.name);
  }
});

test("a copy of a copy, made after the original was deleted, stays unapproved when the first copy gets its own review", async t => {
  const session = await renamedReport(t), { alice, git } = session, FIRST = "Docs/copy.md", SECOND = "Docs/copy of the copy.md";
  alice.write(FIRST, alice.text(OLD).replace("Body", UNREAD));
  await git.commit(["A", FIRST]);
  alice.remove(OLD);
  await git.commit(["D", OLD]);
  alice.write(SECOND, alice.text(FIRST));
  await git.commit(["A", SECOND]);
  await alice.run(reviews => reviews.request(FIRST));
  await git.commit(["M", FIRST]);
  await waits(session, SECOND);
});

test("the next version of a deleted report waits for its own review although it was made from the approved text", async t => {
  const session = await approvedReport(t), { alice, git } = session, text = alice.text();
  alice.remove(PAGE);
  await git.commit(["D", PAGE]);
  alice.write(PAGE, text.replace("Body", UNREAD));
  await git.commit(["A", PAGE]);
  await waits(session, PAGE);
});

test("an approved report that is deleted and put back with the text that was read keeps its approval", async t => {
  const session = await approvedReport(t), { alice, git } = session, text = alice.text();
  alice.remove(PAGE);
  await git.commit(["D", PAGE]);
  alice.write(PAGE, text);
  await git.commit(["A", PAGE]);
  await shows(session, PAGE, "approved, round 1");
});

test("a report that is renamed and renamed back keeps its approval although another page had its name in between", async t => {
  const session = await renamedReport(t), { alice, git } = session;
  alice.write(PAGE, pageText(["bob"], { body: UNREAD }));
  await git.commit(["A", PAGE]);
  alice.remove(PAGE);
  await git.commit(["D", PAGE]);
  alice.rename(OLD, PAGE);
  await git.commit(["R", OLD, PAGE]);
  await shows(session, PAGE, "approved, round 1");
});

test("a report that a merge keeps although a colleague deleted it keeps its review; an approval given before counts for publishing only once it is renewed", async t => {
  const { team, alice, bob, git } = await approvedReport(t);
  await git.commit(["D", PAGE]);
  for (const device of team.devices) {
    assert.equal(device.review(), "approved, round 1", device.name);
    await assert.rejects(check(device, PAGE), { code: "NOT_READY" }, device.name);
  }
  await alice.run(reviews => reviews.request(PAGE));
  await git.commit(["M", PAGE]);
  await bob.step("approved", { expected: "pending" });
  await git.commit(["M", PAGE]);
  await shows({ team }, PAGE, "approved, round 2");
});

test("a page that moves to the place of a deleted report does not take over its approval", async t => {
  const session = await approvedReport(t), { alice, git } = session, OTHER = "Docs/other.md";
  alice.write(OTHER, pageText(["bob"], { body: UNREAD }));
  await git.commit(["A", OTHER]);
  alice.remove(PAGE);
  await git.commit(["D", PAGE]);
  alice.rename(OTHER, PAGE);
  await git.commit(["R", OTHER, PAGE]);
  await waits(session, PAGE);
});

async function writtenAnew(t, { isRenamed = false, line = text => text.replace("Body", REWRITTEN), first = async () => {}, bobsClock = 0 } = {}) {
  const team = reviewTeam(t), alice = await team.device("alice"), bob = await team.device("bob", { offsetMs: bobsClock }), git = recordedHistory(team), session = { team, alice, bob, git };
  await git.commit(["A", PAGE]);
  const { decisionId } = await alice.run(reviews => reviews.request(PAGE));
  await git.commit(["M", PAGE]);
  await first(session);
  const path = isRenamed ? OLD : PAGE;
  if (isRenamed) { alice.rename(PAGE, OLD); await git.commit(["R", PAGE, OLD]); }
  const text = alice.text(path);
  alice.remove(path);
  await git.commit(["D", path]);
  alice.write(path, line(text));
  await git.commit(["A", path]);
  return { ...session, path, decisionId };
}
const asksForChanges = async ({ bob, git }) => { await bob.step("changes-requested"); await git.commit(["M", PAGE]); };
const isSameReview = ({ team, decisionId }, path) => { for (const device of team.devices) assert.deepEqual([device.row(path).decisionId, device.row(path).requester], [decisionId, "alice"], device.name); };

for (const isRenamed of [false, true]) for (const [line, rewrite] of [["its line", text => text.replace("Body", REWRITTEN)], ["a line of its own", () => pageText(["bob"], { body: REWRITTEN })]]) {
  const name = `${isRenamed ? "that was renamed before and " : ""}that an agent deletes and writes anew under its name with ${line}`;

  test(`the member who asked hears about a request for changes on a waiting page ${name}`, async t => {
    const session = await writtenAnew(t, { isRenamed, line: rewrite }), { alice, bob, git, path } = session;
    await shows(session, path, "pending, round 1");
    isSameReview(session, path);
    await bob.step("changes-requested", { file: path, expected: "pending" });
    await git.commit(["M", path]);
    assert.equal(alice.row(path).waiting, true);
    isSameReview(session, path);
  });

  test(`a request for changes stands until the revision is reported on a page ${name}`, async t => {
    const session = await writtenAnew(t, { isRenamed, line: rewrite, first: asksForChanges }), { alice, git, path } = session;
    await shows(session, path, "changes-requested, round 1");
    await alice.step("revised", { file: path });
    await git.commit(["M", path]);
    await shows(session, path, "revised, round 2");
    isSameReview(session, path);
  });

  test(`a review that went on with a page ${name} goes with its renames and ends, once approved, with its deletion`, async t => {
    const session = await writtenAnew(t, { isRenamed, line: rewrite }), { alice, bob, git, path } = session, NEXT = "Docs/2026/report.md", COPY = "Docs/copy.md";
    alice.rename(path, NEXT);
    await git.commit(["R", path, NEXT]);
    await shows(session, NEXT, "pending, round 1");
    await bob.step("approved", { file: NEXT });
    await git.commit(["M", NEXT]);
    alice.rename(NEXT, path);
    await git.commit(["R", NEXT, path]);
    await shows(session, path, "approved, round 1");
    isSameReview(session, path);
    const text = alice.text(path);
    alice.write(COPY, text.replace(REWRITTEN, UNREAD));
    await git.commit(["A", COPY]);
    await waits(session, COPY);
    alice.remove(path);
    await git.commit(["D", path]);
    await waits(session, COPY);
    alice.write(path, text.replace(REWRITTEN, UNREAD));
    await git.commit(["A", path]);
    await waits(session, path);
  });
}

for (const isCommitted of [false, true]) test(`an approval of the next version of a waiting page counts on every device although it was renamed ${isCommitted ? "a moment ago" : "before its first commit, which only one device knows"}`, async t => {
  const team = reviewTeam(t), alice = await team.device("alice"), bob = await team.device("bob"), git = recordedHistory(team), session = { team, alice, bob, git };
  await git.commit(["A", PAGE]);
  const { decisionId } = await alice.run(reviews => reviews.request(PAGE));
  await git.commit(["M", PAGE]);
  alice.remove(PAGE);
  await git.commit(["D", PAGE]);
  alice.write(PAGE, pageText(["bob"], { body: REWRITTEN }));
  if (isCommitted) await git.commit(["A", PAGE]); else await team.sync();
  bob.rename(PAGE, OLD);
  if (!isCommitted) await git.commit(["A", OLD]);
  await bob.step("approved", { file: OLD, expected: "pending" });
  await git.commit(isCommitted ? ["R", PAGE, OLD] : ["M", OLD]);
  await shows(session, OLD, "approved, round 1");
  assert.deepEqual(new Set(team.devices.map(device => [device.row(OLD).decisionId === decisionId, device.row(OLD).requester].join())), new Set([isCommitted ? "true,alice" : "false,"]), "the review goes on only where every device can see it");
});

test("an approval of a page that was written anew counts although the reviewer's clock is behind its deletion", async t => {
  const session = await writtenAnew(t, { bobsClock: -10 * MINUTE }), { bob, git } = session;
  await bob.step("approved", { expected: "pending" });
  await git.commit(["M", PAGE]);
  await shows(session, PAGE, "approved, round 1");
  isSameReview(session, PAGE);
});

for (const [name, place, change] of [
  ["written", alice => alice.write(PAGE, pageText(["bob"], { body: UNREAD })), ["A", PAGE]],
  ["moved into place", alice => alice.rename("Docs/draft.md", PAGE), ["R", "Docs/draft.md", PAGE]],
]) test(`a review asked for right after the old report was renamed and the next one ${name} reaches the next one, although one commit records it all`, async t => {
  const session = await approvedReport(t), { alice, bob, git } = session;
  alice.write("Docs/draft.md", pageText(["bob"], { body: UNREAD }));
  await git.commit(["A", "Docs/draft.md"]);
  alice.rename(PAGE, OLD);
  await session.team.pass(1000);
  place(alice);
  await session.team.pass(1000);
  const { decisionId } = await alice.run(reviews => reviews.request(PAGE));
  await session.team.pass(5000);
  await git.commit(["R", PAGE, OLD], change);
  await shows(session, OLD, "approved, round 1");
  await waits(session, PAGE);
  for (const device of session.team.devices) assert.deepEqual([device.row().decisionId, device.row().requester], [decisionId, "alice"], device.name);
  await bob.step("changes-requested", { expected: "pending" });
  await git.commit(["M", PAGE]);
  assert.equal(alice.row().waiting, true, "the member who asked hears about the request for changes");
  await shows(session, OLD, "approved, round 1");
});

for (const [name, move, status] of [
  ["renamed in the same commit, which Git reports as a changed and a new page", async ({ alice }) => alice.rename(PAGE, OLD), "M"],
  ["cut in one commit and pasted under its new name in the next", async ({ alice, git }, text) => { alice.remove(PAGE); await git.commit(["D", PAGE]); alice.write(OLD, text); }, "A"],
]) test(`a review asked for on the next report reaches it when the old one was ${name}`, async t => {
  const session = await approvedReport(t), { team, alice, git } = session;
  await move(session, alice.text());
  await team.pass(1000);
  alice.write(PAGE, pageText(["bob"], { body: UNREAD }));
  await team.pass(1000);
  const { decisionId } = await alice.run(reviews => reviews.request(PAGE));
  await git.commit(["A", OLD], [status, PAGE]);
  await waits(session, PAGE);
  for (const device of team.devices) assert.deepEqual([device.row().decisionId, device.row().requester], [decisionId, "alice"], device.name);
});

test("a page that is renamed before its first commit keeps the review asked for under its first name, and a copy made later does not get it", async t => {
  const team = reviewTeam(t, { files: {} }), alice = await team.device("alice"), bob = await team.device("bob"), git = recordedHistory(team), DRAFT = "Docs/draft.md", COPY = "Docs/copy.md";
  alice.write(DRAFT, pageText(["bob"]));
  const { decisionId } = await alice.run(reviews => reviews.request(DRAFT));
  await team.pass(2000);
  alice.rename(DRAFT, PAGE);
  await git.commit(["A", PAGE]);
  for (const device of team.devices) assert.deepEqual([device.row().decisionId, device.row().requester], [decisionId, "alice"], device.name);
  await bob.step("approved", { expected: "pending" });
  await git.commit(["M", PAGE]);
  await shows({ team }, PAGE, "approved, round 1");
  alice.write(COPY, alice.text().replace("Body", UNREAD));
  await git.commit(["A", COPY]);
  alice.remove(PAGE);
  await git.commit(["D", PAGE]);
  await waits({ team }, COPY);
});

test("an approved report that an agent writes anew with a line of its own waits for its reviewer, and the next request opens the second round", async t => {
  const session = await approvedReport(t), { team, alice, git } = session, { decisionId } = alice.row();
  alice.write(PAGE, pageText(["bob"], { body: UNREAD }));
  await git.commit(["M", PAGE]);
  await waits(session, PAGE);
  assert.equal((await alice.run(reviews => reviews.request(PAGE))).state, "pending");
  await git.commit(["M", PAGE]);
  await shows(session, PAGE, "pending, round 2");
  for (const device of team.devices) assert.equal(device.row().decisionId, decisionId);
});

test("a page whose rename Git missed, since it was rewritten as well, keeps its review, and a copy made later does not get it", async t => {
  const session = await approvedReport(t), { alice, git } = session, COPY = "Docs/copy.md";
  alice.rename(PAGE, OLD);
  alice.edit(text => text.replace("Body", REWRITTEN), OLD);
  await git.commit(["D", PAGE], ["A", OLD]);
  await shows(session, OLD, "approved, round 1");
  alice.write(COPY, alice.text(OLD).replace(REWRITTEN, UNREAD));
  await git.commit(["A", COPY]);
  alice.remove(OLD);
  await git.commit(["D", OLD]);
  await waits(session, COPY);
});

test("a verdict on a page that was just renamed again stays with it, although Git missed its first rename and another page has the old name", async t => {
  const session = await approvedReport(t), { alice, bob, git } = session, NEXT = "Docs/report W51.md";
  alice.rename(PAGE, OLD);
  alice.edit(text => text.replace("Body", REWRITTEN), OLD);
  await git.commit(["D", PAGE], ["A", OLD]);
  alice.write(PAGE, pageText(["bob"], { body: UNREAD }));
  await git.commit(["A", PAGE]);
  await alice.run(reviews => reviews.request(OLD));
  await git.commit(["M", OLD]);
  bob.rename(OLD, NEXT);
  await bob.step("changes-requested", { file: NEXT, expected: "pending" });
  assert.deepEqual([bob.review(NEXT), bob.review()], ["changes-requested, round 2", "pending, round 1"], "before the commit as well");
  await git.commit(["R", OLD, NEXT]);
  await shows(session, NEXT, "changes-requested, round 2");
  await waits(session, PAGE);
});

test("an approval is not confirmed before the history of the page has been read", async t => {
  const { team, git } = await approvedReport(t), cold = await team.device("bob", { indexed: false });
  await assert.rejects(check(cold, PAGE), { code: "NOT_READY" });
  await git.follow(cold);
  assert.equal((await check(cold, PAGE)).state, "approved");
});

test("a review asked for on a computer whose clock is behind belongs to the page that was written after a deletion", async t => {
  const { team, alice, git } = await approvedReport(t);
  alice.remove(PAGE);
  await git.commit(["D", PAGE]);
  alice.write(PAGE, pageText(["bob"], { body: UNREAD }));
  await git.commit(["A", PAGE]);
  const late = await team.device("carol", { offsetMs: -30 * MINUTE });
  await git.follow(late);
  const { decisionId } = await late.run(reviews => reviews.request(PAGE));
  assert.ok(decisionId, "the request is bound to the page");
  await git.commit(["M", PAGE]);
  for (const device of team.devices) assert.deepEqual([device.row().decisionId, device.row().requester], [decisionId, "carol"], device.name);
});

async function pendingReport(t) {
  const team = reviewTeam(t), alice = await team.device("alice"), bob = await team.device("bob"), git = recordedHistory(team);
  await git.commit(["A", PAGE]);
  const { decisionId } = await alice.run(reviews => reviews.request(PAGE));
  await git.commit(["M", PAGE]);
  const ended = device => device.load("orbit-core/collab/notification-links.js").boundDecision(device.app, device.journal.get("decision", decisionId));
  return { team, alice, bob, git, ended };
}

test("the review of a deleted page is archived with it on every device, also when another page has its name", async t => {
  const another = () => pageText(["bob"], { body: "Another report" });
  for (const [what, name, next, isApproved] of [
    ["nothing at the name", PAGE, null], ["a page without a review", PAGE, () => pageText([], { line: "", body: "Notes" })], ["renamed first, and another page has its first name", OLD, another],
    ["approved, and another page", PAGE, another, true], ["approved, and the next version with a copied line", PAGE, text => text.replace("Body", "The next version"), true],
  ]) {
    const { team, alice, bob, git, ended } = await pendingReport(t);
    if (isApproved) { await bob.step("approved"); await git.commit(["M", PAGE]); }
    if (name !== PAGE) { alice.rename(PAGE, name); await git.commit(["R", PAGE, name]); }
    const text = alice.text(name);
    alice.remove(name);
    await git.commit(["D", name]);
    if (next) { alice.write(PAGE, next(text)); await git.commit(["A", PAGE]); }
    for (const device of team.devices) {
      const { at, ...end } = ended(device) || {};
      assert.deepEqual([end.path, end.by, end.reason, at > 0], [name, "alice", "review", true], what + ", " + device.name);
    }
  }
});

test("a review that ended with its page does not show as open again while the commits of a pull are read", async t => {
  const { team, alice, bob, git, ended } = await pendingReport(t);
  await bob.step("approved");
  await git.commit(["M", PAGE]);
  alice.remove(PAGE);
  await git.commit(["D", PAGE]);
  alice.write(PAGE, pageText(["bob"], { body: "Another report" }));
  await git.commit(["A", PAGE]);
  bob.moves.pullBegins({ target: "f".repeat(40) });
  assert.equal(bob.moves.isRead(), false, "the pull has not been read");
  assert.equal(ended(bob)?.path, PAGE);
  const late = await team.device("carol", { start: false, indexed: false });
  await late.journal.refresh();
  assert.equal(ended(late), null, "a device that has never read the history cannot tell");
});

test("a review goes on, and is not archived, while its page lives, was put back at once, or its deletion is not known yet", async t => {
  const { team, alice, git, ended } = await pendingReport(t), nobody = what => { for (const device of team.devices) assert.equal(ended(device), null, what + ", " + device.name); };
  nobody("the page is there");
  alice.rename(PAGE, OLD);
  await git.commit(["R", PAGE, OLD]);
  alice.write(PAGE, pageText(["bob"], { body: "Next week" }));
  await git.commit(["A", PAGE]);
  nobody("renamed, and another page has its name");
  const text = alice.text(OLD);
  alice.remove(OLD);
  await git.commit(["D", OLD]);
  alice.write(OLD, text);
  await git.commit(["A", OLD]);
  nobody("put back within the hour");
  for (const [what, next] of [["written anew with its line", text.replace("Body", "The next version")], ["written anew with a line of its own", pageText(["bob"], { body: "Another report" })]]) {
    alice.remove(OLD);
    await git.commit(["D", OLD]);
    alice.write(OLD, next);
    await git.commit(["A", OLD]);
    nobody(what);
  }
  const late = await team.device("bob", { start: false, indexed: false });
  await late.journal.refresh();
  assert.equal(ended(late), null, "a device that has not read the history yet");
});

for (const [what, next, kept, isRenamed] of [
  ["another report takes its name", () => pageText(["bob"], { body: "Next week" }), true],
  ["it was renamed in Obsidian and another report takes its name", () => pageText(["bob"], { body: "Next week" }), true, true],
  ["its name goes to a page without a review", () => pageText([], { line: "", body: "Notes" }), true],
  ["the original stays and only loses its line later", null, false],
  ["the original stays and loses its line in that commit", text => text.replace(/^> \[!success.*\n\n/m, ""), false],
]) test("a report whose text went to a new name in one commit " + (kept ? "keeps its approval on every device" : "is a copy that nobody has read") + " when " + what, async t => {
  const session = await approvedReport(t), { team, alice, git } = session, text = alice.text();
  if (isRenamed) alice.rename(PAGE, OLD); else alice.write(OLD, text);
  if (next) alice.write(PAGE, next(text));
  await git.commit(["A", OLD]);
  if (!next) { await waits(session, OLD); alice.write(PAGE, pageText(["bob"], { line: "" })); await git.commit(["M", PAGE]); }
  for (const device of team.devices) { device.reviews.list(); await team.pass(1000); }
  if (!kept) return waits(session, OLD);
  await shows(session, OLD, "approved, round 1");
  if (next().includes("bob")) await waits(session, PAGE);
  alice.rename(OLD, "Docs/2026/report W50.md");
  await git.commit(["R", OLD, "Docs/2026/report W50.md"]);
  await shows(session, "Docs/2026/report W50.md", "approved, round 1");
  const late = await team.device("bob", { start: false, indexed: false });
  await git.follow(late);
  late.reviews.list();
  await team.pass(1000);
  await shows({ team: { devices: [late] } }, "Docs/2026/report W50.md", "approved, round 1");
});
