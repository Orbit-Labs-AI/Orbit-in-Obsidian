import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "preact";
import { mount } from "../../../../src/ui/index.ts";
import { FailedState } from "../../../../src/ui/parts/failed-state/failed-state.ts";
import { domHost } from "../../dom-host.ts";

const noop = () => {};

test("failed state fills only retry or primary and keeps exits quiet, with a quiet retry option beside a page act", t => {
  const env = domHost();
  t.after(env.dispose);
  const doc = env.win.document;
  const tonesOf = (el: HTMLElement) => [...el.querySelectorAll("button.orbit-button")].map(b => b.getAttribute("data-tone"));

  const exitsRoot = doc.createElement("div");
  doc.body.append(exitsRoot);
  const a = mount(env.host, exitsRoot, () => createElement(FailedState, {
    cause: ["加载失败", "Load failed"],
    exits: [{ label: ["返回", "Back"], onPress: noop }, { label: ["关闭", "Close"], onPress: noop }],
  }));
  env.flushFrames();
  assert.deepEqual(tonesOf(exitsRoot), ["quiet", "quiet"]);
  a.end();

  const primaryRoot = doc.createElement("div");
  doc.body.append(primaryRoot);
  const b = mount(env.host, primaryRoot, () => createElement(FailedState, {
    cause: ["缺少权限", "Permission needed"],
    primary: { label: ["打开设置", "Open settings"], onPress: noop },
    exits: [{ label: ["稍后", "Later"], onPress: noop }],
  }));
  env.flushFrames();
  assert.deepEqual(tonesOf(primaryRoot), ["main", "quiet"], "primary exit draws one main button and the rest quiet");
  b.end();

  const retryRoot = doc.createElement("div");
  doc.body.append(retryRoot);
  const c = mount(env.host, retryRoot, () => createElement(FailedState, {
    cause: ["网络不可用", "Offline"],
    retry: { label: ["重试", "Retry"], onPress: noop },
  }));
  env.flushFrames();
  assert.deepEqual(tonesOf(retryRoot), ["main"]);
  c.end();

  const quietRetryRoot = doc.createElement("div");
  doc.body.append(quietRetryRoot);
  const d = mount(env.host, quietRetryRoot, () => createElement(FailedState, {
    cause: ["暂时无法更新", "Cannot refresh now"],
    retry: { label: ["重试", "Retry"], tone: "quiet", onPress: noop },
  }));
  env.flushFrames();
  assert.deepEqual(tonesOf(quietRetryRoot), ["quiet"]);
  d.end();
});

test("failed state announces copy results in a polite live region outside the copy button", async t => {
  const env = domHost();
  t.after(env.dispose);
  const doc = env.win.document, root = doc.createElement("div");
  doc.body.append(root);
  let fail = false;
  const mounted = mount(env.host, root, () => createElement(FailedState, {
    cause: ["读取失败", "Read failed"],
    details: { raw: "detail" },
    detailsOpen: true,
    onCopy: () => fail ? Promise.reject(new Error("denied")) : Promise.resolve(),
  }));
  env.flushFrames();
  const status = root.querySelector("[role='status'][aria-live='polite']");
  assert.ok(status, "has a polite status region for copy feedback");
  assert.equal(status.textContent, "");

  root.querySelector<HTMLButtonElement>(".orbit-failed-state-copy button")!.click();
  await new Promise(resolve => setTimeout(resolve, 10));
  env.flushFrames();
  assert.equal(status.textContent, "Copied");

  fail = true;
  root.querySelector<HTMLButtonElement>(".orbit-failed-state-copy button")!.click();
  await new Promise(resolve => setTimeout(resolve, 10));
  env.flushFrames();
  assert.equal(status.textContent, "Copy failed");
  mounted.end();
});
