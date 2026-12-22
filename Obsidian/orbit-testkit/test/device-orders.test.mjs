import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createTeam } from "../devices.mjs";
import { explore } from "../schedule.mjs";

const NOTE = { "README.md": "init\n", "notes/a.md": "one\ntwo\nthree\n" };

describe("devices that work at the same time", () => {
  it("two devices whose Git commands and files interleave agree afterwards", async () => {
    const result = await explore(async ({ clock, control, run, after }) => {
      const team = await createTeam(null, { devices: ["maint", "bob"], files: NOTE, clock });
      after(() => team.dispose());
      const [maint, bob] = team.devices.map(control);
      await run("maint", () => { maint.edit("notes/a.md", text => text.replace("one", "one by maint")); return maint.sync(); });
      await Promise.all([
        run("maint again", () => { maint.edit("notes/a.md", text => text.replace("two", "two by maint")); return maint.sync(); }),
        run("bob", () => { bob.edit("notes/a.md", text => text.replace("three", "three by bob")); return bob.sync(); }),
      ]);
      await run("in the end", async () => { await team.converged(); team.nothingLost(); team.noLocks(); });
    }, { swaps: 1, runs: 8 });
    assert.equal(result.runs, 8);
  });
});
