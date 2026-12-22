import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDiagrams, startDiagrams } from "./load-plugin.mjs";

test("Obsidian 1.14 observes only diagram containers, never the whole document subtree", async t => {
  const { doc, win, load, layout, unload, dom, clock, postProcessors } = await createDiagrams(t);
  const observe = t.mock.method(win.MutationObserver.prototype, "observe");
  const preview = doc.body.createDiv("markdown-preview-view");
  const sidebar = doc.body.createDiv("nav-files-container");
  const plugin = await load();
  assert.ok(await plugin.loadRenderer());
  await layout();
  const bodySubtrees = observe.mock.calls.filter(({ arguments: [target, options] }) => target === doc.body && options.subtree);
  assert.equal(bodySubtrees.length, 0, "doc.body must not have a subtree MutationObserver");

  const queued = [];
  const queue = plugin.queue.bind(plugin);
  plugin.queue = div => { queued.push(div); queue(div); };
  sidebar.createDiv();
  await clock.settle();
  assert.equal(queued.length, 0);

  const diagram = preview.createDiv("mermaid");
  await clock.settle();
  assert.equal(queued.length, 1);
  assert.ok(queued[0] === diagram);
  const popover = doc.body.createDiv("hover-popover");
  const popDiagram = popover.createDiv("mermaid");
  await clock.settle();
  assert.ok(queued.includes(popDiagram));

  assert.ok(postProcessors.size >= 1);
  const postEl = doc.createElement("div");
  const postMermaid = postEl.createDiv("mermaid");
  postProcessors.values().next().value(postEl);
  assert.ok(queued.includes(postMermaid));

  await unload();
  assert.equal(dom.observers().length, 0);
});

test("a read-only Pele global is left alone and size settings appear only for Mermaid", async t => {
  const fakePele = {
    mount(el, source) { return { source, result: null, error: null, update() {}, refresh() {}, destroy() {} }; },
    render() { return { mermaidType: "flowchart-v2" }; },
  };
  const { app, win, load } = await createDiagrams(t, { mermaid: { render: async () => ({}), detectType: () => "flowchart-v2" } });
  Object.defineProperty(win, "pele", { value: fakePele, configurable: true, writable: false });
  const pushed = [];
  app.orbitDiagnostics = { version: 1, attach() {}, push(entry) { pushed.push(entry); } };
  const plugin = await load();
  assert.equal(plugin.peleCapabilities.canWrapGlobal, false);
  assert.equal(pushed.some((e) => e.event === "diagrams.pele-capabilities"), true);

  const tab = plugin.settingTab;
  tab.display();
  const names = [...tab.containerEl.querySelectorAll(".setting-item-name")].map((n) => n.textContent);
  assert.equal(names.includes("适应空间"), false);
  plugin.peleMode = false;
  tab.display();
  const namesWithCapOff = [...tab.containerEl.querySelectorAll(".setting-item-name")].map((n) => n.textContent);
  assert.equal(namesWithCapOff.includes("适应空间"), true);
});

const settingsPath = ".obsidian/plugins/orbit-diagrams/data.json";
const toggles = tab => [...tab.containerEl.querySelectorAll('input[type="checkbox"]')];

test("rapid changes to diagram settings preserve both choices on disk and in the open tab", async t => {
  const { app, plugin, disk, clock } = await startDiagrams(t, { files: { [settingsPath]: "{}" } });
  const tab = app.setting.openTabById(plugin.manifest.id);
  const [theme, full] = toggles(tab);
  const first = disk.faults.hold("writeFile", { path: settingsPath });
  const writes = t.mock.method(plugin, "saveData");
  theme.click();
  full.click();
  await first.reached;
  first.release();
  await clock.settle();
  const saved = JSON.parse(disk.text(settingsPath));
  assert.equal(plugin.settings.theme, false);
  assert.equal(plugin.settings.fullView, false);
  assert.equal(saved.theme, false);
  assert.equal(saved.fullView, false);
  assert.equal(writes.mock.calls[0].arguments[0].fullView, true);
  assert.deepEqual(toggles(tab).slice(0, 2).map(toggle => toggle.checked), [false, false]);
});

test("unreadable diagram settings keep the last choices and do not block a later successful read and save", async t => {
  const initial = JSON.stringify({ theme: false, language: "en" });
  const { app, plugin, disk, clock, notices } = await startDiagrams(t, { files: { [settingsPath]: initial } });
  app.orbitDiagnostics = { push() {} };
  const tab = app.setting.openTabById(plugin.manifest.id);
  const changeTheme = async () => {
    toggles(tab)[0].click();
    await clock.settle();
  };
  disk.outside.write(settingsPath, "{");
  await clock.until(plugin.onExternalSettingsChange());
  assert.equal(plugin.settings.theme, false);
  await changeTheme();
  assert.equal(disk.text(settingsPath), "{");
  assert.match(notices[0].messageEl.textContent, /cannot be read/);
  disk.outside.write(settingsPath, initial);
  await plugin.onExternalSettingsChange();
  await changeTheme();
  assert.equal(JSON.parse(disk.text(settingsPath)).theme, true);
  disk.faults.fail("writeFile", { path: settingsPath, code: "ENOSPC" });
  await changeTheme();
  assert.match(notices.at(-1).messageEl.textContent, /not saved/);
  assert.equal(JSON.parse(disk.text(settingsPath)).theme, true);
  disk.faults.assertUsed();
});

test("standalone diagram styles include token fallbacks for borders, radii and control sizes", () => {
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /var\(--orbit-ui-radius-s,\s*var\(--radius-s,\s*6px\)\)/);
  assert.match(css, /var\(--border-width,\s*1px\)\s+solid\s+var\(--orbit-ui-border,\s*var\(--background-modifier-border\)\)/);
  assert.match(css, /var\(--orbit-ui-control,\s*28px\)/);

  const manifest = readFileSync(new URL("../src/plugin.js", import.meta.url), "utf8");
  assert.match(manifest, /module\.exports\s*=\s*DiagramsPlugin/);
});
