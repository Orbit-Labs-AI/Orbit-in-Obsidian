import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { openChrome } from "../../../ui/kit/chrome.ts";
import type { Screen } from "../../../ui/kit/screen.ts";
import { serve } from "../../../ui/kit/serve.ts";
import type { DemoAction } from "./page/page.ts";

declare const cardsDemo: {
  readonly errors: string[];
  readonly actions: DemoAction[];
  speak(lang: "zh" | "en"): void;
  wear(theme: string, size: string): void;
  end(): void;
};

let files: Awaited<ReturnType<typeof serve>>;
let chrome: Awaited<ReturnType<typeof openChrome>>;

before(async () => {
  [files, chrome] = await Promise.all([serve(), openChrome()]);
});

after(async () => {
  await chrome?.close();
  await files?.close();
});

async function until<A extends unknown[]>(screen: Screen, what: string, fn: (...args: A) => unknown, ...args: A) {
  for (let turn = 0; turn < 120; turn++) {
    if (await screen.run(fn, ...args).catch(() => false)) return;
    await new Promise(done => setTimeout(done, 40));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

async function openShowcase(
  opts: { lang?: "zh" | "en"; theme?: string; width: number; height?: number; touch?: boolean; only?: string },
  work: (screen: Screen) => Promise<void>,
) {
  const params = new URLSearchParams({
    lang: opts.lang ?? "zh",
    theme: opts.theme ?? "orbit-light",
    ...(opts.only ? { only: opts.only } : {}),
  });
  const screen = await chrome.page(`${files.url}/test/modules/card/draw/page/index.html?${params}`);
  try {
    await screen.size(opts.width, opts.height ?? 900, opts.touch ?? false);
    await until(screen, "cardsDemo ready", () => typeof cardsDemo !== "undefined" && document.querySelectorAll(".orbit-card").length > 0);
    await screen.rest(60);
    await work(screen);
    assert.deepEqual(await screen.run(() => cardsDemo.errors), []);
  } finally {
    await screen.close().catch(() => {});
  }
}

describe("link cards rendered on a showcase page in Chrome", () => {
  test(
    "all card types and faces render cleanly without overflow, shadows, nested borders, remote img srcs or unsafe links at 280, 360, 550 and 800 px in light/dark and zh/en",
    { timeout: 60_000, tags: ["card.x-post", "card.x-article", "card.github", "card.web", "card.language", "card.refused-reason"] },
    async () => {
      const picDir = process.env.ORBIT_CARD_PICTURES;
      if (picDir) mkdirSync(picDir, { recursive: true });

      const configs: readonly { width: number; lang: "zh" | "en"; theme: string; touch?: boolean; shot?: string }[] = [
        { width: 280, lang: "zh", theme: "orbit-light", touch: true, shot: "zh-light-280.png" },
        { width: 360, lang: "en", theme: "orbit-dark", touch: true, shot: "en-dark-360.png" },
        { width: 550, lang: "zh", theme: "orbit-light", shot: "zh-light-550.png" },
        { width: 800, lang: "en", theme: "orbit-dark", shot: "en-dark-800.png" },
      ];

      for (const cfg of configs) {
        await openShowcase(cfg, async screen => {
          const audit = await screen.run((vpWidth: number) => {
            const slots = [...document.querySelectorAll<HTMLElement>("[data-demo]")];
            const cards = [...document.querySelectorAll<HTMLElement>(".orbit-card")];
            const overflows: string[] = [];
            const shadows: string[] = [];
            const innerBorders: string[] = [];
            const badImgs: string[] = [];
            const badLinks: string[] = [];

            for (const slot of slots) {
              const id = slot.dataset["demo"]!;
              const card = slot.querySelector<HTMLElement>(".orbit-card");
              if (!card) {
                overflows.push(`${id}: missing .orbit-card`);
                continue;
              }
              if (card.scrollWidth > card.clientWidth + 1) {
                overflows.push(`${id}: scrollWidth ${card.scrollWidth} > clientWidth ${card.clientWidth}`);
              }
              const cs = getComputedStyle(card);
              if (cs.boxShadow && cs.boxShadow !== "none") shadows.push(`${id}: ${cs.boxShadow}`);

              for (const child of card.querySelectorAll<HTMLElement>("*")) {
                if (child.closest(".orbit-button")) continue;
                const ccs = getComputedStyle(child);
                const sides = [ccs.borderTopWidth, ccs.borderRightWidth, ccs.borderBottomWidth, ccs.borderLeftWidth];
                if (sides.some(w => parseFloat(w) >= 1)) {
                  innerBorders.push(`${id}: ${child.className}`);
                }
              }

              for (const img of card.querySelectorAll<HTMLImageElement>("img")) {
                const src = img.getAttribute("src") ?? "";
                if (!src.startsWith("blob:") && !src.startsWith("data:image/")) {
                  badImgs.push(`${id}: ${src}`);
                }
              }
              for (const a of card.querySelectorAll<HTMLAnchorElement>("a")) {
                const href = a.getAttribute("href") ?? "";
                if (!href.startsWith("https://") || a.target !== "_blank" || !a.rel.includes("noopener")) {
                  badLinks.push(`${id}: ${href}`);
                }
                if (getComputedStyle(a).textDecorationLine !== "none") badLinks.push(`${id}: underlined at rest, ${a.className}`);
              }
            }

            const docOverflow = document.documentElement.scrollWidth > vpWidth + 1;
            const canvas = (scheme: string) => {
              const probe = document.createElement("div");
              probe.style.colorScheme = "only " + scheme;
              probe.style.backgroundColor = "Canvas";
              document.body.append(probe);
              const color = getComputedStyle(probe).backgroundColor;
              probe.remove();
              return color;
            };
            const lightSchemeBg = getComputedStyle(document.querySelector('[data-demo="scheme-light"] .orbit-card')!).backgroundColor;
            const darkSchemeBg = getComputedStyle(document.querySelector('[data-demo="scheme-dark"] .orbit-card')!).backgroundColor;
            const xssGlobal = (window as unknown as { __xss?: unknown }).__xss;
            const hostileText = document.querySelector('[data-demo="x-hostile"]')?.textContent ?? "";
            const hostileAnchors = [...document.querySelectorAll<HTMLAnchorElement>('[data-demo="x-hostile"] a')].map(a => a.getAttribute("href"));
            const webPlainHasMedia = Boolean(document.querySelector('[data-demo="web-plain"] .orbit-card-web-media'));
            const webPicHasMedia = Boolean(document.querySelector('[data-demo="web-pic"] .orbit-card-web-media img'));
            const videoCountBeforeClick = document.querySelectorAll("video").length;

            return {
              slotCount: slots.length,
              cardCount: cards.length,
              overflows,
              docOverflow,
              shadows,
              innerBorders,
              badImgs,
              badLinks,
              lightSchemeBg,
              darkSchemeBg,
              lightCanvas: canvas("light"),
              darkCanvas: canvas("dark"),
              xssGlobal,
              hostileText,
              hostileAnchors,
              webPlainHasMedia,
              webPicHasMedia,
              videoCountBeforeClick,
            };
          }, cfg.width);

          assert.ok(audit.slotCount >= 40, `expected >= 40 demo cards, got ${audit.slotCount}`);
          assert.equal(audit.cardCount, audit.slotCount);
          assert.deepEqual(audit.overflows, [], `overflows at ${cfg.width}px (${cfg.lang})`);
          assert.equal(audit.docOverflow, false, `document overflow at ${cfg.width}px`);
          assert.deepEqual(audit.shadows, []);
          assert.deepEqual(audit.innerBorders, []);
          assert.deepEqual(audit.badImgs, []);
          assert.deepEqual(audit.badLinks, []);
          assert.notEqual(audit.lightSchemeBg, audit.darkSchemeBg);
          assert.equal(audit.lightSchemeBg, audit.lightCanvas);
          assert.equal(audit.darkSchemeBg, audit.darkCanvas);
          assert.equal(audit.xssGlobal, undefined);
          assert.ok(audit.hostileText.includes("<script>window.__xss=1</script>"));
          assert.ok(audit.hostileText.includes("<img src=x onerror=alert(1)>Safe"));
          assert.deepEqual(audit.hostileAnchors, ["https://x.com/safe", "https://x.com/safe", "https://x.com/safe", "https://example.org/safe"]);
          assert.equal(audit.webPlainHasMedia, false);
          assert.equal(audit.webPicHasMedia, true);
          assert.equal(audit.videoCountBeforeClick, 0);

          if (picDir && cfg.shot) {
            const shot = await screen.picture();
            writeFileSync(join(picDir, cfg.shot), shot);
          }
        });
      }
    },
  );

  test(
    "interactive controls work by real clicks: sensitive veil, inline video, tap-to-load picture with zero layout shift, press/connect/retry/menu and live language switch",
    { timeout: 60_000, tags: ["card.x-post", "card.x-article", "card.github", "card.web", "card.language", "card.refused-reason"] },
    async () => {
      const only = [
        "x-sensitive", "x-video", "x-foreign-video", "x-tap-pic",
        "face-press", "problem-connect-desk", "problem-connect-mobile",
        "problem-blocked-address", "gh-pr", "paper-sensitive", "paper-video", "paper-loading", "paper-press",
      ].join(",");

      await openShowcase({ width: 550, lang: "zh", theme: "orbit-light", only }, async screen => {
        const mediaBefore = await screen.run(() => {
          const el = document.querySelector<HTMLElement>('[data-demo="x-tap-pic"] .orbit-card-media')!;
          const rect = el.getBoundingClientRect();
          return { width: rect.width, height: rect.height, hasImg: Boolean(el.querySelector("img")) };
        });
        assert.ok(mediaBefore.height > 150, `expected reserved height before image load, got ${mediaBefore.height}`);
        assert.equal(mediaBefore.hasImg, false);

        await screen.click(await screen.at('[data-demo="x-tap-pic"] .orbit-card-pic-action button'));
        await until(screen, "tap picture loaded", () => Boolean(document.querySelector('[data-demo="x-tap-pic"] .orbit-card-media img')));
        const mediaAfter = await screen.run(() => {
          const el = document.querySelector<HTMLElement>('[data-demo="x-tap-pic"] .orbit-card-media')!;
          const rect = el.getBoundingClientRect();
          return { width: rect.width, height: rect.height };
        });
        assert.ok(Math.abs(mediaAfter.height - mediaBefore.height) < 1, `media height shifted: ${mediaBefore.height} -> ${mediaAfter.height}`);

        assert.equal(await screen.run(() => document.querySelector('[data-demo="x-sensitive"] .orbit-card-media')?.hasAttribute("data-sensitive")), true);
        await screen.click(await screen.at('[data-demo="x-sensitive"] .orbit-card-veil button'));
        await until(screen, "sensitive uncovered", () => !document.querySelector('[data-demo="x-sensitive"] .orbit-card-veil'));
        assert.equal(await screen.run(() => document.querySelector('[data-demo="x-sensitive"] .orbit-card-media')?.hasAttribute("data-sensitive")), false);

        assert.equal(await screen.run(() => Boolean(document.querySelector('[data-demo="x-foreign-video"] .orbit-card-play'))), false);
        await screen.click(await screen.at('[data-demo="x-video"] .orbit-card-play button'));
        await until(screen, "inline video mounted", () => Boolean(document.querySelector('[data-demo="x-video"] video')));
        const videoSrc = await screen.run(() => document.querySelector<HTMLVideoElement>('[data-demo="x-video"] video')?.getAttribute("src"));
        assert.equal(videoSrc, "https://video.twimg.com/vid/720x1280/v.mp4");

        await screen.click(await screen.at('[data-demo="face-press"] .orbit-card-action button'));
        await screen.click(await screen.at('[data-demo="problem-connect-desk"] .orbit-card-action button'));
        await screen.click(await screen.at('[data-demo="problem-blocked-address"] .orbit-card-action button'));

        await screen.click(await screen.at('[data-demo="gh-pr"] .orbit-card-menu button'));
        await until(screen, "card menu open", () => Boolean(document.querySelector('.orbit-layer[data-kind="menu"]')));
        await screen.click(await screen.at('.orbit-layer[data-kind="menu"] [role="menuitem"]'));
        await until(screen, "card menu closed", () => !document.querySelector('.orbit-layer[data-kind="menu"]'));

        const actions = await screen.run(() => cardsDemo.actions);
        assert.ok(actions.some(a => a.id === "x-tap-pic" && a.kind === "loadPicture" && a.index === 1 && a.trusted));
        assert.ok(actions.some(a => a.id === "face-press" && a.kind === "load" && a.trusted));
        assert.ok(actions.some(a => a.id === "problem-connect-desk" && a.kind === "connect" && a.trusted));
        assert.ok(actions.some(a => a.id === "problem-blocked-address" && a.kind === "load" && a.trusted));
        assert.ok(actions.some(a => a.id === "gh-pr" && a.kind === "menu" && a.trusted));

        const mobileConnectButtons = await screen.run(() => document.querySelectorAll('[data-demo="problem-connect-mobile"] .orbit-card-action button').length);
        assert.equal(mobileConnectButtons, 1, "mobile connect has Retry only, no Connect button");

        const paperAudit = await screen.run(() => ({
          sensitiveStillBlurred: document.querySelector('[data-demo="paper-sensitive"] .orbit-card-media')?.hasAttribute("data-sensitive"),
          sensitiveButtons: document.querySelectorAll('[data-demo="paper-sensitive"] button, [data-demo="paper-sensitive"] .orbit-card-veil').length,
          videoButtonsOrTag: document.querySelectorAll('[data-demo="paper-video"] button, [data-demo="paper-video"] video').length,
          loadingFallbackHref: document.querySelector<HTMLAnchorElement>('[data-demo="paper-loading"] a')?.getAttribute("href"),
          loadingButtons: document.querySelectorAll('[data-demo="paper-loading"] button, [data-demo="paper-loading"] .orbit-loading-state').length,
          pressFallbackHref: document.querySelector<HTMLAnchorElement>('[data-demo="paper-press"] a')?.getAttribute("href"),
          pressButtons: document.querySelectorAll('[data-demo="paper-press"] button').length,
        }));
        assert.deepEqual(paperAudit, {
          sensitiveStillBlurred: true,
          sensitiveButtons: 0,
          videoButtonsOrTag: 0,
          loadingFallbackHref: "https://example.org/whales",
          loadingButtons: 0,
          pressFallbackHref: "https://example.org/whales",
          pressButtons: 0,
        });

        const zhText = await screen.run(() => document.querySelector('[data-demo="problem-blocked-address"]')?.textContent ?? "");
        assert.match(zhText, /私有或保留网络地址/);
        await screen.run(() => cardsDemo.speak("en"));
        await until(screen, "language switched to en", () => /private or reserved address/i.test(document.querySelector('[data-demo="problem-blocked-address"]')?.textContent ?? ""));
        const enPr = await screen.run(() => document.querySelector('[data-demo="gh-pr"]')?.textContent ?? "");
        assert.match(enPr, /Merged/);

        await screen.run(() => cardsDemo.end());
        assert.equal(await screen.run(() => document.querySelectorAll(".orbit-card").length), 0);
      });
    },
  );
});
