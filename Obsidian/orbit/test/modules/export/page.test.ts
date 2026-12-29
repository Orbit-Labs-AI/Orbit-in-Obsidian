import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { after, before, describe, test, type TestContext } from "node:test";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";
import type { Bench } from "./page/page.ts";

let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>;
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
after(() => { chrome?.close(); files?.close(); });
declare const bench: Bench;

const CONTROLS = ".orbit-dialog button, .orbit-dialog [role=button], .orbit-dialog [role=radio], .orbit-layer [role=radio], .orbit-layer [role=option], .orbit-dialog [role=switch]";
async function use(t: TestContext, query: string, work: (one: { screen: Screen; until<A extends unknown[]>(test: (...all: A) => boolean, ...all: A): Promise<void>; press(words: string): Promise<void> }) => Promise<void>, [width, height, touch] = [1100, 800, false] as [number, number, boolean]) {
  const screen = await chrome.page(`${files.url}/test/modules/export/page/index.html?lang=en${query}`);
  t.after(() => screen.close());
  await screen.size(width, height, touch);
  const until = async <A extends unknown[]>(test: (...all: A) => boolean, ...all: A) => {
    for (let turn = 0; turn < 150; turn += 1) { if (await screen.run(test, ...all).catch(() => false)) return; await new Promise(done => setTimeout(done, 40)); }
    throw new Error(`never: ${test} ${JSON.stringify(all)}\n${await screen.run(() => document.body.innerText.slice(0, 900))}\n${chrome.logs.join("\n")}`);
  };
  const press = async (words: string) => {
    const spot = (words: string, controls: string) => {
      const found = [...document.querySelectorAll<HTMLElement>(controls)].filter(one => one.getClientRects().length && one.innerText.trim() === words).at(-1);
      if (!found) return null;
      found.scrollIntoView({ block: "nearest" });
      const { left, top, width, height } = found.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    };
    for (let turn = 0; turn < 100; turn += 1) { const at = await screen.run(spot, words, CONTROLS); if (at) { await screen.rest(60); await screen.click((await screen.run(spot, words, CONTROLS)) ?? at); await screen.rest(60); return; } await new Promise(done => setTimeout(done, 40)); }
    throw new Error(`no "${words}" in ${await screen.run(() => document.body.innerText.slice(0, 900))}`);
  };
  await until(() => document.querySelector(".orbit-export-page canvas, .orbit-export-sheet") !== null && getComputedStyle(document.querySelector(".orbit-dialog")!).visibility === "visible");
  await work({ screen, until, press });
  deepStrictEqual(await screen.run(() => bench.errors), []);
}
const open = () => document.querySelector(".orbit-dialog") !== null;

describe("the export dialog in a real window", { concurrency: 3 }, () => {
  test("paper is chosen by a press on its word, the preview follows, and Mod+Enter saves with it", { tags: ["export.pdf-dialog", "export.pdf-paper"] }, t => use(t, "", async ({ screen, until, press }) => {
    await press("A4");
    await press("A5");
    await until(() => bench.printed.at(-1)?.pageSize === "A5" && document.querySelector(".orbit-dialog")!.textContent!.includes("148 × 210"));
    await screen.key("Meta+Enter");
    await until(() => !document.querySelector(".orbit-dialog"));
    deepStrictEqual(await screen.run(() => [bench.written, bench.said, bench.kept?.pageSize]), [["/Users/lin/Documents/Harbour.pdf"], ["Saved as /Users/lin/Documents/Harbour.pdf"], "A5"]);
  }));

  test("the window stays without a word when the file dialog is cancelled; Escape closes it", t => use(t, "", async ({ screen, until, press }) => {
    await screen.run(() => { bench.target = null; });
    await press("Export");
    await screen.rest(300);
    deepStrictEqual(await screen.run(() => [document.querySelectorAll(".orbit-dialog").length, document.querySelectorAll(".orbit-dialog-news").length, bench.written]), [1, 0, []]);
    await screen.key("Escape");
    await until(() => !document.querySelector(".orbit-dialog"));
  }));

  test("Cancel ends an export of several notes in the middle", { tags: ["export.pdf-batch"] }, t => use(t, "&notes=30&multiMode=separate", async ({ screen, until, press }) => {
    await screen.run(() => { bench.slow = 150; });
    await press("Export");
    await until(() => Number(/Exporting (\d+) of 30/.exec(document.querySelector(".orbit-dialog")!.textContent!)?.[1]) >= 3);
    await press("Cancel");
    strictEqual(await screen.run(open), false);
    await screen.rest(500);
    const count = await screen.run(() => bench.written.length);
    ok(count >= 2 && count < 30, String(count));
    await screen.rest(400);
    strictEqual(await screen.run(() => bench.written.length), count);
  }));

  test("a failure of the file is said in the window, which stays open for another try", t => use(t, "", async ({ screen, until, press }) => {
    await screen.run(() => { bench.fail = true; });
    await press("A4");
    await press("A3");
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("The preview could not be made"));
    await press("Export");
    await until(() => document.querySelector(".orbit-dialog-news")?.textContent?.includes("Printing took too long") === true);
    await screen.run(() => { bench.fail = false; });
    await press("Try again");
    await until(() => document.querySelector(".orbit-export-page canvas") !== null);
    await press("Export");
    await until(() => !document.querySelector(".orbit-dialog"));
    deepStrictEqual(await screen.run(() => bench.errors.splice(0)), ["Printing took too long"]);
  }));

  test("by keyboard alone: Enter opens the format choice, and Tab reaches every choice and Export", t => use(t, "", async ({ screen, until }) => {
    await until(() => document.activeElement?.textContent === "Export");
    for (let turn = 0; turn < 16 && !await screen.run(() => (document.activeElement as HTMLElement | null)?.innerText?.trim() === "PDF"); turn += 1) await screen.key("Tab");
    await screen.key("Enter");
    await until(() => document.querySelector(".orbit-layer [role=radiogroup]") !== null);
    await screen.key("ArrowDown");
    await screen.key("Enter");
    await until(() => document.querySelector(".orbit-export-sheet") !== null);
    for (let turn = 0; turn < 16 && !await screen.run(() => (document.activeElement as HTMLElement | null)?.innerText?.trim() === "Word"); turn += 1) await screen.key("Tab");
    await screen.key("Enter");
    await until(() => document.querySelector(".orbit-layer [role=radiogroup]") !== null);
    await screen.key("ArrowUp");
    await screen.key("Enter");
    await until(() => document.querySelector(".orbit-export-page canvas") !== null);
    const seen: string[] = [];
    for (let turn = 0; turn < 16; turn += 1) { await screen.key("Tab"); seen.push(await screen.run(() => (document.activeElement as HTMLElement).innerText.trim() || document.activeElement!.getAttribute("role") || "")); }
    for (const words of ["all 5 pages", "A4", "Portrait", "More", "Cancel", "Export"]) ok(seen.some(one => one.startsWith(words)), `${words}: ${seen}`);
  }));

  test("vault links notice sits quietly with inline Text only, and pressing it switches internalLinks to plain", { tags: ["export.pdf-dialog"] }, t => use(t, "&links", async ({ screen, until, press }) => {
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("the paths of the linked notes"));
    strictEqual(await screen.run(() => document.querySelectorAll(".orbit-dialog .orbit-alert-bar").length), 0);
    await press("Text only");
    await until(() => bench.printed.at(-1)?.internalLinks === "plain");
    await until(() => !document.querySelector(".orbit-dialog")!.textContent!.includes("the paths of the linked notes"));
  }));

  test("own text for the header is typed where the choices are", { tags: ["export.pdf-header"] }, t => use(t, "", async ({ screen, until, press }) => {
    const part = async (name: string) => { await screen.run((name: string) => { [...document.querySelectorAll<HTMLElement>(".orbit-disclosure button, .orbit-disclosure [role=button], .orbit-disclosure summary")].find(one => one.textContent!.trim().startsWith(name))!.click(); }, name); await screen.rest(120); };
    await part("More");
    await part("Header and footer");
    await press("Nothing");
    await screen.type("Draft {{date}}");
    await screen.rest(120);
    await screen.key("Enter");
    await until(() => bench.printed.at(-1)?.footerRight === "Draft {{date}}" || bench.printed.at(-1)?.headerLeft === "Draft {{date}}");
  }));

  test("the preview takes the room of a larger window, and the number of a page stands below it", t => use(t, "", async ({ screen }) => {
    const [before, gap] = await screen.run(() => { const page = document.querySelector(".orbit-export-page")!.getBoundingClientRect(), number = document.querySelector(".orbit-export-number")!.getBoundingClientRect(); return [document.querySelector(".orbit-export-look")!.clientHeight, number.top - page.bottom]; }) as [number, number];
    ok(gap >= 0, String(gap));
    await screen.run(() => { document.querySelector<HTMLElement>(".orbit-dialog-move button")!.focus(); });
    for (let turn = 0; turn < 3; turn += 1) await screen.key("Shift+ArrowUp");
    await screen.rest(150);
    strictEqual(before - await screen.run(() => document.querySelector(".orbit-export-look")!.clientHeight), 48);
  }));

  for (const [width, height, touch, query] of [[360, 740, false, ""], [390, 844, true, "&phone&format=docx"], [620, 900, false, "&links"], [820, 1180, true, "&phone&format=docx"], [1180, 820, true, "&phone&format=docx"], [1100, 800, false, "&notes=30"]] as const) for (const lang of ["zh", "en"]) {
    test(`nothing sticks out or is out of reach at ${width} by ${height} in ${lang}${touch ? ", by finger" : ""}`, { tags: ["export.pdf-dialog"] }, t => use(t, `${query}&lang=${lang}`.replace("&lang=en", ""), async ({ screen }) => {
      const wrong = await screen.run(() => {
        const frame = document.querySelector(".orbit-dialog")!.getBoundingClientRect(), look = document.querySelector(".orbit-export-look")!.getBoundingClientRect(), found: string[] = [];
        if (frame.left < 0 || frame.right > innerWidth + 1 || frame.bottom > innerHeight + 1) found.push("the window");
        if (look.height < 200) found.push(`the look is ${look.height} high`);
        for (const one of document.querySelectorAll<HTMLElement>(".orbit-dialog :not(.orbit-dialog-edge)")) { const { left, right, width } = one.getBoundingClientRect(); if (width && (left < frame.left - 1 || right > frame.right + 1)) found.push(one.className); }
        for (const one of [...document.querySelectorAll<HTMLElement>(".orbit-dialog button, .orbit-dialog [role=button], .orbit-dialog [role=radio]")]) { one.scrollIntoView({ block: "nearest" }); const { left, top, width, height } = one.getBoundingClientRect(), hit = document.elementFromPoint(left + width / 2, top + height / 2); if (width && !(hit && (one.contains(hit) || hit.contains(one)))) found.push(`covered: ${one.innerText}`); }
        return found;
      });
      deepStrictEqual(wrong, []);
    }, [width, height, touch]));
  }
});
