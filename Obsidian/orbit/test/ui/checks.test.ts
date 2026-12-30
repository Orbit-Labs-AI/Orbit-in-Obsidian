import assert from "node:assert/strict";
import { test } from "node:test";
import { remains } from "./checks.ts";
import type { Screen } from "./kit/screen.ts";
import { delegatedDialogs } from "./centre/dialog-checks.ts";

test("delegated dialogs require a real test title or a registered app part", () => {
  const source = ["contract:guard.begin-team-dialog"];
  assert.throws(() => delegatedDialogs([["test/modules/guard/found-team.app.check.ts", "typo", source]]), /Unknown dialog check .*#typo/);
  assert.throws(() => delegatedDialogs([["test/modules/guard/team-ui.test.ts", "retired", source]]), /Unknown dialog check .*#retired/);
  const checks = delegatedDialogs();
  assert.equal(checks.get(source[0]!), "test/modules/guard/found-team.app.check.ts#en");
  for (const id of ["contract:lifecycle.restore-dialog", "openDialog:src/main.ts#openPrompt", "contract:model.month"]) {
    assert.match(checks.get(id) ?? "", /\.app\.check\.ts(?:#.+)?$/, `${id} needs a check that opens the dialog in Obsidian`);
  }
});

test("a page that does not finish its rounds says it stalled, not that something leaked", async () => {
  const screen = { run: () => new Promise<never>(() => {}), held: async () => ({}), alive: async () => 0 } as unknown as Screen;
  await assert.rejects(remains(screen, async () => {}, 2, 50), /^Error: the page stalled or is overloaded: it did not finish 6 rounds within 0.05 s$/);
});
