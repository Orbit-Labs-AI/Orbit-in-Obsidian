import assert from "node:assert/strict";
import { test } from "node:test";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { attachmentLists, lifecycleModule, noteLinks, type NoteLinks } from "../../../src/contracts/lifecycle.ts";
import { pathRules } from "../../../src/contracts/reference.ts";
import { diagramModule, diagramOrbitTheme } from "../../../src/contracts/diagram.ts";
import { syncModule, transport } from "../../../src/contracts/sync.ts";
import { listRemarks, oldVersion, start, transferModule } from "../../../src/contracts/transfer.ts";
import { contract, give, implement, offer, updateSettings, type Module, type Setup } from "../../../src/kernel/index.ts";
import { Switch, type Device as TransferDevice } from "../../../src/modules/transfer/engine.ts";
import { TEAM_LEGACY_PLUGINS } from "../../../src/modules/transfer/plugins.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice, sharedRegister } from "../document/harness.ts";
import { isValidListPath } from "../../../src/modules/lifecycle/lists.ts";
import { transferStatus } from "../../../src/contracts/transfer.ts";

const guardMod: Module = { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") };
const syncMod: Module = { of: syncModule, load: () => import("../../../src/modules/sync/index.ts") };
const lifecycle: Module = { of: lifecycleModule, load: () => import("../../../src/modules/lifecycle/index.ts") };
const transferMod: Module = { of: transferModule, load: () => import("../../../src/modules/transfer/index.ts") };

const DECLARATION = JSON.stringify({ version: 1, registries: [{ id: "attachments", path: "Attachments/清单.json", format: "teamhub-attachments" }] });
const REGISTRIES_PATH = "Tools/obsidian/registries.json";

function makeLinks(edges: Map<string, Set<string>>): NoteLinks {
  return {
    complete: true,
    uses: p => [...(edges.get(p) ?? [])].sort(),
    usedBy: p => [...edges.entries()].filter(([, s]) => s.has(p)).map(([k]) => k).sort(),
    leads: () => null,
    follow: () => null,
    write: p => p,
    watch: () => () => {},
  };
}

class AttachmentDevice extends VaultDevice {
  readonly #extra: Partial<Setup>;
  constructor(world: World, person: string, extra: Partial<Setup> = {}) {
    const allowContract = contract({ id: "test-access", name: { en: "Access", zh: "权限" }, gives: [give(pathRules, { id: "test-access.allow", feature: "lifecycle.preview-impact", data: {} })] });
    const allowMod: Module = { of: allowContract, load: async () => ({ default: implement(allowContract, () => ({ gives: { "test-access.allow": () => ({ yes: true }) } })) }) };
    const diagramMod: Module = { of: diagramModule, load: () => import("../../../src/modules/diagram/index.ts") };
    super(world, [guardMod, syncMod, allowMod, lifecycle, transferMod, diagramMod], person, sharedRegister);
    this.#extra = extra;
  }
  override setup(): Setup {
    const base = super.setup();
    return {
      ...base, ...this.#extra,
      services: [...(base.services ?? []), ...(this.#extra.services ?? [])],
    };
  }
}

function switchDevice(vault: { textOf(path: string): string | undefined; has(path: string): boolean }, storage: Record<string, string> = {}) {
  let local: import("../../../src/contracts/transfer.ts").Kept | undefined;
  const machine = {
    config: ".obsidian", installed: () => [...TEAM_LEGACY_PLUGINS], live: () => [] as string[], unsupported: () => false, desktop: true,
    support: {}, busy: () => "", current: () => true,
    read: async (path: string) => path === ".obsidian/community-plugins.json" ? JSON.stringify(["orbit"]) : vault.textOf(path) ?? null,
    exists: async (path: string) => vault.has(path),
    async replace() {},
    async save(value: import("../../../src/contracts/transfer.ts").Kept) { local = structuredClone(value); },
    async saved() { return structuredClone(local); },
    local: (matches: (key: string) => boolean) => Object.fromEntries(Object.entries(storage).filter(([key]) => matches(key))),
    reload: () => {}, refreshKeys: async () => {},
  } satisfies TransferDevice;
  return { machine, getSaved: () => local };
}

const fakeTransport = {
  state: { phase: "settled" as const, waiting: 0, since: "2026-09-15T12:00:00.000Z", says: null, cause: null },
  watch: () => () => {}, held: () => new Map(), choices: () => null, choose: async () => false, keepBranch: async () => false,
  followAgain: async () => false, place: () => null, use() {}, nudge() {}, suspend() {}, async drained() {}, async now() {},
};

async function openTeam(t: import("node:test").TestContext, person: string, role: "maintainer" | undefined, withSync = false, oldPaths: Record<string, string> = {}) {
  const world = new World(91), edges = new Map<string, Set<string>>();
  const links = makeLinks(edges);
  const services: Setup["services"] = [
    offer(noteLinks, links),
    ...(withSync ? [offer(transport, fakeTransport as never)] : []),
    ...(withSync ? [offer(oldVersion, {
      records: async () => ({ store: "team" as const, host: { paths: () => Object.keys(oldPaths), roster: [{ login: "ada", label: "Ada" }], read: async (p: string) => oldPaths[p] } }),
      read: async (p: string) => oldPaths[p] ?? null, devices: async () => [],
    })] : []),
  ];
  const device = new AttachmentDevice(world, person, {
    workspace: { kind: "team", name: "Team" }, environment: { device: "computer", ...(role ? { role } : {}) }, services,
  });
  for (const [p, text] of Object.entries(oldPaths)) device.vault.seed(p, text);
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("lifecycle").start());
  if (role === "maintainer") await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } }));
  if (withSync) {
    await world.finish(orbit.part("sync").start());
    await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
    await world.finish(orbit.me.call(updateSettings, { set: { [privateFolder.id]: "Private" }, for: "team" }));
  }
  await world.finish(orbit.still());
  return { world, device, orbit, me: orbit.me, edges, vault: device.vault };
}

test("core-178: maintainer takeover fills lifecycle.attachment-lists and the old 清单.json keeps updating", { tags: ["transfer.plugin-takeover", "lifecycle.attachments"] }, async t => {
  const k = await openTeam(t, "gh-ada", "maintainer");
  k.vault.seed(REGISTRIES_PATH, DECLARATION);
  k.vault.seed("Attachments/清单.json", JSON.stringify({ version: 1, assets: [
    { path: "Attachments/hero.png", bytes: 4, original_names: ["hero.png"], related_notes: [] },
  ] }));
  k.vault.seed("Attachments/hero.png", "HERO");
  const sw = switchDevice(k.vault);
  await k.world.finish(new Switch(sw.machine).awake(k.me));
  assert.deepEqual(k.me.setting(attachmentLists), ["Attachments/清单.json"]);
  assert.ok((sw.getSaved()?.sources ?? []).includes(REGISTRIES_PATH));
  await k.world.run();

  k.edges.set("Notes/Added.md", new Set(["Attachments/added.png"]));
  k.vault.create("Attachments/added.png", "ADDED");
  k.vault.edit("Attachments/清单.json", JSON.stringify({ version: 1, assets: [
    { path: "Attachments/hero.png", bytes: 4, original_names: ["hero.png"], related_notes: [] },
    { path: "Attachments/added.png", bytes: 5, original_names: ["added.png"], related_notes: [] },
  ] }));
  k.vault.create("Notes/Added.md", "![[Attachments/added.png]]");
  await k.world.run();

  const saved = JSON.parse(k.vault.textOf("Attachments/清单.json")!);
  const added = saved.assets.find((row: { path: string }) => row.path === "Attachments/added.png");
  assert.ok(added, "added attachment is in 清单.json");
  assert.deepEqual(added.related_notes, ["Notes/Added.md"]);
});

test("core-178: non-maintainer team member writes no attachment-lists setting, stops nothing and saves sources", { tags: ["transfer.plugin-takeover", "lifecycle.attachments"] }, async t => {
  const k = await openTeam(t, "gh-bob", undefined);
  k.vault.seed(REGISTRIES_PATH, DECLARATION);
  k.vault.seed(".obsidian/plugins/orbit-diagrams/data.json", JSON.stringify({ theme: false }));
  const sw = switchDevice(k.vault);
  await k.world.finish(new Switch(sw.machine).awake(k.me));
  assert.deepEqual(k.me.setting(attachmentLists), []);
  assert.equal(k.me.explain(attachmentLists).from, "normal");
  assert.equal(k.me.setting(diagramOrbitTheme), false);
  assert.ok(sw.getSaved()?.sources?.includes(REGISTRIES_PATH));
});

test("core-178: damaged registries.json or disallowed entries become report lines, fill valid entries and stop nothing else", { tags: ["transfer.plugin-takeover", "lifecycle.attachments"] }, async t => {
  const broken = await openTeam(t, "gh-ada", "maintainer", true, { "Collaboration/store.json": JSON.stringify({ schema: 1, layout: 2 }) });
  broken.vault.seed(REGISTRIES_PATH, "{ not JSON");
  broken.vault.seed(".obsidian/plugins/orbit-diagrams/data.json", JSON.stringify({ theme: false }));
  const sw1 = switchDevice(broken.vault);
  await broken.world.finish(new Switch(sw1.machine).awake(broken.me));
  assert.ok(sw1.getSaved()?.sources?.includes(REGISTRIES_PATH));
  assert.equal(broken.me.explain(attachmentLists).from, "normal");

  const report1 = (await broken.world.finish(broken.me.call(start, {}, { press: broken.orbit.press() }))).out;
  const rem1 = (await broken.world.finish(broken.me.call(listRemarks, {}))).out.remarks.filter(r => r.kind === "attachment-lists");
  assert.equal(rem1.length, 1, JSON.stringify(rem1));
  assert.equal(rem1[0]!.path, REGISTRIES_PATH);
  assert.equal(report1.whole, true);
  assert.deepEqual(broken.vault.textOf(REGISTRIES_PATH), "{ not JSON");

  const mixedDecl = JSON.stringify({ version: 1, registries: [
    { id: "attachments", path: "Attachments/清单.json", format: "teamhub-attachments" },
    { id: "BAD ID", path: "Attachments/bad.json", format: "teamhub-attachments" },
    { id: "other-format", path: "Attachments/other.json", format: "other-format" },
    { id: "ok2", path: "Lists/ok2.json", format: "teamhub-attachments" },
  ] });
  const mixed = await openTeam(t, "gh-ada", "maintainer", true, { "Collaboration/store.json": JSON.stringify({ schema: 1, layout: 2 }) });
  mixed.vault.seed(REGISTRIES_PATH, mixedDecl);
  const sw2 = switchDevice(mixed.vault);
  await mixed.world.finish(new Switch(sw2.machine).awake(mixed.me));
  assert.deepEqual(mixed.me.setting(attachmentLists), ["Attachments/清单.json", "Lists/ok2.json"]);
  const report2 = (await mixed.world.finish(mixed.me.call(start, {}, { press: mixed.orbit.press() }))).out;
  const rem2 = (await mixed.world.finish(mixed.me.call(listRemarks, {}))).out.remarks.filter(r => r.kind === "attachment-lists");
  assert.equal(rem2.length, 2, JSON.stringify(rem2.map(r => r.says)));
  assert.equal(report2.whole, true);
  assert.equal(mixed.vault.textOf(REGISTRIES_PATH), mixedDecl);
});

test("core-178 review: external, private, Orbit and dot paths become report lines once deduped and stop nothing", { tags: ["transfer.plugin-takeover", "lifecycle.attachments"] }, async t => {
  const badPaths: [string, string, string?][] = [
    ["bad-tilde", "~/x.json"],
    ["bad-drive", "C:/x.json"],
    ["bad-out", "../outside.json"],
    ["bad-orbitob", "Orbit-Ob/data/foo.json", "Orbit-Ob/data"],
    ["bad-orbit", "Orbit/data/foo.json", "Orbit/data"],
    ["bad-private", "Private/list.json"],
  ];
  const entries = [
    ...badPaths.map(([id, path, files]) => ({ id, path, format: "teamhub-attachments", ...(files ? { files } : {}) })),
    { id: "ok", path: "Attachments/清单.json", format: "teamhub-attachments" },
    { id: "ok-dup", path: "Attachments/清单.json", format: "teamhub-attachments" },
  ];
  const k = await openTeam(t, "gh-ada", "maintainer", true, { "Collaboration/store.json": JSON.stringify({ schema: 1, layout: 2 }) });
  k.vault.seed(REGISTRIES_PATH, JSON.stringify({ version: 1, registries: entries }));
  k.vault.seed(".obsidian/plugins/orbit-diagrams/data.json", JSON.stringify({ theme: false }));
  k.vault.seed("Attachments/清单.json", JSON.stringify({ version: 1, assets: [] }));

  const sw = switchDevice(k.vault);
  await k.world.finish(new Switch(sw.machine).awake(k.me));
  assert.ok(sw.getSaved()?.sources?.includes(REGISTRIES_PATH), "sources saved despite bad entries");
  assert.deepEqual(k.me.setting(attachmentLists), ["Attachments/清单.json"]);
  assert.equal(k.me.explain(attachmentLists).from, "team");

  const report = (await k.world.finish(k.me.call(start, {}, { press: k.orbit.press() }))).out;
  const status = (await k.world.finish(k.me.call(transferStatus, {}))).out;
  const remarks = (await k.world.finish(k.me.call(listRemarks, {}))).out.remarks;
  assert.equal(remarks.filter(r => r.kind === "attachment-lists").length, badPaths.length, "exactly one remark per disallowed entry");
  assert.ok(remarks.every(r => r.kind === "attachment-lists" || r.kind === "git-sync"));
  assert.equal(report.whole, true);
  assert.equal(report.looks, badPaths.length + 1, "start summary looks counts attachment lines");
  assert.equal(status.looks, report.looks);

  for (const [, p] of badPaths) assert.equal(isValidListPath(p), false, "lists.ts isValidListPath refuses " + p);
  assert.equal(isValidListPath("Attachments/清单.json"), true);
});

test("core-178 review: old stores in both layouts and dot/space endings are refused by setting and lists.ts", { tags: ["transfer.plugin-takeover", "lifecycle.attachments"] }, async t => {
  const badPaths: [string, string, string?][] = [
    ["bad-dotconfig", ".obsidian/x.json"],
    ["bad-traildot", "Attachments/bad./x.json"],
    ["bad-trailspace", "Attachments/bad ./x.json"],
    ["bad-agent-store", "Agent/collaboration/records/deck.json", "Agent/collaboration/records"],
    ["bad-lower-store", "collaboration/records/deck2.json", "collaboration/records"],
  ];
  const entries = [
    ...badPaths.map(([id, path, files]) => ({ id, path, format: "teamhub-attachments", ...(files ? { files } : {}) })),
    { id: "ok", path: "Lists/ok.json", format: "teamhub-attachments" },
    { id: "bad-mixed-store", path: "AGENT/COLLABORATION/records/deck3.json", format: "teamhub-attachments" },
  ];
  const k = await openTeam(t, "gh-ada", "maintainer", true, { "Collaboration/store.json": JSON.stringify({ schema: 1, layout: 2 }) });
  k.vault.seed(REGISTRIES_PATH, JSON.stringify({ version: 1, registries: entries }));
  const deckBefore = JSON.stringify({ items: [{ path: "b" }, { path: "a" }] });
  k.vault.seed("Agent/collaboration/records/deck.json", deckBefore);
  k.vault.seed("Lists/ok.json", JSON.stringify({ version: 1, assets: [] }));

  const sw = switchDevice(k.vault);
  await k.world.finish(new Switch(sw.machine).awake(k.me));
  assert.deepEqual(k.me.setting(attachmentLists), ["Lists/ok.json"]);

  const report = (await k.world.finish(k.me.call(start, {}, { press: k.orbit.press() }))).out;
  const remarks = (await k.world.finish(k.me.call(listRemarks, {}))).out.remarks;
  assert.equal(remarks.filter(r => r.kind === "attachment-lists").length, badPaths.length + 1);
  assert.equal(report.looks, badPaths.length + 2);
  assert.equal(report.whole, true);

  for (const [, p] of badPaths) assert.equal(isValidListPath(p), false, "lists.ts isValidListPath refuses " + p);
  assert.equal(isValidListPath("AGENT/COLLABORATION/records/deck3.json"), false);
  await k.world.finish(k.me.call(updateSettings, { for: "team", set: { [attachmentLists.id]: ["Agent/collaboration/records/deck.json"] } }));
  await k.world.run();
  assert.deepEqual(k.vault.textOf("Agent/collaboration/records/deck.json"), deckBefore, "lists.ts never rewrites old store file");
});
