import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { renderEnv } from "./helpers/render-dom.mjs";

function tree() {
  const env = renderEnv();
  const doc = env.doc;
  const list = doc.body.appendChild(doc.createElement("ul"));
  list.className = "list";
  const items = ["one", "two"].map(text => {
    const item = list.appendChild(doc.createElement("li"));
    item.className = "item";
    const inner = item.appendChild(doc.createElement("ul"));
    inner.appendChild(doc.createElement("li")).className = "item mod-inner";
    const button = item.appendChild(doc.createElement("button"));
    button.textContent = text;
    return { item, button };
  });
  return { env, doc, list, items };
}

describe("the render fake DOM", () => {
  it("inserts a document fragment's children in order before the reference and leaves the fragment empty", () => {
    const { doc, list, items } = tree();
    const fragment = doc.createDocumentFragment();
    assert.equal(fragment.nodeType, 11);
    const added = ["a", "b"].map(text => {
      const node = fragment.appendChild(doc.createElement("li"));
      node.textContent = text;
      return node;
    });
    assert.equal(list.insertBefore(fragment, items[1].item), fragment);
    assert.deepEqual(list.children, [items[0].item, ...added, items[1].item]);
    assert.equal(fragment.childNodes.length, 0);
    assert.ok(added.every(node => node.parentNode === list && node.isConnected));
  });

  it("matches :scope as the element a query starts from, so :scope > reaches its own children only", () => {
    const { list } = tree();
    assert.equal(list.querySelectorAll(".item").length, 4);
    assert.equal(list.querySelectorAll(":scope > .item").length, 2);
    assert.equal(list.querySelector(":scope > .mod-inner"), null);
    assert.ok(list.matches(":scope"));
    assert.equal(list.children[0].closest(":scope"), list.children[0]);
  });

  it("matches :focus-within on the elements that hold the focused element, and not on the body's fallback focus", () => {
    const { doc, list, items } = tree();
    assert.equal(list.matches(":focus-within"), false);
    assert.equal(doc.body.matches(":focus-within"), false);
    items[1].button.focus();
    assert.equal(doc.activeElement, items[1].button);
    assert.ok(list.matches(":focus-within") && items[1].item.matches(":focus-within"));
    assert.equal(items[0].item.matches(":focus-within"), false);
    assert.deepEqual(list.querySelectorAll(".item:focus-within"), [items[1].item]);
  });
});
