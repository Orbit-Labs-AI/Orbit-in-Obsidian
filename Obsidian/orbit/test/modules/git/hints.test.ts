import assert from "node:assert/strict";
import { test } from "node:test";
import { contract, implement, operation, orNull, shape, text, type Module } from "../../../src/kernel/index.ts";
import { gitHint } from "../../../src/modules/git/hints.ts";
import { Device, World } from "../../kit/world/world.ts";

test("the carrier asks Forge for one repository and branch through a cancellable kernel job", { tags: ["git.ask-github"] }, async () => {
  const getHead = operation({
    id: "forge.get-head", feature: "forge.remote-head", does: "read", agent: "may",
    name: { en: "Read branch", zh: "读取分支" }, what: { en: "Read the tip", zh: "读取最新提交" },
    input: shape({ repository: text(200), branch: text(200) }), output: shape({ head: orNull(text(40)) }),
  });
  const forge = contract({ id: "forge", operations: { getHead } }), git = contract({ id: "git", alarms: true });
  const calls: string[] = [], tip = "a".repeat(40);
  let probe!: ReturnType<typeof gitHint>;
  const modules: Module[] = [
    { of: forge, load: async () => ({ default: implement(forge, () => ({ operations: {
      getHead({ repository, branch }) {
        calls.push(repository + ":" + branch);
        return { head: branch === "main" ? tip : null };
      },
    } })) }) },
    { of: git, load: async () => ({ default: implement(git, context => ({
      alarms() { probe = gitHint(context, getHead); },
    })) }) },
  ];
  const world = new World(), device = new Device(world, modules);
  await device.open();
  try {
    const stop = new AbortController();
    assert.equal(await world.finish(probe("me/notes", "main", stop.signal)), tip);
    assert.equal(await world.finish(probe("me/notes", "other", stop.signal)), null);
    stop.abort();
    await assert.rejects(world.finish(probe("me/notes", "never", stop.signal)));
    assert.deepEqual(calls, ["me/notes:main", "me/notes:other"]);
  } finally {
    await device.close();
  }
});
