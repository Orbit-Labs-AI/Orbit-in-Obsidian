import assert from "node:assert/strict";
import { resolve } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, MOD, installWith, walk } from "../../e2e/hand.ts";
import type { Walk } from "./search.modules.ts";

declare const searchWalk: Walk;
const session = await openOrbitApp({ name: "search-page", deadlineMs: 90_000 });
await installWith(session.pluginDir, resolve(import.meta.dirname, "search.modules.ts"), "modules", true);
const hand = new Hand((method, params) => session.host.cdp!.send(method, params));
const field = ".orbit-search .orbit-page-find input";
const active = () => (document.activeElement as HTMLElement)?.dataset.id;

await walk(session, hand, "Search", () => hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running), [
  ["the field is ready and no half-composed words go to search", async () => {
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("search.open"), {});
    });
    await hand.until("search field", field => document.querySelector(field), field);
    await hand.run(field => {
      const input = document.querySelector<HTMLInputElement>(field)!;
      input.focus();
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.value = "gang";
      input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
    }, field);
    assert.equal(await hand.run(() => searchWalk.asks.length), 0);
    await hand.run(field => {
      const input = document.querySelector<HTMLInputElement>(field)!;
      input.value = "港口";
      input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    }, field);
    await hand.until("marked excerpt", () => document.querySelector(".orbit-search mark")?.textContent === "港口");
    assert.deepEqual(await hand.run(() => searchWalk.asks.map(one => one.words)), ["港口"]);
  }],
  ["fold, expand and keep the selected result as more arrive", async () => {
    await hand.key("ArrowDown", "ArrowDown", 40);
    const id = await hand.run(active);
    assert.ok(id?.includes("Harbour/1.md"));
    await hand.key("ArrowLeft", "ArrowLeft", 37);
    await hand.until("second passage folds", () => !document.querySelector(".orbit-search")?.textContent?.includes("增设照明"));
    await hand.key("ArrowRight", "ArrowRight", 39);
    await hand.until("second passage returns", () => document.querySelector(".orbit-search")?.textContent?.includes("增设照明"));
    await hand.run(() => searchWalk.finish());
    await hand.until("200 finds", () => document.querySelector(".orbit-search .orbit-list")?.getAttribute("aria-rowcount") === "202");
    assert.equal(await hand.run(active), id);
    assert.ok(await hand.run(() => document.querySelector(".orbit-search .orbit-foot-line")!.clientHeight < 60));
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 820, deviceScaleFactor: 1, mobile: false });
    await hand.until("1100 px", () => innerWidth === 1100);
    await hand.picture("finds");
    const reachedAt = () => hand.run(() => {
      const row = document.querySelector<HTMLElement>('.orbit-search .orbit-list-line[data-id*="Harbour/2.md"]');
      const after = row?.querySelector<HTMLElement>(".orbit-list-after");
      if (!row || !after) return null;
      return { words: after.innerText.trim(), lines: after.getClientRects().length, row: row.innerText.replace(/\s+/g, " "), width: innerWidth };
    });
    const wide = await reachedAt();
    assert.ok(wide?.words && wide.width === 1100, JSON.stringify(wide));
    assert.equal(wide.lines, 1, JSON.stringify(wide));
    assert.ok(wide.row.includes(wide.words), JSON.stringify(wide));
    assert.ok(!wide.row.includes("按意思匹配") && !wide.row.includes("By meaning"), JSON.stringify(wide));
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await hand.until("reached at 390 px", () => innerWidth === 390 && document.querySelector<HTMLElement>('.orbit-search .orbit-list-line[data-id*="Harbour/2.md"] .orbit-list-after')?.getClientRects().length === 1);
    const narrow = await reachedAt();
    assert.ok(narrow?.words === wide.words && narrow.width === 390, JSON.stringify(narrow));
    assert.equal(narrow.lines, 1, JSON.stringify(narrow));
    assert.ok(narrow.row.includes(narrow.words), JSON.stringify(narrow));
    await hand.picture("finds-390");
    await session.host.cdp!.send("Emulation.clearDeviceMetricsOverride");
    await hand.until("wide again", () => innerWidth > 700);
    await hand.key("Enter", "Enter", 13, MOD);
    await hand.until("opens in tab", () => searchWalk.opened.length);
    assert.deepEqual(await hand.run(() => searchWalk.opened), [{ file: "Harbour/1.md", at: "/key", version: "v1", mark: "港口", beside: "tab" }]);
    await hand.key("Escape", "Escape", 27);
    await hand.until("return to field", field => document.activeElement?.matches(field), field);
  }],
  ["one sign holds the filters; removing one keeps the words", async () => {
    await hand.reach("what was searched", () => document.querySelector(".orbit-search .orbit-foot-line .orbit-button"));
    await hand.until("what was left out", () => document.querySelector(".orbit-popover")?.textContent?.includes("2 PDF"));
    await hand.key("Escape", "Escape", 27);
    await hand.reach("filter sign", () => document.querySelector(".orbit-search .orbit-page-tool button"));
    await hand.until("folder filter", () => document.querySelector(".orbit-popover .orbit-plain-field input"));
    await hand.run(() => document.querySelector<HTMLInputElement>(".orbit-popover .orbit-plain-field input")!.focus());
    await hand.type("Harbour");
    await hand.reach("apply", () => document.querySelector(".orbit-popover .orbit-button[data-tone=main]"));
    await hand.until("folder applied", () => searchWalk.asks.at(-1)?.path === "Harbour");
    await hand.reach("remove", () => document.querySelector(".orbit-search .orbit-page-counts > .orbit-filter-chip"));
    await hand.until("folder removed", () => !searchWalk.asks.at(-1)?.path);
    assert.equal(await hand.run(() => searchWalk.asks.at(-1)?.words), "港口");
    await hand.run(() => {
      const body = document.querySelector(".orbit-search .orbit-page-body")!;
      body.scrollTop = body.scrollHeight;
    });
    await hand.until("300-character title", () => document.querySelector(".orbit-search")?.textContent?.includes("岛".repeat(300)));
    assert.equal(await hand.run(() => {
      const body = document.querySelector(".orbit-search .orbit-page-body")!;
      return body.scrollWidth > body.clientWidth;
    }), false);
  }],
  ["one opened result remembers the search and the named copy reuses it", async () => {
    await hand.reach("open a result", () => document.querySelector(".orbit-search .orbit-list-line:not([data-away]) .orbit-list-more"));
    await hand.until("result opened", () => searchWalk.opened.length > 1);
    await hand.reach("more", () => document.querySelector(".orbit-search .orbit-page-more button"));
    await hand.reach("save search", () => document.querySelector("[data-line='search.save']"));
    await hand.until("name", () => document.querySelector(".orbit-popover .orbit-plain-field input"));
    await hand.run(() => {
      const input = [...document.querySelectorAll<HTMLInputElement>(".orbit-popover .orbit-plain-field input")].at(-1)!;
      input.focus();
      input.select();
    });
    await hand.type("Morning departures");
    await hand.reach("keep name", () => [...document.querySelectorAll(".orbit-popover .orbit-button[data-tone=main]")].at(-1));
    await hand.until("closed", () => !document.querySelector(".orbit-popover"));
    const hidden = await hand.run(field => !document.querySelector<HTMLInputElement>(field)?.getClientRects().length, field);
    if (hidden) {
      await hand.reach("open search field", () => document.querySelector(".orbit-search .orbit-page-seek button"));
      await hand.until("search field visible", field => !!document.querySelector<HTMLInputElement>(field)?.getClientRects().length, field);
    }
    await hand.run(field => {
      const input = document.querySelector<HTMLInputElement>(field)!;
      input.focus();
      input.select();
    }, field);
    await hand.key("Backspace", "Backspace", 8);
    await hand.until("saved and recent rows", () => {
      const keys = [...document.querySelectorAll<HTMLElement>(".orbit-search .orbit-list-line")].map(row => row.dataset.id);
      return keys.some(id => id?.startsWith("search:")) && keys.some(id => id?.startsWith("recent:"));
    });
    await hand.picture("kept");
    const saved = '.orbit-search [data-id^="search:"] .orbit-list-name';
    const point = await hand.run(selector => {
      const { left, top, width, height } = document.querySelector(selector)!.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    }, saved);
    await session.host.cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
    await hand.press("remove just the saved search", "Delete saved search");
    await hand.until("only the recent entry remains", selector => !document.querySelector(selector) && !!document.querySelector('.orbit-search [data-id^="recent:"]'), saved);
    await hand.press("undo from the deletion notice", "Undo");
    await hand.until("the saved name returns", selector => document.querySelector<HTMLElement>(selector)?.innerText.includes("Morning departures"), saved);
    await hand.reach("reopen", () => document.querySelector('.orbit-search [data-id^="search:"] .orbit-list-name'));
    await hand.until("saved words", field => document.querySelector<HTMLInputElement>(field)?.value === "港口" && document.querySelector(".orbit-search mark"), field);
  }],
]);
