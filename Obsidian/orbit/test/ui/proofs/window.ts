import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
type Ran = { ran: string[] };
const frame = (screen: Screen) => screen.run(() => { const { left, top, width, height } = document.querySelector(".orbit-dialog")!.getBoundingClientRect(); return [left, top, width, height].map(Math.round) as [number, number, number, number]; });
const title = (screen: Screen) => screen.run(() => document.querySelector(".orbit-dialog-title")?.textContent ?? null);
const count = (screen: Screen, selector: string) => screen.run((selector: string) => document.querySelectorAll(selector).length, selector);
const focused = (screen: Screen) => screen.run(() => document.activeElement!.textContent);
const field = ".orbit-dialog-body:not([inert]) input";
const toasts = (screen: Screen) => screen.run(() => [...document.querySelectorAll(".orbit-toast-text")].map(text => text.textContent));

/** A button that opens matter A, which has a field, much text and a link to matter B, which links back to A. */
const stand = () => {
  const ran: string[] = [], { createElement: e, Button, ItemLink, TextField, sentence } = orbit;
  Object.assign(window, { ran });
  const matter = (name: string): Parameters<typeof orbit.openDialog<{ text: string }>>[2] => ({
    key: `task:${name}`, title: [`任务 ${name}`, `Task ${name}`], start: { text: "" },
    draw: form => [e(TextField, { label: ["说明", "Note"], value: form.fields.text }), ...Array.from({ length: 30 }, (_, index) => e("div", { key: index }, sentence(["一行正文。", "A line of text."], {}))), e(ItemLink, { to: "task", title: name === "A" ? "B" : "A", onOpen: () => { form.go(matter(name === "A" ? "B" : "A")); } })],
    save: { label: ["保存", "Save"], run: async ({ text }) => { ran.push(`${name}: ${text}`); } },
  });
  orbit.stand("view", (ground, life) => e(Button, { label: ["打开", "Open"], onPress: () => { orbit.openDialog(ground, life, matter("A")); } }), "padding:20px");
};
const openIt = async (screen: Screen) => { await screen.run(stand); await screen.click(await screen.at("#view button")); await screen.rest(60); };
const follow = async (screen: Screen) => { await screen.click(await screen.at(".orbit-dialog-body:not([inert]) .orbit-item-link")); await screen.rest(60); };

export const windows: readonly Proof[] = [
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
  { name: "a window that closes with two matters keeps the words of both, and each can be opened again", async run({ screen }) {
    await openIt(screen);
    await screen.type("aaa");
    await follow(screen);
    await screen.click(await screen.at(field));
    await screen.type("bbb");
    await screen.key("Escape");
    await screen.rest(60);
    assert.deepEqual([await count(screen, ".orbit-dialog"), await toasts(screen)], [0, ["没有保存。输入的内容还留着。", "没有保存。输入的内容还留着。"]]);
    await screen.click(await screen.at(".orbit-toast-card:nth-of-type(1) .orbit-button"));
    await screen.rest(60);
    assert.deepEqual([await title(screen), await screen.run((field: string) => document.querySelector<HTMLInputElement>(field)!.value, field), (await toasts(screen)).length], ["任务 B", "bbb", 1]);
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
    assert.deepEqual([await count(screen, ".orbit-dialog"), await toasts(screen), await screen.run(() => orbit.kept.has("draft:task:C"))], [0, ["放弃了刚才输入的内容。"], false]);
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
    assert.deepEqual([await screen.run(() => orbit.host.keep.read("draft:account:1")), await toasts(screen)], [{ values: { name: "Lin" }, since: { name: "" }, sent: {} }, ["没有保存。输入的内容还留着，只有密钥没有留下。"]]);
  } },
  { name: "only the free part of the head moves the window, and a double press there makes it large and small again", async run({ screen }) {
    await openIt(screen);
    const start = await frame(screen), words = await screen.at(".orbit-dialog-words"), free = { x: start[0] + start[2] / 2, y: words.y };
    await screen.drag(words, { x: words.x + 80, y: words.y + 50 });
    assert.deepEqual(await frame(screen), start, "a title can be selected");
    const twice = async (at: { x: number; y: number }) => { await screen.move(at); for (const clicks of [1, 2]) { await screen.mouse("mousePressed", at, clicks); await screen.mouse("mouseReleased", at, clicks); } await screen.rest(40); };
    await twice(words);
    assert.deepEqual(await frame(screen), start);
    await twice(free);
    assert.deepEqual(await frame(screen), [55, 40, 990, 720]);
    await twice({ x: 500, y: 60 });
    assert.deepEqual(await frame(screen), start);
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
    assert.deepEqual(await toasts(screen), ["窗口关掉时“任务 P”还没有保存。输入的内容还留着，再打开它就能接着写。"]);
  } },
  { name: "facts and talk stand beside the text and scroll by themselves, and below it where the dialog is narrow", async run({ screen }) {
    await screen.run(() => { orbit.stand("view", (ground, life) => orbit.createElement(orbit.Button, { label: ["打开", "Open"], onPress: () => { const line = (name: string) => Array.from({ length: 40 }, (_, index) => orbit.createElement("div", { key: index }, orbit.sentence([`${name}。`, `${name}.`], {}))); orbit.openDialog(ground, life, { key: "wide:1", title: ["宽", "Wide"], start: {}, width: "large", draw: () => line("text"), aside: () => line("talk") }); } }), "padding:20px"); });
    await screen.click(await screen.at("#view button"));
    await screen.rest(60);
    const look = () => screen.run(() => { const [text, aside, body] = [".orbit-dialog-text", ".orbit-dialog-aside", ".orbit-dialog-body"].map(selector => document.querySelector<HTMLElement>(selector)!) as [HTMLElement, HTMLElement, HTMLElement]; return { beside: aside.getBoundingClientRect().left >= text.getBoundingClientRect().right, own: text.scrollHeight > text.clientHeight + 1 && aside.scrollHeight > aside.clientHeight + 1, whole: body.scrollHeight > body.clientHeight + 1 }; });
    assert.deepEqual(await look(), { beside: true, own: true, whole: false });
    await screen.size(700, 700);
    await screen.rest(60);
    assert.deepEqual(await look(), { beside: false, own: false, whole: true });
    await screen.key("Escape");
  } },
];
