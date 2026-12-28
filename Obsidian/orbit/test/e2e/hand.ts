import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { OrbitAppSession } from "./app.ts";

export type Send = (method: string, params?: Record<string, unknown>) => Promise<any>;
/** One window: what is seen there, and what a hand does there. */
export class Hand {
  readonly #send: Send;
  readonly #shots: string | undefined;
  /** `shots`: the folder for pictures and how their names begin; without it none are taken. */
  constructor(send: Send, shots?: string) { this.#send = send; this.#shots = shots; }
  async run<A extends unknown[], T>(work: (...all: A) => T, ...all: A): Promise<Awaited<T>> {
    const { result, exceptionDetails } = await this.#send("Runtime.evaluate", { expression: `(${work})(...${JSON.stringify(all)})`, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  async until<A extends unknown[]>(label: string, test: (...all: A) => unknown, ...all: A) {
    for (const end = Date.now() + 8000; Date.now() < end; await new Promise(done => setTimeout(done, 60))) if (await this.run(test, ...all)) return;
    throw new Error(`${label}: ${(await this.run(() => document.body.innerText)).slice(-900)}`);
  }
  async press(label: string, words: string, button: "left" | "right" = "left") {
    const find = (words: string) => {
      const all = [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem], [role=option], .menu-item, .nav-file-title, .side-dock-ribbon-action, .suggestion-item")];
      const found = all.filter(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)).at(-1);
      if (!found) return null;
      const { left, top, width, height } = found.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    };
    await this.until(`${label}: no "${words}"`, find, words);
    await new Promise(done => setTimeout(done, 120));
    const { x, y } = (await this.run(find, words))!;
    await this.click(x, y, button);
  }
  async click(x: number, y: number, button: "left" | "right" = "left") {
    for (const type of ["mousePressed", "mouseReleased"]) await this.#send("Input.dispatchMouseEvent", { type, x, y, button, clickCount: 1 });
  }
  async clickOn(selector: string) {
    const { left, top, height } = await this.run(selector => document.querySelector(selector)!.getBoundingClientRect().toJSON(), selector) as DOMRect;
    await this.click(left + 12, top + height / 2);
  }
  async key(key: string, code = key, windowsVirtualKeyCode = 0, modifiers = 0) {
    for (const type of ["keyDown", "keyUp"]) await this.#send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers });
  }
  async type(text: string) { await this.#send("Input.insertText", { text }); }
  async picture(name: string) {
    if (!this.#shots) return;
    await mkdir(dirname(this.#shots), { recursive: true });
    await writeFile(`${this.#shots}${name}.png`, Buffer.from((await this.#send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  }
}

export const shows = (words: string) => document.body.innerText.includes(words);

/** Runs the steps in one Obsidian, which ends with them. A step that fails leaves a picture; after three the rest is not tried. */
export async function walk(session: OrbitAppSession, hand: Hand, name: string, ready: () => Promise<void>, steps: readonly (readonly [string, () => Promise<void>])[], expected?: RegExp): Promise<never> {
  let failed = 0;
  const start = Date.now();
  try {
    await session.launch({ enableOrbit: true });
    await ready();
    console.log(`${name}: Obsidian stands after ${Date.now() - start} ms`);
    for (const [name, work] of steps) {
      const began = Date.now();
      try { await work(); console.log(`✔ ${name} (${Date.now() - began} ms)`); }
      catch (error) { failed += 1; console.log(`✖ ${name}\n    ${String(error instanceof Error ? error.message : error).slice(0, 1200)}`); await hand.picture("wrong-" + failed).catch(() => {}); if (failed === 3) break; }
    }
    const errors = session.host.consoleErrors.filter((one: string) => !expected?.test(one));
    if (errors.length) { failed += 1; console.log("✖ the console holds errors\n    " + errors.slice(0, 5).join("\n    ").slice(0, 1500)); }
  } finally {
    const { dirGone, allPidsGone } = await session.close();
    if (!dirGone || !allPidsGone) { failed += 1; console.log("✖ Obsidian did not end"); }
  }
  process.exit(failed ? 1 : 0);
}
