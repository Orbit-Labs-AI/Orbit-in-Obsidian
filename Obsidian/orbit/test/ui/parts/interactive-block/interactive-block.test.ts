import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "preact";
import { mount } from "../../../../src/ui/index.ts";
import { InteractiveBlock } from "../../../../src/ui/parts/interactive-block/interactive-block.ts";
import { domHost } from "../../dom-host.ts";

test("interactive block error state keeps one main act beside a footer primary and uses plain invalid wording", t => {
  const env = domHost();
  t.after(env.dispose);
  const doc = env.win.document, root = doc.createElement("div");
  doc.body.append(root);

  const withFooter = mount(env.host, root, () => createElement(InteractiveBlock, {
    kind: "form",
    title: ["表单", "Form"],
    state: "error",
    onRetry: () => {},
    primary: { label: ["提交", "Submit"], onPress: () => {} },
  }));
  env.flushFrames();
  const main = [...root.querySelectorAll("button")].filter(b => b.getAttribute("data-tone") === "main");
  assert.equal(main.length, 1, "only one filled button stands in an error block that has its own primary footer action");
  assert.equal(main[0]!.textContent, "Submit");
  assert.ok(!root.textContent!.includes("cannot render"), root.textContent ?? "");
  assert.ok(root.textContent!.includes("cannot be shown"), root.textContent ?? "");
  withFooter.end();

  const alone = doc.createElement("div");
  doc.body.append(alone);
  const solo = mount(env.host, alone, () => createElement(InteractiveBlock, {
    kind: "form",
    title: ["表单", "Form"],
    state: "error",
    onRetry: () => {},
  }));
  env.flushFrames();
  const soloMain = [...alone.querySelectorAll("button")].filter(b => b.getAttribute("data-tone") === "main");
  assert.equal(soloMain.length, 1, "without a footer primary the retry stays the main recovery");
  solo.end();
});
