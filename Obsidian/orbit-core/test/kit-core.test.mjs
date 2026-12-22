import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { ORBIT_CORE_ROOT, createEnvironment, loadOrbitModule } from "./helpers/kit-dom.mjs";

const KIT_KEY = Symbol.for("orbit.kitStyles.v1");

function iconHost() {
  const calls = [];
  return {
    calls,
    setIcon(element, name) {
      calls.push(name);
      element.replaceChildren?.();
      const svg = element.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("data-icon", name);
      element.appendChild(svg);
    },
  };
}

function setup(options = {}) {
  const environment = createEnvironment(options);
  const icons = iconHost();
  const kit = loadOrbitModule("ui/ui-kit.js", { build: "0.1.0-dev.12+2026.11.22", obsidian: { setIcon: icons.setIcon } });
  return Object.assign(environment, { kit, icons });
}

function keymapApp() {
  const scopes = [];
  return { scopes, scope: { root: true }, keymap: { pushScope(scope) { scopes.push(scope); }, popScope(scope) { scopes.splice(scopes.indexOf(scope), 1); } } };
}

afterEach(() => {
  delete globalThis[KIT_KEY];
});

function sized(node, width, height = 28) {
  node.size = { width, height };
  return node;
}

function buildToolbar(environment, { room = 400 } = {}) {
  const { kit } = environment;
  const host = environment.element("div");
  const bar = kit.toolbar(host);
  sized(bar.el, room, 36);
  bar.start.style.gap = "4px";
  bar.end.style.gap = "4px";
  bar.el.style.setProperty("--orbit-ui-control", "28px");
  const title = sized(kit.el(bar.start, "span", "orbit-ui-toolbar-title", "Tasks"), 100);
  const find = kit.search(bar.end, { placeholder: "Search" });
  sized(find.el, 28);
  const filter = sized(kit.iconButton(bar.end, { icon: "list-filter", label: "Filter" }), 60);
  filter.dataset.fold = "2";
  const display = sized(kit.iconButton(bar.end, { icon: "sliders-horizontal", label: "Display" }), 60);
  display.dataset.fold = "3";
  const layout = kit.segmented(bar.end, { label: "Layout", value: "list", iconsOnly: true, options: [{ id: "list", label: "List", icon: "list" }, { id: "board", label: "Board", icon: "kanban" }] });
  sized(layout.el, 80);
  layout.el.dataset.fold = "1";
  const primary = sized(kit.button(bar.end, { label: "New task", variant: "primary" }), 90);
  environment.onInsert = (_parent, child) => { if (child.classList?.contains("orbit-ui-toolbar-more")) sized(child, 28); };
  environment.flushFrames();
  return { bar, title, find, filter, display, layout, primary };
}

const folded = bar => [...bar.start.children, ...bar.end.children].filter(node => node.classList.contains("is-folded"));
const moreOf = bar => bar.end.querySelector(".orbit-ui-toolbar-more");

describe("kit popover on the overlay stack", () => {
  it("a second call for the open anchor closes the popover and returns its handle, whose element has left the document", () => {
    const { doc, kit, element } = setup();
    const anchor = element("button", { text: "Display" });
    const opened = kit.popover(anchor, panel => panel.appendChild(doc.createElement("button")));
    const toggled = kit.popover(anchor, () => {});
    assert.equal(typeof toggled.close, "function");
    assert.equal(toggled.el, opened.el);
    assert.equal(toggled.el.isConnected, false);
    assert.equal(anchor.getAttribute("aria-expanded"), "false");
  });

  it("a popover is a dialog named by its caller or by its anchor, and a menu when the caller says so", () => {
    const { kit, element } = setup();
    const anchor = element("button", { attributes: { "aria-label": "Display" } });
    const dialog = kit.popover(anchor, () => {});
    assert.equal(dialog.el.getAttribute("role"), "dialog");
    assert.equal(dialog.el.getAttribute("aria-label"), "Display");
    assert.equal(anchor.getAttribute("aria-controls"), dialog.el.id);
    assert.ok(dialog.el.classList.contains("orbit-ui-popover"));
    dialog.close();
    const menu = kit.popover(anchor, panel => {
      const section = kit.popSection(panel);
      kit.popRow(section, { label: "Rename", onClick() {} });
      kit.popRow(section, { label: "Pinned", checked: true, onClick() {} });
      kit.popRow(section, { label: "Compact", checked: false, choice: "radio", onClick() {} });
    }, { kind: "menu", label: "Actions" });
    assert.equal(menu.el.getAttribute("role"), "menu");
    assert.equal(menu.el.getAttribute("aria-label"), "Actions");
    const rows = menu.el.querySelectorAll(".orbit-ui-pop-row");
    assert.deepEqual(rows.map(row => row.getAttribute("role")), ["menuitem", "menuitemcheckbox", "menuitemradio"]);
    assert.deepEqual(rows.map(row => row.getAttribute("aria-checked")), [null, "true", "false"]);
    assert.equal(rows[1].hasAttribute("aria-pressed"), false);
    menu.close();
  });

  it("choices in a dialog popover keep aria-pressed and the button role", () => {
    const { kit, element } = setup();
    const anchor = element("button", { text: "Display" });
    const handle = kit.popover(anchor, panel => kit.popRow(kit.popSection(panel), { label: "Show done", checked: true, onClick() {} }));
    const row = handle.el.querySelector(".orbit-ui-pop-row");
    assert.equal(row.getAttribute("role"), null);
    assert.equal(row.getAttribute("aria-pressed"), "true");
    handle.close();
  });

  it("closing returns focus to the anchor, and close({ focus: false }) leaves the focus where it is", () => {
    const { doc, kit, element } = setup();
    const anchor = element("button", { text: "Display" });
    anchor.focus();
    const first = kit.popover(anchor, panel => panel.appendChild(doc.createElement("button")));
    assert.notEqual(doc.activeElement, anchor);
    first.close();
    assert.equal(doc.activeElement, anchor);
    const second = kit.popover(anchor, panel => panel.appendChild(doc.createElement("button")));
    const inside = doc.activeElement;
    second.close({ focus: false });
    assert.notEqual(doc.activeElement, anchor);
    assert.equal(inside.isConnected, false);
  });

  it("closeOverlays(plugin) closes a kit popover opened for that plugin", () => {
    const { kit, element } = setup();
    const overlay = loadOrbitModule("ui/overlay.js", { build: "0.1.0-dev.12+2026.11.22" });
    const plugin = { id: "orbit-board" };
    let closed = 0;
    const handle = kit.popover(element("button", { text: "Filter" }), () => {}, { owner: plugin, onClose: () => { closed++; } });
    assert.equal(handle.el.isConnected, true);
    assert.equal(overlay.closeOverlays(plugin), 1);
    assert.equal(handle.el.isConnected, false);
    handle.close();
    assert.equal(closed, 1);
  });

  it("Escape closes the popover through Obsidian's keymap scope and gives focus back", () => {
    const app = keymapApp();
    const { doc, kit, element } = setup({ app });
    const anchor = element("button", { text: "Display" });
    anchor.focus();
    const handle = kit.popover(anchor, panel => panel.appendChild(doc.createElement("button")));
    const escape = app.scopes.at(-1).handlers.find(entry => entry.key === "Escape");
    assert.equal(escape.handler({ isComposing: false }), false);
    assert.equal(handle.el.isConnected, false);
    assert.equal(doc.activeElement, anchor);
    assert.equal(app.scopes.length, 0);
  });
});

describe("kit toolbar: folding measures in the read phase", () => {
  it("fit() reads no layout when called; the next frame reads once, then folds the lowest data-fold first and puts More before the primary action", () => {
    const environment = setup();
    const { bar, layout, primary } = buildToolbar(environment, { room: 1000 });
    sized(bar.el, 400, 36);
    const before = environment.counts.layoutReads;
    bar.fit();
    assert.equal(environment.counts.layoutReads, before);
    assert.deepEqual(folded(bar), []);
    environment.flushFrames();
    assert.deepEqual(folded(bar), [layout.el]);
    const more = moreOf(bar);
    assert.equal(more.hidden, false);
    assert.equal(more.nextSibling, primary);
    assert.equal(more.getAttribute("aria-haspopup"), "menu");
  });

  it("unfolds what fits again from the widths it measured while the controls showed, and checks once more in the next frame", () => {
    const environment = setup();
    const { bar } = buildToolbar(environment, { room: 1000 });
    sized(bar.el, 400, 36);
    bar.fit();
    environment.flushFrames();
    assert.equal(folded(bar).length, 1);
    sized(bar.el, 600, 36);
    bar.fit();
    environment.flushFrames();
    assert.deepEqual(folded(bar), []);
    assert.equal(moreOf(bar).hidden, true);
    assert.equal(environment.counters.frames, 1);
    environment.flushFrames();
    assert.deepEqual(folded(bar), []);
    assert.equal(environment.counters.frames, 0);
  });

  it("More lists the folded controls as a menu, a folded segmented control as radio items", () => {
    const environment = setup();
    const { bar, layout } = buildToolbar(environment, { room: 1000 });
    sized(bar.el, 320, 36);
    bar.fit();
    environment.flushFrames();
    assert.ok(folded(bar).includes(layout.el));
    moreOf(bar).click();
    const menu = environment.doc.querySelector(".orbit-ui-overlay");
    assert.equal(menu.getAttribute("role"), "menu");
    const radios = menu.querySelectorAll(".orbit-ui-pop-row").filter(row => row.getAttribute("role") === "menuitemradio");
    assert.deepEqual(radios.map(row => row.getAttribute("aria-checked")), ["true", "false"]);
    radios[1].click();
    assert.equal(menu.isConnected, false);
    assert.equal(layout.el.querySelector("button[data-id='board']").getAttribute("aria-checked"), "true");
  });

  it("a focus move refits the row only when it enters or leaves an expanding search field", () => {
    const environment = setup();
    const { filter, find } = buildToolbar(environment, { room: 1000 });
    filter.focus();
    assert.equal(environment.counters.frames, 0);
    find.input.focus();
    assert.equal(environment.counters.frames, 1);
    environment.flushFrames();
  });

  it("waits while a popover anchored in the row is open, and refits once the focus comes back to the row", () => {
    const environment = setup();
    const { bar, display, layout } = buildToolbar(environment, { room: 1000 });
    display.focus();
    const handle = environment.kit.popover(display, panel => panel.appendChild(environment.doc.createElement("button")));
    sized(bar.el, 400, 36);
    bar.fit();
    environment.flushFrames();
    assert.deepEqual(folded(bar), []);
    handle.close();
    environment.flushFrames();
    assert.deepEqual(folded(bar), [layout.el]);
  });

  it("a control that is expanded without an open overlay does not stop the row from folding", () => {
    const environment = setup();
    const { bar, filter, layout } = buildToolbar(environment, { room: 1000 });
    filter.setAttribute("aria-expanded", "true");
    sized(bar.el, 400, 36);
    bar.fit();
    environment.flushFrames();
    assert.deepEqual(folded(bar), [layout.el]);
  });

  it("a toolbar that left the document releases its observer at its next fit and folds again once it is back, and destroy() cancels a pending fit", () => {
    const environment = setup();
    const { bar } = buildToolbar(environment, { room: 1000 });
    const observers = environment.counters.observers;
    bar.fit();
    bar.destroy();
    assert.equal(environment.counters.frames, 0);
    assert.equal(environment.counters.observers, observers - 1);
    const second = buildToolbar(environment, { room: 1000 });
    const host = second.bar.el.parentNode;
    second.bar.el.remove();
    second.bar.fit();
    environment.flushFrames();
    assert.equal(environment.counters.observers, observers);
    host.appendChild(second.bar.el);
    sized(second.bar.el, 400, 36);
    second.bar.fit();
    environment.flushFrames();
    assert.deepEqual(folded(second.bar), [second.layout.el]);
  });
});

describe("kit toolbar: its title", () => {
  it("title() writes the toolbar's title as the first item of its start group, once, and a later call renames it", () => {
    for (const sub of [false, true]) {
      const environment = setup();
      const bar = environment.kit.toolbar(environment.element("div"), { sub });
      const control = environment.kit.iconButton(bar.start, { icon: "list", label: "List" });
      const heading = bar.title("Tasks", { className: "orbit-demo-title mod-demo" });
      assert.equal(bar.start.firstChild, heading);
      assert.equal(heading.nextSibling, control);
      assert.equal(heading.tagName.toLowerCase(), "span");
      assert.ok(["orbit-ui-toolbar-title", "orbit-demo-title", "mod-demo"].every(name => heading.classList.contains(name)));
      assert.equal(heading.textContent, "Tasks");
      assert.equal(bar.title("Changes"), heading);
      assert.equal(heading.textContent, "Changes");
      assert.equal(bar.start.querySelectorAll(".orbit-ui-toolbar-title").length, 1);
      bar.destroy();
    }
  });
});

describe("kit segmented control: the thumb is measured in the read phase", () => {
  it("building and choosing read no layout; the thumb moves in the next frame", () => {
    const environment = setup();
    const host = environment.element("div");
    const before = environment.counts.layoutReads;
    const control = environment.kit.segmented(host, { value: "a", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] });
    const [first, second] = control.el.children;
    first.rect = { left: 2, top: 0, width: 40, height: 24 }; sized(first, 40, 24);
    second.rect = { left: 46, top: 0, width: 52, height: 24 }; sized(second, 52, 24);
    control.set("b");
    assert.equal(environment.counts.layoutReads, before);
    assert.equal(control.el.classList.contains("has-thumb"), false);
    environment.flushFrames();
    assert.equal(control.el.classList.contains("has-thumb"), true);
    assert.equal(control.el.style.getPropertyValue("--orbit-ui-thumb-x"), "46px");
    assert.equal(control.el.style.getPropertyValue("--orbit-ui-thumb-w"), "52px");
  });

  it("set() with the chosen value does no work", () => {
    const environment = setup();
    const control = environment.kit.segmented(environment.element("div"), { value: "a", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] });
    environment.flushFrames();
    const writes = environment.counts.attributeWrites;
    control.set("a");
    assert.equal(environment.counters.frames, 0);
    assert.equal(environment.counts.attributeWrites, writes);
  });

  it("collapse: true marks the control so its labels hide accessibly in a narrow toolbar", () => {
    const environment = setup();
    const control = environment.kit.segmented(environment.element("div"), { value: "a", collapse: true, options: [{ id: "a", label: "Pulls", icon: "git-pull-request", count: 3 }] });
    assert.ok(control.el.classList.contains("mod-collapse"));
    const css = fs.readFileSync(path.join(ORBIT_CORE_ROOT, "styles/panel.css"), "utf8");
    assert.match(css, /\.orbit-ui-toolbar:has\(\.orbit-ui-segmented\.mod-collapse\) \{ container: orbit-ui-toolbar \/ inline-size; \}/);
    assert.match(css, /@container orbit-ui-toolbar \(max-width: 440px\) \{\s*body \.orbit-ui-segmented\.mod-collapse > button > \.orbit-ui-segmented-label \{[^}]*clip-path: inset\(50%\)/);
  });

  it("a strip wider than its room scrolls, shows a step on each side it can go, and keeps the chosen option and its count in view", () => {
    const environment = setup();
    const control = environment.kit.segmented(environment.element("div"), { value: "a", options: ["a", "b", "c", "d"].map((id, index) => ({ id, label: id.toUpperCase(), count: index + 1 })) });
    const buttons = [...control.el.children];
    buttons.forEach((button, index) => { button.rect = { left: 2 + index * 60, top: 0, width: 58, height: 24 }; sized(button, 58, 24); });
    sized(control.el, 130, 28);
    control.el.contentWidth = 244;
    environment.flushFrames();
    assert.ok(control.el.classList.contains("is-overflowing"));
    const steps = control.el.querySelectorAll(".orbit-ui-segmented-step");
    assert.deepEqual(steps.map(step => [step.className, step.getAttribute("aria-hidden")]), [["orbit-ui-segmented-step mod-start", "true"], ["orbit-ui-segmented-step mod-end", "true"]]);
    assert.equal(control.el.firstChild, steps[0]);
    assert.deepEqual([control.el.classList.contains("can-scroll-start"), control.el.classList.contains("can-scroll-end")], [false, true]);
    const reads = environment.counts.layoutReads;
    control.set("d");
    assert.equal(environment.counts.layoutReads, reads, "choosing reads no layout");
    environment.flushFrames();
    assert.equal(control.el.scrollLeft, 114);
    assert.deepEqual([control.el.classList.contains("can-scroll-start"), control.el.classList.contains("can-scroll-end")], [true, false]);
    assert.deepEqual(buttons.map(button => button.querySelector(".orbit-ui-count")?.textContent), ["1", "2", "3", "4"]);
    control.set("a");
    environment.flushFrames();
    assert.equal(control.el.scrollLeft, 0);
  });

  it("the steps of an overflowing strip are painted over the first opaque background around it, so the tabs beneath do not show through", () => {
    const environment = setup();
    const host = environment.element("div");
    environment.win.getComputedStyle = node => ({ gap: "", columnGap: "", getPropertyValue: () => "", backgroundColor: node === host ? "rgb(250, 250, 250)" : "rgba(0, 0, 0, 0.05)" });
    const control = environment.kit.segmented(environment.element("div", { parent: host }), { value: "a", options: ["a", "b", "c"].map(id => ({ id, label: id })) });
    sized(control.el, 130, 28);
    control.el.contentWidth = 244;
    environment.flushFrames();
    assert.equal(control.el.style.getPropertyValue("--orbit-ui-step-backdrop"), "rgb(250, 250, 250)");
  });

  it("a tab that takes the focus is scrolled into view", () => {
    const environment = setup();
    const control = environment.kit.segmented(environment.element("div"), { value: "a", options: ["a", "b", "c", "d"].map(id => ({ id, label: id })) });
    const buttons = [...control.el.children];
    buttons.forEach((button, index) => { button.rect = { left: 2 + index * 60, top: 0, width: 58, height: 24 }; sized(button, 58, 24); });
    sized(control.el, 130, 28);
    control.el.contentWidth = 244;
    environment.flushFrames();
    control.el.scrollLeft = 114;
    environment.event(buttons[0], "focusin");
    environment.flushFrames();
    assert.equal(control.el.scrollLeft, 0);
    environment.event(buttons[3], "focusin");
    environment.flushFrames();
    assert.equal(control.el.scrollLeft, 114);
  });

  it("a step scrolls by most of the strip without taking the focus, and the wheel scrolls the strip sideways", () => {
    const environment = setup();
    const control = environment.kit.segmented(environment.element("div"), { value: "a", options: ["a", "b", "c", "d"].map(id => ({ id, label: id })) });
    sized(control.el, 130, 28);
    control.el.contentWidth = 244;
    environment.flushFrames();
    const end = control.el.querySelector(".orbit-ui-segmented-step.mod-end");
    assert.equal(environment.press(end).defaultPrevented, true);
    end.click();
    assert.equal(control.el.scrollLeft, 90);
    environment.event(control.el, "scroll");
    environment.flushFrames();
    assert.ok(control.el.classList.contains("can-scroll-start"));
    const wheel = environment.event(control.el, "wheel", { deltaY: 20, deltaX: 0 });
    assert.equal(wheel.defaultPrevented, true);
    assert.equal(control.el.scrollLeft, 110);
    assert.equal(environment.event(control.el, "wheel", { deltaY: 0, deltaX: 20 }).defaultPrevented, false);
  });

  it("a step pages by whole options: the first option whose middle is hidden comes fully into view after the start step, and back", () => {
    const environment = setup();
    const control = environment.kit.segmented(environment.element("div"), { value: "a", options: ["a", "b", "c", "d"].map(id => ({ id, label: id })) });
    const buttons = [...control.el.children];
    buttons.forEach((button, index) => { button.rect = { left: 2 + index * 60, top: 0, width: 58, height: 24 }; sized(button, 58, 24); });
    sized(control.el, 130, 28);
    control.el.contentWidth = 244;
    environment.flushFrames();
    control.el.querySelector(".orbit-ui-segmented-step.mod-end").click();
    assert.equal(control.el.scrollLeft, 102, "b showed all but its edge under the step; c, hidden, now starts right after the start step");
    control.el.querySelector(".orbit-ui-segmented-step.mod-end").click();
    assert.equal(control.el.scrollLeft, 114, "then the strip's end, d whole");
    control.el.querySelector(".orbit-ui-segmented-step.mod-start").click();
    assert.equal(control.el.scrollLeft, 10, "back: b, hidden under the start step, now ends right before the end step");
  });

  it("the end step of a narrow strip whose second option sits mostly in view still shows an option that was hidden", () => {
    const environment = setup();
    const control = environment.kit.segmented(environment.element("div"), { value: "a", options: ["a", "b", "c", "d", "e", "f"].map(id => ({ id, label: id })) });
    const widths = [69, 60, 62, 58, 64, 70];
    let at = 0;
    [...control.el.children].forEach((button, index) => { button.rect = { left: at, top: 0, width: widths[index], height: 24 }; sized(button, widths[index], 24); at += widths[index]; });
    sized(control.el, 135, 28);
    control.el.contentWidth = at;
    environment.flushFrames();
    const inView = left => [...control.el.children].filter(button => button.rect && button.rect.left >= left && button.rect.left + button.rect.width <= left + 135).map(button => button.dataset.id);
    const before = inView(0);
    control.el.querySelector(".orbit-ui-segmented-step.mod-end").click();
    const after = inView(control.el.scrollLeft);
    assert.ok(after.some(id => !before.includes(id)), `a hidden option comes into view (${before} → ${after} at ${control.el.scrollLeft})`);
  });

  it("a strip that fits shows no steps and does not take the wheel", () => {
    const environment = setup();
    const control = environment.kit.segmented(environment.element("div"), { value: "a", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] });
    sized(control.el, 300, 28);
    control.el.contentWidth = 244;
    environment.flushFrames();
    assert.equal(control.el.classList.contains("is-overflowing"), false);
    assert.equal(control.el.querySelectorAll(".orbit-ui-segmented-step").length, 0);
    assert.equal(environment.event(control.el, "wheel", { deltaY: 20 }).defaultPrevented, false);
  });

  it("in a toolbar the controls that fold go into More before the tab strip at the start scrolls", () => {
    const environment = setup();
    const { kit } = environment;
    const bar = kit.toolbar(environment.element("div"));
    sized(bar.el, 300, 36);
    const tabs = kit.segmented(bar.start, { label: "Lists", value: "a", options: ["a", "b", "c"].map(id => ({ id, label: id })) });
    sized(tabs.el, 150, 28);
    tabs.el.contentWidth = 260;
    tabs.el.classList.add("is-overflowing");
    const filter = sized(kit.iconButton(bar.end, { icon: "list-filter", label: "Filter" }), 60);
    filter.dataset.fold = "1";
    bar.fit();
    environment.flushFrames();
    assert.deepEqual(folded(bar), [filter]);
    const css = fs.readFileSync(path.join(ORBIT_CORE_ROOT, "styles/panel.css"), "utf8");
    assert.match(css, /\.orbit-ui-toolbar-start > \.orbit-ui-segmented \{ flex: 0 1 auto; min-width: 0; \}/);
    assert.match(css, /\.orbit-ui-segmented\.is-overflowing \{ overflow-x: auto;/);
  });

  it("a control marked data-fold-last folds only when the tab strip at the start could not even show its chosen tab between its steps", () => {
    const environment = setup();
    const { kit } = environment;
    const build = room => {
      const bar = kit.toolbar(environment.element("div"));
      sized(bar.el, room, 36);
      const tabs = kit.segmented(bar.start, { label: "Lists", value: "a", options: ["a", "b", "c", "d"].map(id => ({ id, label: id })) });
      for (const button of tabs.el.children) sized(button, 58, 24);
      sized(tabs.el, 150, 28);
      tabs.el.contentWidth = 260;
      tabs.el.classList.add("is-overflowing");
      const filter = sized(kit.iconButton(bar.end, { icon: "list-filter", label: "Filter" }), 60);
      filter.dataset.fold = "1";
      const primary = sized(kit.button(bar.end, { label: "New", variant: "primary" }), 100);
      primary.dataset.fold = "4"; primary.dataset.foldLast = "";
      bar.fit();
      environment.flushFrames();
      return { bar, filter, primary };
    };
    const roomy = build(330);
    assert.deepEqual(folded(roomy.bar), [roomy.filter]);
    const tight = build(200);
    assert.deepEqual(folded(tight.bar), [tight.filter, tight.primary]);
  });

  it("destroy() cancels a pending placement and releases the observer", () => {
    const environment = setup();
    const observers = environment.counters.observers;
    const control = environment.kit.segmented(environment.element("div"), { value: "a", options: [{ id: "a", label: "A" }] });
    assert.equal(environment.counters.observers, observers + 1);
    control.destroy();
    assert.equal(environment.counters.frames, 0);
    assert.equal(environment.counters.timers, 0);
    assert.equal(environment.counters.observers, observers);
  });
});

describe("kit search field", () => {
  it("a search reports after its delay, and never after the field has left the document", () => {
    const environment = setup();
    const seen = [];
    const field = environment.kit.search(environment.element("div"), { delay: 120, onInput: text => seen.push(text) });
    field.input.value = "plan";
    environment.event(field.input, "input");
    environment.tick(120);
    assert.deepEqual(seen, ["plan"]);
    field.input.value = "plans";
    environment.event(field.input, "input");
    field.el.remove();
    environment.tick(120);
    assert.deepEqual(seen, ["plan"]);
  });

  it("destroy() clears a pending report and its timer", () => {
    const environment = setup();
    const seen = [];
    const field = environment.kit.search(environment.element("div"), { delay: 120, onInput: text => seen.push(text) });
    field.input.value = "x";
    environment.event(field.input, "input");
    assert.equal(environment.counters.timers, 1);
    field.destroy();
    assert.equal(environment.counters.timers, 0);
    environment.tick(500);
    assert.deepEqual(seen, []);
  });

  it("a search never reports mid-composition; Escape clears, then leaves", () => {
    const environment = setup();
    const seen = [];
    const field = environment.kit.search(environment.element("div"), { onInput: text => seen.push(text) });
    environment.event(field.input, "compositionstart");
    field.input.value = "zhou";
    environment.event(field.input, "input");
    assert.deepEqual(seen, []);
    field.input.value = "周";
    environment.event(field.input, "compositionend");
    assert.deepEqual(seen, ["周"]);
    field.input.focus();
    environment.key(field.input, "Escape");
    assert.equal(field.input.value, "");
    assert.deepEqual(seen, ["周", ""]);
    environment.key(field.input, "Escape");
    assert.notEqual(environment.doc.activeElement, field.input);
  });
});

describe("kit icons: parsed once per document, then cloned", () => {
  it("draws the same icon many times with one setIcon call per document", () => {
    const environment = setup();
    const host = environment.element("div");
    for (let index = 0; index < 40; index++) environment.kit.iconButton(host, { icon: "plus", label: "Add" });
    for (let index = 0; index < 10; index++) environment.kit.button(host, { label: "Add", icon: "plus" });
    assert.deepEqual(environment.icons.calls, ["plus"]);
    const svgs = host.querySelectorAll("svg");
    assert.equal(svgs.length, 50);
    assert.ok(svgs.every(svg => svg.getAttribute("aria-hidden") === "true" && svg.getAttribute("data-icon") === "plus"));
    assert.equal(new Set(svgs).size, 50);
    const other = createEnvironment();
    environment.kit.iconButton(other.element("div"), { icon: "plus", label: "Add" });
    assert.deepEqual(environment.icons.calls, ["plus", "plus"]);
  });

  it("asks again for an icon that drew nothing, so an icon registered later still shows", () => {
    const environment = setup();
    const calls = [];
    let known = false;
    const kit = loadOrbitModule("ui/ui-kit.js", { obsidian: { setIcon(element, name) { calls.push(name); if (known) element.appendChild(element.ownerDocument.createElement("svg")); } } });
    const host = environment.element("div");
    kit.iconButton(host, { icon: "custom", label: "Custom" });
    known = true;
    kit.iconButton(host, { icon: "custom", label: "Custom" });
    kit.iconButton(host, { icon: "custom", label: "Custom" });
    assert.deepEqual(calls, ["custom", "custom"]);
    assert.equal(host.querySelectorAll("svg").length, 2);
  });
});

describe("kit status and priority marks", () => {
  it("a status or priority mark with a label is an image named by it, and without one it is hidden from assistive technology", () => {
    const { kit, element } = setup();
    const host = element("div");
    const named = kit.statusIcon(host, "in-review", { label: "Status: In review" });
    assert.equal(named.getAttribute("role"), "img");
    assert.equal(named.getAttribute("aria-label"), "Status: In review");
    assert.equal(named.hasAttribute("aria-hidden"), false);
    const plain = kit.priorityIcon(host, "high");
    assert.equal(plain.getAttribute("aria-hidden"), "true");
    assert.equal(plain.hasAttribute("role"), false);
    const priority = kit.priorityIcon(host, "urgent", { label: "Priority: Urgent" });
    assert.equal(priority.getAttribute("role"), "img");
  });

  it("draws archived as its own mark, and an unknown status as todo", () => {
    const { kit, element } = setup();
    const host = element("div");
    assert.equal(kit.statusIcon(host, "archived").dataset.status, "archived");
    assert.ok(kit.statusIcon(host, "archived").querySelectorAll("rect").length === 1);
    assert.equal(kit.statusIcon(host, "nonsense").dataset.status, "todo");
  });

  it("a status's chip tone is the colour of its mark", () => {
    const { kit } = setup();
    const pickers = loadOrbitModule("ui/pickers.js", { obsidian: { Modal: class {} } });
    assert.deepEqual(pickers.STATUS_TONES, kit.STATUS_TONES);
    assert.deepEqual(pickers.PRIORITY_TONES, kit.PRIORITY_TONES);
    const css = fs.readFileSync(path.join(ORBIT_CORE_ROOT, "styles/panel.css"), "utf8");
    const colourOf = status => {
      const match = new RegExp(`\\.orbit-ui-status\\[data-status="${status}"\\] \\{ color: ([^;]+); \\}`).exec(css);
      return match?.[1] ?? "";
    };
    const toneOfColour = colour => (/--interactive-accent/.test(colour) ? "accent" : /--color-(\w+)-rgb/.exec(colour)?.[1] ?? "gray");
    for (const status of ["in-progress", "in-review", "done"]) assert.equal(toneOfColour(colourOf(status)), kit.STATUS_TONES[status], status);
    for (const status of ["backlog", "todo", "canceled", "archived"]) assert.equal(kit.STATUS_TONES[status], "gray", status);
  });
});

describe("shared UI state", () => {
  it("one shared UI state per document across bundles, and one for code that runs without a document", () => {
    const first = loadOrbitModule("ui/state.js"), second = loadOrbitModule("ui/state.js");
    const environment = createEnvironment();
    assert.equal(first.uiState(environment.doc), second.uiState(environment.doc));
    const previous = globalThis.document;
    delete globalThis.document;
    try {
      const detached = first.uiState();
      detached.pickerSerial += 1;
      assert.equal(first.uiState(), detached);
      assert.equal(first.uiState().pickerSerial, detached.pickerSerial);
    } finally {
      if (previous !== undefined) globalThis.document = previous;
    }
  });
});

describe("kit search inside a popover", () => {
  it("Escape in a search with text clears it and keeps the popover; the next Escape closes the popover", () => {
    const app = keymapApp();
    const environment = setup({ app });
    const { doc, kit, element, key } = environment;
    let field;
    const handle = kit.popover(element("button", { text: "Members" }), panel => { field = kit.search(panel, { placeholder: "Find" }); });
    field.input.focus();
    field.input.value = "ali";
    const escape = app.scopes.at(-1).handlers.find(entry => entry.key === "Escape");
    assert.equal(escape.handler({ isComposing: false }), true);
    key(field.input, "Escape");
    assert.equal(field.input.value, "");
    assert.equal(handle.el.isConnected, true);
    assert.equal(escape.handler({ isComposing: false }), false);
    assert.equal(handle.el.isConnected, false);
    assert.equal(doc.querySelector(".orbit-ui-popover"), null);
  });
});

describe("kit rules that used to be comments", () => {
  it("More moves only when it is not in its place, so a press on it keeps its focus and click", () => {
    const environment = setup();
    const { bar } = buildToolbar(environment, { room: 1000 });
    sized(bar.el, 400, 36);
    bar.fit();
    environment.flushFrames();
    const more = moreOf(bar);
    let moved = 0;
    environment.onInsert = (_parent, child) => { if (child === more) moved++; };
    more.focus();
    bar.fit();
    environment.flushFrames();
    environment.flushFrames();
    assert.equal(moved, 0);
    assert.equal(moreOf(bar), more);
    assert.equal(environment.doc.activeElement, more);
  });

  it("a popover of a folded control anchors to More and gives the focus back to More", () => {
    const environment = setup();
    const { bar, display } = buildToolbar(environment, { room: 1000 });
    sized(bar.el, 300, 36);
    bar.fit();
    environment.flushFrames();
    assert.ok(folded(bar).includes(display));
    const more = moreOf(bar);
    more.rect = { left: 260, top: 10, width: 28, height: 28 };
    more.focus();
    const handle = environment.kit.popover(display, panel => panel.appendChild(environment.doc.createElement("button")), { placement: "bottom-end" });
    handle.el.size = { width: 220, height: 120 };
    environment.fireResize();
    assert.equal(handle.el.style.top, "46px");
    handle.close();
    assert.equal(environment.doc.activeElement, more);
  });

  it("a segmented control keeps one tab stop, and arrows, Home and End move and choose", () => {
    const environment = setup();
    const chosen = [];
    const control = environment.kit.segmented(environment.element("div"), { value: "a", onChange: id => chosen.push(id), options: ["a", "b", "c"].map(id => ({ id, label: id.toUpperCase() })) });
    const buttons = control.el.children;
    const stops = () => buttons.filter(button => button.tabIndex === 0).map(button => button.dataset.id);
    assert.deepEqual(stops(), ["a"]);
    environment.key(buttons[0], "ArrowRight");
    assert.deepEqual(stops(), ["b"]);
    environment.key(buttons[1], "End");
    assert.deepEqual(stops(), ["c"]);
    environment.key(buttons[2], "ArrowRight");
    assert.deepEqual(stops(), ["a"]);
    environment.key(buttons[0], "ArrowLeft");
    assert.deepEqual(chosen, ["b", "c", "a", "c"]);
    assert.equal(environment.doc.activeElement, buttons[2]);
  });

  it("a sub row never folds and has nothing to release", () => {
    const environment = setup();
    const bar = environment.kit.toolbar(environment.element("div"), { sub: true });
    assert.ok(bar.el.classList.contains("mod-sub"));
    bar.fit();
    bar.destroy();
    assert.equal(environment.counters.frames, 0);
    assert.equal(environment.counters.observers, 0);
  });

  it("a popover row whose control is a switch toggles it on a click anywhere in the row", () => {
    const environment = setup();
    const changes = [];
    const handle = environment.kit.popover(environment.element("button", { text: "Display" }), panel => {
      const row = environment.kit.popRow(environment.kit.popSection(panel), { label: "Show done" });
      environment.kit.switchControl(row.control, { value: false, label: "Show done", onChange: value => changes.push(value) });
    });
    handle.el.querySelector(".orbit-ui-pop-label").click();
    assert.deepEqual(changes, [true]);
    handle.close();
  });
});
