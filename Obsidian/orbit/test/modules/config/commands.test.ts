import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ways, type Given, type Way } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";

type Row = { readonly id?: string; readonly name: { readonly zh: string; readonly en: string }; readonly when?: string; readonly hotkey?: string; readonly replaces?: readonly string[] };
const rows = readFileSync(new URL("../../../scripts/settings/commands.jsonl", import.meta.url), "utf8").trim().split("\n").map(line => JSON.parse(line) as Row);
const known = new Set(JSON.parse(readFileSync(new URL("../../../scripts/settings/old-commands.json", import.meta.url), "utf8")) as string[]);

test("the palette already names Orbit before the settings command", () => {
  const { name } = rows.find(row => row.id === "config.open")!;
  assert.doesNotMatch(name.en + name.zh, /Orbit/i);
});

test("commands differ in name and hotkey, don't begin with Orbit, and each old command keeps one successor", () => {
  const given = modules.flatMap(({ of }) => (of.gives ?? []).filter((one): one is Given => "kind" in one && one.to === ways && one.kind === "command"));
  assert.ok(given.length > 0);
  const taken = new Map<string, string>(), once = (what: string, id: string) => { assert.equal(taken.get(what) ?? id, id, `${what}: ${taken.get(what)} and ${id}`); taken.set(what, id); };
  for (const { id, data } of given) {
    const { invokes, name, hotkey, replaces = [] } = data as Way, { zh, en } = name ?? invokes.name;
    for (const text of [zh, en]) assert.doesNotMatch(text, /^Orbit/i, id);
    for (const what of [`zh ${zh}`, `en ${en}`, ...hotkey ? [`hotkey ${hotkey}`] : []]) once(what, id);
    const old = new Set([...replaces, ...invokes.replaces ?? []].filter(key => key.includes("/command/")));
    for (const key of old) { assert.ok(known.has(key), `${id} takes the place of ${key}, which no release had`); once(key, id); }
    assert.deepEqual(rows.find(one => one.id === id)?.replaces?.filter(key => !old.has(key)) ?? [], [], id);
  }
});
