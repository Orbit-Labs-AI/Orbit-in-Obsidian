import { test } from "node:test";
import assert from "node:assert/strict";
import { MINUTE, PAGE, pageText, reviewTeam } from "./helpers/review-team.mjs";
import { recordedHistory } from "./helpers/review-history.mjs";

const OLD = "Docs/report W50.md", NEXT = "Docs/report v2.md", COPY = "Docs/copy.md", UNREAD = "Nobody has read this", LONG = Array.from({ length: 12 }, (_, line) => `Finding ${line + 1} of this week, written out in one line`).join("\n");
const check = (device, path = PAGE) => device.run(reviews => reviews.check(path));

async function askedFor(t, { clocks = {}, body = "Body" } = {}) {
  const team = reviewTeam(t, { files: { [PAGE]: pageText(["bob"], { body }) } }), alice = await team.device("alice", { offsetMs: clocks.alice }), bob = await team.device("bob", { offsetMs: clocks.bob }), git = recordedHistory(team);
  await git.commit(["A", PAGE]);
  const { decisionId } = await alice.run(reviews => reviews.request(PAGE));
  await git.commit(["M", PAGE]);
  return { team, alice, bob, git, decisionId };
}
async function approved(t, options) {
  const session = await askedFor(t, options);
  await session.bob.step("approved");
  await session.git.commit(["M", PAGE]);
  return session;
}
async function shows({ team }, path, review) {
  for (const device of team.devices) assert.deepEqual([device.review(path), (await check(device, path)).state], [review, review.split(",")[0]], device.name + ", " + path);
}

for (const [who, wait] of [["its author the next day", 20 * 60 * MINUTE], ["a colleague", 10 * MINUTE]]) test(`an approved page that was deleted by mistake keeps its approval when ${who} puts it back unchanged`, async t => {
  const session = await approved(t), { team, alice, bob, git } = session, text = alice.text();
  alice.remove(PAGE);
  await git.commit(["D", PAGE]);
  await team.pass(wait);
  const by = who === "a colleague" ? bob : alice;
  by.write(PAGE, text);
  await git.commitAs(by.login, ["A", PAGE]);
  await shows(session, PAGE, "approved, round 1");
});

test("when one commit holds the rename of an approved page and a page made from it at the old name, the approval stays with the text that was read", async t => {
  for (const [original, copy, results] of [
    [text => text, text => text.replace(LONG, UNREAD), ["approved, round 1", "pending, round 1"]],
    [text => text + "One more line\n", text => text.replace(LONG, UNREAD), ["approved, round 1", "pending, round 1"]],
    [text => text.replace(LONG, UNREAD), text => text + "One more line\n", ["pending, round 1", "approved, round 1"]],
    [text => text + "One more line\n", text => text + "Another line\n", ["pending, round 1", "pending, round 1"]],
  ]) {
    const session = await approved(t, { body: LONG }), { alice, git } = session, text = alice.text();
    alice.rename(PAGE, OLD);
    alice.write(OLD, original(text));
    alice.write(PAGE, copy(text));
    await git.commit(["A", OLD], ["M", PAGE]);
    await shows(session, OLD, results[0]);
    await shows(session, PAGE, results[1]);
  }
});

test("a clock that is ahead does not give the approval of a renamed page to a copy at its old name, nor to the next page after a deletion", async t => {
  for (const clocks of [{ alice: 9 * MINUTE }, { alice: 9 * MINUTE, bob: -9 * MINUTE }]) {
    const renamed = await approved(t, { clocks });
    renamed.bob.rename(PAGE, OLD);
    await renamed.git.commit(["R", PAGE, OLD]);
    renamed.bob.write(PAGE, renamed.bob.text(OLD).replace("Body", UNREAD));
    await renamed.git.commit(["A", PAGE]);
    await shows(renamed, OLD, "approved, round 1");
    await shows(renamed, PAGE, "pending, round 1");
    const deleted = await approved(t, { clocks }), text = deleted.bob.text();
    deleted.bob.remove(PAGE);
    await deleted.git.commit(["D", PAGE]);
    deleted.bob.write(PAGE, text.replace("Body", UNREAD));
    await deleted.git.commit(["A", PAGE]);
    await shows(deleted, PAGE, "pending, round 1");
  }
});

const rewrites = {
  "under another name with its line": async ({ alice, git }) => { const text = alice.text(); alice.remove(PAGE); await git.commit(["D", PAGE]); alice.write(NEXT, text.replace("Body", "Revised")); await git.commit(["A", NEXT]); return NEXT; },
  "under its name with a line of its own, while an older copy has the line": async ({ alice, git }) => {
    alice.write(COPY, alice.text().replace("Body", "A copy"));
    await git.commit(["A", COPY]);
    alice.remove(PAGE);
    await git.commit(["D", PAGE]);
    alice.write(PAGE, pageText(["bob"], { body: "Revised" }));
    await git.commit(["A", PAGE]);
    return PAGE;
  },
};
for (const [how, rewrite] of Object.entries(rewrites)) {
  test(`the member who asked hears about a request for changes when the waiting page is deleted and goes on ${how}`, async t => {
    const session = await askedFor(t), { alice, bob, git } = session, path = await rewrite(session);
    await shows(session, path, "pending, round 1");
    await bob.step("changes-requested", { file: path, expected: "pending" });
    await git.commit(["M", path]);
    await shows(session, path, "changes-requested, round 1");
    assert.deepEqual([alice.row(path).requester, alice.row(path).waiting], ["alice", true]);
    await alice.step("revised", { file: path });
    await git.commit(["M", path]);
    await shows(session, path, "revised, round 2");
  });

  test(`a request for changes stands until the revision is reported when the page is deleted and goes on ${how}`, async t => {
    const session = await askedFor(t), { alice, bob, git } = session;
    await bob.step("changes-requested");
    await git.commit(["M", PAGE]);
    const path = await rewrite(session);
    await shows(session, path, "changes-requested, round 1");
    await alice.step("revised", { file: path });
    await git.commit(["M", path]);
    await shows(session, path, "revised, round 2");
    await bob.step("approved", { file: path, expected: "revised" });
    await git.commit(["M", path]);
    await shows(session, path, "approved, round 2");
  });
}

test("an approval of a page that went on under another name stays with it when it is renamed and copied, and never comes back to the old name", async t => {
  const session = await askedFor(t), { alice, bob, git } = session, path = await rewrites["under another name with its line"](session), LATER = "Docs/2026/report.md";
  await bob.step("approved", { file: path, expected: "pending" });
  await git.commit(["M", path]);
  await shows(session, path, "approved, round 1");
  alice.rename(path, LATER);
  await git.commit(["R", path, LATER]);
  for (const other of [COPY, path]) {
    alice.write(other, alice.text(LATER).replace("Revised", UNREAD));
    await git.commit(["A", other]);
    await shows(session, other, "pending, round 1");
  }
  alice.write(PAGE, pageText(["bob"], { body: UNREAD }));
  await git.commit(["A", PAGE]);
  await shows(session, LATER, "approved, round 1");
  assert.match(alice.review(), /^pending/);
});

test("an approved page that a merge kept after its deletion is refused with what helps, not with a request to wait", async t => {
  const { team, git } = await approved(t);
  await git.commit(["D", PAGE]);
  for (const device of team.devices) await assert.rejects(check(device), error => error.code === "CONFLICT" && /history says that it was deleted\. Request the review again/.test(error.message), device.name);
});
