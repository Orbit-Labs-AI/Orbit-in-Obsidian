import assert from "node:assert/strict";
import { test } from "node:test";
import { compose, createClock, createDom, createMemoryDisk, createVault, createNetwork, createGitLab } from "../index.mjs";

test("an app uses the supplied parts without replacing process globals or leaking its module registry", async t => {
  const clock = createClock();
  const dom = createDom({ clock });
  const disk = createMemoryDisk({ "a.md": "text" }, { clock });
  const vault = createVault(disk, { clock });
  const network = createNetwork({ clock });
  network.route("GET", "https://example.test/", { text: "test" });
  const globals = new Set(Reflect.ownKeys(globalThis));
  const host = await compose({ dom, vault, network, plugins: ["orbit-notify"] });
  t.after(() => { dom.dispose(); disk.dispose(); });
  assert.ok(host.clock === clock && host.dom === dom && host.vault === vault && host.disk === disk);
  assert.equal((await host.obsidian.requestUrl("https://example.test/")).text, "test");
  assert.equal(host.app.plugins.getPlugin("orbit-notify").api.version, 1);
  const leaf = host.workspace.getLeaf(false);
  await leaf.openFile(vault.getFileByPath("a.md"));
  leaf.view.editor.setValue("saved");
  await host.dispose();
  assert.equal(disk.text("a.md"), "saved");
  assert.equal(disk.openWatchers(), 0);
  assert.equal(Reflect.ownKeys(globalThis).some(key => !globals.has(key)), false);
  clock.assertIdle();
});

test("two independent apps keep clocks, windows, file lists, local settings and plugin instances apart", async () => {
  const a = await compose({ plugins: ["tweet-card"], files: { "one.md": "1" } });
  const b = await compose({ plugins: ["tweet-card"], files: { "two.md": "2" } });
  try {
    a.app.saveLocalStorage("x", "yes");
    assert.equal(b.app.loadLocalStorage("x"), null);
    assert.equal(b.vault.getFileByPath("one.md"), null);
    assert.ok(a.dom.window !== b.dom.window);
    assert.ok(a.app.plugins.getPlugin("orbit-tweet-card") !== b.app.plugins.getPlugin("orbit-tweet-card"));
    await a.clock.advance(0);
    assert.equal(b.metadataCache.getCache("two.md"), null);
  } finally {
    await Promise.all([a.dispose(), b.dispose()]);
  }
});

test("finished operations and closed files release their crash callbacks without ending the disk", async () => {
  const disk = createMemoryDisk({ "a.md": "test" });
  const host = await compose({ disk });
  const handle = await disk.fs.promises.open(disk.at("a.md"), "r");
  await handle.readFile();
  await handle.close();
  await host.dispose();
  assert.equal(disk.gate.program.endings.size, 0);
  disk.dispose();
});

test("teardown names leaked resources instead of silently cancelling them", async () => {
  const host = await compose();
  host.clock.setInterval(() => {}, 30);
  host.app.workspace.on("left-behind", () => {});
  host.dom.window.addEventListener("unexpected", () => {});
  const observer = new host.dom.window.MutationObserver(() => {});
  observer.observe(host.dom.document.body, { childList: true });
  host.disk.fs.watch(host.disk.base, () => {});
  await assert.rejects(host.dispose(), error => {
    for (const key of ["interval", "left-behind", "unexpected", "MutationObserver", "watcher"]) assert.ok(error.message.includes(key), error.message);
    return true;
  });
});

test("a plugin that throws during startup is still unloaded; a supplied vault loses no watcher", async () => {
  const disk = createMemoryDisk();
  const vault = createVault(disk);
  let closed = false;
  const bad = ({ Plugin }) => class extends Plugin {
    onload() { this.register(() => { closed = true; }); throw new Error("startup failed"); }
  };
  await assert.rejects(compose({ vault, plugins: [{ id: "bad", create: bad }] }), /startup failed/);
  assert.equal(closed, true);
  assert.equal(disk.openWatchers(), 0);
  disk.dispose();
});

test("a supplied Git lab gives the app its own clone, never the checkout of the test runner", async t => {
  const git = createGitLab(t, { files: { "note.md": "tracked" } });
  const host = await compose({ git, actor: "alice" });
  assert.equal(await host.vault.read(host.vault.getFileByPath("note.md")), "tracked");
  assert.equal(git.head(host.disk.base), git.tip());
  await host.dispose();
  assert.deepEqual(git.locks(), []);
});
