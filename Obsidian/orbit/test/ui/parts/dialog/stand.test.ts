import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "preact";
import { state } from "../../../../src/ui/component.ts";
import { openDialog } from "../../../../src/ui/parts/dialog/matter.ts";
import { domHost } from "../../dom-host.ts";

const ROOM = 800;
/** Where a window of this height stands in a room of ROOM: a little above the middle. */
const standing = (height: number) => 0.4 * (ROOM - height);

for (const [name, event] of [
  ["a window whose body arrives late stands in the room again instead of hugging its lower edge", null],
  ["a focused, prefilled field does not pin a growing window", "focus"],
  ["an editor placeholder does not pin a growing window", "placeholder"],
  ["a growing window stays put once somebody typed", "input"],
  ["a growing window stays put during composition", "compositionstart"],
  ["a growing window stays put after a paste", "paste"],
] as const) test(name, async t => {
  const env = domHost();
  t.after(env.dispose);
  const win = env.win as unknown as Record<string, unknown>;
  Object.defineProperty(win, "innerHeight", { configurable: true, value: ROOM });
  Object.defineProperty(win, "visualViewport", { configurable: true, value: { offsetLeft: 0, offsetTop: 0, width: 1024, height: ROOM, addEventListener() {}, removeEventListener() {} } });
  const body = state(40);
  const layer = openDialog(env.ground, env.life, {
    key: "late:body", title: ["晚到的正文", "A body that arrives late"], start: {},
    draw: () => createElement("div", { style: { height: `${body.value}px` } },
      event === "placeholder" ? createElement("div", { contenteditable: "true", tabIndex: 0 }, "Write here")
        : event && createElement("input", { value: "Guide" })),
  });
  assert.ok(layer?.open);
  const frame = env.dom.document.querySelector<HTMLElement>(".orbit-dialog")!;
  const top = () => Number.parseFloat(frame.style.top);
  /** The window is drawn again when its body changes, and every drawing measures it. */
  const settle = async () => {
    for (let round = 0; round < 4; round += 1) {
      await new Promise(done => setTimeout(done, 0));
      env.flushFrames();
    }
  };
  await settle();
  assert.ok(Math.abs(top() - standing(frame.offsetHeight)) <= 8, `at first: top ${top()} of a window of ${frame.offsetHeight}`);
  const before = top();
  const editing = event === "input" || event === "paste" || event === "compositionstart";
  if (event) {
    const field = frame.querySelector<HTMLElement>("input, [contenteditable]")!;
    field.focus();
    assert.ok(env.dom.document.activeElement === field);
    if (editing) {
      field.dispatchEvent(new env.win.Event(event, { bubbles: true }));
      field.blur();
    }
  }
  body.value += 300;
  await settle();
  assert.ok(frame.offsetHeight >= body.value, `the body is in the window, got ${frame.offsetHeight}`);
  if (editing) return assert.equal(top(), before);
  assert.ok(Math.abs(top() - standing(frame.offsetHeight)) <= 8, `afterwards: top ${top()} of a window of ${frame.offsetHeight}`);
});
