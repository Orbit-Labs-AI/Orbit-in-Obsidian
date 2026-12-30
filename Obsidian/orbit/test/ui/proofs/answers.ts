import assert from "node:assert/strict";
import type { Answer } from "../../../src/ui/index.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
type How = { readonly several?: boolean; readonly shown?: boolean; readonly chosen?: readonly string[]; readonly names?: readonly (readonly string[] | null)[]; readonly out?: number; readonly won?: number; readonly width?: number };
/** Three answers in a box; what is pressed is written to `picked`, and `names` can change while they stand there. */
const stand = (screen: Screen, how: How = {}) => screen.run(({ several = false, shown = false, chosen = [], names = [["Lin", "Me"], ["Marta"], []], out, won, width = 420 }: How) => {
  const { createElement: e, Answers } = orbit, picked: string[] = [], given = orbit.state(names);
  Object.assign(globalThis, { picked, given });
  orbit.speak("en");
  orbit.stand("vote", () => e(Answers, {
    label: ["用哪种纸", "Which paper"], chosen, several, ...!shown && { onPick: (id: string) => { picked.push(id); } },
    answers: given.value.map((all, at): Answer => ({ id: "abc"[at]!, words: [`第 ${at + 1} 种纸`, `Paper ${at + 1}`], out: at === out, won: at === won, ...all && { tally: { count: [`${all.length} 票`, `${all.length} votes`], share: all.length / 4, names: all.map(one => [one, one] as const) } } })),
  }), `width:${width}px;padding:12px`);
}, how);
const picked = (screen: Screen) => screen.run(() => (globalThis as any).picked as string[]);
const at = (screen: Screen) => screen.run(() => document.activeElement?.querySelector(".orbit-answers-words")?.textContent ?? document.activeElement?.className ?? "");
const tops = (screen: Screen) => screen.run(() => [...document.querySelectorAll("#vote .orbit-answers-press")].map(one => Math.round(one.getBoundingClientRect().top)));

export const answers: readonly Proof[] = [
  { name: "a decision keeps its table, paragraphs and answers one step apart, with reasons under the option text", async run({ screen }) {
    for (const width of [390, 1100]) {
      await screen.size(width, 844, width === 390);
      await screen.run(mobile => {
        orbit.clear();
        document.body.classList.toggle("is-mobile", mobile);
        const { createElement: e } = orbit;
        orbit.stand("decision", () => null);
        orbit.openDialog(orbit.grounds.get("decision")!, orbit.lives.get("decision")!, {
          key: "decision:paper", title: ["用哪种纸", "Which paper"], start: {},
          draw: () => [
            e("div", { class: "orbit-native" }, e("div", { class: "orbit-text", "data-shape": "long" },
              e("div", { class: "orbit-shown markdown-rendered" },
                e("ul", {}, e("li", {}, "Cover")),
                e("p", { style: { "--orbit-field-gap": "2" } }, "Cost"),
                e("table", {}, e("tbody", {}, e("tr", {}, e("td", {}, "22"))))))),
            e("div", { class: "orbit-native", "data-orbit-part": "options" }),
            e(orbit.Answers, { label: ["纸张", "Paper"], chosen: [], onPick: () => {}, answers: [
              { id: "a", words: ["轻型纸", "Lightweight"], points: [{ side: "for", words: ["轻便", "Easy to carry"] }] },
            ] }),
          ],
        });
      }, width === 390);
      await screen.rest(60);
      const layout = await screen.run(() => {
        const box = (name: string) => document.querySelector(".orbit-dialog-body " + name)!.getBoundingClientRect();
        return {
          list: box("p").top - box("ul").bottom, table: box("table").top - box("p").bottom,
          indent: box("table").left - box("p").left, answer: box(".orbit-answers-press").top - box("table").bottom,
          point: box(".orbit-answers-said").left - box(".orbit-answers-words").left,
        };
      });
      assert.ok([layout.list, layout.table, layout.answer].every(gap => Math.abs(gap - 12) < 1) &&
        Math.abs(layout.indent) < 1 && Math.abs(layout.point) < 1, JSON.stringify({ width, layout }));
    }
  } },
  { name: "one of several: one stop, arrows go from answer to answer and choose nothing, Space and a press choose, and each says count and names", async run({ screen }) {
    await stand(screen, { chosen: ["b"] });
    await screen.key("Tab");
    assert.equal(await at(screen), "Paper 2");
    await screen.key("ArrowDown");
    await screen.key("ArrowDown");
    assert.deepEqual([await at(screen), await picked(screen)], ["Paper 1", []]);
    await screen.key(" ");
    await screen.click(await screen.at("#vote .orbit-answers-press", 2));
    assert.deepEqual(await picked(screen), ["a", "c"]);
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll<HTMLElement>("#vote [role=radio]")].map(one => [one.ariaChecked, one.getAttribute("aria-describedby")!.split(" ").map(id => document.getElementById(id)!.textContent).join("; ")])), [
      ["false", "2 votes; Lin, Me"], ["true", "1 votes; Marta"], ["false", "0 votes"],
    ]);
  } },
  { name: "of several that can be chosen each is a stop of its own; one that is out takes no press; the chosen one alone has the accent", async run({ screen }) {
    await stand(screen, { several: true, chosen: ["a"], out: 2 });
    await screen.key("Tab");
    await screen.key(" ");
    await screen.key("Tab");
    assert.equal(await at(screen), "Paper 2");
    await screen.key(" ");
    await screen.click(await screen.at("#vote .orbit-answers-press", 2));
    assert.deepEqual(await picked(screen), ["a", "b"]);
    const colours = await screen.run(() => [...document.querySelectorAll("#vote .orbit-answers-share")].map(one => getComputedStyle(one, "::before").backgroundColor));
    assert.ok(colours[0] !== colours[1] && colours[1] === colours[2], colours.join(" "));
  } },
  { name: "only shown there is no press and no stop, and the outcome is told by a check and in words", async run({ screen }) {
    await stand(screen, { shown: true, won: 1 });
    assert.deepEqual(await screen.run(() => [document.querySelectorAll("#vote button").length, document.querySelectorAll("#vote svg").length, document.querySelector("#vote [data-won] .orbit-answers-words")!.textContent, document.querySelector("#vote [role=list]")!.children.length]), [0, 1, "Paper 2 (the outcome)", 4]);
  } },
  { name: "as long as nobody may know the count, no count, bar or name stands there, for a reader neither", async run({ screen }) {
    await stand(screen, { names: [null, null, null], chosen: ["a"] });
    assert.deepEqual(await screen.run(() => [document.querySelector<HTMLElement>("#vote .orbit-answers")!.innerText.split(/\n+/), document.querySelectorAll("#vote .orbit-answers-share, #vote .orbit-answers-names, #vote [aria-describedby]").length]), [["Paper 1", "Paper 2", "Paper 3"], 0]);
  } },
  { name: "while others vote nothing moves: names stay one line, which opens on a press and says how many more there are", async run({ screen }) {
    const twelve = ["Maximiliane Hohenstein-Brückner", "Bartholomew Featherstonehaugh", "Aleksandra Wojciechowska", ..."DEFGHIJKL"];
    await stand(screen, { names: [[], [], []] });
    const before = await tops(screen);
    await screen.run((names: string[]) => { (globalThis as any).given.value = [names, [names[0]], []]; }, twelve);
    await screen.rest(40);
    assert.deepEqual(await tops(screen), before);
    assert.match(await screen.run(() => document.querySelector<HTMLElement>("#vote button.orbit-answers-names .orbit-answers-line")!.innerText), /^Maximiliane Hohenstein-Brückner and 11 more$/);
    await screen.click(await screen.at("#vote button.orbit-answers-names"));
    await screen.rest(40);
    assert.deepEqual(await screen.run(() => { const line = document.querySelector<HTMLElement>("#vote button.orbit-answers-names")!; return [line.ariaExpanded, line.innerText.endsWith("K, L"), line.getBoundingClientRect().right <= document.querySelector("#vote .orbit-answers")!.getBoundingClientRect().right]; }), ["true", true, true]);
    await screen.click(await screen.at("#vote button.orbit-answers-names"));
    await screen.rest(40);
    assert.deepEqual([await tops(screen), await picked(screen)], [before, []]);
  } },
  { name: "by finger at 360 px and text of 20 every press is 44 high, the names as well, and nothing leaves the line", async run({ screen }) {
    await screen.size(360, 760, true);
    await stand(screen, { names: [[..."ABCDEFGHIJKL"], ["Maximiliane Hohenstein-Brückner", "Bartholomew Featherstonehaugh"], []], width: 336 });
    await screen.run(() => { document.body.style.setProperty("--font-text-size", "20px"); });
    await screen.rest(60);
    const { low, over, names, told } = await screen.run(() => {
      const box = document.querySelector("#vote")!.getBoundingClientRect(), all = [...document.querySelectorAll<HTMLElement>("#vote .orbit-answers-press")].map(one => one.getBoundingClientRect());
      const lines = [...document.querySelectorAll<HTMLElement>("#vote button.orbit-answers-names")];
      return { low: Math.min(...all.map(one => one.height)), over: Math.max(...all.map(one => one.right - box.right), ...lines.map(one => one.getBoundingClientRect().right - box.right)), names: Math.min(...lines.map(one => one.getBoundingClientRect().height)), told: lines.map(one => one.querySelector<HTMLElement>(".orbit-answers-line")!.innerText) };
    });
    await screen.run(() => { document.body.style.removeProperty("--font-text-size"); });
    assert.ok(low >= 44 && over <= 0 && names >= 44, JSON.stringify({ low, over, names }));
    assert.deepEqual(told, ["2 people"], "twelve short names fit, and of two long ones none is cut");
  } },
];
