import assert from "node:assert/strict";
import { test } from "node:test";
import { remains } from "./checks.ts";
import type { Screen } from "./kit/screen.ts";

test("a page that does not finish its rounds says it stalled, not that something leaked", async () => {
  const screen = { run: () => new Promise<never>(() => {}), held: async () => ({}), alive: async () => 0 } as unknown as Screen;
  await assert.rejects(remains(screen, async () => {}, 2, 50), /^Error: the page stalled or is overloaded: it did not finish 6 rounds within 0.05 s$/);
});
