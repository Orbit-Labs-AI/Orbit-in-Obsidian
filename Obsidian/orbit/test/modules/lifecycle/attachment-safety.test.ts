import assert from "node:assert/strict";
import { posix } from "node:path";
import { test, type TestContext } from "node:test";
import { ensureFile } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import {
  archiveNote, attachmentLists, deleteNote, impact, lifecycleModule, listFinds, moves, noteLinks, type Away, type NoteLinks,
} from "../../../src/contracts/lifecycle.ts";
import { agentEntry, contract, implement, offer, updateSettings, type AgentEntry, type Module, type Setup, type Speaker } from "../../../src/kernel/index.ts";
import { extractCanvasLinks, extractExtraLinks } from "../../../src/platform/services/links.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice, type VaultFiles } from "../document/harness.ts";

const note = "Launch.md", picture = "Attachments/launch.png", list = "Attachments/list.json";
const lifecycle: Module = { of: lifecycleModule, load: () => import("../../../src/modules/lifecycle/index.ts") };
const guard: Module = { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") };

class Index implements NoteLinks {
  complete = true;
  readonly paths = new Map<string, readonly string[]>();
  readonly listeners = new Set<() => void>();
  uses(from: string) { return this.paths.get(from) ?? []; }
  usedBy(to: string) { return [...this.paths].filter(([, paths]) => paths.includes(to)).map(([from]) => from); }
  leads(link: string, from: string) {
    const relative = posix.join(posix.dirname(from), link);
    return this.uses(from).find(path => path === link || path === relative) ?? null;
  }
  watch(changed: () => void) {
    this.listeners.add(changed);
    return () => { this.listeners.delete(changed); };
  }
  refresh() { for (const changed of this.listeners) changed(); }
}

async function open(t: TestContext, seed: (vault: VaultFiles, links: Index) => void, team = false) {
  const world = new World(57), links = new Index();
  const agent = contract({ id: "agent", name: { en: "Agent", zh: "智能体" }, uses: [agentEntry] });
  let entry!: AgentEntry;
  const client: Module = { of: agent, load: async () => ({ default: implement(agent, context => {
    entry = context.use(agentEntry);
    return {};
  }) }) };
  class WithLinks extends VaultDevice {
    override setup(): Setup {
      const base = super.setup();
      return {
        ...base, ...(team ? { workspace: { kind: "team" as const, name: "Research" } } : {}),
        services: [...base.services ?? [], offer(noteLinks, links)],
      };
    }
  }
  const device = new WithLinks(world, team ? [guard, lifecycle, client] : [lifecycle, client]);
  const { vault } = device;
  seed(vault, links);
  const orbit = await device.open();
  t.after(() => device.close());
  const { me } = orbit;
  if (team) {
    await world.finish(orbit.part("guard").start());
    let rules!: Guard;
    const stop = me.items(transferGuard, items => { if (items[0]?.code) rules = items[0].code; });
    await world.run();
    stop();
    rules.ignoresChanged(() => false);
    await world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Journal" } }));
  }
  await world.finish(orbit.part("lifecycle").start());
  const preview = async (action: Away, caller: Speaker = me) => (await world.finish(caller.call(impact, { path: note, action }))).out;
  const unused = async (caller: Speaker = me) => (await world.finish(caller.call(listFinds, { of: "unused" }))).out;
  const sharedAgent = async () => {
    await world.finish(orbit.part("agent").start());
    const { out: { file } } = await world.finish(me.call(ensureFile, { path: note }));
    return entry.open({ agent: { id: "helper" }, signal: me.signal, bounds: () => ({ yes: true }), from: me, answer: { at: file } });
  };
  return { me, orbit, world, vault, links, preview, unused, sharedAgent };
}

function linked(vault: VaultFiles, index: Index, paths: string[]) {
  for (const path of paths) vault.seed(path, path);
  vault.seed(note, paths.map(path => "![[" + path + "]]").join("\n"));
  index.paths.set(note, paths);
}

test("a canvas, a property, a second note, a reference image and an HTML image each keep their attachment", { tags: ["lifecycle.attachments", "lifecycle.delete"] }, async t => {
  const canvas = "Attachments/plan.png", cover = "Attachments/cover.png", map = "Attachments/map.png";
  const ref = "Attachments/chart.png", html = "Attachments/view.png";
  const shared = [canvas, cover, map, ref, html];
  const board = JSON.stringify({ nodes: [{ id: "7d62bc24c8ff303a", type: "file", file: canvas, x: 0, y: 0, width: 320, height: 240 }], edges: [] });
  const extras = '![a][b]\n\n[b]: ' + ref + '\n\n<img src="' + html + '">';
  const { world, vault, me, preview } = await open(t, (files, index) => {
    linked(files, index, [...shared, picture]);
    files.seed("Board.canvas", board);
    files.seed("Book.md", '---\ncover: "[[' + cover + ']]"\n---');
    files.seed("Map.md", "![[Attachments/map.png]]");
    files.seed("Report.md", extras);
    index.paths.set("Board.canvas", extractCanvasLinks(board));
    index.paths.set("Book.md", [cover]);
    index.paths.set("Map.md", [map]);
    index.paths.set("Report.md", extractExtraLinks(extras));
  });
  const page = await preview("delete");
  assert.equal(page.attachments?.find(row => row.path === picture)?.stays, null);
  for (const path of shared) assert.ok(page.attachments?.find(row => row.path === path)?.stays, path);
  const { out: { tickets: [ticket] } } = await world.finish(me.call(deleteNote, { path: note, stamp: page.stamp }, { expect: page.expect }));
  await world.run();
  assert.deepEqual(me.get(moves, ticket!)?.along.map(row => row.path), [picture]);
  for (const path of shared) assert.equal(vault.textOf(path), path);
  assert.equal(vault.textOf("Report.md"), extras);
  assert.equal(vault.textOf("Board.canvas"), board);
});

test("an image used by a second note after the deletion preview cannot go under the old approval", { tags: ["lifecycle.attachments", "lifecycle.preview-impact"] }, async t => {
  const { me, vault, links, world, preview } = await open(t, (files, index) => linked(files, index, [picture]));
  const page = await preview("delete");
  assert.equal(page.attachments?.[0]?.stays, null);
  const later = "![diagram][photo]\n\n[photo]: " + picture;
  vault.create("Published.md", later);
  links.paths.set("Published.md", extractExtraLinks(later));
  links.refresh();
  await world.run();
  await assert.rejects(world.finish(me.call(deleteNote, { path: note, stamp: page.stamp }, { expect: page.expect })), { code: "outdated" });
  await world.run();
  assert.equal(vault.textOf(picture), picture);
  assert.ok(vault.has(note));
  assert.equal(vault.textOf("Published.md"), later);
  assert.equal([...me.all(moves)].length, 0);
});

test("same-named attachments keep their own users, destination and explicit stay choice", { tags: ["lifecycle.attachments", "lifecycle.archive"] }, async t => {
  const one = "Attachments/April/map.png", two = "Attachments/May/map.png", keep = "Attachments/June/map.png";
  const { me, vault, world, preview } = await open(t, (files, index) => {
    linked(files, index, [one, two, keep]);
    files.seed("May.md", "![[Attachments/May/map.png]]");
    index.paths.set("May.md", [two]);
  });
  const page = await preview("archive");
  assert.ok(page.attachments);
  assert.equal(page.attachments.length, 3);
  assert.ok(page.attachments.find(row => row.path === two)?.stays);
  assert.equal(page.attachments.find(row => row.path === keep)?.stays, null);
  const target = page.attachments.find(row => row.path === one);
  assert.ok(target);
  assert.equal(target.stays, null);
  assert.equal(target.destination, "Archive/" + one);
  const { out: { tickets: [ticket] } } = await world.finish(me.call(archiveNote, { path: note, stamp: page.stamp, stay: [keep] }, { expect: page.expect }));
  await world.run();
  assert.deepEqual(me.get(moves, ticket!)?.along.map(row => [row.path, row.to]), [[one, target.destination]]);
  assert.equal(vault.textOf(target.destination), one);
  assert.equal(vault.has(one), false);
  assert.equal(vault.textOf(two), two);
  assert.equal(vault.textOf(keep), keep);
});

test("a partial link index neither declares files unused nor approves taking them", { tags: ["lifecycle.attachments", "lifecycle.health-check"] }, async t => {
  const spare = "Attachments/spare.png";
  const { preview, unused, links, world } = await open(t, (files, index) => {
    linked(files, index, [picture]);
    files.seed(spare, "spare");
    index.complete = false;
  });
  const pending = await unused();
  assert.equal(pending.counts.find(c => c.of === "unused")?.count, 0);
  assert.equal(pending.files.length, 0);
  assert.ok(pending.waits);
  const before = await preview("delete");
  assert.ok(!before.attachments?.some(row => row.stays === null));
  links.complete = true;
  links.refresh();
  await world.run();
  assert.deepEqual((await unused()).files.map(row => row.path), [spare]);
  assert.equal((await preview("delete")).attachments?.find(row => row.path === picture)?.stays, null);
});

test("a private note keeps an image in use without exposing titles, paths or counts to a colleague or a shared answer", { tags: ["lifecycle.attachments", "lifecycle.preview-impact", "lifecycle.health-check"] }, async t => {
  const secret = "Private/Nightjar.md", hidden = "私有/Nightjar.png", spare = "Attachments/spare.png";
  const { orbit, preview, unused, sharedAgent } = await open(t, (files, index) => {
    linked(files, index, [picture]);
    files.seed("Public.md", "[[Launch]]");
    files.seed(secret, "[[Launch]]\n![[Attachments/launch.png]]");
    files.seed(hidden, "private");
    files.seed(spare, "public");
    index.paths.set("Public.md", [note]);
    index.paths.set(secret, [note, picture]);
  });
  for (const caller of [orbit.as({ person: "lin" }, "window"), await sharedAgent()]) {
    const page = await preview("delete", caller);
    assert.equal(page.links, 1);
    assert.ok(page.attachments?.find(row => row.path === picture)?.stays);
    const found = await unused(caller);
    assert.equal(found.counts.find(c => c.of === "unused")?.count, 1);
    assert.deepEqual(found.files.map(row => row.path), [spare]);
    assert.doesNotMatch(JSON.stringify([page, found]), /Nightjar|Private\/|私有\//u);
  }
});

function asset(path: string, row: number, notes: string[] = []) {
  return {
    path, sha256: "00", bytes: 3, kind: "original", source: "Camera", registered: "2026-12-01",
    original_names: ["export-" + row + ".png", path.split("/").at(-1)!], tags: ["拍摄", "v1"], related_notes: notes,
    rights: { row, by: "录制组", edits: [null, false, row] },
  };
}

function manifest(assets: ReturnType<typeof asset>[]) {
  return { version: 1, project: { language: "中文", lock: false }, assets };
}

async function tracking(t: TestContext, initial: ReturnType<typeof manifest>, prepare?: (files: VaultFiles, links: Index) => void) {
  const desk = await open(t, (files, index) => {
    files.seedFolder("Attachments");
    for (const row of initial.assets) files.seed(row.path, "png");
    files.seed(list, JSON.stringify(initial));
    prepare?.(files, index);
  }, true);
  const { me, world, vault } = desk;
  await world.finish(me.call(updateSettings, { for: "team", set: { [attachmentLists.id]: [list] } }));
  await world.run();
  const read = () => JSON.parse(vault.textOf(list)!) as ReturnType<typeof manifest>;
  return { ...desk, read };
}

test("a move past row 200 of 400 keeps every row, former name, team field and unknown nested field", { tags: ["lifecycle.attachments"] }, async t => {
  const original = manifest(Array.from({ length: 400 }, (_, i) => asset("Attachments/shot-" + i + ".png", i)));
  const { vault, links, world, read } = await tracking(t, original);
  const moving = original.assets[398]!, destination = "Attachments/现场.png";
  assert.ok(vault.rename(moving.path, destination));
  vault.create(note, "![photo](" + destination + ")");
  links.paths.set(note, [destination]);
  links.refresh();
  await world.run();
  const after = read();
  assert.deepEqual(after.project, original.project);
  assert.equal(after.assets.length, 400);
  const byPath = new Map(after.assets.map(row => [row.path, row]));
  assert.equal(byPath.size, 400);
  assert.ok(!byPath.has(moving.path));
  for (const row of original.assets) {
    if (row !== moving) assert.deepEqual(byPath.get(row.path), row);
  }
  const changed = byPath.get(destination);
  assert.ok(changed);
  for (const former of moving.original_names) assert.ok(changed.original_names.includes(former));
  assert.deepEqual(changed.related_notes, [note]);
  assert.deepEqual({ ...changed, path: moving.path, original_names: moving.original_names, related_notes: [] }, moving);
});

test("a list waits for all links, then includes a public note but not a note in the team's private folder", { tags: ["lifecycle.attachments"] }, async t => {
  const before = manifest([asset(picture, 0, ["Before.md"])]);
  const hidden = "Journal/Nightjar.md";
  const { vault, world, links, read } = await tracking(t, before, (files, index) => {
    index.complete = false;
    files.seed(note, "![](" + picture + ")");
    files.seed(hidden, "![](../" + picture + ")");
  });
  assert.equal(vault.textOf(list), JSON.stringify(before));
  links.paths.set(note, [picture]);
  links.paths.set(hidden, [picture]);
  links.complete = true;
  links.refresh();
  await world.run();
  assert.deepEqual(read().assets[0]?.related_notes, [note]);
  assert.doesNotMatch(vault.textOf(list)!, /Journal|Nightjar/u);
});

test("an editor's new credits between the list read and write survive a rename", { tags: ["lifecycle.attachments"] }, async t => {
  let armed = false, edited = false;
  const original = manifest([asset(picture, 0)]);
  const { vault, world, read } = await tracking(t, original, files => {
    const write = files.service.write;
    files.service.write = async (path, seen, next) => {
      if (path === list && armed && !edited) {
        edited = true;
        const other = JSON.parse(files.textOf(list)!) as ReturnType<typeof manifest>;
        other.assets[0]!.rights.by = "Photo desk, corrected";
        files.edit(list, JSON.stringify(other));
      }
      return write(path, seen, next);
    };
  });
  armed = true;
  const to = "Attachments/revised.png";
  assert.ok(vault.rename(picture, to));
  await world.run();
  assert.ok(edited, "the rename must trigger a list correction");
  const after = read();
  assert.equal(after.assets.length, 1);
  assert.equal(after.assets[0]?.rights.by, "Photo desk, corrected");
  assert.equal(after.assets[0]?.path, to);
});
