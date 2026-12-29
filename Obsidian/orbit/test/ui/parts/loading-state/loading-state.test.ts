import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "preact";
import { mount } from "../../../../src/ui/index.ts";
import { LoadingState } from "../../../../src/ui/parts/loading-state/loading-state.ts";
import { domHost } from "../../dom-host.ts";

test("line progressbar has a non-empty accessible name before live announcements start", t => {
  const env = domHost();
  t.after(env.dispose);
  const doc = env.win.document, root = doc.createElement("div");
  doc.body.append(root);
  const mounted = mount(env.host, root, () => createElement(LoadingState, { kind: "line", delay: 0, label: ["正在同步…", "Syncing…"] }));
  env.flushFrames();
  const bar = root.querySelector("[role='progressbar']");
  assert.ok(bar, "line track renders as a progressbar once visible");
  const id = bar.getAttribute("aria-labelledby");
  assert.ok(id, "progressbar is labelled");
  const labelEl = doc.getElementById(id!);
  assert.ok(labelEl && (labelEl.textContent ?? "").trim().length > 0, "progressbar label target is non-empty before 1 s announcement");
  mounted.end();
});
