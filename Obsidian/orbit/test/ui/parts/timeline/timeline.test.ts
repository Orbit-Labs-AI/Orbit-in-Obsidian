import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "preact";
import { mount } from "../../../../src/ui/index.ts";
import { Timeline, type TimelineStep } from "../../../../src/ui/parts/timeline/timeline.ts";
import { domHost } from "../../dom-host.ts";

test("timeline labels and step summaries are visually hidden, and summary and missing-source copy matches in both languages", async t => {
  const env = domHost();
  t.after(env.dispose);
  const doc = env.win.document, root = doc.createElement("div");
  doc.body.append(root);
  const steps: readonly TimelineStep[] = [
    { id: "s1", actor: "u1", actorName: "Ada", kindLabel: ["批准", "Approved"], mark: "approve", at: null },
  ];
  const mounted = mount(env.host, root, () => createElement(Timeline, {
    label: ["审阅时间线", "Review timeline"],
    steps,
    missing: [{ source: "Git", why: "offline" }, { source: "Sync", why: "offline" }],
  }));
  env.flushFrames();

  const section = root.querySelector("section")!;
  const labelSpan = doc.getElementById(section.getAttribute("aria-labelledby")!)!;
  assert.equal(labelSpan.getAttribute("data-unseen"), "", "region label uses the design system's visually-hidden marker");
  const stepEl = root.querySelector("[data-timeline-step]")!;
  const summarySpan = doc.getElementById(stepEl.getAttribute("aria-labelledby")!)!;
  assert.equal(summarySpan.getAttribute("data-unseen"), "", "step summary uses the design system's visually-hidden marker");
  assert.equal(root.querySelector(".orbit-sr"), null, "no undefined orbit-sr class");

  assert.equal(summarySpan.textContent, "Ada, Approved, unknown time");
  assert.ok(root.textContent!.includes("2 sources could not be read in full"), root.textContent ?? "");

  (env.host.language as { value: "zh" | "en" }).value = "zh";
  await Promise.resolve();
  env.flushFrames();
  const zhStep = root.querySelector<HTMLElement>("[data-timeline-step]")!;
  assert.equal(doc.getElementById(zhStep.getAttribute("aria-labelledby")!)!.textContent, "Ada 记录：批准，时间未知");
  assert.ok(root.textContent!.includes("2 个来源未完整读取"), root.textContent ?? "");
  mounted.end();
});
