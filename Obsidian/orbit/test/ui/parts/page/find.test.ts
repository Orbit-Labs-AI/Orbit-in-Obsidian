import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createElement } from "preact";
import { state } from "../../../../src/ui/component.ts";
import { openLayer } from "../../../../src/ui/layers.ts";
import { findBar } from "../../../../src/ui/parts/page/find.ts";
import { domHost } from "../../dom-host.ts";

const turn = () => new Promise<void>(resolve => queueMicrotask(resolve));

function dialogWithFind(t: TestContext) {
  const env = domHost();
  t.after(() => env.dispose());
  const query = state("");
  const bar = findBar({ label: ["搜索", "Search"], value: query, life: env.life, ground: env.ground });
  const layer = openLayer(env.ground, env.life, {
    kind: "dialog",
    draw: () => createElement("div", { class: "orbit orbit-dialog" },
      bar.node(),
      createElement("button", { class: "other" }, "Other")),
  });
  assert.ok(layer?.open);
  const field = () => env.dom.document.querySelector<HTMLInputElement>(".orbit-page-find input");
  const seek = () => env.dom.document.querySelector<HTMLButtonElement>(".orbit-page-seek button");
  const type = async (text: string) => {
    const input = field();
    assert.ok(input, "the search field is open");
    input.value = text;
    input.dispatchEvent(new env.win.Event("input", { bubbles: true }));
    await turn();
    env.flushFrames();
  };
  return { env, query, bar, layer, field, seek, type };
}

test("Escape in a dialog search clears, then folds to the magnifier, then closes the dialog", async t => {
  const { env, query, bar, layer, field, seek, type } = dialogWithFind(t);
  bar.seek();
  await turn();
  env.flushFrames();
  assert.equal(env.dom.document.activeElement, field(), "seeking focuses the search field");
  await type("store.aside");
  assert.equal(query.peek(), "store.aside");
  assert.equal(env.pressKey("Escape"), true);
  assert.equal(query.peek(), "", "first Escape clears the search");
  assert.ok(field(), "the field stays open after clearing");
  assert.equal(layer.open, true);
  assert.equal(env.pressKey("Escape"), true);
  assert.equal(query.peek(), "");
  await turn();
  env.flushFrames();
  assert.equal(field(), null, "second Escape folds the search to its magnifier");
  assert.equal(env.dom.document.activeElement, seek(), "the magnifier keeps the focus inside the dialog");
  assert.equal(layer.open, true, "the dialog remains open after folding");
  assert.equal(env.pressKey("Escape"), true);
  assert.equal(layer.open, false, "third Escape closes the dialog");
});

test("Escape folds an open dialog search also when the focus stands elsewhere in the dialog", async t => {
  const { env, query, bar, layer, field, seek, type } = dialogWithFind(t);
  bar.seek();
  await turn();
  env.flushFrames();
  await type("tides");
  const other = env.dom.document.querySelector<HTMLButtonElement>("button.other")!;
  other.focus();
  await turn();
  env.flushFrames();
  assert.equal(env.dom.document.activeElement, other);
  assert.equal(env.pressKey("Escape"), true);
  assert.equal(query.peek(), "", "first Escape clears the search from elsewhere in the dialog");
  await turn();
  env.flushFrames();
  assert.ok(field(), "the field stays open after clearing");
  assert.equal(env.pressKey("Escape"), true);
  await turn();
  env.flushFrames();
  assert.equal(field(), null, "second Escape folds the search to its magnifier");
  assert.equal(env.dom.document.activeElement, seek());
  assert.equal(layer.open, true);
});
