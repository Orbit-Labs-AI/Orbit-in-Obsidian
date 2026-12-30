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
  static async open(t: TestContext, language: Language, more = ""): Promise<Page> {
    const screen = await chrome.page(`${files.url}/test/modules/identity/page/index.html?lang=${language}${more}`), page = new Page(screen, language);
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
      const found = [...place?.querySelectorAll<HTMLElement>("button") ?? []].filter(one => one.getClientRects().length > 0).find(one => { const t = one.innerText.trim(); return t === words || one.getAttribute("aria-label") === words || one.querySelector<HTMLElement>("[data-words]")?.dataset["words"] === words || t.startsWith(`${words}:`) || t.startsWith(`${words}：`); });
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
  zh: { mine: "是我的", rename: "改名", failed: "未能保存", advanced: "高级设置" },
  en: { mine: "It’s mine", rename: "Rename", failed: "Could not save", advanced: "Advanced settings" },
} as const;

describe("the page Identity and devices in a window, on real kernels with real signatures", { concurrency: 3 }, () => {
  for (const language of ["zh", "en"] as const) test(`after a yes by keyboard the focus is on the row that was answered, and Tab goes on from there (${language})`, { timeout: 40_000, tags: ["identity.trust"] }, async t => {
    const page = await Page.open(t, language), { screen } = page, { mine } = W[language];
    await screen.run(() => identity.bring("iPad", "iPhone"));
    await page.until("both ask", () => document.querySelectorAll(".orbit-setting-item[data-waits]").length === 2);
    assert.equal(await screen.run(() => document.querySelectorAll("#view button:is([data-tone=main], [data-tone=danger])").length), 1, "one filled button, although two devices wait");
    const more = language === "en" ? "More" : "更多", remove = language === "en" ? "Remove" : "移除";
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll(".orbit-setting-item[data-waits] button")].slice(0, 3).map(one => one.textContent?.trim())), [mine, language === "en" ? "Not mine" : "不是我的", more]);
    await page.press("iPad", more);
    await page.until("removal stays in More", (label: string) => [...document.querySelectorAll('[role=menuitem]')].some(one => one.textContent?.trim() === label), remove);
    await screen.key("Escape");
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

  for (const language of ["zh", "en"] as const) test(`starting anew lets the user keep their area or start as somebody new (${language})`, { timeout: 40_000, tags: ["identity.trust"] }, async t => {
    const page = await Page.open(t, language), { screen } = page, own = () => identity.rows("Mac").then(rows => rows.find(row => row.is === "this")!);
    const before = await screen.run(own), words = language === "zh"
      ? { start: "重新开始…", go: "重新开始", me: "还是我", other: "新使用者" }
      : { start: "Start anew…", go: "Start anew", me: "Still me", other: "Somebody new" };
    await page.press("", W[language].advanced);
    await page.press("", words.start);
    await page.until("the dialog", (me: string, other: string) => {
      const text = document.querySelector('[role="alertdialog"]')?.textContent ?? "";
      return text.includes(me) && text.includes(other);
    }, words.me, words.other);
    assert.equal(await screen.run(() => document.querySelectorAll('[role="alertdialog"] [role="radio"]').length), 2);
    await page.press("", words.go);
    await page.until("the dialog closes", () => document.querySelector('[role="alertdialog"]') === null);
    await screen.run(() => identity.again());
    const afterMe = await screen.run(own);
    assert.notEqual(afterMe.source, before.source);
    assert.equal(afterMe.person, before.person);

    await page.press("", words.start);
    await page.until("the dialog opens again", (other: string) => (document.querySelector('[role="alertdialog"]')?.textContent ?? "").includes(other), words.other);
    await page.press("", words.other);
    await page.press("", words.go);
    await page.until("the dialog closes again", () => document.querySelector('[role="alertdialog"]') === null);
    await screen.run(() => identity.again());
    const afterOther = await screen.run(own);
    assert.notEqual(afterOther.source, afterMe.source);
    assert.notEqual(afterOther.person, afterMe.person);
    await page.clean();
  });

  const scenes: Readonly<Record<string, readonly (readonly [name: string, act: () => Promise<unknown>, says: RegExp])[]>> = {
    pairing: [
      ["1-alone", async () => {}, /^(?!.*iPad)/s],
      ["2-asked", () => identity.bring("iPad"), /是你的吗|Is it yours/],
      ["3-half", () => identity.press("Mac", "trust", {}, "iPad"), /还差一步|One step left/],
      ["4-half-allowed", () => identity.press("Mac", "agent", { agent: "alphaino", answers: true }), /同步后就能|Once it has synced/],
      ["5-both", async () => { await identity.press("iPad", "trust", {}, "Mac"); await identity.press("iPad", "agent", { agent: "alphaino", answers: true }); await identity.meet(); }, /可以从这里请它做事|you can ask it from here/],
      ["6-three", async () => { await identity.bring("iPhone"); await identity.pair("Mac", "iPad", "iPhone"); }, /iPhone/],
      ["7-removed", () => identity.press("Mac", "remove", {}, "iPad"), /“iPhone”还接受“iPad”|iPhone still lets iPad in/],
      ["8-removed-synced", async () => { await identity.meet(); const fold = () => document.querySelector<HTMLElement>('#view [data-fold="removed"]'); for (let turn = 0; turn < 100 && !fold(); turn += 1) await new Promise(done => setTimeout(done, 20)); fold()!.click(); }, /已移除，不能恢复|Removed for good/],
    ],
    stopped: [
      ["9-stopped", async () => { await identity.bring("iPad"); await identity.pair("Mac", "iPad"); await identity.press("iPad", "remove", {}, "Mac"); await identity.meet(); }, /已在“iPad”上移除|was removed on iPad/],
      ["10-kept", async () => { const pad = (await identity.rows("iPad")).find(row => row.is === "this")!; await identity.press("Mac", "confirm", { seen: [pad.source] }); }, /只能在“高级设置”里重新开始|only if you start this device anew/],
    ],
    restored: [
      ["11-restored", async () => { await identity.bring("iPad"); await identity.pair("Mac", "iPad"); await identity.press("Mac", "agent", { agent: "alphaino", answers: true }); const kept = identity.kept(); await identity.press("Mac", "remove", {}, "iPad"); await identity.press("Mac", "agent", { agent: "alphaino", answers: false }); await identity.again(kept); }, /保持关闭，直到你重新允许|stay off until you allow them again/],
    ],
    renewed: [
      ["12-new", async () => { await identity.bring("iPad"); await identity.pair("Mac", "iPad"); const kept = identity.kept(); await identity.press("Mac", "remove", {}, "iPad"); await identity.again(kept, true); }, /当作新设备|counts this device as a new one/],
      ["13-answered", async () => { const former = (await identity.rows("Mac")).find(row => row.former)!; await identity.press("Mac", "link", { source: former.source }); [...document.querySelectorAll<HTMLElement>("#view button[aria-expanded=false]")].at(-1)!.click(); }, /被识别为新设备之前|before this device was treated as a new one/],
    ],
    remembered: [
      ["14-remembered", async () => { const kept = identity.kept(); await identity.press("Mac", "agent", { agent: "alphaino", answers: true }); await identity.again(kept, true); }, /笔记的评论也会重新列出|the comments of your notes are listed again/],
      ["15-confirmed", async () => { const former = (await identity.rows("Mac")).find(row => row.remembered)!; await identity.press("Mac", "trust", { key: former.source }); [...document.querySelectorAll<HTMLElement>("#view button[aria-expanded=false]")].find(one => /^(高级|Advanced)/.test(one.innerText))?.click(); }, /已确认。这些记录算作你写的|Confirmed\. These records count as yours/],
    ],
  };
  for (const [story, steps] of Object.entries(scenes)) for (const language of ["zh", "en"] as const) test(`${story}: each state says what holds, and no words are squeezed at 1100 and 360 px (${language})`, { timeout: 60_000, tags: ["identity.overview", "identity.devices"] }, async t => {
    const page = await Page.open(t, language, story === "remembered" ? "&team" : ""), { screen } = page;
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
        if (name === "12-new" || name === "14-remembered") {
          const bar = await screen.run(() => {
            const message = document.querySelector<HTMLElement>("#view .orbit-alert-bar-text")!, inside = message.parentElement!;
            const exits = inside.querySelector<HTMLElement>(".orbit-alert-bar-exits")!, box = exits.getBoundingClientRect();
            return {
              question: message.querySelector("strong")?.innerText, text: message.innerText,
              answers: [...exits.querySelectorAll("button")].map(button => button.innerText.trim()),
              below: box.top >= message.getBoundingClientRect().bottom, gap: inside.getBoundingClientRect().right - box.right,
            };
          });
          const zh = language === "zh", remembered = name === "14-remembered";
          assert.equal(bar.question, zh ? "以前在这里写的是你吗？" : "Did you write here before?");
          assert.ok(bar.text.startsWith(`${bar.question}\n`), "the question stands alone before the explanation");
          assert.deepEqual(bar.answers, zh ? [remembered ? "是我，确认" : "是我写的", "不是我写的"] : [remembered ? "Yes, confirm" : "I wrote that", "Not me"]);
          if (remembered) assert.equal(bar.text, `${bar.question}\n` + (zh
            ? "恢复备份或复制仓库之后，Orbit 会把这台设备当作新设备：核对码换了，它和你的其他设备要重新互相确认。确认后，那些记录重新算作你写的，你当时设定的规则（例如哪个文件夹仅自己可见）重新生效，笔记的评论也会重新列出。仍在使用以前密钥的仓库副本，写的内容也会算作你写的。"
            : "After a restored backup or a copied vault, Orbit counts this device as a new one: its comparison code has changed, and it and your other devices have to confirm each other again. If you confirm, those records count as yours again, the rules you made then apply again (for example which folder only you can see), and the comments of your notes are listed again. What a copy of the vault that still uses the old key writes counts as yours as well."));
          else assert.ok(bar.text.endsWith(zh ? "回答只改变显示的名字。" : "Your answer changes names only."));
          assert.equal(bar.below, width === 360, "answers follow the explanation on narrow screens only");
          if (width === 1100) assert.ok(Math.abs(bar.gap) < 1, "answers align with the right edge");
        }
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

const M = {
  zh: { mine: "我和我的设备", show: "成员", you: "你", waits: "还没加入", unchecked: "还没核对他的设备", unconfirmed: "未确认", joined: "加入了团队", unknownDevice: "来自尚未确认的设备，确认后计入", more: "更多", add: "添加名字", act: "添加", said: "自称“Lin”", compare: "核对设备", confirm: "确认所选设备", back: "返回身份与设备", rename: "改名", undo: "撤销", clash: "两台设备给了不同的名字" },
  en: { mine: "Me and my devices", show: "Members", you: "You", waits: "Hasn’t joined yet", unchecked: "Device not checked yet", unconfirmed: "Not confirmed", joined: "Joined the team", unknownDevice: "From a device nobody has confirmed; it counts once you confirm it", more: "More", add: "Add a name", act: "Add", said: "gives the name “Lin”", compare: "Check devices", confirm: "Confirm the selected devices", back: "Back to identity and devices", rename: "Rename", undo: "Undo", clash: "Two devices gave different names" },
} as const;

describe("the list of members in a team", { concurrency: 2 }, () => {
  const rowsOf = (page: Page) => page.screen.run(() => [...document.querySelectorAll<HTMLElement>("#view [role=row]")].map(row => row.innerText.replace(/\s+/g, " ").trim()).filter(Boolean));
  const picture = async (page: Page, name: string) => {
    if (!pictures) return;
    mkdirSync(pictures, { recursive: true });
    for (const [width, height] of [[1100, 820], [390, 844]] as const) {
      await page.screen.size(width, height);
      await page.screen.rest(200);
      writeFileSync(join(pictures, `${name}-${page.language}-${width}.png`), await page.screen.picture());
    }
    await page.screen.size(1100, 820);
    await page.screen.rest(120);
  };
  const enter = async (page: Page, words: string) => {
    const aim = (words: string) => {
      const said = (one: HTMLElement) => (one.querySelector(".orbit-segmented-name")?.textContent ?? one.innerText).trim();
      const found = [...document.querySelectorAll<HTMLElement>("button, [role=radio], [role=menuitem]")].find(one => one.getClientRects().length > 0 && (said(one) === words || one.getAttribute("aria-label") === words));
      document.querySelector("[data-aim]")?.removeAttribute("data-aim");
      if (found) found.dataset.aim = "";
      return !!found;
    };
    await page.until(words, aim, words);
    await page.screen.click(await page.screen.at("[data-aim]"));
  };

  for (const language of ["zh", "en"] as const) test(`the focused name field leaves room before Join the team (${language})`, { timeout: 40_000, tags: ["identity.join"] }, async t => {
    const page = await Page.open(t, language, "&team"), { screen } = page;
    await enter(page, language === "zh" ? "加入团队" : "Join the team");
    await page.until("the name field", () => document.querySelector("#view .orbit-plain-field input"));
    await screen.click(await screen.at("#view .orbit-plain-field input"));
    await screen.type("陈默");
    await page.settled();
    const gap = await screen.run(() => {
      const field = document.querySelector("#view .orbit-plain-field:focus-within")!, join = document.querySelector('#view button[data-tone="main"]')!;
      return join.getBoundingClientRect().top - field.getBoundingClientRect().bottom;
    });
    assert.equal(gap, 30);
    await picture(page, "join-form-filled");
    await page.clean();
  });

  test("the verified role fits the member row and stays under the name on a phone", { tags: ["identity.members"] }, async t => {
    const screen = await chrome.page(`${files.url}/test/ui/gallery/index.html?bare&lang=en`), page = new Page(screen, "en");
    t.after(() => screen.close());
    await page.until("the gallery", () => "orbit" in window);
    await screen.run(async () => {
      const load = (path: string) => import(path);
      const { memberPage } = await load("/src/modules/identity/team/members/page.ts");
      const orbit = (window as unknown as { orbit: import("../../ui/gallery/bench.ts").Bench }).orbit;
      const members = [{ key: "ada", name: "Alexander Hoffmann-Lindqvist", me: true, stands: "confirmed" }, { key: "bob", name: "Bob", stands: "nobody" }];
      const page = memberPage({ stay: { get: () => undefined } }, { list: () => members, note: () => null }, {
        maintains: () => false, invite: () => undefined, role: (row: typeof members[number]) => row.me ? "administrator" : null,
      });
      orbit.stand("members", () => page.draw({ title: ["成员", "Members"] }), "width:100vw");
    });
    for (const width of [700, 390]) {
      await screen.size(width, 800, width === 390);
      await page.settled();
      const facts = await screen.run(() => [...document.querySelectorAll<HTMLElement>("#members .orbit-list-line")].map(row => {
        const under = row.querySelector(".orbit-list-under > *"), name = row.querySelector(".orbit-list-words")!;
        return { text: row.innerText, indent: under ? Math.round(under.getBoundingClientRect().left - name.getBoundingClientRect().left) : null };
      }));
      assert.match(facts[0]!.text, /Super administrator/);
      assert.deepEqual(facts.map(row => row.indent), width === 700 ? [null, null] : [0, 0], JSON.stringify(facts));
    }
  });

  for (const language of ["zh", "en"] as const) test(`people stand in the middle, one fact each, and one act is filled (${language})`, { timeout: 40_000, tags: ["identity.members", "identity.avatar"] }, async t => {
    const page = await Page.open(t, language, "&team"), { screen } = page, w = M[language];
    await screen.run(async () => {
      await identity.press("Mac", "join", { name: "Ada" });
      await identity.press("Mac", "add", { members: [{ name: "Bob Miller", username: "bob" }, { name: "陈东" }, { name: "Gus" }] });
      await identity.press("Mac", "change", { person: "name:gus", left: true });
      await identity.bring("iPad");
      await identity.press("iPad", "join", { name: "Lin" });
      await identity.meet();
    });
    await page.until("the unconfirmed line", (title: string, joined: string, note: string) => {
      const text = document.querySelector<HTMLElement>("#view")!.innerText;
      return text.includes(title) && text.includes(joined) && text.includes(note);
    }, w.unconfirmed, w.joined, w.unknownDevice);
    const claim = await screen.run(joined => [...document.querySelectorAll<HTMLElement>("#view .orbit-setting-item")].find(row => row.innerText.includes(joined))!.querySelector<HTMLElement>(".orbit-setting-item-beside")!.innerText, w.joined);
    assert.ok(claim.includes(w.said) && /\d{2}:\d{2}$/.test(claim) && !/[0-9a-z]{16}/.test(claim), claim);
    await picture(page, "unconfirmed");
    await screen.run((label: string) => { [...document.querySelectorAll<HTMLElement>("#view .orbit-page-actions button")].find(one => (one.getAttribute("aria-label") ?? one.textContent)!.includes(label))!.dataset["aim"] = ""; }, w.compare);
    await screen.click(await screen.at("[data-aim]"));
    await page.until("the act of comparing stands there before anything is ticked", (label: string) => {
      const act = [...document.querySelectorAll<HTMLElement>("#view .orbit-page-main button")].find(one => one.innerText.trim().startsWith(label));
      return act?.dataset["tone"] === "main" && act.getAttribute("aria-disabled") === "true";
    }, w.confirm);
    const air = await screen.run(() => document.querySelector("#view .orbit-page-main button[data-tone=main]")!.getBoundingClientRect().top - document.querySelector("#view .orbit-page-main .orbit-checkbox")!.getBoundingClientRect().bottom);
    assert.equal(air, 16, "the act keeps its distance from the last device");
    await picture(page, "compare");
    await enter(page, w.back);
    await enter(page, w.show);
    await page.until("the list", () => document.querySelectorAll("#view [role=row]").length >= 4);
    await page.settled();
    const held = await rowsOf(page), heldOf = (name: string) => held.find(row => row.includes(name)) ?? "";
    assert.ok(heldOf("Ada").includes(w.you) && !held.some(row => row.includes(w.unchecked)), held.join(" | "));
    assert.equal(heldOf("Lin").includes(w.unchecked), false, "an unconfirmed join is not among the members");
    assert.ok(!held.some(row => row.includes("Lin")), held.join(" | "));
    await screen.run(async () => {
      await identity.press("Mac", "trust", {}, "iPad");
      await identity.meet();
    });
    await page.until("Lin among the members", (unchecked: string, note: string) => {
      const rows = [...document.querySelectorAll<HTMLElement>("#view [role=row]")].map(row => row.innerText);
      return rows.length >= 5 && rows.some(row => row.includes("Lin") && row.includes(unchecked)) && !rows.some(row => row.includes(note));
    }, w.unchecked, w.unknownDevice);
    await page.settled();
    const rows = await rowsOf(page), of = (name: string) => rows.find(row => row.includes(name)) ?? "";
    assert.ok(of("Ada").includes(w.you) && of("Bob Miller").includes("@bob") && of("Bob Miller").includes(w.waits) && of("Lin").includes(w.unchecked), rows.join(" | "));
    assert.ok(!of("Ada").includes(w.unchecked) && rows.at(-1)!.includes("Gus"), rows.join(" | "));
    assert.ok(!rows.some(row => row.includes(w.unknownDevice)), "the unconfirmed line is gone once it counts");
    const seen = await screen.run(() => {
      const all = [...document.querySelectorAll<HTMLElement>("#view button")].filter(one => one.getClientRects().length > 0 && !one.closest("[role=row]"));
      const hues = [...document.querySelectorAll<HTMLElement>("#view .orbit-person-mark-seal[data-hue]")].map(one => getComputedStyle(one).backgroundColor);
      return { lines: [...document.querySelectorAll<HTMLElement>("#view :is(.orbit-page-bar, .orbit-page-second)")].filter(one => one.getClientRects().length > 0).length, filled: all.filter(one => one.dataset.tone === "main").length, colours: new Set(hues).size, wide: document.documentElement.scrollWidth <= innerWidth };
    });
    assert.ok(seen.lines <= 2 && seen.filled === 1 && seen.colours >= 4 && seen.wide, JSON.stringify(seen));
    await picture(page, "members");
    await page.clean();
  });

  test("a name is added and changed at once, each with a way back, and a clash of two names is settled by one press", { timeout: 40_000, tags: ["identity.members"] }, async t => {
    const page = await Page.open(t, "en", "&team"), { screen } = page, w = M.en;
    await enter(page, w.show);
    await enter(page, w.add);
    await page.until("the slip", () => document.activeElement?.matches(".orbit-popover input"));
    await screen.type("Cem");
    await enter(page, w.act);
    await page.until("Cem", () => document.querySelector("#view")!.textContent!.includes("Cem") && document.querySelector(".orbit-popover") === null);
    await enter(page, w.undo);
    await page.until("no Cem", () => ![...document.querySelectorAll<HTMLElement>("#view [role=row]")].some(row => row.innerText.includes("Cem")));

    await screen.run(() => identity.press("Mac", "add", { members: [{ name: "Dana" }, { name: "Bob", username: "bob" }] }));
    const row = (name: string) => screen.run(name => {
      document.querySelector("[data-row]")?.removeAttribute("data-row");
      const row = [...document.querySelectorAll<HTMLElement>("#view [role=row]")].find(row => row.innerText.includes(name))!;
      row.dataset.row = "";
    }, name);
    await page.until("Dana", () => document.querySelector("#view")!.textContent!.includes("Dana"));
    await row("Dana");
    await screen.move(await screen.at("[data-row]"));
    await screen.click(await screen.at("[data-row] button.orbit-unfolding-action"));
    await page.until("the slip of the row", () => document.activeElement?.matches(".orbit-popover input"));
    await screen.run(() => { (document.activeElement as HTMLInputElement).select(); });
    await screen.type("Dana Lee");
    await screen.key("Enter");
    await page.until("the new name, with a way back", (undo: string) => document.querySelector("#view")!.textContent!.includes("Dana Lee") && document.body.innerText.includes(undo) && document.querySelector(".orbit-popover") === null, w.undo);

    await screen.run(async () => {
      await identity.bring("iPad");
      await identity.pair("Mac", "iPad");
      await identity.press("Mac", "change", { person: "gh-bob", name: "Robert" });
      await identity.press("iPad", "change", { person: "gh-bob", name: "Bobby" });
      await identity.meet();
    });
    await page.until("the question", (words: string) => document.querySelector("#view")!.textContent!.includes(words), w.clash);
    await enter(page, "Robert");
    await page.until("it is settled", (words: string) => !document.querySelector("#view")!.textContent!.includes(words) && document.querySelector("#view")!.textContent!.includes("Robert"), w.clash);
    await enter(page, w.mine);
    await page.until("my own things", () => document.querySelectorAll("#view .orbit-setting-item").length > 0);
    await page.clean();
  });
});
