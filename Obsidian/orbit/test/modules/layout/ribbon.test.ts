import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { App, Plugin } from "obsidian";
import { layoutHost, layoutModule, setRibbonPrefs, status } from "../../../src/contracts/layout.ts";
import { offer, Orbit, type Module } from "../../../src/kernel/index.ts";
import layoutImpl from "../../../src/modules/layout/index.ts";
import { Ways, type AnyWay } from "../../../src/ui/shell/ways.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";

const hook = registerHooks({
  resolve(specifier, context, next) {
    return specifier === "obsidian"
      ? { shortCircuit: true, url: "data:text/javascript,export class MarkdownView {} export class TFile {} export class TFolder {} export function setIcon() {}" }
      : next(specifier, context);
  },
});
const { createObsidianLayoutHost } = await import("../../../src/platform/services/layout-host.ts").finally(() => hook.deregister());

test("Obsidian 1.16.2 ribbon buttons follow device preferences on change, translation and restart", { tags: ["layout.ribbon"] }, async () => {
  const world = new World(25), modules: Module[] = [{ of: layoutModule, load: async () => ({ default: layoutImpl }) }];
  const mac = new Device(world, modules), env = domHost();
  const order = ["inbox.ribbon", "forge.ribbon", "alphaino.ribbon", "board.ribbon"];
  const ways: AnyWay[] = ["board", "alphaino", "forge", "inbox"].map(name => ({
    id: name + ".ribbon", module: "layout", data: { kind: "ribbon", invokes: status, name: { en: "Open " + name, zh: "打开 " + name } },
    code: undefined as never, load: async () => undefined as never,
  }));
  try {
    for (const restart of [false, true]) {
      const ribbonItemsEl = env.dom.document.createElement("div"), items: { id: string; buttonEl: HTMLElement }[] = [];
      const leftRibbon = { ribbonItemsEl, items, removeRibbonAction(id: string) { items.splice(items.findIndex(one => one.id === id), 1); } };
      const app = { workspace: { leftRibbon }, vault: { showRibbon: false } };
      const plugin = { app, manifest: { id: "orbit" }, addRibbonIcon(_: string, title: string) {
        const buttonEl = ribbonItemsEl.appendChild(env.dom.document.createElement("div"));
        items.push({ id: "orbit:" + title, buttonEl });
        return Object.assign(buttonEl, { detach: () => buttonEl.remove() });
      } };
      const host = createObsidianLayoutHost(plugin as unknown as Plugin, app as unknown as App, { desktop: true });
      const orbit = await world.finish(Orbit.open(mac.host(), modules, { ...mac.setup(), services: [offer(layoutHost, {
        desktop: true, statusBarCapacity: () => 4, renderStatusBar() {}, clearStatusBar() {}, hasStoredWorkspace: async () => true,
        applyRibbonPrefs: host.applyRibbonPrefs!,
      })] }));
      const shell = new Ways(plugin as unknown as Plugin, "en", () => ({ orbit, dialogs: [], open: async () => {} }), () => {});
      await world.finish(orbit.part("layout").start());
      await world.finish(orbit.still());
      shell.show(ways);
      const state = () => items.map(({ buttonEl }) => [buttonEl.hidden, buttonEl.style.order]);
      if (!restart) await world.finish(orbit.me.call(setRibbonPrefs, { order, hidden: { "board.ribbon": true } }));
      const expected = [[true, "3"], [false, "2"], [false, "1"], [false, "0"]];
      assert.deepEqual(state(), expected);
      assert.equal(items[0]!.buttonEl.style.display, "none");
      shell.show(ways, "zh");
      assert.deepEqual(state(), expected);
      if (restart) {
        await world.finish(orbit.me.call(setRibbonPrefs, { order: [], hidden: {} }));
        assert.deepEqual(state(), ways.map(() => [false, ""]));
        assert.equal(items[0]!.buttonEl.style.display, "");
      }
      assert.equal(app.vault.showRibbon, false);
      shell.show([]);
      assert.equal(ribbonItemsEl.childElementCount, 0);
      assert.equal(items.length, 0);
      await world.finish(orbit.close());
      host.dispose();
    }
  } finally {
    env.dispose();
  }
});
