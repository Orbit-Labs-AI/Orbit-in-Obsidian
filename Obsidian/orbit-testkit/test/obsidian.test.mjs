import assert from "node:assert/strict";
import { test } from "node:test";
import { createObsidian } from "../obsidian.mjs";

test("plugins load in order on an empty vault, then files, metadata and the restored layout become available", async t => {
  const host = createObsidian({ files: { "a.md": "text" } });
  t.after(() => host.dispose());
  const { app, obsidian: { Plugin } } = host;
  const seen = [];
  class Probe extends Plugin {
    async onload() {
      seen.push(this.manifest.id + ":" + this.app.vault.getFiles().length);
      this.registerEvent(app.vault.on("create", f => seen.push("create:" + f.path)));
      this.registerEvent(app.metadataCache.on("finished", () => seen.push("index")));
      this.app.workspace.onLayoutReady(() => seen.push("ready"));
      await Promise.resolve();
      seen.push("loaded");
    }
  }
  await host.start([{ id: "probe", Plugin: Probe }]);
  assert.deepEqual(seen, ["probe:0", "loaded", "create:a.md", "index"]);
  await host.clock.advance(0);
  assert.equal(seen.at(-1), "ready");
  assert.equal(app.vault.getFiles().length, 1);
});

test("data.json distinguishes missing from broken; the host itself hides failed writes", async t => {
  const host = createObsidian();
  t.after(() => host.dispose());
  const plugin = await host.load({ id: "probe", Plugin: host.obsidian.Plugin });
  const path = plugin.manifest.dir + "/data.json";
  assert.equal(await plugin.loadData(), null);
  await plugin.saveData({ n: 1 });
  host.disk.faults.fail("writeFile", { path, code: "ENOSPC" });
  await plugin.saveData({ n: 2 });
  assert.deepEqual(await plugin.loadData(), { n: 1 });
  host.disk.outside.write(path, "{");
  assert.equal(await plugin.loadData(), undefined);
});

test("modal controls, menus, commands, notices and registered handlers belong to one app", async t => {
  const host = createObsidian(), other = createObsidian();
  t.after(() => host.dispose());
  t.after(() => other.dispose());
  const { dom, app, obsidian: { Modal, Menu, Setting, Notice, Plugin } } = host;
  const events = [];
  class Dialog extends Modal {
    onOpen() {
      new Setting(this.contentEl).setName("title").addText(field => field.onChange(text => events.push(text)));
    }
    onClose() { events.push("closed"); }
  }
  const dialog = new Dialog(app);
  dialog.open();
  dom.type("x", dialog.contentEl.querySelector("input"));
  dialog.close();
  new Menu().addItem(item => item.setTitle("Go").onClick(() => events.push("menu"))).showAtPosition({ x: 0, y: 0 });
  dom.click(dom.document.querySelector(".menu-item"));
  new Notice("gone", 25);
  assert.equal(host.notices.length, 1);
  await host.clock.advance(25);
  assert.equal(host.notices.length, 0);
  const plugin = await host.load({ id: "probe", Plugin });
  plugin.addCommand({ id: "go", name: "Go", callback: () => events.push("go") });
  assert.equal(other.app.commands.executeCommandById("probe:go"), false);
  assert.equal(app.commands.executeCommandById("probe:go"), true);
  await host.unload("probe");
  assert.equal(app.commands.executeCommandById("probe:go"), false);
  assert.deepEqual(events, ["x", "closed", "menu", "go"]);
});

for (const folder of ["orbit-identity", "orbit-sync", "split-explorer", "orbit-notify", "orbit-comments", "orbit-decisions", "orbit-projects", "orbit-board", "diagrams", "tweet-card"]) {
  test(folder + " registers and unloads its real plugin without a second plugin or a global app", async t => {
    const host = createObsidian();
    t.after(() => host.dispose());
    const plugin = await host.clock.until(host.load(folder));
    assert.ok(plugin instanceof host.obsidian.Plugin);
    const { id } = plugin.manifest;
    assert.ok(host.app.plugins.getPlugin(id) === plugin);
    await host.unload(id);
    assert.equal(host.app.plugins.getPlugin(id), null);
    assert.equal(host.app.commands.listCommands().length, 0);
    assert.equal(host.postProcessors.size, 0);
    assert.equal(host.extensions.size, 0);
  });
}
