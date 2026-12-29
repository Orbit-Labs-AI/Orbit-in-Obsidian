import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "preact";
import { state } from "../../../../src/ui/component.ts";
import { mount } from "../../../../src/ui/index.ts";
import { watchLayers } from "../../../../src/ui/layers.ts";
import { Places, type Room } from "../../../../src/ui/parts/margin/layout.ts";
import { Margin, type MarginContent, type MarginLines } from "../../../../src/ui/parts/margin/margin.ts";
import { settleIn } from "../../../../src/ui/parts/toast/corner.ts";
import { domHost } from "../../dom-host.ts";

function cornerToast() {
  const env = domHost(), doc = env.win.document;
  env.dom.resize({ width: 1024, height: 800 });
  env.dom.css(".orbit-toast", { position: "fixed", width: "300px", height: "56px", "pointer-events": "none" });
  env.dom.css('.orbit-toast[data-corner="below-end"]', { right: "16px", bottom: "40px" });
  env.dom.css('.orbit-toast[data-corner="below-start"]', { left: "16px", bottom: "40px" });
  env.dom.css('.orbit-toast[data-corner="above-start"]', { left: "16px", top: "56px" });
  env.dom.css('.orbit-toast[data-corner="above-end"]', { right: "16px", top: "56px" });
  env.dom.css(".orbit-toast-card", { width: "300px", height: "56px", "pointer-events": "auto" });
  env.dom.css(".orbit-toast[data-asks] *", { "pointer-events": "none" });
  const marginCard = (open: boolean) => {
    const card = doc.createElement("div"), reply = doc.createElement("button");
    card.className = "orbit-margin-card";
    if (open) card.setAttribute("data-open", "");
    reply.textContent = "Reply";
    card.append(reply);
    doc.body.append(card);
    env.dom.place(card, { left: 760, top: 620, width: 240, height: 160 });
    env.dom.place(reply, { left: 922, top: 693, width: 66, height: 32 });
    return card;
  };
  const stack = doc.createElement("div"), card = doc.createElement("div");
  stack.className = "orbit-toast";
  stack.dataset.place = "corner";
  card.className = "orbit-toast-card";
  card.textContent = "Archived";
  stack.append(card);
  doc.body.append(stack);
  return { env, stack, marginCard };
}

test("a corner toast moves off the Reply button of an open margin card", () => {
  const { env, stack, marginCard } = cornerToast();
  try {
    marginCard(true);
    const result = settleIn(stack, env.ground, { banner: false, insists: true });
    assert.equal(result.fits, true);
    assert.equal(stack.dataset.corner, "below-start");
  } finally {
    env.dispose();
  }
});

test("a collapsed margin card does not move a corner toast away from its mark", () => {
  const { env, stack, marginCard } = cornerToast();
  try {
    marginCard(false);
    const result = settleIn(stack, env.ground, { banner: false, insists: true });
    assert.equal(result.fits, true);
    assert.equal(stack.dataset.corner, "below-end");
  } finally {
    env.dispose();
  }
});

test("an open margin card wakes whoever watches what stands in front of the views", async () => {
  const env = domHost();
  try {
    env.dom.resize({ width: 1024, height: 800 });
    const doc = env.win.document, scroller = doc.createElement("div"), text = doc.createElement("div"), root = doc.createElement("div");
    scroller.append(text);
    doc.body.append(scroller, root);
    env.dom.place(scroller, { left: 0, top: 0, width: 1000, height: 400 });
    const cards = [{ id: "c0", at: 0, mark: { text: "1", name: ["一", "One"] as const }, brief: { text: "hello" }, draw: () => createElement("div", null, "Reply") }];
    const content = state<MarginContent>({ cards, open: null, width: 240, collapsed: false });
    const lines = state<MarginLines>({
      scroller, text, places: new Places(), width: () => 420, topOf: () => 0,
      soon: read => { env.life.frame(() => read()()); }, onMoved: () => () => {},
    });
    const room = state<Room>("free"), inUse = state(false), rests = state(false);
    const settle = async () => { env.flushFrames(); await new Promise(done => setImmediate(done)); env.flushFrames(); };
    let heard = 0;
    watchLayers(env.ground, env.life, () => { heard += 1; });
    const mounted = mount(env.host, root, () => createElement(Margin, { content, lines, room, inUse, rests, onOpen: () => {}, onWidth: () => {} }));
    await settle();
    assert.equal(heard, 0);
    content.value = { ...content.peek()!, open: "c0" };
    await settle();
    assert.equal(heard, 1);
    content.value = { ...content.peek()!, open: null };
    await settle();
    assert.equal(heard, 2);
    mounted.end();
  } finally {
    env.dispose();
  }
});
