import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";
import { requireWithObsidian } from "./helpers/obsidian.mjs";

globalThis.window ??= globalThis;
globalThis.document ??= null;
const require = requireWithObsidian(import.meta.url);
const { ensureKitStyles, KIT_STYLE_ATTRIBUTE } = require("../../orbit-core/ui/kit-styles.js");
const OrbitPersonalPlugin = require("../plugins/orbit-personal/src/plugin.js");
const OrbitBoardPlugin = require("../plugins/orbit-board/src/plugin.js");
const OrbitNotifyPlugin = require("../plugins/orbit-notify/src/plugin.js");
const OrbitPdfPlugin = require("../plugins/orbit-pdf/src/plugin.js");
const SplitExplorerPlugin = require("../plugins/orbit-split-explorer/src/plugin.js");

const kitStylesIn = doc => doc.head.children.filter(node => node.getAttribute?.(KIT_STYLE_ATTRIBUTE));
const app = () => ({ workspace: { trigger() {}, on: () => ({}), getLeavesOfType: () => [], containerEl: null }, vault: { on: () => ({}), adapter: {} }, metadataCache: { on: () => ({}) }, plugins: { plugins: {} } });

function unloaded(Plugin, fields) {
  const plugin = Object.create(Plugin.prototype);
  Object.assign(plugin, { app: app(), manifest: { id: "test" }, register() {}, ...fields });
  return plugin;
}

const PLUGINS = [
  ["Orbit in Obsidian Personal", () => unloaded(OrbitPersonalPlugin, { listeners: new Set(), dialogs: new Set() })],
  ["Orbit Board", () => unloaded(OrbitBoardPlugin, { modals: new Set(), subscribers: new Set() })],
  ["Orbit Notify", () => unloaded(OrbitNotifyPlugin, {})],
  ["Orbit PDF", () => unloaded(OrbitPdfPlugin, {})],
  ["Orbit Split View", () => new SplitExplorerPlugin(app(), { id: "orbit-split-explorer" })],
];

describe("plugin unload", () => {
  for (const [name, make] of PLUGINS) {
    it(`${name} releases the kit's styles when it unloads, so turning the plugins off leaves no Orbit styles in the window`, () => {
      const env = renderEnv();
      ensureKitStyles(env.doc, "base");
      assert.ok(kitStylesIn(env.doc).length > 0, "the kit added its styles");
      make().onunload();
      assert.deepEqual(kitStylesIn(env.doc), []);
    });
  }
});
