import assert from "node:assert/strict";
import { test } from "node:test";
import { ensureFile } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { archiveNote, deleteNote, impact, lifecycleModule, moves, noteLinks, outcomes, type NoteLinks } from "../../../src/contracts/lifecycle.ts";
import { offer, updateSettings, type Module, type Setup } from "../../../src/kernel/index.ts";
import { createObsidianLinks, type LinksAppLike } from "../../../src/platform/services/links.ts";
import { findUnusedAttachments, planAttachments } from "../../../src/modules/lifecycle/attachments.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "../document/harness.ts";

const lifecycle: Module = { of: lifecycleModule, load: () => import("../../../src/modules/lifecycle/index.ts") };
const guardMod: Module = { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") };

class AttachmentsDevice extends VaultDevice {
  readonly #extra: Partial<Setup>;
  constructor(world: World, extra: Partial<Setup> = {}, extraMods: readonly Module[] = []) {
    super(world, [...extraMods, lifecycle]);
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

interface MutableLinks {
  complete: boolean;
  edges: Map<string, Set<string>>;
  service: NoteLinks;
  setEdges(from: string, targets: readonly string[]): void;
  addEdge(from: string, to: string): void;
  notify(): void;
}

function makeLinks(initialComplete = true): MutableLinks {
  const edges = new Map<string, Set<string>>();
  const listeners = new Set<() => void>();
  const state: MutableLinks = {
    complete: initialComplete,
    edges,
    setEdges(from, targets) {
      edges.set(from, new Set(targets));
      state.notify();
    },
    addEdge(from, to) {
      let set = edges.get(from);
      if (!set) edges.set(from, set = new Set());
      set.add(to);
      state.notify();
    },
    notify() {
      for (const cb of [...listeners]) cb();
    },
    service: {
      get complete() { return state.complete; },
      uses(path) {
        return [...(edges.get(path) ?? [])].sort();
      },
      usedBy(path) {
        const out: string[] = [];
        for (const [from, set] of edges) {
          if (set.has(path)) out.push(from);
        }
        return out.sort();
      },
      leads(link, from) {
        const set = edges.get(from);
        if (!set) return null;
        for (const target of set) {
          if (target === link || target.endsWith("/" + link)) return target;
        }
        return null;
      },
      watch(cb) {
        listeners.add(cb);
        return () => { listeners.delete(cb); };
      },
    },
  };
  return state;
}

function makeRealLinksFromVault(vault: VaultDevice["vault"], obsidianResolved: Record<string, Record<string, number>>): NoteLinks {
  const ac = new AbortController();
  const app: LinksAppLike = {
    vault: {
      getFiles: () => [...vault.service.all()].filter(f => !f.folder).map(f => {
        const name = f.path.split("/").pop() ?? f.path;
        const dot = name.lastIndexOf(".");
        return { path: f.path, name, extension: dot > 0 ? name.slice(dot + 1) : "", basename: dot > 0 ? name.slice(0, dot) : name };
      }),
      getAbstractFileByPath: p => {
        const f = vault.service.get(p);
        if (!f || f.folder) return null;
        const name = f.path.split("/").pop() ?? f.path;
        const dot = name.lastIndexOf(".");
        return { path: f.path, name, extension: dot > 0 ? name.slice(dot + 1) : "", basename: dot > 0 ? name.slice(0, dot) : name };
      },
      cachedRead: f => vault.service.read(f.path),
      on: () => ({} as never),
      offref: () => {},
    },
    metadataCache: {
      resolvedLinks: obsidianResolved,
      getFirstLinkpathDest: (linkpath, sourcePath) => {
        const clean = linkpath.split("#")[0]!.split("|")[0]!.trim();
        const tryPath = (candidate: string) => {
          const hit = vault.service.get(candidate);
          if (!hit || hit.folder) return null;
          const name = hit.path.split("/").pop() ?? hit.path;
          const dot = name.lastIndexOf(".");
          return { path: hit.path, name, extension: dot > 0 ? name.slice(dot + 1) : "", basename: dot > 0 ? name.slice(0, dot) : name };
        };
        const direct = tryPath(clean) ?? tryPath(clean + ".md");
        if (direct) return direct;
        const dir = sourcePath.includes("/") ? sourcePath.slice(0, sourcePath.lastIndexOf("/") + 1) : "";
        const rel = tryPath(dir + clean);
        if (rel) return rel;
        for (const f of vault.service.all()) {
          if (!f.folder && (f.path.endsWith("/" + clean) || f.path.endsWith("/" + clean + ".md"))) return tryPath(f.path);
        }
        return null;
      },
      on: () => ({} as never),
      offref: () => {},
    },
    workspace: { layoutReady: true, onLayoutReady: cb => cb() },
  };
  return createObsidianLinks({ app, signal: ac.signal }).service;
}

test("judge: attachment linked by another note between preview and deletion stays untouched", { tags: ["lifecycle.attachments", "lifecycle.delete"] }, async () => {
  const world = new World(51);
  const links = makeLinks(true);
  const device = new AttachmentsDevice(world, { services: [offer(noteLinks, links.service)] });
  const { vault } = device;
  vault.seed("Plans/Launch.md", "# Launch\n\n![[media/only.png]]");
  vault.seed("Plans/Other.md", "# Other");
  vault.seed("media/only.png", "PNG-ONLY");
  links.setEdges("Plans/Launch.md", ["media/only.png"]);
  links.setEdges("Plans/Other.md", []);

  const { me } = await device.open();
  await world.finish(me.call(ensureFile, { path: "Plans/Launch.md" }));
  const preview = (await world.finish(me.call(impact, { path: "Plans/Launch.md", action: "delete" }))).out;
  assert.deepEqual(preview.attachments, [{ path: "media/only.png", destination: "", stays: null }]);

  const origTrash = vault.service.trash.bind(vault.service);
  vault.service.trash = async target => {
    if (target === "Plans/Launch.md") {
      links.addEdge("Plans/Other.md", "media/only.png");
    }
    return origTrash(target);
  };

  const { out: { tickets: [ticket] } } = await world.finish(me.call(deleteNote, { path: "Plans/Launch.md", stamp: preview.stamp }));
  await world.run();

  assert.equal(vault.service.get("Plans/Launch.md"), undefined, "note must be deleted");
  assert.ok(vault.service.get("media/only.png"), "attachment linked between preview and deletion must stay on disk");
  assert.ok(me.get(outcomes, ticket!)?.left.includes("media/only.png"), "outcome.left must record the attachment that stayed");
  await device.close();
});

test("judge: links in properties, reference style, HTML and canvas keep attachments from going or counting as unused", { tags: ["lifecycle.attachments"] }, async () => {
  const world = new World(52);
  const device = new AttachmentsDevice(world);
  const { vault } = device;
  vault.seed("Plans/Target.md", [
    "---",
    'cover: "[[media/prop.png]]"',
    "---",
    "![[media/exclusive.png]]",
    "![[media/ref.png]]",
    "![[media/html.png]]",
    "![[media/canvas.png]]",
    "![[media/second.png]]",
  ].join("\n"));
  vault.seed("Other/Props.md", "---\ncover: \"[[media/prop.png]]\"\n---\n# Uses via property");
  vault.seed("Other/Ref.md", "See ![chart][c]\n\n[c]: media/ref.png\n");
  vault.seed("Other/Html.md", "<img src=\"media/html.png\">");
  vault.seed("Other/Second.md", "![[media/second.png]]");
  vault.seed("Board.canvas", JSON.stringify({
    nodes: [{ id: "n1", type: "file", file: "media/canvas.png", x: 0, y: 0, width: 100, height: 100 }],
    edges: [],
  }));
  for (const name of ["exclusive.png", "prop.png", "ref.png", "html.png", "canvas.png", "second.png", "truly-unused.png"]) {
    vault.seed("media/" + name, "BYTES:" + name);
  }

  const realLinks = makeRealLinksFromVault(vault, {
    "Plans/Target.md": {
      "media/prop.png": 1,
      "media/exclusive.png": 1,
      "media/ref.png": 1,
      "media/html.png": 1,
      "media/canvas.png": 1,
      "media/second.png": 1,
    },
    "Other/Props.md": { "media/prop.png": 1 },
    "Other/Ref.md": {},
    "Other/Html.md": {},
    "Other/Second.md": { "media/second.png": 1 },
  });
  for (let i = 0; i < 20 && !realLinks.complete; i++) await new Promise(r => setTimeout(r, 10));
  assert.equal(realLinks.complete, true);

  const planned = planAttachments({
    notePaths: ["Plans/Target.md"],
    action: "delete",
    archive: "Archive",
    vault: vault.service,
    links: realLinks,
  });
  assert.equal(planned.known, true);
  const byPath = new Map((planned.attachments ?? []).map(a => [a.path, a]));
  assert.equal(byPath.get("media/exclusive.png")?.stays, null, "exclusive attachment can go");
  for (const kept of ["media/prop.png", "media/ref.png", "media/html.png", "media/canvas.png", "media/second.png"]) {
    assert.ok(byPath.get(kept)?.stays, `${kept} must stay because another note or canvas uses it`);
  }

  const unused = findUnusedAttachments({ vault: vault.service, links: realLinks, archive: "Archive" });
  assert.equal(unused.complete, true);
  assert.deepEqual(unused.unused.map(u => u.path), ["media/truly-unused.png"]);
});

test("judge: two attachments with the same name in different folders stay distinct and never overwrite", { tags: ["lifecycle.attachments", "lifecycle.archive"] }, async () => {
  const world = new World(53);
  const links = makeLinks(true);
  const device = new AttachmentsDevice(world, { services: [offer(noteLinks, links.service)] });
  const { vault } = device;
  vault.seed("A/Note.md", "![[A/diagram.png]]");
  vault.seed("B/Other.md", "![[B/diagram.png]]");
  vault.seed("A/diagram.png", "IMAGE-A");
  vault.seed("B/diagram.png", "IMAGE-B");
  vault.seed("Archive/A/diagram.png", "OLD-ARCHIVED-A");
  links.setEdges("A/Note.md", ["A/diagram.png"]);
  links.setEdges("B/Other.md", ["B/diagram.png"]);

  const { me } = await device.open();
  await world.finish(me.call(ensureFile, { path: "A/Note.md" }));
  const preview = (await world.finish(me.call(impact, { path: "A/Note.md", action: "archive" }))).out;
  assert.deepEqual(preview.attachments, [{ path: "A/diagram.png", destination: "Archive/A/diagram 1.png", stays: null }]);

  await world.finish(me.call(archiveNote, { path: "A/Note.md", stamp: preview.stamp }));
  await world.run();

  assert.equal(await vault.service.read("B/diagram.png"), "IMAGE-B", "same-name attachment in B/ must stay untouched");
  assert.equal(await vault.service.read("Archive/A/diagram.png"), "OLD-ARCHIVED-A", "existing archive file must never be overwritten");
  assert.equal(await vault.service.read("Archive/A/diagram 1.png"), "IMAGE-A", "archived attachment must take next free path");
  assert.equal(vault.service.get("A/diagram.png"), undefined);
  await device.close();
});

test("nothing counts as unused and impact omits attachments while noteLinks is incomplete", { tags: ["lifecycle.attachments"] }, async () => {
  const world = new World(54);
  const links = makeLinks(false);
  const device = new AttachmentsDevice(world, { services: [offer(noteLinks, links.service)] });
  const { vault } = device;
  vault.seed("Plans/Launch.md", "![[media/map.png]]");
  vault.seed("media/map.png", "MAP");
  vault.seed("media/orphan.png", "ORPHAN");
  links.setEdges("Plans/Launch.md", ["media/map.png"]);

  const { me } = await device.open();
  const preview = (await world.finish(me.call(impact, { path: "Plans/Launch.md", action: "delete" }))).out;
  assert.equal(preview.attachments, undefined, "attachments must be omitted while links are incomplete");
  assert.ok(preview.unknown.includes("attachments"), "attachments must be named in unknown while incomplete");

  const unused = findUnusedAttachments({ vault: vault.service, links: links.service, archive: "Archive" });
  assert.equal(unused.complete, false);
  assert.deepEqual(unused.unused, []);
  await device.close();
});

test("privacy: private note linking an attachment keeps it safe without leaking private path/count, and shared note linking private destination discloses nothing", { tags: ["lifecycle.attachments"] }, async () => {
  const world = new World(55);
  const links = makeLinks(true);
  const device = new AttachmentsDevice(world, { workspace: { kind: "team", name: "Team" }, services: [offer(noteLinks, links.service)] }, [guardMod]);
  const { vault } = device;
  vault.seed("Plans/Shared.md", "![[media/shared-pic.png]] ![[Private/secret.png]]");
  vault.seed("Private/Diary.md", "![[media/shared-pic.png]] [[Plans/Shared.md]]");
  vault.seed("media/shared-pic.png", "PIC");
  vault.seed("Private/secret.png", "SECRET");
  links.setEdges("Plans/Shared.md", ["media/shared-pic.png", "Private/secret.png"]);
  links.setEdges("Private/Diary.md", ["media/shared-pic.png", "Plans/Shared.md"]);

  const { me } = await device.open();
  await world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } }));
  await world.run();
  const preview = (await world.finish(me.call(impact, { path: "Plans/Shared.md", action: "delete" }))).out;
  assert.ok(preview.attachments, "shared attachments list must be returned");
  assert.equal(preview.attachments!.some(a => a.path.includes("Private/")), false, "shared note impact must never disclose private destination");
  const pic = preview.attachments!.find(a => a.path === "media/shared-pic.png");
  assert.ok(pic?.stays, "attachment linked by a private note must stay safe");
  assert.equal(pic!.stays!.en.includes("Private") || pic!.stays!.en.includes("Diary"), false, "stays reason must never leak private note path or title");
  assert.equal(preview.links, 0, "shared note incoming link count must not disclose private note links");

  await world.finish(me.call(deleteNote, { path: "Plans/Shared.md", stamp: preview.stamp }));
  await world.run();
  assert.ok(vault.service.get("media/shared-pic.png"), "attachment used by private note must remain on disk");
  assert.ok(vault.service.get("Private/secret.png"), "private attachment must remain untouched");
  await device.close();
});
