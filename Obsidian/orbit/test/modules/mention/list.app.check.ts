// Mention list and picker in the real Obsidian: node test/modules/mention/list.app.check.ts [list|places|choose|keys|send] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, shows, walk } from "../../e2e/hand.ts";

export const appParts = ["list", "places", "choose", "keys", "send"] as const;
const { part: which, shots } = appCheckArgs(appParts), asks = which !== "list" && which !== "places";
const session = await openOrbitApp({ name: `mention-${which}`, deadlineMs: 150_000, seedFiles: {
  "Notes/Harbour.md": "# Harbour fees\n\n## Boats\n\nTwelve.\n\n## Night rate\n\nDouble.\n", "Notes/Tide.md": "# Tide\n\n## Morning\n\nAsk @AlphainO. Three boats came in.\n", "旧档案/潮汐表.md": "# 潮汐\n",
} });
if (asks) await installWith(session.pluginDir, resolve(import.meta.dirname, "asking.modules.ts"));
const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params), hand = new Hand(send, shots && `${shots}/${which}-`);

const rows = () => [...document.querySelectorAll<HTMLElement>(".suggestion-container .suggestion-item")].map(row => row.innerText.replace(/\s+/g, " ").trim());
const box = () => {
  const one = document.querySelector<HTMLElement>('[role="dialog"] .orbit-composer') ?? document.querySelector<HTMLElement>(".orbit-composer");
  const card = one?.closest<HTMLElement>('[role="dialog"], .orbit-margin-card') ?? one;
  const text = one?.querySelector<HTMLElement>(".cm-content")?.cloneNode(true) as HTMLElement | undefined;
  text?.querySelector(".cm-placeholder")?.remove();
  const middle = (el: HTMLElement | null | undefined) => { if (!el) return null; const { left, top, width, height } = el.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2, bottom: top + height }; };
  return {
    there: !!one,
    doc: ((one?.querySelector(".cm-content") as any)?.cmView?.view?.state.doc.toString() as string | undefined) ?? "",
    field: middle(one?.querySelector<HTMLElement>(".cm-content")),
    focused: !!one && document.activeElement === one.querySelector(".cm-content"),
    words: (text?.textContent ?? "").replace(/[\u200b\n]+/g, ""),
    strip: [...(one?.querySelectorAll<HTMLElement>(".orbit-composer-strip :is(.orbit-editable-word, p)") ?? [])].map(el => el.innerText).join(" ").replace(/\s+/g, " ").trim(),
    sideways: card ? card.scrollWidth - card.clientWidth : -1,
    cardBottom: card?.getBoundingClientRect().bottom ?? 0,
    word: middle(one?.querySelector<HTMLElement>(".orbit-composer-strip .orbit-editable-word")),
    sendBottom: one?.querySelector<HTMLElement>(".orbit-composer-foot button:last-child")?.getBoundingClientRect().bottom ?? 0,
  };
};
type Box = Awaited<ReturnType<typeof box>>;
const words = async () => (await hand.run(box)).words;
const strip = async () => (await hand.run(box)).strip;
const untilBox = async (label: string, holds: (state: Box) => boolean) => {
  let state = await hand.run(box);
  for (const end = Date.now() + 8000; Date.now() < end; await new Promise(done => setTimeout(done, 60))) { if (holds(state)) return; state = await hand.run(box); }
  throw new Error(`${label}: ${JSON.stringify(state).slice(0, 600)}`);
};
const at = async (label: string, wanted: string, read: () => string | Promise<string>) => {
  let is = "";
  for (const end = Date.now() + 4000; Date.now() < end; await new Promise(done => setTimeout(done, 50))) if ((is = await read()) === wanted) return;
  assert.equal(is, wanted, label);
};
const line = async (label: string, wanted: string) => {
  let is = "";
  for (const end = Date.now() + 4000; Date.now() < end; await new Promise(done => setTimeout(done, 50))) if ((is = await strip()).startsWith(wanted)) return;
  assert.equal(is, wanted, label);
};
const listed = async (label: string, test: (rows: readonly string[]) => boolean) => {
  let is: readonly string[] = [];
  for (const end = Date.now() + 4000; Date.now() < end; await new Promise(done => setTimeout(done, 50))) if (test(is = await hand.run(rows))) return is;
  throw new Error(`${label}: ${JSON.stringify(is)}`);
};
const letters = async (text: string) => { for (const one of text) await hand.type(one); };
const key = (name: "ArrowDown" | "ArrowRight" | "Enter" | "Escape" | "Backspace" | "Tab", modifiers = 0) => hand.key(name, name, { ArrowDown: 40, ArrowRight: 39, Enter: 13, Escape: 27, Backspace: 8, Tab: 9 }[name], modifiers);
const terms = () => (window as any).asked.map(({ terms: { model, account } }: any) => [model, account]);
const byline = () => document.querySelectorAll<HTMLElement>(".orbit-thread [data-entry]")[1]!.innerText;
const clear = async () => { await hand.key("a", "KeyA", 65, process.platform === "darwin" ? 4 : 2); await key("Backspace"); await at("empty", "", words); };
const look = async (night: boolean, language: "en" | "zh", width: number) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height: width < 500 ? 740 : 800, deviceScaleFactor: 1, mobile: width < 500 });
  await hand.run((night: boolean, language: string) => {
    document.body.classList.toggle("theme-dark", night);
    document.body.classList.toggle("theme-light", !night);
    (window as any).app.plugins.plugins.orbit.shell.host.language.value = language;
  }, night, language);
  await new Promise(done => setTimeout(done, 200));
};
const pictures = async (name: string, open?: () => Promise<void>) => {
  for (const width of [1100, 360]) for (const night of [false, true]) for (const language of ["en", "zh"] as const) {
    await look(night, language, width);
    if (!(await hand.run(box)).there) await newBox();
    await open?.();
    const { sideways } = await hand.run(box);
    const outside = await hand.run(() => {
      const list = document.querySelector<HTMLElement>(".suggestion-container");
      return [list ? Math.max(0, list.getBoundingClientRect().right - innerWidth) : 0, /成员|同事|colleague|member/i.test(document.body.innerText) ? 1 : 0];
    });
    assert.deepEqual([sideways, ...outside], [0, 0, 0], `${name} ${width} ${night} ${language}: sideways, list outside, a word about others`);
    await hand.picture(`${name}-${width}-${night ? "dark" : "light"}-${language}`);
  }
  await look(false, "en", 1100);
  await send("Emulation.clearDeviceMetricsOverride");
};
const closeOpenedBox = async () => {
  if (!await hand.run(() => !!document.querySelector(".orbit-dialog"))) return;
  await hand.press("the box the pictures opened", "Close");
  await hand.until("the box the pictures opened closes", () => !document.querySelector(".orbit-dialog"));
};


const newBox = async () => {
  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:comment.open-new"));
  await untilBox("the box", ({ focused }) => focused);
};
const clickField = async () => { const { field } = await hand.run(box); await hand.click(field!.x, field!.y); };
const openBox = async () => {
  await hand.run(async () => {
    const { app } = window as any;
    await app.workspace.openLinkText("Notes/Harbour.md", "", false);
    await new Promise(done => setTimeout(done, 150));
  });
  await newBox();
  await look(false, "en", 1100);
  await send("Emulation.clearDeviceMetricsOverride");
};

const references: readonly (readonly [string, () => Promise<void>])[] = [
  ["list only the named passage and drill down to its sentences", async () => {
    await openBox();
    const found = await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("mention.list"), {})).out.places.map((row: any) => row.path);
    });
    assert.deepEqual(found, ["Notes/Tide.md"]);
    await letters("See @tid");
    await listed("note", all => all.length === 1 && all[0]!.startsWith("Tide"));
    await key("ArrowRight");
    await listed("heading", all => all.length === 2);
    await key("ArrowDown");
    await key("ArrowRight");
    await listed("paragraph", all => all.length === 1 && all[0]!.includes("Three boats"));
    await hand.picture("paragraph");
    await key("ArrowRight");
    await listed("sentence", all => all.length === 2 && all[1]!.startsWith("Three boats"));
    await hand.picture("sentences");
    await key("ArrowDown");
    await key("Enter");
    await untilBox("the sentence alone", ({ words }) => words.includes("Three boats came in."));
    assert.equal(await strip(), "");
    assert.equal(await hand.run(async () => {
      const { vault } = (window as any).app;
      return vault.read(vault.getAbstractFileByPath("Notes/Tide.md"));
    }), "# Tide\n\n## Morning\n\nAsk @AlphainO. Three boats came in.\n");
  }],
];

const list: readonly (readonly [string, () => Promise<void>])[] = [
  ["@ shows AlphainO first, then notes, and Enter writes the name", async () => {
    await openBox();
    await letters("How many? @");
    const [first, ...more] = await listed("open", all => all.length >= 4);
    assert.match(first!, /^AlphainO Agent$/);
    assert.ok(more.some(row => row.startsWith("Tide")));
    await letters("al");
    await listed("narrowed", all => all[0]?.startsWith("AlphainO") === true && all.length < more.length + 1);
    await key("Enter");
    await at("name", "How many? @AlphainO ", words);
    await line("strip", asks ? "Small Model default on your Sample account" : "No model account is connected yet, so AlphainO can’t answer.");
    await listed("closed", all => !all.length);
  }],
  ["Escape and a blank close the list and keep what was typed", async () => {
    await clear();
    await letters("meet @");
    await listed("open", all => all.length > 0);
    await key("Escape");
    await listed("closed by Escape", all => !all.length);
    assert.equal(await words(), "meet @");
    assert.ok((await hand.run(box)).there, "the box stays");
    await clear();
    await letters("meet @ noon");
    await listed("closed by a blank", all => !all.length);
    await at("text", "meet @ noon", words);
  }],
  ["after a Chinese word the list opens, by pinyin too, and a click takes a note", async () => {
    await clear();
    await letters("请看@chaoxi");
    await listed("pinyin", all => all.length === 1 && all[0]!.startsWith("潮汐表"));
    const point = await hand.run(() => { const { left, top, height } = document.querySelector(".suggestion-container .suggestion-item")!.getBoundingClientRect(); return { x: left + 40, y: top + height / 2 }; });
    await hand.click(point.x, point.y);
    await untilBox("link", ({ doc, words }) => doc.trim() === "请看[[潮汐表]]" || words.includes("潮汐表"));
    await at("no agent above Send", "", strip);
  }],
  ["the right arrow goes into a note and takes one of its headings", async () => {
    await clear();
    await letters("see @harb");
    await listed("note", all => all.length === 1);
    await key("ArrowRight");
    await listed("headings", all => all.length === 3 && all[0]!.startsWith("Harbour fees"));
    if (!asks) await hand.picture("headings");
    await letters("night");
    await listed("one heading", all => all.length === 1 && all[0]!.startsWith("Night rate"));
    await key("Enter");
    await untilBox("heading link", ({ words }) => words.includes("Night rate"));
  }],
  ["a finger takes a row", async () => {
    await clear();
    await letters("@al");
    await listed("open", all => all[0]?.startsWith("AlphainO") === true);
    const point = await hand.run(() => { const { left, top, height } = document.querySelector(".suggestion-container .suggestion-item")!.getBoundingClientRect(); return { x: left + 40, y: top + height / 2 }; });
    await send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await at("taken", "@AlphainO ", words);
  }],
  ["the list fits at both widths, light and dark, in both languages", async () => {
    await pictures("list", async () => { await clear(); await letters("请看@"); await listed("open", all => all.length >= 4); });
    await key("Escape");
  }],
];
const choosing: typeof list = [
  ["a pasted name shows that it asks nobody", async () => {
    await clear();
    await at("nobody", "", strip);
    await hand.type("ask @AlphainO about it");
    await line("pasted", "AlphainO is only named and won’t be asked.");
    await hand.picture("pasted");
  }],
  ["taken out it is only named, and one press brings the request back", async () => {
    await clear();
    await letters("@al");
    await listed("open", all => all.length > 0);
    await key("Enter");
    await letters("How many boats?");
    await line("asks", "Small Model default on your Sample account · The words go to nowhere.example.");
    await pictures("strip");
    await hand.press("unfold", "More actions for AlphainO");
    await hand.until("where the words go", shows, "The words go to nowhere.example.");
    await pictures("strip-open");
    await hand.press("take out", "Don’t ask it, keep only the name");
    await hand.until("only named", shows, "AlphainO is only named.");
    await hand.press("ask again", "Ask it");
    await line("asks", "Small Model default on your Sample account");
  }],
  ["the model for this one request is chosen in the line", async () => {
    const { word: open } = await hand.run(box);
    await hand.click(open!.x, open!.y);
    await hand.until("the models", shows, "Large");
    await hand.picture("models");
    const large = await hand.run(() => { const all = [...document.querySelectorAll<HTMLElement>("[role=radio], [role=option], [role=menuitemradio]")].filter(one => one.innerText.trim() === "Large" && one.getClientRects().length); const { left, top, width, height } = all.at(-1)!.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; });
    await hand.click(large.x, large.y);
    await line("chosen", "Large Model default on your Sample account");
    await untilBox("the field again", ({ focused }) => focused);
    await letters(" And @al");
    await listed("open", all => all.length > 0);
    await key("Enter");
    await letters("again?");
    await line("the same for the second name", "Large Model default on your Sample account");
    await hand.picture("twice");
    await hand.press("send", "Comment");
    await hand.until("the answer", shows, "Twelve boats.");
    assert.deepEqual(await hand.run(() => (window as any).asked.map((ask: any) => ask.wish.model)), ["sample/large"]);
    assert.deepEqual(await hand.run(terms), [["sample/large", "account:home"]]);
  }],
];
const typing: typeof list = [
  ["by keyboard alone: @, choose, change the model, pick again, take the first name out, send", async () => {
    await clear();
    await letters("@al");
    await listed("open", all => all.length > 0);
    await key("Enter");
    await letters("how many ");
    await line("model default", "Small Model default on your Sample account");
    for (let turn = 0; turn < 8 && !await hand.run(() => document.activeElement?.matches(".orbit-composer-strip .orbit-editable-word, .orbit-composer-strip .orbit-editable-word *")); turn++) await key("Tab");
    await key("Enter");
    await hand.until("the models", shows, "Large");
    for (let turn = 0; turn < 4 && await hand.run(() => (document.activeElement as HTMLElement).innerText.trim()) !== "Large"; turn++) await key("ArrowDown");
    await key("Enter");
    await line("chosen", "Large Model default on your Sample account");
    await untilBox("the field again", ({ focused }) => focused);
    await letters("or @al");
    await listed("open", all => all.length > 0);
    await key("Enter");
    await letters("boats?");
    await at("two names", "@AlphainO how many or @AlphainO boats?", words);
    await line("both", "Large Model default on your Sample account");
    await hand.key("Home", "Home", 36);
    for (let sign = 0; sign < "@AlphainO ".length; sign++) await hand.key("Delete", "Delete", 46);
    await at("one name", "how many or @AlphainO boats?", words);
    await line("the choice stays", "Large Model default on your Sample account");
  }],
  ["an account that changes unseen is shown first, and nothing goes out on the old one", async () => {
    await hand.run(() => { (window as any).account = "account:work"; });
    const mod = process.platform === "darwin" ? 4 : 2;
    await key("Enter", mod);
    await hand.until("said", shows, "so nothing was sent. Look at them");
    await line("the line names the other account", "Large Model default on your Sample account “Work”");
    assert.deepEqual(await hand.run(() => [(window as any).asked.length, document.querySelectorAll(".orbit-thread [data-entry]").length]), [0, 0]);
    assert.equal(await words(), "how many or @AlphainO boats?");
    await pictures("changed");
    await clickField();
    await key("Enter", mod);
    await hand.until("the answer", shows, "Twelve boats.");
    assert.deepEqual(await hand.run(terms), [["sample/large", "account:work"]]);
    assert.match(await hand.run(byline), /alphaino/i);
    await hand.picture("answered");
  }],
];
const sending: typeof list = [
  ["one press on Comment writes the words, asks once, and the answer stands below", async () => {
    await hand.press("send", "Comment");
    await hand.until("the answer", () => document.querySelectorAll(".orbit-thread [data-entry]").length === 2 && document.body.innerText.includes("Twelve boats."));
    assert.deepEqual(await hand.run(() => (window as any).asked.map((ask: any) => ask.wish.model)), [null]);
    assert.match(await hand.run(byline), /alphaino/i);
    await pictures("thread");
    await closeOpenedBox();
  }],
  ["what broke off after the words says so at its comment, and one press asks", async () => {
    await hand.run(() => { (window as any).changing = true; });
    await clickField();
    await letters("@al");
    await listed("open", all => all.length > 0);
    await key("Enter");
    await letters("And at night?");
    await hand.press("reply", "Reply");
    await hand.until("not asked yet", shows, "AlphainO: not asked yet.");
    assert.equal(await hand.run(() => (window as any).asked.length), 1);
    await hand.until("what it would run on", shows, "on your Sample account · The words go to nowhere.example.");
    await pictures("unasked");
    await closeOpenedBox();
    await look(false, "en", 360);
    await hand.run(() => document.querySelector<HTMLElement>(".orbit-margin-mark")?.click());
    await hand.until("the thread in its box", shows, "AlphainO: not asked yet.");
    await hand.until("the terms of the thread", shows, "on your Sample account · The words go to nowhere.example.");
    await hand.run(() => { Object.assign(window, { changing: false, account: "account:work" }); });
    await look(false, "zh", 360);
    await hand.press("ask now", "现在请求");
    await hand.until("the reason", shows, "按下时还没有显示当前的模型、账号和去向");
    await hand.until("the other account", shows, "用你的 Sample 账号“Work” · 内容发往 nowhere.example。");
    assert.equal(await hand.run(() => (window as any).asked.length), 1);
    await hand.picture("unasked-changed");
    await hand.press("ask now", "现在请求");
    await hand.until("the second answer", () => document.querySelectorAll(".orbit-thread [data-entry]").length === 4 && !document.body.innerText.includes("还没有请求"));
    assert.deepEqual((await hand.run(terms)).at(-1), ["sample/small", "account:work"]);
    await look(false, "en", 1100);
    await send("Emulation.clearDeviceMetricsOverride");
    await closeOpenedBox();
    assert.equal(await hand.run(() => (window as any).asked.length), 2);
  }],
  ["a pasted name in a reply asks nobody", async () => {
    await clickField();
    await hand.type("@AlphainO is only text here");
    await listed("a pasted name opens no list", all => !all.length);
    await line("pasted", "AlphainO is only named and won’t be asked.");
    await untilBox("the button stays in sight", ({ cardBottom, sendBottom }) => sendBottom <= cardBottom);
    await hand.press("reply", "Reply");
    await hand.until("the reply", () => document.querySelectorAll(".orbit-thread [data-entry]").length === 5);
    assert.equal(await hand.run(() => (window as any).asked.length), 2);
  }],
];
await walk(session, hand, which, async () => {}, which === "places" ? references : which === "choose" ? [list[0]!, ...choosing] : which === "keys" ? [list[0]!, ...typing] : which === "send" ? [list[0]!, ...sending] : list);
