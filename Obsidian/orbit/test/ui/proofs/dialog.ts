import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench & { wear(theme: string, size: string): void };
type Task = { title: string; owner: string; note: string };
type Writes = { sent: Task[]; finish: (() => void) | null; fail: ((error: Error) => void) | null };
declare const writes: Writes;

/** A view that can open the dialog of one task, whose writes end when the proof says so. */
export const view = () => {
  Object.assign(window, { writes: { sent: [], finish: null, fail: null } });
  orbit.stand("view", (ground, life) => orbit.createElement(orbit.UnfoldingAction, { icon: "pencil", label: ["编辑", "Edit"], words: "shown", onPress: () => {
    orbit.taskDialog(ground, life, "task:T-1", values => { writes.sent.push(values); return new Promise<void>((done, fail) => { writes.finish = done; writes.fail = fail; }); });
  } }), "padding:20px");
};
export const openIt = async (screen: Screen) => { await screen.click(await screen.at("#view .orbit-unfolding-action")); await screen.rest(60); };
const openOther = async (screen: Screen) => { await screen.click(await screen.at("#gone .orbit-unfolding-action")); await screen.rest(60); };
const there = () => document.querySelector(".orbit-dialog") !== null;
const title = () => document.querySelector<HTMLInputElement>(".orbit-dialog input")?.value;
const news = () => document.querySelector(".orbit-dialog-news")?.textContent ?? null;
const frame = () => { const { left, top, width, height } = document.querySelector(".orbit-dialog")!.getBoundingClientRect(); return [left, top, width, height].map(Math.round) as [number, number, number, number]; };
const SIGN = ".orbit-dialog-move .orbit-unfolding-action";
const keysTold = () => [...document.querySelectorAll(".orbit-layer[data-kind=hint]:not([data-leaving])")].filter(hint => hint.textContent!.includes("Shift")).length;
/** A place on the cover, beside every dialog. */
const beside = (screen: Screen) => screen.run(() => ({ x: 5, y: innerHeight - 10 }));
const write = async (screen: Screen, text: string) => { await screen.run(() => { const input = document.querySelector<HTMLInputElement>(".orbit-dialog input")!; input.focus(); input.select(); }); await screen.type(text); };

export const dialog: readonly Proof[] = [
  { name: "the first control in a scrolling dialog leaves room for its focus ring", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("focus", () => null);
      orbit.openDialog(orbit.grounds.get("focus")!, orbit.lives.get("focus")!, {
        key: "rights:focus", title: ["权限", "Access"], start: {},
        draw: () => [orbit.h(orbit.Button, { label: ["允许", "Allow"], onPress() {} }), orbit.createElement("div", { style: { height: "900px" } })],
      });
    });
    await screen.rest(80);
    const room = await screen.run(() => {
      const body = document.querySelector<HTMLElement>(".orbit-dialog-body")!, button = body.querySelector("button")!;
      button.focus();
      return button.getBoundingClientRect().top - body.getBoundingClientRect().top;
    });
    assert.ok(room >= 4, `only ${room}px above the focused button`);
  } },
  { name: "a rich dialog title shows the accent underline only while focus is inside it", async run({ screen }) {
    await screen.run(() => {
      const { createElement: e } = orbit;
      orbit.stand("title", () => null);
      orbit.openDialog(orbit.grounds.get("title")!, orbit.lives.get("title")!, {
        key: "task:title", title: ["任务", "Task"], start: {},
        heading: () => e("div", { class: "orbit-field" }, e("span", { tabIndex: 0 }, "定稿第三章")),
        draw: () => e(orbit.Button, { label: ["完成", "Done"], onPress: () => {} }),
      });
    });
    await screen.rest(60);
    const background = (focus: string) => screen.run(selector => {
      document.querySelector<HTMLElement>(selector)!.focus();
      return getComputedStyle(document.querySelector(".orbit-dialog-title .orbit-field")!).backgroundImage;
    }, focus);
    assert.match(await background(".orbit-dialog-title .orbit-field span"), /linear-gradient/);
    assert.equal(await background(".orbit-dialog-body button"), "none");
    await screen.key("Escape");
  } },
  { name: "a restored draft warns of a conflict before Save is pressed", async run({ screen }) {
    await screen.run(() => {
      orbit.speak("en");
      orbit.host.keep.write("draft:task:T-1", { at: 0, values: { title: "Mine" }, since: { title: "Old" } });
    });
    await screen.run(view);
    await openIt(screen);
    assert.equal(await screen.run(title), "Mine");
    assert.match(await screen.run(news) ?? "", /Somebody has also changed “Title”/);
  } },
  { name: "what was typed survives Escape, a press outside and the end of its view", async run({ screen }) {
    const ways: Record<string, () => Promise<unknown>> = {
      escape: () => screen.key("Escape"),
      outside: async () => screen.click(await beside(screen)),
      owner: () => screen.run(() => { orbit.clear(); }),
    };
    for (const [way, close] of Object.entries(ways)) {
      await screen.run(() => { orbit.clear(); });
      await screen.run(view);
      await openIt(screen);
      await write(screen, `typed before ${way}`);
      await close();
      await screen.rest(50);
      assert.equal(await screen.run(there), false, way);
      await screen.run(() => { orbit.clear(); });
      await screen.run(view);
      await openIt(screen);
      assert.deepEqual([await screen.run(title), await screen.run(news)], [`typed before ${way}`, "这是上次没有保存的内容。放弃这些内容"], way);
      await screen.click(await screen.at(".orbit-dialog-news .orbit-button"));
      await screen.rest(30);
      assert.equal(await screen.run(title), "把旧的任务页迁移到新的存储格式");
      await screen.key("Escape");
    }
  } },
  { name: "what was typed in a window that closes is there in the next one", async run({ screen, popout }) {
    const other = await popout();
    await screen.run(() => { const view = (window as unknown as { other: Window }).other.document; orbit.stand("gone", (ground, life) => orbit.createElement(orbit.UnfoldingAction, { icon: "pencil", label: ["编辑", "Edit"], words: "shown", onPress: () => { orbit.taskDialog(ground, life, "task:T-1", async () => {}); } }), "padding:20px", view); });
    await openOther(other);
    await write(other, "typed before the window closed");
    await screen.run(() => { (window as unknown as { other: Window }).other.close(); });
    await screen.rest(300);
    assert.equal(await screen.run(() => orbit.kept.has("draft:task:T-1")), true);
    await screen.run(view);
    await openIt(screen);
    assert.equal(await screen.run(title), "typed before the window closed");
    await screen.click(await screen.at(".orbit-dialog-news .orbit-button"));
    await screen.key("Escape");
  } },
  { name: "a dialog closed in the middle of a write: stored leaves nothing behind, refused brings the words back", async run({ screen }) {
    await screen.run(view);
    await openIt(screen);
    await write(screen, "Closed while writing");
    await screen.key("Meta+Enter");
    await screen.key("Escape");
    assert.deepEqual([await screen.run(there), await screen.run(() => writes.sent.length)], [false, 1]);
    await screen.run(() => { writes.fail!(new Error("offline")); });
    await screen.rest(50);
    assert.equal(await screen.run(() => document.querySelector(".orbit-toast-text")?.textContent), "没有保存成功：offline。输入的内容还留着。");
    await screen.click(await screen.at(".orbit-toast .orbit-button"));
    await screen.rest(60);
    assert.equal(await screen.run(title), "Closed while writing");
    await screen.key("Meta+Enter");
    await screen.run(() => { writes.finish!(); });
    await screen.rest(50);
    assert.deepEqual([await screen.run(there), await screen.run(() => orbit.kept.has("draft:task:T-1")), await screen.run(() => orbit.errors.splice(0))], [false, false, ["offline"]]);
  } },
  { name: "a dialog opened again while its write still runs is the same matter: one write, and no false news", async run({ screen }) {
    await screen.run(view);
    await openIt(screen);
    await write(screen, "Slow");
    await screen.key("Meta+Enter");
    await screen.key("Escape");
    await openIt(screen);
    assert.deepEqual([await screen.run(title), await screen.run(news)], ["Slow", "正在保存…"]);
    await screen.key("Meta+Enter");
    await screen.run(() => { writes.finish!(); });
    await screen.rest(50);
    assert.deepEqual([await screen.run(() => writes.sent.length), await screen.run(news), await screen.run(title), await screen.run(() => orbit.kept.has("draft:task:T-1"))], [1, null, "Slow", false]);
    await screen.key("Escape");
    await screen.rest(50);
    assert.equal(await screen.run(() => document.querySelector(".orbit-layer")), null, "nothing was lost, so nothing is said");
  } },
  { name: "what somebody else writes meanwhile is seen in untouched fields; where both have written, the member decides for each before anything is stored", async run({ screen }) {
    await screen.run(() => {
      const task = orbit.state({ title: "Old", owner: "Lin", note: "" });
      Object.assign(window, { task, written: [] });
      orbit.stand("view", (ground, life) => orbit.createElement(orbit.UnfoldingAction, { icon: "pencil", label: ["编辑", "Edit"], words: "shown", onPress: () => {
        orbit.openDialog(ground, life, { key: "task:T-2", title: ["编辑", "Edit"], start: task, save: { label: ["保存", "Save"], run: async (_, changes) => { (window as unknown as { written: unknown[] }).written.push(changes); } },
          draw: form => (["title", "owner", "note"] as const).map(name => orbit.createElement(orbit.TextField, { key: name, label: [name, name], value: form.fields[name] })) });
      } }), "padding:20px");
    });
    await openIt(screen);
    const other = async (title: string, owner: string, note: string) => { await screen.run((title: string, owner: string, note: string) => { (window as unknown as { task: { value: unknown } }).task.value = { title, owner, note }; }, title, owner, note); await screen.rest(30); };
    const fields = () => screen.run(() => [...document.querySelectorAll<HTMLInputElement>(".orbit-dialog input")].map(input => input.value));
    const lines = () => screen.run(() => [...document.querySelectorAll(".orbit-dialog-news")].map(line => line.textContent));
    const written = () => screen.run(() => (window as unknown as { written: unknown[] }).written);
    await write(screen, "Mine");
    await screen.key("Tab");
    await screen.type("Me");
    await other("Old", "Lin", "By Ada");
    assert.deepEqual([await fields(), await lines()], [["Mine", "Me", "By Ada"], []]);
    await other("Theirs", "Ada", "By Ada");
    const both = (name: string, text: string) => `别人也改了“${name}”，现在是：${text}用我的用对方的`;
    assert.deepEqual([await fields(), await lines()], [["Mine", "Me", "By Ada"], [both("title", "Theirs"), both("owner", "Ada")]]);
    await screen.key("Meta+Enter");
    await screen.rest(30);
    assert.deepEqual([await written(), (await lines())[0], await screen.run(there)], [[], "先选好用哪一份，再保存。", true]);
    await screen.click(await screen.at(".orbit-dialog-choice .orbit-button", 0));
    await screen.rest(30);
    assert.deepEqual(await lines(), ["先选好用哪一份，再保存。", both("owner", "Ada")]);
    await screen.click(await screen.at(".orbit-dialog-choice .orbit-button", 1));
    await screen.rest(30);
    assert.deepEqual([await fields(), await lines()], [["Mine", "Ada", "By Ada"], []]);
    await screen.key("Meta+Enter");
    await screen.rest(50);
    assert.deepEqual([await written(), await screen.run(there)], [[{ title: "Mine" }], false], "only what the member typed is written");
  } },
  { name: "words typed during a write stay, and the dialog says that they are not saved yet", async run({ screen }) {
    await screen.run(view);
    await openIt(screen);
    await write(screen, "First");
    await screen.click(await screen.at(".orbit-dialog-foot [data-tone=main]"));
    await write(screen, "Second");
    await screen.run(() => { writes.finish!(); });
    await screen.rest(50);
    assert.deepEqual([await screen.run(there), await screen.run(title), await screen.run(news), await screen.run(() => writes.sent.map(one => one.title))], [true, "Second", "已保存；之后输入的内容还没有保存。", ["First"]]);
    await screen.key("Escape");
  } },
  { name: "the same matter is never open twice, and a mistake in a field is told instead of written", async run({ screen }) {
    await screen.run(view);
    await openIt(screen);
    await screen.run(() => { document.querySelector<HTMLElement>("#view .orbit-unfolding-action")!.click(); });
    assert.equal(await screen.run(() => document.querySelectorAll(".orbit-dialog").length), 1);
    await write(screen, " ");
    await screen.key("Meta+Enter");
    await screen.rest(30);
    assert.deepEqual([await screen.run(news), await screen.run(() => writes.sent.length), await screen.run(() => document.querySelector(".orbit-text-field-problem")!.textContent)], ["请先写标题", 0, "标题不能为空"]);
    await screen.key("Escape");
  } },
  { name: "a dialog is moved and stretched by pointer and by keys, Escape takes a drag back, and it comes back where it was", async run({ screen }) {
    await screen.run(view);
    await openIt(screen);
    const start = await screen.run(frame), head = { x: start[0] + 120, y: start[1] + 8 };
    await screen.drag(head, { x: head.x + 90, y: head.y + 60 });
    assert.deepEqual((await screen.run(frame)).map((value, index) => value - start[index]!), [90, 60, 0, 0]);
    await screen.drag({ x: head.x + 90, y: head.y + 60 }, { x: head.x - 100, y: head.y }, { drop: false });
    await screen.key("Escape");
    await screen.mouse("mouseReleased", { x: head.x - 100, y: head.y });
    assert.deepEqual([(await screen.run(frame))[0] - start[0], await screen.run(there)], [90, true], "Escape belongs to the drag, not to the dialog");
    const corner = await screen.at('[data-edge="se"]');
    await screen.drag(corner, { x: corner.x + 70, y: corner.y + 40 });
    const wide = await screen.run(frame);
    assert.deepEqual([wide[0] - start[0], wide[2] - start[2], wide[3] - start[3]], [90, 70, 40]);
    await screen.run(() => document.querySelector<HTMLElement>(".orbit-dialog-head .orbit-unfolding-action")!.focus());
    await screen.key("ArrowLeft"); await screen.key("Shift+ArrowDown");
    const keyed = await screen.run(frame);
    assert.deepEqual([keyed[0] - wide[0], keyed[3] - wide[3]], [-16, 16]);
    await screen.key("Escape");
    await openIt(screen);
    assert.deepEqual(await screen.run(frame), keyed);
    await screen.size(700, 420);
    await screen.rest(50);
    const small = await screen.run(frame);
    assert.ok(small[0] >= 0 && small[1] >= 0 && small[0] + small[2] <= 700 && small[1] + small[3] <= 420, JSON.stringify(small));
    await screen.key("Escape");
  } },
  { name: "the sign with four arrows moves the dialog when it is dragged, the arrow keys move it too, and a press alone explains the keys", async run({ screen }) {
    await screen.run(view);
    await openIt(screen);
    const start = await screen.run(frame), sign = await screen.at(SIGN), moved = async () => (await screen.run(frame)).map((value, index) => value - start[index]!);
    await screen.drag(sign, { x: sign.x - 90, y: sign.y + 60 });
    assert.deepEqual([await moved(), await screen.run(keysTold)], [[-90, 60, 0, 0], 0]);
    await screen.drag(await screen.at(SIGN), { x: sign.x, y: sign.y }, { drop: false });
    await screen.key("Escape");
    await screen.mouse("mouseReleased", sign);
    assert.deepEqual([await moved(), await screen.run(there)], [[-90, 60, 0, 0], true], "Escape takes back only the drag");
    for (const told of [1, 0]) { await screen.click(await screen.at(SIGN)); await screen.rest(60); assert.deepEqual([await screen.run(keysTold), await moved()], [told, [-90, 60, 0, 0]]); }
    await screen.run((sign: string) => { document.querySelector<HTMLElement>(sign)!.focus(); }, SIGN);
    await screen.key("ArrowRight"); await screen.key("Shift+ArrowDown");
    assert.deepEqual(await moved(), [-74, 60, 0, 16]);
    await screen.key("Enter");
    assert.equal(await screen.run(keysTold), 1);
    await screen.key("Escape"); await screen.key("Escape");
    assert.equal(await screen.run(there), false);
  } },
  { name: "a finger takes the dialog by its head, and no sign for keys stands where there are only fingers", async run({ screen }) {
    await screen.size(1100, 800, true);
    await screen.run(view);
    await screen.run(() => { document.querySelector<HTMLElement>("#view .orbit-unfolding-action")!.click(); });
    await screen.rest(80);
    const pull = async (from: { x: number; y: number }) => {
      const before = await screen.run(frame);
      await screen.touch("touchStart", from);
      for (let step = 1; step <= 5; step += 1) await screen.touch("touchMove", { x: from.x - 8 * step, y: from.y + 6 * step });
      await screen.touch("touchEnd");
      await screen.rest(60);
      return (await screen.run(frame)).map((value, index) => value - before[index]!);
    };
    const [left, top] = await screen.run(frame);
    assert.deepEqual(await pull({ x: left + 160, y: top + 20 }), [-40, 30, 0, 0]);
    assert.equal(await screen.run((sign: string) => document.querySelector(sign)?.getClientRects().length ?? 0, SIGN), 0);
    await screen.key("Escape");
  } },
  { name: "a text selected with the pointer beyond the edge does not close the dialog, a press on the cover does", async run({ screen }) {
    await screen.run(view);
    await openIt(screen);
    await screen.drag(await screen.at(".orbit-dialog input"), await beside(screen));
    assert.equal(await screen.run(there), true);
    await screen.click(await beside(screen));
    assert.equal(await screen.run(there), false);
  } },
  { name: "a narrow dialog title uses the room up to the first tool before breaking", async run({ screen }) {
    for (const touch of [false, true]) {
      await screen.size(390, 844, touch);
      await screen.run(() => {
        orbit.clear();
        orbit.speak("zh");
        orbit.wear("orbit-dark", "16");
        orbit.stand("approval", () => null);
        orbit.openDialog(orbit.grounds.get("approval")!, orbit.lives.get("approval")!, {
          key: "tool:approval", title: ["AlphainO 想做 3 项修改", "AlphainO wants to make 3 changes"], start: {},
          tools: () => [{ id: "guide", icon: "circle-help", label: ["怎么用", "How this works"], onPress() {} }],
          draw: () => orbit.sentence(["核对修改", "Review changes"], {}),
        });
      });
      await screen.rest(80);
      if (!touch) await screen.move(await screen.at(".orbit-dialog-title"));
      const head = await screen.run(() => {
        const words = document.querySelector(".orbit-dialog-words")!;
        const range = document.createRange();
        range.selectNodeContents(words);
        const tools = [...document.querySelectorAll(".orbit-dialog-head button")].filter(el => getComputedStyle(el).visibility !== "hidden").map(el => el.getBoundingClientRect());
        return { lines: new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size, title: words.getBoundingClientRect().right, tools: tools.map(rect => [rect.left, rect.right]) };
      });
      assert.equal(head.lines, 1, JSON.stringify({ touch, head }));
      assert.ok(head.tools.length >= 2 && head.title <= head.tools[0]![0]! + 1, JSON.stringify(head));
    }
  } },
  { name: "tools, move and close share one height and one step, including the phone close sign", async run({ screen }) {
    for (const [width, size] of [[1100, 16], [700, 20], [390, 16]] as const) {
      const phone = width === 390;
      await screen.size(width, 800, phone);
      await screen.run((size: number, phone: boolean) => {
        orbit.clear();
        orbit.wear(phone ? "orbit-dark" : "orbit-light", String(size));
        orbit.stand("aligned", () => null);
        orbit.openDialog(orbit.grounds.get("aligned")!, orbit.lives.get("aligned")!, {
          key: "proof-aligned", title: ["评论", "Comments"], start: {},
          tools: () => [{ id: "actions", icon: phone ? "circle-help" : "ellipsis", label: ["更多", "More"], onPress: () => {} }],
          draw: () => orbit.createElement("p", {}, "核对图版上的采样日期。"),
        });
      }, size, phone);
      await screen.rest(120);
      if (!phone) { await screen.mouse("mouseMoved", await screen.at(".orbit-dialog-title")); await screen.rest(170); }
      const signs = await screen.run(() => [...document.querySelectorAll(".orbit-dialog-head button:not([data-words=folded])")].map(button => {
        const icon = button.querySelector(".orbit-icon")!.getBoundingClientRect();
        return { x: icon.left + icon.width / 2, y: icon.top + icon.height / 2, height: button.getBoundingClientRect().height };
      }));
      const step = phone ? 44 : size * 2;
      assert.equal(signs.length, phone ? 2 : 3);
      assert.ok(signs.every(({ x, y, height }, i) => Math.abs(height - step) < 1 && Math.abs(y - signs[0]!.y) < 1 && Math.abs(x - signs[0]!.x - step * i) < 1), JSON.stringify({ width, size, signs }));
    }
  } },
  { name: "one or two phone tools stand beside a plain title, not a field or a third tool", async run({ screen }) {
    for (const [count, field, width, height] of [[1, false, 390, 844], [2, false, 390, 844], [3, false, 390, 844], [1, true, 390, 844], [2, false, 280, 760], [2, false, 390, 285]] as const) {
      await screen.size(width, height, true);
      await screen.run((count: number, field: boolean, size: string) => {
        orbit.clear();
        orbit.wear("orbit-dark", size);
        orbit.stand("tools", () => null);
        orbit.openDialog(orbit.grounds.get("tools")!, orbit.lives.get("tools")!, {
          key: "proof-tools", title: [count === 2 ? "核对平原候鸟调查的全部野外记录，附每个观测点的潮汐变化和未确认记录" : "插入文献引用", "Insert citation"], start: {},
          ...field && { heading: () => orbit.createElement("input", { value: "核对参考文献" }) },
          tools: () => ["circle-help", "search", "ellipsis"].slice(0, count).map(id => ({ id, icon: id, label: [id, id] as const, onPress: () => {} })),
          draw: () => orbit.createElement("p", {}, "从文献列表中选择一条引用。"),
        });
      }, count, field, height === 844 ? "16" : "20");
      await screen.rest(100);
      const head = await screen.run(() => {
        const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const title = box(".orbit-dialog-title"), close = box(".orbit-dialog-controls > button"), tool = box(".orbit-dialog-tools button");
        return { inline: tool.top < title.bottom && (tool.right <= close.left || Boolean(document.querySelector(".orbit-dialog[data-short]")) && tool.top >= close.bottom) && tool.left >= title.right, below: tool.top >= title.bottom, visible: document.querySelectorAll('.orbit-dialog-tools button[data-words="row"]').length };
      });
      assert.equal(head.visible, count, JSON.stringify({ count, field, width, height, head }));
      assert.ok(field || count >= 3 ? head.below : head.inline, JSON.stringify({ count, field, width, height, head }));
    }
  } },
  { name: "Close stands beside the first line of a long title and ends where the content ends", async run({ screen }) {
    for (const [width, height, touch] of [[1000, 800, false], [360, 760, true]] as const) {
      await screen.size(width, height, touch);
      await screen.run(() => {
        orbit.clear();
        orbit.stand("long", (ground, life) => orbit.createElement(orbit.UnfoldingAction, { icon: "pencil", label: ["编辑", "Edit"], words: "shown", onPress: () => {
          orbit.openDialog(ground, life, { key: "proof-long-title", title: ["江口滩涂鸻鹬类越冬调查：十二月大潮前后的分布与换羽进度，附三处观测点的潮位和人数", "Wintering waders on the estuary flats: numbers and moult before and after the spring tides of December"], start: {}, width: "medium", draw: () => orbit.createElement("p", { class: "orbit", id: "long-text", style: { margin: 0 } }, "36") });
        } }), "padding:20px");
      });
      await screen.click(await screen.at("#long .orbit-unfolding-action"));
      await screen.rest(120);
      const seen = await screen.run(() => {
        const range = document.createRange(), close = document.querySelector<HTMLElement>(".orbit-dialog-controls > .orbit-unfolding-action:last-child")!, middle = ({ top, bottom }: DOMRect) => (top + bottom) / 2;
        range.selectNodeContents(document.querySelector(".orbit-dialog-title > .orbit-dialog-words")!);
        const lines = range.getClientRects(), shown = close.querySelector("svg")!.getBoundingClientRect();
        return { lines: lines.length, lower: middle(close.getBoundingClientRect()) - middle(lines[0]!), beyond: shown.right - document.querySelector("#long-text")!.getBoundingClientRect().right };
      });
      assert.ok(seen.lines > 1 && Math.abs(seen.lower) <= 1 && Math.abs(seen.beyond) <= 1, `${width}: ${JSON.stringify(seen)}`);
    }
  } },
  { name: "a view that ends in the middle of everything leaves nothing: dialog, hint, drag and write", async run({ screen }) {
    await screen.run(view);
    await openIt(screen);
    await write(screen, "Half");
    await screen.key("Meta+Enter");
    const head = await screen.run(() => { const at = document.querySelector(".orbit-dialog-title")!.getBoundingClientRect(); return { x: at.left + 10, y: at.top + 10 }; });
    await screen.drag(head, { x: head.x + 40, y: head.y + 40 }, { drop: false });
    assert.deepEqual(await screen.run(() => [orbit.clear(), orbit.waiting.size]), [[], 0]);
    await screen.mouse("mouseReleased", { x: head.x + 40, y: head.y + 40 });
    await screen.run(() => { writes.finish!(); });
    await screen.rest(30);
    assert.deepEqual(await screen.run(() => [document.querySelectorAll(".orbit").length, orbit.kept.has("draft:task:T-1")]), [0, false]);
  } },
  { name: "at large type and above a keyboard an error leaves Save and every field in reach, and is seen itself", async run({ screen }) {
    for (const [width, height] of [[390, 300], [900, 320]] as const) {
      await screen.size(width, height, width < 600);
      await screen.run(() => { document.body.style.setProperty("--font-text-size", "24px"); });
      await screen.run(view);
      await openIt(screen);
      assert.equal(await screen.run(() => getComputedStyle(document.querySelector(".orbit-dialog-text")!).fontSize), width < 600 ? "22.5px" : "21px");
      await write(screen, "Mine");
      await screen.run(() => { document.querySelector(".orbit-dialog-inside")!.scrollTop = 9999; document.querySelector<HTMLElement>(".orbit-dialog-foot [data-tone=main]")!.click(); });
      await screen.run(() => { writes.fail!(new Error("the connection to the shared folder was lost while the task was written")); });
      await screen.rest(60);
      const seen = (selector: string, index = 0) => screen.run((selector: string, index: number) => {
        const element = document.querySelectorAll(selector)[index]!, { left, top, right, bottom, width, height } = element.getBoundingClientRect(), hit = document.elementFromPoint(left + width / 2, top + Math.min(height, innerHeight) / 2);
        return { inside: left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight, hit: element.contains(hit) };
      }, selector, index);
      const size = `${width} by ${height}`;
      assert.deepEqual(await seen(".orbit-dialog-foot [data-tone=main]"), { inside: true, hit: true }, size);
      assert.equal(await screen.run(() => { const line = document.querySelector(".orbit-dialog-news[data-tone=danger]")!.getBoundingClientRect(), view = document.querySelector(".orbit-dialog-inside")!.getBoundingClientRect(); return line.bottom > view.top + 20 && line.top < view.bottom - 20; }), true, `the error is seen, ${size}`);
      for (const index of [0, 1, 2]) {
        await screen.at(".orbit-dialog input", index);
        assert.deepEqual(await seen(".orbit-dialog input", index), { inside: true, hit: true }, `field ${index}, ${size}`);
      }
      assert.deepEqual(await seen(".orbit-dialog-foot [data-tone=main]"), { inside: true, hit: true }, `Save after scrolling, ${size}`);
      await screen.key("Escape");
      await screen.run(() => { orbit.clear(); orbit.kept.clear(); orbit.errors.splice(0); });
    }
  } },
  ...[0, 1, 2, 3].map((part): Proof => ({ name: `a theme that hides and moves bare elements takes nothing away from any example, open dialogs included, part ${part + 1} of 4`, async run({ screen }) {
    const count = await screen.run(() => orbit.stock.flatMap(({ examples }) => examples).length);
    for (let index = part; index < count; index += 4) {
      const pressed = await screen.run((index: number) => {
        const example = orbit.stock.flatMap(({ examples }) => examples)[index]!;
        orbit.stand("one", (ground, life) => example.draw(ground, life), "width:700px;height:300px");
        if (example.press) document.querySelector<HTMLElement>("#one button")!.click();
        return Boolean(example.press);
      }, index);
      await screen.rest(pressed ? 150 : 60);
      const [before, after] = await screen.run(() => {
        const parts = () => [...document.querySelectorAll(".orbit:not(svg, svg *)")].flatMap(root => [root, ...root.children]).map(element => { const { left, top, width, height } = element.getBoundingClientRect(); return [element.tagName, element.getAttribute("class"), left, top, width, height].join(" "); });
        const before = parts(), theme = document.createElement("style");
        theme.textContent = "span, div:not(.bench, .orbit-proof-stage), p, h2, header, footer, section, blockquote, i, label, input, button { display: none; margin: 9px; position: relative; top: 5px }";
        document.head.append(theme);
        const after = parts();
        theme.remove();
        return [before, after];
      });
      assert.deepEqual(after, before, `example ${index}`);
      await screen.run(() => { orbit.clear(); orbit.kept.clear(); });
    }
  } })),
  { name: "a long thread inside a mounted root shares the dialog scroll and keeps Reply in reach at each size", async run({ screen }) {
    const check = async (label: string) => {
      const state = await screen.run(async () => {
        const stream = document.querySelector<HTMLElement>(".orbit-thread-stream")!;
        const foot = document.querySelector<HTMLElement>(".orbit-thread-foot")!;
        const places: HTMLElement[] = [];
        for (let p: HTMLElement | null = stream; p; p = p.parentElement) {
          if (["auto", "scroll"].includes(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 2) places.push(p);
        }
        const page = places[0]!;
        const pinned = () => {
          const box = page.getBoundingClientRect(), reply = foot.getBoundingClientRect();
          return reply.bottom <= box.bottom + 1 && reply.top >= box.top && foot.contains(document.elementFromPoint(reply.left + 5, reply.top + 5));
        };
        const opened = pinned();
        const head = document.querySelector<HTMLElement>(".orbit-thread-head")!;
        const covered = getComputedStyle(head).position === "static"
          ? Boolean(head.closest(".orbit-dialog[data-short]"))
          : Math.abs(head.getBoundingClientRect().top - page.getBoundingClientRect().top) <= 1;
        const linked = stream.querySelector<HTMLElement>('[data-entry="c8"]')!;
        linked.focus({ preventScroll: true });
        const control = linked.querySelector("button")!;
        const rect = control.getBoundingClientRect();
        const box = (selector: string) => linked.querySelector(selector)!.getBoundingClientRect();
        const by = box(".orbit-thread-who"), when = box(".orbit-thread-time"), body = box(".orbit-thread-entry-body");
        const together = by.height <= 24 && by.right <= when.left && when.bottom <= body.top && body.top - by.bottom <= 8;
        const ring = !linked.matches(":focus-visible") || (getComputedStyle(linked).outlineOffset === "4px" &&
          getComputedStyle(linked, "::before").boxShadow === "none");
        const clear = control.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
          && linked.getBoundingClientRect().bottom <= foot.getBoundingClientRect().top + 1;
        page.scrollTop = 0;
        await new Promise(requestAnimationFrame);
        const actions = document.querySelector<HTMLElement>(".orbit-dialog .orbit-action-row")!.getBoundingClientRect();
        return {
          ownScroll: places.includes(stream), count: places.length, opened, covered, together, ring, clear, pinned: pinned(),
          edge: Math.round(linked.querySelector(".orbit-thread-entry-body")!.getBoundingClientRect().left - document.querySelector(".orbit-thread-composer")!.getBoundingClientRect().left),
          line: linked.querySelector(".orbit-thread-entry-head")!.getBoundingClientRect().height <= 44,
          actions: actions.top >= page.getBoundingClientRect().top - 1 && actions.bottom <= page.getBoundingClientRect().bottom + 1,
        };
      });
      assert.deepEqual(state, { ownScroll: false, count: 1, opened: true, covered: true, together: true, ring: true, clear: true, pinned: true, edge: 0, line: true, actions: true }, label);
    };
    for (const [width, height, touch] of [[1100, 800, false], [360, 760, true], [360, 420, true]] as const) {
      await screen.size(width, height, touch);
      await screen.run(() => {
        orbit.stand("thread-dlg", (ground, life) => orbit.createElement(orbit.UnfoldingAction, {
          icon: "message-square", label: ["评论", "Comments"], words: "shown",
          onPress: () => {
            const entries = Array.from({ length: 16 }, (_, i) => ({
              id: `c${i}`,
              author: { kind: i % 2 === 0 ? "me" as const : "person" as const, name: i === 8 ? "AlphainO 长江口海岸候鸟手册校对助手 Alexander Hoffmann-Lindqvist".repeat(2) : i % 2 === 0 ? "我" : "林澈" },
              at: new Date(Date.UTC(2026, 9, 10, 9, i)).toISOString(),
              actions: [{ id: "edit", label: ["编辑", "Edit"] as const, icon: "pencil", onPress() {} }],
              body: {
                key: `c${i}`,
                draw: (el: HTMLElement) => { el.textContent = i === 8 ? "Linked comment" : `Reply ${i + 1}: This is a multi-line comment checking that long threads scroll with their surroundings while Reply stays in view.`; },
              },
            }));
            orbit.openDialog(ground, life, {
              key: "proof-thread-root",
              title: ["讨论", "Discussion"],
              start: {},
              width: "medium",
              draw: () => orbit.createElement("div", { class: "orbit orbit-root" },
                orbit.createElement(orbit.ActionRow, {
                  label: ["操作", "Actions"],
                  end: orbit.createElement(orbit.Button, { icon: "check", label: ["解决", "Resolve"], onPress: () => {} }),
                }, orbit.createElement(orbit.Button, { icon: "arrow-left", label: ["全部讨论", "All threads"], onPress: () => {} })),
                orbit.createElement(orbit.Thread, {
                  label: ["讨论", "Discussion"],
                  entries, at: "c8", says: orbit.sentence(["16 条评论", "16 comments"], {}),
                  composer: {
                    key: "reply",
                    mount: (el: HTMLElement, own: { own(end: () => void): void }) => {
                      const area = el.ownerDocument.createElement("textarea");
                      area.className = "orbit";
                      area.rows = 2;
                      el.append(area);
                      own.own(() => el.replaceChildren());
                    },
                  },
                }),
              ),
            });
          },
        }), "padding:20px");
      });
      await screen.click(await screen.at("#thread-dlg .orbit-unfolding-action"));
      await screen.rest(120);
      await check(`${width}x${height}`);
      if (touch) {
        const composerAt = await screen.at(".orbit-thread-foot textarea");
        await screen.touch("touchStart", composerAt);
        await screen.touch("touchEnd");
        await screen.rest(40);
        assert.equal(await screen.run(() => document.activeElement?.tagName), "TEXTAREA", `${width}x${height}: finger tap reaches pinned composer`);
      } else {
        await screen.run(() => { document.querySelector<HTMLElement>(".orbit-thread-stream [data-entry]")!.focus(); });
        await screen.key("ArrowDown");
        await screen.rest(40);
        assert.equal(await screen.run(() => {
          const entry = document.activeElement!;
          return entry.matches("[data-entry]:focus-visible") && getComputedStyle(entry).outlineOffset === "4px" &&
            getComputedStyle(entry).outlineStyle !== "none" && getComputedStyle(entry, "::before").boxShadow === "none";
        }), true, "keyboard navigation shows one ring outside the comment");
        await screen.key("r");
        await screen.rest(40);
        assert.equal(await screen.run(() => document.activeElement?.tagName), "TEXTAREA", `${width}x${height}: keyboard r reaches pinned composer`);
      }
      await screen.key("Escape");
      await screen.rest(50);
      await screen.run(() => { orbit.clear(); orbit.kept.clear(); });
    }
    await screen.size(360, 780, true);
    for (const count of [2, 200] as const) {
      await screen.run((n: number) => {
        orbit.stand("disc-thread", (ground, life) => orbit.createElement(orbit.UnfoldingAction, {
          icon: "message-square", label: ["任务", "Task"], words: "shown",
          onPress: () => {
            const entries = Array.from({ length: n }, (_, i) => ({
              id: `t${i}`,
              author: { kind: "person" as const, name: "林澈" },
              at: new Date(Date.UTC(2026, 9, 10, 9, i % 60)).toISOString(),
              body: { key: `t${i}`, draw: (el: HTMLElement) => { el.textContent = `Task comment ${i + 1}`; } },
            }));
            orbit.openDialog(ground, life, {
              key: `proof-disc-thread-${n}`,
              title: ["任务详情", "Task detail"],
              start: {},
              width: "medium",
              draw: () => orbit.createElement(orbit.Disclosure, { label: ["讨论", "Discussion"], place: "proof:talk", folds: [{ id: "talk", waits: true, says: ["讨论", "Discussion"], draw: () =>
                orbit.createElement("div", { class: "orbit orbit-native" },
                  orbit.createElement("div", { class: "orbit orbit-root" },
                    orbit.createElement(orbit.Thread, {
                      label: ["讨论", "Discussion"],
                      entries,
                      composer: {
                        key: "reply",
                        mount: (el: HTMLElement, own: { own(end: () => void): void }) => {
                          const area = el.ownerDocument.createElement("textarea");
                          area.className = "orbit";
                          area.rows = 2;
                          el.append(area);
                          own.own(() => el.replaceChildren());
                        },
                      },
                    }),
                  ),
                ) }] }),
            });
          },
        }), "padding:20px");
      }, count);
      await screen.click(await screen.at("#disc-thread .orbit-unfolding-action"));
      await screen.rest(120);
      const info = await screen.run(() => {
        const thread = document.querySelector<HTMLElement>(".orbit-dialog .orbit-thread")!;
        const stream = thread.querySelector<HTMLElement>(".orbit-thread-stream")!;
        const foot = thread.querySelector<HTMLElement>(".orbit-thread-foot")!;
        const tr = thread.getBoundingClientRect(), fr = foot.getBoundingClientRect();
        return {
          threadH: Math.round(tr.height),
          streamScrollable: stream.scrollHeight > stream.clientHeight + 4,
          drawn: stream.querySelectorAll("[data-entry]").length,
          footPinned: fr.bottom <= thread.closest(".orbit-dialog")!.getBoundingClientRect().bottom + 2 && fr.top >= tr.top,
        };
      });
      if (count === 2) {
        assert.equal(info.streamScrollable, false, `short thread in Disclosure should not scroll: ${JSON.stringify(info)}`);
        assert.ok(info.threadH < 360, `short thread should shrink-wrap: ${JSON.stringify(info)}`);
      } else {
        assert.equal(info.streamScrollable, false, `long thread in Disclosure must not scroll separately: ${JSON.stringify(info)}`);
        assert.ok(info.threadH > 780, `long thread shares dialog scroll: ${JSON.stringify(info)}`);
        assert.ok(info.drawn < 40, `200-entry thread in Disclosure must virtualize: ${JSON.stringify(info)}`);
        assert.equal(info.footPinned, true, `composer pinned in the dialog: ${JSON.stringify(info)}`);
      }
      await screen.key("Escape");
      await screen.rest(50);
      await screen.run(() => { orbit.clear(); orbit.kept.clear(); });
    }
    await screen.size(1100, 800, false);
  } },
  { name: "on a narrow touch screen a dialog title stays on one line by folding the move control to its sign", async run({ screen }) {
    await screen.size(360, 740, true);
    await screen.rest(60);
    await screen.run(() => {
      orbit.clear();
      orbit.speak("zh");
      orbit.wear("default-light", "16");
      (orbit.host.hands as unknown as { value: { form: string; keyboard: string } }).value = { form: "computer", keyboard: "keys" };
      orbit.stand("narrow-dialog", () => null, "width:320px");
      orbit.openDialog(orbit.grounds.get("narrow-dialog")!, orbit.lives.get("narrow-dialog")!, { key: "proof:join", title: ["合并笔记", "Join notes"], start: {}, draw: () => [] });
    });
    await screen.rest(80);
    const look = await screen.run(() => {
      const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!;
      const title = dialog.querySelector<HTMLElement>(".orbit-dialog-title")!, range = document.createRange();
      range.selectNodeContents(title);
      const move = dialog.querySelector<HTMLElement>(".orbit-dialog-move .orbit-unfolding-action")!;
      return { lines: new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size, titleWidth: Math.round(title.getBoundingClientRect().width), moveWords: move.getAttribute("data-words"), controls: Math.round(dialog.querySelector<HTMLElement>(".orbit-dialog-controls")!.getBoundingClientRect().width) };
    });
    assert.deepEqual([look.lines, look.moveWords], [1, "icon"], JSON.stringify(look));
    await screen.key("Escape");
  } },
  { name: "at 360 px with a mouse, the folded words in a dialog head add no sideways overflow at rest or under the pointer", async run({ screen }) {
    await screen.size(360, 740, false);
    await screen.rest(60);
    await screen.run(() => {
      orbit.clear();
      orbit.speak("en");
      (orbit.host.hands as unknown as { value: { form: string; keyboard: string } }).value = { form: "computer", keyboard: "keys" };
      orbit.stand("narrow-words", () => null, "width:320px");
      orbit.openDialog(orbit.grounds.get("narrow-words")!, orbit.lives.get("narrow-words")!, { key: "proof:words", title: ["Join notes", "Join notes"], start: {}, draw: () => [] });
    });
    await screen.rest(120);
    const look = () => screen.run(() => {
      const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!, inside = dialog.querySelector<HTMLElement>(".orbit-dialog-inside")!, head = dialog.querySelector<HTMLElement>(".orbit-dialog-head")!;
      const box = dialog.getBoundingClientRect();
      const words = [...dialog.querySelectorAll<HTMLElement>(".orbit-dialog-head .orbit-unfolding-action-words")].map(one => {
        const { left, right } = one.getBoundingClientRect();
        return { text: one.textContent, out: Math.round(Math.max(0, box.left - left, right - box.right)) };
      });
      return { inside: inside.scrollWidth - inside.clientWidth, head: head.scrollWidth - head.clientWidth, words };
    });
    const seen: Awaited<ReturnType<typeof look>>[] = [await look()];
    const buttons = await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog-head .orbit-unfolding-action")].map(one => {
      const { left, top, width, height } = one.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    }));
    for (const at of buttons) { await screen.move(at); await screen.rest(360); seen.push(await look()); }
    assert.deepEqual(seen.filter(one => one.inside > 1 || one.head > 1 || one.words.some(word => word.out > 1)), [], JSON.stringify(seen));
    await screen.key("Escape");
  } },
  { name: "an open dialog that comes along into another window takes the room of that one", async run({ screen, popout }) {
    await screen.run(view);
    await openIt(screen);
    await write(screen, "Mine");
    const other = await popout();
    await screen.run(() => { const target = (window as unknown as { other: Window }).other.document; orbit.stage(target).append(document.querySelector("#view")!); });
    await other.rest(150);
    assert.deepEqual([await screen.run(there), await other.run(there), await other.run(title)], [false, true, "Mine"]);
    await other.size(500, 400);
    await other.rest(100);
    const moved = await other.run(frame);
    assert.ok(moved[0] === 8 && moved[2] === 484 && moved[1] >= 8 && moved[1] + moved[3] <= 392, `popout 500x400: ${JSON.stringify(moved)}`);
    await other.key("Escape");
    await other.rest(50);
  } },
  { name: "when the window changes size, an unmoved dialog stays in the middle and a moved one stays whole inside", async run({ screen }) {
    await screen.size(1100, 800);
    await screen.run(view);
    await openIt(screen);
    const centerDelta = (box: readonly [number, number, number, number], width: number) => Math.abs(box[0] + box[2] / 2 - width / 2);
    const inside = (box: readonly [number, number, number, number], width: number, height: number) =>
      box[0] >= 8 && box[1] >= 8 && box[0] + box[2] <= width - 8 && box[1] + box[3] <= height - 8;
    const at1100 = await screen.run(frame);
    assert.ok(centerDelta(at1100, 1100) <= 2, `1100: ${JSON.stringify(at1100)}`);
    await screen.size(1440, 900);
    await screen.rest(60);
    const at1440 = await screen.run(frame);
    assert.ok(centerDelta(at1440, 1440) <= 2 && inside(at1440, 1440, 900), `1440: ${JSON.stringify(at1440)}`);
    await screen.size(760, 500);
    await screen.rest(60);
    const at760 = await screen.run(frame);
    assert.ok(centerDelta(at760, 760) <= 2 && inside(at760, 760, 500), `760: ${JSON.stringify(at760)}`);
    await screen.size(360, 640, true);
    await screen.rest(60);
    assert.deepEqual(await screen.run(frame), [0, 0, 360, 640]);
    await screen.size(1440, 900, false);
    await screen.rest(60);
    const back1440 = await screen.run(frame);
    assert.ok(centerDelta(back1440, 1440) <= 2 && inside(back1440, 1440, 900), `back1440: ${JSON.stringify(back1440)}`);
    const head = { x: back1440[0] + 120, y: back1440[1] + 8 };
    await screen.drag(head, { x: head.x + 260, y: head.y + 220 });
    await screen.rest(40);
    const moved = await screen.run(frame);
    assert.ok(moved[0] > back1440[0] + 200 && moved[1] > back1440[1] + 150, `moved: ${JSON.stringify(moved)}`);
    await screen.size(760, 420);
    await screen.rest(60);
    const clamped = await screen.run(frame);
    assert.ok(inside(clamped, 760, 420), `moved clamped at 760x420: ${JSON.stringify(clamped)}`);
    assert.ok(clamped[0] + clamped[2] / 2 > 760 / 2 + 20, `moved stays off-center right when room allows: ${JSON.stringify(clamped)}`);
    await screen.size(1440, 900);
    await screen.rest(60);
    const restored = await screen.run(frame);
    assert.deepEqual(restored.slice(0, 2), moved.slice(0, 2), `moved keeps its place when window grows again`);
    await screen.key("Escape");
  } },
  { name: "what Enter does first is what the eye sees: filled button without a field, named first focus visibly, and delayed keyboard open keeps its ring", async run({ screen }) {
    const setup = () => {
      const { createElement: e, Button, UnfoldingAction } = orbit;
      const ran: string[] = [];
      const openButtons = (ground: Parameters<typeof orbit.openDialog>[0], life: Parameters<typeof orbit.openDialog>[1]) => {
        orbit.openDialog(ground, life, {
          key: "ready:test", title: ["Orbit 可以用了", "Orbit is ready"], width: "small", start: {},
          draw: form => e("div", { class: "orbit" },
            e(UnfoldingAction, { icon: "check", label: ["打开看板", "Open the board"], words: "shown", onPress: () => { ran.push("board"); form.layer.close("done"); } }),
            e(Button, { label: ["开始使用", "Start"], tone: "main", onPress: () => { ran.push("start"); form.layer.close("done"); } })),
        });
      };
      const openNamed = (ground: Parameters<typeof orbit.openDialog>[0], life: Parameters<typeof orbit.openDialog>[1]) => {
        orbit.openDialog(ground, life, {
          key: "named:test", title: ["任务", "Task"], width: "small", start: {},
          heading: () => e("div", { class: "orbit-text", tabIndex: 0, "data-first": "" }, "定稿第三章"),
          draw: () => e(Button, { label: ["完成", "Done"], tone: "main", onPress: () => { ran.push("done"); } }),
        });
      };
      Object.assign(window, { ran, openButtons, openNamed });
      orbit.stand("ready-host", (ground, life) => [
        e(Button, { label: ["触发", "Open"], onPress: () => { openButtons(ground, life); } }),
        e(Button, { label: ["慢开", "Slow"], onPress: () => { setTimeout(() => openButtons(ground, life), 650); } }),
        e(Button, { label: ["命名", "Named"], onPress: () => { openNamed(ground, life); } }),
      ], "padding:20px");
    };
    const focusState = () => screen.run(() => {
      const active = document.activeElement as HTMLElement | null;
      const hasRing = (el: Element | null) => {
        if (!el) return false;
        const cs = getComputedStyle(el);
        return (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || (el.classList.contains("orbit-text") && cs.boxShadow !== "none");
      };
      return {
        text: active?.textContent ?? "",
        ring: hasRing(active),
        anyButtonRing: [...document.querySelectorAll(".orbit-dialog button")].some(hasRing),
      };
    });
    const takeRan = () => screen.run(() => (window as unknown as { ran: string[] }).ran.splice(0));
    await screen.run(setup);

    await screen.run(() => { (window as unknown as { openButtons: (g: unknown, l: unknown) => void }).openButtons(orbit.grounds.get("ready-host")!, orbit.lives.get("ready-host")!); });
    await screen.rest(60);
    assert.deepEqual(await focusState(), { text: "开始使用", ring: false, anyButtonRing: false }, "programmatic open focuses filled Start without a ring");
    await screen.key("Enter");
    await screen.rest(60);
    assert.deepEqual([await takeRan(), await screen.run(there)], [["start"], false], "first Enter runs Start, never Open the board");

    await screen.click(await screen.at("#ready-host button", 0));
    await screen.rest(60);
    assert.deepEqual(await focusState(), { text: "开始使用", ring: false, anyButtonRing: false }, "pointer open focuses filled Start without a ring");
    await screen.key("Shift");
    assert.deepEqual(await focusState(), { text: "开始使用", ring: true, anyButtonRing: true }, "first key lights Start immediately");
    await screen.key("Escape");
    await screen.rest(50);

    await screen.run(() => { document.querySelectorAll<HTMLElement>("#ready-host button")[0]!.focus(); });
    await screen.key("Enter");
    await screen.rest(60);
    assert.deepEqual(await focusState(), { text: "开始使用", ring: true, anyButtonRing: true }, "keyboard open lights Start immediately");
    await screen.key("Escape");
    await screen.rest(50);

    await screen.run(() => { document.querySelectorAll<HTMLElement>("#ready-host button")[1]!.focus(); });
    await screen.key("Enter");
    await screen.rest(720);
    assert.deepEqual(await focusState(), { text: "开始使用", ring: true, anyButtonRing: true }, "keyboard open delayed by 650 ms still lights Start");
    await screen.key("Escape");
    await screen.rest(50);

    await screen.click(await screen.at("#ready-host button", 2));
    await screen.rest(60);
    assert.deepEqual(await focusState(), { text: "定稿第三章", ring: true, anyButtonRing: false }, "maker-named non-field first focus stays visibly ringed even on pointer open");
    await screen.key("Escape");
  } },
  { name: "sibling parts mounted in .orbit-root inside a dialog keep 14 px vertical space without stretching buttons", async run({ screen }) {
    await screen.run(() => {
      const e = orbit.createElement;
      const { ActionRow, AlertBar, Button, Disclosure, Native } = orbit;
      orbit.stand("mounted-host", (ground, life) => e(Button, { label: ["打开", "Open"], onPress: () => {
        orbit.openDialog(ground, life, {
          key: "mounted:parts", title: ["讨论", "Discussion"], width: "medium", start: {},
          draw: () => e(Native, { mount: (el, own) => {
            const mounted = orbit.mount(orbit.host, el, () => [
              e(ActionRow, { key: "bar", label: ["操作", "Actions"] }, e(Button, { label: ["返回", "Back"], onPress: () => {} })),
              e(AlertBar, { key: "resolved", text: ["这段讨论已解决。", "This thread is resolved."] }),
              e(Button, { key: "btn", label: ["新评论", "New comment"], onPress: () => {} }),
              e("div", { key: "gone", hidden: true }, "hidden"),
              e(Disclosure, { key: "open", label: ["进行中", "Open threads"], place: "dialog.root.gap", folds: [{ id: "open", says: ["进行中 1", "Open threads 1"], draw: () => e("p", { class: "orbit" }, "item") }] }),
            ]);
            own.own(() => mounted.end());
          } }),
        });
      } }), "padding:20px");
    });
    await screen.click(await screen.at("#mounted-host .orbit-button"));
    await screen.rest(60);
    const gaps = await screen.run(() => {
      const root = document.querySelector<HTMLElement>(".orbit-dialog .orbit-root")!;
      const bar = root.querySelector<HTMLElement>(".orbit-action-row")!.getBoundingClientRect();
      const alert = root.querySelector<HTMLElement>(".orbit-alert-bar")!.getBoundingClientRect();
      const btn = root.querySelector<HTMLElement>(":scope > .orbit-button")!.getBoundingClientRect();
      const disc = root.querySelector<HTMLElement>(".orbit-disclosure")!.getBoundingClientRect();
      return {
        barToAlert: Math.round(alert.top - bar.bottom),
        alertToBtn: Math.round(btn.top - alert.bottom),
        btnToDisc: Math.round(disc.top - btn.bottom),
        btnWidth: Math.round(btn.width),
        rootWidth: Math.round(root.getBoundingClientRect().width),
      };
    });
    assert.ok(gaps.barToAlert >= 12, `ActionRow to AlertBar gap should be >= 12px, got ${JSON.stringify(gaps)}`);
    assert.ok(gaps.alertToBtn >= 12 && gaps.alertToBtn <= 16, `AlertBar to Button gap should be 12..16px, got ${JSON.stringify(gaps)}`);
    assert.ok(gaps.btnToDisc >= 12 && gaps.btnToDisc <= 16, `Button to Disclosure across hidden sibling gap should be 12..16px, got ${JSON.stringify(gaps)}`);
    assert.ok(gaps.btnWidth < gaps.rootWidth * 0.6, `Standalone Button in .orbit-root must not stretch to full width: ${JSON.stringify(gaps)}`);
    await screen.key("Escape");
  } },
  { name: "a composer notice mounted below the frame in a dialog never covers Send or doubles sibling gaps", async run({ screen }) {
    await screen.size(1100, 800, false);
    await screen.run(() => {
      const e = orbit.createElement;
      const { ActionRow, Button, Native, Picker, sentence } = orbit;
      const chosen = orbit.state(["ai"]);
      orbit.stand("msg-notice-host", (ground, life) => e(Button, { label: ["写消息", "Write a message"], onPress: () => {
        orbit.openDialog(ground, life, {
          key: "msg:notice", title: ["写消息", "Write a message"], width: "medium", start: {},
          draw: () => e(Native, { mount: (el, own) => {
            const mounted = orbit.mount(orbit.host, el, () => [
              e(Picker, {
                label: ["收件人", "To"], multiple: true, selected: chosen, place: "dialog",
                options: [{ id: "ai", label: ["AlphainO", "AlphainO"], person: { kind: "agent", name: "AlphainO" } }],
              }),
              e(Button, { label: ["添加标题", "Add a title"], icon: "heading", onPress: () => {} }),
              e(Native, { mount: (host, sub) => {
                const doc = host.ownerDocument;
                const composer = doc.createElement("div");
                composer.className = "orbit-composer";
                const frame = doc.createElement("div");
                frame.className = "orbit-composer-frame";
                const field = doc.createElement("div");
                field.className = "orbit-field";
                field.dataset.shape = "long";
                field.textContent = "Hello";
                const foot = doc.createElement("div");
                foot.className = "orbit-composer-foot";
                const send = doc.createElement("button");
                send.className = "mod-cta";
                send.textContent = "发送";
                foot.append(send);
                frame.append(field, foot);
                const under = doc.createElement("div");
                under.className = "orbit-composer-under";
                const readers = doc.createElement("p");
                readers.className = "orbit";
                readers.textContent = "读者：AlphainO";
                const ask = doc.createElement("div");
                ask.dataset.slot = "ask";
                under.append(readers, ask);
                composer.append(frame, under);
                host.append(composer);
                const askMounted = orbit.mount(orbit.host, ask, () => [
                  sentence(["还没有连接模型账号。", "No model account is connected yet."], {}, "side"),
                  e(ActionRow, { label: ["操作", "Actions"] },
                    e(Button, { label: ["连接模型账号", "Connect a model account"], onPress: () => {} }),
                    e(Button, { label: ["这次不请求，只保留名字", "Don’t ask it, keep only the name"], onPress: () => {} }),
                  ),
                ]);
                sub.own(() => { askMounted.end(); composer.remove(); });
              } }),
            ]);
            own.own(() => mounted.end());
          } }),
        });
      } }), "padding:20px");
    });
    await screen.click(await screen.at("#msg-notice-host .orbit-button"));
    await screen.rest(60);
    const check = await screen.run(() => {
      const root = document.querySelector<HTMLElement>(".orbit-dialog .orbit-root")!;
      const picker = root.querySelector<HTMLElement>(".orbit-picker")!.getBoundingClientRect();
      const addTitle = root.querySelector<HTMLElement>(":scope > .orbit-button")!.getBoundingClientRect();
      const frame = root.querySelector<HTMLElement>(".orbit-composer-frame")!.getBoundingClientRect();
      const send = root.querySelector<HTMLElement>(".orbit-composer-foot button.mod-cta")!;
      const sendRect = send.getBoundingClientRect();
      const hit = document.elementFromPoint(sendRect.left + sendRect.width / 2, sendRect.top + sendRect.height / 2);
      const readers = root.querySelector<HTMLElement>(".orbit-composer-under > p")!.getBoundingClientRect();
      const notice = root.querySelector<HTMLElement>('[data-slot="ask"] .orbit-sentence-pattern')!.getBoundingClientRect();
      const row = root.querySelector<HTMLElement>('[data-slot="ask"] .orbit-action-row')!;
      const rowStyle = getComputedStyle(row);
      const rowRect = row.getBoundingClientRect();
      return {
        pickerToTitle: Math.round(addTitle.top - picker.bottom),
        titleToFrame: Math.round(frame.top - addTitle.bottom),
        sendInsideFrame: sendRect.top >= frame.top && sendRect.bottom <= frame.bottom + 1,
        sendClickable: Boolean(hit && send.contains(hit)),
        underBelowFrame: readers.top >= frame.bottom,
        sameQuietLine: Math.abs(readers.top - notice.top) <= 4,
        actsBelowLine: rowRect.top >= Math.max(readers.bottom, notice.bottom) - 2,
        rowNotSticky: rowStyle.position !== "sticky",
      };
    });
    assert.ok(check.pickerToTitle >= 12 && check.pickerToTitle <= 16, `picker to Add title gap should be 12..16px: ${JSON.stringify(check)}`);
    assert.ok(check.titleToFrame >= 12 && check.titleToFrame <= 16, `Add title to composer frame gap should be 12..16px: ${JSON.stringify(check)}`);
    assert.deepEqual(
      { sendInsideFrame: check.sendInsideFrame, sendClickable: check.sendClickable, underBelowFrame: check.underBelowFrame, sameQuietLine: check.sameQuietLine, actsBelowLine: check.actsBelowLine, rowNotSticky: check.rowNotSticky },
      { sendInsideFrame: true, sendClickable: true, underBelowFrame: true, sameQuietLine: true, actsBelowLine: true, rowNotSticky: true },
      JSON.stringify(check),
    );
    await screen.key("Escape");
  } },
];
