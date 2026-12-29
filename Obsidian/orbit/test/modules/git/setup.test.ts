import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearGitLock, confirmBackup, gitDesk, gitTeamDestination, restoreGitTimers, reviewGit, updateIgnoreBlock, type GitDesk,
} from "../../../src/contracts/git-backup.ts";
import { contract, implement, offer, type Module } from "../../../src/kernel/index.ts";
import { gitSetup } from "../../../src/modules/git/setup.ts";
import { Device, World } from "../../kit/world/world.ts";

const git = contract({
  id: "git", settings: [gitTeamDestination],
  operations: { reviewGit, confirmBackup, clearGitLock, restoreGitTimers, updateIgnoreBlock },
});
const entry: Module = { of: git, load: async () => ({ default: implement(git, context => ({ operations: gitSetup(context) })) }) };

test("a single press by a maintainer approves the reviewed team repository; a tool or an expired role cannot", { tags: ["git.live-backup"] }, async t => {
  const world = new World(), device = new Device(world, [entry]), digest = "b".repeat(64);
  let approvals = 0;
  const desk: Pick<GitDesk, "review" | "confirm"> = {
    async review(_signal, maintainer) {
      return { backup: maintainer ? { says: { en: "Review", zh: "核对" }, version: "local" } : null, restore: null, ignore: null, lock: null };
    },
    async confirm(action, version, _signal, authorize) {
      if (action !== "backup" || version !== "local" || !authorize) return false;
      await authorize(digest);
      approvals++;
      return true;
    },
  };
  device.setup = () => ({
    person: "me", workspace: { kind: "team", name: "Vault" }, environment: { device: "computer", role: "maintainer" },
    services: [offer<typeof desk>(gitDesk, desk)],
  });
  const orbit = await device.open();
  t.after(() => device.close());
  const person = orbit.me, review = await world.finish(person.call(reviewGit, {}));
  assert.equal(review.out.backup?.version, "local");
  const input = { version: "local" };
  const tool = orbit.as({ person: "me", agent: { id: "helper" } }, "tool");
  await assert.rejects(world.finish(tool.call(confirmBackup, input)), { reason: "person-only" });
  await assert.rejects(world.finish(person.call(confirmBackup, input)), { reason: "person-only" });
  assert.equal(approvals, 0);
  const done = await world.finish(person.call(confirmBackup, input, { press: orbit.press() }));
  assert.equal(done.out.accepted, true);
  assert.equal(person.setting(gitTeamDestination), digest);
  orbit.setRole(undefined);
  await assert.rejects(world.finish(person.call(confirmBackup, input, { press: orbit.press() })), { reason: "forbidden" });
  assert.equal(approvals, 1);
});
