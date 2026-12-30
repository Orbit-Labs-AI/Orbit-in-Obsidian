import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "obsidian") return { url: "orbit-test://settings-obsidian", shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === "orbit-test://settings-obsidian") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          export class PluginSettingTab {
            constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = app.__doc.createElement("div"); }
            update() {}
            display() {}
            hide() {}
            refreshDomState() {}
          }
          export const setIcon = () => {};
        `,
      };
    }
    return next(url, context);
  },
});

const { createObsidianSettingsTab } = await import("../../../src/platform/services/settings-tab.ts");
const { domHost } = await import("../../ui/dom-host.ts");

function setup(initialWidth: number) {
  const env = domHost(), doc = env.dom.document;
  const called: string[] = [];
  let width = initialWidth;
  const modal = doc.createElement("div");
  modal.className = "modal mod-settings";
  const placeBox = (to: number) => env.dom.place(modal, { left: 0, top: 0, width: to, height: 600 });
  const setting = {
    pageStack: [] as unknown[],
    open() { called.push("open"); doc.body.append(modal); placeBox(width); },
    openTabById(id: string) { called.push("tab:" + id); },
    openPagePath(id: string, path: readonly string[]) { called.push("page:" + id + ":" + path.join("/")); },
    removeSettingTab() {},
  };
  const app = { setting, __doc: doc, workspace: { containerEl: doc.body } }, plugin = { manifest: { id: "orbit" }, addSettingTab() {} };
  const controller = createObsidianSettingsTab(app as never, plugin as never, { device: { form: "computer", carrier: null } });
  return {
    env, called, controller, modal,
    widen: (to: number) => { width = to; placeBox(to); },
  };
}

test("ui-192: Settings opened in a window of its own waits for the container to be laid out before the page opens", async () => {
  const { env, called, controller, widen } = setup(0);
  try {
    const opening = controller.open(["general"]);
    await Promise.resolve();
    assert.deepEqual(called, ["open"], "the page waits while the window has no width");
    widen(320);
    env.flushFrames();
    await opening;
    assert.deepEqual(called, ["open", "page:orbit:general"]);
  } finally {
    controller.dispose();
    env.dispose();
  }
});

test("ui-192: a container that stays without width opens the page all the same, within a few frames", async () => {
  const { env, called, controller } = setup(0);
  try {
    const opening = controller.open(["general"]);
    await Promise.resolve();
    assert.deepEqual(called, ["open"]);
    env.flushFrames();
    await opening;
    assert.deepEqual(called, ["open", "page:orbit:general"]);
  } finally {
    controller.dispose();
    env.dispose();
  }
});

test("ui-192: a settings window that already has width opens the page without waiting for a frame", async () => {
  const { env, called, controller } = setup(640);
  try {
    await controller.open(["general"]);
    assert.deepEqual(called, ["open", "page:orbit:general"]);
  } finally {
    controller.dispose();
    env.dispose();
  }
});
