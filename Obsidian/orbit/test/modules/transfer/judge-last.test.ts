import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Kept } from "../../../src/contracts/transfer.ts";
import { Switch, type Device } from "../../../src/modules/transfer/engine.ts";
import { PERSONAL_LEGACY_PLUGINS, TEAM_LEGACY_PLUGINS } from "../../../src/modules/transfer/plugins.ts";

const team = [...TEAM_LEGACY_PLUGINS], personal = [...PERSONAL_LEGACY_PLUGINS], yes = () => true;
const conf = ".obsidian/", path = conf + "community-plugins.json", keys = conf + "hotkeys.json";
function setup(listed: readonly string[], installed: readonly string[] = listed) {
  const files = new Map<string, string>([[path, JSON.stringify(listed)]]), puts: string[] = [], storage: Record<string, string> = {};
  let kept: Kept | undefined, enabled = new Set(listed);
  const machine = {
    config: ".obsidian", installed: () => installed.filter(id => id !== "orbit"), live: () => [...enabled], unsupported: () => false, desktop: true,
    support: { recordsReady: yes, carrierReady: yes, allSent: yes, listIsLocal: yes, carrierRunning: yes }, busy: () => "", current: () => true,
    read: async (p: string) => files.get(p) ?? null, exists: async (p: string) => files.has(p),
    async replace(p: string, before: string, after: string, check: () => void) { check(); assert.equal(files.get(p), before); puts.push(p); files.set(p, after); },
    save: async (v: Kept) => { kept = structuredClone(v); }, saved: async () => structuredClone(kept),
    local: (m: (k: string) => boolean) => Object.fromEntries(Object.entries(storage).filter(([k]) => m(k))), reload: () => { puts.push("reload"); }, refreshKeys: async () => {},
  } satisfies Device;
  const list = () => JSON.parse(files.get(path)!) as string[];
  const restart = () => { enabled = new Set(list()); return new Switch(machine); };
  return { files, puts, storage, machine, list, restart, kept: () => kept, by: (next: string[]) => { files.set(path, JSON.stringify(next)); return restart(); } };
}
const key = (k: string) => [{ modifiers: ["Mod", "Alt"], key: k }];

describe("the first judge's one-way cases on the engine", { tags: ["transfer.plugin-takeover", "transfer.handoff-journal"] }, () => {
  it("J3, J4 the timers of Obsidian Git keep their bytes across switch and first awake start", async () => {
    const d = setup([...personal, "obsidian-git", "orbit"]), data = conf + "plugins/obsidian-git/data.json"; d.files.set(data, '{"autoSaveInterval":10}');
    await d.restart().take(); await d.restart().awake();
    assert.equal(d.files.get(data), '{"autoSaveInterval":10}');
    assert.deepEqual(d.list(), ["orbit"]);
  });
  it("J7 what device A keeps cannot switch anything off on device B", async () => {
    const a = setup([...team, "orbit"]), b = setup([...team, "orbit"]);
    await a.restart().take(); assert.equal(await b.restart().sleep(), true); assert.deepEqual(b.list(), [...team, "orbit"]); assert.equal(b.kept(), undefined);
  });
  it("J8 a takeover without a carrier is refused and touches nothing", async () => {
    const d = setup([...team, "orbit"]); (d.machine.support as { carrierReady: () => boolean }).carrierReady = () => false;
    await assert.rejects(d.restart().take()); assert.deepEqual(d.puts, []); assert.equal(d.kept(), undefined);
  });
  it("J9 two takeovers at once write the list once and leave only Orbit enabled", async () => {
    const d = setup([...team, "orbit"]), s = d.restart(); await Promise.allSettled([s.take(), s.take()]);
    assert.deepEqual(d.puts, [path, "reload"]);
    assert.deepEqual(d.list(), ["orbit"]);
  });
  it("J10 unrelated plugins keep their order and original hotkeys stay untouched", async () => {
    const before = ["dataview", ...team.slice(0, 5), "calendar", ...team.slice(5)], d = setup([...before, "orbit"]);
    const initial = { "orbit-board:open-board": key("b") };
    d.files.set(keys, JSON.stringify(initial, null, 2));
    await d.restart().take(); await d.restart().awake();
    assert.deepEqual(d.list(), ["dataview", "calendar", "orbit"]);
    assert.deepEqual(JSON.parse(d.files.get(keys)!), { "orbit-board:open-board": key("b"), "orbit:board.open": key("b") });
  });
  it("J11 a list that arrives while takeover is under way is not written over", async () => {
    const d = setup([...team, "orbit"]); const s = d.restart(), read = d.machine.read;
    d.machine.read = async p => {
      const value = await read(p);
      if (p === keys) d.files.set(path, JSON.stringify(team));
      return value;
    };
    await assert.rejects(s.take());
    assert.deepEqual(d.list(), team);
  });
  it("J13 the unsent comment of a Personal vault is found, not copied, not changed", async () => {
    const d = setup([...personal, "orbit"]); d.storage["orbit-comments-drafts"] = "Unsent"; await d.restart().take(); await d.restart().awake();
    assert.ok(d.kept()!.sources!.includes("orbit-comments-drafts")); assert.ok(!JSON.stringify(d.kept()).includes("Unsent"));
  });
});
describe("this judge's cases", { tags: ["transfer.plugin-takeover"] }, () => {
  it("K1 the old folders are gone but the list still names them: Orbit runs, or the person has a way to it", async () => {
    const d = setup([...team, "orbit"], []), s = d.restart(), asleep = await s.sleep(); let way = true;
    if (asleep) way = await s.take().then(() => true, () => false);
    assert.ok(!asleep || way, "asleep, and the switch is refused");
  });
  it("K2 the old plugins are off, only Obsidian Git is on beside Orbit: Orbit runs, or the person has a way to it", async () => {
    const d = setup(["obsidian-git", "orbit"], [...personal, "obsidian-git"]), s = d.restart(), asleep = await s.sleep(); let way = true;
    if (asleep) way = await s.take().then(() => true, () => false);
    assert.ok(!asleep || way, "asleep, and the switch is refused");
  });
  it("K2b with no old folder left, Orbit runs beside Obsidian Git", async () => {
    assert.equal(await setup(["obsidian-git", "orbit"], ["obsidian-git"]).restart().sleep(), false);
  });
});
