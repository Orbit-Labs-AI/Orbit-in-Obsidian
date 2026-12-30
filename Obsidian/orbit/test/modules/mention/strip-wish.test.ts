import assert from "node:assert/strict";
import { test } from "node:test";
import type { PickedItem } from "../../../src/contracts/editor.ts";
import { noWish, TRIGGER, type Send } from "../../../src/contracts/mention.ts";
import type { Stay } from "../../../src/kernel/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { sendFrom } from "../../../src/modules/mention/box.ts";
import { Names } from "../../../src/modules/mention/names.ts";
import { stripOf, type Model } from "../../../src/modules/mention/strip.ts";
import { state } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { pass, termsBench } from "./wish-harness.ts";

const models: Model[] = [
  { model: "sample/small", name: "Small", provider: "sample", providerName: "Sample", levels: ["low", "high"], blocked: null },
  { model: "sample/large", name: "Large", provider: "sample", providerName: "Sample", levels: ["medium", "high"], blocked: null },
];
const agent = { to: "agent", person: "ada", agent: "alphaino" } as const;

function bench(t: import("node:test").TestContext, askOnSave?: Parameters<typeof stripOf>[0]["askOnSave"]) {
  const { host, win, dispose } = domHost();
  const { offers, asker, created, posted } = termsBench(wish => {
    const model = wish.model ?? "sample/small";
    return { model, thinking: wish.thinking ?? (model === "sample/large" ? "medium" : "low") };
  });
  const strip = stripOf({
    host, agents: state([{ is: "agent", agent, name: "AlphainO", can: true }]),
    models: state(models), payers: state([{ provider: "sample", account: "account:home", label: "Home" }]),
    offers, names: () => new Names([{ address: agent, names: ["AlphainO"] }], false), setUp() {},
    ...(askOnSave ? { askOnSave } : {}),
  });
  t.after(() => { strip.end(); dispose(); });
  return { win, strip, asker, created, posted };
}

const pickItem = (): PickedItem => ({
  id: "p1", trigger: TRIGGER, from: 0, to: 9, text: "@AlphainO",
  value: JSON.stringify({ target: agent, wish: noWish, ask: true }),
});

function words(el: HTMLElement, label: string): HTMLElement {
  const found = [...el.querySelectorAll<HTMLElement>(".orbit-editable-word")].find(one => one.textContent?.startsWith(label));
  assert.ok(found, `${label} chooser present in ${el.innerHTML}`);
  return found;
}

async function chooseInStrip(win: Window, el: HTMLElement, model: string, level: string) {
  words(el, "Model").click();
  await pass();
  const option = (id: string) => {
    const slip = [...win.document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']")].at(-1)!;
    const found = slip.querySelector<HTMLElement>(`[data-orbit-option="${id}"]`);
    assert.ok(found, `option ${id} in slip`);
    return found;
  };
  option(model).click();
  await pass();
  words(el, "Thinking level").click();
  await pass();
  option(level).click();
  await pass();
}

test("comment composer strip keeps its chooser and sends the chosen model and thinking level", { tags: ["mention.wish", "mention.ask", "model.thinking"] }, async t => {
  const { win, strip, asker, created, posted } = bench(t);
  const composer = win.document.createElement("div"), stripBox = win.document.createElement("div");
  composer.append(stripBox);
  win.document.body.append(composer);
  let picks = [pickItem()];
  const text = "@AlphainO how many boats?";
  const redraw = () => {
    stripBox.replaceChildren();
    const child = stripBox.ownerDocument.createElement("div");
    stripBox.append(child);
    strip.strip(picks, child, change, { text, picks, lapsed: [] });
  };
  const change = (id: string, value: string) => {
    picks = picks.map(one => one.id === id ? { ...one, value } : one);
    queueMicrotask(redraw);
  };
  redraw();
  const lineEl = stripBox;
  await pass();

  await chooseInStrip(win, lineEl, "sample/large", "medium");
  assert.match(words(lineEl, "Model").textContent ?? "", /Large/);
  const field = {
    source: (key: string) => `comment:${key}` as never, about: () => [{ on: { to: "file", file: "file:harbour" }, seen: null, words: "Harbour", why: "here" }] as never,
    otherwise: () => null,
    write: async (_said: unknown, key: string) => { posted.add(`comment:${key}`); },
  };
  const stay = { me: "ada", signal: new AbortController().signal, get: () => undefined, say: () => "failed" } as unknown as Stay;
  const gesture = { id: "press-1" } as unknown as NonNullable<Send["press"]>;
  const out = await sendFrom(stay, field, {
    asker, fileOf: async () => "file:harbour", now: () => Date.now(), signal: stay.signal,
    press: () => ({ press: gesture, terms: strip.scope.termsFor(composer, new Set([composer])).terms }),
  })(text, { key: "comment-send-1", picks, lapsed: [], action: "send", base: undefined, question: "none" });
  assert.deepEqual(out, { done: true, made: "comment:comment-send-1" });
  assert.equal(created.length, 1);
  assert.deepEqual(created[0]!.wish, { model: "sample/large", thinking: "medium" });
});

test("task Save and ask strip keeps its chooser and sends the chosen model and thinking level on the task", { tags: ["mention.wish", "mention.ask", "model.thinking"] }, async t => {
  let stripApi: ReturnType<typeof stripOf>;
  const { win, strip, asker, created } = bench(t, async ({ item, run }, event) => {
    void event;
    await run(async (text, { key, picks, lapsed }) => {
      const { recipients } = await import("../../../src/contracts/mention.ts");
      const { to, dropped } = recipients(picks, parse(text), null, lapsed);
      await asker.send({
        key, asker: "ada", words: text, names: [], to, dropped,
        about: [{ on: { to: "item", item }, seen: null, words: text, why: "here" }],
        answer: "reply", source: null, at: new Date().toISOString(), press: { id: "p" } as unknown as NonNullable<Send["press"]>,
        terms: asker.terms(), leave: async () => undefined,
      });
    });
  });
  stripApi = strip;
  const place = win.document.createElement("div");
  win.document.body.append(place);
  let picks = [pickItem()];
  const text = "@AlphainO check the estimate";
  const redraw = () => {
    place.replaceChildren();
    const child = place.ownerDocument.createElement("div");
    place.append(child);
    stripApi.strip(picks, child, change, {
      text, picks, lapsed: [],
      save: { item: "task:harbour" as never, run: after => after(text, { key: "task-save-1", base: undefined, action: "save-and-ask", question: "none", picks, lapsed: [] }) },
    });
  };
  const change = (id: string, value: string) => {
    picks = picks.map(one => one.id === id ? { ...one, value } : one);
    queueMicrotask(redraw);
  };
  redraw();
  await pass();

  await chooseInStrip(win, place, "sample/large", "high");
  const button = [...place.querySelectorAll("button")].find(one => one.textContent?.includes("Save and ask"));
  assert.ok(button, "Save and ask button stands in the strip");
  button.click();
  await pass(10);

  assert.equal(created.length, 1);
  assert.deepEqual(created[0]!.wish, { model: "sample/large", thinking: "high" });
  assert.deepEqual(created[0]!.about[0]!.on, { to: "item", item: "task:harbour" });
});
