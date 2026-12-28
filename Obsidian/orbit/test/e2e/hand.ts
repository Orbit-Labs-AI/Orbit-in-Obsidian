import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { build } from "esbuild";
import { hostPackages } from "../../scripts/policy.ts";
import type { OrbitAppSession } from "./app.ts";

const dir = resolve(import.meta.dirname, "../..");

/** Orbit as it is built, with the modules of a test in place of its own. */
export async function installWith(folder: string, modules: string) {
  const registry = join(dir, "src/modules/index.ts");
  const { outputFiles } = await build({
    absWorkingDir: dir, entryPoints: ["src/main.ts"], bundle: true, platform: "browser", format: "cjs", target: "es2022", write: false, outdir: "x",
    supported: { "dynamic-import": false }, external: [...hostPackages, "electron", "node:*"], define: { ORBIT_WORKERS: "{}" },
    plugins: [{ name: "sample", setup: it => {
      it.onLoad({ filter: /\.jsonl$/ }, async ({ path }) => ({ contents: `export default [${(await readFile(path, "utf8")).trim().split("\n").join(",")}]`, loader: "js" }));
      it.onLoad({ filter: /modules\/index\.ts$/ }, ({ path }) => path === registry ? { contents: `export { modules } from ${JSON.stringify(modules)}; export const loadExport = () => import("./export/index.ts");`, resolveDir: join(dir, "src/modules"), loader: "ts" } : undefined);
    } }],
  });
  await writeFile(join(folder, "main.js"), outputFiles[0]!.contents);
}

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
  async press(label: string, words: string, button: "left" | "right" = "left", which = -1) {
    const find = (words: string, which: number) => {
      const all = [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem], [role=option], .menu-item, .nav-file-title, .side-dock-ribbon-action, .suggestion-item")];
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
