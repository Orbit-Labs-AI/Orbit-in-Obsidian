import assert from "node:assert/strict";
import test from "node:test";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { loadModules, vaultWith } from "./modules.mjs";
import { createDevice } from "./vault-device.mjs";

const { core } = loadModules();
const { wrapMethod, hasExplorerHooks, adapterSupported, patchExplorerPrototype, moveVaultItem } = core("obsidian-hooks");

class Greeting {
  name() {
    return "view";
  }
}

test("a wrapper sees the original and its uninstaller restores it", () => {
  const proto = Greeting.prototype;
  const original = proto.name;
  const unwrap = wrapMethod(proto, "name", (previous) => function () {
    return `wrapped ${previous.call(this)}`;
  });
  assert.equal(new Greeting().name(), "wrapped view");
  unwrap();
  assert.equal(proto.name, original);
  assert.equal(new Greeting().name(), "view");
});

test("a method inherited from the prototype is restored by deleting the own copy", () => {
  const instance = new Greeting();
  const unwrap = wrapMethod(instance, "name", (previous) => function () {
    return previous.call(this).toUpperCase();
  });
  assert.equal(instance.name(), "VIEW");
  unwrap();
  assert.equal(Object.hasOwn(instance, "name"), false);
  assert.equal(instance.name(), "view");
});

test("uninstalling under someone else's wrapper keeps theirs and passes through ours", () => {
  const instance = new Greeting();
  const unwrapOurs = wrapMethod(instance, "name", (previous) => function () {
    return `ours ${previous.call(this)}`;
  });
  const theirs = instance.name;
  instance.name = function () {
    return `theirs ${theirs.call(this)}`;
  };
  unwrapOurs();
  assert.equal(instance.name(), "theirs view");
});

test("where Obsidian lacks the internals that Split View hooks into, nothing is patched and nothing throws", t => {
  t.mock.method(console, "error", () => {});
  assert.equal(hasExplorerHooks({}), false);
  assert.equal(adapterSupported({}), false);
  assert.equal(patchExplorerPrototype({ register: () => assert.fail("nothing to undo"), isRoot: () => false }, {}), false);
});

test("Split View finds everything it hooks into in the Obsidian that these tests run on", async t => {
  const d = await createDevice({ files: { "Work/a.md": "a" } });
  t.after(() => d.dispose());
  assert.ok(d.plugin.patched);
  assert.ok(d.plugin.hiddenSupported);
});

test("expanding folders yields to other work before the last folder when a time slice runs out", async t => {
  const clock = createClock();
  const d = await createDevice({ clock, files: Object.fromEntries(Array.from({ length: 40 }, (_, index) => ["Folder" + index + "/a.md", ""])) });
  t.after(() => d.dispose());
  const { fileItems } = d.view("upper");
  const folders = Object.values(fileItems).filter(item => item.setCollapsed);
  assert.equal(folders.length, 40);
  let opened = 0;
  for (const folder of folders) {
    const setCollapsed = folder.setCollapsed;
    folder.setCollapsed = function (value) { clock.spend(2); opened += 1; return setCollapsed.call(this, value); };
  }
  let atYield = 0;
  clock.setTimeout(() => { atYield = opened; }, 0);
  await d.on(d.source("orbit-core/split-explorer/obsidian-hooks.js").expandAllNonBlocking(d.view("upper"), false, () => false));
  assert.ok(atYield > 0 && atYield < opened, "yielded after " + atYield + " folders");
  assert.ok(folders.every(folder => !folder.collapsed));
});

test("an archive moves a page without touching other pages' links, a normal move goes through Obsidian's link update", async t => {
  const calls = [];
  const vault = await vaultWith(t, ["Projects/Spec.md", "Archive/", "Docs/"]);
  const item = vault.getFileByPath("Projects/Spec.md");
  const rename = vault.rename.bind(vault);
  vault.rename = (file, to) => { calls.push(["vault", to]); return rename(file, to); };
  const fileManager = { renameFile: (file, to) => { calls.push(["links", to]); return rename(file, to); } };
  await moveVaultItem({ vault, fileManager }, item, "Archive/Spec.md", { preserveLinks: false });
  await moveVaultItem({ vault, fileManager }, item, "Docs/Spec.md", { preserveLinks: true });
  assert.deepEqual(calls, [["vault", "Archive/Spec.md"], ["links", "Docs/Spec.md"]]);
  assert.equal(item.path, "Docs/Spec.md");
});

test("bulk writes run together, but never more than the limit at once", async () => {
  const clock = createClock();
  const { runBounded } = core("constants");
  let active = 0;
  let peak = 0;
  const done = await clock.until(runBounded(Array.from({ length: 20 }, (_, index) => index), 8, async index => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise(resolve => { clock.setTimeout(resolve, 2); });
    active -= 1;
    return index;
  }));
  assert.equal(peak, 8);
  assert.deepEqual(done, Array.from({ length: 20 }, (_, index) => index));
});
