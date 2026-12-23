import test from "node:test";
import assert from "node:assert/strict";

import { sidebarWith } from "../../orbit-testkit/obsidian/file-explorer.mjs";
import { createDevice, identityWith, PANES, PLUGIN_ID, team } from "./vault-device.mjs";

const FIVE = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"];
const note = tag => "---\ntags:\n  - " + tag + "\n---\n";

async function rows(t, { files, settings, ...options } = {}) {
  const d = await createDevice({
    coreOnly: true, layout: sidebarWith(...Object.values(PANES)), settings: { language: "en", switcher: "Alpha\n\nBeta", ...settings },
    files: { "Alpha/a.md": "a", "Beta/Inner/b.md": "b", "Gamma/g.md": "g", ...files }, ...options,
  });
  t.after(() => d.dispose());
  const counting = name => {
    const calls = { count: 0 };
    const original = d.plugin[name].bind(d.plugin);
    d.plugin[name] = (...args) => { calls.count += 1; return original(...args); };
    return calls;
  };
  const row = pane => d.view(pane).containerEl.querySelector(".split-explorer-row");
  const watched = pane => d.dom.observers().filter(({ kind, targets }) => kind === "ResizeObserver" && targets.includes(row(pane))).length;
  return { d, row, counting, watched };
}

test("taking a pane's decorations down tears its special list down without closing it first", async t => {
  const { d } = await rows(t);
  const calls = [];
  const closeSpecialList = () => { calls.push("close"); };
  d.plugin.suite = { teardownSpecialList: () => { calls.push("teardown"); }, closeSpecialList };
  d.plugin.undecorate(d.view("upper"));
  assert.deepEqual(calls.splice(0), ["teardown"]);
  d.plugin.suite = { closeSpecialList };
  d.plugin.undecorate(d.view("upper"));
  assert.deepEqual(calls, ["close"]);
});

test("a mode button that the suite paints shows that it is on, and stays enabled while its own list is open", async t => {
  const reviews = { get: () => null };
  const { d } = await team(t, { identity: identityWith({ actor: "bob", reviews }) });
  const button = kind => d.view("upper").containerEl.querySelector('.split-explorer-mode-button[data-kind="' + kind + '"]');
  const state = kind => [button(kind).hasClass("is-active"), button(kind).getAttribute("aria-pressed"), button(kind).getAttribute("aria-disabled")];
  assert.deepEqual([state("review"), state("record")], [[false, "false", "false"], [false, "false", "false"]]);
  d.dom.click(button("review"));
  assert.deepEqual([state("review"), state("record")], [[true, "true", "false"], [false, "false", "true"]]);
  d.dom.click(button("record"));
  assert.equal(state("record")[0], false, "a disabled button does nothing");
  d.dom.click(button("review"));
  assert.deepEqual([state("review"), state("record")], [[false, "false", "false"], [false, "false", "false"]]);
});

test("a layout change that moves nothing in the sidebar redraws nothing", async t => {
  const { d, counting } = await rows(t);
  const drawn = counting("decorate");
  const change = () => { d.app.workspace.trigger("layout-change"); return drawn.count; };
  for (let index = 0; index < 20; index += 1) assert.equal(change(), 0);
  d.app.workspace.createLeafInParent(d.view("agent").leaf.parent);
  drawn.count = 0;
  assert.equal(change(), 3, "a pane that shares its tab group now redraws the three panes once");
  assert.equal(change(), 3);
});

test("painting a pane's row during a sort reads no layout; the switcher overflow is measured once in the next frame", async t => {
  const { d, counting } = await rows(t);
  const view = d.view("upper");
  await d.clock.advance(1000);
  const measured = counting("syncSwitcherOverflow");
  const reads = () => d.dom.counts.layoutReads;
  const before = reads();
  for (let index = 0; index < 3; index += 1) d.plugin.paintRow(view);
  assert.equal(reads(), before, "no layout read while Obsidian sorts");
  assert.equal(measured.count, 0);
  await d.clock.frame();
  assert.equal(measured.count, 1, "one measurement for three paints");
  assert.ok(reads() > before);
  d.plugin.paintRow(view);
  d.plugin.removeRow(view);
  await d.clock.frame();
  assert.equal(measured.count, 1, "a removed row cancels its pending measurement");
});

test("a painted row is measured in the next frame of its window, not before it and not by a scheduler of its own", async t => {
  const { d, counting } = await rows(t);
  await d.clock.advance(1000);
  const view = d.view("upper"), measured = counting("syncSwitcherOverflow");
  d.plugin.paintRow(view);
  await d.clock.advance(1);
  assert.equal(measured.count, 0, "nothing is measured before the frame");
  assert.equal(Object.getOwnPropertySymbols(view.containerEl).filter(key => String(key).includes("orbit.frame")).length, 0);
  await d.clock.frame();
  assert.equal(measured.count, 1);
});

test("decorating a pane again adds no hooks, and a pane that closes releases its hooks", async t => {
  const { d } = await rows(t);
  const view = d.view("middle");
  const { tree, containerEl } = view;
  const { setSearchFilter } = Object.getPrototypeOf(tree);
  const hooks = () => [d.dom.listeners().length, d.plugin._events.length];
  const before = hooks();
  const { requestSort } = view;
  assert.ok(tree.setSearchFilter !== setSearchFilter);
  for (let index = 0; index < 100; index += 1) d.plugin.decorate(view);
  assert.deepEqual(hooks(), before);
  assert.ok(view.requestSort === requestSort);
  const own = () => d.dom.listeners().filter(({ element }) => element === containerEl).length;
  const hooked = own();
  await d.on(view.leaf.detach());
  assert.ok(own() < hooked);
  assert.equal(d.plugin.viewHooks.has(view), false);
  assert.ok(view.requestSort !== requestSort);
  assert.ok(tree.setSearchFilter === setSearchFilter);
});

test("a reveal that reaches a pane scoped to another of its top-level folders switches the pane to the item's folder and reveals the item there", async t => {
  const native = [];
  const { d } = await rows(t, {
    layout: sidebarWith(PANES.upper, PANES.agent), settings: { switcher: "" },
    onProgram({ host }) {
      const { prototype } = host.explorer.View;
      const { revealInFolder } = prototype;
      prototype.revealInFolder = function (file) { native.push([this.getViewType(), file.path]); return revealInFolder.call(this, file); };
    },
  });
  const view = d.view("upper");
  const reveal = async path => {
    view.revealInFolder(d.item(path));
    await d.clock.advance(200);
    assert.deepEqual(native.splice(0), [[PANES.upper, path]], "Obsidian's reveal ran once, in that pane");
    return [d.plugin.scopeFolder(view)?.path, view.tree.focusedItem?.file.path, Boolean(d.row(path))];
  };
  d.plugin.setScope(view, "Alpha");
  assert.equal(d.plugin.scopeFolder(view).path, "Alpha");
  assert.deepEqual(await reveal("Beta/Inner/b.md"), ["Beta", "Beta/Inner/b.md", true]);
  assert.deepEqual(await reveal("Alpha/a.md"), ["Alpha", "Alpha/a.md", true]);
});

test("a pane has no filter of its own, and the filter of Obsidian's search never brings back hidden logs and agent documents", async t => {
  const files = { "Alpha/Guide.md": "", "Alpha/Log.md": note("orbit/log"), "Alpha/Audit.md": note("orbit/agent") };
  const passed = [];
  const { d, row } = await rows(t, { files, onProgram({ host }) {
    const { prototype } = host.explorer.Tree;
    const { setSearchFilter } = prototype;
    prototype.setSearchFilter = function (...args) { passed.push(args); setSearchFilter.apply(this, args); return "answer"; };
  } });
  const view = d.view("upper");
  assert.equal(row("upper").querySelector('[data-action="filter"], .split-explorer-filter-button'), null);
  assert.equal(view.containerEl.querySelector(".split-explorer-filter"), null);
  const listed = async filter => {
    assert.equal(view.tree.setSearchFilter(filter, passed), "answer");
    assert.ok(view.tree.filter === filter);
    assert.ok(passed.at(-1)[0] === filter && passed.at(-1)[1] === passed);
    await d.clock.advance(200);
    return [...view.navFileContainerEl.querySelectorAll(".tree-item:not(.is-filtered-out) > [data-path]")].map(el => el.dataset.path);
  };
  const named = text => item => item.file.name.includes(text);
  assert.deepEqual(await listed(named("Guide")), ["Alpha/Guide.md"]);
  assert.deepEqual(await listed(named("Log")), []);
  assert.deepEqual(await listed(named("Audit")), []);
  assert.deepEqual(await listed(null), ["Alpha/a.md", "Alpha/Guide.md"]);
  d.plugin.setMode(view, "record", true);
  assert.deepEqual(await listed(named("Log")), ["Alpha/Log.md"]);
});

test("a switcher with more folders than fit scrolls by wheel, buttons and keys, and says how many and which are out of sight", async t => {
  const { d, row } = await rows(t, { files: Object.fromEntries(FIVE.map(name => [name + "/n.md", ""])), settings: { switcher: FIVE.join("\n") } });
  const upper = row("upper");
  const switcher = upper.querySelector(".split-explorer-switcher");
  const [prev, next] = ["is-prev", "is-next"].map(name => upper.querySelector(".split-explorer-switcher-nav." + name));
  assert.equal(switcher.getAttribute("role"), "toolbar");
  assert.ok(prev.hasClass("is-hidden") && next.hasClass("is-hidden"), "no buttons while everything fits");
  assert.equal(row("agent").querySelector(".split-explorer-switcher-nav"), null);
  assert.ok(row("agent").querySelector(".split-explorer-pane-mark"));
  assert.equal(upper.querySelector('[data-action="more"], .lucide-more-horizontal'), null);
  assert.ok(upper.querySelector('.split-explorer-actions [data-action="new"]'));

  d.dom.css(".split-explorer-switcher", { display: "flex", width: "60px", overflow: "auto" });
  d.dom.css(".split-explorer-switch", { width: "28px", "margin-right": "4px" });
  const state = async () => {
    await d.clock.advance(100);
    for (const button of [prev, next]) assert.equal(button.getAttribute("aria-hidden"), String(button.hasClass("is-hidden")));
    return { left: switcher.scrollLeft, edges: ["left", "right"].filter(edge => switcher.hasClass("has-overflow-" + edge)), prev: prev.hasClass("is-hidden") ? null : prev.getAttribute("aria-label"), next: next.hasClass("is-hidden") ? null : next.dataset.count + " " + next.getAttribute("aria-label") };
  };
  assert.deepEqual(await state(), { left: 0, edges: ["right"], prev: null, next: "+3 More folders: Gamma, Delta, Epsilon" });
  const wheel = new d.dom.window.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 33 });
  switcher.dispatchEvent(wheel);
  assert.ok(wheel.defaultPrevented);
  assert.deepEqual(await state(), { left: 33, edges: ["left", "right"], prev: "Previous folders: Alpha", next: "+2 More folders: Delta, Epsilon" });
  d.dom.click(next);
  assert.deepEqual(await state(), { left: 100, edges: ["left"], prev: "Previous folders: Alpha, Beta, Gamma, Delta", next: null });
  prev.focus();
  d.dom.press("Enter");
  assert.equal((await state()).left, 16);

  const shown = [];
  d.dom.window.HTMLElement.prototype.scrollIntoView = function (options) { shown.push([this.dataset.scope, options]); };
  const nearest = { block: "nearest", inline: "nearest" };
  d.plugin.removeRow(d.view("upper"));
  d.plugin.paintRow(d.view("upper"));
  assert.deepEqual(shown.splice(0), [["Alpha", nearest]], "a new row shows the folder of the pane");
  d.plugin.paintRow(d.view("upper"));
  assert.deepEqual(shown, [], "an unchanged folder does not scroll again");
  d.dom.click(row("upper").querySelector('[data-scope="Epsilon"]'));
  assert.deepEqual(shown, [["Epsilon", nearest]]);
});

test("the size of each row is watched once, again after a redraw, and no longer once its pane closes or Split View unloads", async t => {
  const { d, row, watched } = await rows(t);
  const panes = Object.keys(PANES);
  assert.deepEqual(panes.map(watched), [1, 1, 1]);
  const upper = d.view("upper");
  d.plugin.unwatchRowResize(upper);
  assert.equal(watched("upper"), 0);
  d.plugin.paintRow(upper);
  assert.equal(watched("upper"), 1, "also when the row itself did not change");
  d.plugin.removeRow(upper);
  assert.equal(row("upper"), null);
  d.plugin.paintRow(upper);
  assert.deepEqual(panes.map(watched), [1, 1, 1]);
  const middle = d.view("middle");
  const old = row("middle");
  await d.on(middle.leaf.detach());
  assert.equal(d.dom.observers().filter(({ targets }) => targets.includes(old)).length, 0);
  assert.equal(d.plugin.rows.has(middle), false);
  assert.equal(watched("upper"), 1, "the other panes stay watched");
  await d.on(d.host.unload(PLUGIN_ID));
  assert.deepEqual(d.dom.observers().filter(({ kind }) => kind === "ResizeObserver"), []);
});
