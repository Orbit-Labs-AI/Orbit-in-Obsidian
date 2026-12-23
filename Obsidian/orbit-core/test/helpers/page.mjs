import { after } from "node:test";

import { createClock } from "../../../orbit-testkit/clock.mjs";
import { createDom } from "../../../orbit-testkit/dom.mjs";

export const QUIET = Object.freeze({ frames: 0, timers: 0, idles: 0, turns: 0, ports: 0 });

export function openPage({ hidden = false, frames = true, idle = true, channel = true, yields = false } = {}) {
  const clock = createClock({ now: "2026-12-01T08:00:00Z" });
  const dom = createDom({ clock });
  const { window: win, document: doc } = dom, { MessageChannel } = win;
  const ports = [], errors = [];
  after(() => { dom.dispose(); dom.assertNoErrors(); });
  if (hidden) dom.hide();
  if (!frames) win.requestAnimationFrame = win.cancelAnimationFrame = undefined;
  if (!idle) win.requestIdleCallback = win.cancelIdleCallback = undefined;
  if (!yields) win.scheduler = undefined;
  win.MessageChannel = channel ? class extends MessageChannel {
    constructor() {
      super();
      ports.push(this.port1, this.port2);
    }
  } : undefined;
  win.addEventListener("error", event => {
    errors.push(event.error.message);
    event.preventDefault();
  });
  const pending = () => {
    const planned = clock.pending();
    const count = kind => planned.filter(entry => entry.kind === kind).length;
    return { frames: count("frame"), timers: count("timeout"), idles: count("idle"), turns: count("message"), ports: ports.filter(port => !port.closed).length };
  };
  const paint = () => {
    clock.frameSync();
    clock.advanceSync(0);
  };
  return { clock, dom, win, doc, errors, pending, paint };
}
