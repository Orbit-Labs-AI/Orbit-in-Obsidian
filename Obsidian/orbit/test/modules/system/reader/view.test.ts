import assert from "node:assert/strict";
import { resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { packGuide, packGuideOwners } from "../../../../scripts/guide-pack.ts";
import { unpackGuideOwners } from "../../../../src/shared/guide/book.ts";
import type { ModuleState } from "../../../../src/kernel/index.ts";
import type { PackedGuide } from "../../../../src/shared/guide/index.ts";
import { openChrome } from "../../../ui/kit/chrome.ts";
import type { Screen } from "../../../ui/kit/screen.ts";
import { serve } from "../../../ui/kit/serve.ts";

type BrowserWithGuide = typeof window & { guideHarness: typeof import("./browser-harness.ts") };

const repoRoot = resolve(import.meta.dirname, "../../../../../..");

describe("system.guide-reader UI components and GuideSurface in Chrome", () => {
  let files: Awaited<ReturnType<typeof serve>>;
  let chrome: Awaited<ReturnType<typeof openChrome>>;
  let packed: PackedGuide;

  before(async () => {
    const book = packGuide(repoRoot);
    const owners = { ...unpackGuideOwners(book.owners) };
    delete owners["inbox.open"];
    packed = { ...book, owners: packGuideOwners(owners) };
    [files, chrome] = await Promise.all([serve(), openChrome()]);
  });

  after(async () => {
    await chrome?.close();
    files?.close();
  });

  const openPage = async (width = 1000, height = 800): Promise<Screen> => {
    const screen = await chrome.page(`${files.url}/test/ui/gallery/index.html?bare`);
    await screen.size(width, height);
    for (let turn = 0; turn < 100; turn += 1) {
      if (await screen.run(() => "orbit" in window).catch(() => false)) break;
      await new Promise(done => setTimeout(done, 50));
    }
    await screen.run(async (url: string, guidePack: PackedGuide) => {
      const harness = await import(`${url}/test/modules/system/reader/browser-harness.ts`);
      harness.setGuidePackForTest(guidePack);
      Object.assign(window, { guideHarness: harness });
    }, files.url, packed);
    return screen;
  };

  test("system.guide-reader: Advanced in a dialog leaves the guide packed and offers no sign, while a view's EmptyState keeps the word (with planted fault)", {
    tags: ["system.guide-reader"],
  }, async () => {
    const screen = await openPage();
    try {
      const result = await screen.run(async () => {
        const orbit = (window as any).orbit;
        const h = (window as BrowserWithGuide).guideHarness;
        orbit.speak("en");

        const opened: unknown[] = [];
        let env: { workspace: "solo" | "team" } = { workspace: "solo" };
        const guide = h.createGuideHelp(() => env, async (target: unknown) => { opened.push(target); });
        const host = { ...orbit.host, guide };

        const beforeCounts = h.guideUnpackCounts();

        const runCase = async (kind: "dialog" | "view", features: string[]) => {
          const box = document.createElement("div");
          document.body.append(box);
          const mounted = h.mount(host, box, () =>
            h.withSurfacePlace(
              { kind, features },
              h.createElement(h.Advanced, { holds: ["更多", "More"], place: `test.guide.${kind}.${features.join(".")}` },
                h.createElement("p", null, "Inside advanced")),
            ),
          );
          box.querySelector<HTMLButtonElement>('[data-fold="advanced"][aria-expanded="false"]')?.click();
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          const btn = box.querySelector<HTMLButtonElement>(".orbit-advanced-help button");
          const label = btn?.textContent?.trim() ?? null;
          if (btn) btn.click();
          await new Promise(r => setTimeout(r, 20));
          mounted.end();
          box.remove();
          return label;
        };

        const writtenDialog = await runCase("dialog", ["task.create"]);
        const afterFirstCounts = h.guideUnpackCounts();
        const plainDialog = await runCase("dialog", ["card.show"]);
        const unwrittenDialog = await runCase("dialog", ["inbox.open"]);
        const teamSoloDialog = await runCase("dialog", ["decision.vote"]);
        const viewNotDialog = await runCase("view", ["task.create"]);

        return {
          beforeCounts,
          afterFirstCounts,
          writtenDialog,
          plainDialog,
          unwrittenDialog,
          teamSoloDialog,
          viewNotDialog,
          opened,
        };
      });

      assert.deepEqual(result.beforeCounts, { meta: 0, body: 0 }, "no unpack before Advanced renders");
      assert.deepEqual(result.afterFirstCounts, { meta: 0, body: 0 }, "Advanced must not unpack the guide");
      assert.equal(result.writtenDialog, null, "Advanced says nothing more; the head of the surface carries the one sign");
      assert.deepEqual(result.opened, []);
      assert.equal(result.plainDialog, null, "plain feature hides the guide");
      assert.equal(result.unwrittenDialog, null, "unwritten page hides the guide");
      assert.equal(result.teamSoloDialog, null, "team-only feature hidden when solo");
      assert.equal(result.viewNotDialog, null, "no guide sign where the feature has no guide");
    } finally {
      await screen.close();
    }
  });

  test("system.guide-reader: one sign names the guide in its own words and opens the written page, only where the feature has one", {
    tags: ["system.guide-reader"],
  }, async () => {
    const screen = await openPage();
    try {
      const result = await screen.run(async () => {
        const orbit = (window as any).orbit;
        const h = (window as BrowserWithGuide).guideHarness;
        orbit.speak("en");
        const opened: unknown[] = [];
        const guide = h.createGuideHelp(() => ({ workspace: "solo" }), async (target: unknown) => { opened.push(target); });
        const render = (features: string[]) => {
          const box = document.createElement("div");
          document.body.append(box);
          const link = guide.find(features);
          const mounted = h.mount({ ...orbit.host, guide }, box, () => h.guideSign(guide, link) ?? h.createElement("span", null, "none"));
          const button = box.querySelector<HTMLButtonElement>("button.orbit-unfolding-action");
          const words = button?.querySelector(".orbit-unfolding-action-words")?.textContent ?? null;
          button?.click();
          mounted.end();
          box.remove();
          return { words, has: Boolean(button) };
        };
        const written = render(["board.open"]);
        const plain = render(["card.show"]);
        await new Promise(r => setTimeout(r, 20));
        return { written, plain, opened };
      });
      assert.deepEqual(result.written, { words: "How this works", has: true });
      assert.deepEqual(result.plain, { words: null, has: false });
      assert.deepEqual(result.opened, [{ page: "tasks", section: "write" }]);
    } finally {
      await screen.close();
    }
  });

  test("system.guide-reader: a tab comes back with the words of its search and keeps them beside its history", { tags: ["system.guide-reader"] }, async () => {
    const screen = await openPage();
    try {
      const result = await screen.run(async () => {
        const orbit = (window as any).orbit;
        const h = (window as BrowserWithGuide).guideHarness;
        orbit.speak("en");
        const waitFor = async (root: HTMLElement, check: () => boolean, label: string) => {
          for (let i = 0; i < 80; i++) {
            if (check()) return;
            await new Promise(r => setTimeout(r, 25));
          }
          throw new Error("timed out waiting for " + label + ": " + root.innerText.slice(0, 300));
        };
        const workspace = { kind: "solo" as const, name: "Personal" };
        const first = h.mountGuideSurfaceForTest(orbit.host, {
          workspace, language: "en", initial: { page: "export" },
          look: { entries: [{ page: "export", section: null }], index: 0, search: "Map" },
        });
        await waitFor(first.root, () => first.root.querySelector(".orbit-page-find input") !== null, "guide drawn");
        const field = first.root.querySelector<HTMLInputElement>(".orbit-page-find input")!;
        const restoredWords = field.value;
        const keptAtStart = first.kept.at(-1);
        field.value = "board";
        field.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise(r => setTimeout(r, 50));
        const keptAfterTyping = first.kept.at(-1);
        first.root.querySelector<HTMLButtonElement>(".orbit-page-bar > button")?.click();
        await new Promise(r => setTimeout(r, 50));
        const keptAfterBack = first.kept.at(-1);
        first.end();
        const again = h.mountGuideSurfaceForTest(orbit.host, { workspace, language: "en", look: keptAfterBack });
        await waitFor(again.root, () => again.root.querySelector(".orbit-page-find input") !== null, "restored guide");
        const wordsAgain = again.root.querySelector<HTMLInputElement>(".orbit-page-find input")?.value ?? null;
        again.end();
        return { restoredWords, keptAtStart, keptAfterTyping, keptAfterBack, wordsAgain };
      });
      assert.equal(result.restoredWords, "Map", "the words of the tab stand in the search field");
      assert.deepEqual(result.keptAtStart, { index: 0, entries: [{ page: "export", section: null }], search: "Map" });
      assert.equal((result.keptAfterTyping as { search?: string }).search, "board", "typing keeps the words with the history");
      assert.deepEqual(result.keptAfterBack, { index: 0, entries: [{ page: null, section: null }], search: "board" }, "Back keeps the words beside the new history");
      assert.equal(result.wordsAgain, "board", "a copy of the tab shows the same words");
    } finally {
      await screen.close();
    }
  });

  test("system.guide-reader: EmptyState in a view appends How this works as last quiet exit only when fewer than 3 exits exist and owner is written non-plain (with planted fault)", {
    tags: ["system.guide-reader"],
  }, async () => {
    const screen = await openPage();
    try {
      const result = await screen.run(async () => {
        const orbit = (window as any).orbit;
        const h = (window as BrowserWithGuide).guideHarness;
        orbit.speak("en");
        const opened: unknown[] = [];
        const guide = h.createGuideHelp(() => ({ workspace: "solo" }), async (target: unknown) => { opened.push(target); });
        const host = { ...orbit.host, guide };

        const runCase = async (props: Record<string, unknown>, surface: { kind: "view" | "dialog"; features: string[] }) => {
          const box = document.createElement("div");
          document.body.append(box);
          const mounted = h.mount(host, box, () =>
            h.withSurfacePlace(surface, h.createElement(h.EmptyState, { reason: ["空", "Nothing here yet"], ...props })),
          );
          const buttons = [...box.querySelectorAll<HTMLButtonElement>(".orbit-empty-state-exits button")].map(b => b.textContent?.trim() ?? "");
          const helpBtn = [...box.querySelectorAll<HTMLButtonElement>(".orbit-empty-state-exits button")].find(b => b.textContent?.trim() === "How this works");
          if (helpBtn && props.clickHelp) helpBtn.click();
          await new Promise(r => setTimeout(r, 20));
          mounted.end();
          box.remove();
          return buttons;
        };

        const zeroExits = await runCase({ clickHelp: true }, { kind: "view", features: ["board.open"] });
        const twoExits = await runCase({
          primary: { label: ["新建", "Create"], onPress: () => {} },
          exits: [{ label: ["导入", "Import"], onPress: () => {} }],
        }, { kind: "view", features: ["board.open"] });
        const threeExits = await runCase({
          primary: { label: ["新建", "Create"], onPress: () => {} },
          exits: [
            { label: ["导入", "Import"], onPress: () => {} },
            { label: ["模板", "Templates"], onPress: () => {} },
          ],
        }, { kind: "view", features: ["board.open"] });
        const filteredKind = await runCase({ kind: "filtered" }, { kind: "view", features: ["board.open"] });
        const inlineDensity = await runCase({ density: "inline" }, { kind: "view", features: ["board.open"] });
        const plainFeature = await runCase({}, { kind: "view", features: ["card.show"] });
        const unwrittenFeature = await runCase({}, { kind: "view", features: ["inbox.open"] });

        return { zeroExits, twoExits, threeExits, filteredKind, inlineDensity, plainFeature, unwrittenFeature, opened, counts: h.guideUnpackCounts() };
      });

      assert.deepEqual(result.counts, { meta: 0, body: 0 }, "empty views at startup must not unpack the guide");
      assert.deepEqual(result.zeroExits, ["How this works"]);
      assert.deepEqual(result.opened, [{ page: "tasks", section: "write" }]);
      assert.deepEqual(result.twoExits, ["Create", "Import", "How this works"], "appended as last exit when fewer than 3 exits");
      assert.deepEqual(result.threeExits, ["Create", "Import", "Templates"], "dropped when 3 exits already exist");
      assert.deepEqual(result.filteredKind, [], "filtered empty state does not add How this works");
      assert.deepEqual(result.inlineDensity, [], "inline empty state does not add How this works");
      assert.deepEqual(result.plainFeature, [], "plain feature does not add How this works");
      assert.deepEqual(result.unwrittenFeature, [], "unwritten feature does not add How this works");
    } finally {
      await screen.close();
    }
  });

  test("a page opened at a heading remembers the reading position after following a link and using keyboard Back", {
    tags: ["system.guide-reader"],
  }, async () => {
    const screen = await openPage(360, 780);
    try {
      const result = await screen.run(async () => {
        const h = (window as BrowserWithGuide).guideHarness;
        const handle = h.mountGuideSurfaceForTest((window as any).orbit.host, {
          workspace: { kind: "solo", name: "Personal" },
          language: "en",
          initial: { page: "start", section: "first-window" },
        });
        const reading = async (title: string) => {
          for (let frame = 0; frame < 100; frame++) {
            await new Promise(requestAnimationFrame);
            if (handle.root.querySelector(".orbit-page-title")?.textContent?.trim() === title
              && handle.root.querySelector(".orbit-guide-markdown h2")) {
              return handle.root.querySelector<HTMLElement>(".orbit-page-body")!;
            }
          }
          throw new Error("Guide did not render " + title);
        };
        try {
          const scroller = await reading("Start with Orbit");
          const anchor = scroller.scrollTop;
          scroller.scrollTop += 125;
          const before = scroller.scrollTop;
          const link = [...scroller.querySelectorAll<HTMLAnchorElement>("a")].find(a => a.href.includes("settings.md"));
          if (!link) throw new Error("Settings link is missing");
          link.click();
          await reading("Make Orbit fit you");
          handle.root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true }));
          const after = (await reading("Start with Orbit")).scrollTop;
          return { anchor, before, after };
        } finally {
          handle.end();
        }
      });
      assert.ok(result.anchor > 0 && result.before > result.anchor, "the heading and later reading position differ");
      assert.equal(result.after, result.before, "Back restores the reading position, not the original heading");
    } finally {
      await screen.close();
    }
  });

  test("system.guide-reader: GuideSurface renders home, search, disabled-module banner, link navigation, Back history, sanitized theme-aware SVGs, and fits 360px", {
    tags: ["system.guide-reader"],
  }, async () => {
    const screen = await openPage(360, 780);
    try {
      const result = await screen.run(async () => {
        const orbit = (window as any).orbit;
        const h = (window as BrowserWithGuide).guideHarness;
        orbit.wear("orbit-light", "16");

        const taskModOff: ModuleState = {
          of: { id: "task", name: { zh: "任务", en: "Tasks" } },
          takes: [],
          state: "off",
        };
        const boardModOn: ModuleState = {
          of: { id: "board", name: { zh: "看板", en: "Board" } },
          takes: [],
          state: "running",
        };

        const handle = h.mountGuideSurfaceForTest({ ...orbit.host, guide: {
          find: (features: readonly string[]) => features.includes("system.guide-reader") ? { page: "guide", section: "intro" } : null, open: async () => {},
        } }, {
          workspace: { kind: "solo", name: "Personal" },
          language: "en",
          modules: [taskModOff, boardModOn],
        });

        const waitFor = async (check: () => boolean, label: string) => {
          for (let i = 0; i < 80; i++) {
            if (check()) return;
            await new Promise(r => setTimeout(r, 25));
          }
          throw new Error(`timed out waiting for ${label}: ${handle.root.innerText.slice(0, 400)}`);
        };

        await waitFor(() => handle.root.innerText.includes("Start here"), "guide home");
        const homeText = handle.root.innerText;
        const selfHelp = Boolean(handle.root.querySelector(".orbit-page-guide"));
        const homeOverflow360 = handle.root.scrollWidth > handle.root.clientWidth + 1;
        const rowParts = (title: string) => {
          const row = [...handle.root.querySelectorAll<HTMLElement>(".orbit-list-line")]
            .find(el => el.querySelector(".orbit-list-words")?.textContent?.trim() === title);
          return [row?.querySelector(".orbit-list-words")?.textContent?.trim() ?? "", row?.querySelector(".orbit-list-more")?.textContent?.trim() ?? ""];
        };
        const startParts = rowParts("Start with Orbit");
        const topParts = rowParts("Keep track of tasks");

        const tasksRow = [...handle.root.querySelectorAll<HTMLElement>("[role='option'], [role='row'], button, .orbit-list-row")]
          .find(el => el.innerText.includes("Keep track of tasks"));
        tasksRow?.click();
        await waitFor(() => handle.root.querySelector("svg.orbit-guide-svg") !== null, "tasks page and inline SVG");

        const tasksTitle = handle.root.querySelector(".orbit-page-title")?.textContent?.trim() ?? "";
        const tasksText = handle.root.innerText;
        const drawingNameEn = handle.root.querySelector<HTMLElement>(".orbit-guide-drawing")?.dataset.drawing ?? null;
        const svgStyleText = handle.root.querySelector(".orbit-guide-svg style")?.textContent ?? "";
        const alertText = handle.root.querySelector(".orbit-alert-bar")?.textContent?.trim() ?? "";

        const switchBtn = [...handle.root.querySelectorAll<HTMLButtonElement>(".orbit-alert-bar button")]
          .find(b => b.textContent?.includes("Switch on"));
        switchBtn?.click();
        await new Promise(r => setTimeout(r, 20));

        handle.setModules([{ ...taskModOff, state: "running" }, boardModOn]);
        await waitFor(() => handle.root.querySelector(".orbit-alert-bar") === null, "alert cleared when module turns on");

        const backBtn = handle.root.querySelector<HTMLButtonElement>(".orbit-page-bar > button");
        const hasBack = Boolean(backBtn);
        backBtn?.click();
        await waitFor(() => handle.root.innerText.includes("Start here"), "Back to home");

        const startRow = [...handle.root.querySelectorAll<HTMLElement>("[role='option'], [role='row'], button, .orbit-list-row")]
          .find(el => el.innerText.includes("Start with Orbit"));
        startRow?.click();
        await waitFor(() => handle.root.innerText.includes("Before you begin"), "start page");

        const settingsLink = [...handle.root.querySelectorAll<HTMLAnchorElement>(".orbit-guide-markdown a")]
          .find(a => (a.getAttribute("data-href") ?? a.getAttribute("href") ?? "").includes("settings.md"));
        settingsLink?.click();
        await waitFor(() => (handle.root.querySelector(".orbit-page-title")?.textContent?.trim() ?? "") === "Make Orbit fit you", "settings page via link");

        const backFromSettings = handle.root.querySelector<HTMLButtonElement>(".orbit-page-bar > button");
        backFromSettings?.click();
        await waitFor(() => (handle.root.querySelector(".orbit-page-title")?.textContent?.trim() ?? "") === "Start with Orbit", "Back from settings to start");

        const keptCount = handle.kept.length;
        const lastKept = handle.kept.at(-1);
        handle.end();

        const restored = h.mountGuideSurfaceForTest(orbit.host, {
          workspace: { kind: "solo", name: "Personal" },
          language: "en",
          look: lastKept,
          initial: { page: "export" },
        });
        for (let i = 0; i < 80; i++) {
          if ((restored.root.querySelector(".orbit-page-title")?.textContent?.trim() ?? "") === "Make a PDF, Word or Markdown file") break;
          await new Promise(r => setTimeout(r, 25));
        }
        const restoredTitle = restored.root.querySelector(".orbit-page-title")?.textContent?.trim() ?? "";
        restored.root.querySelector<HTMLButtonElement>(".orbit-page-bar > button")?.click();
        for (let i = 0; i < 80; i++) {
          if ((restored.root.querySelector(".orbit-page-title")?.textContent?.trim() ?? "") === "Start with Orbit") break;
          await new Promise(r => setTimeout(r, 25));
        }
        const restoredBackTitle = restored.root.querySelector(".orbit-page-title")?.textContent?.trim() ?? "";
        restored.end();
        const sandbox = document.createElement("div");
        sandbox.innerHTML = '<span class="internal-embed" src="task-states.svg" alt="States"></span>';
        const dirtySvg = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><style>text{fill:#111}@media(prefers-color-scheme:dark){text{fill:#eee}}</style><a href="javascript:alert(3)"><text>ok</text></a></svg>';
        const replacedCount = h.inlineGuideDrawings(sandbox, { pages: {}, drawings: { "task-states.zh-CN.svg": dirtySvg } }, "zh");
        const sanitizedHtml = sandbox.innerHTML;

        return {
          homeText,
          homeOverflow360, selfHelp,
          startParts,
          topParts,
          tasksTitle,
          tasksText,
          drawingNameEn,
          svgStyleText,
          alertText,
          switched: handle.switched,
          hasBack,
          keptCount,
          lastKept,
          restoredTitle,
          restoredBackTitle,
          replacedCount,
          sanitizedHtml,
        };
      });

      assert.equal(result.homeOverflow360, false, "Guide home fits 360px without horizontal overflow");
      assert.equal(result.selfHelp, false, "Guide does not offer a link to its own instructions");
      assert.deepEqual(result.startParts, ["Start with Orbit", "How do I install it, and what do I try first?"], "a grouped row shows the title first and its question below");
      assert.deepEqual(result.topParts, ["Keep track of tasks", "How do I write down what has to be done, and see what comes next?"], "a Start here row shows the title first and its question below");
      assert.doesNotMatch(result.homeText, /colleague|teammate|Share tasks|team space/i, "no team words on solo home");
      assert.equal(result.tasksTitle, "Keep track of tasks");
      assert.ok(result.tasksText.includes("⌘⇧B"), "custom device hotkey substituted in rendered page");
      assert.equal(result.drawingNameEn, "task-states.svg");
      assert.equal(result.svgStyleText.includes("prefers-color-scheme"), false, "OS media query stripped from inline SVG");
      assert.ok(result.svgStyleText.includes(".theme-dark .orbit-guide-svg-"), "Obsidian .theme-dark controls SVG dark styles");
      assert.ok(result.alertText.includes("Tasks is switched off."), "disabled module single-line banner shown");
      assert.deepEqual(result.switched, [{ module: "task", on: true, for: "device" }], "Switch on calls switchModule");
      assert.equal(result.hasBack, true);
      assert.ok(result.keptCount > 0, "per-tab history persisted via screen.keep");
      assert.equal(result.restoredTitle, "Make a PDF, Word or Markdown file", "initial page opens over restored tab state");
      assert.equal(result.restoredBackTitle, "Start with Orbit", "Back returns to restored tab page");
      assert.equal(result.replacedCount, 1, "internal-embed SVG replaced");
      assert.equal(result.sanitizedHtml.includes("<script"), false, "planted <script> stripped from SVG");
      assert.equal(result.sanitizedHtml.includes("onload"), false, "planted onload stripped from SVG");
      assert.equal(result.sanitizedHtml.includes("javascript:"), false, "planted javascript: href stripped from SVG");
      assert.ok(result.sanitizedHtml.includes('data-drawing="task-states.zh-CN.svg"'), "zh reader gets zh-CN drawing");
    } finally {
      await screen.close();
    }
  });
});
