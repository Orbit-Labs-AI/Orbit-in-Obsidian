import { createClock } from "../../orbit-testkit/clock.mjs";
import { createDom } from "../../orbit-testkit/dom.mjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

export const NOW = "2026-12-01T12:00:00.000Z";

function trackEditors(module, win) {
  const editors = [], create = module.createLiveEditor;
  module.createLiveEditor = (...args) => {
    const editor = create(...args), { input, destroy } = editor;
    const key = (key, ctrlKey = false) => input.dispatchEvent(new win.KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true }));
    Object.assign(editor, {
      type(text) {
        input.value = text;
        input.dispatchEvent(new win.InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      },
      submit: () => key("Enter", true),
      escape: () => key("Escape"),
      beginComposition: () => input.dispatchEvent(new win.CompositionEvent("compositionstart", { bubbles: true })),
      destroyed: false,
      destroy() { editor.destroyed = true; destroy(); },
    });
    editors.push(editor);
    return editor;
  };
  return editors;
}

export function commentsHost(t, { clock = createClock({ now: NOW }), language = "en", localStorage, ...options } = {}) {
  const dom = createDom({ clock, language, localStorage, reducedMotion: true }), { document: doc, window: win } = dom;
  const host = createObsidian({ ...options, clock, dom }), { app } = host;
  host.obsidian.MarkdownRenderer = { async render(_app, text, target) { target.textContent = text; } };
  const cleanup = [];
  t.after(async () => {
    try {
      for (const close of cleanup.reverse()) await close();
      await host.dispose();
    } finally {
      dom.dispose();
      clock.dispose();
    }
  });
  const box = host.sandbox();
  box.source("orbit-core/ui/kit-styles-runtime.js").ensureKitStyles = () => null;
  const core = name => box.source("orbit-core/comments/" + name);
  const source = name => box.source("orbit-comments/src/" + name);
  const editors = trackEditors(box.source("orbit-core/ui/live-editor.js"), win);
  const storedBytes = () => Object.values(dom.localStorage).reduce((sum, value) => sum + value.length, 0);
  const save = app.saveLocalStorage;
  let limit = Infinity;
  app.saveLocalStorage = (key, value) => {
    if (value && limit !== Infinity) {
      const old = dom.localStorage.getItem(app.appId + "-" + key);
      if (storedBytes() - (old?.length || 0) + JSON.stringify(value).length > limit) return;
    }
    save(key, value);
  };
  const setQuota = bytes => { limit = bytes; };
  const boot = async () => clock.until(host.load({ id: "orbit-comments", Plugin: source("plugin.js") }));
  return Object.assign(host, { doc, win, box, core, source, editors, storedBytes, setQuota, boot, cleanup });
}
