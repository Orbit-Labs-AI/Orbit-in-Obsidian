import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "preact";
import { state } from "../../../../src/ui/component.ts";
import { mount } from "../../../../src/ui/index.ts";
import { watchLayers } from "../../../../src/ui/layers.ts";
import { Places, type Room } from "../../../../src/ui/parts/margin/layout.ts";
import { Margin, type MarginContent, type MarginLines } from "../../../../src/ui/parts/margin/margin.ts";
import { settleIn } from "../../../../src/ui/parts/toast/corner.ts";
import { toast } from "../../../../src/ui/parts/toast/toast.ts";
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

test("an answer to a press stands over settings covering all corners where nothing can be pressed or written, while an arriving notice waits", async () => {
  for (const [width, height] of [[1100, 800], [390, 844]] as const) {
    const env = domHost(), doc = env.win.document;
    const settle = async () => { env.flushFrames(); await new Promise(done => setImmediate(done)); env.flushFrames(); };
    try {
      env.dom.resize({ width, height });
      env.dom.css(".orbit-toast", { position: "fixed", width: "300px", height: "56px", "pointer-events": "none" });
      env.dom.css('.orbit-toast[data-corner="below-end"]', { right: "16px", bottom: "40px" });
      env.dom.css('.orbit-toast[data-corner="below-start"]', { left: "16px", bottom: "40px" });
      env.dom.css('.orbit-toast[data-corner="above-start"]', { left: "16px", top: "56px" });
      env.dom.css('.orbit-toast[data-corner="above-end"]', { right: "16px", top: "56px" });
      env.dom.css(".orbit-toast-card", { width: "300px", height: "56px", "pointer-events": "auto" });
      env.dom.css(".orbit-toast[data-asks] *", { "pointer-events": "none" });
      const modal = doc.createElement("div");
      modal.className = "modal mod-settings";
      const rebuild = doc.createElement("button");
      rebuild.textContent = "Rebuild";
      const writing = doc.createElement("div");
      writing.className = "orbit-composer";
      const field = doc.createElement("textarea");
      writing.append(field);
      modal.append(rebuild, writing);
      doc.body.append(modal);
      env.dom.place(modal, { left: 10, top: 10, width: width - 20, height: height - 20 });
      env.dom.place(rebuild, { left: width - 160, top: height - 90, width: 120, height: 36 });
      env.dom.place(writing, { left: 20, top: height - 110, width: 280, height: 60 });
      env.dom.place(field, { left: 24, top: height - 106, width: 272, height: 52 });
      Object.assign(env.host, { front: () => ({ elements: [modal], presses: ".modal-close-button", bars: [], dialog: true }) });

      const arriving = toast(env.ground, { key: "news", text: ["有新消息", "New message"], arrives: true });
      await settle();
      const card = () => doc.querySelector<HTMLElement>(".orbit-toast-card");
      const stack = () => doc.querySelector<HTMLElement>(".orbit-toast");
      assert.ok(card()?.hasAttribute("data-waits"), `${width}: arriving notice waits over settings`);

      const answer = toast(env.ground, { key: "system.clean-device", text: ["已重建缓存", "Rebuilt caches"] });
      await settle();
      assert.equal(card()?.hasAttribute("data-waits"), false, `${width}: answer to press stands over settings`);
      assert.equal(card()?.textContent?.includes("Rebuilt caches"), true, `${width}: shows answer text`);
      assert.match(stack()?.dataset.corner ?? "", /^above-/, `${width}: avoids button and composer at bottom`);
      answer.close();
      arriving.close();
    } finally {
      env.dispose();
    }
  }
});

test("a reply uses a free side of Obsidian settings when all four corners have controls", () => {
  const { env, stack } = cornerToast();
  try {
    const doc = env.win.document, modal = doc.createElement("div");
    modal.className = "modal mod-settings";
    doc.body.append(modal);
    env.dom.place(modal, { left: 32, top: 32, width: 960, height: 736 });
    for (const left of [80, 900]) for (const top of [72, 716]) {
      const button = doc.createElement("button");
      modal.append(button);
      env.dom.place(button, { left, top, width: 80, height: 32 });
    }
    env.dom.css('.orbit-toast[data-corner="side-end"]', { right: "16px", top: "372px" });
    Object.assign(env.host, { front: () => ({ elements: [modal], presses: "", bars: [], dialog: true }) });
    assert.equal(settleIn(stack, env.ground, { banner: false, insists: false, arrives: true }).fits, false);
    assert.equal(settleIn(stack, env.ground, { banner: false, insists: true }).fits, true);
    assert.equal(stack.dataset.corner, "side-end");
  } finally {
    env.dispose();
  }
});

test("a toast stack outside the document or hidden reserves no room for pages", () => {
  const outside = cornerToast();
  try {
    const doc = outside.env.win.document;
    settleIn(outside.stack, outside.env.ground, { banner: false, insists: true });
    assert.notEqual(doc.documentElement.style.getPropertyValue("--orbit-toast-room"), "", "a standing notice reserves room");
    outside.stack.remove();
    settleIn(outside.stack, outside.env.ground, { banner: false, insists: true });
    assert.equal(doc.documentElement.style.getPropertyValue("--orbit-toast-room"), "", "the room goes when the stack left the document");
  } finally {
    outside.env.dispose();
  }
  const hidden = cornerToast();
  try {
    const doc = hidden.env.win.document;
    settleIn(hidden.stack, hidden.env.ground, { banner: false, insists: true });
    assert.notEqual(doc.documentElement.style.getPropertyValue("--orbit-toast-room"), "", "a shown notice reserves room");
    hidden.stack.style.display = "none";
    settleIn(hidden.stack, hidden.env.ground, { banner: false, insists: true });
    assert.equal(doc.documentElement.style.getPropertyValue("--orbit-toast-room"), "", "the room goes when the notice is hidden");
  } finally {
    hidden.env.dispose();
  }
});

test("a standing notice at the bottom leaves room below pages as high as it reaches up", () => {
  const { env, stack } = cornerToast();
  try {
    const doc = env.win.document, card = doc.querySelector<HTMLElement>(".orbit-toast-card")!;
    settleIn(stack, env.ground, { banner: false, insists: true });
    const box = card.getBoundingClientRect();
    assert.equal(doc.documentElement.style.getPropertyValue("--orbit-toast-room"), `${Math.round(env.win.innerHeight - box.top)}px`);
    assert.ok(env.win.innerHeight - box.top >= 56, "at least the height of the notice");
    card.remove();
    settleIn(stack, env.ground, { banner: false, insists: true });
    assert.equal(doc.documentElement.style.getPropertyValue("--orbit-toast-room"), "", "the room goes when no notice stands");
  } finally {
    env.dispose();
  }
});

test("what arrives by itself waits for Orbit's first window and for a question of Obsidian, then stands", async () => {
  const env = domHost(), doc = env.win.document;
  const settle = async () => { env.flushFrames(); await new Promise(done => setImmediate(done)); env.flushFrames(); };
  const wake = async () => { env.win.dispatchEvent(new env.win.Event("resize")); await settle(); };
  try {
    env.dom.resize({ width: 1100, height: 800 });
    env.dom.css(".orbit-toast", { position: "fixed", width: "300px", height: "56px", "pointer-events": "none" });
    env.dom.css('.orbit-toast[data-corner="below-end"]', { right: "16px", bottom: "40px" });
    env.dom.css(".orbit-toast-card", { width: "300px", height: "56px", "pointer-events": "auto" });
    const first = doc.createElement("div");
    first.className = "orbit orbit-layer";
    first.dataset.kind = "dialog";
    const page = doc.createElement("div");
    page.className = "orbit-setting-sheet";
    const dialog = doc.createElement("section");
    dialog.className = "orbit-dialog";
    dialog.append(page);
    first.append(dialog);
    doc.body.append(first);
    Object.assign(env.host, { front: () => ({ elements: [first], presses: "", bars: [], dialog: true }) });
    const offer = toast(env.ground, { key: "ui.look.offer", text: ["Orbit 有一套自己的外观。", "Orbit has a look of its own."], arrives: true, action: { label: ["试试看", "Try it"], onPress: () => {} } });
    await settle();
    const card = () => doc.querySelector<HTMLElement>(".orbit-toast-card");
    assert.equal(card()?.hasAttribute("data-waits"), true, "the arriving notice waits for the first window");
    first.remove();
    const container = doc.createElement("div");
    container.className = "notice-container";
    const question = doc.createElement("div");
    question.className = "notice";
    question.append(doc.createElement("button"));
    container.append(question);
    Object.assign(env.host, { front: () => ({ elements: [question], presses: "", bars: [], dialog: false }) });
    doc.body.append(container);
    await wake();
    assert.equal(card()?.hasAttribute("data-waits"), true, "it still waits for the question of Obsidian");
    question.remove();
    Object.assign(env.host, { front: () => ({ elements: [], presses: "", bars: [], dialog: false }) });
    await settle();
    assert.equal(card()?.hasAttribute("data-waits"), false, "it stands once nothing stands before it");
    offer.close();
  } finally {
    env.dispose();
  }
});
