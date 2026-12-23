import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import fs from "node:fs";
import path from "node:path";

import { ORBIT_CORE_ROOT, createEnvironment, loadOrbitModule } from "./helpers/kit-dom.mjs";

const KIT_KEY = Symbol.for("orbit.kitStyles.v1");
const loadOverlay = (options = {}) => loadOrbitModule("ui/overlay.js", { build: "0.1.0-dev.11+2026.11.22", ...options });
const overlaysIn = doc => doc.querySelectorAll(".orbit-ui-overlay");
const idle = () => new Promise(resolve => setImmediate(resolve));

function keymapApp() {
  const scopes = [];
  return {
    scopes,
    scope: { root: true },
    keymap: {
      pushScope(scope) { scopes.push(scope); },
      popScope(scope) { const index = scopes.indexOf(scope); if (index >= 0) scopes.splice(index, 1); },
    },
  };
}

function setup(options = {}) {
  const environment = createEnvironment(options);
  const overlay = loadOverlay(options.load);
  const anchor = environment.element("button", { text: "Open" });
  anchor.rect = { left: 100, top: 100, width: 80, height: 28 };
  return { ...environment, overlay, anchor };
}

function menuWithItems(overlay, anchor, labels, options = {}) {
  const items = [];
  const handle = overlay.floating(anchor, panel => {
    for (const label of labels) {
      const item = panel.ownerDocument.createElement("button");
      item.textContent = label;
      panel.appendChild(item);
      items.push(item);
    }
  }, { kind: "menu", label: "Actions", ...options });
  return { handle, items };
}

afterEach(() => {
  delete globalThis[KIT_KEY];
});

describe("overlay: one overlay stack per document", () => {
  it("sends Escape to the topmost overlay only", () => {
    const { doc, overlay, anchor, key } = setup();
    const { handle: parent, items } = menuWithItems(overlay, anchor, ["One", "Two"], { kind: "dialog" });
    const child = overlay.floating(items[1], panel => panel.appendChild(doc.createElement("button")), { kind: "menu", label: "More" });
    assert.equal(overlaysIn(doc).length, 2);
    const first = key(doc.activeElement, "Escape");
    assert.equal(first.defaultPrevented, true);
    assert.equal(child.el.isConnected, false);
    assert.equal(parent.el.isConnected, true);
    key(doc.activeElement, "Escape");
    assert.equal(parent.el.isConnected, false);
    const after = key(doc.body, "Escape");
    assert.equal(after.defaultPrevented, false);
  });

  it("closes only the topmost overlay on an outside press", () => {
    const { doc, overlay, anchor, press } = setup();
    const { handle: parent, items } = menuWithItems(overlay, anchor, ["One"], { kind: "dialog" });
    const child = overlay.floating(items[0], () => {}, { kind: "menu" });
    press(doc.body);
    assert.equal(child.el.isConnected, false);
    assert.equal(parent.el.isConnected, true);
    press(doc.body);
    assert.equal(parent.el.isConnected, false);
  });

  it("never dismisses a parent on a press inside its child, and closes the child on a press inside the parent", () => {
    const { doc, overlay, anchor, press } = setup();
    const { handle: parent, items } = menuWithItems(overlay, anchor, ["Due date", "Other"], { kind: "dialog" });
    const child = overlay.floating(items[0], panel => panel.appendChild(doc.createElement("input")), { kind: "dialog", label: "Date" });
    press(child.el.firstChild);
    assert.equal(child.el.isConnected, true);
    assert.equal(parent.el.isConnected, true);
    press(items[1]);
    assert.equal(child.el.isConnected, false);
    assert.equal(parent.el.isConnected, true);
  });

  it("treats a press on the anchor as inside, so the anchor's own click can toggle", () => {
    const { overlay, anchor, press } = setup();
    const first = overlay.floating(anchor, () => {}, { kind: "menu" });
    press(anchor);
    assert.equal(first.el.isConnected, true);
    const again = overlay.floating(anchor, () => {}, { kind: "menu" });
    assert.equal(again, first);
    assert.equal(first.el.isConnected, false);
    assert.equal(anchor.getAttribute("aria-expanded"), "false");
  });

  it("replaces an unrelated open overlay and keeps the ancestors of a nested one", () => {
    const environment = setup();
    const { doc, overlay, anchor } = environment;
    const other = environment.element("button", { text: "Other" });
    const { handle: first, items } = menuWithItems(overlay, anchor, ["A", "B"], { kind: "dialog" });
    const nested = overlay.floating(items[0], () => {}, { kind: "menu" });
    const sibling = overlay.floating(items[1], () => {}, { kind: "menu" });
    assert.equal(nested.el.isConnected, false);
    assert.equal(sibling.el.isConnected, true);
    assert.equal(first.el.isConnected, true);
    const unrelated = overlay.floating(other, () => {}, { kind: "dialog" });
    assert.equal(first.el.isConnected, false);
    assert.equal(sibling.el.isConnected, false);
    assert.deepEqual(overlaysIn(doc), [unrelated.el]);
  });

  it("keeps an overlay that ignores outside presses when another one opens", () => {
    const environment = setup();
    const { overlay, anchor, press } = environment;
    const sticky = overlay.floating(anchor, () => {}, { kind: "dialog", dismiss: { outside: false } });
    const other = environment.element("button");
    const menu = overlay.floating(other, () => {}, { kind: "menu" });
    assert.equal(sticky.el.isConnected, true);
    press(environment.doc.body);
    assert.equal(menu.el.isConnected, false);
    assert.equal(sticky.el.isConnected, true);
    press(environment.doc.body);
    assert.equal(sticky.el.isConnected, true);
  });

  it("asks a dismiss.outside function about each outside press and closes only when it answers true", () => {
    const { doc, overlay, anchor, press } = setup();
    const asked = [];
    let answer = false;
    const handle = overlay.floating(anchor, panel => panel.appendChild(doc.createElement("input")), {
      kind: "dialog",
      dismiss: { outside: event => { asked.push(event.target); return answer; } },
    });
    press(handle.el.firstChild);
    press(anchor);
    assert.deepEqual(asked, []);
    press(doc.body);
    assert.deepEqual(asked, [doc.body]);
    assert.equal(handle.el.isConnected, true);
    answer = "yes";
    press(doc.body);
    assert.equal(handle.el.isConnected, true);
    answer = true;
    press(doc.body);
    assert.equal(handle.el.isConnected, false);
  });

  it("keeps an overlay whose dismiss.outside is a function open when an unrelated overlay opens", () => {
    const environment = setup();
    const { overlay, anchor } = environment;
    const guarded = overlay.floating(anchor, () => {}, { kind: "dialog", dismiss: { outside: () => true } });
    const menu = overlay.floating(environment.element("button"), () => {}, { kind: "menu" });
    assert.equal(guarded.el.isConnected, true);
    assert.equal(menu.el.isConnected, true);
  });

  it("closes a parent's children with it", () => {
    const { overlay, anchor } = setup();
    const { handle: parent, items } = menuWithItems(overlay, anchor, ["A"], { kind: "dialog" });
    const reasons = [];
    const child = overlay.floating(items[0], () => {}, { kind: "menu", onClose: reason => reasons.push(reason) });
    parent.close();
    assert.equal(child.el.isConnected, false);
    assert.deepEqual(reasons, ["parent"]);
  });

  it("moves focus in where the kind traps it, cycles it with Tab and returns it to the anchor on close", () => {
    const { doc, overlay, anchor, key } = setup();
    anchor.focus();
    const { handle, items } = menuWithItems(overlay, anchor, ["One", "Two", "Three"], { kind: "dialog" });
    assert.equal(doc.activeElement, items[0]);
    items[2].focus();
    const forward = key(items[2], "Tab");
    assert.equal(forward.defaultPrevented, true);
    assert.equal(doc.activeElement, items[0]);
    const backward = key(items[0], "Tab", { shiftKey: true });
    assert.equal(backward.defaultPrevented, true);
    assert.equal(doc.activeElement, items[2]);
    items[1].focus();
    const inside = key(items[1], "Tab");
    assert.equal(inside.defaultPrevented, false);
    key(doc.activeElement, "Escape");
    assert.equal(handle.el.isConnected, false);
    assert.equal(doc.activeElement, anchor);
  });

  it("focuses the overlay itself when it holds nothing focusable, and keeps Tab there", () => {
    const { doc, overlay, anchor, key } = setup();
    const handle = overlay.floating(anchor, panel => { panel.textContent = "Nothing to press"; }, { kind: "dialog", label: "Info" });
    assert.equal(doc.activeElement, handle.el);
    assert.equal(key(handle.el, "Tab").defaultPrevented, true);
    assert.equal(doc.activeElement, handle.el);
  });

  it("does not pull focus back to the anchor after an outside press", () => {
    const environment = setup();
    const { doc, overlay, anchor, press } = environment;
    const field = environment.element("input");
    menuWithItems(overlay, anchor, ["One"], { kind: "dialog" });
    press(field);
    field.focus();
    assert.equal(doc.activeElement, field);
  });

  it("moves through a menu with the arrow keys, Home and End", () => {
    const { doc, overlay, anchor, key } = setup();
    const { items } = menuWithItems(overlay, anchor, ["One", "Two", "Three"]);
    assert.equal(doc.activeElement, items[0]);
    key(items[0], "ArrowDown");
    assert.equal(doc.activeElement, items[1]);
    key(items[1], "End");
    assert.equal(doc.activeElement, items[2]);
    key(items[2], "ArrowDown");
    assert.equal(doc.activeElement, items[0]);
    key(items[0], "ArrowUp");
    assert.equal(doc.activeElement, items[2]);
    key(items[2], "Home");
    assert.equal(doc.activeElement, items[0]);
  });

  it("lets a tooltip take no focus and describe its anchor while it is open", () => {
    const { doc, overlay, anchor, key, press } = setup();
    anchor.setAttribute("aria-describedby", "hint");
    anchor.focus();
    const tip = overlay.floating(anchor, panel => { panel.textContent = "Opens the menu"; }, { kind: "tooltip" });
    assert.equal(tip.el.getAttribute("role"), "tooltip");
    assert.equal(doc.activeElement, anchor);
    assert.equal(anchor.getAttribute("aria-describedby"), `hint ${tip.el.id}`);
    assert.equal(anchor.hasAttribute("aria-expanded"), false);
    key(anchor, "Escape");
    assert.equal(tip.el.isConnected, false);
    assert.equal(anchor.getAttribute("aria-describedby"), "hint");
    const again = overlay.floating(anchor, () => {}, { kind: "tooltip" });
    press(doc.body);
    assert.equal(again.el.isConnected, false);
    assert.equal(anchor.getAttribute("aria-describedby"), "hint");
  });

  it("keeps a popover open when a tooltip opens elsewhere, and closes tooltips when a popover opens", () => {
    const environment = setup();
    const { overlay, anchor } = environment;
    const popover = overlay.floating(anchor, () => {}, { kind: "dialog" });
    const help = environment.element("button");
    const tip = overlay.floating(help, () => {}, { kind: "tooltip" });
    assert.equal(popover.el.isConnected, true);
    const menuAnchor = environment.element("button");
    overlay.floating(menuAnchor, () => {}, { kind: "menu" });
    assert.equal(tip.el.isConnected, false);
  });

  it("sets each kind's role, names it and marks the anchor expanded while open", () => {
    const { overlay, anchor } = setup();
    for (const kind of ["menu", "listbox", "dialog"]) {
      const handle = overlay.floating(anchor, () => {}, { kind, label: `A ${kind}`, trapFocus: false });
      assert.equal(handle.el.getAttribute("role"), kind);
      assert.equal(handle.el.getAttribute("aria-label"), `A ${kind}`);
      assert.equal(anchor.getAttribute("aria-expanded"), "true");
      assert.equal(anchor.getAttribute("aria-controls"), handle.el.id);
      handle.close();
      assert.equal(anchor.getAttribute("aria-expanded"), "false");
      assert.equal(anchor.hasAttribute("aria-controls"), false);
    }
    assert.throws(() => overlay.floating(anchor, () => {}, { kind: "sheet" }), RangeError);
  });

  it("closes when its anchor leaves the document, watched by a ResizeObserver without a MutationObserver or a timer", () => {
    const environment = setup();
    const { overlay, anchor, counters } = environment;
    const reasons = [];
    const handle = overlay.floating(anchor, () => {}, { kind: "menu", onClose: reason => reasons.push(reason) });
    assert.equal(counters.observers, 1);
    assert.ok(environment.liveObservers()[0].targets.has(anchor));
    anchor.remove();
    environment.fireResize();
    assert.equal(handle.el.isConnected, false);
    assert.deepEqual(reasons, ["anchor"]);
    assert.equal(counters.mutationObservers, 0);
    assert.equal(counters.timers, 0);
    assert.equal(counters.intervals, 0);
    assert.equal(counters.observers, 0);
  });

  it("an overlay that refuses Escape consumes it, so nothing behind it closes", () => {
    const { doc, overlay, anchor, key } = setup();
    const { handle: parent, items } = menuWithItems(overlay, anchor, ["One"], { kind: "dialog" });
    const child = overlay.floating(items[0], panel => panel.appendChild(doc.createElement("button")), { kind: "dialog", label: "Busy", dismiss: { escape: false } });
    const escape = key(doc.activeElement, "Escape");
    assert.equal(escape.defaultPrevented, true);
    assert.equal(child.el.isConnected, true);
    assert.equal(parent.el.isConnected, true);
    child.close();
    key(doc.activeElement, "Escape");
    assert.equal(parent.el.isConnected, false);
  });

  it("a listbox traps focus unless its caller passes trapFocus: false", () => {
    const { doc, overlay, anchor, key } = setup();
    anchor.focus();
    const options = panel => {
      for (const label of ["One", "Two"]) {
        const option = doc.createElement("button");
        option.textContent = label;
        panel.appendChild(option);
      }
    };
    const trapped = overlay.floating(anchor, options, { kind: "listbox", label: "Pick" });
    const [first, second] = trapped.el.querySelectorAll("button");
    assert.equal(doc.activeElement, first);
    second.focus();
    assert.equal(key(second, "Tab").defaultPrevented, true);
    assert.equal(doc.activeElement, first);
    trapped.close();
    anchor.focus();
    const free = overlay.floating(anchor, options, { kind: "listbox", label: "Pick", trapFocus: false });
    assert.equal(doc.activeElement, anchor);
    const last = free.el.querySelectorAll("button").at(-1);
    last.focus();
    assert.equal(key(last, "Tab").defaultPrevented, false);
    free.close();
  });

  it("turns each way of closing off through dismiss", () => {
    const environment = setup();
    const { doc, overlay, anchor, key, press } = environment;
    const handle = overlay.floating(anchor, () => {}, { kind: "dialog", dismiss: { escape: false, outside: false, anchorGone: false } });
    const escape = key(doc.activeElement, "Escape");
    assert.equal(escape.defaultPrevented, true);
    press(doc.body);
    anchor.remove();
    environment.fireResize();
    assert.equal(handle.el.isConnected, true);
    handle.close();
    assert.equal(handle.el.isConnected, false);
  });

  it("ignores Escape while text is being composed", () => {
    const { doc, overlay, anchor, key } = setup();
    const handle = overlay.floating(anchor, panel => panel.appendChild(doc.createElement("input")), { kind: "dialog" });
    key(doc.activeElement, "Escape", { isComposing: true });
    key(doc.activeElement, "Escape", { keyCode: 229 });
    assert.equal(handle.el.isConnected, true);
  });

  it("takes Escape through a keymap scope pushed for each open overlay inside Obsidian", () => {
    const app = keymapApp();
    const { doc, overlay, anchor } = setup({ app });
    const { handle: parent, items } = menuWithItems(overlay, anchor, ["One"], { kind: "dialog" });
    const child = overlay.floating(items[0], () => {}, { kind: "menu" });
    assert.equal(app.scopes.length, 2);
    const escape = app.scopes.at(-1).handlers.find(entry => entry.key === "Escape");
    assert.equal(app.scopes.at(-1).parent, app.scope);
    assert.equal(escape.handler({ isComposing: true }), true);
    assert.equal(child.el.isConnected, true);
    assert.equal(escape.handler({ isComposing: false }), false);
    assert.equal(child.el.isConnected, false);
    assert.equal(app.scopes.length, 1);
    parent.close();
    assert.equal(app.scopes.length, 0);
    assert.equal(doc.querySelectorAll(".orbit-ui-overlay").length, 0);
  });

  it("registers its caller's keys on its keymap scope beside Escape, and they leave with the scope", () => {
    const app = keymapApp();
    const { overlay, anchor, element } = setup({ app });
    const runs = [];
    const handle = overlay.floating(anchor, () => {}, { kind: "dialog", keys: [{ modifiers: ["Mod"], key: "Enter", run: event => { runs.push(event.key); return false; } }] });
    const scope = app.scopes.at(-1);
    const submit = scope.handlers.find(entry => entry.key === "Enter");
    assert.deepEqual(submit.modifiers, ["Mod"]);
    assert.ok(scope.handlers.some(entry => entry.key === "Escape"));
    assert.equal(submit.handler({ key: "Enter" }), false);
    assert.deepEqual(runs, ["Enter"]);
    assert.equal(handle.el.isConnected, true);
    handle.close();
    assert.equal(app.scopes.length, 0);
    assert.throws(() => overlay.floating(element("button"), () => {}, { keys: [{ key: "Enter" }] }), TypeError);
  });

  it("joins the dialog container that holds its anchor", () => {
    const environment = setup();
    const container = environment.element("div", { className: "modal-container" });
    const field = environment.element("button", { parent: container });
    const handle = environment.overlay.floating(field, () => {}, { kind: "menu" });
    assert.equal(handle.el.parentNode, container);
  });

  it("places itself below the anchor, flips above when the room is there, and stays inside the window", () => {
    const { overlayPosition, OVERLAY_OFFSET_PX, OVERLAY_VIEWPORT_MARGIN_PX } = loadOverlay();
    assert.equal(OVERLAY_OFFSET_PX, 8);
    assert.equal(OVERLAY_VIEWPORT_MARGIN_PX, 8);
    const box = { left: 100, top: 100, right: 180, bottom: 128, width: 80, height: 28 };
    const viewport = { viewportWidth: 1000, viewportHeight: 700 };
    assert.deepEqual(overlayPosition({ box, width: 200, height: 100, ...viewport }), { left: 100, top: 136, side: "bottom" });
    assert.deepEqual(overlayPosition({ box, width: 200, height: 100, ...viewport, placement: "bottom-end" }), { left: 8, top: 136, side: "bottom" });
    const low = { left: 900, top: 600, right: 980, bottom: 628, width: 80, height: 28 };
    assert.deepEqual(overlayPosition({ box: low, width: 200, height: 100, ...viewport }), { left: 792, top: 492, side: "top" });
    assert.deepEqual(overlayPosition({ box, width: 200, height: 60, ...viewport, placement: "top-start" }), { left: 100, top: 32, side: "top" });
    assert.deepEqual(overlayPosition({ box, width: 200, height: 100, ...viewport, placement: "top-center" }), { left: 40, top: 136, side: "bottom" });
  });

  it("positions the element from the anchor at once and follows scrolls and resizes in the next frame", () => {
    const environment = setup();
    const { doc, win, overlay, anchor } = environment;
    const handle = overlay.floating(anchor, () => {}, { kind: "menu" });
    handle.el.size = { width: 200, height: 100 };
    handle.update();
    assert.equal(handle.el.style.left, "100px");
    assert.equal(handle.el.style.top, "136px");
    anchor.rect = { left: 300, top: 200, width: 80, height: 28 };
    environment.event(doc.body, "scroll");
    assert.equal(handle.el.style.left, "100px");
    environment.flushFrames();
    assert.equal(handle.el.style.left, "300px");
    assert.equal(handle.el.style.top, "236px");
    anchor.rect = { left: 40, top: 40, width: 80, height: 28 };
    win.invoke({ type: "resize" }, false);
    environment.flushFrames();
    assert.equal(handle.el.style.left, "40px");
    assert.equal(handle.el.getAttribute("data-side"), "bottom");
  });

  it("measures the anchor once per frame however many scroll events arrive, and reads before it writes", () => {
    const environment = setup();
    const { doc, overlay, anchor } = environment;
    const log = [];
    const handle = overlay.floating(anchor, () => {}, { kind: "menu" });
    const rect = anchor.getBoundingClientRect.bind(anchor);
    anchor.getBoundingClientRect = () => { log.push("read"); return rect(); };
    const style = handle.el.style;
    handle.el.style = new Proxy(style, { set(target, name, value) { if (name === "left") log.push("write"); target[name] = value; return true; } });
    for (let index = 0; index < 25; index++) environment.event(doc.body, "scroll");
    assert.deepEqual(log, []);
    environment.flushFrames();
    assert.deepEqual(log, ["read", "write"]);
  });

  it("does not move an overlay for a scroll inside itself, and moves a child whose anchor scrolled with its parent", () => {
    const environment = setup();
    const { overlay, anchor } = environment;
    const { handle: parent, items } = menuWithItems(overlay, anchor, ["One"], { kind: "dialog" });
    const child = overlay.floating(items[0], () => {}, { kind: "menu" });
    let parentReads = 0, childReads = 0;
    const parentRect = anchor.getBoundingClientRect.bind(anchor), childRect = items[0].getBoundingClientRect.bind(items[0]);
    anchor.getBoundingClientRect = () => { parentReads++; return parentRect(); };
    items[0].getBoundingClientRect = () => { childReads++; return childRect(); };
    environment.event(parent.el, "scroll");
    environment.flushFrames();
    assert.equal(parentReads, 0);
    assert.equal(childReads, 1);
    child.close();
    parent.close();
  });

  it("cancels a pending placement when the last overlay closes, leaving no frame or timer behind", () => {
    const environment = setup();
    const { doc, overlay, anchor, counters } = environment;
    const handle = overlay.floating(anchor, () => {}, { kind: "menu" });
    environment.event(doc.body, "scroll");
    assert.ok(counters.frames > 0);
    handle.close();
    assert.equal(counters.frames, 0);
    assert.equal(counters.timers, 0);
  });

  it("follows a reference that is a point rather than an element, without observing it", () => {
    const environment = setup();
    const { overlay, anchor } = environment;
    const point = { left: 400, top: 300 };
    const reference = { getBoundingClientRect: () => ({ left: point.left, top: point.top, right: point.left, bottom: point.top, width: 0, height: 0 }) };
    const handle = overlay.floating(anchor, () => {}, { kind: "tooltip", reference, offset: 12 });
    handle.el.size = { width: 100, height: 40 };
    handle.update();
    assert.equal(handle.el.style.left, "400px");
    assert.equal(handle.el.style.top, "312px");
    assert.deepEqual([...environment.liveObservers()[0].targets], [anchor, handle.el]);
    point.left = 500;
    handle.update();
    assert.equal(handle.el.style.left, "500px");
    handle.close();
  });

  it("takes its own size from the ResizeObserver, so following a moving reference reads no layout of the overlay", () => {
    const environment = setup();
    const { overlay, anchor } = environment;
    const point = { left: 400, top: 300 };
    const reference = { getBoundingClientRect: () => ({ left: point.left, top: point.top, right: point.left, bottom: point.top, width: 0, height: 0 }) };
    const handle = overlay.floating(anchor, () => {}, { kind: "tooltip", reference });
    const [observer] = environment.liveObservers();
    observer.callback([{ target: handle.el, borderBoxSize: [{ inlineSize: 150, blockSize: 30 }] }], observer);
    let sizeReads = 0;
    Object.defineProperty(handle.el, "offsetWidth", { get() { sizeReads++; return 150; } });
    Object.defineProperty(handle.el, "offsetHeight", { get() { sizeReads++; return 30; } });
    for (let index = 0; index < 10; index++) { point.left += 10; handle.update(); }
    assert.equal(sizeReads, 0);
    assert.equal(handle.el.style.left, "500px");
    handle.close();
  });

  it("is at least as wide as its anchor within the bounds the caller gives", () => {
    const environment = setup();
    const { overlay, anchor } = environment;
    anchor.rect = { left: 100, top: 100, width: 260, height: 28 };
    const handle = overlay.floating(anchor, () => {}, { kind: "listbox", trapFocus: false, anchorWidth: { min: 200, max: 360 } });
    assert.equal(handle.el.style.minWidth, "260px");
    anchor.rect = { left: 100, top: 100, width: 90, height: 28 };
    handle.update();
    assert.equal(handle.el.style.minWidth, "200px");
    anchor.rect = { left: 100, top: 100, width: 600, height: 28 };
    handle.update();
    assert.equal(handle.el.style.minWidth, "360px");
    handle.close();
  });

  it("counts a press on its element reference as inside, and returns focus to the reference when the anchor is not drawn", () => {
    const environment = setup();
    const { doc, overlay, anchor, press } = environment;
    const more = environment.element("button", { text: "More" });
    anchor.focus();
    const handle = overlay.floating(anchor, panel => panel.appendChild(doc.createElement("button")), { kind: "dialog", reference: () => more });
    press(more);
    assert.equal(handle.el.isConnected, true);
    anchor.rendered = false;
    handle.close();
    assert.equal(doc.activeElement, more);
  });

  it("counts a press on its anchor beside the reference it stands at as outside, and all of the anchor as inside where the reference is a point", () => {
    const environment = setup();
    const { doc, overlay, press } = environment;
    const card = environment.element("div"), control = card.appendChild(doc.createElement("button")), title = card.appendChild(doc.createElement("span"));
    const open = reference => overlay.floating(card, () => {}, { kind: "dialog", reference });
    const point = open({ getBoundingClientRect: () => ({ left: 10, right: 10, top: 10, bottom: 10, width: 0, height: 0 }) });
    press(title);
    assert.equal(point.el.isConnected, true);
    point.close();
    const handle = open(() => card.querySelector("button"));
    press(control);
    assert.equal(handle.el.isConnected, true);
    press(title);
    assert.equal(handle.el.isConnected, false);
  });

  it("ignores Escape while its own text field composes, through the keymap scope as well", () => {
    const app = keymapApp();
    const environment = setup({ app });
    const { doc, overlay, anchor, key } = environment;
    let input;
    const handle = overlay.floating(anchor, panel => { input = panel.appendChild(doc.createElement("input")); }, { kind: "dialog" });
    environment.event(input, "compositionstart");
    const escape = app.scopes.at(-1).handlers.find(entry => entry.key === "Escape");
    assert.equal(escape.handler({ isComposing: false }), true);
    key(input, "Escape");
    assert.equal(handle.el.isConnected, true);
    environment.event(input, "compositionend");
    assert.equal(escape.handler({ isComposing: false }), false);
    assert.equal(handle.el.isConnected, false);
  });

  it("asks for the overlay layer at first use, which inserts the first layers together: tokens, base, loading, overlay and controls", () => {
    const { doc, overlay, anchor } = setup();
    overlay.floating(anchor, () => {}, { kind: "menu" });
    assert.deepEqual(doc.head.children.map(node => node.getAttribute("data-orbit-kit")), ["tokens", "base", "loading", "overlay", "controls"]);
  });

  it("shares one stack and one set of document listeners between two bundles", () => {
    const environment = setup();
    const { doc, overlay, anchor, key } = environment;
    const other = loadOverlay();
    const { handle: parent, items } = menuWithItems(overlay, anchor, ["One"], { kind: "dialog" });
    const listeners = environment.listenerCount(doc);
    const child = other.floating(items[0], () => {}, { kind: "menu" });
    assert.equal(environment.listenerCount(doc), listeners);
    key(doc.activeElement, "Escape");
    assert.equal(child.el.isConnected, false);
    assert.equal(parent.el.isConnected, true);
    parent.close();
    assert.equal(environment.listenerCount(doc), 0);
  });

  it("keeps listeners only while an overlay is open and leaves nothing behind after the last one closes", () => {
    const environment = setup({ app: keymapApp() });
    const { doc, win, overlay, anchor, counters } = environment;
    assert.equal(counters.listeners, 0);
    const { handle, items } = menuWithItems(overlay, anchor, ["One"], { kind: "dialog" });
    overlay.floating(items[0], () => {}, { kind: "menu" });
    assert.ok(environment.listenerCount(doc) > 0);
    assert.ok(environment.listenerCount(win) > 0);
    handle.close();
    assert.deepEqual(counters, { listeners: 0, timers: 0, frames: 0, observers: 0, mutationObservers: 0, intervals: 0 });
    assert.equal(win.app.scopes.length, 0);
  });

  it("returns a closed handle when the anchor is not in the document", () => {
    const { doc, overlay } = setup();
    const loose = doc.createElement("button");
    const reasons = [];
    let built = false;
    const handle = overlay.floating(loose, () => { built = true; }, { onClose: reason => reasons.push(reason) });
    assert.equal(built, false);
    assert.equal(handle.el.isConnected, false);
    assert.deepEqual(reasons, ["anchor"]);
  });

  it("stops opening when build closes it, and leaves the anchor as it was", () => {
    const { doc, overlay, anchor, counters } = setup();
    const handle = overlay.floating(anchor, (_panel, close) => close("empty"), { kind: "menu" });
    assert.equal(handle.el.isConnected, false);
    assert.equal(overlaysIn(doc).length, 0);
    assert.equal(counters.listeners, 0);
    assert.equal(anchor.hasAttribute("aria-expanded"), false);
  });

  it("keeps Home and End for the caret inside a text field of a menu", () => {
    const { doc, overlay, anchor, key } = setup();
    let field;
    overlay.floating(anchor, panel => {
      field = doc.createElement("input");
      panel.appendChild(field);
      for (const label of ["One", "Two"]) panel.appendChild(doc.createElement("button")).textContent = label;
    }, { kind: "menu" });
    assert.equal(doc.activeElement, field);
    assert.equal(key(field, "End").defaultPrevented, false);
    assert.equal(doc.activeElement, field);
    key(field, "ArrowDown");
    assert.equal(doc.activeElement.textContent, "One");
  });
});

describe("overlay: owners", () => {
  it("closeOverlays(plugin) closes what the plugin opened as owner and what its bundle opened without one, and leaves another bundle's overlays open", async () => {
    const environment = setup();
    const { doc, overlay, anchor } = environment;
    const other = loadOverlay();
    const plugin = { id: "orbit-board" };
    const second = environment.element("button", { text: "Second" });
    const third = environment.element("button", { text: "Third" });
    const owned = overlay.floating(anchor, () => {}, { kind: "dialog", owner: plugin, dismiss: { outside: false } });
    const unowned = overlay.floating(second, () => {}, { kind: "dialog", dismiss: { outside: false } });
    const foreign = other.floating(third, () => {}, { kind: "dialog", dismiss: { outside: false } });
    const note = overlay.toast(doc, { text: "Saved", owner: plugin, timeoutMs: 0 });
    const answer = overlay.confirm(environment.element("button", { text: "Delete" }), { title: "Delete?", owner: plugin });
    assert.equal(overlay.closeOverlays(plugin), 4);
    assert.equal(owned.el.isConnected, false);
    assert.equal(unowned.el.isConnected, false);
    assert.equal(note.el.isConnected, false);
    assert.equal(foreign.el.isConnected, true);
    assert.equal(await answer, false);
    foreign.close();
    assert.equal(environment.listenerCount(doc), 0);
    assert.equal(environment.listenerCount(environment.win), 0);
  });

  it("closeOverlays returns no focus to the anchor of a plugin that is unloading", () => {
    const { doc, overlay, anchor } = setup();
    anchor.focus();
    overlay.floating(anchor, panel => panel.appendChild(doc.createElement("button")), { kind: "dialog" });
    assert.notEqual(doc.activeElement, anchor);
    overlay.closeOverlays({ id: "plugin" });
    assert.notEqual(doc.activeElement, anchor);
  });

  it("closeOverlays reaches every document the bundle opened overlays in, a pop-out window included", () => {
    const overlay = loadOverlay();
    const main = createEnvironment();
    const popout = createEnvironment();
    const first = main.element("button", { text: "Main" });
    const second = popout.element("button", { text: "Pop-out" });
    const inMain = overlay.floating(first, () => {}, { kind: "menu" });
    const inPopout = overlay.floating(second, () => {}, { kind: "menu" });
    assert.equal(overlay.closeOverlays(), 2);
    assert.equal(inMain.el.isConnected, false);
    assert.equal(inPopout.el.isConnected, false);
    assert.equal(main.counters.listeners, 0);
    assert.equal(popout.counters.listeners, 0);
  });
});

describe("overlay: confirm", () => {
  it("resolves true on Confirm and false on Cancel, Escape, an outside press or a lost anchor", async () => {
    const environment = setup();
    const { doc, overlay, anchor, key, press } = environment;
    const answers = [];
    const confirmFirst = overlay.confirm(anchor, { title: "Post to GitHub?", text: "As @someone" });
    doc.querySelector("[data-action=\"confirm\"]").click();
    answers.push(await confirmFirst);
    const cancelled = overlay.confirm(anchor, { title: "Post?" });
    doc.querySelector("[data-action=\"cancel\"]").click();
    answers.push(await cancelled);
    const escaped = overlay.confirm(anchor, { title: "Post?" });
    key(doc.activeElement, "Escape");
    answers.push(await escaped);
    const pressed = overlay.confirm(anchor, { title: "Post?" });
    press(doc.body);
    answers.push(await pressed);
    const lost = overlay.confirm(anchor, { title: "Post?" });
    anchor.remove();
    environment.fireResize();
    answers.push(await lost);
    assert.deepEqual(answers, [true, false, false, false, false]);
    assert.equal(overlaysIn(doc).length, 0);
  });

  it("is an alert dialog named by its title and described by its text, with stable action hooks", () => {
    const { doc, overlay, anchor } = setup();
    overlay.confirm(anchor, { title: "Delete the rule?", text: "It cannot be restored.", confirmLabel: "Delete", tone: "danger" });
    const panel = overlaysIn(doc)[0];
    assert.equal(panel.getAttribute("role"), "alertdialog");
    assert.equal(panel.hasAttribute("aria-label"), false);
    assert.equal(doc.getElementById(panel.getAttribute("aria-labelledby")).textContent, "Delete the rule?");
    assert.equal(doc.getElementById(panel.getAttribute("aria-describedby")).textContent, "It cannot be restored.");
    const accept = panel.querySelector("[data-action=\"confirm\"]");
    assert.equal(accept.textContent, "Delete");
    assert.ok(accept.classList.contains("mod-danger"));
    assert.equal(doc.activeElement, panel.querySelector("[data-action=\"cancel\"]"));
  });

  it("focuses Confirm first unless the action is dangerous", () => {
    const { doc, overlay, anchor } = setup();
    overlay.confirm(anchor, { title: "Approve?" });
    assert.equal(doc.activeElement.getAttribute("data-action"), "confirm");
  });

  it("answers false at once for an anchor outside the document", async () => {
    const { doc, overlay } = setup();
    assert.equal(await overlay.confirm(doc.createElement("button"), { title: "Post?" }), false);
  });

  it("shows its words from the Chinese catalog", async () => {
    const environment = createEnvironment();
    const i18n = loadOrbitModule("runtime/i18n.js");
    const catalog = loadOrbitModule("locales/shared/overlay.js");
    i18n.configureI18n({ language: "zh-CN", catalogs: [catalog] });
    const overlay = loadOverlay({ modules: { "../runtime/i18n": i18n } });
    const anchor = environment.element("button");
    overlay.confirm(anchor, { title: "Post?" });
    const labels = environment.doc.querySelectorAll(".orbit-ui-btn").map(node => node.textContent);
    assert.deepEqual(labels, ["取消", "确认"]);
    overlay.toast(environment.doc, { text: "Saved", timeoutMs: 0 });
    environment.flushFrames();
    assert.equal(environment.doc.querySelector("[data-action=\"dismiss\"]").getAttribute("aria-label"), "关闭提示");
    assert.deepEqual(Object.keys(catalog).sort(), ["Cancel", "Close", "Confirm", "Dismiss"]);
  });

  it("Dismiss closes a notice or toast (关闭提示), and a floating panel's close control says Close (关闭), as every other catalog does", () => {
    const catalog = loadOrbitModule("locales/shared/overlay.js");
    assert.equal(catalog.Dismiss, "关闭提示");
    assert.equal(catalog.Close, "关闭");
    const others = [
      ["locales/shared/common.js", "Close"],
      ["locales/shared/controls.js", "Dismiss"],
      ["locales/collab/board-panels.js", "Dismiss"],
    ];
    for (const [file, key] of others) assert.equal(loadOrbitModule(file)[key], catalog[key], file);
    const personal = loadOrbitModule("locales/personal/common.js");
    const personalDismiss = Object.values(personal).find(table => table && typeof table === "object" && "Dismiss" in table)?.Dismiss ?? personal.Dismiss;
    assert.equal(personalDismiss, catalog.Dismiss);
  });
});

describe("overlay: toast", () => {
  it("keeps one polite live region per document and enters the first toast after the region exists", () => {
    const environment = setup();
    const { doc, overlay } = environment;
    const first = overlay.toast(doc, { text: "Link copied" });
    const region = doc.querySelector(".orbit-ui-toasts");
    assert.equal(region.getAttribute("aria-live"), "polite");
    assert.equal(first.el.isConnected, false);
    environment.flushFrames();
    assert.equal(first.el.parentNode, region);
    const second = overlay.toast(doc, { text: "Moved" });
    assert.equal(second.el.parentNode, region);
    assert.equal(doc.querySelectorAll(".orbit-ui-toasts").length, 1);
    const popout = createEnvironment();
    overlay.toast(popout.doc, { text: "Elsewhere" });
    assert.equal(popout.doc.querySelectorAll(".orbit-ui-toasts").length, 1);
  });

  it("dismisses itself after its timeout, and pauses while the pointer or focus is on it", () => {
    const environment = setup();
    const { doc, overlay } = environment;
    const handle = overlay.toast(doc, { text: "Saved", timeoutMs: 4000 });
    environment.flushFrames();
    environment.tick(3999);
    assert.equal(handle.el.isConnected, true);
    environment.event(handle.el, "pointerenter", { bubbles: false });
    environment.tick(10000);
    assert.equal(handle.el.isConnected, true);
    environment.event(handle.el, "pointerleave", { bubbles: false });
    environment.tick(4000);
    assert.ok(handle.el.classList.contains("is-leaving"));
    environment.tick(100);
    assert.equal(handle.el.isConnected, false);
    assert.equal(doc.querySelector(".orbit-ui-toasts"), null);
  });

  it("shows at most three toasts and lets the oldest go first", () => {
    const environment = setup();
    const { doc, overlay, TOAST_STACK_LIMIT } = { ...environment, ...environment.overlay };
    const handles = [];
    for (const text of ["one", "two", "three", "four"]) handles.push(overlay.toast(doc, { text }));
    environment.flushFrames();
    environment.tick(100);
    assert.equal(TOAST_STACK_LIMIT, 3);
    assert.equal(handles[0].el.isConnected, false);
    assert.deepEqual(doc.querySelectorAll(".orbit-ui-toast-text").map(node => node.textContent), ["two", "three", "four"]);
  });

  it("a fourth toast takes the place of one that would go by itself, never of one that stays until it is answered", () => {
    const environment = setup(), { doc, overlay } = environment, ended = [];
    const show = (text, timeoutMs) => overlay.toast(doc, { text, timeoutMs, onClose: reason => ended.push([text, reason]) });
    for (const [text, timeoutMs] of [["kept", 0], ["two", 4000], ["three", 4000], ["four", 4000]]) show(text, timeoutMs);
    environment.flushFrames();
    environment.tick(100);
    const shown = () => doc.querySelectorAll(".orbit-ui-toast-text").map(node => node.textContent);
    assert.deepEqual([shown(), ended], [["kept", "three", "four"], [["two", "limit"]]]);
    environment.tick(5000);
    assert.deepEqual([shown(), ended.slice(1)], [["kept"], [["three", "timeout"], ["four", "timeout"]]]);
  });

  it("runs its action once and closes", () => {
    const environment = setup();
    const { doc, overlay } = environment;
    let undone = 0;
    const handle = overlay.toast(doc, { text: "Decision archived", action: { label: "Undo", onClick: () => undone++ } });
    environment.flushFrames();
    const action = handle.el.querySelector("[data-action=\"toast-action\"]");
    action.click();
    action.click();
    assert.equal(undone, 1);
    assert.ok(handle.el.classList.contains("is-leaving"));
  });

  it("leaves no listener, timer, frame or region behind after the last toast", () => {
    const environment = setup();
    const { doc, overlay, counters } = environment;
    const handle = overlay.toast(doc, { text: "Saved", action: { label: "Undo", onClick() {} } });
    handle.close();
    assert.equal(doc.querySelector(".orbit-ui-toasts"), null);
    const shown = overlay.toast(doc, { text: "Saved" });
    environment.flushFrames();
    shown.el.querySelector("[data-action=\"dismiss\"]").click();
    environment.tick(100);
    assert.equal(doc.querySelector(".orbit-ui-toasts"), null);
    assert.equal(environment.connectedListenerCount(), 0);
    assert.deepEqual({ ...counters, listeners: 0 }, { listeners: 0, timers: 0, frames: 0, observers: 0, mutationObservers: 0, intervals: 0 });
  });

  it("leaves at once under reduced motion", () => {
    const environment = setup({ reducedMotion: true });
    const { doc, overlay, counters } = environment;
    const handle = overlay.toast(doc, { text: "Saved" });
    environment.flushFrames();
    handle.close();
    assert.equal(handle.el.isConnected, false);
    assert.equal(counters.timers, 0);
  });

  it("keeps a toast without a timeout until it is dismissed", async () => {
    const environment = setup();
    const { doc, overlay } = environment;
    const handle = overlay.toast(doc, { text: "Offline", timeoutMs: 0 });
    environment.flushFrames();
    environment.tick(60000);
    await idle();
    assert.equal(handle.el.isConnected, true);
    assert.equal(environment.counters.timers, 0);
  });
});

describe("overlay: its stylesheet", () => {
  const css = fs.readFileSync(path.join(ORBIT_CORE_ROOT, "styles/overlay.css"), "utf8");
  const rules = [...css.replace(/@media[^{]*\{|@starting-style\s*\{/g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));

  it("animates only opacity and transform, in the fast token, and not at all under reduced motion", () => {
    const transitions = rules.filter(rule => /transition\s*:/.test(rule.body) && !/transition\s*:\s*none/.test(rule.body));
    assert.ok(transitions.length > 0);
    for (const rule of transitions) {
      const value = /transition\s*:([^;]+)/.exec(rule.body)[1];
      for (const part of value.split(",")) {
        const [property, duration] = part.trim().split(/\s+/);
        assert.ok(["opacity", "transform"].includes(property), `${rule.selector}: ${property}`);
        assert.equal(duration, "var(--orbit-ui-fast)");
      }
    }
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.orbit-ui-overlay, \.orbit-ui-toast \{ transition: none; \}/);
    assert.doesNotMatch(css, /@keyframes|animation\s*:/);
  });

  it("lets the text of a notice wrap before its action loses a letter", () => {
    const flex = selector => /flex:\s*([^;]+)/.exec(rules.find(rule => rule.selector === selector)?.body || "")?.[1];
    assert.deepEqual([flex(".orbit-ui-toast-text"), flex(".orbit-ui-toast > button")], ["1 1 auto", "none"]);
  });

  it("draws every focus ring with the focus colour token", () => {
    const focus = rules.filter(rule => rule.selector.includes(":focus"));
    assert.ok(focus.length > 0);
    for (const rule of focus) assert.match(rule.body, /var\(--orbit-ui-focus-color\)/, rule.selector);
    assert.doesNotMatch(css, /outline\s*:\s*(none|0)\b/);
  });

  it("hides every element it lays out when hidden is set", () => {
    const hiddenRule = rules.find(rule => rule.selector.endsWith("[hidden]"));
    for (const rule of rules) {
      if (!/(^|;)\s*display\s*:/.test(rule.body) || rule.selector.endsWith("[hidden]")) continue;
      for (const className of rule.selector.match(/\.orbit-ui-[\w-]+/g) || []) assert.ok(hiddenRule.selector.includes(className), `${className} lacks a [hidden] rule`);
    }
  });

  it("sizes icons with a selector that out-specifies Obsidian's svg.svg-icon", () => {
    for (const rule of rules.filter(rule => /\bsvg\b/.test(rule.selector) && /(width|height)\s*:/.test(rule.body))) {
      assert.match(rule.selector, /^body /, rule.selector);
    }
  });

  it("carries no template placeholder and no remote asset", () => {
    assert.doesNotMatch(css, /\$\{|url\(/);
  });
});
