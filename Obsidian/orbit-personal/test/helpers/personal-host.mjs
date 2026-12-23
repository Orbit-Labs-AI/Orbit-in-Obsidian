import { createClock } from "../../../orbit-testkit/clock.mjs";
import { createMemoryDisk } from "../../../orbit-testkit/disk.mjs";
import { createDom, createStorage } from "../../../orbit-testkit/dom.mjs";
import { createObsidian } from "../../../orbit-testkit/obsidian.mjs";

export const NOW = "2026-12-03T10:00:00.000Z";
const MANIFEST = Object.freeze({ id: "orbit-personal", name: "Orbit in Obsidian Personal", version: "0.0.0", dir: ".obsidian/plugins/orbit-personal" });

function trackEditors(module, win) {
  const editors = [], create = module.createLiveEditor;
  module.createLiveEditor = (...args) => {
    const editor = create(...args), { input } = editor;
    editor.type = text => {
      input.value = text;
      input.dispatchEvent(new win.InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    };
    editor.submit = () => input.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
    editors.push(editor);
    return editor;
  };
  return editors;
}

export function personalHost(t, { files = {}, localStorage = createStorage(), language = "en", disk = null, clock = disk?.clock ?? createClock({ now: NOW }) } = {}) {
  const held = disk ?? createMemoryDisk({ ".obsidian/plugins/orbit-personal/data.json": JSON.stringify({ language, guide: "existing" }), ...files }, { clock });
  const dom = createDom({ clock, language, localStorage, reducedMotion: true });
  const host = createObsidian({ clock, disk: held, dom }), { app } = host;
  host.obsidian.MarkdownRenderer = { async render(_app, text, target) { target.textContent = text; } };
  const box = host.sandbox(), source = name => box.source(name);
  source("orbit-core/ui/kit-styles-runtime.js").ensureKitStyles = () => null;
  const editors = trackEditors(source("orbit-core/ui/live-editor.js"), dom.window);
  let closing = null;
  const quit = () => (closing ??= (async () => { try { await clock.until(host.dispose()); } finally { dom.dispose(); } })());
  t.after(async () => { await quit(); if (!disk) { held.dispose(); clock.dispose(); } });
  const boot = async () => {
    await clock.until(host.start([{ ...MANIFEST, Plugin: source("orbit-personal/plugins/orbit-personal/src/plugin.js") }]));
    await clock.settle();
    const plugin = app.plugins.plugins["orbit-personal"];
    await clock.until(plugin.commentService.ready());
    await clock.advance(400);
    return plugin;
  };
  const open = async path => {
    const leaf = app.workspace.getLeaf("tab");
    await clock.until(leaf.openFile(app.vault.getFileByPath(path), { active: true }));
    await clock.advance(400);
    return leaf.view;
  };
  const text = path => held.readFileSync?.(path, "utf8");
  return Object.assign(host, { box, source, editors, boot, open, quit, text, localStorage, win: dom.window, doc: dom.document });
}
