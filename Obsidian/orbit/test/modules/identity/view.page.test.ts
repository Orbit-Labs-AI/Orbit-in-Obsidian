import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test, type TestContext } from "node:test";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";
import type { Bench } from "./page/page.ts";

declare const identity: Bench;
type Language = "zh" | "en";
const pictures = process.env.ORBIT_APP_PICTURES;

let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>;
before(async () => { [files, chrome] = await Promise.all([serve(), openChrome()]); });
after(async () => { files?.close(); await chrome?.close(); });

class Page {
  readonly screen: Screen;
  readonly language: Language;
  constructor(screen: Screen, language: Language) { this.screen = screen; this.language = language; }
  static async open(t: TestContext, language: Language): Promise<Page> {
    const screen = await chrome.page(`${files.url}/test/modules/identity/page/index.html?lang=${language}`), page = new Page(screen, language);
    t.after(() => screen.close());
    await screen.size(1100, 820);
    await page.until("the page", () => "identity" in window && document.querySelector(".orbit-setting-item") !== null);
    return page;
  }
  async until<A extends unknown[]>(what: string, holds: (...all: A) => unknown, ...all: A) {
    for (let turn = 0; turn < 120; turn += 1) {
      if (await this.screen.run(holds, ...all).catch(() => false)) return;
      await new Promise(done => setTimeout(done, 40));
    }
    throw new Error(`never came: ${what}\n${await this.text()}\n${chrome.logs.join("\n")}`);
  }
  text() { return this.screen.run(() => document.body.innerText); }
  /** Waits until the page has read and drawn what the devices have done. */
  async settled() { await this.screen.rest(120); }
  async press(row: string, words: string) {
    await this.screen.run((row: string, words: string) => {
      document.querySelector("[data-aim]")?.removeAttribute("data-aim");
      const place = row ? [...document.querySelectorAll<HTMLElement>(".orbit-setting-item")].find(one => one.innerText.startsWith(row)) : document.body;
      const found = [...place?.querySelectorAll<HTMLElement>("button") ?? []].filter(one => one.getClientRects().length > 0).find(one => { const t = one.innerText.trim(); return t === words || one.getAttribute("aria-label") === words || t.startsWith(`${words}:`) || t.startsWith(`${words}：`); });
      if (!found) throw new Error(`no "${words}" in "${row}"`);
      found.dataset.aim = "";
    }, row, words);
    await this.screen.click(await this.screen.at("[data-aim]"));
  }
  focused() {
    return this.screen.run(() => {
      const at = document.activeElement as HTMLElement;
      return { row: at.matches(".orbit-setting-item"), in: at.closest<HTMLElement>(".orbit-setting-item")?.innerText.split("\n")[0] ?? null, words: at.matches("button") ? at.innerText.trim() : null };
    });
  }
  /** The page of the kit has no drawing for some signs that Obsidian has. */
  async clean() {
    assert.deepEqual(await this.screen.run(() => [...identity.errors, ...identity.problems()].filter(one => !one.startsWith("no icon "))), []);
  }
}
const W = {
  zh: { mine: "是我的", rename: "改名", failed: "未能保存", advanced: "高级" },
  en: { mine: "It’s mine", rename: "Rename", failed: "Could not save", advanced: "Advanced" },
} as const;

describe("the page Identity and devices in a window, on real kernels with real signatures", { concurrency: 3 }, () => {
  for (const language of ["zh", "en"] as const) test(`after a yes by keyboard the focus is on the row that was answered, and Tab goes on from there (${language})`, { timeout: 40_000, tags: ["identity.trust"] }, async t => {
    const page = await Page.open(t, language), { screen } = page, { mine } = W[language];
    await screen.run(() => identity.bring("iPad", "iPhone"));
    await page.until("both ask", () => document.querySelectorAll(".orbit-setting-item[data-waits]").length === 2);
    assert.equal(await screen.run(() => document.querySelectorAll("#view button:is([data-tone=main], [data-tone=danger])").length), 1, "one filled button, although two devices wait");
    await screen.run(() => { document.querySelector<HTMLElement>("#view button")!.focus(); });
    for (let turn = 0; turn < 20 && (await page.focused()).words !== mine; turn += 1) await screen.key("Tab");
    const asked = await page.focused();
    assert.equal(asked.words, mine);
    await screen.key("Enter");
    await page.until("one is answered", () => document.querySelectorAll(".orbit-setting-item[data-waits]").length === 1);
    assert.deepEqual(await page.focused(), { row: true, in: asked.in, words: null });
    const shown = await screen.run(() => { const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(document.activeElement!); return outlineStyle !== "none" && parseFloat(outlineWidth) > 0 || boxShadow !== "none"; });
    assert.ok(shown, "one sees where the focus is");
    await screen.key("Tab");
    assert.equal((await page.focused()).in, asked.in, "its own action comes next");
    await page.clean();
  });

  test("My name row sets my display name via identity.update({ called }) and keeps the slip open on refusal", { timeout: 40_000, tags: ["identity.alias"] }, async t => {
    const page = await Page.open(t, "zh"), { screen } = page, { rename, failed } = W.zh, slip = ".orbit-popover input";
    await page.press("我的名字", rename);
    await page.until("the slip", (s: string) => document.querySelector(s) !== null, slip);
    await screen.run((s: string) => { document.querySelector<HTMLInputElement>(s)!.select(); }, slip);
    await screen.type("林青");
    await screen.run(() => { identity.mac.onWrite = async () => { throw new Error("该名字已被使用"); }; });
    await screen.key("Enter");
    await page.until("it refuses inline", (f: string) => document.querySelector(".orbit-popover")!.textContent!.includes(f), failed);
    await screen.run(() => { identity.mac.onWrite = undefined; });
    await screen.key("Enter");
    await page.until("my name is shown", () => document.querySelector(".orbit-popover") === null && document.querySelector("#view")!.textContent!.includes("林青"));
    await screen.run(() => identity.again());
    await page.until("my name persists", () => document.querySelector("#view")?.textContent?.includes("林青"));
    await screen.run(() => { identity.errors.length = 0; });
  });

  test("a name that could not be stored is stored by the next Enter; what is typed during a slow save is stored too, without a notice", { timeout: 40_000, tags: ["identity.alias", "identity.agents"] }, async t => {
    const page = await Page.open(t, "zh"), { screen } = page, { rename, failed } = W.zh, slip = ".orbit-popover input";
    const open = async (row: string, name: string) => { await page.press(row, rename); await page.until("the slip", (slip: string) => document.querySelector(slip) !== null, slip); await screen.run((slip: string) => { document.querySelector<HTMLInputElement>(slip)!.select(); }, slip); await screen.type(name); };
    const seen = () => screen.run((slip: string) => ({ slip: document.querySelector<HTMLInputElement>(slip)?.value ?? null, notices: document.querySelectorAll(".orbit-toast [data-note]").length }), slip);

    await open("Mac", "书桌");
    await screen.run(() => { identity.mac.onWrite = async () => { throw new Error("the device takes nothing now"); }; });
    await screen.key("Enter");
    await page.until("it says so", (failed: string) => document.querySelector(".orbit-popover")!.textContent!.includes(failed), failed);
    await screen.run(() => { identity.mac.onWrite = undefined; });
    await screen.key("Enter");
    await page.until("the name stands there", () => document.querySelector(".orbit-popover") === null && document.body.innerText.includes("书桌"));

    await screen.run(() => { const all: (() => void)[] = []; Object.assign(window, { held: all }); identity.mac.onWrite = () => new Promise<void>(done => { all.push(done); }); });
    const free = () => screen.run(() => { identity.mac.onWrite = undefined; for (const go of (window as unknown as { held: (() => void)[] }).held.splice(0)) go(); });
    await open("AlphainO", "白");
    await screen.key("Enter");
    await screen.key("End");
    await screen.type("鹭");
    await free();
    await page.until("the first save", () => document.querySelector("#view")!.textContent!.includes("白"));
    await page.settled();
    assert.deepEqual(await seen(), { slip: "白鹭", notices: 0 }, "the slip stays open under what was typed meanwhile");
    await screen.key("Enter");
    await page.until("the whole name", () => document.querySelector(".orbit-popover") === null && document.querySelector("#view")!.textContent!.includes("白鹭"));
    assert.deepEqual(await seen(), { slip: null, notices: 0 });
    await screen.run(() => identity.again());
    await page.until("both after a restart", () => ["书桌", "白鹭"].every(name => document.querySelector("#view")?.textContent?.includes(name)));
    await screen.run(() => { identity.errors.length = 0; });
  });

  for (const language of ["zh", "en"] as const) test(`starting anew keeps the person: the dialog says so, offers no other and gives this device a new code (${language})`, { timeout: 40_000, tags: ["identity.trust"] }, async t => {
    const page = await Page.open(t, language), { screen } = page, own = () => identity.rows("Mac").then(rows => rows.find(row => row.is === "this")!);
    const before = await screen.run(own), words = language === "zh" ? { start: "重新开始…", go: "重新开始", keeps: "还不能换人" } : { start: "Start anew…", go: "Start anew", keeps: "can’t be handed to somebody else yet" };
    await page.press("", W[language].advanced);
    await page.press("", words.start);
    await page.until("the dialog", (keeps: string) => document.querySelector('[role="alertdialog"]')?.textContent?.includes(keeps), words.keeps);
    assert.equal(await screen.run(() => document.querySelectorAll('[role="alertdialog"] [role="radio"], [role="alertdialog"] input').length), 0);
    await page.press("", words.go);
    await page.until("the dialog closes", () => document.querySelector('[role="alertdialog"]') === null);
    await screen.run(() => identity.again());
    const after = await screen.run(own);
    assert.notEqual(after.source, before.source);
    assert.equal(after.person, before.person);
    await page.clean();
  });

  const scenes: Readonly<Record<string, readonly (readonly [name: string, act: () => Promise<unknown>, says: RegExp])[]>> = {
    pairing: [
      ["1-alone", async () => {}, /^(?!.*iPad)/s],
      ["2-asked", () => identity.bring("iPad"), /是你的吗|Is it yours/],
      ["3-half", () => identity.press("Mac", "trust", {}, "iPad"), /还差一步|One step left/],
      ["4-half-allowed", () => identity.press("Mac", "agent", { agent: "alphaino", answers: true }), /同步后就能|Once it has synced/],
      ["5-both", async () => { await identity.press("iPad", "trust", {}, "Mac"); await identity.press("iPad", "agent", { agent: "alphaino", answers: true }); await identity.meet(); }, /可以从这里请它做事|Can be asked from here/],
      ["6-three", async () => { await identity.bring("iPhone"); await identity.pair("Mac", "iPad", "iPhone"); }, /iPhone/],
      ["7-removed", () => identity.press("Mac", "remove", {}, "iPad"), /“iPhone”还接受“iPad”|iPhone still lets iPad in/],
      ["8-removed-synced", () => identity.meet(), /已移除，不能恢复|Removed for good/],
    ],
    stopped: [
      ["9-stopped", async () => { await identity.bring("iPad"); await identity.pair("Mac", "iPad"); await identity.press("iPad", "remove", {}, "Mac"); await identity.meet(); }, /已在“iPad”上移除|was removed on iPad/],
      ["10-kept", async () => { const pad = (await identity.rows("iPad")).find(row => row.is === "this")!; await identity.press("Mac", "confirm", { seen: [pad.source] }); }, /只能在“高级”里重新开始|only if you start this device anew/],
    ],
    restored: [
      ["11-restored", async () => { await identity.bring("iPad"); await identity.pair("Mac", "iPad"); await identity.press("Mac", "agent", { agent: "alphaino", answers: true }); const kept = identity.kept(); await identity.press("Mac", "remove", {}, "iPad"); await identity.press("Mac", "agent", { agent: "alphaino", answers: false }); await identity.again(kept); }, /保持关闭，直到你重新允许|stay off until you allow them again/],
    ],
    renewed: [
      ["12-new", async () => { await identity.bring("iPad"); await identity.pair("Mac", "iPad"); const kept = identity.kept(); await identity.press("Mac", "remove", {}, "iPad"); await identity.again(kept, true); }, /当作新设备|counts this device as a new one/],
      ["13-answered", async () => { const former = (await identity.rows("Mac")).find(row => row.former)!; await identity.press("Mac", "link", { source: former.source }); [...document.querySelectorAll<HTMLElement>("#view button[aria-expanded=false]")].at(-1)!.click(); }, /重新算作新设备之前|before this device counted as a new one/],
    ],
  };
  for (const [story, steps] of Object.entries(scenes)) for (const language of ["zh", "en"] as const) test(`${story}: each state says what holds, and no words are squeezed at 1100 and 360 px (${language})`, { timeout: 60_000, tags: ["identity.overview", "identity.devices"] }, async t => {
    const page = await Page.open(t, language), { screen } = page;
    for (const [name, act, says] of steps) {
      await screen.run(act);
      await page.until(name, (source: string, flags: string) => new RegExp(source, flags).test(document.querySelector<HTMLElement>("#view")!.innerText), says.source, says.flags);
      await page.settled();
      for (const width of [1100, 360]) {
        await screen.size(width, 820, width < 500);
        await page.settled();
        const wrong = await screen.run(() => {
          const view = document.querySelector<HTMLElement>("#view")!, found: string[] = [];
          for (const one of view.querySelectorAll<HTMLElement>("*")) if (one.getClientRects().length && one.getBoundingClientRect().right > view.getBoundingClientRect().right + 1) found.push(`sticks out: ${one.className}`);
          for (const main of view.querySelectorAll<HTMLElement>(".orbit-setting-item-main")) {
            const acts = main.parentElement!.querySelector(".orbit-setting-item-acts"), box = main.getBoundingClientRect(), other = acts?.getBoundingClientRect();
            if (box.width < Math.min(150, main.parentElement!.clientWidth)) found.push(`squeezed to ${Math.round(box.width)}: ${main.innerText.slice(0, 40)}`);
            for (const note of main.parentElement!.querySelectorAll(".orbit-setting-item-note")) {
              const { top, left } = note.getBoundingClientRect(), words = document.createRange();
              words.selectNodeContents(note);
              if (top < main.lastElementChild!.getBoundingClientRect().bottom - 1 || Math.abs(left - box.left) > 1) found.push(`not below its row: ${note.textContent!.slice(0, 40)}`);
              for (const button of acts?.querySelectorAll("button") ?? []) { const one = button.getBoundingClientRect(); if ([...words.getClientRects()].some(line => line.top < one.bottom - 1 && line.bottom > one.top + 1 && line.left < one.right - 1 && line.right > one.left + 1)) found.push(`${button.innerText} lies over: ${note.textContent!.slice(0, 40)}`); }
            }
            if (other && other.top < box.bottom - 1 && other.bottom > box.top + 1 && other.left < box.right - 1) found.push(`covered: ${main.innerText.slice(0, 40)}`);
          }
          const filled = [...view.querySelectorAll<HTMLElement>("button:is([data-tone=main], [data-tone=danger])")].filter(one => one.getClientRects().length > 0);
          if (filled.length > 1) found.push(`more than one main act: ${filled.map(one => one.innerText).join(", ")}`);
          return found.slice(0, 5);
        });
        assert.deepEqual(wrong, [], `${name} at ${width}`);
        if (pictures) for (const theme of ["orbit-light", "orbit-dark"] as const) {
          await screen.run((theme: string) => { identity.wear(theme); }, theme);
          await screen.rest(40);
          mkdirSync(pictures, { recursive: true });
          writeFileSync(join(pictures, `${name}-${language}-${width}-${theme.slice(6)}.png`), await screen.picture());
        }
      }
      await screen.size(1100, 820);
    }
    await page.clean();
  });
});
