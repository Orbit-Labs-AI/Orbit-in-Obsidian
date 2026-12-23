import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createTeam } from "../../orbit-testkit/devices.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const { parseStatus } = loader.createSandbox().source("orbit-sync/src/git.js");
const PAGE = "Notes/minutes.md", MOVED = "Notes/minutes 5.md", OTHER = "Notes/report.md";
const text = what => Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of the ${what} ${what.repeat(3)}.`).join("\n") + "\n";
const [OLD, NEWS, REPORT] = ["minutes", "news", "report"].map(text), FILES = { "README.md": "init\n", [PAGE]: OLD, [OTHER]: REPORT };

async function teamOf(t, options = {}) {
  const team = await createTeam(t, { devices: ["alice", "bob"], files: FILES, ...options });
  await team.run(["alice", "bob"]);
  return { team, bob: team.device("bob"), alice: team.device("alice"), sent: path => (team.lab.remotePaths().includes(path) ? team.lab.remoteText(path) : null) };
}
const failsOnce = async bob => {
  bob.faults.fail("git update-ref", { times: 1 });
  await bob.sync();
  bob.faults.clear();
};
const status = (...fields) => parseStatus(fields.map(field => `${field}\0`).join("")).map(({ x, y, path, from }) => [x + y, path, ...(from ? [from] : [])]);

describe("a new page under a name that Git's index has as deleted goes to the team", () => {
  for (const [what, leave, moved] of [
    ["after git mv", bob => { bob.git("mv", PAGE, MOVED); }, OLD],
    ["after git rm", bob => { bob.git("rm", "-q", PAGE); }, null],
    ["after git rm --cached", bob => { bob.git("rm", "-q", "--cached", PAGE); }, null],
    ["after a deletion whose commit failed at the last step", async bob => { bob.remove(PAGE); await failsOnce(bob); }, null],
    ["after a rename whose commit failed at the last step", async bob => { bob.rename(PAGE, MOVED); await failsOnce(bob); }, OLD],
  ]) for (const restarts of [false, true]) {
    it(what + (restarts ? ", also when Obsidian starts again before the next sync" : ""), async t => {
      const { team, bob, alice, sent } = await teamOf(t);
      await leave(bob);
      bob.write(PAGE, NEWS);
      if (restarts) bob.restart();
      await team.run(["bob", "alice", "bob"]);
      assert.deepEqual([sent(PAGE), sent(MOVED), alice.text(PAGE), bob.text(PAGE)], [NEWS, moved, NEWS, NEWS]);
      assert.deepEqual([bob.git("status", "--porcelain"), bob.status().state], ["", "synced"]);
    });
  }
});

it("an index that another program has filled for one page only deletes nothing, and the edits go out", async t => {
  const { team, bob, sent } = await teamOf(t);
  bob.write(PAGE, NEWS);
  bob.git("read-tree", "--empty");
  bob.git("add", "README.md");
  await team.run(["bob", "alice", "bob"]);
  assert.deepEqual([sent(PAGE), sent(OTHER), bob.text(OTHER)], [NEWS, REPORT, REPORT]);
  assert.deepEqual([bob.git("status", "--porcelain"), bob.status().state, bob.status().heldDeletes ?? null], ["", "synced", null]);
});

it("a page that the member may not edit waits as an edit, not as a deletion, when Git's index has it as deleted", async t => {
  const rules = { [PAGE]: { owners: ["alice"], editors: [] } };
  const { team, bob, sent } = await teamOf(t, { hooks: device => ({ access: () => ({ rules, admins: ["maint"], actor: device.login, key: device.login }) }) });
  bob.git("rm", "-q", PAGE);
  bob.write(PAGE, NEWS);
  await team.run(["bob", "alice", "bob"]);
  assert.deepEqual([sent(PAGE), bob.text(PAGE)], [OLD, NEWS]);
  assert.deepEqual(bob.status().heldAccess.map(e => [e.path, e.action]), [[PAGE, "edit"]]);
});

it("the status names each path once: a file that the index has as deleted and that stands there is a change", () => {
  assert.deepEqual(status("D  a.md", "D  b.md", "?? a.md", "?? c.md"), [["D ", "b.md"], ["MM", "a.md"], ["??", "c.md"]]);
  assert.deepEqual(status("R  b.md", "a.md", "?? a.md"), [["A ", "b.md"], ["MM", "a.md"]]);
  assert.deepEqual(status("RM b.md", "a.md", " D c.md"), [["RM", "b.md", "a.md"], [" D", "c.md"]]);
});
