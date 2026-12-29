import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { after, before, describe, test, type TestContext } from "node:test";
import { measureCentre } from "../../kit/visual/centre.ts";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";
import type { DraftsBench } from "./drafts-page/page.ts";

let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>;
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
after(() => { chrome?.close(); files?.close(); });
declare const bench: DraftsBench;
const MEASURE_SOURCE = measureCentre.toString();

async function use(
  t: TestContext,
  query: string,
  work: (one: { screen: Screen; until<A extends unknown[]>(test: (...all: A) => boolean, ...all: A): Promise<void> }) => Promise<void>,
  [width, height, touch] = [1100, 800, false] as [number, number, boolean],
) {
  const screen = await chrome.page(`${files.url}/test/modules/editor/drafts-page/index.html?${query}`);
  t.after(() => screen.close());
  await screen.size(width, height, touch);
  const until = async <A extends unknown[]>(test: (...all: A) => boolean, ...all: A) => {
    for (let turn = 0; turn < 120; turn += 1) { if (await screen.run(test, ...all).catch(() => false)) return; await new Promise(done => setTimeout(done, 40)); }
    throw new Error(`never: ${test}\n${await screen.run(() => document.body.innerText.slice(0, 900))}`);
  };
  await until(() => document.querySelector(".orbit-dialog") !== null && getComputedStyle(document.querySelector(".orbit-dialog")!).visibility === "visible");
  await work({ screen, until });
  deepStrictEqual(await screen.run(() => bench.errors), []);
}

describe("the unsent drafts dialog in a real window", { concurrency: 2 }, () => {
  test("opening a draft continues where it belongs and closes the drafts dialog", { tags: ["editor.find-drafts"] }, t => use(t, "lang=en", async ({ screen, until }) => {
    await until(() => document.querySelectorAll(".orbit-dialog [role=row][data-id]").length === 3);
    await screen.click(await screen.at(".orbit-dialog [role=row][data-id]", 0));
    await until(() => document.querySelector(".orbit-dialog") === null);
    deepStrictEqual(await screen.run(() => bench.opened), [JSON.stringify(["comment", "thread-harbour"])]);
  }));

  test("deleting a draft acts immediately with Undo and never asks 'Are you sure?'", { tags: ["editor.find-drafts"] }, t => use(t, "lang=en", async ({ screen, until }) => {
    await until(() => document.querySelectorAll(".orbit-dialog [role=row][data-id]").length === 3);
    await screen.run(() => {
      const del = document.querySelector<HTMLElement>('.orbit-dialog [role=row][data-id] button.orbit-unfolding-action, .orbit-dialog [role=row][data-id] button');
      del!.click();
    });
    await until(() => document.querySelectorAll(".orbit-dialog [role=row][data-id]").length === 2);
    strictEqual(await screen.run(() => document.querySelectorAll('[role=alertdialog]').length), 0);
    await until(() => document.body.innerText.includes("Undo"));
    await screen.run(() => {
      const btn = [...document.querySelectorAll<HTMLElement>("button")].find(el => el.innerText.trim() === "Undo");
      btn!.click();
    });
    await until(() => document.querySelectorAll(".orbit-dialog [role=row][data-id]").length === 3);
  }));

  test("when a draft's original place cannot open, its full words stay readable with Copy and instant Delete", { tags: ["editor.find-drafts"] }, t => use(t, "lang=en", async ({ screen, until }) => {
    await until(() => document.querySelectorAll(".orbit-dialog [role=row][data-id]").length === 3);
    await screen.click(await screen.at(".orbit-dialog [role=row][data-id]", 2));
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Copy text"));
    ok(await screen.run(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Set one 2 cm scale")));
  }));

  for (const [width, height, touch] of [[1100, 800, false], [390, 844, true]] as const) {
    for (const lang of ["zh", "en"] as const) {
      test(`one-centre limits hold at ${width}x${height} in ${lang}`, { tags: ["editor.find-drafts"] }, t => use(t, `lang=${lang}`, async ({ screen, until }) => {
        await until(() => document.querySelectorAll(".orbit-dialog [role=row][data-id]").length === 3);
        await screen.rest(120);
        const excesses = await screen.run((src: string, w: number, h: number) => {
          const root = document.querySelector(".orbit-dialog")!;
          const fn = new Function("return (" + src + ")")();
          return fn(root, { kind: "dialog", viewportWidth: w, viewportHeight: h, clipToViewport: true }).excesses;
        }, MEASURE_SOURCE, width, height);
        deepStrictEqual(excesses, []);
      }, [width, height, touch]));
    }
  }
});
