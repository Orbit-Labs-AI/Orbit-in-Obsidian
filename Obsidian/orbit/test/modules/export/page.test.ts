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

const CONTROLS = ".orbit-dialog button, .orbit-dialog [role=button], .orbit-dialog [role=radio], .orbit-layer [role=radio], .orbit-layer [role=option], .orbit-layer [role^=menuitem], .orbit-dialog [role=switch]";
const range = () => document.querySelector<HTMLInputElement>(".orbit-action-row input")?.value;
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
  await until(() => document.querySelector(".orbit-export-page canvas, .orbit-export-sheet, .orbit-export-md-main > *") !== null && getComputedStyle(document.querySelector(".orbit-dialog")!).visibility === "visible");
  await work({ screen, until, press });
  deepStrictEqual(await screen.run(() => bench.errors), []);
}
const open = () => document.querySelector(".orbit-dialog") !== null;

describe("the export dialog in a real window", { concurrency: 3 }, () => {
  for (const width of [1100, 390]) for (const format of ["pdf", "docx", "md"]) {
    test(`one row and at most one warning below the ${format} preview at ${width}`, { tags: ["export.pdf-dialog"] }, t => use(t, "&links&format=" + format, async ({ screen }) => {
      const layout = await screen.run(() => {
        const body = document.querySelector(".orbit-dialog-text")!, look = body.querySelector(".orbit-export-look")!;
        const alerts = [...body.querySelectorAll(".orbit-alert-bar")];
        const tools = [...body.querySelectorAll<HTMLElement>(":scope > .orbit-segmented, :scope > .orbit-action-row, .orbit-disclosure-line")];
        const rows = new Set(tools.map(tool => Math.round(tool.getBoundingClientRect().top)));
        return [body.querySelectorAll(".orbit-editable-word").length, alerts.length,
          alerts.every(alert => !!(look.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING)),
          rows.size, tools.every(tool => tool.getBoundingClientRect().bottom <= look.getBoundingClientRect().top)];
      });
      deepStrictEqual(layout, [0, format === "docx" ? 0 : 1, true, 1, true]);
    }, [width, 844, width === 390]));
  }

  test("Markdown keeps the reader, source and properties across formats and offers one way to omit embedded notes", t => use(t, "&links&format=md", async ({ screen, until, press }) => {
    await press("GitHub and the like");
    await press("Any other editor, or a mail");
    await press("No properties");
    await until(() => !!document.querySelector(".orbit-layer .orbit-checkbox"));
    await screen.click(await screen.at(".orbit-layer .orbit-checkbox"));
    await screen.key("Escape");
    await press("Source");
    await press("Word");
    await until(() => !!document.querySelector(".orbit-export-sheet"));
    await press("Markdown");
    await until(() => !!document.querySelector('.orbit-action-row [aria-pressed="true"]'));
    ok(await screen.run(() => document.querySelector(".orbit-action-row")!.textContent!.includes("Any other editor, or a mail")));
    await press("Leave them out");
    await until(() => document.querySelector(".orbit-alert-bar")?.textContent?.includes("Include them") === true);
    strictEqual(await screen.run(() => document.querySelectorAll(".orbit-alert-bar").length), 1);
    await press("1 property");
    await until(() => !!document.querySelector(".orbit-layer .orbit-checkbox"));
  }));

  test("paper is chosen in a menu, the preview follows, and Mod+Enter saves with it", { tags: ["export.pdf-dialog", "export.pdf-paper"] }, t => use(t, "", async ({ screen, until, press }) => {
    await press("A4");
    await press("A5");
    await until(() => bench.printed.at(-1)?.pageSize === "A5" && document.querySelector(".orbit-dialog")!.textContent!.includes("A5"));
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
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("Could not generate preview"));
    await press("Export");
    await until(() => document.querySelector(".orbit-dialog-news")?.textContent?.includes("Printing took too long") === true);
    await screen.run(() => { bench.fail = false; });
    await press("Try again");
    await until(() => document.querySelector(".orbit-export-page canvas") !== null);
    await press("Export");
    await until(() => !document.querySelector(".orbit-dialog"));
    deepStrictEqual(await screen.run(() => bench.errors.splice(0)), ["Printing took too long"]);
  }));

  test("a diagram stands in the sheet as the file will hold it, and one that cannot be drawn stands there as its source", { tags: ["export.word"] }, t => use(t, "&format=docx&diagrams", async ({ screen, until }) => {
    await until(() => document.querySelectorAll(".orbit-export-sheet img").length === 2 && [...document.querySelectorAll(".orbit-export-sheet pre")].at(-1)?.textContent === "broken");
    deepStrictEqual(await screen.run(() => [...document.querySelectorAll<HTMLImageElement>(".orbit-export-sheet img")].map(one => [one.alt, one.naturalWidth])), [["Diagram", 480], ["Week", 480]]);
  }));

  test("by keyboard alone: arrows change the format, Tab reaches every choice, the pages and Export, and Enter looks at a page closely", { tags: ["export.pdf-dialog"] }, t => use(t, "", async ({ screen, until }) => {
    const here = () => screen.run(() => (document.activeElement as HTMLElement | null)?.innerText?.trim() ?? ""), to = async (words: string) => { for (let turn = 0; turn < 22 && await here() !== words; turn += 1) await screen.key("Tab"); strictEqual(await here(), words); };
    await until(() => document.activeElement?.textContent === "Export");
    await to("PDF");
    await screen.key("ArrowRight");
    await screen.key("Enter");
    await until(() => document.querySelector(".orbit-export-sheet") !== null);
    await to("Word");
    await screen.key("ArrowLeft");
    await screen.key("Enter");
    await until(() => document.querySelector(".orbit-export-page canvas") !== null);
    const seen: string[] = [];
    for (let turn = 0; turn < 18; turn += 1) { await screen.key("Tab"); seen.push(await here()); }
    for (const words of ["A4", "Portrait", "All 5 pages", "Options", "1", "Cancel", "Export"]) ok(seen.includes(words), `${words}: ${seen}`);
    strictEqual(seen.filter(one => /^\d$/.test(one)).length <= 2, true, "the pages are one stop, however many there are");
    await to("1");
    await screen.key("ArrowRight");
    await screen.key(" ");
    await until(() => document.querySelector("[data-page='2']")!.hasAttribute("data-left-out"));
    deepStrictEqual([await screen.run(range), await here()], ["1, 3-5", "2"]);
    await screen.key("Enter");
    await until(() => document.querySelector(".orbit-export-look")!.hasAttribute("data-close"));
  }));

  test("whole sheets stand beside each other; a press on one brings it to reading size and back, one on its number leaves it out", { tags: ["export.pdf-dialog"] }, t => use(t, "", async ({ screen, until }) => {
    const middle = (find: string) => screen.run((find: string) => { const one = document.querySelector(find)!.getBoundingClientRect(), look = document.querySelector(".orbit-export-look")!.getBoundingClientRect(); return { x: (Math.max(one.left, look.left) + Math.min(one.right, look.right)) / 2, y: (Math.max(one.top, look.top) + Math.min(one.bottom, look.bottom)) / 2 }; }, find);
    const [whole, beside] = await screen.run(() => { const [one, two] = [...document.querySelectorAll(".orbit-export-page")].map(page => page.getBoundingClientRect()), look = document.querySelector(".orbit-export-look")!.getBoundingClientRect(); return [one!.top >= look.top && one!.bottom <= look.bottom, two!.left > one!.right && two!.top === one!.top]; });
    deepStrictEqual([whole, beside], [true, true]);
    const before = await screen.run(() => document.querySelector(".orbit-export-page")!.getBoundingClientRect().width);
    await screen.click(await middle(".orbit-export-page canvas"));
    await until((before: number) => document.querySelector(".orbit-export-page")!.getBoundingClientRect().width > before * 1.8, before);
    await screen.click(await middle(".orbit-export-page canvas"));
    await until((before: number) => Math.abs(document.querySelector(".orbit-export-page")!.getBoundingClientRect().width - before) < 1, before);
    await screen.click(await middle("[data-page='2'] .orbit-export-number"));
    await until(() => document.querySelector("[data-page='2']")!.hasAttribute("data-left-out"));
    strictEqual(await screen.run(range), "1, 3-5");
  }));

  test("some pages are chosen in the menu, and the cursor stands in the field for their numbers", { tags: ["export.pdf-dialog"] }, t => use(t, "", async ({ screen, until, press }) => {
    await press("All 5 pages");
    await press("Some pages");
    await until(() => document.activeElement?.matches(".orbit-action-row input") === true);
    await screen.type("2-3");
    await until(() => bench.printed.length > 0 && [...document.querySelectorAll("[data-left-out]")].map(one => (one as HTMLElement).dataset.page).join() === "1,4,5");
  }));

  for (const lang of ["en", "zh"]) test(`what one chooses each time stands in one line, every control as high as the next, in ${lang}`, { tags: ["export.pdf-dialog"] }, t => use(t, "&links&lang=" + lang, async ({ screen }) => {
    const lines = await screen.run(() => [...document.querySelectorAll(".orbit-dialog-text > .orbit-segmented, .orbit-action-row .orbit-picker, .orbit-action-row .orbit-segmented")].filter(one => one.compareDocumentPosition(document.querySelector(".orbit-export-look")!) & Node.DOCUMENT_POSITION_FOLLOWING).map(one => { const { top, height } = one.getBoundingClientRect(); return [Math.round(top), Math.round(height)].join(" high "); }));
    strictEqual(lines.length, 4);
    strictEqual(new Set(lines).size, 1, lines.join(", "));
  }));

  test("the options stand beside the pages, which stay in sight and follow them; what was changed can be put back", { tags: ["export.pdf-dialog"] }, t => use(t, "", async ({ screen, until, press }) => {
    await press("Options");
    const [pages, side] = await screen.run(() => [".orbit-export-look", ".orbit-disclosure-body"].map(find => { const { left, right, height } = document.querySelector(find)!.getBoundingClientRect(); return { left, right, height }; }));
    ok(pages!.right <= side!.left && pages!.right - pages!.left > 400 && Math.abs(pages!.height - side!.height) < 1, JSON.stringify([pages, side]));
    ok(await screen.run(() => {
      const scale = document.querySelector(".orbit-disclosure-body .orbit-setting-line:has(input)")!;
      return scale.getBoundingClientRect().height < 72 && scale.querySelectorAll(".orbit-setting-line-label").length === 1;
    }), "a numeric setting has one label beside the stepper, not a second label wrapped down the column");
    await press("Normal");
    await press("Wide");
    await until(() => bench.printed.at(-1)?.margin === "wide");
    await press("Restore all defaults");
    await until(() => bench.printed.at(-1)?.margin === "normal");
  }));

  test("narrow Options warns about vault links after switching from Word and exports only the requested PDF page", { tags: ["export.pdf-dialog"] }, t => use(t, "&links&format=docx", async ({ screen, until, press }) => {
    await press("Options");
    await press("Word");
    await press("PDF");
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("the paths of notes"));
    strictEqual(await screen.run(() => document.querySelector(".orbit-export-look") === null), true);
    await press("Keep the text only");
    await until(() => bench.printed.at(-1)?.internalLinks === "plain");
    await press("All 5 pages");
    await press("Some pages");
    await screen.click(await screen.at(".orbit-setting-line input[data-first]"));
    await screen.type("2");
    await press("Export");
    await until(() => !document.querySelector(".orbit-dialog"));
    strictEqual(await screen.run(() => bench.printed.at(-1)?.pageRange), "2");
  }, [620, 900, false]));

  test("two PDF links to the same note announce one embedded note and can switch to path text", { tags: ["export.pdf-links"] }, t => use(t, "&links&internalLinks=embed", async ({ screen, press, until }) => {
    strictEqual(await screen.run(() => document.querySelector(".orbit-alert-bar-text")?.textContent), "The PDF includes content from 1 linked note.");
    await press("Use path text");
    await until(() => bench.printed.at(-1)?.internalLinks === "path" && !document.querySelector(".orbit-alert-bar"));
  }));

  test("one line says what links carry out of the vault, and its button keeps the text only", { tags: ["export.pdf-dialog"] }, t => use(t, "&links", async ({ screen, until, press }) => {
    await until(() => document.querySelector(".orbit-dialog")!.textContent!.includes("the paths of notes"));
    await press("Keep the text only");
    await until(() => bench.printed.at(-1)?.internalLinks === "plain");
    await until(() => !document.querySelector(".orbit-dialog")!.textContent!.includes("the paths of notes"));
  }));

  test("own text for the header is typed where the choices are", { tags: ["export.pdf-header"] }, t => use(t, "", async ({ screen, until, press }) => {
    await press("Options");
    await press("Nothing");
    await press("Custom…");
    await until(() => document.activeElement?.matches(".orbit-setting-line input") === true);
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
        for (const one of document.querySelectorAll<HTMLElement>(".orbit-dialog :not(.orbit-dialog-edge, .orbit-export-look *)")) { const { left, right, width } = one.getBoundingClientRect(); if (width && (left < frame.left - 1 || right > frame.right + 1)) found.push(one.className); }
        for (const one of [...document.querySelectorAll<HTMLElement>(".orbit-dialog button, .orbit-dialog [role=button], .orbit-dialog [role=radio]")]) { one.scrollIntoView({ block: "nearest" }); const { left, top, width, height } = one.getBoundingClientRect(), hit = document.elementFromPoint(left + width / 2, top + height / 2); if (width && !(hit && (one.contains(hit) || hit.contains(one)))) found.push(`covered: ${one.innerText}`); }
        return found;
      });
      deepStrictEqual(wrong, []);
    }, [width, height, touch]));
  }

  test("below 860 px, Preview and Options switch as tabs while format sits on the right", { tags: ["export.pdf-dialog"] }, t => use(t, "", async ({ screen, until, press }) => {
    const bar = await screen.run(() => {
      const tabs = [...document.querySelectorAll<HTMLElement>(".orbit-action-row .orbit-segmented-option")].map(el => el.innerText.trim());
      const picker = document.querySelector<HTMLElement>(".orbit-action-row .orbit-picker-trigger")?.innerText.trim() ?? "";
      return { tabs, picker };
    });
    deepStrictEqual(bar, { tabs: ["Preview", "Options"], picker: "PDF" });
    await press("Options");
    await until(() => document.querySelector(".orbit-setting-line") !== null && document.querySelector(".orbit-export-look") === null);
    await press("Normal");
    await press("Wide");
    await press("Preview");
    await until(() => bench.printed.at(-1)?.margin === "wide" && document.querySelector(".orbit-export-page canvas") !== null);
    await press("Options");
    await until(() => document.querySelector(".orbit-setting-line") !== null && document.querySelector(".orbit-export-look") === null);
    await press("Wide");
    await press("Narrow");
    await press("Export");
    await until(() => !document.querySelector(".orbit-dialog"));
    deepStrictEqual(await screen.run(() => [bench.written, bench.printed.at(-1)?.margin]), [["/Users/lin/Documents/Harbour.pdf"], "narrow"]);
  }, [390, 844, true]));
});
