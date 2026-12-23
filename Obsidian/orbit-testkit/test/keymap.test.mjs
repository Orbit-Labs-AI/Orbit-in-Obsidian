import { test } from "node:test";
import assert from "node:assert/strict";
import { compose, createDom } from "../index.mjs";
import { createKeymap } from "../obsidian/keymap.mjs";

async function hostOf(t, options) {
  const host = await compose(options);
  const { dom, app: { keymap, scope }, obsidian: { Scope } } = host;
  const seen = [];
  const field = dom.document.body.createEl("input");
  t.after(() => { field.remove(); return host.dispose(); });
  field.addEventListener("keydown", event => seen.push("field " + event.key));
  return { host, dom, keymap, seen, field, layer: parent => new Scope(parent), root: scope };
}

test("a scope sees a key before the field with the focus, and only the answer false keeps the key from the field", async t => {
  const { dom, keymap, seen, field, layer } = await hostOf(t);
  const scope = layer();
  let answer;
  scope.register([], "Escape", event => { seen.push("scope " + event.defaultPrevented); return answer; });
  keymap.pushScope(scope);
  dom.click(field);
  for (answer of [undefined, true, false]) dom.press("Escape");
  assert.deepEqual(seen, ["scope false", "field Escape", "scope false", "field Escape", "scope false"]);
  keymap.popScope(scope);
  dom.press("Escape");
  assert.equal(seen.at(-1), "field Escape");
});

test("the top scope answers with its first match; what it does not know goes to its parent and never to the scope below it", async t => {
  const { dom, keymap, seen, layer, root } = await hostOf(t);
  const known = (scope, name, key, answer) => scope.register([], key, () => { seen.push(name + " " + key); return answer; });
  const below = layer(root), top = layer(root), alone = layer();
  known(root, "app", "F2");
  known(below, "below", "F3");
  known(top, "top", "F4", true);
  known(top, "second", "F4");
  for (const scope of [below, top]) keymap.pushScope(scope);
  for (const key of ["F2", "F3", "F4"]) dom.press(key);
  assert.deepEqual(seen.splice(0), ["app F2", "top F4"]);
  keymap.pushScope(alone);
  dom.press("F2");
  assert.deepEqual(seen, [], "a scope without a parent hides the keys of the app");
  for (const scope of [below, alone, top]) keymap.popScope(scope);
  dom.press("F3");
  assert.deepEqual(seen, []);
});

test("a scope that takes every key looks at it first and lets it go on when it gives no answer", async t => {
  const { dom, keymap, seen, layer } = await hostOf(t), scope = layer();
  scope.register(null, null, (event, { modifiers, key }) => { seen.push([modifiers, key].join(" ")); });
  scope.register(["Shift"], "Tab", () => { seen.push("back"); return false; });
  keymap.pushScope(scope);
  dom.press("Tab", { shift: true });
  dom.press("Shift");
  keymap.popScope(scope);
  assert.deepEqual(seen, ["Shift Tab", "back"]);
});

for (const [platform, held, other] of [["darwin", "meta", "ctrl"], ["win32", "ctrl", "meta"]]) test("Mod is one key on " + platform + ", and further keys held down make another shortcut", async t => {
  const dom = createDom({ platform });
  const { keymap, Scope, isModEvent, dispose } = createKeymap(dom);
  t.after(() => { dispose(); dom.dispose(); });
  const scope = new Scope(), ran = [];
  scope.register(["Mod"], "enter", (event, { modifiers }) => { ran.push([modifiers, isModEvent(event)]); });
  keymap.pushScope(scope);
  for (const keys of [{ [held]: true }, { [other]: true }, { [held]: true, shift: true }, {}]) dom.press("Enter", keys);
  assert.deepEqual(ran, [[held === "meta" ? "Meta" : "Ctrl", "tab"]]);
  assert.deepEqual([{ altKey: true }, { altKey: true, shiftKey: true }].map(keys => isModEvent({ [held + "Key"]: true, ...keys })), ["split", "window"]);
  assert.deepEqual([isModEvent({}), isModEvent(null), isModEvent({ button: 1 })], [false, false, "tab"]);
});

test("each window has its own scopes, and a scope leaves the window where it was opened", async t => {
  const { host, dom, keymap, seen, layer } = await hostOf(t);
  const main = layer(), popout = layer();
  for (const [name, scope] of Object.entries({ main, popout })) scope.register([], "Escape", () => { seen.push(name); });
  keymap.pushScope(main);
  const leaf = host.workspace.getLeaf("window"), win = leaf.getRoot().win;
  dom.focusWindow(win);
  keymap.pushScope(popout);
  dom.press("Escape");
  dom.focusWindow(dom.window);
  dom.press("Escape");
  keymap.popScope(popout);
  dom.focusWindow(win);
  dom.press("Escape");
  keymap.popScope(main);
  assert.deepEqual(seen, ["popout", "main"]);
});

test("a modal takes the focus and the Escape key while it is open, and gives both back", async t => {
  const { host, dom, seen, field } = await hostOf(t);
  const { Modal } = host.obsidian;
  class Dialog extends Modal {
    onOpen() { this.name = this.contentEl.createEl("input"); this.last = this.contentEl.createEl("button"); this.last.focus(); }
    onClose() { seen.push("closed, shown: " + this.containerEl.isConnected); }
  }
  dom.click(field);
  const dialog = new Dialog(host.app);
  dialog.open();
  assert.ok(dom.document.activeElement === dialog.name, "the first field, not the one that onOpen chose");
  assert.equal(host.openScopes().length, 1);
  field.focus();
  await host.clock.advance(0);
  assert.ok(dom.document.activeElement === dialog.name, "the focus stays in the dialog");
  dom.press("Escape");
  assert.deepEqual(seen, ["closed, shown: false"]);
  assert.ok(dom.document.activeElement === field);
  assert.equal(host.openScopes().length, 0);
});

test("a modal closes with the window it was opened in", async t => {
  const { host, dom } = await hostOf(t), { Modal } = host.obsidian;
  const leaf = host.workspace.getLeaf("window");
  dom.focusWindow(leaf.getRoot().win);
  const dialog = new Modal(host.app);
  dialog.open();
  await leaf.detach();
  assert.deepEqual([dialog.containerEl.isConnected, host.modals.size, host.openScopes().length], [false, 0, 0]);
});

test("the host names a scope that nobody closed", async () => {
  const host = await compose(), { Scope } = host.obsidian;
  const scope = new Scope(host.app.scope);
  scope.register(["Mod"], "Enter", () => {});
  host.app.keymap.pushScope(scope);
  await assert.rejects(host.dispose(), /1 key scope left open: (Meta|Ctrl) Enter/);
});
