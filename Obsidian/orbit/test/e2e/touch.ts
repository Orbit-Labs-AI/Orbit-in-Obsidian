import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "esbuild";
import type { Finding } from "../kit/visual/inspect.ts";
import type { WalkSession } from "./hand.ts";
import { Hand } from "./hand.ts";

export type TouchStep = readonly [name: string, run: (hand: Touch) => Promise<void>];
const sizes = { phone: [390, 844], tablet: [820, 1180], split: [507, 1180] } as const;
type Form = keyof typeof sizes;

const packageRoot = resolve(import.meta.dirname, "../..");
let visualProbePromise: Promise<string> | null = null;

function visualProbeBundle(): Promise<string> {
  if (!visualProbePromise) {
    visualProbePromise = build({
      absWorkingDir: packageRoot,
      stdin: {
        contents: `
          export { inspect } from "./test/kit/visual/inspect.ts";
          export { orbitFullTextOf, orbitInspectOptions } from "./test/kit/visual/orbit.ts";
        `,
        resolveDir: packageRoot,
        loader: "ts",
      },
      bundle: true,
      write: false,
      platform: "browser",
      format: "iife",
      globalName: "__orbitVisual",
      target: "es2022",
    }).then(result => result.outputFiles[0]!.text);
  }
  return visualProbePromise;
}

export async function ensureVisualProbe(hand: Hand, app: WalkSession) {
  if (await hand.run(() => "__orbitVisual" in window)) return;
  const source = await visualProbeBundle();
  const res = (await app.host.cdp!.send("Runtime.evaluate", { expression: source, returnByValue: true })) as {
    exceptionDetails?: { text?: string; exception?: { description?: string } };
  };
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "visual probe load failed");
  }
}

interface KnownTouchGeometry {
  readonly finding: string;
  readonly code: Finding["code"];
  readonly target: string;
  readonly related?: string;
}

const KNOWN_TOUCH_GEOMETRY: readonly KnownTouchGeometry[] = [
  { finding: "ui-130", code: "control-overlap", target: "h2.orbit-dialog-title", related: "div.orbit-dialog-controls" },
  { finding: "ui-130", code: "control-overlap", target: "div.orbit-dialog-controls", related: "h2.orbit-dialog-title" },
  { finding: "ui-131", code: "target-too-small", target: "div.orbit-list-cell>span.orbit-editable-word" },
  { finding: "ui-131", code: "target-too-small", target: "span.orbit-list-fact>span.orbit-editable-word" },
  { finding: "ui-131", code: "control-overlap", target: "orbit-path-step", related: "span.orbit-editable-word" },
  { finding: "ui-131", code: "control-overlap", target: "span.orbit-editable-word", related: "orbit-path-step" },

];

export function isKnownTouchGeometry(hit: { readonly code: Finding["code"]; readonly target: string; readonly related?: string }): boolean {
  return KNOWN_TOUCH_GEOMETRY.some(rule =>
    rule.code === hit.code
    && hit.target.includes(rule.target)
    && (!rule.related || Boolean(hit.related?.includes(rule.related))));
}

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
  readonly #app: WalkSession;
  readonly #issues: string[] = [];
  readonly #geometrySeen = new Set<string>();
  #geometryMs = 0;
  #geometryRuns = 0;
  #width = 0;
  #height = 0;

  constructor(app: WalkSession) {
    const pictures = process.env.ORBIT_APP_PICTURES;
    super((method, params) => app.host.cdp!.send(method, params), pictures && join(pictures, "touch-"));
    this.#app = app;
  }

  async #dismissEmulationMoveNotice() {
    const buttonPoint = await this.run(async () => {
      const deadline = performance.now() + 1200;
      const findButton = () => {
        for (const notice of document.querySelectorAll<HTMLElement>(".notice")) {
          const text = notice.textContent ?? "";
          if (!text.includes("Did this vault move here from") && !text.includes("此仓库是从")) continue;
          const btn = [...notice.querySelectorAll<HTMLButtonElement>("button")].find(
            el => !el.classList.contains("mod-cta") && el.getClientRects().length > 0,
          );
          if (btn) {
            const r = btn.getBoundingClientRect();
            return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
          }
        }
        return null;
      };
      let prev = "";
      let stable = 0;
      while (performance.now() < deadline) {
        const hit = findButton();
        if (hit) {
          const sig = `${hit.x},${hit.y}`;
          stable = sig === prev ? stable + 1 : 0;
          prev = sig;
          if (stable >= 2) return hit;
        }
        await new Promise(done => setTimeout(done, 60));
      }
      return findButton();
    });
    if (!buttonPoint) return;
    await this.click(buttonPoint.x, buttonPoint.y);
    await this.until("emulation move notice dismissed", () =>
      ![...document.querySelectorAll<HTMLElement>(".notice")].some(el => {
        const text = el.textContent ?? "";
        return text.includes("Did this vault move here from") || text.includes("此仓库是从");
      }));
  }

  async geometry(label: string, hintSelector?: string) {
    await ensureVisualProbe(this, this.#app);
    await this.run((hintSelector: string | null) => new Promise<void>(done => {
      const SURFACE = ".orbit-dialog, .modal.mod-settings .vertical-tab-content, .orbit-page";
      let prev = "";
      let stable = 0;
      const end = performance.now() + 900;
      const tick = () => {
        const target = hintSelector ? document.querySelector<HTMLElement>(hintSelector) : null;
        const surface = (target?.closest<HTMLElement>(SURFACE))
          ?? ([...document.querySelectorAll<HTMLElement>(SURFACE)].reverse().find(el => el.getClientRects().length > 0))
          ?? null;
        if (!surface) { done(); return; }
        const sliding = surface.classList.contains("is-sliding") || Boolean(surface.closest(".is-sliding"));
        const r = surface.getBoundingClientRect();
        const sig = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`;
        if (!sliding && sig === prev) {
          stable += 1;
          if (stable >= 2) { done(); return; }
        } else {
          stable = 0;
          prev = sig;
        }
        if (performance.now() >= end) { done(); return; }
        setTimeout(() => requestAnimationFrame(tick), 40);
      };
      requestAnimationFrame(tick);
    }), hintSelector ?? null);
    const result = await this.run((hintSelector: string | null) => {
      const SURFACE = ".orbit-dialog, .modal.mod-settings .vertical-tab-content, .orbit-page";
      const target = hintSelector ? document.querySelector<HTMLElement>(hintSelector) : null;
      const surface = (target?.closest<HTMLElement>(SURFACE))
        ?? ([...document.querySelectorAll<HTMLElement>(SURFACE)].reverse().find(el => el.getClientRects().length > 0))
        ?? null;
      if (!surface) {
        return { ms: 0, surface: "", findings: [] as Array<{ code: Finding["code"]; target: string; related?: string; message: string }> };
      }
      const vis = (window as any).__orbitVisual;
      const t0 = performance.now();
      const found: Finding[] = vis.inspect(surface, vis.orbitInspectOptions({ mode: "touch", maxFindings: 50, maxPerCode: 15 }));
      const ms = performance.now() - t0;
      return {
        ms,
        surface: surface.className,
        findings: found.map(f => ({
          code: f.code,
          target: f.target.selector,
          ...(f.related ? { related: f.related.selector } : {}),
          message: f.message,
        })),
      };
    }, hintSelector ?? null);
    if (!result.surface) return;
    this.#geometryRuns += 1;
    this.#geometryMs += result.ms;
    let added = false;
    for (const hit of result.findings) {
      if (isKnownTouchGeometry(hit)) continue;
      const key = `${this.#width}x${this.#height}|${hit.code}|${hit.target}|${hit.related ?? ""}`;
      if (this.#geometrySeen.has(key)) continue;
      this.#geometrySeen.add(key);
      this.#issues.push(`${label} [${this.#width}x${this.#height}]: geometry ${hit.code}: ${hit.message}`);
      added = true;
    }
    if (added) await this.picture("geometry-" + this.#issues.length);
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

  async device() {
    await this.until("Android phone", () => document.body.classList.contains("is-phone") && navigator.maxTouchPoints > 0 && typeof (window as any).require === "undefined");
    [this.#width, this.#height] = await this.run(() => [innerWidth, innerHeight] as const);
  }

  async emulate(form: Form) {
    const [width, height] = sizes[form === "split" ? "tablet" : form];
    await this.#size(width, height);
    const before = await this.run(() => performance.timeOrigin);
    await this.run(() => { setTimeout(() => (window as any).app.emulateMobile(true), 0); });
    await this.#ready(before);
    await this.until("Obsidian's device form", kind => document.body.classList.contains("is-" + kind), form === "phone" ? "phone" : "tablet");
    await this.#dismissEmulationMoveNotice();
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
    await this.run(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    await this.geometry(label + " (after)");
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
    cdp.on("Inspector.targetCrashed", () => crashed.resolve());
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
    await this.#opened(before);
    await this.#size(this.#width, this.#height);
    await this.#ready(before);
  }

  /** The workspace of the page that came back has its layout, so that changing the viewport can't meet an empty one. */
  async #opened(before: number) {
    await this.#app.host.waitFor(origin => {
      const { app } = window as any;
      return performance.timeOrigin !== origin && !!app?.workspace?.layoutReady;
    }, [before], { label: "the mobile workspace after reload", interval: 100, timeout: 15_000 });
  }

  async #check(label: string, selector: string, target: boolean) {
    await this.until(label, s => document.querySelector(s)?.getClientRects().length, selector);
    await this.run(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    const problem = await this.run(inspect, selector, target, await this.run(room));
    if (problem) {
      this.#issues.push(label + ": " + problem);
      await this.picture("layout-" + this.#issues.length);
    }
    await this.geometry(label, selector);
  }

  target(label: string, selector: string) { return this.#check(label, selector, true); }
  visible(label: string, selector: string) { return this.#check(label, selector, false); }
  async verify() {
    console.log(`Touch geometry inspect: ${this.#geometryRuns} checks, ${Math.round(this.#geometryMs)} ms added`);
    assert.ok(!this.#issues.length, this.#issues.join("\n"));
  }
}
