import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { Cdp } from "../../../orbit-collab-core/e2e/host.mjs";
import { hostPackages } from "../../scripts/policy.ts";
import type { OrbitAppSession } from "./app.ts";

const dir = resolve(import.meta.dirname, "../..");

/** Orbit as it is built, with the modules of a test in place of its own. */
export async function installWith(folder: string, modules: string, name = "modules") {
  const registry = join(dir, "src/modules/index.ts");
  const { outputFiles } = await build({
    absWorkingDir: dir, entryPoints: ["src/main.ts"], bundle: true, platform: "browser", format: "cjs", target: "es2022", write: false, outdir: "x",
    supported: { "dynamic-import": false }, external: [...hostPackages, "electron", "node:*"], define: { ORBIT_WORKERS: "{}" },
    plugins: [{ name: "sample", setup: it => {
      it.onLoad({ filter: /\.jsonl$/ }, async ({ path }) => ({ contents: `export default [${(await readFile(path, "utf8")).trim().split("\n").join(",")}]`, loader: "js" }));
      it.onLoad({ filter: /modules\/index\.ts$/ }, ({ path }) => path === registry ? { contents: `export { ${name} as modules } from ${JSON.stringify(modules)}`, resolveDir: join(dir, "src/modules"), loader: "ts" } : undefined);
    } }],
  });
  await writeFile(join(folder, "main.js"), outputFiles[0]!.contents);
}

export type Send = (method: string, params?: Record<string, unknown>) => Promise<any>;
/** One window: what is seen there, and what a hand does there. */
export class Hand {
  readonly #send: Send;
  readonly #shots: { readonly folder: string; readonly name: string } | "" | undefined;
  constructor(send: Send, shots?: { readonly folder: string; readonly name: string } | "") { this.#send = send; this.#shots = shots; }
  async run<A extends unknown[], T>(work: (...all: A) => T, ...all: A): Promise<Awaited<T>> {
    const { result, exceptionDetails } = await this.#send("Runtime.evaluate", { expression: `(${work})(...${JSON.stringify(all)})`, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  async until<A extends unknown[]>(label: string, test: (...all: A) => unknown, ...all: A) {
    for (const end = Date.now() + 8000; Date.now() < end; await new Promise(done => setTimeout(done, 60))) if (await this.run(test, ...all)) return;
    throw new Error(`${label}\n${(await this.run(() => document.body.innerText)).slice(-600)}`);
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
    for (const type of ["mousePressed", "mouseReleased"]) await this.#send("Input.dispatchMouseEvent", { type, x, y, button, clickCount: 1 });
  }
  async clickOn(selector: string) {
    const { left, top, height } = await this.run(selector => document.querySelector(selector)!.getBoundingClientRect().toJSON(), selector) as DOMRect;
    for (const type of ["mousePressed", "mouseReleased"]) await this.#send("Input.dispatchMouseEvent", { type, x: left + 12, y: top + height / 2, button: "left", clickCount: 1 });
  }
  async key(key: string, code = key, windowsVirtualKeyCode = 0, modifiers = 0) {
    const text = key === "Enter" ? { text: "\r" } : {};
    for (const type of ["keyDown", "keyUp"]) await this.#send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers, ...type === "keyDown" ? text : {} });
  }
  async type(text: string) { await this.#send("Input.insertText", { text }); }
  async picture(name: string) {
    if (!this.#shots) return;
    await mkdir(this.#shots.folder, { recursive: true });
    await writeFile(join(this.#shots.folder, `${this.#shots.name}-${name}.png`), Buffer.from((await this.#send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  }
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
    return new Hand((method, params) => cdp.send(method, params), shots);
  }
  throw new Error("Obsidian opened no second window");
}
