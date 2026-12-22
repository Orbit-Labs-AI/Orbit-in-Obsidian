import { createClock } from "../../orbit-testkit/clock.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";
import { createDom, createStorage } from "../../orbit-testkit/dom.mjs";
import { createIdentityFake } from "../../orbit-testkit/fakes/providers.mjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

export const NOW = "2026-12-01T12:00:00.000Z";
const endings = new WeakMap();

export function atEnd(t, close) {
  if (!endings.has(t)) {
    const closers = [];
    endings.set(t, closers);
    t.after(async () => {
      const failures = [];
      for (const end of closers.reverse()) {
        try { await end(); } catch (error) { failures.push(error); }
      }
      if (failures.length) throw failures.length === 1 ? failures[0] : new AggregateError(failures, failures.map(error => error.message).join("\n"));
    });
  }
  endings.get(t).push(close);
}

export function newDevice(t, files) {
  const clock = createClock({ now: NOW }), disk = createMemoryDisk(files, { clock });
  atEnd(t, () => clock.dispose());
  atEnd(t, () => disk.dispose());
  return { clock, disk, localStorage: createStorage() };
}

export function typeInto(input, text) {
  const { InputEvent } = input.ownerDocument.defaultView;
  input.value = text;
  input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
}

function trackEditors(module, win) {
  const editors = [], create = module.createLiveEditor;
  module.createLiveEditor = (...args) => {
    const editor = create(...args), { input, destroy } = editor;
    const key = (key, ctrlKey = false) => input.dispatchEvent(new win.KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true }));
    Object.assign(editor, {
      type: text => typeInto(input, text),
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

export function installIdentity(host, { actor = "alice", documents = [], extra = {} } = {}) {
  const calls = { query: 0 };
  const service = {
    version: 1, healthy: () => true, document: path => documents.find(doc => doc.path === path) || null,
    query: () => { calls.query++; return []; }, locationsVersion: 0, location: () => ({ status: "detached" }),
  };
  const api = {
    ...createIdentityFake({ actor }), comments: service, getActor: () => actor,
    getMembers: () => [], admins: () => [], registerCommentsProvider: undefined, ...extra,
  };
  host.app.plugins.plugins["orbit-identity"] = { api, settings: {} };
  return { api, service, calls, setActor(next) { actor = next; } };
}

export function commentsHost(t, { files, device = newDevice(t, files), language = "en", ...options } = {}) {
  const { clock, disk, localStorage } = device;
  const dom = createDom({ clock, language, localStorage, reducedMotion: true }), { document: doc, window: win } = dom;
  const host = createObsidian({ ...options, clock, disk, dom }), { app } = host;
  host.obsidian.MarkdownRenderer = { async render(_app, text, target) { target.textContent = text; } };
  const cleanup = [];
  let closing;
  const quit = () => closing ??= (async () => {
    try {
      for (const close of cleanup.reverse()) await close();
      await host.dispose();
    } finally { dom.dispose(); }
  })();
  atEnd(t, quit);
  const box = host.sandbox();
  box.source("orbit-core/ui/kit-styles-runtime.js").ensureKitStyles = () => null;
  const core = name => box.source("orbit-core/comments/" + name);
  const source = name => box.source("orbit-comments/src/" + name);
  const editors = trackEditors(box.source("orbit-core/ui/live-editor.js"), win);
  const storedBytes = () => Object.values(localStorage).reduce((sum, value) => sum + value.length, 0);
  const save = app.saveLocalStorage;
  let limit = Infinity;
  app.saveLocalStorage = (key, value) => {
    if (value && limit !== Infinity) {
      const old = localStorage.getItem(app.appId + "-" + key);
      if (storedBytes() - (old?.length || 0) + JSON.stringify(value).length > limit) return;
    }
    save(key, value);
  };
  const setQuota = bytes => { limit = bytes; };
  const boot = async () => clock.until(host.load({ id: "orbit-comments", Plugin: source("plugin.js") }));
  return Object.assign(host, { device, doc, win, box, core, source, editors, storedBytes, setQuota, boot, cleanup, quit });
}
