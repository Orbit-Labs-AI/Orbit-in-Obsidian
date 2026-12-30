import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { Hand, MOD, modulesIndex } from "./hand.ts";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("Mod and Shift+Mod press and release Command on macOS and Control elsewhere", async () => {
  const events: unknown[] = [];
  const hand = new Hand(async (method, params) => {
    events.push([method, params?.type, params?.key, params?.modifiers]);
    return {};
  });
  await hand.key("Enter", "Enter", 13, MOD);
  await hand.key("F", "KeyF", 70, MOD | 8);
  await hand.key("K", "KeyK", 75, MOD | 8);
  const expected = process.platform === "darwin" ? [4, 12, 12] : [2, 10, 10];
  assert.deepEqual(events, ["Enter", "F", "K"].flatMap((key, i) =>
    ["keyDown", "keyUp"].map(type => ["Input.dispatchKeyEvent", type, key, expected[i]])));
});

test("the sample stand-in filter matches esbuild paths with either separator", () => {
  assert.equal(modulesIndex.test("C:\\work\\src\\modules\\index.ts"), true);
  assert.equal(modulesIndex.test("/work/src/modules/index.ts"), true);
  assert.equal(modulesIndex.test("/work/src/modules/index.ts?own"), false);
});

test("waiting for an editor sends a boolean over CDP, never the editor tree", async () => {
  const replies: boolean[] = [];
  const hand = new Hand(async (_method, params) => {
    const document = { querySelector: (): object | null => replies.length === 1 ? null : { ownerDocument: document } };
    const value = await runInNewContext(String(params!.expression), { document });
    assert.equal(typeof value, "boolean", "a DOM node cannot cross Runtime.evaluate by value");
    replies.push(value);
    return { result: { value } };
  });
  await hand.until("the field", selector => document.querySelector(selector), ".cm-content");
  await hand.until("async condition", async () => !!document.querySelector("button"));
  assert.deepEqual(replies, [true, false, true]);
});

test("a picture waits for a finite animation to end, takes an endless one as it is, and is bounded", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-hand-"));
  const moving = (iterations: number) => [{ playState: "running", effect: { getComputedTiming: () => ({ iterations }) } }];
  let frames = moving(1), shots = 0;
  const hand = new Hand(async (method, params) => {
    if (method === "Page.captureScreenshot") { shots += 1; return { data: "" }; }
    const value = await runInNewContext(String(params!.expression), {
      document: { getAnimations: () => frames },
      performance,
      requestAnimationFrame: (work: (now: number) => void) => setTimeout(() => work(performance.now()), 1),
    });
    return { result: { value } };
  }, dir + "/");
  const movingShot = hand.picture("moving");
  await new Promise(done => setTimeout(done, 40));
  assert.equal(shots, 0, "the picture was taken while the transition ran");
  frames = [];
  await movingShot;
  assert.equal(shots, 1);
  frames = moving(Infinity);
  const began = Date.now();
  await hand.picture("turning");
  assert.ok(Date.now() - began < 500, "an endless animation held the picture");
  frames = moving(1);
  await hand.picture("stuck");
  assert.equal(shots, 3, "a finite animation that never ends still yields its picture");
  await rm(dir, { recursive: true, force: true });
});

function makeDomHand(step: (tick: number) => {
  disabled?: boolean;
  coveredBy?: string;
  beside: boolean;
  rect?: { left: number; top: number; width: number; height: number };
}, patience = 600) {
  let tick = 0;
  const clicks: { type: string; x: number; y: number }[] = [];
  const hand = new Hand(async (method, params) => {
    if (method === "Input.dispatchMouseEvent") {
      clicks.push({ type: String(params!.type), x: Number(params!.x), y: Number(params!.y) });
      return {};
    }
    const now = step(tick++);
    const rect = now.rect ?? { left: 100, top: 200, width: 80, height: 30 };
    const target = {
      tagName: "BUTTON",
      innerText: "Export",
      getClientRects: () => [rect],
      scrollIntoView: () => {},
      contains: (other: unknown) => other === target,
      closest: (selector: string) => now.disabled && selector.includes(":disabled") ? target : null,
      getAttribute: () => "",
    };
    const cover = now.coveredBy ? {
      tagName: "DIV",
      innerText: now.coveredBy,
      getClientRects: () => [rect],
      contains: () => false,
      closest: () => cover,
      getAttribute: (name: string) => name === "class" ? "orbit-toast-text" : "",
    } : null;
    const document = {
      querySelector: () => target,
      elementFromPoint: () => cover ?? target,
      __beside: now.beside,
    };
    const value = await runInNewContext(String(params!.expression), { document });
    return { result: { value } };
  }, undefined, patience);
  return { hand, clicks };
}

test("reachBeside sees a companion notice alongside a clear, settled target", async () => {
  const { hand, clicks } = makeDomHand(() => ({ beside: true }));
  const got = await hand.reachBeside("Export", () => document.querySelector("button"), [], () => (document as any).__beside);
  assert.deepEqual(got, { waited: "", seen: true });
  assert.equal(clicks.length, 2);
});

test("reachBeside reports missing overlap when the notice expires before a disabled target enables", async () => {
  const { hand, clicks } = makeDomHand(tick => tick < 4 ? { disabled: true, beside: true } : { disabled: false, beside: false });
  const got = await hand.reachBeside("Export", () => document.querySelector("button"), [], () => (document as any).__beside);
  assert.deepEqual(got, { waited: "", seen: false });
  assert.equal(clicks.length, 2);
});

test("reachBeside distinguishes an obstructed target that later clears from missing overlap", async () => {
  const { hand, clicks } = makeDomHand(tick => tick < 4 ? { coveredBy: "Done: Undo", beside: true } : { beside: false });
  const got = await hand.reachBeside("Export", () => document.querySelector("button"), [], () => (document as any).__beside);
  assert.match(got.waited, /Done: Undo.*lies over it/);
  assert.equal(got.seen, true);
  assert.equal(clicks.length, 2);
});

test("reachBeside rejects when the target stays covered until timeout", async () => {
  const { hand, clicks } = makeDomHand(() => ({ coveredBy: "Done: Undo", beside: true }), 220);
  await assert.rejects(
    () => hand.reachBeside("Export", () => document.querySelector("button"), [], () => (document as any).__beside),
    /Export: not pressed, .*Done: Undo.*lies over it/,
  );
  assert.equal(clicks.length, 0);
});

test("picture creates a trailing-slash shot directory before writing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-hand-pic-"));
  try {
    const hand = new Hand(async method => method === "Runtime.evaluate" ? { result: { value: undefined } } : { data: Buffer.from("png").toString("base64") }, join(dir, "shots") + "/");
    await hand.picture("1-first-page");
    assert.equal(existsSync(join(dir, "shots", "1-first-page.png")), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
