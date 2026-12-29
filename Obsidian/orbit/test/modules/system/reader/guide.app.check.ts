import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { emptyPackedGuide } from "../../../../scripts/guide-pack.ts";
import { openOrbitApp } from "../../../e2e/app.ts";
import { Hand, installWith, sampleBundle, walk } from "../../../e2e/hand.ts";

const sample = "../../test/modules/system/reader/sample.ts";
const shotsDir = process.argv[2] ?? process.env.ORBIT_GATE_OUT ?? process.env.ORBIT_APP_PICTURES;
if (shotsDir) console.log(`[shots] ${shotsDir}`);
const FORBIDDEN_SOLO = /\b(?:colleague|teammate|share tasks|team space)\b|同事|团队空间/i;

const session = await openOrbitApp({
  name: "guide-walk",
  deadlineMs: 170_000,
  seedFiles: { "Notes/Welcome.md": "# Welcome\n\nA solo vault for checking the offline Guide.\n" },
});
await installWith(session.pluginDir, sample, "modules", true);

const hand = new Hand(
  (method, params) => session.host.cdp!.send(method, params),
  shotsDir ? join(shotsDir, "guide-") : undefined,
  12_000,
);

const ready = async () => {
  await hand.until("Orbit kernel and open-guide command are ready", () =>
    Boolean((window as any).app?.plugins?.plugins?.orbit?.running)
    && Boolean((window as any).app?.commands?.commands?.["orbit:system.open-guide"]));
};

const steps: [string, () => Promise<void>][] = [];
const step = (name: string, work: () => Promise<void>) => steps.push([name, work]);

step("startup unpacks zero guide bytes and places no Guide icon in the ribbon", async () => {
  const counts = await hand.run(() => (window as any).__orbitGuideUnpackCounts?.());
  assert.deepEqual(counts, { meta: 0, body: 0 }, "start must not unpack guide meta or body");
  const guideRibbon = await hand.run(() =>
    [...document.querySelectorAll(".side-dock-ribbon-action")]
      .filter(el => /guide|指南/i.test(el.getAttribute("aria-label") ?? "")).length);
  assert.equal(guideRibbon, 0, "Guide has no icon in the ribbon");
});

step("opening Guide from General in Settings closes Settings, shows top 3 pages and grouped questions without Places bar or team words", async () => {
  await hand.run(async () => {
    (window as any).app.vault.setConfig("settingsPopoutWindow", false);
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("config.open"), { page: "general" });
  });
  await hand.until("General settings page shows Guide entry", () =>
    [...document.querySelectorAll<HTMLElement>(".modal.mod-settings button, .modal.mod-settings [role='button']")]
      .some(el => /Open the guide|打开指南/.test(el.innerText.trim() || el.getAttribute("aria-label") || "")));

  assert.deepEqual(await hand.run(() => (window as any).__orbitGuideUnpackCounts?.()), { meta: 0, body: 0 }, "General keeps the Guide packed");
  const began = Date.now();
  await hand.press("Open the guide in General settings", "Open the guide");
  await hand.until("Guide home renders with Start here", () =>
    !document.querySelector(".modal.mod-settings")
    && Boolean(document.querySelector(".orbit-view .orbit-page"))
    && document.body.innerText.includes("Start here"));
  const firstPageMs = Date.now() - began;

  const home = await hand.run(() => {
    const view = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .orbit-view")
      ?? document.querySelector<HTMLElement>(".orbit-view");
    const places = view?.querySelectorAll(".orbit-places").length ?? 0;
    const text = view?.innerText ?? "";
    const topLines = view?.querySelector(".orbit-page-top")?.getBoundingClientRect().height ?? 0;
    const counts = (window as any).__orbitGuideUnpackCounts?.();
    return { places, text, topLines, counts };
  });

  console.log(`    [metrics] firstPageMs=${firstPageMs} unpackCounts=${JSON.stringify(home.counts)} topBarHeight=${Math.round(home.topLines)}px`);
  assert.equal(home.places, 0, "Guide has no Places bar above it");
  assert.ok(home.text.includes("Keep track of tasks"), "top page tasks is listed");
  assert.ok(home.text.includes("Start with Orbit"), "grouped page start is listed");
  assert.doesNotMatch(home.text, FORBIDDEN_SOLO, "no team words on solo Guide home");
  assert.deepEqual(home.counts, { meta: 1, body: 1 }, "first open unpacks meta and body once");
  await hand.picture("home");
});

step("search finds tasks, opens page with inline theme-aware SVG and macOS shortcut, and Back returns home", async () => {
  const focused = await hand.run(() => {
    const input = document.querySelector<HTMLInputElement>(".orbit-view .orbit-page-find input");
    if (!input) return false;
    input.focus();
    return true;
  });
  if (!focused) {
    await hand.clickOn(".orbit-view .orbit-page-seek button");
    await hand.until("search input is visible", () => Boolean(document.querySelector<HTMLInputElement>(".orbit-view .orbit-page-find input")?.getClientRects().length));
  }
  await hand.type("Awaiting acceptance");
  await hand.until("search hit for tasks appears", () =>
    [...document.querySelectorAll<HTMLElement>(".orbit-view [role='row']")]
      .some(row => row.innerText.includes("Keep track of tasks")));

  await hand.run(() => {
    const row = [...document.querySelectorAll<HTMLElement>(".orbit-view [role='row']")]
      .find(el => el.innerText.includes("Keep track of tasks"));
    row?.click();
  });

  await hand.until("tasks page renders with inline SVG", () =>
    (document.querySelector(".orbit-view .orbit-page-title")?.textContent?.trim() ?? "") === "Keep track of tasks"
    && document.querySelector(".orbit-view svg.orbit-guide-svg") !== null);

  const pageInfo = await hand.run(() => {
    const view = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .orbit-view") ?? document.querySelector<HTMLElement>(".orbit-view")!;
    const title = view.querySelector(".orbit-page-title")?.textContent?.trim() ?? "";
    const text = view.querySelector(".orbit-guide-markdown")?.textContent ?? "";
    const hasBack = Boolean(view.querySelector(".orbit-page-bar > button"));
    const drawing = view.querySelector<HTMLElement>(".orbit-guide-drawing")?.dataset.drawing ?? null;
    const svgStyle = view.querySelector(".orbit-guide-svg style")?.textContent ?? "";
    const brokenImgs = view.querySelectorAll(".orbit-guide-markdown img").length;
    const places = view.querySelectorAll(".orbit-places").length;
    return { title, text, hasBack, drawing, svgStyle, brokenImgs, places };
  });

  assert.equal(pageInfo.title, "Keep track of tasks");
  assert.equal(pageInfo.hasBack, true, "Back button present on top line");
  assert.equal(pageInfo.places, 0, "still no Places bar on page");
  assert.equal(pageInfo.drawing, "task-states.svg", "inline English SVG drawing rendered");
  assert.equal(pageInfo.brokenImgs, 0, "no unresolved raw img tags left");
  assert.equal(pageInfo.svgStyle.includes("prefers-color-scheme"), false, "OS media query replaced by Obsidian .theme-dark");
  assert.ok(pageInfo.svgStyle.includes(".theme-dark .orbit-guide-svg-"), "Obsidian .theme-dark styles attached");
  assert.equal(pageInfo.text.includes("Ctrl+P"), false, "macOS hides Ctrl+P desktop hint");
  assert.equal(pageInfo.text.includes("简体中文"), false, "GitHub language switcher stripped");
  await hand.picture("tasks");

  await hand.run(() => { document.querySelector<HTMLButtonElement>(".orbit-view .orbit-page-bar > button")?.click(); });
  await hand.until("Back returns to Guide home", () => document.body.innerText.includes("Start here"));
});

step("internal links navigate inside Guide and Back restores the position beyond the original heading", async () => {
  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("system.open-guide"), { page: "start", section: "first-window" });
  });
  await hand.until("start page renders", () =>
    (document.querySelector(".orbit-view .orbit-page-title")?.textContent?.trim() ?? "") === "Start with Orbit"
    && document.body.innerText.includes("Before you begin"));

  const before = await hand.run(() => {
    const link = [...document.querySelectorAll<HTMLAnchorElement>(".orbit-guide-markdown a")]
      .find(a => (a.getAttribute("data-href") ?? a.getAttribute("href") ?? "").includes("settings.md"));
    if (!link) throw new Error("settings.md link not found on start page");
    const scroller = link.closest(".orbit-page-body")!;
    const anchor = scroller.scrollTop;
    scroller.scrollTop += 125;
    const position = scroller.scrollTop;
    link.click();
    return { anchor, position };
  });

  await hand.until("settings page opens inside Guide", () =>
    (document.querySelector(".orbit-view .orbit-page-title")?.textContent?.trim() ?? "") === "Make Orbit fit you");

  await hand.run(() => { document.querySelector<HTMLButtonElement>(".orbit-view .orbit-page-bar > button")?.click(); });
  await hand.until("Back returns from settings to start", () =>
    (document.querySelector(".orbit-view .orbit-page-title")?.textContent?.trim() ?? "") === "Start with Orbit"
    && Boolean(document.querySelector(".orbit-guide-markdown h2")));
  assert.ok(before.position > before.anchor, "the reader moved past the initial heading");
  assert.equal(await hand.run(() => document.querySelector(".orbit-guide-markdown")?.closest(".orbit-page-body")?.scrollTop), before.position);
});

step("solo direct open of team page redirects to its common page", async () => {
  const out = await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return (await orbit.me.call(orbit.named("system.open-guide"), { page: "share-tasks", section: "give" })).out;
  });
  assert.deepEqual(out, { page: "tasks" });
  await hand.until("redirected to tasks page", () =>
    (document.querySelector(".orbit-view .orbit-page-title")?.textContent?.trim() ?? "") === "Keep track of tasks");
});

step("How this works appears beside Export in Settings and opens export#page", async () => {
  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("config.open"), { page: "writing" });
  });
  await hand.until("Writing and export settings page opens", () =>
    document.querySelector(".modal.mod-settings")?.textContent?.includes("Advanced") ?? false);

  await hand.run(() => {
    const rows = [...document.querySelectorAll<HTMLElement>(".modal.mod-settings .setting-item")];
    const adv = rows.find(r => /Advanced|高级/.test(r.innerText));
    const trigger = adv?.querySelector<HTMLElement>("button, .clickable-icon") ?? adv;
    trigger?.click();
  });

  await hand.until("How this works button appears beside Export group heading", () =>
    [...document.querySelectorAll<HTMLButtonElement>(".modal.mod-settings button.orbit-guide-help")]
      .some(btn => btn.getAttribute("aria-label") === "How this works"));

  const helpButtons = await hand.run(() =>
    [...document.querySelectorAll<HTMLButtonElement>(".modal.mod-settings button.orbit-guide-help")].map(btn => {
      const group = btn.closest(".setting-group");
      const title = group?.querySelector(".orbit-settings-heading-title") ?? group?.querySelector(".setting-item-heading .setting-item-name");
      return { text: btn.getAttribute("aria-label") ?? "", group: title?.textContent?.trim() ?? "" };
    }));
  assert.ok(helpButtons.some(b => b.group === "Export"), `Export heading shows How this works: ${JSON.stringify(helpButtons)}`);
  assert.ok(helpButtons.some(b => b.group === "Comments"), `Comments heading shows How this works: ${JSON.stringify(helpButtons)}`);
  assert.equal(helpButtons.some(b => b.group === "Reviews"), false, "Reviews (unowned advanced feature) hides How this works");

  await hand.run(() => {
    const btn = [...document.querySelectorAll<HTMLButtonElement>(".modal.mod-settings button.orbit-guide-help")]
      .find(b => {
        const group = b.closest(".setting-group");
        const title = group?.querySelector(".orbit-settings-heading-title") ?? group?.querySelector(".setting-item-heading .setting-item-name");
        return title?.textContent?.trim() === "Export";
      });
    btn?.click();
  });

  await hand.until("How this works closes Settings and opens export page", () =>
    !document.querySelector(".modal.mod-settings")
    && (document.querySelector(".orbit-view .orbit-page-title")?.textContent?.trim() ?? "") === "Make a PDF, Word or Markdown file");
});

step("measure plugin start time before and after packing the guide", async () => {
  const withoutPack = await sampleBundle(sample, "modules", true, { minify: true, guide: emptyPackedGuide() });
  const withPack = await sampleBundle(sample, "modules", true, { minify: true });
  const measure = async (bundle: Uint8Array): Promise<number> => {
    await hand.run(async () => {
      const app = (window as any).app;
      app.workspace.detachLeavesOfType("orbit-system.guide-view");
      await app.plugins.disablePlugin("orbit");
    });
    await writeFile(join(session.pluginDir, "main.js"), bundle);
    const ms = await hand.run(async () => {
      const t0 = performance.now();
      await (window as any).app.plugins.enablePlugin("orbit");
      for (let i = 0; i < 400; i++) {
        if ((window as any).app?.plugins?.plugins?.orbit?.running) break;
        await new Promise(r => setTimeout(r, 10));
      }
      if (!(window as any).app.plugins.plugins.orbit?.running) throw new Error("Orbit did not start");
      return Math.round(performance.now() - t0);
    });
    return ms;
  };
  const beforeRuns = [await measure(withoutPack), await measure(withoutPack)];
  const afterRuns = [await measure(withPack), await measure(withPack)];
  const afterCounts = await hand.run(() => (window as any).__orbitGuideUnpackCounts?.());
  assert.deepEqual(afterCounts, { meta: 0, body: 0 }, "re-enabled plugin with packed guide still unpacks zero bytes at start");
  console.log(`    [startup] bundleBytes: before=${withoutPack.length} after=${withPack.length} delta=+${withPack.length - withoutPack.length}; startMs: before=${JSON.stringify(beforeRuns)} after=${JSON.stringify(afterRuns)}`);
});

step("only Guide explicitly dismisses Settings before asking Obsidian for a leaf", async () => {
  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("config.open"), { page: "general" });
  });
  await hand.until("Settings is open", () => Boolean(document.querySelector(".modal.mod-settings")));
  const openAtHandoff = await hand.run(async () => {
    const app = (window as any).app;
    const { orbit } = app.plugins.plugins.orbit.running;
    const workspace = app.workspace;
    const getLeaf = workspace.getLeaf;
    let open: boolean | undefined;
    workspace.getLeaf = function (...args: unknown[]) {
      open ??= Boolean(document.querySelector(".modal.mod-settings"));
      return getLeaf.apply(this, args);
    };
    try {
      await orbit.me.call(orbit.named("board.open"), {});
      return open;
    } finally {
      workspace.getLeaf = getLeaf;
    }
  });
  assert.equal(openAtHandoff, true, "leave Settings dismissal for non-Guide views to Obsidian");
});

await walk(session, hand, "guide-walk", ready, steps);
