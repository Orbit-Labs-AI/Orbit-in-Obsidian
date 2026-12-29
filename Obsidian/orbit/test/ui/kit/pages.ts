import { after, describe, test } from "node:test";
import { openChrome, within } from "./chrome.ts";
import { prove, type Proof } from "./prove.ts";
import type { Screen } from "./screen.ts";
import { serve } from "./serve.ts";

/** Every proof gets a fresh page of one Chrome, three at a time. */
export function provePages(groups: Readonly<Record<string, readonly Proof[]>>, options: Parameters<typeof openChrome>[0] = {}) {
  /** The same as Obsidian does: a window of its own realm with the styles and the classes of the first one. */
  const openOther = () => {
    const other = window.open("about:blank", "", "popup,width=700,height=600")!;
    Object.assign(window, { other });
    for (const sheet of document.styleSheets) { const copy = other.document.createElement("style"); copy.textContent = [...sheet.cssRules].map(rule => rule.cssText).join("\n"); other.document.head.append(copy); }
    other.document.body.className = document.body.className;
    other.document.body.style.cssText = document.body.style.cssText;
  };
  describe("on a page", { concurrency: 3 }, () => {
    let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>;
    /** The first proof that runs opens the server and Chrome, so a name pattern that fits no proof leaves nothing open. */
    let opening: Promise<{ files: typeof files; chrome: typeof chrome }> | undefined;
    const ready = () => opening ??= (async () => { files = await serve(); chrome = await openChrome(options); return { files, chrome }; })();
    after(async () => { files?.close(); await chrome?.close(); });

    const start = async (screen: Screen) => {
      await screen.size(1100, 800);
      const begun = async () => { while (!await screen.run(() => "orbit" in window)) await new Promise(done => setTimeout(done, 10)); };
      await within(20_000, "the page did not start", begun()).catch(error => { throw new Error([error.message, ...chrome.logs].join("\n")); });
    };
    for (const [group, proofs] of Object.entries(groups)) for (const proof of proofs) test(`${group}: ${proof.name}`, { timeout: 30_000, ...proof.tags && { tags: [...proof.tags] } }, async () => {
      const { files, chrome } = await ready();
      const opened: Screen[] = [], failed: unknown[] = [], keep = (screen: Screen) => { opened.unshift(screen); return screen; };
      try {
        const screen = keep(await chrome.page(`${files.url}/test/ui/gallery/index.html?bare`));
        await start(screen);
        await prove(proof, { screen, popout: async () => keep(await chrome.popout(screen, () => screen.run(openOther))) });
      } catch (error) { failed.push(error); }
      for (const one of opened) await one.close().catch(error => failed.push(error));
      if (failed.length > 1) throw new AggregateError(failed, failed.map(error => error instanceof Error ? error.message : String(error)).join("; and closing: "));
      if (failed.length) throw failed[0];
    });
  });
}
