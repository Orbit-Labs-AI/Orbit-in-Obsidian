import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { OrbitAppSession } from "./app.ts";
import { Hand } from "./hand.ts";

export type TouchStep = readonly [name: string, run: (hand: Touch) => Promise<void>];
const sizes = { phone: [390, 844], tablet: [820, 1180], split: [507, 1180] } as const;
type Form = keyof typeof sizes;

function room() {
  const css = getComputedStyle(document.body);
  const px = (side: string) => parseFloat(css.getPropertyValue("--safe-area-inset-" + side)) || 0;
  const keyboard = parseFloat(css.getPropertyValue("--keyboard-height")) || 0;
  const view = visualViewport;
  return {
    left: Math.max(px("left"), view?.offsetLeft ?? 0),
    top: Math.max(px("top"), view?.offsetTop ?? 0),
    right: Math.min(innerWidth - px("right"), view ? view.offsetLeft + view.width : innerWidth),
    bottom: Math.min(innerHeight - Math.max(px("bottom"), keyboard), view ? view.offsetTop + view.height : innerHeight),
  };
}

function inspect(selector: string, target: boolean, safe: ReturnType<typeof room>) {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element?.getClientRects().length) return "not visible: " + selector;
  const content = document.createRange();
  content.selectNodeContents(element);
  const { left, top, right, bottom, width, height } = (target || !element.textContent ? element : content).getBoundingClientRect();
  const x = left + width / 2, y = top + height / 2;
  const box = [left, top, right, bottom].map(Math.round).join(",");
  if (left < safe.left || top < safe.top || right > safe.right || bottom > safe.bottom)
    return `cut off: [${box}], usable [${safe.left},${safe.top},${safe.right},${safe.bottom}]`;
  if (target && element.closest(":disabled, [inert], [aria-disabled=true]")) return "disabled";
  for (const [a, b] of [[x, y], [left + 1, y], [right - 1, y], [x, top + 1], [x, bottom - 1]] as const) {
    const front = document.elementFromPoint(a, b);
    if (!front || !element.contains(front)) return `covered by ${front?.className || front?.tagName || "the window edge"} at ${Math.round(a)},${Math.round(b)}`;
  }
  if (target && (width < 44 || height < 44)) {
    const hit = (a: number, b: number) => a >= safe.left && a < safe.right && b >= safe.top && b < safe.bottom && element.contains(document.elementFromPoint(a, b));
    if (width < 44 && !(hit(x - 21.99, y) && hit(x + 21.99, y)) || height < 44 && !(hit(x, y - 21.99) && hit(x, y + 21.99)))
      return `under 44 px: ${Math.round(width)} by ${Math.round(height)}`;
  }
  return null;
}

export class Touch extends Hand {
  readonly #app: OrbitAppSession;
  readonly #issues: string[] = [];
  #width = 0;
  #height = 0;

  constructor(app: OrbitAppSession) {
    const pictures = process.env.ORBIT_APP_PICTURES;
    super((method, params) => app.host.cdp!.send(method, params), pictures && join(pictures, "touch-"));
    this.#app = app;
  }

  async #size(width: number, height: number) {
    this.#width = width;
    this.#height = height;
    const cdp = this.#app.host.cdp!;
    const screenOrientation = width > height ? { type: "landscapePrimary", angle: 90 } : { type: "portraitPrimary", angle: 0 };
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true, screenOrientation });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  }

  async #ready(before: number) {
    await this.#app.host.waitFor(origin => {
      const { app } = window as any;
      return performance.timeOrigin !== origin && app?.isMobile && app.workspace?.layoutReady &&
        !!app.plugins?.plugins?.orbit?.running && !!app.commands?.commands["orbit:config.open"];
    }, [before], { label: "Orbit in mobile Obsidian after reload", interval: 100, timeout: 15_000 });
    await this.#sized();
  }

  async #sized() {
    await this.until("the touch viewport", (width, height) => innerWidth === width && innerHeight === height &&
      Math.round(visualViewport!.width) === width && Math.round(visualViewport!.height) === height &&
      matchMedia("(hover: none)").matches && navigator.maxTouchPoints > 0, this.#width, this.#height);
    console.log("Touch viewport:", this.#width, this.#height, "usable:", await this.run(room));
  }

  async emulate(form: Form) {
    const [width, height] = sizes[form === "split" ? "tablet" : form];
    await this.#size(width, height);
    const before = await this.run(() => performance.timeOrigin);
    await this.run(() => { setTimeout(() => (window as any).app.emulateMobile(true), 0); });
    await this.#ready(before);
    await this.until("Obsidian's device form", kind => document.body.classList.contains("is-" + kind), form === "phone" ? "phone" : "tablet");
    if (form === "split") {
      await this.#size(...sizes.split);
      await this.#sized();
    }
  }

  async turn() {
    await this.#size(this.#height, this.#width);
    await this.#sized();
  }

  async command(name: string) {
    const id = "orbit:" + name;
    await this.until(id, key => (window as any).app.commands.commands[key], id);
    assert.ok(await this.run(key => (window as any).app.commands.executeCommandById(key), id), id + " refused");
  }

  async dismiss(selector: string) {
    await this.key("Escape", "Escape", 27);
    await this.until("dismiss " + selector, s => !document.querySelector(s), selector);
  }

  async #finger(selector: string) {
    const { x, y } = await this.point(selector, s => document.querySelector(s), selector);
    const { left, top, right, bottom } = await this.run(room);
    assert.ok(x >= left && x < right && y >= top && y < bottom, selector + " is behind the keyboard or a screen inset");
    return { x, y, gestureSourceType: "touch" };
  }

  async tap(selector: string, duration = 50) {
    await this.#app.host.cdp!.send("Input.synthesizeTapGesture", { ...await this.#finger(selector), duration });
  }

  longPress(selector: string) { return this.tap(selector, 900); }

  async swipe(selector: string, xDistance: number, yDistance: number) {
    await this.#app.host.cdp!.send("Input.synthesizeScrollGesture", { ...await this.#finger(selector), xDistance, yDistance, preventFling: true });
  }

  async action<A extends unknown[]>(selector: string, label: string, effect: (...args: A) => boolean, ...args: A) {
    await this.target(label, selector);
    assert.ok(!await this.run(effect, ...args), label + ": already true before the tap");
    await this.tap(selector);
    await this.until(label + " (no response to tap)", effect, ...args);
  }

  async keyboard(height: number) {
    await this.run(height => {
      const tell = (when: string) => window.dispatchEvent(Object.assign(new Event("keyboard" + when + (height ? "Show" : "Hide")), { keyboardHeight: height }));
      tell("Will");
      for (const el of [document.documentElement, document.body]) {
        if (height) el.style.setProperty("--keyboard-height", height + "px");
        else el.style.removeProperty("--keyboard-height");
      }
      tell("Did");
    }, height);
  }

  async write(selector: string, words: string) {
    await this.tap(selector);
    await this.until(selector + " has focus", s => document.querySelector(s)?.contains(document.activeElement), selector);
    await this.keyboard(336);
    await this.type(words);
  }

  async killAndReturn(typed: number, age: number) {
    const cdp = this.#app.host.cdp!, before = await this.run(() => performance.timeOrigin);
    await cdp.send("Inspector.enable");
    const crashed = Promise.withResolvers<void>();
    cdp.on("Inspector.targetCrashed", crashed.resolve);
    const remaining = age - (performance.now() - typed);
    if (remaining > 0) await delay(remaining);
    console.log("Page.crash after typing (ms):", Math.round(performance.now() - typed));
    const timeout = setTimeout(() => crashed.reject(new Error("No Inspector.targetCrashed after Page.crash")), 5000);
    try {
      void cdp.send("Page.crash", {}, 5000).catch(crashed.reject);
      await crashed.promise;
    } finally {
      clearTimeout(timeout);
    }
    await cdp.send("Page.reload");
    await this.#size(this.#width, this.#height);
    await this.#ready(before);
  }

  async #check(label: string, selector: string, target: boolean) {
    await this.until(label, s => document.querySelector(s)?.getClientRects().length, selector);
    await this.run(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    const problem = await this.run(inspect, selector, target, await this.run(room));
    if (problem) {
      this.#issues.push(label + ": " + problem);
      await this.picture("layout-" + this.#issues.length);
    }
  }

  target(label: string, selector: string) { return this.#check(label, selector, true); }
  visible(label: string, selector: string) { return this.#check(label, selector, false); }
  async verify() { assert.ok(!this.#issues.length, this.#issues.join("\n")); }
}
