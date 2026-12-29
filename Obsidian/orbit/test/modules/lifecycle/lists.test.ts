import assert from "node:assert/strict";
import { test } from "node:test";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { archiveNote, attachmentLists, deleteNote, impact, lifecycleModule, moves, noteLinks, outcomes, type NoteLinks } from "../../../src/contracts/lifecycle.ts";
import { pathRules } from "../../../src/contracts/reference.ts";
import { contract, give, implement, offer, updateSettings, type Module, type Setup } from "../../../src/kernel/index.ts";
import { buildForwarder, collectListIssues, collectMoveHistory, planAttachmentList, syncAttachmentLists } from "../../../src/modules/lifecycle/lists.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";

const lifecycle: Module = { of: lifecycleModule, load: () => import("../../../src/modules/lifecycle/index.ts") };
const guardMod: Module = { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") };

class ListsDevice extends VaultDevice {
  readonly #extra: Partial<Setup>;
  constructor(world: World, extra: Partial<Setup> = {}) {
    const allowContract = contract({ id: "test-access", name: { en: "Access", zh: "权限" }, gives: [give(pathRules, { id: "test-access.allow", feature: "lifecycle.preview-impact", data: {} })] });
    const allowMod: Module = { of: allowContract, load: async () => ({ default: implement(allowContract, () => ({ gives: { "test-access.allow": () => ({ yes: true }) } })) }) };
    super(world, extra.workspace?.kind === "team" ? [guardMod, allowMod, lifecycle] : [guardMod, lifecycle]);
    this.#extra = extra;
  }
  override setup(): Setup {
    const base = super.setup();
    return {
      ...base,
      ...this.#extra,
      services: [...(base.services ?? []), ...(this.#extra.services ?? [])],
    };
  }
}

function makeSimpleLinks(edges: Map<string, Set<string>>, complete = true): NoteLinks {
  return {
    complete,
    uses: p => [...(edges.get(p) ?? [])].sort(),
    usedBy: p => [...edges.entries()].filter(([, s]) => s.has(p)).map(([k]) => k).sort(),
    leads: () => null,
    follow: () => null,
    write: p => p,
    watch: () => () => {},
  };
}

test("a 400-row attachment list follows a move, updates related_notes and original_names, and preserves every unknown field", { tags: ["lifecycle.attachments"] }, async () => {
  const world = new World(61);
  const edges = new Map<string, Set<string>>();
  const links = makeSimpleLinks(edges, true);
  const device = new ListsDevice(world, { workspace: { kind: "team", name: "Team" }, services: [offer(noteLinks, links)] });
  const { vault } = device;

  const assets: Record<string, unknown>[] = [];
  for (let i = 0; i < 400; i++) {
    const num = String(i).padStart(3, "0");
    const rel = `Attachments/pic-${num}.png`;
    const body = `BYTES-${num}`;
    if (i !== 42) vault.seed(rel, body);
    assets.push({
      path: rel,
      bytes: body.length,
      sha256: `hash-${num}`,
      kind: "original",
      original_names: [`pic-${num}.png`],
      related_notes: [`Notes/n-${num}.md`],
      custom_row_meta: { seq: i, tags: [`tag-${num}`], keep: true },
    });
    vault.seed(`Notes/n-${num}.md`, `![[${rel}]]`);
    edges.set(`Notes/n-${num}.md`, new Set([i === 42 ? "Archive/Attachments/pic-042.png" : rel]));
  }
  vault.seed("Archive/Attachments/pic-042.png", "BYTES-042");
  vault.seed("Private/Secret.md", "![[Attachments/pic-001.png]]");
  edges.set("Private/Secret.md", new Set(["Attachments/pic-001.png"]));

  const listJson = JSON.stringify({
    schema: 1,
    custom_top_level: { owner: "team", keepMe: [1, 2, 3] },
    assets,
  }, null, 2) + "\n";
  vault.seed("Attachments/清单.json", listJson);

  const planned = planAttachmentList({
    raw: listJson,
    listPath: "Attachments/清单.json",
    vault: vault.service,
    links,
    archive: "Archive",
    forward: p => p === "Attachments/pic-042.png" ? "Archive/Attachments/pic-042.png" : "",
    removed: () => false,
    isPrivate: p => p.startsWith("Private/"),
  });

  assert.equal(planned.ok, true);
  assert.equal(planned.changed, true);
  const next = JSON.parse(planned.text!);
  assert.deepEqual(next.custom_top_level, { owner: "team", keepMe: [1, 2, 3] }, "top-level unknown fields must be preserved");
  assert.equal(next.assets.length, 400);

  const moved = next.assets.find((r: Record<string, unknown>) => r.sha256 === "hash-042");
  assert.equal(moved.path, "Archive/Attachments/pic-042.png");
  assert.deepEqual(moved.original_names, ["pic-042.png"]);
  assert.deepEqual(moved.custom_row_meta, { seq: 42, tags: ["tag-042"], keep: true }, "moved row unknown fields must stay intact");

  const row1 = next.assets.find((r: Record<string, unknown>) => r.sha256 === "hash-001");
  assert.deepEqual(row1.related_notes, ["Notes/n-001.md"], "private note must never be leaked into shared attachment list related_notes");

  for (const row of next.assets) {
    assert.ok(row.custom_row_meta && typeof row.custom_row_meta.seq === "number", "every row must keep its unknown fields");
  }
});

test("attachment list syncs via setting, refuses concurrent overwrite, and reports list issues for L7", { tags: ["lifecycle.attachments"] }, async () => {
  const world = new World(62);
  const edges = new Map<string, Set<string>>();
  const links = makeSimpleLinks(edges, true);
  const device = new ListsDevice(world, { workspace: { kind: "team", name: "Team" }, services: [offer(noteLinks, links)] });
  const { vault } = device;

  vault.seed("Notes/Launch.md", "![[Attachments/hero.png]]");
  vault.seed("Attachments/hero.png", "HERO-BYTES");
  vault.seed("Attachments/unregistered.png", "EXTRA");
  vault.seed("Attachments/list.json", JSON.stringify({
    version: 1,
    assets: [
      { path: "Attachments/hero.png", bytes: 10, original_names: ["hero.png"], related_notes: ["Notes/Launch.md"], extra: "keep" },
      { path: "Attachments/missing.png", bytes: 5, original_names: ["missing.png"], related_notes: [] },
    ],
  }, null, 2) + "\n");
  vault.seed("Attachments/broken.json", "{ not json");
  edges.set("Notes/Launch.md", new Set(["Attachments/hero.png"]));

  const { me } = await device.open();
  await world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private", [attachmentLists.id]: ["Attachments/list.json", "Attachments/broken.json"] } }));
  await world.run();

  const preview = (await world.finish(me.call(impact, { path: "Notes/Launch.md", action: "archive" }))).out;
  await world.finish(me.call(archiveNote, { path: "Notes/Launch.md", stamp: preview.stamp }));
  edges.set("Archive/Notes/Launch.md", new Set(["Archive/Attachments/hero.png"]));
  edges.delete("Notes/Launch.md");
  await world.run();

  const updatedJson = JSON.parse(await vault.service.read("Attachments/list.json"));
  const hero = updatedJson.assets.find((r: Record<string, unknown>) => r.extra === "keep");
  assert.equal(hero.path, "Archive/Attachments/hero.png");
  assert.deepEqual(hero.related_notes, []);

  const issues = await collectListIssues({
    vault: vault.service,
    links,
    archive: "Archive",
    listPaths: ["Attachments/list.json", "Attachments/broken.json"],
    isPrivate: p => p.startsWith("Private/"),
  });
  assert.ok(issues.every(i => i.of === "list"));
  assert.ok(issues.some(i => i.path === "Attachments/broken.json"), "broken JSON list must be reported");
  assert.ok(issues.some(i => i.path === "Attachments/missing.png"), "missing registered file must be reported");
  assert.ok(issues.some(i => i.path === "Attachments/unregistered.png"), "unregistered attachment in list folder must be reported");

  let intercepted = false;
  const origWrite = vault.service.write.bind(vault.service);
  vault.service.write = async (p, seen, text) => {
    if (!intercepted && p === "Attachments/list.json") {
      intercepted = true;
      const cur = JSON.parse(await vault.service.read(p));
      cur.assets.push({ path: "Attachments/unregistered.png", bytes: 5, colleague_added: true, related_notes: [] });
      vault.seed(p, JSON.stringify(cur, null, 2) + "\n");
    }
    return origWrite(p, seen, text);
  };
  vault.seed("Archive/Attachments/hero-v2.png", "HERO-BYTES");
  vault.removeSilent("Archive/Attachments/hero.png");
  const retrySync = await syncAttachmentLists({
    vault: vault.service,
    links,
    archive: "Archive",
    listPaths: ["Attachments/list.json"],
    moves: [{ from: "Archive/Attachments/hero.png", to: "Archive/Attachments/hero-v2.png" }],
    removed: new Set(),
    isPrivate: p => p.startsWith("Private/"),
  });
  assert.ok(retrySync.updated.includes("Attachments/list.json"));
  const merged = JSON.parse(await vault.service.read("Attachments/list.json"));
  assert.ok(merged.assets.some((r: Record<string, unknown>) => r.colleague_added === true), "concurrent edit by colleague must be preserved on retry");
  assert.ok(merged.assets.some((r: Record<string, unknown>) => r.path === "Archive/Attachments/hero-v2.png"), "move must still apply after CAS retry");
  await device.close();
});

test("deleting a note drops its deleted exclusive attachment row, while an attachment re-linked before deletion stays in the list", { tags: ["lifecycle.attachments", "lifecycle.delete"] }, async () => {
  const world = new World(63);
  const edges = new Map<string, Set<string>>();
  const listeners = new Set<() => void>();
  const links: NoteLinks = {
    complete: true,
    uses: p => [...(edges.get(p) ?? [])].sort(),
    usedBy: p => [...edges.entries()].filter(([, s]) => s.has(p)).map(([k]) => k).sort(),
    leads: () => null,
    follow: () => null,
    write: p => p,
    watch: cb => { listeners.add(cb); return () => { listeners.delete(cb); }; },
  };
  const device = new ListsDevice(world, { workspace: { kind: "team", name: "Team" }, services: [offer(noteLinks, links)] });
  const { vault } = device;

  vault.seed("Notes/Drop.md", "![[Attachments/gone.png]] ![[Attachments/saved.png]]");
  vault.seed("Notes/Late.md", "# Late");
  vault.seed("Attachments/gone.png", "GONE");
  vault.seed("Attachments/saved.png", "SAVED");
  vault.seed("Attachments/list.json", JSON.stringify({
    schema: 1,
    keep_top: "ok",
    assets: [
      { path: "Attachments/gone.png", bytes: 4, original_names: ["gone.png"], related_notes: ["Notes/Drop.md"], tag: "drop" },
      { path: "Attachments/saved.png", bytes: 5, original_names: ["saved.png"], related_notes: ["Notes/Drop.md"], tag: "keep" },
    ],
  }, null, 2) + "\n");
  edges.set("Notes/Drop.md", new Set(["Attachments/gone.png", "Attachments/saved.png"]));
  edges.set("Notes/Late.md", new Set());

  const { me } = await device.open();
  await world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private", [attachmentLists.id]: ["Attachments/list.json"] } }));
  await world.run();

  const preview = (await world.finish(me.call(impact, { path: "Notes/Drop.md", action: "delete" }))).out;
  assert.equal(preview.attachments?.length, 2);

  const origTrash = vault.service.trash.bind(vault.service);
  vault.service.trash = async target => {
    if (target === "Notes/Drop.md") {
      edges.set("Notes/Late.md", new Set(["Attachments/saved.png"]));
      edges.delete("Notes/Drop.md");
    }
    return origTrash(target);
  };

  const { out: { tickets: [ticket] } } = await world.finish(me.call(deleteNote, { path: "Notes/Drop.md", stamp: preview.stamp }));
  await world.run();

  assert.equal(vault.service.get("Attachments/gone.png"), undefined, "exclusive attachment must be deleted");
  assert.ok(vault.service.get("Attachments/saved.png"), "re-linked attachment must stay on disk");
  assert.ok(me.get(outcomes, ticket!)?.left.includes("Attachments/saved.png"), "outcomes.left must record saved.png");

  const updated = JSON.parse(await vault.service.read("Attachments/list.json"));
  assert.equal(updated.keep_top, "ok");
  assert.equal(updated.assets.length, 1, "deleted exclusive attachment must be dropped while stayed attachment remains");
  assert.equal(updated.assets[0].path, "Attachments/saved.png");
  assert.equal(updated.assets[0].tag, "keep");
  assert.deepEqual(updated.assets[0].related_notes, ["Notes/Late.md"]);
  await device.close();
});

test("attachment list follows collision-renamed archive moves and returned attachments back to their real paths", { tags: ["lifecycle.attachments"] }, async () => {
  const world = new World(64);
  const edges = new Map<string, Set<string>>();
  const links = makeSimpleLinks(edges, true);
  const device = new ListsDevice(world, { workspace: { kind: "team", name: "Team" }, services: [offer(noteLinks, links)] });
  const { vault } = device;

  vault.seed("Notes/Coll.md", "![[Attachments/pic.png]]");
  vault.seed("Attachments/pic.png", "NEW-PIC");
  vault.seed("Attachments/list.json", JSON.stringify({
    assets: [
      { path: "Attachments/pic.png", bytes: 7, original_names: ["pic.png"], related_notes: ["Notes/Coll.md"], custom: 99 },
    ],
  }, null, 2) + "\n");
  edges.set("Notes/Coll.md", new Set(["Attachments/pic.png"]));

  const { me } = await device.open();
  await world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private", [attachmentLists.id]: ["Attachments/list.json"] } }));
  await world.run();

  const preview = (await world.finish(me.call(impact, { path: "Notes/Coll.md", action: "archive" }))).out;
  assert.equal(preview.attachments?.[0]?.destination, "Archive/Attachments/pic.png");

  const origMove = vault.service.move.bind(vault.service);
  vault.service.move = async (from, to) => {
    const ok = await origMove(from, to);
    if (from === "Notes/Coll.md") vault.seed("Archive/Attachments/pic.png", "OLD-OCC");
    return ok;
  };
  await world.finish(me.call(archiveNote, { path: "Notes/Coll.md", stamp: preview.stamp }));
  edges.delete("Notes/Coll.md");
  await world.run();

  assert.equal(await vault.service.read("Archive/Attachments/pic.png"), "OLD-OCC");
  assert.equal(await vault.service.read("Archive/Attachments/pic 1.png"), "NEW-PIC");
  const afterArchive = JSON.parse(await vault.service.read("Attachments/list.json"));
  assert.equal(afterArchive.assets[0].path, "Archive/Attachments/pic 1.png", "list must follow actual collision-free archive path");
  assert.deepEqual(afterArchive.assets[0].original_names, ["pic.png", "pic 1.png"]);
  assert.equal(afterArchive.assets[0].custom, 99);

  const forwardBack = buildForwarder([{ from: "Archive/Attachments/pic 1.png", to: "Attachments/pic.png" }]);
  vault.seed("Attachments/pic.png", "NEW-PIC");
  vault.removeSilent("Archive/Attachments/pic 1.png");
  const restored = planAttachmentList({
    raw: await vault.service.read("Attachments/list.json"),
    listPath: "Attachments/list.json",
    vault: vault.service,
    links,
    archive: "Archive",
    forward: forwardBack,
  });
  assert.equal(restored.ok, true);
  assert.equal(restored.changed, true);
  const parsedRestored = JSON.parse(restored.text!);
  assert.equal(parsedRestored.assets[0].path, "Attachments/pic.png");
  assert.equal(parsedRestored.assets[0].custom, 99);
  const fakeCtx = {
    all: (col: unknown) => col === moves ? [{ ticket: "m1", path: "Notes/R.md", folder: false, action: "archive", destination: "Archive/Notes/R.md", along: [{ path: "Attachments/r.png", to: "Archive/Attachments/r.png" }], $: { made: { at: "2026-12-29T10:00:00Z" } } }] : [],
    get: (col: unknown) => col === outcomes ? { state: "returned", destination: "Archive/Notes/R.md", left: [], back: ["Attachments/r.png"] } : undefined,
  } as unknown as Parameters<typeof collectMoveHistory>[0];
  const history = collectMoveHistory(fakeCtx, []);
  assert.equal(buildForwarder(history.moves)("Archive/Attachments/r.png"), "Attachments/r.png");

  let readPrivateList = false;
  vault.seed("CustomSecret/list.json", JSON.stringify({ assets: [] }));
  const origRead = vault.service.read.bind(vault.service);
  vault.service.read = async p => {
    if (p.startsWith("CustomSecret/")) readPrivateList = true;
    return origRead(p);
  };
  const blockedSync = await syncAttachmentLists({
    vault: vault.service,
    links,
    archive: "Archive",
    listPaths: ["CustomSecret/list.json"],
    moves: [],
    removed: new Set(),
    isPrivate: p => p.startsWith("CustomSecret/"),
  });
  const blockedIssues = await collectListIssues({
    vault: vault.service,
    links,
    archive: "Archive",
    listPaths: ["CustomSecret/list.json"],
    isPrivate: p => p.startsWith("CustomSecret/"),
  });
  assert.equal(readPrivateList, false, "private attachment list path must never be read");
  assert.equal(blockedSync.updated.length, 0);
  assert.ok(blockedIssues.some(i => i.path === "CustomSecret/list.json"));
  await device.close();
});
