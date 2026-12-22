import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGE, pageText, reviewTeam } from "./helpers/review-team.mjs";
import { recordedHistory } from "./helpers/review-history.mjs";

const OLD = "Docs/report W50.md";

async function renamedReport(t) {
  const team = reviewTeam(t), alice = await team.device("alice"), bob = await team.device("bob"), git = recordedHistory(team);
  for (const device of team.devices) git.follow(device);
  await git.commit(["A", PAGE]);
  await alice.run(reviews => reviews.request(PAGE));
  await git.commit(["M", PAGE]);
  await bob.step("approved");
  await git.commit(["M", PAGE]);
  alice.rename(PAGE, OLD);
  await git.commit(["R", PAGE, OLD]);
  return { team, alice, git };
}

test("a renamed report keeps its approval on every device, and the next report at its old path waits for its own review", async t => {
  const { team, alice, git } = await renamedReport(t);
  alice.write(PAGE, pageText(["bob"], { body: "Next week" }));
  await git.commit(["A", PAGE]);
  for (const device of team.devices) {
    assert.equal(device.review(OLD), "approved, round 1");
    assert.equal(device.review(), "pending, round 1");
    assert.equal(device.row().decisionId, "");
  }
});

test("a device that knows the rename from Git alone keeps a copy at the old path unapproved after the original loses its line", async t => {
  const { team, alice, git } = await renamedReport(t);
  alice.write(PAGE, alice.text(OLD).replace("Body", "Next week"));
  await git.commit(["A", PAGE]);
  alice.write(OLD, pageText(["bob"], { line: "" }));
  await git.commit(["M", OLD]);
  for (const device of team.devices) {
    assert.equal(device.review(), "pending, round 1");
    assert.equal((await device.run(reviews => reviews.check(PAGE))).state, "pending");
  }
});
