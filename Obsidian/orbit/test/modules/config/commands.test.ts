import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ways, type Given, type Way } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";

type Row = { readonly id?: string; readonly name: { readonly zh: string; readonly en: string }; readonly when?: string; readonly hotkey?: string; readonly replaces?: readonly string[] };
const rows = readFileSync(new URL("../../../scripts/settings/commands.jsonl", import.meta.url), "utf8").trim().split("\n").map(line => JSON.parse(line) as Row);

test("every command of the package is one of commands.jsonl, with its name, old IDs, hotkey and note, or takes the place of old ones that stand there", () => {
  const given = modules.flatMap(({ of }) => (of.gives ?? []).filter((one): one is Given => "kind" in one && one.to === ways && one.kind === "command"));
  assert.ok(given.length > 0);
  for (const { id, data } of given) {
    const row = rows.find(one => one.id === id), { invokes, name, hotkey, needs, replaces = [] } = data as Way;
    if (!row) {
      const old = [...replaces, ...invokes.replaces ?? []].filter(key => key.includes("/command/"));
      assert.ok(old.length && old.every(key => rows.some(one => one.replaces?.includes(key))), `${id} is no command of commands.jsonl and takes the place of none`);
      continue;
    }
    assert.deepEqual(name ?? invokes.name, row.name, id);
    assert.deepEqual([...replaces, ...invokes.replaces ?? []].filter(key => key.includes("/command/")).sort(), [...row.replaces ?? []].sort(), id);
    assert.deepEqual([hotkey, needs === "note"], [row.hotkey, /\bnote\b/.test(row.when ?? "")], id);
  }
});
