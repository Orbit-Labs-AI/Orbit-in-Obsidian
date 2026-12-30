import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "preact";
import { mount } from "../../../../src/ui/index.ts";
import { Thread } from "../../../../src/ui/parts/thread/thread.ts";
import { domHost } from "../../dom-host.ts";

const body = { key: "b", draw(element: HTMLElement) { element.textContent = "Reply"; } };
const long = "翅长量到最近的 0.5 毫米，由同一个人量两次，取平均值；两次相差超过 1 毫米时重新测量，并在备注里写明原因。".repeat(2);

test("an empty exchange without starters says its hint and nothing else", async t => {
  const env = domHost();
  t.after(env.dispose);
  const root = env.win.document.createElement("div");
  env.win.document.body.append(root);
  const mounted = mount(env.host, root, () => createElement(Thread, { label: ["对话", "Chat"], look: "exchange", entries: [], empty: { reason: ["想问什么都可以。", "Ask anything."], starters: [] } }));
  env.flushFrames();
  assert.equal(root.querySelector(".orbit-thread-stream")?.textContent, "Ask anything.");
  mounted.end();
});

test("a message without edit or reactions still offers its own action and no empty reaction row", async t => {
  const env = domHost();
  t.after(env.dispose);
  const root = env.win.document.createElement("div");
  env.win.document.body.append(root);
  let presses = 0;
  const panel = mount(env.host, root, () => createElement(Thread, {
    label: ["消息", "Messages"], look: "exchange", entries: [{ id: "message", body, actions: [
      { id: "copy", label: ["复制", "Copy"], icon: "copy", onPress: () => { presses++; } },
    ] }],
  }));
  env.flushFrames();
  assert.match(root.textContent!, /Reply/);
  assert.equal(root.querySelector(".orbit-thread-reactions"), null);
  root.querySelector<HTMLButtonElement>('.orbit-thread-entry-actions button')!.click();
  await new Promise(done => setImmediate(done));
  assert.equal(presses, 1);
  panel.end();
});

test("a passage folds only when it carries more words than it shows, and its full text unfolds in place", async t => {
  const env = domHost();
  t.after(env.dispose);
  const settle = async () => { env.flushFrames(); await new Promise(done => setImmediate(done)); env.flushFrames(); };
  const doc = env.win.document, root = doc.createElement("div");
  doc.body.append(root);
  const mounted = mount(env.host, root, () => createElement(Thread, {
    label: ["讨论", "Thread"],
    entries: [{ id: "e1", body }],
    passages: [{ key: "whole", text: long }, { key: "more", text: "翅长量到最近的 0.5 毫米。", full: long }],
  }));
  await settle();
  const texts = [...root.querySelectorAll<HTMLElement>(".orbit-thread-passage-text")];
  assert.deepEqual(texts.map(one => [one.hasAttribute("data-expandable"), one.hasAttribute("data-expanded")]), [[false, false], [true, false]]);
  const passages = [...root.querySelectorAll<HTMLElement>(".orbit-thread-passage")];
  assert.equal(passages[0]!.querySelector(".orbit-thread-fold-btn"), null);
  const fold = passages[1]!.querySelector<HTMLButtonElement>(".orbit-thread-fold-btn");
  assert.ok(fold && fold.getAttribute("aria-expanded") === "false");
  fold.click();
  await settle();
  const unfolded = passages[1]!.querySelector<HTMLElement>(".orbit-thread-passage-text")!;
  assert.equal(unfolded.hasAttribute("data-expanded"), true);
  assert.equal(unfolded.textContent, long);
  assert.equal(passages[1]!.querySelector(".orbit-thread-fold-btn")?.getAttribute("aria-expanded"), "true");
  mounted.end();
});
