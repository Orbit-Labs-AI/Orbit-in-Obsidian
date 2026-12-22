import assert from "node:assert/strict";

export const pluginCases = {
  async "registers and unloads without a second plugin or a global app"({ host, folder }) {
    const plugin = await host.clock.until(host.load(folder));
    assert.ok(plugin instanceof host.obsidian.Plugin);
    const { id } = plugin.manifest;
    assert.ok(host.app.plugins.getPlugin(id) === plugin);
    await host.unload(id);
    assert.equal(host.app.plugins.getPlugin(id), null);
    assert.equal(host.app.commands.listCommands().length, 0);
    assert.equal(host.postProcessors.size, 0);
    assert.equal(host.codeBlockProcessors.size, 0);
    assert.equal(host.protocols.size, 0);
    assert.equal(host.extensions.size, 0);
    assert.equal(host.app.setting.pluginTabs.length, 0);
    assert.equal(host.app.workspace.leftRibbon.items.length, 0);
  },
};

export const storeCases = {
  async "a committed value survives closing, a fresh module cache and two independent reads"(open) {
    const writer = await open();
    const expected = writer.expected ?? "saved";
    try {
      assert.equal(await writer.read(), undefined);
      await writer.write(expected);
      assert.equal(await writer.read(), expected);
    } finally {
      await writer.close?.();
    }
    const reader = await open();
    try {
      assert.equal(await reader.read(), expected);
      assert.equal(await reader.read(), expected);
    } finally {
      await reader.close?.();
    }
  },
};
