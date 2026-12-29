import assert from "node:assert/strict";
import { test } from "node:test";
import { documentModule, fileRegister } from "../../../src/contracts/document.ts";
import { items, type ItemCode, type ItemNow } from "../../../src/contracts/detail.ts";
import { forgeModule, gitHubEntry, type Entry } from "../../../src/contracts/forge.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { net, secrets, type Secrets } from "../../../src/contracts/services.ts";
import { files, offer, Orbit, type FileInfo, type Files } from "../../../src/kernel/index.ts";
import { noteReferencesItem, parseUnifiedPatch } from "../../../src/modules/forge/display.ts";
import { findBacklinkedNotes } from "../../../src/modules/forge/item/page.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";
import { FakeGitHub, issue, repo } from "./fake-github.ts";

async function start() {
  const world = new World();
  const modules = [
    ...taskModules,
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: forgeModule, load: () => import("../../../src/modules/forge/index.ts") },
  ];
  const device = new Device(world, modules, "ada");
  const fake = new FakeGitHub(), raw = new Map<string, string>();
  const notes = new Map<string, string>();
  const memFiles: Files = {
    *all(): Iterable<FileInfo> {
      for (const [path, text] of notes) yield { path, bytes: text.length, changed: 1, folder: false };
    },
    get: path => notes.has(path) ? { path, bytes: notes.get(path)!.length, changed: 1, folder: false } : undefined,
    read: async path => { const t = notes.get(path); if (t === undefined) throw new Error("missing"); return t; },
    bytes: async path => new TextEncoder().encode(notes.get(path) ?? ""),
    write: async (path, _s, text) => { notes.set(path, text); return true; },
    move: async (from, to) => { const t = notes.get(from); if (t === undefined) return false; notes.delete(from); notes.set(to, t); return true; },
    trash: async path => { notes.delete(path); },
  };
  const vaultSecrets: Secrets = {
    get: async key => raw.get(key),
    set: async (key, value) => { if (value === null) raw.delete(key); else raw.set(key, value); },
  };
  device.orbit = await world.finish(Orbit.open(device.host(), modules, {
    ...device.setup(),
    services: [offer(net, fake.controller.service), offer(secrets, vaultSecrets), offer(files, memFiles)],
  }));
  await world.finish(device.orbit.caughtUp());
  const me = () => device.orbit.me;
  let loadedEntry: Entry | undefined;
  let loadEntry: (() => Promise<Entry>) | undefined;
  const stopEntry = me().items(gitHubEntry, all => { loadedEntry = all[0]?.code; loadEntry = all[0]?.load; });
  await world.run();
  stopEntry();
  const entry = loadedEntry ?? await world.finish(loadEntry!());
  const change = (token: string | null) => entry.change(token, me(), device.orbit.press()).then(got => "login" in got ? got.login : got.problem);
  const { out: { project } } = await world.finish(me().call(createProject, {
    name: "Guide",
    repositories: [repo],
  }));
  return { world, device, fake, me, change, project, notes, memFiles };
}

test("parseUnifiedPatch reconstructs before and after text for Diff and noteReferencesItem detects URL and short refs", { tags: ["forge.item", "forge.back-links"] }, () => {
  const patch = "@@ -1,3 +1,3 @@\n keep\n-old line\n+new line\n end";
  assert.deepEqual(parseUnifiedPatch(patch), { before: "keep\nold line\nend", after: "keep\nnew line\nend" });
  assert.equal(noteReferencesItem("See https://github.com/Orbit-Labs/Guide/pull/12 for details", "orbit-labs/guide", 12), true);
  assert.equal(noteReferencesItem("Tracked in orbit-labs/guide#12.", "Orbit-Labs/Guide", 12), true);
  assert.equal(noteReferencesItem("Not orbit-labs/guide#120", "Orbit-Labs/Guide", 12), false);
});

test("item detail exposes PR metadata lines, contextual steps, merge tool, changes part, and vault note back-links while skipping private notes", { tags: ["forge.item", "forge.back-links", "forge.merge", "forge.actions"] }, async () => {
  const { world, device, fake, me, change, notes, memFiles } = await start();
  await world.finish(change("synthetic-first-entry"));
  fake.items = [{
    ...issue(7, true),
    title: "Refactor forge views",
    user: { login: "bob" },
    labels: [{ name: "ui", color: "123456" }],
    assignees: [{ login: "bob" }],
  }];
  notes.set("docs/design.md", `Linked to https://github.com/${repo}/pull/7`);
  notes.set("docs/other.md", "Unrelated note");
  notes.set("Orbit-Ob/private/secret.md", `Private ref ${repo}#7`);

  let itemCode: ItemCode | undefined;
  let loadItem: (() => Promise<ItemCode>) | undefined;
  const stopItem = me().items(items, all => {
    const one = all.find(x => x.id === "forge.item");
    itemCode = one?.code;
    loadItem = one?.load;
  });
  await world.run();
  stopItem();
  const code = itemCode ?? await world.finish(loadItem!());
  assert.ok(code.parts.conversation?.draw);
  assert.ok(code.parts.changes?.draw);
  assert.ok(code.parts.tasks?.draw);

  const got = Promise.withResolvers<ItemNow>();
  let latest: ItemNow | undefined;
  let stopWatch: (() => void) | undefined;
  stopWatch = code.watch(`github:${repo.toLowerCase()}#7`, me(), now => {
    latest = now;
    if (now.fate === "here" && now.item.title === "Refactor forge views") {
      stopWatch?.();
      got.resolve(now);
    }
  });
  await world.finish(got.promise);
  assert.equal(latest?.fate, "here");
  if (latest?.fate === "here") {
    assert.equal(latest.item.title, "Refactor forge views");
    assert.ok(latest.tools?.some(t => t.id === "merge"));
    assert.ok(latest.tools?.some(t => t.id === "copy-branch"));
    assert.ok(latest.steps.some(s => s.id === "assign-me"));
    assert.ok(latest.steps.some(s => s.id === "close"));
    assert.ok(latest.lines.some(l => l.words.en.includes("→")));
    assert.ok(latest.lines.some(l => l.words.en.includes("ui")));
  }

  const regLike = {
    privacy: (p: string) => p.includes("/private/") ? "private" as const : "shared" as const,
  };
  const ctxLike = {
    has: (svc: unknown) => svc === files,
    use: () => memFiles,
    items: (point: unknown, cb: (all: readonly { readonly code: unknown }[]) => void) => {
      if (point === fileRegister) cb([{ code: regLike }]);
      return () => {};
    },
    workspace: { kind: "team" as const },
  } as never;
  const backlinks = await world.finish(findBacklinkedNotes(ctxLike, me(), repo, 7, new AbortController().signal));
  assert.deepEqual(backlinks, ["docs/design.md"]);
  await device.close();
});
