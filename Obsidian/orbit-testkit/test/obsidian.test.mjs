import assert from "node:assert/strict";
import { test } from "node:test";
import { createClock } from "../clock.mjs";
import { createMemoryDisk } from "../disk.mjs";
import { createObsidian } from "../obsidian.mjs";
import { contract, pluginCases } from "../contracts/index.mjs";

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
  assert.deepEqual(host.messages, ["gone"]);
  const plugin = await host.load({ id: "probe", Plugin });
  plugin.addCommand({ id: "go", name: "Go", callback: () => events.push("go") });
  assert.equal(other.app.commands.executeCommandById("probe:go"), false);
  assert.equal(app.commands.executeCommandById("probe:go"), true);
  await host.unload("probe");
  assert.equal(app.commands.executeCommandById("probe:go"), false);
  assert.deepEqual(events, ["x", "closed", "menu", "go"]);
});

test("a host on a device's clock stops with its device; another one goes on over the same disk", async () => {
  const clock = createClock();
  const disk = createMemoryDisk({ "a.md": "a" }, { clock });
  const ran = [];
  const begin = async name => {
    const time = clock.device({ offsetMs: 60_000 });
    const host = createObsidian({ clock: time, disk });
    class Probe extends host.obsidian.Plugin {
      onload() { host.dom.window.setTimeout(() => ran.push(name + " " + (time.now() - clock.now())), 100); }
    }
    await clock.until(host.start([{ id: "probe", Plugin: Probe }]));
    return { host, time };
  };
  const first = await begin("first");
  disk.end();
  first.time.stop();
  first.host.dom.dispose();
  disk.restart();
  const { host } = await begin("second");
  await clock.advance(100);
  assert.deepEqual(ran, ["second 60000"]);
  assert.equal(host.vault.getFiles().length, 1);
  await clock.until(host.dispose());
  clock.assertIdle();
});

const folders = ["orbit-identity", "orbit-sync", "split-explorer", "orbit-notify", "orbit-comments", "orbit-decisions", "orbit-projects", "orbit-board", "diagrams", "tweet-card"];
contract("plugin", pluginCases, Object.fromEntries(folders.map(folder => [folder, t => {
  const host = createObsidian();
  t.after(() => host.dispose());
  return { host, folder };
}])));
