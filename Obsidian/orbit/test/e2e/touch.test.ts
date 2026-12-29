import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import type { WalkSession } from "./hand.ts";
import { Touch } from "./touch.ts";

/** One phone page: its workspace has a layout when `opens` says so, and a reload gives it a new document. */
function phonePage(opens: () => boolean) {
  const calls: string[] = [];
  const clock = { timeOrigin: 1 };
  let crashed: (() => void) | undefined, attached = 0;
  const page = {
    window: {
      app: {
        isMobile: true,
        workspace: { get layoutReady() { return opens(); } },
        plugins: { plugins: { orbit: { running: {} } } },
        commands: { commands: { "orbit:config.open": {} } },
        emulateMobile: () => { clock.timeOrigin += 1; },
      },
    },
    performance: { now: () => performance.now(), get timeOrigin() { return clock.timeOrigin; } },
    setTimeout,
    innerWidth: 390,
    innerHeight: 844,
    visualViewport: { width: 390, height: 844, offsetLeft: 0, offsetTop: 0 },
    navigator: { maxTouchPoints: 5 },
    matchMedia: () => ({ matches: true }),
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    document: { body: { classList: { contains: () => true } }, querySelectorAll: () => [] },
  };
  const evaluate = (expression: string) => runInNewContext(expression, page);
  const cdp = {
    on: (name: string, hear: () => void) => { if (name === "Inspector.targetCrashed") { crashed = hear; attached += 1; } },
    off: (name: string, hear: () => void) => { if (name === "Inspector.targetCrashed" && crashed === hear) { crashed = undefined; attached -= 1; } },
    send: async (method: string, params?: Record<string, unknown>) => {
      calls.push(method);
      if (method === "Page.crash") crashed?.();
      if (method === "Page.reload") clock.timeOrigin += 1;
      if (method === "Runtime.evaluate") return { result: { value: await evaluate(String(params!.expression)) } };
      return {};
    },
  };
  const host = {
    cdp,
    waitFor: async (fn: (...all: unknown[]) => unknown, args: unknown[], { label }: { label: string }) => {
      calls.push("wait: " + label);
      for (const end = Date.now() + 300; Date.now() < end; await new Promise(done => setTimeout(done, 2))) {
        if (await evaluate(`(${fn})(...${JSON.stringify(args)})`)) return;
      }
      throw new Error(label + ": not within 300 ms");
    },
  };
  return { calls, attached: () => attached, session: { host } as unknown as WalkSession };
}

test("after a crash the viewport changes only once the workspace that came back has its layout", async () => {
  let open = true;
  const { calls, attached, session } = phonePage(() => open);
  const touch = new Touch(session);
  await touch.emulate("phone");
  open = false;
  calls.length = 0;
  setTimeout(() => { open = true; }, 20);
  await touch.killAndReturn(performance.now(), 0);
  assert.deepEqual(calls.slice(0, 5), ["Runtime.evaluate", "Inspector.enable", "Page.crash", "Page.reload", "wait: the mobile workspace after reload"]);
  assert.ok(calls.indexOf("Emulation.setDeviceMetricsOverride") > calls.indexOf("wait: the mobile workspace after reload"), "the viewport changed before the workspace had its layout");
  assert.equal(attached(), 0, "the crash listener is released");
});

test("when the workspace that came back never opens, the viewport stays and the wait fails by its deadline", async () => {
  let open = true;
  const { calls, session } = phonePage(() => open);
  const touch = new Touch(session);
  await touch.emulate("phone");
  open = false;
  calls.length = 0;
  await assert.rejects(touch.killAndReturn(performance.now(), 0), /the mobile workspace after reload/);
  assert.ok(!calls.includes("Emulation.setDeviceMetricsOverride"), "the viewport changed while the workspace had no layout");
});
