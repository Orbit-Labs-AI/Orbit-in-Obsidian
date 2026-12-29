import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { Hand } from "../../e2e/hand.ts";
import { pressMenuEntry } from "./helpers/menu-entry.ts";

interface Rect { left: number; top: number; width: number; height: number }

class MockElement {
  readonly tag: string;
  readonly cls: string;
  text: string;
  rect: Rect;
  visible = true;
  parent: MockElement | null = null;
  readonly children: MockElement[] = [];
  onClick: (() => void) | null = null;
  scroll: (() => void) | null = null;

  constructor(init: { tag?: string; cls?: string; text?: string; rect: Rect; parent?: MockElement | null }) {
    this.tag = init.tag ?? "div";
    this.cls = init.cls ?? "";
    this.text = init.text ?? "";
    this.rect = { ...init.rect };
    this.parent = init.parent ?? null;
    if (this.parent) this.parent.children.push(this);
  }

  get innerText(): string { return this.text; }
  get textContent(): string { return this.text; }

  getClientRects(): readonly Rect[] { return this.visible ? [this.rect] : []; }
  getBoundingClientRect(): Rect { return { ...this.rect }; }
  scrollIntoView(): void { this.scroll?.(); }
  contains(other: unknown): boolean {
    let at = other instanceof MockElement ? other : null;
    while (at) { if (at === this) return true; at = at.parent; }
    return false;
  }
  closest(selector: string): MockElement | null {
    if (selector.startsWith(":disabled")) return null;
    let at: MockElement | null = this;
    while (at) {
      if (selector.includes(".menu") && at.cls === "menu") return at;
      at = at.parent;
    }
    return null;
  }
  getAttribute(): string | null { return null; }
  querySelector(): null { return null; }
}

interface Fixture {
  readonly hand: Hand;
  readonly menu: MockElement;
  readonly item: MockElement;
  readonly counts: { pressedCount: number; otherPressed: number };
}

function folderMenuDom(options: { exportTop: number; extraButton?: boolean }): Fixture {
  const counts = { pressedCount: 0, otherPressed: 0 };
  const doc = new MockElement({ tag: "body", rect: { left: 0, top: 0, width: 1024, height: 800 } });
  const menuBox: Rect = { left: 50, top: 400, width: 240, height: 300 };
  const menu = new MockElement({ cls: "menu", rect: menuBox, parent: doc });

  let open = true;
  const items: MockElement[] = [];
  let scrollOffset = 0;
  const closeMenu = () => {
    if (!open) return;
    open = false;
    menu.visible = false;
    for (const one of items) one.visible = false;
  };

  for (let i = 0; i < 24; i += 1) {
    const label = i === 21 ? "Export…" : "Action " + i;
    const top = 405 + i * 28 - scrollOffset;
    const el = new MockElement({ cls: "menu-item", text: label, rect: { left: 50, top, width: 240, height: 28 }, parent: menu });
    el.scroll = () => {
      scrollOffset = Math.max(0, top - 560);
      for (const one of items) {
        const index = items.indexOf(one);
        one.rect = { ...one.rect, top: 405 + index * 28 - scrollOffset };
      }
    };
    el.onClick = label === "Export…" ? () => { counts.pressedCount += 1; closeMenu(); } : () => closeMenu();
    items.push(el);
  }
  const item = items[21]!;
  item.rect = { ...item.rect, top: options.exportTop };
  item.scroll = () => {
    item.rect = { ...item.rect, top: 650 };
    for (const other of items) if (other !== item) other.visible = false;
  };

  if (options.extraButton) {
    const button = new MockElement({ tag: "button", text: "Export…", rect: { left: 600, top: 40, width: 120, height: 32 }, parent: doc });
    button.onClick = () => { counts.otherPressed += 1; closeMenu(); };
  }

  const allElements = (): MockElement[] => {
    const list: MockElement[] = [];
    const visit = (el: MockElement) => { list.push(el); for (const child of el.children) visit(child); };
    visit(doc);
    return list;
  };

  const elementFromPoint = (x: number, y: number): MockElement => {
    if (open && x >= menuBox.left && x <= menuBox.left + menuBox.width && y >= menuBox.top && y <= menuBox.top + menuBox.height) {
      const hit = items.find(one => one.visible && y >= one.rect.top && y <= one.rect.top + one.rect.height);
      if (hit) return hit;
      return menu;
    }
    for (const el of [...allElements()].reverse()) {
      if (el !== doc && el !== menu && !items.includes(el) && el.visible && x >= el.rect.left && x <= el.rect.left + el.rect.width && y >= el.rect.top && y <= el.rect.top + el.rect.height) return el;
    }
    return doc;
  };

  const documentMock = {
    body: doc,
    querySelectorAll(selector: string) {
      const elements = allElements();
      if (selector === ".menu .menu-item") return open ? items.filter(one => one.visible) : [];
      if (selector.includes(".menu-item")) return elements.filter(one => one.cls === "menu-item" || one.tag === "button");
      return [];
    },
    elementFromPoint,
  };
  const sandbox = { document: documentMock, window: {}, Promise, Math, Boolean, JSON };

  const send = async (method: string, params: Record<string, unknown> = {}) => {
    if (method === "Runtime.evaluate") {
      try {
        const value = await vm.runInNewContext(String(params.expression), sandbox);
        return { result: { value } };
      } catch (error) {
        const err = error as Error;
        return { exceptionDetails: { text: err.message, exception: { description: err.stack ?? err.message } } };
      }
    }
    if (method === "Input.dispatchMouseEvent") {
      if (params.type === "mouseReleased") {
        const hit = elementFromPoint(Number(params.x), Number(params.y));
        if (params.button === "left") hit.onClick?.();
        else if (hit !== menu && !menu.contains(hit)) closeMenu();
      }
      return {};
    }
    return {};
  };

  return { hand: new Hand(send, undefined, 1500), menu, item, counts };
}

test("a folder menu entry below the visible scroll area is scrolled in and pressed rather than clicked past the menu", async () => {
  const fixture = folderMenuDom({ exportTop: 1021 });
  await pressMenuEntry(fixture.hand, "Export…");
  assert.equal(fixture.counts.otherPressed, 0);
  assert.equal(fixture.counts.pressedCount, 1);
});

test("pressing Export… chooses the entry of the open menu, not another button with the same words", async () => {
  const fixture = folderMenuDom({ exportTop: 650, extraButton: true });
  await pressMenuEntry(fixture.hand, "Export…");
  assert.equal(fixture.counts.otherPressed, 0);
  assert.equal(fixture.counts.pressedCount, 1);
});
