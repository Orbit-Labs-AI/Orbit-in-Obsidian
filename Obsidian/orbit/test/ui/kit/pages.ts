import { after, describe, test } from "node:test";
import { openChrome, within } from "./chrome.ts";
import { prove, type Proof } from "./prove.ts";
import type { Screen } from "./screen.ts";
import { serve } from "./serve.ts";

/** Every proof gets a fresh page of one Chrome, three at a time unless it asks to be alone. */
export function provePages(groups: Readonly<Record<string, readonly Proof[]>>, options: Parameters<typeof openChrome>[0] = {}) {
  /** The same as Obsidian does: a window of its own realm with the styles and the classes of the first one. */
  const openOther = () => {
    const other = window.open("about:blank", "", "popup,width=700,height=600")!;
    Object.assign(window, { other });
    for (const sheet of document.styleSheets) { const copy = other.document.createElement("style"); copy.textContent = [...sheet.cssRules].map(rule => rule.cssText).join("\n"); other.document.head.append(copy); }
    other.document.body.className = document.body.className;
    other.document.body.style.cssText = document.body.style.cssText;
  };
  const all = Object.entries(groups).flatMap(([group, proofs]) => proofs.map(proof => ({ group, proof })));
  const suite = (title: string, concurrency: number, chosen: readonly { readonly group: string; readonly proof: Proof }[]) => {
    if (!chosen.length) return;
    describe(title, { concurrency }, () => {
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
      for (const { group, proof } of chosen) test(`${group}: ${proof.name}`, { timeout: 30_000, ...proof.tags && { tags: [...proof.tags] } }, async () => {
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
  };
  suite("on a page", 3, all.filter(({ proof }) => !proof.alone));
  suite("on a page, one at a time", 1, all.filter(({ proof }) => proof.alone));
}
