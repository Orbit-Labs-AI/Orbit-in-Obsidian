import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
type Did = { did: string[]; works: boolean; pass(ms: number): void };
/** The clock of the program moves only when a proof says so. */
const wait = async (screen: Screen, seconds: number) => { await screen.run((ms: number) => (window as unknown as Did).pass(ms), seconds * 1000); await screen.rest(40); };
const texts = (screen: Screen) => screen.run(() => [...document.querySelectorAll(".orbit-toast-text")].map(text => text.textContent));
const did = (screen: Screen) => screen.run(() => (window as unknown as Did).did.splice(0));
const press = async (screen: Screen, card: number) => screen.click(await screen.at(`.orbit-toast-card:nth-of-type(${card}) .orbit-button`));

/** A view with a button to come back to, and `say(name)`, which archives something that can be brought back. */
const stand = () => {
  const did: string[] = [], timers = new Set<{ at: number; run: () => void }>();
  let now = 0;
  Object.assign(orbit.host.clock, { now: () => now, after: (ms: number, run: () => void) => { const timer = { at: now + ms, run }; timers.add(timer); return () => { timers.delete(timer); }; } });
  const pass = (ms: number) => {
    const until = now + ms;
    for (let next; (next = [...timers].filter(({ at }) => at <= until).sort((a, b) => a.at - b.at)[0]);) { timers.delete(next); now = next.at; next.run(); }
    now = until;
  };
  orbit.stand("view", () => orbit.createElement(orbit.Button, { label: ["视图里的按钮", "In the view"], onPress: () => { did.push("view"); } }), "padding:20px");
  Object.assign(window, { did, pass, works: true, say: (name: string, more = {}) => orbit.toast(orbit.grounds.get("view")!, {
    text: [`已归档${name}`, `Archived ${name}`], action: { label: ["撤销", "Undo"], onPress: async () => { if (!(window as unknown as Did).works) throw new Error("the disk is full"); did.push(name); } }, ...more,
  }) });
};
const say = (screen: Screen, ...names: string[]) => screen.run((names: string[]) => { for (const name of names) (window as unknown as { say(name: string): void }).say(name); }, names);

export const toasts: readonly Proof[] = [
  { name: "of many at once none is lost: three stand there, the older ones wait without losing time, and each is undone for itself", async run({ screen }) {
    await screen.run(stand);
    await say(screen, "一", "二", "三", "四");
    await screen.rest(60);
    assert.deepEqual([await texts(screen), await screen.run(() => document.querySelector(".orbit-toast-waiting")?.textContent)], [["已归档二", "已归档三", "已归档四"], "还有 1 条，等这几条消失后出现"]);
    await wait(screen, 4);
    await press(screen, 2);
    await screen.move({ x: 5, y: 5 });
    await screen.rest(60);
    assert.deepEqual([await did(screen), await texts(screen)], [["三"], ["已归档一", "已归档二", "已归档四"]]);
    await wait(screen, 7);
    assert.deepEqual(await texts(screen), ["已归档一"], "while it waited, its time waited too");
    await wait(screen, 4);
    assert.deepEqual(await texts(screen), []);
  } },
  { name: "a plain one goes sooner than one with an undo; pointer and focus hold the time; what would be lost stays", async run({ screen }) {
    await screen.run(stand);
    await screen.run(() => { const at = orbit.grounds.get("view")!; orbit.toast(at, { text: ["已复制", "Copied"] }); });
    await say(screen, "一");
    await wait(screen, 6);
    assert.deepEqual(await texts(screen), ["已归档一"]);
    await screen.move(await screen.at(".orbit-toast-card"));
    await wait(screen, 14);
    assert.deepEqual(await texts(screen), ["已归档一"], "a pointer rests on it");
    await screen.run(() => { document.querySelector<HTMLElement>(".orbit-toast .orbit-button")!.focus(); });
    await screen.move({ x: 5, y: 5 });
    await wait(screen, 14);
    assert.deepEqual(await texts(screen), ["已归档一"], "the focus is in it");
    await screen.run(() => { document.querySelector<HTMLElement>("#view button")!.focus(); orbit.toast(orbit.grounds.get("view")!, { text: ["存不下", "No room"], lasting: true }); });
    await wait(screen, 16);
    assert.deepEqual(await texts(screen), ["存不下"]);
    await screen.click(await screen.at(".orbit-toast-actions > :last-child"));
    await screen.rest(40);
    assert.deepEqual(await texts(screen), []);
  } },
  { name: "it outlives the view that said it, stands above a dialog, and a press on it closes nothing", async run({ screen }) {
    await screen.run(stand);
    await say(screen, "一");
    await screen.run(() => { orbit.stand("other", (ground, life) => orbit.createElement(orbit.Button, { label: ["弹窗", "Dialog"], onPress: () => { orbit.openDialog(ground, life, { key: "wide:1", title: ["弹窗", "Dialog"], start: {}, draw: () => null }); } })); });
    await screen.click(await screen.at("#other button"));
    await screen.rest(60);
    const top = await screen.run(() => { const { left, top, width, height } = document.querySelector(".orbit-toast .orbit-button")!.getBoundingClientRect(); return document.elementFromPoint(left + width / 2, top + height / 2)!.closest(".orbit-button") !== null; });
    assert.equal(top, true);
    await press(screen, 1);
    await screen.rest(60);
    assert.deepEqual([await did(screen), await texts(screen), await screen.run(() => document.querySelectorAll(".orbit-dialog").length)], [["一"], [], 1]);
    await screen.key("Escape");
  } },
  { name: "an undo that fails says so, stays, and can be tried again", async run({ screen }) {
    await screen.run(stand);
    await say(screen, "一");
    await screen.run(() => { (window as unknown as Did).works = false; });
    await press(screen, 1);
    await screen.rest(40);
    assert.deepEqual([await texts(screen), await screen.run(() => orbit.errors.splice(0)), await screen.run(() => document.querySelector(".orbit-toast-card")!.getAttribute("role"))], [["“撤销”没有完成，可以再试一次。"], ["the disk is full"], "alert"]);
    await screen.run(() => { (window as unknown as Did).works = true; });
    await press(screen, 1);
    await screen.rest(40);
    assert.deepEqual([await did(screen), await texts(screen)], [["一"], []]);
  } },
  { name: "the same sentence twice is one with a count, a newer one about the same matter takes its place, and two that can be undone never merge", async run({ screen }) {
    await screen.run(stand);
    await screen.run(() => { const at = orbit.grounds.get("view")!; for (let turn = 0; turn < 3; turn += 1) orbit.toast(at, { text: ["已复制", "Copied"] }); orbit.toast(at, { key: "sync", text: ["正在同步", "Syncing"] }); orbit.toast(at, { key: "sync", text: ["已同步", "Synced"] }); });
    assert.deepEqual(await texts(screen), ["已复制 ×3", "已同步"]);
    await wait(screen, 6);
    await say(screen, "一", "一");
    assert.deepEqual(await texts(screen), ["已归档一", "已归档一"]);
    await wait(screen, 14);
  } },
  { name: "it is said once aloud, takes no focus, and Escape in it closes only this one and goes back", async run({ screen }) {
    await screen.run(stand);
    await screen.run(() => { document.querySelector<HTMLElement>("#view button")!.focus(); });
    await screen.run(() => { for (const name of ["一", "二"]) (window as unknown as { say(name: string, more: object): void }).say(name, { lasting: true }); });
    await screen.rest(40);
    const aloud = () => screen.run(() => document.querySelector(".orbit-toast [role=status]")!.textContent), focused = () => screen.run(() => document.activeElement!.textContent);
    assert.deepEqual([await aloud(), await focused()], ["已归档二", "视图里的按钮"]);
    await wait(screen, 4);
    assert.equal(await aloud(), "");
    await screen.run(() => { document.querySelector<HTMLElement>(".orbit-toast .orbit-button")!.focus(); });
    await screen.key("Escape");
    await screen.rest(40);
    assert.deepEqual([await texts(screen), await focused()], [["已归档二"], "视图里的按钮"]);
  } },
  { name: "a view with a foot line says it there, one at a time and without covering a row; a dialog or the end of the view sends it to the corner", async run({ screen }) {
    await screen.run(stand);
    await screen.run(() => {
      orbit.stand("board", (ground, life) => [orbit.createElement(orbit.Button, { label: ["弹窗", "Dialog"], onPress: () => { orbit.openDialog(ground, life, { key: "over:1", title: ["弹窗", "Dialog"], start: {}, draw: () => null }); } }), orbit.createElement("div", { style: { height: "900px" } }), orbit.createElement(orbit.FootLine, {}, orbit.sentence(["200 项任务。", "200 tasks."], {}))], "height:300px;overflow:auto");
      const own = window as unknown as Did & { tell(name: string): void };
      own.tell = name => { orbit.toast(orbit.grounds.get("board")!, { text: [`已归档${name}`, `Archived ${name}`], action: { label: ["撤销", "Undo"], onPress: () => { own.did.push(name); } } }); };
    });
    const tell = (name: string) => screen.run((name: string) => { (window as unknown as { tell(name: string): void }).tell(name); }, name);
    const line = () => screen.run(() => [document.querySelector(".orbit-foot-line")?.querySelector(".orbit-toast-text, .orbit-sentence-pattern")?.textContent ?? null, document.querySelectorAll(".orbit-layer[data-kind=message]").length]), height = () => screen.run(() => Math.round(document.querySelector(".orbit-foot-line")!.getBoundingClientRect().height));
    await screen.rest(60);
    const before = await height();
    await tell("一");
    await tell("二");
    await screen.rest(60);
    assert.deepEqual([await line(), await height()], [["已归档二", 0], before], "nothing moves");
    await screen.click(await screen.at(".orbit-foot-line .orbit-button"));
    await screen.rest(60);
    assert.deepEqual([await did(screen), await line()], [["二"], ["已归档一", 0]]);
    await screen.click(await screen.at(".orbit-foot-line .orbit-unfolding-action"));
    await screen.rest(60);
    assert.deepEqual(await line(), ["200 项任务。", 0]);
    await screen.run(() => { document.querySelector<HTMLElement>("#board button")!.click(); });
    await tell("三");
    await screen.rest(60);
    assert.deepEqual(await line(), ["200 项任务。", 1], "below a dialog nobody would see it");
    await screen.key("Escape");
    await wait(screen, 11);
    await tell("四");
    await screen.rest(60);
    await screen.run(() => { document.querySelector("#board")!.remove(); for (const life of [orbit.lives.get("board")!]) life.end(); });
    await screen.run(() => { orbit.grounds.get("board")!.view.end(); });
    await screen.rest(60);
    assert.deepEqual([await texts(screen), await line()], [["已归档四"], [null, 1]]);
    await press(screen, 1);
    await screen.rest(60);
    assert.deepEqual(await did(screen), ["四"]);
  } },
  { name: "it stands in the window in which it happened, and comes to the first one when that window closes", async run({ screen, popout }) {
    const other = await popout();
    await screen.run(stand);
    await screen.run(() => { orbit.stand("there", () => null, "", (window as unknown as { other: Window }).other.document); orbit.toast(orbit.grounds.get("there")!, { text: ["没有保存", "Not saved"], lasting: true }); });
    assert.deepEqual([await texts(screen), await texts(other)], [[], ["没有保存"]]);
    await screen.run(() => { (window as unknown as { other: Window }).other.close(); });
    await screen.rest(200);
    assert.deepEqual(await texts(screen), ["没有保存"]);
    await screen.click(await screen.at(".orbit-toast-actions > :last-child"));
  } },
];
