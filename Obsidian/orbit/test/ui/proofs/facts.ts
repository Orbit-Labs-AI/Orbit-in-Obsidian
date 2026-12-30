import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;

/** Path and Property list: what says where a thing belongs and what is known of it. */
export const facts: readonly Proof[] = [
  { name: "a path keeps its project and its last steps, opens the middle in place, and each step leads there by key and press", async run({ screen }) {
    await screen.run(() => {
      const went: string[] = [];
      Object.assign(window, { went });
      orbit.stand("path", () => orbit.createElement(orbit.Path, { most: 1, steps: ["a", "b", "c", "d"].map(id => ({ id, name: [`第${id}级`, `Step ${id}`] as const, onOpen: (beside: boolean) => { went.push(id + (beside ? " beside" : "")); } })) }));
    });
    const said = () => [...document.querySelectorAll(".orbit-path-step")].map(step => step.textContent);
    assert.deepEqual(await screen.run(said), ["第a级", "第d级"]);
    await screen.key("Tab"); await screen.key("Enter"); await screen.key("Tab"); await screen.key("Enter");
    await screen.rest(20);
    assert.deepEqual(await screen.run(said), ["第a级", "第b级", "第c级", "第d级"]);
    await screen.click(await screen.at(".orbit-path-step", 2));
    assert.deepEqual(await screen.run(() => (window as unknown as { went: string[] }).went), ["a", "c"]);
  } },
  { name: "the focus is not lost when the middle of a path opens", async run({ screen }) {
    await screen.run(() => { orbit.stand("path", () => orbit.createElement(orbit.Path, { most: 1, steps: ["a", "b", "c"].map(id => ({ id, name: [`第${id}级`, `Step ${id}`] as const, onOpen: () => {} })) })); });
    await screen.run(() => document.querySelector<HTMLElement>(".orbit-path-more")!.focus());
    await screen.key("Enter");
    await screen.rest(30);
    assert.equal(await screen.run(() => document.activeElement!.textContent), "第b级");
  } },
  { name: "each property is read with its name, changed in place, and says without hovering why it cannot be changed", async run({ screen }) {
    await screen.run(() => {
      const who = orbit.state("a"), options = [{ id: "a", label: ["沈以宁", "Yining"] as const }, { id: "b", label: ["林澈", "Che"] as const }];
      orbit.stand("facts", () => orbit.createElement(orbit.PropertyList, { label: ["任务", "Task"], properties: [
        { id: "who", name: ["负责人", "Assignee"], change: { options, value: who } },
        { id: "often", name: ["频率", "How often"], value: ["每天", "Daily"], change: { turn: () => {} }, locked: ["团队规则定的", "Set by the team"] },
        { id: "none", name: ["评审", "Review"], draw: null },
      ] }));
    });
    const words = () => [...document.querySelectorAll("#facts [role=button]")].map(word => word.getAttribute("aria-labelledby")!.split(" ").map(id => document.getElementById(id)!.textContent).join(""));
    assert.deepEqual(await screen.run(words), ["负责人：沈以宁", "频率：每天"]);
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll("#facts dd")].map(value => (value as HTMLElement).innerText.trim().replace(/\n+/g, "\n"))), ["沈以宁", "每天\n团队规则定的", ""]);
    await screen.key("Tab"); await screen.key("Enter"); await screen.rest(30); await screen.key("ArrowDown"); await screen.key("Enter"); await screen.rest(300);
    assert.deepEqual([(await screen.run(words))[0], await screen.run(() => document.activeElement!.closest("#facts") !== null)], ["负责人：林澈", true]);
  } },
  { name: "a phone keeps Add with the last task fact even without a project", async run({ screen }) {
    await screen.size(390, 844, true);
    for (const width of [350, 320, 290]) {
      await screen.run((width: number) => {
        orbit.clear();
        orbit.stand("task-facts", () => orbit.createElement(orbit.PropertyList, {
          along: "row", label: ["任务", "Task"],
          properties: ["进行中", "1月2日 周六截止", "优先级高"].map(value => ({ id: value, name: [value, value] as const, value: [value, value] as const, change: { turn: () => {} } })),
          end: orbit.createElement(orbit.UnfoldingAction, { icon: "plus", label: ["添加", "Add"], words: "icon", onPress: () => {} }),
        }), `width:${width}px;padding:16px`);
      }, width);
      await screen.rest(60);
      const row = await screen.run(() => {
        const root = document.querySelector("#task-facts")!, last = [...root.querySelectorAll("[data-orbit-property]")].at(-1)!.getBoundingClientRect();
        const add = root.querySelector(".orbit-unfolding-action")!.getBoundingClientRect();
        return { together: Math.abs(add.top - last.top) < 2 && add.left >= last.right, inside: add.right <= root.getBoundingClientRect().right + 1 };
      });
      assert.ok(row.together && row.inside, JSON.stringify({ width, row }));
    }
  } },
  { name: "in a row no fact is cut at 330, 400 and 560 px, and the sign to add stands beside the project, never alone", async run({ screen }) {
    for (const width of [330, 400, 560]) {
      const seen = await screen.run((width: number) => {
        orbit.stand("row", () => orbit.createElement(orbit.PropertyList, { along: "row", label: ["任务", "Task"], properties: [
          ...[["state", "进行中"], ["who", "沈以宁"], ["day", "1月2日 周六截止"], ["weight", "优先级高"]].map(([id, value]) => ({ id: id!, name: [id!, id!] as const, value: [value!, value!] as const, change: { turn: () => {} } })),
          { id: "where", name: ["项目", "Project"], icon: "folder", draw: orbit.createElement(orbit.ItemLink, { title: "交付《长江口海岸候鸟手册》第一版给印厂和两位合著者", to: "project", bare: true, onOpen: () => {} }) },
        ], end: orbit.createElement(orbit.UnfoldingAction, { icon: "plus", label: ["添加", "Add"], words: "icon", onPress: () => {} }) }), `width:${width}px`);
        const row = document.querySelector<HTMLElement>("#row .orbit-property-list-row")!, box = row.getBoundingClientRect();
        const lines = [...row.querySelectorAll(".orbit-property-list-line, .orbit-unfolding-action")].map(one => one.getBoundingClientRect()), add = lines.at(-1)!, project = lines.at(-2)!;
        return { over: lines.filter(one => one.right > box.right + 1).length, beside: Math.abs(add.top + add.height / 2 - project.top - project.height / 2) < 2 && add.left - project.right < 6 };
      }, width);
      await screen.rest(20);
      assert.deepEqual(seen, { over: 0, beside: true }, `${width} px`);
    }
  } },
  { name: "a name stands at the first line of its value, however many lines the value takes, under a pointer and under a finger", async run({ screen }) {
    const wrong: unknown[] = [];
    for (const touch of [false, true]) {
      await screen.size(700, 800, touch);
      const seen = await screen.run((at: string) => {
        const long = "交付《长江口海岸候鸟手册》第一版给印厂和两位合著者，并把冬羽照片、日期、地点与潮位逐页核对一遍，再统一比例尺";
        orbit.stand(at, () => orbit.createElement(orbit.PropertyList, { label: ["任务", "Task"], properties: [
          { id: "words", name: ["父任务", "Parent task"], draw: [long, long] },
          { id: "link", name: ["项目", "Project"], draw: [orbit.createElement(orbit.ItemLink, { title: long, to: "project", onOpen: () => {} })] },
          { id: "change", name: ["职责", "Duty"], value: [long, long], change: { turn: () => {} } },
          { id: "short", name: ["优先级", "Priority"], draw: ["高", "High"] },
          { id: "pick", name: ["状态", "Status"], value: ["进行中", "In progress"], change: { turn: () => {} } },
        ] }), "width:380px");
        /** Where the first line of an element stands: the foot of a sign without size put before its first letter. */
        const baseline = (element: Element) => {
          const letters = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, node => node.textContent!.trim() && !node.parentElement!.closest("[hidden]") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP).nextNode()!;
          const probe = document.createElement("span");
          probe.style.display = "inline-block";
          letters.parentNode!.insertBefore(probe, letters);
          const { bottom } = probe.getBoundingClientRect();
          probe.remove();
          return bottom;
        };
        return [...document.querySelectorAll(`#${at} .orbit-property-list-line`)].map(line => {
          const name = line.querySelector("dt")!, value = line.querySelector("dd")!;
          return { name: name.textContent, off: Math.round(baseline(value) - baseline(name)), beside: value.getBoundingClientRect().left > name.getBoundingClientRect().left };
        });
      }, touch ? "finger" : "pointer");
      assert.ok(seen.every(({ beside }) => beside), JSON.stringify(seen));
      wrong.push(...seen.filter(({ off }) => Math.abs(off) > 1).map(line => ({ ...line, touch })));
    }
    assert.deepEqual(wrong, []);
  } },
];
