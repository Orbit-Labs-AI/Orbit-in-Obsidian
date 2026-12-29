import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
declare const grid: { readonly arranging: { value: boolean }; readonly shown: string[][] };

/** Three numbers and three charts, of which one waits under Advanced and one breaks when it is told to. */
const stand = (screen: Screen, width: number, more: { readonly later?: boolean; readonly breaks?: boolean } = {}) => screen.run((width, more) => {
  orbit.clear();
  const arranging = orbit.state(false), shown: string[][] = [], chip = (words: string) => () => orbit.h(orbit.Chip, { label: [words, words] });
  const number = (id: string) => ({ id, title: [id, id] as const, about: [`${id} 的说明`, `About ${id}`] as const, heading: false as const, wide: 1 as const, draw: () => orbit.h(orbit.Metric, { label: [id, id], value: ["12", "12"], unit: ["项", "tasks"], how: ["怎样算。", "How."] }) });
  const tiles = [
    number("one"), number("two"), number("three"),
    { id: "trend", title: ["趋势", "Trend"] as const, about: ["第一段。\n第二段。", "First.\nSecond."] as const, wide: 4 as const, rows: () => [["日期", "字数"], ["2026-12-28", 1200], ["2026-12-29", null]], draw: more.breaks ? () => { throw new Error("tile crashed"); } : chip("trend") },
    { id: "folders", title: ["文件夹", "Folders"] as const, about: ["改动最多的。", "Most changed."] as const, draw: chip("folders") },
    ...more.later ? [{ id: "newer", title: ["新的", "Newer"] as const, about: ["后来才有。", "It came later."] as const, draw: chip("newer") }] : [],
    { id: "hours", title: ["时段", "Hours"] as const, about: ["什么时候。", "When."] as const, starts: "hidden" as const, group: ["高级", "Advanced"] as const, draw: chip("hours") },
  ];
  Object.assign(window, { grid: { arranging, shown } });
  orbit.stand("grid", () => orbit.h(orbit.ChartGrid, { label: ["统计", "Statistics"], place: "proof", arranging, tiles, onShown: ids => { shown.push([...ids]); } }), `width:${width}px`);
}, width, more);
const order = (screen: Screen) => screen.run(() => [...document.querySelectorAll<HTMLElement>("#grid [data-tile]")].map(one => one.dataset.tile));
const arrange = async (screen: Screen, on = true) => { await screen.run(on => { grid.arranging.value = on; }, on); await screen.rest(40); };
/** Where the action with these words stands, in the tools of a tile or in an open menu. */
const at = (screen: Screen, within: string, words: string) => screen.run((within, words) => {
  const nameOf = (one: Element) => { const by = one.getAttribute("aria-labelledby"); return (by ? by.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? "").join(" ") : one.textContent ?? "").trim(); };
  const found = [...document.querySelectorAll<HTMLElement>(`${within} :is(button, [role=menuitem])`)].find(one => nameOf(one).startsWith(words) && one.getClientRects().length);
  if (!found) throw new Error(`no "${words}" in ${within}: ${[...document.querySelectorAll(`${within} :is(button, [role=menuitem])`)].map(nameOf).join(", ")}`);
  found.scrollIntoView({ block: "nearest" });
  const { left, top, width, height } = found.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
}, within, words);

export const chartGrid: readonly Proof[] = [
  { name: "numbers stand side by side also at 360 px, and what is wide takes the line there", async run({ screen }) {
    const seen: Record<number, number[][]> = {};
    for (const width of [1160, 800, 328]) {
      await stand(screen, width);
      await screen.rest(60);
      seen[width] = await screen.run(() => {
        const all = document.querySelector("#grid .orbit-chart-grid-tiles")!.getBoundingClientRect(), tops = [...new Set([...document.querySelectorAll("#grid [data-tile]")].map(one => Math.round(one.getBoundingClientRect().top)))];
        if (document.querySelector("#grid")!.scrollWidth > document.querySelector("#grid")!.clientWidth) throw new Error("it is wider than its place");
        return tops.map(top => [...document.querySelectorAll("#grid [data-tile]")].filter(one => Math.round(one.getBoundingClientRect().top) === top).map(one => Math.round(one.getBoundingClientRect().width / all.width * 12)));
      });
    }
    assert.deepEqual(seen, { 1160: [[2, 2, 2], [8, 4]], 800: [[3, 3, 3], [12], [6]], 328: [[6, 6], [6], [12], [12]] });
    assert.deepEqual(await screen.run(() => grid.shown), [["one", "two", "three", "trend", "folders"]]);
  } },
  { name: "a tile moves by press, by key and by drag; the focus stays with it, the new place is said, and this device keeps it", async run({ screen }) {
    await stand(screen, 800);
    await arrange(screen);
    await screen.click(await at(screen, '#grid [data-tile="one"]', "后移"));
    await screen.rest(60);
    assert.deepEqual(await order(screen), ["two", "one", "three", "trend", "folders"]);
    assert.equal(await screen.run(() => document.querySelector('#grid [data-tile="one"]')!.contains(document.activeElement)), true);
    assert.equal(await screen.run(() => document.querySelector("#grid [role=status]")!.textContent), "“one”现在是第 2 个，共 5 个");
    for (let more = 0; more < 4; more++) await screen.key("Alt+ArrowRight");
    await screen.rest(60);
    assert.deepEqual(await order(screen), ["two", "three", "trend", "folders", "one"]);
    assert.equal(await screen.run(() => document.querySelector('#grid [data-tile="one"]')!.contains(document.activeElement)), true);
    const [from, to] = await screen.run(() => ['[data-tile="one"] .orbit-chart-grid-tile-grip', '[data-tile="two"]'].map(which => { const { left, top, width, height } = document.querySelector(`#grid ${which}`)!.getBoundingClientRect(); return { x: left + Math.min(width / 2, 12), y: top + height / 2 }; }));
    await screen.drag(from!, to!);
    await screen.rest(60);
    assert.deepEqual(await order(screen), ["one", "two", "three", "trend", "folders"]);
    await screen.click(await at(screen, '#grid [data-tile="folders"]', "变宽"));
    await stand(screen, 800, { later: true });
    await screen.rest(60);
    assert.deepEqual([await order(screen), await screen.run(() => document.querySelector<HTMLElement>('#grid [data-tile="folders"]')!.dataset.wide)], [["one", "two", "three", "trend", "folders", "newer"], "4"]);
    assert.equal(await screen.run(() => document.querySelector('#grid [data-tile="hours"]')), null);
  } },
  { name: "what is hidden can be undone, found again and added; the first layout comes back, and can be undone as well", async run({ screen }) {
    await stand(screen, 800);
    await screen.rest(40);
    await screen.click(await at(screen, '#grid [data-tile="trend"] .orbit-chart-grid-tile-more', "更多"));
    await screen.rest(80);
    await screen.click(await at(screen, ".orbit-menu", "隐藏"));
    await screen.rest(80);
    assert.deepEqual(await order(screen), ["one", "two", "three", "folders"]);
    assert.equal(await screen.run(() => (document.activeElement as HTMLElement).dataset.tile), "folders");
    await screen.click(await at(screen, ".orbit-toast", "撤销"));
    await screen.rest(80);
    assert.deepEqual(await order(screen), ["one", "two", "three", "trend", "folders"]);
    await arrange(screen);
    await screen.click(await at(screen, '#grid [data-offer="hours"]', "时段"));
    await screen.rest(80);
    assert.deepEqual([await order(screen), await screen.run(() => (document.activeElement as HTMLElement).dataset.tile)], [["one", "two", "three", "trend", "folders", "hours"], "hours"]);
    assert.equal(await screen.run(() => document.querySelector("#grid .orbit-chart-grid-offered")!.textContent), "全部都已显示。");
    await screen.click(await at(screen, "#grid .orbit-chart-grid-line", "恢复默认布局"));
    await screen.rest(80);
    assert.equal((await order(screen)).includes("hours"), false);
    await screen.click(await at(screen, ".orbit-toast", "撤销"));
    await screen.rest(80);
    assert.equal((await order(screen)).includes("hours"), true);
    assert.deepEqual(await screen.run(() => grid.shown.at(-1)), ["one", "two", "three", "trend", "folders", "hours"]);
  } },
  { name: "copied is only said when it is true; otherwise the text stands there to be taken", async run({ screen }) {
    await stand(screen, 800);
    await screen.run(() => {
      const kept: unknown[] = [];
      Object.assign(window, { kept });
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: async ([item]: ClipboardItem[]) => { kept.push(...await Promise.all(["text/plain", "text/html"].map(async type => (await item!.getType(type)).text()))); } } });
    });
    const press = async () => {
      await screen.click(await at(screen, '#grid [data-tile="trend"] .orbit-chart-grid-tile-more', "更多"));
      await screen.rest(80);
      await screen.click(await at(screen, ".orbit-menu", "复制为 CSV"));
      await screen.rest(120);
    };
    await press();
    assert.deepEqual(await screen.run(() => (window as unknown as { kept: unknown }).kept), ["日期,字数\n2026-12-28,1200\n2026-12-29,", "<table><tr><td>日期</td><td>字数</td></tr><tr><td>2026-12-28</td><td>1200</td></tr><tr><td>2026-12-29</td><td></td></tr></table>"]);
    assert.match(await screen.run(() => document.querySelector(".orbit-toast")!.textContent!), /已复制/);
    await screen.run(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: () => Promise.reject(new Error("denied")) } }); });
    await press();
    assert.match(await screen.run(() => document.querySelector("#grid [role=alert]")!.textContent!), /没能写入剪贴板/);
    assert.equal(await screen.run(() => document.querySelector<HTMLTextAreaElement>("#grid [role=alert] textarea")!.value), "日期,字数\n2026-12-28,1200\n2026-12-29,");
    await screen.run(() => { delete (navigator as unknown as { clipboard?: unknown }).clipboard; delete (window as unknown as { kept?: unknown }).kept; });
  } },
  { name: "one that cannot be drawn leaves the others, and what a tile shows is told behind its mark", async run({ screen }) {
    await stand(screen, 800, { breaks: true });
    await screen.rest(60);
    assert.deepEqual(await screen.run(() => orbit.errors.splice(0)), ["tile crashed"]);
    assert.deepEqual(await screen.run(() => [document.querySelectorAll("#grid .orbit-broken").length, document.querySelectorAll("#grid .orbit-metric").length]), [1, 3]);
    await screen.click(await at(screen, '#grid [data-tile="trend"] .orbit-chart-grid-tile-head', "说明"));
    await screen.rest(80);
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll(".orbit-popover .orbit-chart-grid-tile-about")].map(one => one.textContent)), ["第一段。", "第二段。"]);
    await screen.key("Escape");
  } },
];
