import { after, before, describe, test } from "node:test";
import { openChrome } from "./chrome.ts";
import { prove, type Proof } from "./prove.ts";
import type { Screen } from "./screen.ts";
import { serve } from "./serve.ts";

/** Every proof gets a fresh page of one Chrome, three at a time. */
export function provePages(groups: Readonly<Record<string, readonly Proof[]>>) {
  let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>;
  before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
  after(() => { chrome?.close(); files?.close(); });

  const page = async (): Promise<Screen> => {
    const screen = await chrome.page(`${files.url}/test/ui/gallery/index.html?bare`);
    await screen.size(1100, 800);
    for (let turn = 0; turn < 100; turn += 1) {
      if (await screen.run(() => "orbit" in window).catch(() => false)) return screen;
      await new Promise(done => setTimeout(done, 50));
    }
    throw new Error(`the page did not start: ${chrome.logs.join("\n")}`);
  };
  /** The same as Obsidian does: a window of its own realm with the styles and the classes of the first one. */
  const openOther = () => {
    const other = window.open("about:blank", "", "popup,width=700,height=600")!;
    Object.assign(window, { other });
    for (const sheet of document.styleSheets) { const copy = other.document.createElement("style"); copy.textContent = [...sheet.cssRules].map(rule => rule.cssText).join("\n"); other.document.head.append(copy); }
    other.document.body.className = document.body.className;
    other.document.body.style.cssText = document.body.style.cssText;
  };
  describe("on a page", { concurrency: 3 }, () => {
    for (const [group, proofs] of Object.entries(groups)) for (const proof of proofs) test(`${group}: ${proof.name}`, { timeout: 30_000 }, async () => {
      const opened = [await page()], [screen] = opened as [Screen];
      try {
        await prove(proof, { screen, popout: async () => { const other = await chrome.popout(screen, () => screen.run(openOther)); opened.push(other); return other; } });
      } finally {
        for (const one of opened.reverse()) await one.close().catch(() => {});
      }
    });
  });
}
