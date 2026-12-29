import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "preact";
import { Disclosure, mount, state, type Fold, type Opened } from "../../../../src/ui/index.ts";
import { domHost } from "../../dom-host.ts";

test("tabs in a 352 px container fold behind More on the first drawing, without waiting for an animation frame", async t => {
  const env = domHost();
  t.after(env.dispose);
  const doc = env.win.document, root = doc.createElement("div");
  doc.body.append(root);
  const proto = env.win.HTMLElement.prototype;
  const originalClientWidth = Object.getOwnPropertyDescriptor(proto, "clientWidth");
  const originalRect = proto.getBoundingClientRect;
  Object.defineProperty(proto, "clientWidth", { configurable: true, get() { return this.classList.contains("orbit-disclosure-line") ? 352 : 0; } });
  proto.getBoundingClientRect = function () {
    const width = this.classList.contains("orbit-disclosure-tab") ? 100 : 0;
    return { width, height: 28, top: 0, left: 0, right: width, bottom: 28, x: 0, y: 0, toJSON() {} } as DOMRect;
  };
  t.after(() => {
    if (originalClientWidth) Object.defineProperty(proto, "clientWidth", originalClientWidth);
    proto.getBoundingClientRect = originalRect;
  });
  const tabs: readonly Fold[] = ["subtasks", "comments", "notes", "relations", "history"].map(id => ({
    id, name: [id, id] as const, count: 2, says: [id, id] as const, draw: () => createElement("span", null, `Body:${id}`),
  }));
  const mounted = mount(env.host, root, () => createElement(Disclosure, {
    label: ["其余内容", "Everything else"], as: "tabs", place: "test:352", open: state<Opened>(undefined), folds: tabs,
  }));
  await Promise.resolve();
  const shown = [...root.querySelectorAll<HTMLElement>(".orbit-disclosure-tab")];
  assert.ok(shown.length > 0 && shown.length < tabs.length, `visible tabs: ${shown.length}`);
  assert.ok(root.querySelector(".orbit-disclosure-more"), "More tab renders");
  assert.ok(shown.length * 100 + Math.max(0, shown.length - 1) * 20 + 36 <= 352, "visible tabs and More fit inside 352 px");
  mounted.end();
});
