import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { build } from "esbuild";
import { Cdp } from "../../../orbit-collab-core/e2e/host.mjs";
import { packGuide } from "../../scripts/guide-pack.ts";
import { hostPackages } from "../../scripts/policy.ts";
import type { OrbitAppSession } from "./app.ts";

const dir = resolve(import.meta.dirname, "../..");

export const MOD = process.platform === "darwin" ? 4 : 2;
export const modulesIndex = /modules[\\/]index\.ts$/;

/** Orbit as it is built, with the modules of a test in place of its own, or `beside` them, where one with the same name takes the place of the real one. Whatever else the list of modules gives stays. */
export async function installWith(folder: string, modules: string, name = "modules", beside = false, workers: Readonly<Record<string, string>> = {}) {
  await writeFile(join(folder, "main.js"), await sampleBundle(modules, name, beside, { workers }));
}

export async function sampleBundle(modules: string, name: string, beside: boolean, options: {
  readonly guide?: ReturnType<typeof packGuide>;
  readonly minify?: boolean;
  readonly workers?: Readonly<Record<string, string>>;
} = {}) {
  const registry = resolve(dir, "src/modules/index.ts");
  const samePath = (a: string, b: string) => {
    const left = resolve(a).replaceAll("\\", "/"), right = resolve(b).replaceAll("\\", "/");
    return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
  };
  let stood = false;
  const { outputFiles } = await build({
    absWorkingDir: dir, entryPoints: ["src/main.ts"], bundle: true, platform: "browser", format: "cjs", target: "es2022", write: false, outdir: "x",
    minify: options.minify ?? false,
    supported: { "dynamic-import": false }, external: [...hostPackages, "electron", "node:*"], define: { ORBIT_WORKERS: JSON.stringify(options.workers ?? {}), ORBIT_GUIDE: JSON.stringify(options.guide ?? packGuide(resolve(dir, "../.."))) },
    plugins: [{ name: "sample", setup: it => {
      it.onLoad({ filter: /\.jsonl$/ }, async ({ path }) => ({ contents: `export default [${(await readFile(path, "utf8")).trim().split("\n").join(",")}]`, loader: "js" }));
      it.onLoad({ filter: modulesIndex }, ({ path, suffix }) => {
        if (suffix || !samePath(path, registry)) return undefined;
        stood = true;
        return { contents: `export * from "./index.ts?own"; import { ${name} as given } from ${JSON.stringify(modules)};${beside ? ' import { modules as own } from "./index.ts?own";' : ""} export const modules = [${beside ? "...own.filter(one => !given.some(other => other.of.id === one.of.id)), " : ""}...given];`, resolveDir: join(dir, "src/modules"), loader: "ts" };
      });
    } }],
  });
  if (!stood) throw new Error("sampleBundle did not replace " + registry);
  return outputFiles[0]!.contents;
}

export type Send = (method: string, params?: Record<string, unknown>) => Promise<any>;
/** One window: what is seen there, and what a hand does there. */
export class Hand {
  readonly #send: Send;
  readonly #shots: string | undefined;
  readonly #patience: number;
  /** `shots`: the folder for pictures and how their names begin; without it none are taken. `patience`: how many ms to wait for what should come. */
  constructor(send: Send, shots?: string, patience = 8000) { this.#send = send; this.#shots = shots ?? (process.env.ORBIT_APP_PICTURES && join(process.env.ORBIT_APP_PICTURES, "step-")); this.#patience = patience; }
  async #evaluate(expression: string) {
    const { result, exceptionDetails } = await this.#send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  async run<A extends unknown[], T>(work: (...all: A) => T, ...all: A): Promise<Awaited<T>> { return this.#evaluate(`(${work})(...${JSON.stringify(all)})`); }
  async until<A extends unknown[]>(label: string, test: (...all: A) => unknown, ...all: A) {
    const probe = `Promise.resolve((${test})(...${JSON.stringify(all)})).then(Boolean)`;
    for (const end = Date.now() + this.#patience; Date.now() < end; await new Promise(done => setTimeout(done, 60))) if (await this.#evaluate(probe)) return;
    throw new Error(`${label}: ${(await this.run(() => document.body.innerText)).slice(-900)}`);
  }
  async press(label: string, words: string, button: "left" | "right" = "left", which = -1) {
    const find = (words: string, which: number) => {
      const all = [...document.querySelectorAll<HTMLElement>("button, [role=button], [role^=menuitem], [role=option], .menu-item, .nav-file-title, .side-dock-ribbon-action, .suggestion-item")];
      const found = all.filter(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)).at(which);
      if (!found) return null;
      const { left, top, width, height } = found.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    };
    await this.until(`${label}: no "${words}"`, find, words, which);
    let at = await this.run(find, words, which);
    for (let still = 0, turn = 0; still < 2 && turn < 60; turn += 1) {
      await new Promise(done => setTimeout(done, 60));
      const next = await this.run(find, words, which);
      still = next && at && next.x === at.x && next.y === at.y ? still + 1 : 0;
      at = next;
    }
    if (!at) throw new Error(`${label}: "${words}" went away`);
    const { x, y } = at;
    await this.click(x, y, button);
  }
  /** Presses the middle of what `find` gives (of its first line), once it rests, can be used and is what a person sees there. What stays covered isn't pressed, and the error names what covers it. Gives back what lay over it until then. */
  async reach<A extends unknown[]>(label: string, find: (...all: A) => Element | null | undefined, ...all: A) {
    const { x, y, waited } = await this.#point(label, find, all);
    await this.click(x, y);
    return waited;
  }
  /** The button at the right of a row of the settings, which the name of the row tells from the others. */
  pressRow(name: string) {
    return this.reach("the button of " + name, name => [...document.querySelectorAll<HTMLElement>(".orbit-setting-row, .orbit-setting-state")]
      .find(row => row.getClientRects().length && row.querySelector<HTMLElement>(".orbit-setting-row-name, .orbit-setting-state-name")?.innerText.trim() === name)?.querySelector("button"), name);
  }
  async reachBeside<A extends unknown[], B extends unknown[]>(label: string, find: (...all: A) => Element | null | undefined, all: A, beside: (...args: B) => unknown, ...args: B) {
    const { x, y, waited, seen } = await this.#point(label, find, all, { test: beside, args });
    await this.click(x, y);
    return { waited, seen };
  }
  protected point<A extends unknown[]>(label: string, find: (...all: A) => Element | null | undefined, ...all: A) {
    return this.#point(label, find, all);
  }
  async #point<A extends unknown[], B extends unknown[]>(label: string, find: (...all: A) => Element | null | undefined, all: A, beside?: { test: (...args: B) => unknown; args: B }) {
    const spot = (found: Element | null | undefined, check?: () => unknown) => {
      if (!found?.getClientRects().length) return null;
      found.scrollIntoView({ block: "nearest" });
      const { left, top, width, height } = found.getClientRects()[0]!, x = left + width / 2, y = top + height / 2, seen = document.elementFromPoint(x, y);
      const off = seen && !found.contains(seen) && !seen.contains(found) ? `<${seen.tagName.toLowerCase()} class="${seen.getAttribute("class") ?? ""}"> "${(seen.closest<HTMLElement>("[class*=toast], .notice, [role=dialog], .modal") ?? seen as HTMLElement).innerText?.replace(/\s+/g, " ").slice(0, 120)}" lies over it` : !seen ? "it is outside the window" : found.closest(":disabled, [aria-disabled=true]") || !found.contains(seen) ? "it takes no press" : "";
      return { x, y, off, beside: check ? Boolean(check()) : true };
    };
    const besideExpr = beside ? `() => (${beside.test})(...${JSON.stringify(beside.args)})` : "undefined";
    const look = (): Promise<{ x: number; y: number; off: string; beside: boolean } | null> => this.#evaluate(`(${spot})((${find})(...${JSON.stringify(all)}), ${besideExpr})`);
    let at = await look(), rests = 0, waited = "", seen: boolean | null = null;
    for (const end = Date.now() + this.#patience; Date.now() < end && !(rests >= 2 && at && !at.off);) {
      await new Promise(done => setTimeout(done, 60));
      const next = await look();
      rests = next && at && next.x === at.x && next.y === at.y ? rests + 1 : 0;
      at = next;
      if (rests >= 2 && at?.off.endsWith("lies over it")) waited = at.off;
      if (seen === null && rests >= 2 && at && (!at.off || at.off.endsWith("lies over it"))) seen = at.beside;
    }
    if (!at || at.off || rests < 2) throw new Error(`${label}: not pressed, ${at ? at.off || "it doesn't come to rest" : "it isn't there"}`);
    return { x: at.x, y: at.y, waited, seen: seen ?? at.beside };
  }
  async click(x: number, y: number, button: "left" | "right" = "left") {
    for (const type of ["mousePressed", "mouseReleased"]) await this.#send("Input.dispatchMouseEvent", { type, x, y, button, clickCount: 1 });
  }
  async clickOn(selector: string) {
    const { left, top, height } = await this.run(selector => document.querySelector(selector)!.getBoundingClientRect().toJSON(), selector) as DOMRect;
    await this.click(left + 12, top + height / 2);
  }
  async pageTool(id: string) {
    const direct = await this.run(id => {
      const root = (window as any).app.workspace.activeLeaf.view.contentEl as HTMLElement;
      const tool = root.querySelector<HTMLElement>(`[data-tool="${id}"] > button`);
      if (tool?.getClientRects().length) { tool.click(); return true; }
      root.querySelector<HTMLElement>(".orbit-page-more button")!.click();
      return false;
    }, id);
    if (direct) return;
    const selector = `.orbit-menu-line[data-line="${id}"]`;
    await this.until(id, selector => document.querySelector(selector), selector);
    await this.clickOn(selector);
  }
  async focusPageTitle() {
    await this.run(() => {
      const app = (window as any).opener?.app ?? (window as any).app;
      const root = app.workspace.activeLeaf.view.contentEl as HTMLElement;
      if (root.querySelector("[data-finding] .orbit-page-find")) {
        const hadStop = root.hasAttribute("tabindex");
        if (!hadStop) root.tabIndex = -1;
        root.focus();
        if (!hadStop) root.removeAttribute("tabindex");
      }
      root.querySelector<HTMLElement>(".orbit-page-title button")!.focus();
    });
  }
  async searchPage() {
    await this.focusPageTitle();
    await this.key("/", "Slash", 191);
    await this.until("search has focus", () => document.activeElement?.matches(".orbit-page-find input"));
  }
  async key(key: string, code = key, windowsVirtualKeyCode = 0, modifiers = 0) {
    const text = key === "Enter" ? { text: "\r" } : {};
    for (const type of ["keyDown", "keyUp"]) await this.#send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers, ...type === "keyDown" ? text : {} });
  }
  async type(text: string) { await this.#send("Input.insertText", { text }); }
  async failure(expected: string, error: unknown) {
    const at = error instanceof Error ? error.stack?.split("\n").find(line =>
      line.includes("/test/") && !line.includes("/e2e/hand.ts:") && !line.includes("/package/kit.ts:"))?.trim() : undefined;
    const message = String(error instanceof Error ? error.message : error).slice(0, 1200);
    const name = "wrong-" + expected.replace(/[^a-zA-Z0-9-]+/g, "-").slice(0, 75);
    const [seen, picture] = await Promise.allSettled([
      this.run(() => {
        const place = [...document.querySelectorAll<HTMLElement>("[role=dialog], .modal, .orbit-page, .orbit-dialog")]
          .filter(node => node.getClientRects().length).at(-1) ?? document.body;
        const buttons = [...place.querySelectorAll<HTMLElement>("button, [role=button], [role=tab]")]
          .filter(node => node.getClientRects().length)
          .map(node => node.getAttribute("aria-label") || node.innerText).filter(Boolean);
        const view = document.querySelector(".workspace-leaf.mod-active [data-type]")?.getAttribute("data-type");
        return { view, text: place.innerText.replace(/\s+/g, " ").slice(0, 800), buttons: buttons.slice(0, 40) };
      }),
      this.picture(name),
    ]);
    const actual = seen.status === "fulfilled" ? seen.value : { unavailable: String(seen.reason) };
    console.log("ORBIT_RED " + JSON.stringify({ expected, message, at, actual, name }));
    if (picture.status === "rejected") console.error("Picture failed:", String(picture.reason));
  }

  async picture(name: string) {
    if (!this.#shots) return;
    await this.#rests();
    const file = `${this.#shots}${name}.png`;
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, Buffer.from((await this.#send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  }
  /** Two frames in which nothing finite still moves, so that the picture shows what stays. */
  async #rests() {
    await this.run(() => new Promise<void>(done => {
      let calm = 0;
      const end = performance.now() + 1000;
      const tick = () => {
        calm = document.getAnimations().some(one => one.playState === "running" && one.effect?.getComputedTiming().iterations !== Infinity) ? 0 : calm + 1;
        if (calm >= 2 || performance.now() >= end) done();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));
  }
}

export const shows = (words: string) => document.body.innerText.includes(words);

/** Opens the Orbit entry of the open Obsidian menu when our entries are grouped under it; leaves an already open Orbit submenu alone. */
export async function openOrbitMenu(hand: Hand): Promise<void> {
  const opened = () => {
    const menus = [...document.querySelectorAll<HTMLElement>(".menu")].filter(one => one.getClientRects().length);
    if (menus.slice(1).some(one => [...one.querySelectorAll<HTMLElement>(".menu-item")].some(item => item.getClientRects().length))) return true;
    return menus.some(one => [...one.querySelectorAll<HTMLElement>(".menu-item.is-label")].some(item => item.querySelector(".menu-item-title")?.textContent?.trim() === "Orbit"));
  };
  if (await hand.run(opened)) return;
  const orbitEntry = () => [...document.querySelectorAll<HTMLElement>(".menu .menu-item")].find(one =>
    one.getClientRects().length && one.classList.contains("has-submenu") && one.querySelector(".menu-item-title")?.textContent?.trim() === "Orbit") ?? null;
  await hand.until("the menu stands", () => [...document.querySelectorAll<HTMLElement>(".menu .menu-item")].some(one => one.getClientRects().length));
  if (!await hand.run(() => Boolean([...document.querySelectorAll<HTMLElement>(".menu .menu-item")].find(one =>
    one.getClientRects().length && one.classList.contains("has-submenu") && one.querySelector(".menu-item-title")?.textContent?.trim() === "Orbit")))) return;
  await hand.reach("the Orbit entry in the menu", orbitEntry);
  await hand.until("the Orbit submenu stands", opened);
}

/** Only fresh installs owe the usage page. Other fixtures may be upgrades or retries; Close leaves their current view in place. */
export async function pastFirstPage(at: Hand | OrbitAppSession, phase?: "install" | "restart") {
  const hand = at instanceof Hand ? at : new Hand((method, params) => at.host.cdp!.send(method, params));
  await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
  const expectsUsage = phase === "install" && await hand.run(() =>
    (window as any).app.plugins.plugins.orbit.running.orbit.parts().some(({ id }: { id: string }) => id === "telemetry"));
  if (expectsUsage) {
    await hand.until("Orbit is ready in the direct build", () => {
      const page = document.querySelector<HTMLElement>(".orbit-dialog:has(.orbit-setting-sheet)");
      return page && /Orbit is ready|Orbit 可以用了/.test(page.innerText);
    });
    const { zh, checked } = await hand.run(() => {
      const page = document.querySelector<HTMLElement>(".orbit-dialog:has(.orbit-setting-sheet)")!;
      const zh = page.innerText.includes("Orbit 可以用了");
      const control = [...page.querySelectorAll<HTMLElement>("[role=switch]")].find(one =>
        one.getClientRects().length && document.getElementById(one.getAttribute("aria-labelledby") ?? "")?.innerText === (zh ? "发送使用数据" : "Send usage data"));
      return { zh, checked: control?.getAttribute("aria-checked") };
    });
    if (checked !== "false") throw new Error(`Send usage data must start off, got ${checked ?? "no labeled switch"}`);
    await hand.press("start Orbit", zh ? "开始使用" : "Start");
  } else {
    const comes = await hand.run(async () => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      if (!app.commands.commands["orbit:config.open"]) return false;
      await orbit.still();
      for (const end = Date.now() + 2000; Date.now() < end; await new Promise(done => setTimeout(done, 50))) if (document.querySelector(".orbit-setting-sheet")) return true;
      return false;
    });
    if (phase) {
      if (comes || await hand.run(() => !!document.querySelector(".orbit-dialog"))) throw new Error(phase === "restart" ? "the first page came again" : "community install opened a first-start dialog");
      return;
    }
    if (!comes) return;
    await hand.press("the first page", "Close").catch(() => hand.press("the first page", "关闭"));
  }
  await hand.until("the first page has gone", () => !document.querySelector(".orbit-setting-sheet, .orbit-dialog"));
}

export interface WalkSession {
  readonly failureLimit?: number;
  readonly host: OrbitAppSession["host"];
  launch(options: { enableOrbit: boolean }): Promise<unknown>;
  close(): Promise<{ dirGone: boolean; allPidsGone: boolean }>;
}

export async function walk(session: WalkSession, hand: Hand, name: string, ready: () => Promise<void>, steps: readonly (readonly [string, () => Promise<void>])[], expected?: RegExp): Promise<never> {
  let failed = 0;
  const start = Date.now();
  try {
    await session.launch({ enableOrbit: true });
    await ready();
    await pastFirstPage(hand);
    console.log(`${name}: Obsidian stands after ${Date.now() - start} ms`);
    for (const [index, [name, work]] of steps.entries()) {
      const began = Date.now();
      try { await work(); console.log(`✔ ${name} (${Date.now() - began} ms)`); }
      catch (error) { failed += 1; console.log(`✖ ${name}\n    ${String(error instanceof Error ? error.message : error).slice(0, 1200)}`); await hand.failure(name, error);
        if (failed === (session.failureLimit ?? 3)) {
          for (const [later] of steps.slice(index + 1)) console.log("SKIP " + later + ": earlier failures");
          break;
        } }
    }
    const errors = session.host.consoleErrors.filter((one: string) => !expected?.test(one));
    if (errors.length) { failed += 1; console.log("✖ the console holds errors\n    " + errors.slice(0, 5).join("\n    ").slice(0, 1500)); }
  } finally {
    const { dirGone, allPidsGone } = await session.close();
    if (!dirGone || !allPidsGone) { failed += 1; console.log("✖ Obsidian did not end"); }
  }
  process.exit(failed ? 1 : 0);
}

/** The window that opens during `open`, such as Obsidian's settings, which stand in one of their own by default. */
export async function otherWindow(session: OrbitAppSession, open: () => Promise<unknown>, shots?: ConstructorParameters<typeof Hand>[1]) {
  const pages = async () => (await session.host.targets() as { type: string; id: string; webSocketDebuggerUrl: string }[]).filter(({ type }) => type === "page"), known = new Set((await pages()).map(({ id }) => id));
  await open();
  for (const end = Date.now() + 8000; Date.now() < end; await new Promise(done => setTimeout(done, 80))) {
    const target = (await pages()).find(({ id }) => !known.has(id));
    if (!target) continue;
    const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
    for (const method of ["Runtime.enable", "Page.enable", "Page.bringToFront"]) await cdp.send(method);
    /** As the first window has it: without this a window that others cover draws nothing, and what slides in stands still on its way. */
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    return new Hand((method, params) => cdp.send(method, params), shots);
  }
  throw new Error("Obsidian opened no second window");
}
