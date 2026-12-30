import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";

declare const statistics: {
  readonly orbit: { readonly me: { call(operation: unknown, input: object): Promise<unknown> } };
  readonly errors: string[]; readonly today: string; allow(on: boolean): Promise<void>; vault(name: string): void;
};

let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>;
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
after(async () => { files?.close(); await chrome?.close(); });

class View {
  readonly screen: Screen;
  constructor(screen: Screen) { this.screen = screen; }
  async until<A extends unknown[]>(what: string, holds: (...all: A) => unknown, ...all: A) {
    for (let turn = 0; turn < 150; turn++) {
      if (await this.screen.run(holds, ...all).catch(() => false)) return;
      await new Promise(done => setTimeout(done, 40));
    }
    throw new Error(`never came: ${what}. ${JSON.stringify(await this.screen.run(() => ({ text: document.body.innerText.slice(0, 1200), errors: statistics.errors.slice(0, 4) })).catch(String))}`);
  }
  async press(words: string, within = "body", finger = false) {
    const find = (words: string, within: string) => {
      const nameOf = (one: HTMLElement) => { const by = one.getAttribute("aria-labelledby"); return [by ? by.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? "").join(" ") : "", one.textContent ?? ""].join(" ").replace(/\s+/g, " ").trim(); };
      const found = [...document.querySelectorAll<HTMLElement>(`${within} :is(button, [role=button], [role=menuitem], [role=radio], [role=option], [role=tab])`)].filter(one => one.getClientRects().length && (nameOf(one).startsWith(words) || nameOf(one).endsWith(words) || nameOf(one).includes(words))).at(-1);
      if (!found) return null;
      found.scrollIntoView({ block: "center" });
      const { left, top, width, height } = found.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    };
    await this.until(`"${words}" in ${within}`, find, words, within);
    await this.screen.rest(160);
    const at = (await this.screen.run(find, words, within))!;
    if (finger) { await this.screen.touch("touchStart", at); await this.screen.touch("touchEnd"); } else await this.screen.click(at);
    await this.screen.rest(140);
  }
  text(selector: string, index = 0) {
    return this.screen.run((selector: string, index: number) => document.querySelectorAll<HTMLElement>(selector)[index]?.innerText.replace(/\s+/g, " ").trim() ?? null, selector, index);
  }
  count(selector: string) { return this.screen.run((selector: string) => document.querySelectorAll(selector).length, selector); }
  async addMetric(name: string, finger = false) {
    const find = (name: string) => {
      const row = [...document.querySelectorAll<HTMLElement>(".orbit-metrics-catalog .orbit-action-row")].find(one => one.textContent?.includes(name));
      const button = row?.querySelector<HTMLElement>("button");
      if (!button || !button.getClientRects().length) return null;
      button.scrollIntoView({ block: "center" });
      const { left, top, width, height } = button.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    };
    await this.until(`add ${name}`, find, name);
    await this.screen.rest(160);
    const at = (await this.screen.run(find, name))!;
    if (finger) { await this.screen.touch("touchStart", at); await this.screen.touch("touchEnd"); } else await this.screen.click(at);
    await this.screen.rest(140);
  }
}

async function open(ask: string, size: readonly [number, number, boolean?], work: (view: View) => Promise<void>) {
  const screen = await chrome.page(`${files.url}/test/modules/metrics/page/index.html?${ask}`);
  try {
    await screen.size(size[0], size[1], size[2] ?? false);
    const view = new View(screen);
    await view.until("statistics", () => typeof statistics !== "undefined" && !!document.querySelector(".orbit-metric") && !document.querySelector(".orbit-loading-state"));
    await work(view);
    assert.deepEqual(await screen.run(() => statistics.errors), []);
  } finally { await screen.close().catch(() => {}); }
}

describe("composable metric pages in the statistics view", { concurrency: 2 }, () => {
  test("a page stores questions only, non-known figures are never drawn as 0, and explain and forecast open beside it", { timeout: 60_000, tags: ["metrics.metric-pages", "metrics.measure"] }, () => open("vault=year&lang=zh", [1100, 800], async view => {
    const { screen } = view;
    await view.press("更多", ".orbit-page-more");
    await view.press("指标页面", ".orbit-layer");
    await view.until("pages empty", () => document.body.innerText.includes("还没有保存的指标页面"));
    await view.press("新建指标页面", ".orbit-page-actions");
    await view.until("composer", () => !!document.querySelector(".orbit-metrics-composer .orbit-text-field-input"));
    const input = await screen.at(".orbit-metrics-composer .orbit-text-field-input");
    await screen.click(input);
    await screen.type("每周交付");
    await view.addMetric("成员手写新增字数");
    await view.until("one chosen", () => document.body.innerText.includes("已选 1 个指标"));
    await view.press("保存页面", ".orbit-page-actions");
    await view.until("page grid", () => document.querySelectorAll(".orbit-metrics-page-cell").length === 1 && !document.querySelector(".orbit-page-counts .orbit-chip"));
    const tile = await view.text(".orbit-metrics-page-cell");
    assert.ok(tile && tile.includes("成员手写新增字数"), tile ?? "");
    assert.ok(tile && tile.includes("数据不完整"), tile ?? "");
    assert.equal(await screen.run(() => {
      const value = document.querySelector(".orbit-metrics-page-cell .orbit-metric-value")?.textContent ?? "";
      return /(^|[^0-9])0([^0-9]|$)/.test(value);
    }), false, "an incomplete figure is never drawn as zero");
    assert.equal(await screen.run(() => document.querySelector(".orbit-metrics-page-cell .orbit-metric-value")?.textContent ?? ""), "没有数据");
    await view.until("explained", () => (document.querySelector(".orbit-metrics-inspector")?.textContent ?? "").includes("口径版本"));
    const explain = await view.text(".orbit-metrics-inspector");
    assert.ok(explain && explain.includes("数据不完整") && explain.includes("口径版本"), explain ?? "");
    assert.ok((explain ?? "").includes("SUM("), explain ?? "");
    assert.ok((explain ?? "").includes("分子") && (explain ?? "").includes("分母"), explain ?? "");
    await view.press("完工预测", ".orbit-metrics-inspector");
    await view.until("forecast", () => (document.querySelector(".orbit-metrics-inspector")?.textContent ?? "").includes("没有可供预测的完工记录") || (document.querySelector(".orbit-metrics-inspector")?.textContent ?? "").includes("P50 完工日"));
    const forecast = await view.text(".orbit-metrics-inspector");
    assert.ok(forecast && (forecast.includes("没有可供预测的完工记录") || forecast.includes("P50 完工日")), forecast ?? "");

    await view.press("全部指标页面", ".orbit-page-bar");
    await view.until("list again", () => document.body.innerText.includes("每周交付") && document.body.innerText.includes("个人"));
    await view.press("每周交付", ".orbit-metrics-page-list");
    await view.until("reopened page", () => document.querySelectorAll(".orbit-metrics-page-cell").length === 1 && document.body.innerText.includes("成员手写新增字数"));
  }));

  test("a team maintainer publishes a shared page and a phone shows the same page without overflow", { timeout: 60_000, tags: ["metrics.metric-pages"] }, () => open("vault=year&lang=zh&team", [390, 844, true], async view => {
    const { screen } = view;
    await screen.run(() => statistics.allow(true));
    await view.press("更多", ".orbit-page-more", true);
    await view.press("指标页面", ".orbit-layer", true);
    await view.until("pages empty", () => document.body.innerText.includes("还没有保存的指标页面"));
    await view.press("新建指标页面", ".orbit-page-actions", true);
    await view.until("composer", () => !!document.querySelector(".orbit-metrics-composer .orbit-text-field-input"));
    const input = await screen.at(".orbit-metrics-composer .orbit-text-field-input");
    await screen.click(input);
    await screen.type("团队节奏");
    await view.press("共享", ".orbit-metrics-composer", true);
    await view.addMetric("成员手写新增字数", true);
    await view.until("one chosen", () => document.body.innerText.includes("已选 1 个指标"));
    await view.press("保存页面", ".orbit-page-actions", true);
    await view.until("shared page", () => document.querySelectorAll(".orbit-metrics-page-cell").length === 1 && !document.querySelector(".orbit-loading-state"));
    assert.equal(await screen.run(() => document.documentElement.scrollWidth <= innerWidth), true);
    await view.press("全部指标页面", ".orbit-page-bar", true);
    await view.until("shared in list", () => document.body.innerText.includes("团队节奏") && document.body.innerText.includes("共享"));
    assert.equal(await screen.run(() => document.documentElement.scrollWidth <= innerWidth), true);
  }));
});
