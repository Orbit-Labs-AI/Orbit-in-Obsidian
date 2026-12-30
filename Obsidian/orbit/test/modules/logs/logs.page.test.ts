import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test, type TestContext } from "node:test";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";
import type { Bench } from "./page/page.ts";

declare const logs: Bench;
type Language = "zh" | "en";
const pictures = process.env.ORBIT_APP_PICTURES;

let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>;
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
after(async () => { files?.close(); await chrome?.close(); });

class Page {
  readonly screen: Screen;
  readonly say: (zh: string, en: string) => string;
  constructor(screen: Screen, language: Language) { this.screen = screen; this.say = (zh, en) => language === "zh" ? zh : en; }
  static async open(t: TestContext, language: Language = "en", more = "", width = 1100): Promise<Page> {
    const screen = await chrome.page("about:blank");
    t.after(() => screen.close());
    await screen.size(width, 800, width < 600);
    await screen.send("Page.navigate", { url: `${files.url}/test/modules/logs/page/index.html?lang=${language}${more}` });
    const page = new Page(screen, language);
    await page.until("the page", () => "logs" in window && document.querySelector("#view .orbit-page") !== null);
    return page;
  }
  async until<A extends unknown[]>(what: string, holds: (...all: A) => unknown, ...all: A) {
    for (let turn = 0; turn < 100; turn += 1) {
      if (await this.screen.run(holds, ...all).catch(() => false)) return;
      await new Promise(done => setTimeout(done, 40));
    }
    throw new Error(`never came: ${what}\n${await this.text()}\n${chrome.logs.join("\n")}`);
  }
  text() { return this.screen.run(() => document.body.innerText); }
  shows(words: string) { return this.until(words, words => document.body.innerText.includes(words), words); }
  rows() { return this.screen.run(() => [...document.querySelectorAll<HTMLElement>("#view .orbit-logs-beside-list [data-id], #view .orbit-page [role=row][data-id]")].filter(one => one.getClientRects().length > 0).map(one => one.innerText.replace(/\s+/g, " ").trim()).filter((one, at, all) => all.indexOf(one) === at)); }
  async press(words: string) {
    await this.until("something called " + words, words => {
      document.querySelector("[data-aim]")?.removeAttribute("data-aim");
      const all = [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=menuitemcheckbox], [role=option], [role=checkbox], [role=radio], [role=tab], label")].filter(one => one.getClientRects().length > 0);
      const found = all.findLast(one => one.innerText.trim() === words || one.getAttribute("aria-label") === words) ?? all.findLast(one => one.innerText.trim().startsWith(words));
      if (found) found.dataset.aim = "";
      return !!found;
    }, words);
    await this.screen.click(await this.screen.at("[data-aim]"));
  }
  async chooseFailures() {
    await this.press("Failed or refused");
    await this.until("only failures", () => !document.body.innerText.includes("Renamed: Tide table"));
    await this.screen.key("Escape");
    await this.until("filter menu closed", () => ![...document.querySelectorAll('[role="menu"]')].some(menu => menu.getClientRects().length));
  }
  async focus(words: string) {
    await this.until("the row " + words, words => {
      const row = [...document.querySelectorAll<HTMLElement>("#view [data-id]")].find(one => one.innerText.includes(words));
      row?.focus();
      return !!row && document.activeElement === row;
    }, words);
  }
  async picture(name: string) {
    if (!pictures) return;
    mkdirSync(pictures, { recursive: true });
    writeFileSync(join(pictures, name + ".png"), await this.screen.picture());
  }
  async day(words: string, day: string) { await this.press(words); await this.screen.rest(120); await this.screen.type(day); await this.screen.key("Enter"); }
  async clean(...planted: string[]) { assert.deepEqual(await this.screen.run(() => [...logs.errors, ...logs.problems()].filter(one => !one.startsWith("no icon "))), planted); }
}

describe("the page Logs and state, on a real kernel", { concurrency: 3 }, () => {
  for (const language of ["zh", "en"] as const) test(`the day stands in the middle: who did what and when, and one Undo takes the change back (${language})`, { timeout: 40_000, tags: ["logs.acts"] }, async t => {
    const page = await Page.open(t, language), { screen, say } = page;
    await page.shows(say("改名：Harbour guide", "Renamed: Harbour guide"));
    const rows = await page.rows();
    assert.equal(rows.length, 4, rows.join("\n"));
    assert.match(rows[0]!, /Harbour guide.*00:05/);
    assert.match(rows[1]!, /AlphainO.*00:04|alphaino.*00:04/i);
    assert.match(rows[2]!, new RegExp(say("设备离线", "The device is offline")));
    assert.equal(await screen.run(() => document.querySelectorAll("#view .orbit-page-top").length), 1);
    await page.picture("log-" + language);
    await page.focus("Harbour guide");
    await screen.run(() => { logs.undone("t1"); });
    await screen.key("u");
    await page.shows(say("已撤销：改名：Harbour guide", "Undone: Renamed: Harbour guide"));
    assert.equal(await screen.run(() => logs.note()), "Harbour");
    await page.clean();
  });

  for (const language of ["zh", "en"] as const) test(`a failed row says failed with its sign as the first fact at the right, and every row name begins at the title's edge (${language})`, { timeout: 40_000, tags: ["logs.acts"] }, async t => {
    for (const width of [1100, 390]) {
      const page = await Page.open(t, language, "", width), { screen, say } = page;
      await page.shows(say("没有同步", "Did not sync"));
      await page.until(`the failed row in a list that knows its width (${width})`, slim => {
        const list = document.querySelector(".orbit-logs-beside-list [role=treegrid]");
        return !!list && list.hasAttribute("data-slim") === slim
          && document.querySelectorAll(".orbit-logs-beside-list .orbit-state-mark[data-state='failed']").length === 1;
      }, width < 600);
      const look = () => {
        const titleLeft = document.querySelector(".orbit-page-title")!.getBoundingClientRect().left;
        const rows = [...document.querySelectorAll<HTMLElement>(".orbit-logs-beside-list [data-id]")].filter(one => one.getClientRects().length);
        const failed = rows.find(one => one.innerText.includes("同步") || one.innerText.includes("sync"))!;
        const normal = rows.find(one => one.innerText.includes("Harbour"))!;
        const firstFact = (row: HTMLElement) => row.querySelector<HTMLElement>(".orbit-list-cell")?.innerText.trim() ?? "";
        return {
          count: document.querySelectorAll(".orbit-logs-beside-list .orbit-state-mark[data-state='failed']").length,
          failedFirst: firstFact(failed), normalFirst: firstFact(normal),
          failedText: failed.innerText.replace(/\s+/g, " "), normalText: normal.innerText.replace(/\s+/g, " "),
          wordsLeft: rows.map(row => Math.round((row.querySelector(".orbit-list-words")!.getBoundingClientRect().left - titleLeft) * 10) / 10),
        };
      };
      const seen = await screen.run(look);
      assert.ok(seen.wordsLeft.every(left => Math.abs(left) <= 1), width + " left " + JSON.stringify(seen.wordsLeft));
      assert.equal(seen.count, 1, JSON.stringify(seen));
      if (width === 1100) {
        assert.equal(seen.failedFirst, say("失败", "Failed"), JSON.stringify(seen));
        assert.notEqual(seen.normalFirst, say("失败", "Failed"));
        assert.doesNotMatch(seen.normalFirst, /Failed|失败/);
      } else {
        assert.match(seen.failedText, new RegExp(say("失败", "Failed")));
        assert.doesNotMatch(seen.normalText, new RegExp(say("失败", "Failed")));
      }
      await page.clean();
    }
  });

  test("a run opens beside the list, says its facts in one sentence, and what it read is one folded line", { timeout: 40_000, tags: ["logs.runs"] }, async t => {
    const page = await Page.open(t), { screen } = page;
    await page.focus("Which labels are still missing?");
    await screen.key("r");
    await page.shows("after 42 s with claude-opus-5-6, about $0.02.");
    const placed = await screen.run(() => {
      const [list, opened] = [".orbit-logs-beside-list", ".orbit-logs-opened"].map(one => document.querySelector(one)!.getBoundingClientRect());
      return { beside: opened!.left >= list!.right, title: document.querySelector<HTMLElement>(".orbit-logs-opened-title")!.innerText };
    });
    assert.deepEqual(placed, { beside: true, title: "Which labels are still missing?" });
    assert.match(await page.text(), /Order the labels/);
    assert.doesNotMatch(await page.text(), /Private/);
    await page.picture("run-beside");
    await page.press("Read 2 sources");
    await page.shows("Private");
    await screen.key("Escape");
    await page.until("the run is closed and its row has the focus", () => !document.querySelector(".orbit-logs-opened") && (document.activeElement as HTMLElement).innerText.includes("Which labels"));
    await page.clean();
  });

  test("on a phone the run takes the place of the list, and closing leads back to its row", { timeout: 40_000, tags: ["logs.runs"] }, async t => {
    const page = await Page.open(t, "zh", "", 390), { screen } = page;
    await page.focus("还缺哪些标签");
    await page.picture("log-phone");
    await screen.key("Enter");
    await page.shows("模型是 claude-opus-5-6，约 0.02 美元。");
    assert.deepEqual(await screen.run(() => [document.querySelector(".orbit-logs-beside-list")!.getClientRects().length, document.activeElement!.className.includes("orbit-logs-opened-title"), document.documentElement.scrollWidth <= innerWidth]), [0, true, true]);
    await page.picture("run-phone");
    await page.press("关闭");
    await page.until("back at the row", () => (document.activeElement as HTMLElement).innerText.includes("还缺哪些标签"));
    await page.clean();
  });

  test("what narrows the day stands behind one sign, what is rare behind another: a filter is one sentence that one press takes off, and an empty day leads to the last one with entries", { timeout: 40_000, tags: ["logs.acts"] }, async t => {
    const page = await Page.open(t), { screen } = page;
    await page.shows("Did not sync");
    await page.press("Filter");
    await page.shows("From other devices and sync");
    assert.doesNotMatch(await page.text(), /others/);
    await page.picture("more");
    await page.chooseFailures();
    assert.equal((await page.rows()).length, 1);
    const chip = "#view .orbit-page-counts .orbit-filter-chip";
    assert.equal(await screen.run(selector => document.querySelector(selector + " .orbit-filter-chip-words")?.textContent, chip), "Failed or refused");
    await screen.click(await screen.at(chip));
    await page.shows("Renamed: Tide table");
    assert.equal(await screen.run(selector => document.querySelector(selector) === null, chip), true);
    await page.day("Today", "yesterday");
    await page.shows("Created an entry: Tide table");
    await page.day("Yesterday", "2026-01-05");
    await page.shows("Nothing was logged on this day");
    await page.day("5 Jan", "tomorrow");
    await page.shows("Nothing was logged on this day");
    await page.press("See Today");
    await page.shows("Renamed: Harbour guide");
    await page.clean();
  });

  test("a long keyboard query has one shared search control; clearing it by touch keeps the kind filter", { timeout: 40_000, tags: ["logs.acts"] }, async t => {
    const page = await Page.open(t), { screen } = page;
    await page.shows("Did not sync");
    await page.press("Filter");
    await page.chooseFailures();
    await page.focus("Did not sync");
    await screen.key("/");
    await page.until("search focus", () => document.activeElement?.matches(".orbit-page-find input"));
    const query = "A very long journal search that should never fit in one compact field";
    await screen.type(query);
    await page.shows("No entry fits");
    await screen.key("Tab");
    await screen.key("Tab");
    await page.until("focus outside search", () => !document.activeElement?.closest(".orbit-page-find"));
    const visibleChips = () => screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-page-counts .orbit-filter-chip-words")]
      .filter(one => one.getClientRects().length).map(one => one.textContent));
    assert.deepEqual(await visibleChips(), ["Failed or refused"]);
    assert.equal(await screen.run(() => {
      const input = document.querySelector<HTMLInputElement>(".orbit-page-find input")!;
      return input.getClientRects().length ? input.value : null;
    }), query);
    await screen.size(360, 800, true);
    const chip = ".orbit-page-searched .orbit-filter-chip";
    await page.until("collapsed query", selector => document.querySelector(selector)?.getClientRects().length, chip);
    assert.deepEqual(await visibleChips(), [query, "Failed or refused"]);
    await screen.touch("touchStart", await screen.at(".orbit-page-searched"));
    await screen.touch("touchEnd");
    await page.shows("Did not sync");
    assert.deepEqual(await visibleChips(), ["Failed or refused"]);
    assert.doesNotMatch(await page.text(), /Renamed: Tide table/);
    await page.clean();
  });

  test("in a team an act that nobody has proven says so where the name stands, and is found by these words", { timeout: 40_000, tags: ["logs.acts"] }, async t => {
    const page = await Page.open(t, "en", "&team"), { screen } = page;
    await screen.run(async () => { logs.unproven(); await logs.show(); });
    await page.shows("Renamed: Channel map");
    assert.match((await page.rows()).join("\n"), /Channel map.*Somebody not known yet/s);
    await page.picture("log-unproven");
    await screen.click(await screen.at("#view input[type=search], #view .orbit-page-find input"));
    await screen.type("not known");
    await page.shows("Renamed: Channel map");
    await page.clean();
  });

  test("a long day comes in parts, and what could not be read is said", { timeout: 40_000, tags: ["logs.acts"] }, async t => {
    const page = await Page.open(t), { screen } = page;
    await screen.run(async () => { logs.many(130); logs.miss("The sync log is locked."); await logs.show(); });
    await page.shows("Some of it can't be read now, so this is not complete. The sync log is locked.");
    await page.press("Earlier");
    await page.press("Back to the newest");
    await page.clean();
  });

  for (const language of ["zh", "en"] as const) test(`the state shows first what stands still, with one button beside it that does the step, and leaves the inbox to the head of the page (${language})`, { timeout: 40_000, tags: ["logs.state"] }, async t => {
    const page = await Page.open(t, language), { screen, say } = page;
    await screen.run(async () => { await logs.breakMap(); await logs.wait(3); });
    await page.shows(say("没能启动，它的功能现在用不了。", "It could not start, so it can't be used now."));
    assert.equal(await screen.run(() => document.querySelector("#view .orbit-foot-line")), null, "how many wait stands in the head of every page");
    const text = await page.text();
    assert.ok(text.indexOf(say("港口地图", "Harbour map")) < text.indexOf(say("整理标签", "Sorting the labels")), text);
    await page.picture("state-" + language);
    await page.press(say("再试一次", "Try again"));
    await page.until("the map is well again", words => !document.body.innerText.includes(words), say("港口地图", "Harbour map"));
    await page.focus(say("整理标签", "Sorting the labels"));
    await page.press(say("停止", "Stop"));
    await page.shows(say("没有什么停着", "Nothing stands still"));
    assert.deepEqual(await screen.run(() => logs.called), ["again frail", "stop labels"]);
    await page.clean("Error: no map");
  });

  test("a report holds nothing that names or quotes anybody until it is ticked, and is copied as it was read", { timeout: 40_000, tags: ["logs.report"] }, async t => {
    const page = await Page.open(t), { screen } = page;
    await page.shows("Did not sync");
    await page.press("More");
    await page.press("Copy report…");
    await page.shows("[person] renamed [item]");
    assert.doesNotMatch(await screen.run(() => document.querySelector<HTMLElement>(".orbit-logs-excerpt")!.innerText), /Ada|Question/);
    await page.picture("report");
    await page.press("Include contents and prompts");
    await page.shows("Question: Which labels are still missing?");
    await page.press("Copy");
    await page.until("it is copied", () => logs.copied.length === 1);
    assert.deepEqual(await screen.run(() => logs.copied), ["Orbit 0.1.0-dev.24\n[person] renamed [item]\nQuestion: Which labels are still missing?"]);
    await page.clean();
  });

  test("without a clipboard the report stays and says how to copy it by hand", { timeout: 40_000, tags: ["logs.report"] }, async t => {
    const page = await Page.open(t), { screen } = page;
    await screen.run(() => { logs.refuseClipboard(); });
    await page.press("More");
    await page.press("Copy report…");
    await page.shows("[person] renamed [item]");
    await page.press("Copy");
    await page.shows("Select the text below and copy it manually.");
    assert.equal(await screen.run(() => document.querySelectorAll(".orbit-logs-excerpt").length), 1);
    await page.clean();
  });

  test("the page shows only what the operations answer: a record in the device's own log is not read past them", { timeout: 40_000, tags: ["logs.acts"] }, async t => {
    const page = await Page.open(t), { screen } = page;
    await page.shows("Did not sync");
    await screen.run(async () => { await logs.secret(); await logs.show(); });
    await page.shows("Did not sync");
    assert.doesNotMatch(await page.text(), /Straight from the device/);
    await page.clean();
  });

  test("until the log can be read, the page is the state alone and offers nothing that would fail", { timeout: 40_000, tags: ["logs.state"] }, async t => {
    const page = await Page.open(t, "en", "&early=1"), { screen } = page;
    await page.shows("Sorting the labels");
    assert.doesNotMatch(await page.text(), /Did not sync|Renamed: Tide table/);
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll<HTMLElement>("#view [role=radio], #view [role=tab]")].map(one => one.innerText)), []);
    await page.clean();
  });
});
