import type { Profiler } from "node:inspector";
import { stepsIn } from "../../kit/steps.ts";

/** One window that a proof looks at and works in: a page of Chrome or a window of the real Obsidian. */
export type Send = (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
type Point = { readonly x: number; readonly y: number };
const MODIFIERS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
const CODES: Record<string, number> = { Enter: 13, Escape: 27, Tab: 9, " ": 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, PageUp: 33, PageDown: 34, Backspace: 8 };

export class Screen {
  readonly send: Send;
  /** Closes the window and gives its memory back. */
  readonly close: () => Promise<unknown>;
  constructor(send: Send, close: () => Promise<unknown> = async () => {}) { this.send = send; this.close = close; }

  /** Runs a function in the window. It takes and gives plain data. */
  async run<A extends unknown[], R>(work: (...args: A) => R, ...args: A): Promise<Awaited<R>> {
    const answer = await this.send("Runtime.evaluate", { expression: `(${work.toString()})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true });
    const { result, exceptionDetails } = answer as { result: { value: unknown }; exceptionDetails?: { text: string; exception?: { description?: string } } };
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value as Awaited<R>;
  }

  /** Until what was started now has been drawn. */
  async rest(ms = 0) {
    await this.run((ms: number) => new Promise<void>(done => setTimeout(() => requestAnimationFrame(() => setTimeout(done)), ms)), ms);
  }

  /** `Shift+ArrowRight`, `Escape`, `a`. */
  async key(name: string) {
    const parts = name.split("+"), key = parts.pop()!, modifiers = parts.reduce((sum, part) => sum + MODIFIERS[part as keyof typeof MODIFIERS], 0);
    const code = CODES[key] ?? key.toUpperCase().charCodeAt(0), text = key.length === 1 && !modifiers ? key : key === "Enter" && !modifiers ? "\r" : undefined;
    await this.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: code, modifiers, ...text ? { text } : {} });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, windowsVirtualKeyCode: code, modifiers });
  }

  async type(text: string) { await this.send("Input.insertText", { text }); }

  /** Characters that an input method has not settled yet, and the key that belongs to it. */
  async compose(text: string) { await this.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length }); }

  async mouse(type: "mouseMoved" | "mousePressed" | "mouseReleased", { x, y }: Point, clickCount = 1) {
    await this.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mouseReleased" ? 0 : type === "mousePressed" ? 1 : 0, clickCount });
  }
  async move(at: Point) { await this.mouse("mouseMoved", at); }
  async click(at: Point) { await this.move(at); await this.mouse("mousePressed", at); await this.mouse("mouseReleased", at); }
  async drag(from: Point, to: Point, { drop = true, steps = 6 } = {}) {
    await this.move(from);
    await this.mouse("mousePressed", from);
    for (let step = 1; step <= steps; step += 1) await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x + (to.x - from.x) * step / steps, y: from.y + (to.y - from.y) * step / steps, button: "left", buttons: 1 });
    if (drop) await this.mouse("mouseReleased", to);
  }
  async touch(type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", at?: Point) { await this.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [] }); }

  /** The middle of an element, after it was scrolled into view. */
  async at(selector: string, index = 0): Promise<Point> {
    return this.run((selector: string, index: number) => {
      const element = document.querySelectorAll(selector)[index];
      if (!element) throw new Error(`not there: ${selector} [${index}]`);
      element.scrollIntoView({ block: "nearest", inline: "nearest" });
      const box = element.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, selector, index);
  }

  async size(width: number, height: number, touch = false) {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: touch });
    await this.send("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
  }
  async media(features: Readonly<Record<string, string>>) {
    await this.send("Emulation.setEmulatedMedia", { features: Object.entries(features).map(([name, value]) => ({ name, value })) });
  }

  /** What the engine itself still holds after it has thrown away all that nobody needs. */
  async held() {
    for (let round = 0; round < 3; round += 1) await this.send("HeapProfiler.collectGarbage");
    const { nodes, jsEventListeners } = await this.send("Memory.getDOMCounters") as { nodes: number; jsEventListeners: number };
    return { nodes, listeners: jsEventListeners };
  }

  /** How many objects of a kind are alive in this window, such as ResizeObserver. */
  async alive(kind: "ResizeObserver" | "IntersectionObserver" | "MutationObserver") {
    await this.send("HeapProfiler.collectGarbage");
    const { result } = await this.send("Runtime.evaluate", { expression: `${kind}.prototype` }) as { result: { objectId: string } };
    const { objects } = await this.send("Runtime.queryObjects", { prototypeObjectId: result.objectId }) as { objects: { objectId: string } };
    const { result: length } = await this.send("Runtime.callFunctionOn", { objectId: objects.objectId, functionDeclaration: "function () { return this.length }", returnByValue: true }) as { result: { value: number } };
    await this.send("Runtime.releaseObject", { objectId: objects.objectId });
    return length.value;
  }

  /** As `countSteps` of the test kit, for what runs in this window. */
  async countSteps() {
    const take = async () => stepsIn((await this.send("Profiler.takePreciseCoverage") as { result: Profiler.ScriptCoverage[] }).result);
    await this.send("Profiler.enable");
    await this.send("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
    await take();
    return take;
  }

  async picture(): Promise<Buffer> {
    const { data } = await this.send("Page.captureScreenshot", { format: "png" }) as { data: string };
    return Buffer.from(data, "base64");
  }
}
