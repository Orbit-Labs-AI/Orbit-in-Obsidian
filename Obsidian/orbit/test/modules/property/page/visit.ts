import { deepStrictEqual } from "node:assert/strict";
import { after, before, type TestContext } from "node:test";
import { openChrome } from "../../../ui/kit/chrome.ts";
import type { Screen } from "../../../ui/kit/screen.ts";
import { serve } from "../../../ui/kit/serve.ts";
import type { Bench } from "./page.ts";

declare const property: Bench;
export interface Page {
  readonly screen: Screen;
  until<A extends unknown[]>(what: string, test: (...all: A) => unknown, ...all: A): Promise<void>;
  /** Clicks in the middle of what shows these words: a value, a line of a list or a button. */
  press(words: string): Promise<void>;
}

/** One Chrome for a file of tests. Each gets a page of its own, and at its end the page has had no fault that it didn't expect. */
export function pages() {
  let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>;
  before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
  after(() => { chrome?.close(); files?.close(); });
  return async (t: TestContext, query: string, work: (page: Page) => Promise<void>, size: readonly [width: number, height: number, touch?: boolean] = [1100, 800]) => {
    const screen = await chrome.page(`${files.url}/test/modules/property/page/index.html?${query}`);
    t.after(() => screen.close());
    await screen.size(size[0], size[1], size[2] ?? false);
    const until: Page["until"] = async (what, test, ...all) => {
      for (let turn = 0; turn < 100; turn += 1) { if (await screen.run(test, ...all).catch(() => false)) return; await new Promise(done => setTimeout(done, 25)); }
      throw new Error(`never: ${what}\n${await screen.run(() => JSON.stringify([property.calls, property.problems, property.errors, document.body.innerText.slice(0, 500)])).catch(String)}\n${chrome.logs.join("\n")}`);
    };
    await until("the page", () => "property" in window);
    await work({ screen, until, async press(words) {
      const spot = (words: string) => {
        const found = [...document.querySelectorAll<HTMLElement>("button, [role=option]")].filter(one => one.getClientRects().length && one.innerText.replace(/\s+/g, " ").includes(words)).at(-1);
        if (!found) return null;
        const { left, top, width, height } = found.getBoundingClientRect();
        return { x: left + width / 2, y: top + height / 2 };
      };
      await until(`"${words}"`, spot, words);
      await screen.rest(180);
      await screen.click((await screen.run(spot, words))!);
      await screen.rest(40);
    } });
    deepStrictEqual(await screen.run(() => [property.problems, property.errors]), [[], []]);
  };
}
