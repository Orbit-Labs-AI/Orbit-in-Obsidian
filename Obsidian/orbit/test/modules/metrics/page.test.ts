import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { Asked } from "../../../src/contracts/metrics.ts";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";

declare const statistics: {
  readonly orbit: { readonly me: { call(operation: unknown, input: object): Promise<unknown> }; named(id: string): unknown; as(by: object, via: string): { call(operation: unknown, input: object): Promise<{ out: unknown }> } };
  readonly questions: Asked[]; readonly errors: string[]; readonly today: string; allow(on: boolean): Promise<void>; look(): { who: string; all: boolean; centre: string; days: number; day: string | null; metrics: Record<string, string>; from: string }; breaks(on: boolean): void; recount(): void; vault(name: string): void;
};
type Ask = { readonly front?: true; readonly vault?: string; readonly lang?: "en"; readonly size?: readonly [number, number, boolean?]; readonly input?: object; readonly look?: object; readonly off?: string; readonly team?: true };

let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>;
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
after(async () => { files?.close(); await chrome?.close(); });

class Page {
  readonly screen: Screen;
  constructor(screen: Screen) { this.screen = screen; }
  async until<A extends unknown[]>(what: string, holds: (...all: A) => unknown, ...all: A) {
    for (let turn = 0; turn < 120; turn++) { if (await this.screen.run(holds, ...all).catch(() => false)) return; await new Promise(done => setTimeout(done, 40)); }
    throw new Error(`never came: ${what}. ${JSON.stringify(await this.screen.run(() => ({ above: document.querySelector(".orbit-page-second")?.textContent, tiles: [...document.querySelectorAll<HTMLElement>("[data-tile]")].map(one => one.dataset.tile), look: statistics.look(), errors: statistics.errors.slice(0, 4) })).catch(String))}`);
  }
  /** The control with these words, by the pointer a person has here. */
  async press(words: string, within = "body", finger = false) {
    const find = (words: string, within: string) => {
      const nameOf = (one: HTMLElement) => { const by = one.getAttribute("aria-labelledby"); return ((by ? by.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? "").join(" ") : "") || one.textContent || "").replace(/\s+/g, " ").trim(); };
      const found = [...document.querySelectorAll<HTMLElement>(`${within} :is(button, [role=button], [role=menuitem], [role=radio], [role=option])`)].filter(one => one.getClientRects().length && (nameOf(one).startsWith(words) || nameOf(one).endsWith(words))).at(-1);
      if (!found) return null;
      found.scrollIntoView({ block: "center" });
      const { left, top, width, height } = found.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    };
    await this.until(`"${words}" in ${within}`, find, words, within);
    await this.screen.rest(160);
    const at = (await this.screen.run(find, words, within))!;
    if (finger) { await this.screen.touch("touchStart", at); await this.screen.touch("touchEnd"); } else await this.screen.click(at);
    await this.screen.rest(120);
  }
  /** A tool of the page, which a phone keeps under More. */
  async tool(words: string, finger = false) {
    const seen = await this.screen.run((words: string) => [...document.querySelectorAll(".orbit-page-tool button")].some(one => one.getClientRects().length > 0 && one.textContent!.includes(words)), words);
    if (!seen) {
      const at = await this.screen.at(".orbit-page-more button");
      if (finger) { await this.screen.touch("touchStart", at); await this.screen.touch("touchEnd"); } else await this.screen.click(at);
    }
    await this.press(words, seen ? ".orbit-page-tool" : ".orbit-layer", finger);
  }
  /** The period that is chosen, on a phone with its line in the menu. */
  period() { return this.screen.run(() => document.querySelector('.orbit-page-views [aria-checked="true"] .orbit-segmented-name')!.textContent!); }
  /** What narrows the page, and what is said about its numbers, without the names that only a screen reader says. */
  above() {
    return this.screen.run(() => [".orbit-page-counts > .orbit-filter-chip", ".orbit-page-news", ".orbit-page-foot"].map(at => {
      const copy = document.querySelector(at)?.cloneNode(true) as HTMLElement | undefined;
      for (const one of copy?.querySelectorAll("[data-unseen], [hidden]") ?? []) one.remove();
      return copy?.textContent ?? "";
    }).join("").replace(/\s+/g, ""));
  }
  tile(id: string) { return this.screen.run((id: string) => document.querySelector<HTMLElement>(`[data-tile="${id}"]`)?.innerText.replace(/\s+/g, " ") ?? null, id); }
  asked(from = 0) { return this.screen.run((from: number) => statistics.questions.slice(from).map(({ days, to }) => `${days} to ${to === statistics.today ? "today" : to}`), from); }
  count() { return this.screen.run(() => statistics.questions.length); }
  day(back: number) { return this.screen.run((back: number) => { const day = new Date(`${statistics.today}T00:00:00Z`); day.setUTCDate(day.getUTCDate() - back); return day.toISOString().slice(0, 10); }, back); }
}
async function stand({ front, vault = "year", lang, size = [1280, 900], input, look, off, team }: Ask, work: (page: Page) => Promise<void>) {
  const ask = new URLSearchParams({ vault, ...lang && { lang }, ...off && { off }, ...team && { team: "" }, ...input && { input: JSON.stringify(input) }, ...!front && { look: JSON.stringify({ ...look, all: true }) } });
  const screen = await chrome.page(`${files.url}/test/modules/metrics/page/index.html?${ask}`);
  try {
    await screen.size(size[0], size[1], size[2] ?? false);
    const page = new Page(screen);
    await page.until("the numbers", () => typeof statistics !== "undefined" && !!document.querySelector(".orbit-metric") && !document.querySelector(".orbit-loading-state"));
    if (!front) await page.until("the grid", () => document.querySelectorAll("[data-tile] .orbit-metric").length > 5);
    await work(page);
    assert.deepEqual(await screen.run(() => statistics.errors), []);
  } finally { await screen.close().catch(() => {}); }
}

describe("the page Statistics, on the real kernel", { concurrency: 3 }, () => {
  for (const narrow of [false, true]) test(`one figure at a time: change the subject, see details, open every number and return (${narrow ? "finger" : "mouse"})`, { timeout: 40_000, tags: ["metrics.statistics", "metrics.layout"] }, () => stand({ front: true, size: narrow ? [390, 844, true] : [1100, 800] }, async page => {
    const { screen } = page;
    assert.deepEqual(await screen.run(() => [
      document.querySelectorAll(".orbit-metric").length,
      document.querySelectorAll(".orbit-metric[data-chosen]").length,
      document.querySelectorAll(".orbit-page-more button").length,
      document.querySelectorAll(".orbit-chart-grid, .orbit-heatmap, .orbit-disclosure-body").length,
      document.querySelectorAll(".orbit-trend-chart").length,
      document.documentElement.scrollWidth <= innerWidth,
    ]), [3, 1, 1, 0, 1, true]);
    assert.equal((await page.asked()).some(q => q.startsWith("371 ")), false);
    await page.press("完成的任务", ".orbit-action-row", narrow);
    await page.until("the new subject", () => statistics.look().centre === "tasks" && document.querySelector(".orbit-metric[data-chosen] .orbit-metric-label")?.textContent === "完成的任务");
    await page.press("现在", ".orbit-disclosure", narrow);
    await page.until("daily details", () => !!document.querySelector(".orbit-disclosure-body [role=gridcell]"));
    await page.press("更多", ".orbit-page-more", narrow);
    await page.press("全部数字", ".orbit-layer", narrow);
    await page.until("the whole grid", () => statistics.look().all && !!document.querySelector('[data-tile="year"]'));
    await page.tool("返回", narrow);
    await page.until("the subject stayed", () => !statistics.look().all && statistics.look().centre === "tasks" && !!document.querySelector(".orbit-disclosure-body"));
  }));

  for (const narrow of [false, true]) test(`without data one sentence stands there and no chart; the state of Git stands by itself at the foot (${narrow ? "phone" : "desktop"})`, { timeout: 40_000, tags: ["metrics.statistics", "metrics.partial-results"] }, () => stand({ front: true, size: narrow ? [390, 844, true] : [1100, 800] }, async page => {
    const { screen } = page, top = await screen.run(() => {
      const chart = document.querySelector(".orbit-trend-chart")!, line = chart.querySelector('line[stroke="var(--orbit-line)"]')!.getBoundingClientRect().top, lines = [...chart.querySelectorAll("line")].map(one => one.getBoundingClientRect().top);
      return { room: Math.min(line, ...lines) - Math.max(0, ...[...chart.querySelectorAll(".orbit-trend-chart-readout > *")].map(one => one.getBoundingClientRect().bottom)), signs: chart.querySelectorAll("button").length };
    });
    assert.ok(top.room >= 0, `what is read at the last point lies ${-top.room} px over the uppermost line`);
    assert.equal(top.signs, 0, "the sign for the table stands in the line of the page");
    if (narrow) await page.tool("查看数据表", true); else await page.press("查看数据表", ".orbit-page-counts");
    await page.until("the table", () => !!document.querySelector(".orbit-trend-chart table"));
    await screen.run(() => statistics.vault("empty"));
    await page.until("one sentence", () => /没有可统计的内容/.test(document.querySelector(".orbit-page-main")!.textContent!));
    assert.deepEqual(await screen.run(() => [document.querySelectorAll(".orbit-metric, .orbit-trend-chart, .orbit-page-counts .orbit-unfolding-action").length, (document.querySelector(".orbit-page-main")!.textContent!.match(/没有/g) ?? []).length]), [0, 1]);
    await screen.run(() => statistics.vault("failed"));
    await page.until("the state of Git", () => /Git/.test(document.querySelector(".orbit-page-foot")?.textContent ?? ""));
    assert.doesNotMatch(await screen.run(() => document.querySelector(".orbit-disclosure")!.textContent!), /Git/);
  }));

  test("the front keeps the start date in the trend caption, not in the toolbar", { timeout: 40_000, tags: ["metrics.partial-results"] }, () => stand({ front: true, vault: "half" }, async page => {
    const labels = await page.screen.run(() => [
      document.querySelector(".orbit-page-title")?.textContent ?? "",
      document.querySelector(".orbit-trend-chart-title")?.textContent ?? "",
    ]);
    assert.match(labels[1]!, /写作从 .*开始统计。.*日均/);
    assert.doesNotMatch(labels[0]!, /写作从/);
  }));

  test("the front exports the period directly, asks for the squares only for a year, and follows the selected number", { timeout: 40_000, tags: ["metrics.statistics", "metrics.heatmap", "metrics.daily"] }, () => stand({ front: true, lang: "en" }, async page => {
    const { screen } = page;
    await screen.run(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: async ([item]: ClipboardItem[]) => {
        Object.assign(window, { csv: await (await item!.getType("text/plain")).text() });
      } } });
    });
    await page.press("More", ".orbit-page-more");
    await page.press("Copy as CSV", ".orbit-layer");
    await page.until("the period", () => (window as unknown as { csv: string }).csv.split("\n").length === 31);
    await page.press("Year", ".orbit-page-views");
    await page.until("the year only", () => !!document.querySelector(".orbit-heatmap") && !document.querySelector(".orbit-trend-chart"));
    assert.ok((await page.asked()).includes("371 to today"));
    await page.press("More", ".orbit-page-more");
    await page.press("Comments", ".orbit-layer");
    await page.until("comments for the year", () => statistics.look().centre === "comments" && !!document.querySelector(".orbit-heatmap"));
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll(".orbit-metric")].map(one => [one.querySelector(".orbit-metric-label")!.textContent, one.hasAttribute("data-chosen")])), [["My words", false], ["Notes edited", false], ["Tasks done", false], ["Comments", true]]);
  }));

  for (const span of [1, 365]) test(`the other widgets share the period and offer their tables, including long folder names (${span})`, { timeout: 40_000, tags: ["metrics.hours", "metrics.folder-links", "metrics.score"] }, () => stand({
    size: span === 1 ? [360, 780, true] : [1440, 900], input: { days: span },
  }, async page => {
    await page.tool("自定义");
    for (const title of ["活跃时段", "关联文件夹", "活跃度"]) await page.press(title, ".orbit-chart-grid-offers");
    await page.tool("完成");
    const ids = ["sources", "folders", "keywords", "hours", "related", "score"];
    await page.until("every widget", (ids: string[]) => ids.every(id => !!document.querySelector(`[data-tile="${id}"] :is(.orbit-bar-chart, .orbit-heatmap, .orbit-metric)`)), ids);
    assert.deepEqual(await page.screen.run((ids: string[]) => ids.filter(id => {
      const tile = document.querySelector<HTMLElement>(`[data-tile="${id}"]`)!;
      return tile.scrollWidth > tile.clientWidth + 1;
    }), ids), []);
    assert.match((await page.tile("score"))!, /不代表工作质量/);
    assert.match((await page.tile("hours"))!, /17:00/);
    await page.screen.run(() => statistics.vault("empty"));
    await page.until("the empty answer", () => !document.querySelector(".orbit-loading-state"));
  }));

  test("the team scope tool filters by person until the chip is removed or permission goes away", { timeout: 40_000, tags: ["metrics.member-scope", "metrics.ranking"] }, () => stand({ team: true, front: true }, async page => {
    const { screen } = page;
    assert.equal(await page.above(), "");
    await page.tool("统计范围");
    assert.doesNotMatch(await screen.run(() => document.querySelector(".orbit-layer")?.textContent ?? ""), /Robin/);
    await page.press("我", ".orbit-layer");
    await page.until("my figures", () => statistics.look().who === "me" && document.querySelector(".orbit-metric-label")?.textContent === "我写的字数");
    assert.match(await page.above(), /我/);
    await screen.click(await screen.at(".orbit-page-counts .orbit-filter-chip"));
    await page.until("scope removed", () => statistics.look().who === "everyone" && !document.querySelector(".orbit-page-counts .orbit-filter-chip"));
    await screen.run(() => statistics.allow(true));
    await page.tool("统计范围");
    await page.press("Robin", ".orbit-layer");
    await page.until("a member", () => statistics.look().who === "p-robin" && statistics.questions.at(-1)?.who === "p-robin");
    assert.match(await page.above(), /Robin/);
    await screen.run(() => statistics.allow(false));
    await page.until("back to the team", () => statistics.look().who === "everyone" && !document.querySelector(".orbit-page-counts")?.textContent?.includes("Robin"));
  }));

  test("one period is chosen, and a number says what it is compared with; another period asks anew, and nothing is compared with days that weren't counted", { timeout: 40_000, tags: ["metrics.statistics"] }, () => stand({}, async page => {
    assert.equal(await page.period(), "30 天");
    assert.match((await page.tile("words"))!, /前 30 天/);
    assert.deepEqual(await page.asked(), ["30 to today", "371 to today"]);
    await page.press("一年", ".orbit-page-views");
    await page.until("the year", () => statistics.look().days === 365 && !document.querySelector(".orbit-loading-state"));
    assert.equal(await page.period(), "一年");
    assert.deepEqual(await page.asked(2), ["365 to today"]);
    assert.doesNotMatch((await page.tile("words"))!, /前一年/);
  }));

  test("a chosen day is the day of the whole page; the same press, Escape and its cross lead back, and a day before the period widens it", { timeout: 40_000, tags: ["metrics.day-focus", "metrics.trend", "metrics.heatmap"] }, () => stand({}, async page => {
    const { screen } = page, period = await page.tile("words"), day = await page.day(3);
    const focus = (where: string) => screen.run((where: string) => { document.querySelector<HTMLElement>(where)!.focus(); }, where);
    await focus('[data-tile="trend"] [tabindex="0"][role=img]');
    for (const key of ["End", "ArrowLeft", "ArrowLeft", "ArrowLeft", "Enter"]) await screen.key(key);
    await page.until("the day", () => !!document.querySelector(".orbit-page-counts .orbit-filter-chip"));
    assert.equal((await page.asked()).at(-1), `1 to ${day}`);
    const cell = await screen.run((day: string) => { const at = document.querySelector(`[data-tile="daily"] [data-id="${day}"]`)!; return [at.textContent!.includes("所选"), at.querySelectorAll('[role=gridcell]')[1]!.textContent]; }, day);
    assert.equal(cell[0], true);
    assert.match((await page.tile("words"))!, new RegExp(`我写的字数 .*${cell[1]}`));
    assert.doesNotMatch((await page.tile("words"))!, /前 30 天/);
    await screen.key("Enter");
    await page.until("the period", () => !document.querySelector(".orbit-page-counts .orbit-filter-chip"));
    assert.equal(await page.tile("words"), period);
    for (const way of ["Escape", "cross"]) {
      await screen.key("Enter");
      await page.until("the day again", () => !!document.querySelector(".orbit-page-counts .orbit-filter-chip"));
      if (way === "Escape") await screen.key("Escape"); else await screen.click(await screen.at(".orbit-page-counts .orbit-filter-chip"));
      await page.until(`back by ${way}`, () => !document.querySelector(".orbit-page-counts .orbit-filter-chip"));
      await focus('[data-tile="trend"] [tabindex="0"][role=img]');
    }
    await focus('[data-tile="year"] [role=grid]');
    for (let week = 0; week < 15; week++) await screen.key("ArrowLeft");
    await screen.key("Enter");
    await page.until("a wider period", () => statistics.look().day !== null && statistics.look().days === 365);
  }));

  test("every number says how it is counted, and a chart says it of the metric that somebody chose", { timeout: 40_000, tags: ["metrics.statistics", "metrics.chart-table"] }, () => stand({}, async page => {
    await page.press("怎样算的", '[data-tile="tasks"]');
    await page.until("the definition", () => /算在完成的那一天/.test(document.querySelector(".orbit-popover")?.textContent ?? ""));
    await page.screen.key("Escape");
    await page.press("我写的字数", '[data-tile="trend"] h3');
    await page.press("完成的任务", ".orbit-layer");
    await page.until("the other metric", () => /完成的任务/.test(document.querySelector('[data-tile="trend"] h3')!.textContent!));
    await page.press("说明", '[data-tile="trend"]');
    await page.until("its definition", () => /完成的任务：.*算在完成的那一天/.test(document.querySelector(".orbit-popover")?.textContent ?? ""));
    assert.equal(await page.screen.run(() => statistics.look().metrics["trend"]), "task.done");
  }));

  test("nothing is asked for what is hidden, and what is added again has its numbers", { timeout: 40_000, tags: ["metrics.layout"] }, () => stand({}, async page => {
    await page.tool("自定义");
    await page.press("隐藏", '[data-tile="year"]');
    const before = await page.count();
    await page.screen.run(() => { statistics.recount(); });
    await page.until("the question", (before: number) => statistics.questions.length > before, before);
    assert.deepEqual(await page.asked(before), ["30 to today"]);
    await page.press("全年活跃情况", ".orbit-chart-grid-offers");
    await page.until("the year", () => !!document.querySelector('[data-tile="year"] .orbit-heatmap'));
    assert.ok((await page.asked(before)).includes("371 to today"));
    await page.press("收到的请求", ".orbit-chart-grid-offers");
    await page.until("a number of its own", () => /\d/.test(document.querySelector<HTMLElement>('[data-tile="requests"] .orbit-metric-value')?.innerText ?? ""));
    await page.tool("完成");
  }));

  test("a day without numbers is empty and never 0: in the table, in what is copied, and as the day of the page", { timeout: 40_000, tags: ["metrics.partial-results", "metrics.daily"] }, () => stand({ vault: "half" }, async page => {
    const day = await page.day(8);
    await page.screen.run(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: async ([item]: ClipboardItem[]) => { Object.assign(window, { copied: await (await item!.getType("text/plain")).text() }); } } }); });
    await page.press("更多", '[data-tile="daily"] header');
    await page.press("复制为 CSV", ".orbit-layer");
    await page.until("the copy", () => "copied" in window);
    const [head, ...rows] = (await page.screen.run(() => (window as unknown as { copied: string }).copied)).split("\n"), row = rows.find(one => one.startsWith(day))!.split(",");
    assert.equal(head, "日期,写入,删除,Agent 写入,外部写入,笔记,新建,修改次数,完成任务,评论,决定,审阅");
    assert.deepEqual([rows.length, row.slice(1, 8), row.slice(8).every(one => /^\d+$/.test(one))], [30, ["", "", "", "", "", "", ""], true]);
    assert.deepEqual(await page.screen.run((day: string) => [...document.querySelectorAll(`[data-tile="daily"] [data-id="${day}"] [role=gridcell]`)].slice(1, 8).map(one => one.textContent), day), ["", "", "", "", "", "", ""]);
    await page.screen.click(await page.screen.at(`[data-tile="daily"] [data-id="${day}"]`));
    await page.until("the day", () => /没有数据/.test(document.querySelector<HTMLElement>('[data-tile="words"]')!.innerText));
    assert.match((await page.tile("tasks"))!, /完成的任务 .*\d+ 项/);
  }));

  for (const lang of [undefined, "en"] as const) test(`alone no word speaks of others, with everything added (${lang ?? "zh"})`, { timeout: 40_000, tags: ["metrics.statistics"] }, () => stand({ ...lang && { lang } }, async page => {
    await page.tool(lang ? "Customize" : "自定义");
    const offers = await page.screen.run(() => document.querySelectorAll("[data-offer]").length);
    assert.ok(offers >= 7);
    for (let left = offers; left > 0; left--) { await page.screen.click(await page.screen.at("[data-offer] button")); await page.until("one offer fewer", (left: number) => document.querySelectorAll("[data-offer]").length < left, left); }
    assert.doesNotMatch(await page.screen.run(() => document.body.innerText), /成员|团队|同事|队友|分配|投票|\b(members?|teams?|colleagues?|assign(ed|ments?)|votes?)\b/i);
  }));

  test("by finger at 360 px nothing is wider than the page, buttons are 44 px high, and a tap on a row chooses the day", { timeout: 40_000, tags: ["metrics.statistics", "metrics.daily"] }, () => stand({ lang: "en", size: [360, 780, true] }, async page => {
    const { wide, low } = await page.screen.run(() => {
      const body = document.querySelector<HTMLElement>(".orbit-page-body")!, wide = [...body.querySelectorAll<HTMLElement>("[data-tile]")].filter(one => one.scrollWidth > one.clientWidth + 1 || one.getBoundingClientRect().right > 361).map(one => one.dataset["tile"]);
      const low = [...document.querySelectorAll<HTMLElement>(".orbit-page-actions button, .orbit-chart-grid-tile-head button, .orbit-metric button")].filter(one => one.getClientRects().length && one.getBoundingClientRect().height < 43.5).map(one => one.textContent);
      return { wide, low };
    });
    assert.deepEqual([wide, low], [[], []]);
    const day = await page.day(1), at = await page.screen.at(`[data-tile="daily"] [data-id="${day}"]`);
    assert.match(await page.screen.run((id: string) => document.querySelector<HTMLElement>(`[data-tile="daily"] [data-id="${id}"]`)!.innerText, day), /Written/);
    await page.screen.rest(80);
    await page.screen.touch("touchStart", at);
    await page.screen.touch("touchEnd");
    await page.until("the tapped day", (day: string) => statistics.look().day === day && !!document.querySelector(".orbit-page-counts .orbit-filter-chip"), day);
    await page.screen.click(await page.screen.at(".orbit-page-counts .orbit-filter-chip"));
    await page.until("the period", () => statistics.look().day === null);
  }));

  test("a tab keeps its period, its day and its metrics; opened with something else, that counts once", { timeout: 40_000, tags: ["metrics.statistics"] }, async () => {
    const look = { days: 90, day: null, metrics: { trend: "task.done" }, from: "{}" };
    await stand({ look }, async page => {
      assert.equal(await page.period(), "90 天");
      assert.match(await page.screen.run(() => document.querySelector('[data-tile="trend"] h3')!.textContent!), /完成的任务/);
    });
    await stand({ look, input: { days: 14 } }, async page => {
      assert.equal(await page.period(), "14 天");
      assert.deepEqual(await page.screen.run(() => [statistics.look().days, statistics.look().from]), [14, '{"days":14}']);
    });
    await stand({ look: { ...look, from: '{"days":14}' }, input: { days: 14 } }, async page => { assert.equal(await page.period(), "90 天"); });
  });

  test("numbers that can't be read are said and asked for again; a module that is off takes its numbers along", { timeout: 40_000, tags: ["metrics.partial-results"] }, () => stand({ off: "comment", vault: "failed" }, async page => {
    assert.equal(await page.tile("comments"), null);
    assert.doesNotMatch(await page.screen.run(() => document.querySelector<HTMLElement>('[data-tile="daily"] [role=row]')!.innerText), /评论/);
    assert.match(await page.above(), /暂时无法读取Git历史，已有统计数据保持不变。重试$/);
    assert.equal(await page.screen.run(() => (document.body.innerText.replace(/\s+/g, "").match(/暂时无法读取Git历史/g) ?? []).length), 1, "it is said once");
    const words = await page.tile("words");
    await page.screen.run(() => { statistics.breaks(true); });
    await page.until("the error replaces the warning", () => !!document.querySelector('.orbit-alert-bar[role="alert"]'));
    assert.equal(await page.screen.run(() => document.querySelectorAll(".orbit-alert-bar").length), 1);
    assert.equal(await page.tile("words"), words);
    const before = await page.count();
    await page.press("重试", ".orbit-alert-bar");
    await page.until("asked again", (before: number) => statistics.questions.length > before, before);
    await page.screen.run(() => { statistics.breaks(false); });
    await page.until("the state of Git returns", () => !!document.querySelector(".orbit-page-foot .orbit-button") && !document.querySelector(".orbit-alert-bar"));
    await page.screen.run(() => { statistics.vault("first"); });
    await page.until("only coverage remains", () => !document.querySelector(".orbit-alert-bar, .orbit-page-foot") && document.querySelector(".orbit-page-title")?.textContent?.includes("写作从"));
    assert.equal(await page.above(), "");
  }));

  test("a personal vault without a Git repository shows its numbers without a Git warning, while a broken repository still warns", { timeout: 40_000, tags: ["metrics.statistics", "metrics.partial-results"] }, () => stand({ front: true, vault: "no-git" }, async page => {
    assert.equal(await page.screen.run(() => document.querySelector(".orbit-page-foot")?.textContent ?? ""), "");
    assert.doesNotMatch(await page.screen.run(() => document.body.innerText.replace(/\s+/g, "")), /Git/);
    assert.equal(await page.above(), "");
    await page.screen.run(() => statistics.vault("failed"));
    await page.until("the Git warning", () => /Git/.test(document.querySelector(".orbit-page-foot")?.textContent ?? ""));
    assert.match(await page.above(), /暂时无法读取Git历史，已有统计数据保持不变。重试$/);
    await page.screen.run(() => statistics.vault("no-git"));
    await page.until("the warning goes", () => !document.querySelector(".orbit-page-foot"));
    assert.doesNotMatch(await page.screen.run(() => document.body.innerText.replace(/\s+/g, "")), /Git/);
  }));

  test("the person's own command opens the page as he says, an agent's only offers it", { timeout: 40_000, tags: ["metrics.statistics"] }, () => stand({}, async page => {
    await page.screen.run(() => { void statistics.orbit.me.call(statistics.orbit.named("metrics.open"), { days: 7 }); });
    await page.until("seven days", () => statistics.look().days === 7 && !!document.querySelector("[data-tile] .orbit-metric"));
    const shown = await page.screen.run(async () => (await statistics.orbit.as({ person: "me", agent: { id: "alphaino" } }, "agent").call(statistics.orbit.named("metrics.open"), { days: 90 })).out);
    assert.deepEqual(shown, { shown: "offered" });
    assert.equal(await page.period(), "7 天");
    await page.press("打开统计", ".orbit-toast");
    await page.until("ninety days", () => statistics.look().days === 90);
  }));
});
