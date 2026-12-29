import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
type Text = { text: string };
type Ran = { ran: string[] };
type Stood = { matter(name: string): import("../../../src/ui/index.ts").DialogSpec<Text>; forms: Record<string, import("../../../src/ui/index.ts").Form<Text>> };
const frame = (screen: Screen) => screen.run(() => { const { left, top, width, height } = document.querySelector(".orbit-dialog")!.getBoundingClientRect(); return [left, top, width, height].map(Math.round) as [number, number, number, number]; });
const title = (screen: Screen) => screen.run(() => document.querySelector(".orbit-dialog-title")?.textContent ?? null);
const count = (screen: Screen, selector: string) => screen.run((selector: string) => document.querySelectorAll(selector).length, selector);
const focused = (screen: Screen) => screen.run(() => document.activeElement!.textContent);
const field = ".orbit-dialog-body:not([inert]) input";
const toasts = (screen: Screen) => screen.run(() => [...document.querySelectorAll(".orbit-toast-text")].map(text => text.textContent));

/** A button that opens matter A, which has a field, much text and a link to matter B, which links back to A. */
const stand = () => {
  const ran: string[] = [], { createElement: e, Button, ItemLink, TextField, sentence } = orbit;
  const forms: Stood["forms"] = {}, matter: Stood["matter"] = name => ({
    key: `task:${name}`, title: [`任务 ${name}`, `Task ${name}`], start: { text: "" },
    draw: form => { forms[name] = form; return [e(TextField, { label: ["说明", "Note"], value: form.fields.text }), ...Array.from({ length: 30 }, (_, index) => e("div", { key: index }, sentence(["一行正文。", "A line of text."], {}))), e(ItemLink, { to: "task", title: name === "A" ? "B" : "A", onOpen: () => { form.go(matter(name === "A" ? "B" : "A")); } })]; },
    save: { label: ["保存", "Save"], run: async ({ text }) => { ran.push(`${name}: ${text}`); } },
  });
  Object.assign(window, { ran, forms, matter });
  orbit.stand("view", (ground, life) => e(Button, { label: ["打开", "Open"], onPress: () => { orbit.openDialog(ground, life, matter("A")); } }), "padding:20px");
};
const openIt = async (screen: Screen) => { await screen.run(stand); await screen.click(await screen.at("#view button")); await screen.rest(60); };
const follow = async (screen: Screen) => { await screen.click(await screen.at(".orbit-dialog-body:not([inert]) .orbit-item-link")); await screen.rest(60); };

/** A dialog of as many lines as `lines` says, which may change while it is open. */
const late = async (screen: Screen) => {
  await screen.run(() => {
    const { createElement: e, Button } = orbit, lines = orbit.state(1);
    Object.assign(window, { lines });
    orbit.stand("view", (ground, life) => e(Button, { label: ["打开", "Open"], onPress: () => { orbit.openDialog(ground, life, {
      key: "late", title: ["晚到", "Late"], start: {}, draw: () => Array.from({ length: lines.value }, (_, index) => e("p", { key: index }, "一行")),
    }); } }), "padding:20px");
  });
  await screen.click(await screen.at("#view button"));
  await screen.rest(60);
  return async (lines: number) => {
    await screen.run((lines: number) => { (window as unknown as { lines: { value: number } }).lines.value = lines; }, lines);
    await screen.rest(80);
    const [, top, , height] = await frame(screen);
    return { top, height };
  };
};

export const scrolling: readonly Proof[] = [
  { name: "at every height a dialog settles in one layout, also with a scroll bar that takes room, and the place in the text stays", async run({ screen }) {
    await screen.size(1100, 900);
    const found = await screen.run(async () => {
      const bar = document.createElement("style"), title = "核对潮间带样线记录 ".repeat(9), frame = () => new Promise(done => requestAnimationFrame(() => setTimeout(done)));
      bar.textContent = "* { scrollbar-color: auto !important } ::-webkit-scrollbar { width: 17px }";
      document.head.append(bar);
      orbit.stand("view", (ground, life) => orbit.createElement(orbit.Button, { label: ["打开", "Open"], onPress: () => { orbit.openDialog(ground, life, { key: "tall:1", title: [title, title], start: {}, draw: () => Array.from({ length: 60 }, (_, index) => orbit.createElement("div", { key: index }, orbit.sentence(["一行正文。", "A line of text."], {}))) }); } }));
      document.querySelector<HTMLElement>("#view button")!.click();
      await frame();
      const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!, move = dialog.querySelector<HTMLElement>(".orbit-dialog-head .orbit-unfolding-action")!;
      const scroller = () => dialog.querySelector<HTMLElement>("short" in dialog.dataset ? ".orbit-dialog-inside" : ".orbit-dialog-body")!;
      let turns = 0, most = 0, jumps = 0;
      const layouts = new Set<boolean>(), watch = new MutationObserver(all => { turns += all.length; });
      watch.observe(dialog, { attributes: true, attributeFilter: ["data-short"] });
      scroller().scrollTop = 150;
      const scrolls = scroller().scrollHeight > scroller().clientHeight && scroller().scrollTop === 150;
      const gutter = scroller().offsetWidth - scroller().clientWidth;
      for (let step = 0; step < 80; step += 1) {
        turns = 0;
        const before = scroller().scrollTop;
        move.dispatchEvent(new KeyboardEvent("keydown", { key: step < 40 ? "ArrowUp" : "ArrowDown", shiftKey: true, bubbles: true }));
        await frame();
        await frame();
        most = Math.max(most, turns);
        if (Math.abs(scroller().scrollTop - before) > 1) jumps += 1;
        layouts.add("short" in dialog.dataset);
      }
      watch.disconnect();
      bar.remove();
      return { most: most <= 2, jumps, layouts: layouts.size, scrolls, gutter };
    });
    assert.deepEqual(found, { most: true, jumps: 0, layouts: 2, scrolls: true, gutter: 17 });
    await screen.key("Escape");
  } },
];

export const windows: readonly Proof[] = [
  { name: "a window that fills only after it has opened goes up to have room and never down; where a person has put it, it stays", async run({ screen }) {
    const fill = await late(screen), first = await fill(1), full = await fill(9), less = await fill(2);
    assert.ok(full.height > first.height && full.top < first.top, JSON.stringify({ first, full }));
    assert.deepEqual([less.top, less.height < full.height], [full.top, true]);
    const head = await screen.at(".orbit-dialog-head");
    await screen.drag(head, { x: head.x + 40, y: head.y + 90 });
    assert.deepEqual([(await fill(2)).top - less.top, (await fill(9)).top - less.top], [90, 90]);
    await screen.key("Escape");
  } },
  { name: "on a phone it stands below the clock with round corners and ends above the bar there, and its ground goes on to the lower edge", async run({ screen }) {
    await screen.size(360, 780, true);
    await screen.run(() => { document.body.classList.add("is-mobile"); for (const [name, value] of [["top", "59px"], ["bottom", "34px"]]) document.body.style.setProperty("--safe-area-inset-" + name, value!); });
    try {
      await (await late(screen))(60);
      const seen = await screen.run(() => { const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!, { top, bottom } = dialog.getBoundingClientRect(); return { top, bottom, below: document.elementFromPoint(180, 776) === dialog, stands: dialog.closest<HTMLElement>(".orbit-layer")!.dataset.stands }; });
      assert.deepEqual(seen, { top: 59, bottom: 746, below: true, stands: "sheet" });
      await screen.key("Escape");
    } finally {
      await screen.run(() => { document.body.classList.remove("is-mobile"); for (const name of ["top", "bottom"]) document.body.style.removeProperty("--safe-area-inset-" + name); });
      await screen.size(760, 900, false);
    }
  } },
  { name: "one window goes from a matter to the next: size and place stay, the title has the focus, and back is the link, the place in the text and what was typed", async run({ screen }) {
    await openIt(screen);
    await screen.type("aaa");
    const before = await frame(screen);
    await follow(screen);
    assert.deepEqual([await frame(screen), await title(screen), await focused(screen), await count(screen, ".orbit-dialog")], [before, "任务 B", "任务 B", 1]);
    await screen.key("Tab");
    assert.equal(await screen.run(() => document.activeElement!.closest("[inert]")), null, "what lies below is no stop");
    await screen.click(await screen.at(".orbit-dialog-path .orbit-button"));
    await screen.rest(60);
    assert.deepEqual([await title(screen), await focused(screen), await screen.run(() => document.querySelector(".orbit-dialog-body")!.scrollTop > 200), await screen.run((field: string) => document.querySelector<HTMLInputElement>(field)!.value, field), await count(screen, ".orbit-dialog-path")], ["任务 A", "任务：B", true, "aaa", 0]);
    await screen.key("Escape");
  } },
  { name: "a link back to where one came from goes back instead of further, and saving the second matter returns to the first", async run({ screen }) {
    await openIt(screen);
    await follow(screen);
    await follow(screen);
    assert.deepEqual([await title(screen), await count(screen, ".orbit-dialog-body")], ["任务 A", 1]);
    await follow(screen);
    await screen.click(await screen.at(field));
    await screen.type("bbb");
    await screen.key("Control+Enter");
    await screen.rest(60);
    assert.deepEqual([await screen.run(() => (window as unknown as Ran).ran), await title(screen)], [["B: bbb"], "任务 A"]);
    await screen.key("Escape");
  } },
  { name: "the next matter comes in the place of this one: size and place stay, nothing leads back, and unsaved words are told, kept and there again", async run({ screen }) {
    const instead = async (from: string, to: string) => { await screen.run((from: string, to: string) => { const { forms, matter } = window as unknown as Stood; forms[from]!.instead(matter(to)); }, from, to); await screen.rest(60); };
    const written = () => screen.run((field: string) => document.querySelector<HTMLInputElement>(field)!.value, field);
    await openIt(screen);
    await screen.type("aaa");
    const before = await frame(screen);
    await instead("A", "B");
    assert.deepEqual([await frame(screen), await title(screen), await written(), await count(screen, ".orbit-dialog"), await count(screen, ".orbit-dialog-body"), await count(screen, ".orbit-dialog-path")], [before, "任务 B", "", 1, 1, 0]);
    assert.deepEqual(await toasts(screen), ["没有保存。输入的内容还留着。"]);
    await instead("B", "A");
    assert.deepEqual([await title(screen), await written(), await toasts(screen), await screen.run(() => (window as unknown as Ran).ran)], ["任务 A", "aaa", [], []]);
    await screen.key("Escape");
  } },
  { name: "a window that closes with two matters keeps the words of both, and each can be opened again", async run({ screen }) {
    await openIt(screen);
    await screen.type("aaa");
    await follow(screen);
    await screen.click(await screen.at(field));
    await screen.type("bbb");
    await screen.key("Escape");
    await screen.rest(60);
    assert.deepEqual([await count(screen, ".orbit-dialog"), await toasts(screen)], [0, ["没有保存。输入的内容还留着。"]]);
    await screen.click(await screen.at(".orbit-toast-card:nth-of-type(1) .orbit-button"));
    await screen.rest(60);
    assert.deepEqual([await title(screen), await screen.run((field: string) => document.querySelector<HTMLInputElement>(field)!.value, field), (await toasts(screen)).length], ["任务 A", "aaa", 0]);
    await follow(screen);
    assert.deepEqual([await title(screen), await screen.run((field: string) => document.querySelector<HTMLInputElement>(field)!.value, field)], ["任务 B", "bbb"]);
    await screen.key("Escape");
  } },
  { name: "Cancel gives up what was typed without a question, and Undo brings it back with what it began from", async run({ screen }) {
    await screen.run(() => {
      const stored = orbit.state({ text: "alt" });
      Object.assign(window, { stored });
      orbit.stand("view", (ground, life) => orbit.createElement(orbit.Button, { label: ["打开", "Open"], onPress: () => { orbit.openDialog(ground, life, { key: "task:C", title: ["任务 C", "Task C"], start: stored, draw: form => orbit.createElement(orbit.TextField, { label: ["说明", "Note"], value: form.fields.text }), save: { label: ["保存", "Save"], run: async () => {} } }); } }), "padding:20px");
    });
    await screen.click(await screen.at("#view button"));
    await screen.rest(60);
    await screen.run((field: string) => { document.querySelector<HTMLInputElement>(field)!.select(); }, field);
    await screen.type("meins");
    await screen.click(await screen.at(".orbit-dialog-foot .orbit-button"));
    await screen.rest(60);
    assert.deepEqual([await count(screen, ".orbit-dialog"), await toasts(screen), await screen.run(() => orbit.kept.has("draft:task:C"))], [0, ["已放弃刚才输入的内容。"], false]);
    await screen.run(() => { (window as unknown as { stored: { value: object } }).stored.value = { text: "theirs" }; });
    await screen.click(await screen.at(".orbit-toast .orbit-button"));
    await screen.rest(60);
    assert.deepEqual([await screen.run((field: string) => document.querySelector<HTMLInputElement>(field)!.value, field), await screen.run(() => document.querySelector(".orbit-dialog-quote")?.textContent)], ["meins", "theirs"]);
    await screen.click(await screen.at(".orbit-dialog-foot .orbit-button"));
  } },
  { name: "a secret never reaches the memory of the device, and whoever leaves is told so", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("view", (ground, life) => orbit.createElement(orbit.Button, { label: ["打开", "Open"], onPress: () => { orbit.openDialog(ground, life, { key: "account:1", title: ["账号", "Account"], start: { name: "", key: "" }, secret: ["key"], draw: form => [orbit.createElement(orbit.TextField, { label: ["名称", "Name"], value: form.fields.name }), orbit.createElement(orbit.TextField, { label: ["密钥", "Key"], value: form.fields.key })], save: { label: ["保存", "Save"], run: async () => {} } }); } }), "padding:20px");
    });
    await screen.click(await screen.at("#view button"));
    await screen.rest(60);
    await screen.type("Lin");
    await screen.key("Tab");
    await screen.type("sk-123");
    await screen.key("Escape");
    await screen.rest(60);
    assert.equal(await count(screen, ".orbit-confirm"), 1, "the secret cannot be recovered");
    await screen.key("Escape");
    await screen.rest(60);
    assert.equal(await screen.run(() => document.querySelectorAll<HTMLInputElement>(".orbit-dialog input")[1]?.value), "sk-123");
    await screen.key("Escape");
    await screen.rest(60);
    await screen.click(await screen.at(".orbit-confirm-foot button", 1));
    await screen.rest(60);
    assert.equal(await count(screen, ".orbit-dialog"), 0);
    assert.deepEqual([await screen.run(() => orbit.host.keep.read("draft:account:1")), await toasts(screen)], [{ values: { name: "Lin" }, since: { name: "" }, sent: {} }, ["没有保存。输入的内容还留着，只有密钥没有留下。"]]);
    await screen.click(await screen.at("#view button"));
    await screen.rest(60);
    assert.deepEqual(await screen.run(() => Array.from(document.querySelectorAll<HTMLInputElement>(".orbit-dialog input"), input => input.value)), ["Lin", ""]);
  } },
  { name: "each conflict names its field, the choice belongs to that field alone, and a secret is quoted nowhere", async run({ screen }) {
    type Own = { stored: { value: object }; form: { fields: Record<string, { value: string }> }; fail(error: Error): void };
    await screen.run(() => {
      const own = window as unknown as Own, { createElement: e, Button, TextField } = orbit;
      const stored = orbit.state({ key: "sk-old", second: "zwei", title: "eins", hidden: "drei", other: "vier" });
      own.stored = stored;
      orbit.stand("view", (ground, life) => e(Button, { label: ["打开", "Open"], onPress: () => { orbit.openDialog(ground, life, {
        key: "account:2", title: ["账号", "Account"], start: stored, secret: ["key"], names: { hidden: ["颜色", "Colour"], key: ["密钥", "Key"] },
        draw: form => { own.form = form as unknown as Own["form"]; return [e(TextField, { label: ["标题", "Title"], value: form.fields.title }), e(TextField, { label: ["简介", "About"], value: form.fields.second })]; },
        save: { label: ["保存", "Save"], run: ({ key }) => new Promise((_, fail) => { own.fail = () => { fail(new Error(`401: ${key} is refused`)); }; }) },
      }); } }), "padding:20px");
    });
    await screen.click(await screen.at("#view button"));
    await screen.rest(40);
    await screen.run(() => {
      const { form, stored } = window as unknown as Own;
      for (const name of ["title", "second", "hidden", "key", "other"]) form.fields[name]!.value = `my ${name}`;
      stored.value = { title: "same", second: "same", hidden: "same", key: "sk-theirs", other: "same" };
    });
    await screen.rest(40);
    const news = () => screen.run(() => [...document.querySelectorAll(".orbit-dialog-news")].map(one => [one.querySelector(".orbit-dialog-said")!.textContent, one.querySelector(".orbit-dialog-quote")?.textContent ?? null, document.getElementById(one.querySelector("[role=group]")?.getAttribute("aria-labelledby") ?? "")?.textContent === one.querySelector(".orbit-dialog-said")!.textContent]));
    const page = () => screen.run(() => document.body.textContent + document.body.innerHTML);
    assert.deepEqual(await news(), [["别人也改了“密钥”。它的内容不在这里显示。", null, true], ["别人也改了“简介”，现在是：", "same", true], ["别人也改了“标题”，现在是：", "same", true], ["别人也改了“颜色”，现在是：", "same", true], ["别人也改了你写的这一处。", "my other", true]]);
    await screen.run(() => { orbit.speak("en"); });
    await screen.rest(40);
    assert.deepEqual((await news()).map(([said]) => said).slice(0, 2), ["Somebody has also changed “Key”. What it says is not shown here.", "Somebody has also changed “About”. It now says:"]);
    await screen.run(() => { orbit.speak("zh"); });
    assert.ok(!(await page()).includes("sk-theirs"));
    await screen.click(await screen.at(".orbit-dialog-news:nth-of-type(2) .orbit-button", 1));
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => Object.fromEntries(Object.entries((window as unknown as Own).form.fields).map(([name, field]) => [name, field.value]))), { key: "my key", second: "same", title: "my title", hidden: "my hidden", other: "my other" });
    for (let left = 4; left > 0; left -= 1) { await screen.click(await screen.at(".orbit-dialog-choice .orbit-button")); await screen.rest(30); }
    assert.deepEqual(await news(), []);
    await screen.key("Control+Enter");
    await screen.run(() => { (window as unknown as Own).fail(new Error()); });
    await screen.rest(40);
    const told = await screen.run(() => orbit.errors.splice(0));
    assert.deepEqual([(await news())[0]![0], told], ["没有保存成功。输入的内容还留着。", ["A form with a secret was not saved: Error"]]);
    assert.ok(!(await page()).includes("my key"));
    await screen.click(await screen.at(".orbit-dialog-foot .orbit-button"));
  } },
  { name: "one press decides about one field, also where fields have no name: each is shown by its two values, and a protected one only says so", async run({ screen }) {
    type Own = { stored: { value: object }; form: { fields: Record<string, { value: unknown }> } };
    await screen.run(() => {
      const own = window as unknown as Own, stored = orbit.state({ title: "base", key: "sk-old", done: false, tags: ["a"] as readonly string[], about: { place: "bay" } as Readonly<Record<string, string>> });
      own.stored = stored;
      orbit.stand("view", (ground, life) => orbit.createElement(orbit.Button, { label: ["打开", "Open"], onPress: () => { orbit.openDialog(ground, life, {
        key: "account:3", title: ["账号", "Account"], start: stored, secret: ["key"], draw: form => { own.form = form as unknown as Own["form"]; return null; }, save: { label: ["保存", "Save"], run: async () => {} },
      }); } }), "padding:20px");
    });
    await screen.click(await screen.at("#view button"));
    await screen.rest(40);
    const mine = { title: "my name", key: "sk-mine", done: true, tags: [], about: { place: "dune" } }, theirs = { title: "incoming", key: "sk-theirs", done: false, tags: ["a", "b"], about: { place: "reef" } };
    await screen.run((mine: Record<string, unknown>) => { for (const [name, value] of Object.entries(mine)) (window as unknown as Own).form.fields[name]!.value = value; }, mine);
    await screen.run((theirs: object) => { (window as unknown as Own).stored.value = { ...theirs, done: null }; }, theirs);
    await screen.rest(40);
    const rows = () => screen.run(() => [...document.querySelectorAll(".orbit-dialog-news")].map(one => ({ said: one.querySelector(".orbit-dialog-said")!.textContent, quotes: [...one.querySelectorAll(".orbit-dialog-quote")].map(quote => quote.textContent), pairs: one.querySelectorAll(".orbit-button").length, described: (one.querySelector("[role=group]")!.getAttribute("aria-describedby") ?? "").split(" ").map(id => document.getElementById(id)?.textContent ?? "").join("|") })));
    const fields = () => screen.run(() => Object.fromEntries(Object.entries((window as unknown as Own).form.fields).map(([name, field]) => [name, field.value])));
    const here = "别人也改了你写的这一处。", shown = (yours: string, now: string) => ({ said: here, quotes: [yours, now], pairs: 2, described: `你写的：${yours}|现在是：${now}` });
    const all = [shown("my name", "incoming"), { said: "别人也改了一项受保护的内容。它的内容不在这里显示。", quotes: [], pairs: 2, described: "" }, shown("是", "空"), shown("空", "a、b"), shown("place：dune", "place：reef")];
    assert.deepEqual(await rows(), all);
    assert.ok(!(await screen.run(() => document.body.innerHTML)).includes("sk-"));
    const press = async (row: number, theirs: 0 | 1) => { await screen.click(await screen.at(".orbit-dialog-choice .orbit-button", row * 2 + theirs)); await screen.rest(30); };
    await press(0, 1);
    assert.deepEqual([await fields(), await rows()], [{ ...mine, title: "incoming" }, all.slice(1)]);
    await press(1, 0);
    assert.deepEqual([await fields(), await rows()], [{ ...mine, title: "incoming" }, [all[1], all[3], all[4]]]);
    await press(0, 1);
    assert.deepEqual([await fields(), await rows()], [{ ...mine, title: "incoming", key: "sk-theirs" }, all.slice(3)]);
    for (let left = 2; left > 0; left -= 1) await press(0, 1);
    assert.deepEqual([await fields(), await rows()], [{ ...theirs, done: true }, []]);
    await screen.click(await screen.at(".orbit-dialog-foot .orbit-button"));
  } },
  { name: "a form with a secret never repeats what a service said: not in the dialog, not in the corner, not to the host, also for a key that came during the write", async run({ screen }) {
    type Own = { stored: { value: object }; form: { fields: { key: { value: string } } }; fail(what: string): void };
    await screen.run(() => {
      const own = window as unknown as Own, stored = orbit.state({ key: "sk-old" });
      own.stored = stored;
      const errors: Record<string, () => unknown> = {
        plain: () => new TypeError("Rejected sk-old, sk-mine and sk-theirs"),
        named: () => Object.assign(new Error("sk-mine"), { name: "sk-theirs", code: "sk-mine", says: { en: "sk-mine", zh: "sk-mine" } }),
        known: () => Object.assign(new Error("sk-mine"), { name: "Refusal", reason: "forbidden", says: { en: "sk-mine", zh: "sk-mine" } }),
        text: () => "sk-mine",
      };
      orbit.stand("view", (ground, life) => orbit.createElement(orbit.Button, { label: ["打开", "Open"], onPress: () => { orbit.openDialog(ground, life, {
        key: "account:4", title: ["账号", "Account"], start: stored, secret: ["key"], names: { key: ["密钥", "Key"] }, draw: form => { own.form = form; return null; },
        save: { label: ["保存", "Save"], run: () => new Promise((_, reject) => { own.fail = what => { reject(errors[what]!()); }; }) },
      }); } }), "padding:20px");
    });
    const plain = "没有保存成功。", kept = "输入的内容还留着，只有密钥没有留下。", known = "没有保存成功：你在这里没有这样做的权限。";
    for (const [what, said, kind] of [["plain", plain, "TypeError"], ["named", plain, "Error"], ["known", known, "Refusal, forbidden"], ["text", plain, "Error"]] as const) for (const closed of [false, true]) {
      await screen.click(await screen.at("#view button"));
      await screen.rest(40);
      await screen.run(() => { (window as unknown as Own).form.fields.key.value = "sk-mine"; });
      await screen.key("Meta+Enter");
      await screen.run(() => { (window as unknown as Own).stored.value = { key: "sk-theirs" }; });
      await screen.rest(30);
      if (closed) {
        await screen.key("Escape");
        await screen.rest();
        await screen.click(await screen.at(".orbit-confirm-foot button", 1));
      }
      await screen.run((what: string) => { (window as unknown as Own).fail(what); }, what);
      await screen.rest(60);
      const told = await screen.run(() => orbit.errors.splice(0)), page = await screen.run(() => document.documentElement.outerHTML + JSON.stringify(orbit.host.keep.read("draft:account:4") ?? null));
      const line = closed ? (await toasts(screen))[0] : await screen.run(() => document.querySelector(".orbit-dialog-news .orbit-dialog-said")!.textContent);
      assert.deepEqual([line, told, page.includes("sk-")], [said + (closed ? kept : "输入的内容还留着。"), [`A form with a secret was not saved: ${kind}`], false], `${what}, ${closed}`);
      if (closed) { await screen.click(await screen.at(".orbit-toast .orbit-button")); await screen.rest(60); }
      await screen.click(await screen.at(".orbit-dialog-foot .orbit-button"));
      await screen.rest(30);
      await screen.run(() => { (window as unknown as Own).stored.value = { key: "sk-old" }; });
      await screen.rest(30);
    }
  } },
  { name: "of two dialogs side by side each moves by its sign, with the pointer and with the keys", async run({ screen }) {
    await screen.size(1100, 800);
    await screen.run(() => {
      let beside = () => {};
      orbit.stand("view", (ground, life) => orbit.createElement(orbit.Button, { label: ["打开", "Open"], onPress: () => { orbit.openDialog(ground, life, { key: "task:S", title: ["任务", "Task"], start: {}, width: "small", draw: form => { beside = () => { form.beside({ key: "chat:S", title: ["对话", "Chat"], start: {}, width: "small", draw: () => null }); }; return null; } }); beside(); } }), "padding:20px");
    });
    await screen.click(await screen.at("#view button"));
    await screen.rest(80);
    const sign = ".orbit-dialog-move .orbit-unfolding-action", tops = () => screen.run(() => [...document.querySelectorAll(".orbit-dialog")].map(one => Math.round(one.getBoundingClientRect().top))), start = await tops();
    for (const which of [0, 1]) {
      await screen.run((sign: string, which: number) => { document.querySelectorAll<HTMLElement>(sign)[which]!.focus(); }, sign, which);
      await screen.key("ArrowDown");
      await screen.rest(30);
      const at = await screen.at(sign, which);
      await screen.drag(at, { x: at.x, y: at.y + 24 });
    }
    assert.deepEqual(await tops(), start.map(top => top + 40));
    await screen.key("Escape"); await screen.key("Escape");
  } },
  { name: "however long the title and however much is said above the content, every field, Close and Save are in reach, on a phone and on a desktop", async run({ screen }) {
    for (const [width, height] of [[360, 740], [360, 480], [1100, 500]] as const) {
      await screen.size(width, height, width < 600);
      await screen.run(() => {
        const title = "潮间带鸟类调查与计数".repeat(25), { createElement: e, Button, TextField } = orbit, stored = orbit.state({ a: "", b: "", c: "" });
        document.body.style.setProperty("--font-text-size", "20px");
        Object.assign(window, { stored });
        orbit.stand("view", (ground, life) => e(Button, { label: ["打开", "Open"], onPress: () => { orbit.openDialog(ground, life, { key: "task:L", title: [title, title], start: stored, draw: form => (["a", "b", "c"] as const).map(name => e(TextField, { key: name, label: [name, name], value: form.fields[name] })), save: { label: ["保存", "Save"], run: async () => {} } }); } }), "padding:20px");
      });
      await screen.click(await screen.at("#view button"));
      await screen.rest(80);
      const reached = (selector: string, index = 0) => screen.run((selector: string, index: number) => { const element = document.querySelectorAll(selector)[index]!, { left, top, bottom, width, height } = element.getBoundingClientRect(); return top >= 0 && bottom <= innerHeight && element.contains(document.elementFromPoint(left + width / 2, top + height / 2)); }, selector, index);
      const close = ".orbit-dialog-controls > .orbit-unfolding-action", all = async (when: string) => {
        for (const index of [0, 1, 2]) {
          await screen.at(".orbit-dialog input", index);
          assert.deepEqual([await reached(".orbit-dialog input", index), await reached(close), await reached(".orbit-dialog-foot .orbit-button"), await reached(".orbit-dialog-foot [data-tone=main]")], [true, true, true, true], `${width} by ${height}, field ${index}, ${when}`);
        }
        await screen.run(() => { document.querySelector(".orbit-dialog-inside")!.scrollTop = 0; });
        const over = await screen.run((close: string) => { const words = document.createRange(), at = document.querySelector(close)!.getBoundingClientRect(); words.selectNodeContents(document.querySelector(".orbit-dialog-words")!); return [...words.getClientRects()].some(line => Math.min(line.right, at.right) - Math.max(line.left, at.left) > 1 && Math.min(line.bottom, at.bottom) - Math.max(line.top, at.top) > 1); }, close);
        assert.equal(over, false, `Close lies on no word of the title, ${width} by ${height}`);
      };
      await all("at first");
      for (const index of [0, 1, 2]) { await screen.click(await screen.at(".orbit-dialog input", index)); await screen.type("mine"); }
      const held = () => screen.run(() => Math.round(document.activeElement!.getBoundingClientRect().top));
      await screen.run(() => { (window as unknown as { stored: { value: object } }).stored.value = { a: "theirs", b: "theirs", c: "theirs" }; });
      await screen.rest(60);
      assert.ok(await held() > 0);
      await all("with three conflicts");
      await screen.run(() => { orbit.clear(); orbit.kept.clear(); });
    }
  } },
  { name: "a window that was a page for a while, or at first, is stretched by its edges again and stands in the middle", async run({ screen }) {
    const stretch = async () => { const corner = await screen.at('[data-edge="se"]'), before = await frame(screen); await screen.drag(corner, { x: corner.x + 55, y: corner.y + 40 }); const after = await frame(screen); return [after[2] - before[2], after[3] - before[3]]; };
    await screen.size(1100, 780);
    await screen.run(() => { orbit.stand("view", (ground, life) => orbit.createElement(orbit.Button, { label: ["打开", "Open"], onPress: () => { orbit.openDialog(ground, life, { key: "wide:2", title: ["弹窗", "Dialog"], start: {}, draw: () => Array.from({ length: 8 }, (_, index) => orbit.createElement("div", { key: index }, orbit.sentence(["一行正文。", "A line of text."], {}))) }); } }), "padding:20px"); });
    await screen.click(await screen.at("#view button"));
    await screen.rest(60);
    for (let turn = 0; turn < 2; turn += 1) {
      assert.deepEqual(await stretch(), [55, 40], `turn ${turn}`);
      if (turn) {
        await screen.size(820, 780, true);
        await screen.rest(60);
        assert.ok(await count(screen, ".orbit-dialog[data-tablet]"));
      }
      await screen.size(360, 780, true);
      await screen.rest(60);
      const phone = await frame(screen);
      assert.ok(phone[1] > 0 && phone[1] < 780, JSON.stringify(phone));
      assert.deepEqual([phone[0], phone[2], phone[1] + phone[3], await count(screen, ".orbit-dialog-edge")], [0, 360, 780, 0]);
      await screen.size(1100, 780, false);
      await screen.rest(60);
    }
    await screen.key("Escape");
    await screen.run(() => { orbit.kept.clear(); });
    await screen.size(360, 780, true);
    await screen.click(await screen.at("#view button"));
    await screen.rest(60);
    await screen.size(1100, 780, false);
    await screen.rest(60);
    assert.deepEqual([(await frame(screen))[0], (await frame(screen))[2]], [230, 640]);
    assert.deepEqual(await stretch(), [55, 40]);
    await screen.key("Escape");
  } },
  { name: "only the free part of the head moves the window, and a double press there makes it large and small again", async run({ screen }) {
    await openIt(screen);
    const start = await frame(screen), words = await screen.at(".orbit-dialog-words"), free = { x: start[0] + start[2] / 2, y: words.y };
    await screen.drag(words, { x: words.x + 80, y: words.y + 50 });
    assert.deepEqual(await frame(screen), start, "a title can be selected");
    const twice = async (at: { x: number; y: number }) => { await screen.move(at); for (const clicks of [1, 2]) { await screen.mouse("mousePressed", at, clicks); await screen.mouse("mouseReleased", at, clicks); } await screen.rest(40); };
    await twice(words);
    assert.deepEqual(await frame(screen), start);
    await screen.run(() => { window.getSelection()?.removeAllRanges(); });
    await twice(free);
    assert.deepEqual(await frame(screen), [55, 40, 990, 720]);
    await twice({ x: 500, y: 60 });
    assert.deepEqual(await frame(screen), start);
    assert.equal(await screen.run(() => window.getSelection()?.toString() ?? ""), "");
    await screen.drag(free, { x: free.x + 40, y: free.y });
    assert.deepEqual((await frame(screen)).map((value, index) => value - start[index]!), [40, 0, 0, 0], "moving isn't resizing");
    await screen.key("Escape");
  } },
  { name: "of two dialogs above each other a press outside, Escape and Tab belong to the upper one", async run({ screen }) {
    await screen.run(() => {
      const { createElement: e, Button } = orbit, open = (ground: Parameters<typeof orbit.openDialog>[0], life: Parameters<typeof orbit.openDialog>[1], name: string) => { orbit.openDialog(ground, life, { key: `${name}:1`, title: [`窗口 ${name}`, name], start: {}, width: name === "upper" ? "small" : "medium", draw: () => e(Button, { label: [`打开 ${name}`, `Open ${name}`], onPress: () => { open(ground, life, "upper"); } }) }); };
      orbit.stand("view", (ground, life) => e(Button, { label: ["打开", "Open"], onPress: () => { open(ground, life, "lower"); } }), "padding:20px");
    });
    await screen.click(await screen.at("#view button"));
    await screen.rest(60);
    await screen.key("Enter");
    await screen.rest(60);
    assert.equal(await count(screen, ".orbit-dialog"), 2);
    for (let step = 0; step < 5; step += 1) { await screen.key("Tab"); assert.equal(await screen.run(() => [...document.querySelectorAll(".orbit-dialog")].findIndex(one => one.contains(document.activeElement))), 1); }
    await screen.click({ x: 5, y: 700 });
    await screen.rest(60);
    assert.deepEqual([await count(screen, ".orbit-dialog"), await focused(screen)], [1, "打开 lower"]);
    await screen.key("Escape");
    assert.equal(await count(screen, ".orbit-dialog"), 0);
  } },
  { name: "at every width of the dialog nothing in its head lies over anything else", async run({ screen }) {
    await screen.size(1100, 700);
    const wrong = await screen.run(async () => {
      const wrong: string[] = [], frame = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done))));
      for (const example of [0, 1]) {
        orbit.stand("one", (ground, life) => orbit.stock.find(one => one.declaration.id === "dialog")!.examples[example]!.draw(ground, life));
        document.querySelector<HTMLElement>("#one button")!.click();
        await frame();
        const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!;
        for (const language of ["zh", "en"] as const) for (let width = 920; width >= 300; width -= 31) {
          orbit.speak(language);
          dialog.style.width = `${width}px`;
          await frame();
          const boxes = [...dialog.querySelectorAll<HTMLElement>(".orbit-dialog-head :is(button, .orbit-item-link, .orbit-dialog-words)")].filter(element => getComputedStyle(element).visibility === "visible").map(element => ({ name: element.textContent!, at: element.getBoundingClientRect() })), edge = dialog.getBoundingClientRect();
          for (const [index, a] of boxes.entries()) {
            if (a.at.left < edge.left || a.at.right > edge.right) wrong.push(`${width} ${language}: ${a.name} reaches over the edge`);
            for (const b of boxes.slice(index + 1)) if (Math.min(a.at.right, b.at.right) - Math.max(a.at.left, b.at.left) > 1 && Math.min(a.at.bottom, b.at.bottom) - Math.max(a.at.top, b.at.top) > 1) wrong.push(`${width} ${language}: ${a.name} and ${b.name}`);
          }
        }
        orbit.clear();
      }
      orbit.speak("zh");
      return wrong;
    });
    assert.deepEqual(wrong.slice(0, 12), []);
  } },
  { name: "of two dialogs that belong together a press in one is none outside the other; Tab goes through both; Escape and a press outside close the one used last", async run({ screen }) {
    await screen.size(1100, 800);
    await screen.run(() => {
      const { createElement: e, Button, TextField } = orbit, field = (name: string, value: ReturnType<typeof orbit.state<string>>) => e(TextField, { label: [name, name], value });
      orbit.stand("view", (ground, life) => e(Button, { label: ["打开", "Open"], onPress: () => { orbit.openDialog(ground, life, { key: "task:A", title: ["任务", "Task"], start: { text: "" }, width: "large", draw: form => [field("甲", form.fields.text), e(Button, { label: ["旁边", "Beside"], onPress: () => { form.beside({ key: "chat:A", title: ["对话", "Chat"], start: { text: "" }, width: "small", draw: own => field("乙", own.fields.text) }); } })] }); } }), "padding:20px");
    });
    const all = () => screen.run(() => [...document.querySelectorAll(".orbit-dialog")].map(one => { const { left, right, top } = one.getBoundingClientRect(); return { name: one.querySelector(".orbit-dialog-title")!.textContent, left: Math.round(left), right: Math.round(right), top: Math.round(top) }; }));
    const names = async () => (await all()).map(({ name }) => name), pair = async () => { await screen.click(await screen.at(".orbit-dialog .orbit-dialog-text .orbit-button")); await screen.rest(80); };
    await screen.click(await screen.at("#view button"));
    await screen.rest(80);
    const [alone] = await all();
    await pair();
    const [one, two] = await all();
    assert.ok(one!.left >= 8 && one!.right + 8 === two!.left && two!.right <= 1092 && one!.top === two!.top, JSON.stringify([one, two]));
    const inside = () => screen.run(() => [...document.querySelectorAll(".orbit-dialog")].findIndex(dialog => dialog.contains(document.activeElement)));
    const through = new Set<number>();
    for (let step = 0; step < 14; step += 1) { await screen.key("Tab"); through.add(await inside()); }
    assert.deepEqual([...through].sort(), [0, 1]);
    await screen.click(await screen.at(".orbit-dialog input", 0));
    await screen.type("a");
    await screen.click(await screen.at(".orbit-dialog input", 1));
    await screen.type("b");
    assert.deepEqual(await names(), ["任务", "对话"], "a press in one leaves the other");
    await screen.click({ x: 550, y: 795 });
    await screen.rest(80);
    assert.deepEqual(await all(), [alone], "the first one has its place back");
    await pair();
    await screen.click(await screen.at(".orbit-dialog input", 0));
    await screen.key("Escape");
    await screen.rest(80);
    assert.deepEqual([await names(), await inside()], [["对话"], 0], "now the task was used last");
    await screen.click({ x: 550, y: 795 });
    await screen.rest(80);
    assert.deepEqual(await names(), []);
  } },
  { name: "without room for two the second dialog lies over the first, and on a phone it is a page with a way back", async run({ screen }) {
    const open = async (width: number) => {
      await screen.size(width, 700, width < 600);
      await screen.run(() => { orbit.stand("view", (ground, life) => orbit.createElement(orbit.Button, { label: ["打开", "Open"], onPress: () => { let beside = () => {}; orbit.openDialog(ground, life, { key: "task:N", title: ["任务", "Task"], start: {}, draw: form => { beside = () => { form.beside({ key: "chat:N", title: ["对话", "Chat"], start: {}, width: "small", draw: () => null }); }; return null; } }); beside(); } }), "padding:20px"); document.querySelector<HTMLElement>("#view button")!.click(); });
      await screen.rest(80);
      const seen = await screen.run(() => ({ dialogs: document.querySelectorAll(".orbit-dialog").length, back: document.querySelectorAll(".orbit-dialog-path .orbit-button").length, whole: [...document.querySelectorAll(".orbit-dialog")].every(one => { const { left, right } = one.getBoundingClientRect(); return left >= 0 && right <= innerWidth; }) }));
      await screen.run(() => { orbit.clear(); });
      return seen;
    };
    assert.deepEqual([await open(610), await open(390)], [{ dialogs: 2, back: 0, whole: true }, { dialogs: 1, back: 1, whole: true }]);
    await screen.run(() => { Object.assign(orbit.host, { hands: orbit.state({ form: "phone", keyboard: "screen" }) }); });
    assert.deepEqual(await open(860), { dialogs: 1, back: 1, whole: true });
  } },
  { name: "a dialog stays when the button or the menu line that opened it is drawn no longer, and ends with its view", async run({ screen }) {
    await screen.run(() => {
      const shown = orbit.state(true), { createElement: e, Button, menu, dialog } = orbit;
      Object.assign(window, { shown });
      const open = dialog({ key: "row:1", title: ["一行", "A row"], start: {}, draw: () => null });
      orbit.stand("view", () => shown.value ? e(Button, { label: ["更多", "More"], onPress: menu([{ id: "open", label: ["打开", "Open"], onPress: open }]) }) : null, "padding:20px");
    });
    await screen.click(await screen.at("#view button"));
    await screen.click(await screen.at(".orbit-menu-line"));
    await screen.rest(60);
    await screen.run(() => { (window as unknown as { shown: { value: boolean } }).shown.value = false; });
    await screen.rest(60);
    assert.equal(await count(screen, ".orbit-dialog"), 1);
    await screen.run(() => { orbit.clear(); });
    assert.equal(await count(screen, ".orbit-dialog"), 0);
  } },
  { name: "what was typed in a popout whose window is closed is told in the first window", async run({ screen, popout }) {
    const other = await popout();
    await screen.run(() => { orbit.stand("there", (ground, life) => orbit.createElement(orbit.Button, { label: ["打开", "Open"], onPress: () => { orbit.openDialog(ground, life, { key: "task:P", title: ["任务 P", "Task P"], start: { text: "" }, draw: form => orbit.createElement(orbit.TextField, { label: ["说明", "Note"], value: form.fields.text }), save: { label: ["保存", "Save"], run: async () => {} } }); } }), "padding:20px", (window as unknown as { other: Window }).other.document); });
    await other.click(await other.at("#there button"));
    await other.rest(60);
    await other.type("ppp");
    await screen.run(() => { (window as unknown as { other: Window }).other.close(); });
    await screen.rest(200);
    assert.deepEqual(await toasts(screen), ["窗口关闭时“任务 P”尚未保存。输入的内容已保留，重新打开即可继续编辑。"]);
  } },
  { name: "in a short dialog Close stands on its own top line and never covers a scrolled action below it", async run({ screen }) {
    await screen.size(360, 360, true);
    await screen.run(() => {
      const { createElement: e, Button, ActionRow, sentence } = orbit;
      orbit.speak("en");
      orbit.stand("view", (ground, life) => e(Button, { label: ["打开", "Open"], onPress: () => {
        orbit.openDialog(ground, life, {
          key: "short:close-line", title: ["很长的短弹窗标题用于测试滚动", "A short dialog with actions that scroll up"], start: {},
          draw: () => [
            ...Array.from({ length: 4 }, (_, i) => e("div", { key: `top-${i}` }, sentence(["顶部说明文字。", "Introductory note line."], {}))),
            e(ActionRow, { key: "act", label: ["操作", "Actions"], end: e(Button, { label: ["解决", "Resolve"], onPress: () => {} }) },
              e(Button, { label: ["开始", "Start"], tone: "main", onPress: () => {} })),
            ...Array.from({ length: 16 }, (_, i) => e("div", { key: `bot-${i}` }, sentence(["下方长内容。", "Scrolled content line below."], {}))),
          ],
        });
      } }), "padding:20px");
    });
    await screen.click(await screen.at("#view button"));
    await screen.rest(80);
    const check = await screen.run(() => {
      const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!;
      const inside = dialog.querySelector<HTMLElement>(".orbit-dialog-inside")!;
      const controls = dialog.querySelector<HTMLElement>(".orbit-dialog-controls")!;
      const closeBtn = controls.querySelector<HTMLElement>(".orbit-unfolding-action")!;
      const resolveBtn = [...dialog.querySelectorAll<HTMLElement>("button")].find(b => b.textContent === "Resolve")!;
      const cr = controls.getBoundingClientRect(), ir = inside.getBoundingClientRect();
      inside.scrollTop += resolveBtn.getBoundingClientRect().top - ir.top;
      const rr = resolveBtn.getBoundingClientRect(), xr = closeBtn.getBoundingClientRect();
      const hit = document.elementFromPoint(rr.left + rr.width / 2, rr.top + rr.height / 2);
      const overlap = Math.min(rr.right, xr.right) - Math.max(rr.left, xr.left) > 0 && Math.min(rr.bottom, xr.bottom) - Math.max(rr.top, xr.top) > 0;
      return {
        isShort: "short" in dialog.dataset,
        controlsAboveInside: cr.bottom <= ir.top + 1,
        overlap,
        resolveHit: Boolean(hit && resolveBtn.contains(hit)),
      };
    });
    assert.deepEqual(check, { isShort: true, controlsAboveInside: true, overlap: false, resolveHit: true });
    await screen.key("Escape");
    await screen.size(1100, 800, false);
  } },
];
