import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ways, type Given, type Way } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";

type Row = { readonly id?: string; readonly name: { readonly zh: string; readonly en: string }; readonly when?: string; readonly hotkey?: string; readonly replaces?: readonly string[] };
const rows = readFileSync(new URL("../../../scripts/settings/commands.jsonl", import.meta.url), "utf8").trim().split("\n").map(line => JSON.parse(line) as Row);

test("the palette already names Orbit before the settings command", () => {
  const { name } = rows.find(row => row.id === "config.open")!;
  assert.doesNotMatch(name.en + name.zh, /Orbit/i);
});

test("every command of the package is one of commands.jsonl, with its name, old IDs, hotkey and note", () => {
  const given = modules.flatMap(({ of }) => (of.gives ?? []).filter((one): one is Given => "kind" in one && one.to === ways && one.kind === "command"));
  assert.ok(given.length > 0);
  for (const { id, data } of given) {
    const row = rows.find(one => one.id === id), { invokes, name, hotkey, needs, replaces = [] } = data as Way;
    assert.ok(row, `${id} is no command of commands.jsonl`);
    assert.deepEqual(name ?? invokes.name, row.name, id);
    const old = [...replaces, ...invokes.replaces ?? []].filter(key => key.includes("/command/"));
    assert.deepEqual((row.replaces ?? []).filter(key => !old.includes(key)), [], id);
    assert.ok(old.every(key => rows.some(one => one.replaces?.includes(key))), `${id} takes the place of a command that nobody knows`);
    assert.deepEqual([hotkey, needs === "note"], [row.hotkey, /\bnote\b/.test(row.when ?? "")], id);
  }
});
