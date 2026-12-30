import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;

export const finger: readonly Proof[] = [
  { name: "a note or file attached to a question has its own reachable remove action on touch and desktop", tags: ["alphaino.attach"], async run({ screen }) {
    for (const width of [390, 768, 1100]) {
      const touch = width < 1000;
      await screen.size(width, 800, touch);
      await screen.run(() => {
        orbit.clear();
        const attached = orbit.state(true);
        orbit.stand("attachment", () => attached.value && orbit.h(orbit.ActionRow, { label: ["附件", "Attachments"] },
          orbit.sentence(["{chip}{take}", "{chip}{take}"], {
            chip: orbit.h(orbit.Chip, { label: ["Guide.pdf", "Guide.pdf"] }),
            take: orbit.h(orbit.UnfoldingAction, { icon: "x", words: "icon", label: ["移除 Guide.pdf", "Remove Guide.pdf"], onPress: () => { attached.value = false; } }),
          }, "side")));
        document.querySelector("#attachment")!.classList.add("orbit-thread-foot");
      });
      const selector = "#attachment .orbit-unfolding-action";
      const [w, h, beside] = await screen.run(selector => {
        const action = document.querySelector(selector)!.getBoundingClientRect();
        const value = document.querySelector("#attachment .orbit-chip")!.getBoundingClientRect();
        return [action.width, action.height, action.left >= value.right && action.top < value.bottom && action.bottom > value.top] as const;
      }, selector);
      assert.ok(w >= (touch ? 44 : 24) && h >= (touch ? 44 : 24) && beside, `${width}: ${w} by ${h}, beside: ${beside}`);
      const at = await screen.at(selector);
      if (touch) {
        await screen.touch("touchStart", at);
        await screen.touch("touchEnd");
      } else await screen.click(at);
      assert.equal(await screen.run(() => !!document.querySelector("#attachment .orbit-chip")), false);
    }
  } },
  { name: "a long press opens just the menu without selecting the row's words", async run({ screen }) {
    for (const width of [360, 820, 540]) {
      await screen.size(width, 900, true);
      await screen.run(() => {
        orbit.clear();
        const rows = [{ id: "bird", name: "Count the rings", group: "birds" }];
        orbit.stand("rows", () => orbit.list({
          label: ["任务", "Tasks"], empty: ["空", "Empty"], place: "press", rows, id: row => row.id, name: row => row.name,
          group: row => row.group, groups: [{ id: "birds", name: ["鸟", "Birds"] }], facts: [],
          actions: () => [{ id: "accept", icon: "check", label: ["通过", "Accept"], onPress: () => {} }],
          onOpen: () => { document.body.dataset.opened = "yes"; },
        }), "width:100%;height:400px");
      });
      await screen.rest(50);
      const result = await screen.run(() => {
        const row = document.querySelector<HTMLElement>('.orbit-list-line[data-id="bird"]')!;
        const name = row.querySelector<HTMLElement>(".orbit-list-name")!;
        const group = document.querySelector<HTMLElement>('.orbit-list-line[data-kind="group"]')!;
        const menu = new PointerEvent("contextmenu", { bubbles: true, cancelable: true, pointerType: "touch" });
        name.dispatchEvent(menu);
        name.click();
        return [menu.defaultPrevented, getComputedStyle(name).userSelect, group.getBoundingClientRect().height >= 44, !!document.body.dataset.opened];
      });
      assert.deepEqual(result, [true, "none", true, false]);
      await screen.rest(40);
      assert.equal(await screen.run(() => document.querySelectorAll(".orbit-layer[data-kind=popover] button").length), 1);
      await screen.key("Escape");
    }
  } },
  { name: "the visible column handle resizes by finger without turning into a sidebar swipe", async run({ screen }) {
    await screen.size(1180, 900, true);
    await screen.run(() => {
      const widths = orbit.state<Readonly<Record<string, number>>>({});
      orbit.stand("board", () => orbit.columns({
        label: ["看板", "Board"], place: "edge", empty: ["空", "Empty"], rows: [{ id: "a", title: "Birds" }, { id: "b", title: "Rings" }, { id: "c", title: "Nests" }],
        id: row => row.id, name: row => row.title, facts: [], lane: row => row.id, widths,
        lanes: [{ id: "a", name: ["甲", "A"] }, { id: "b", name: ["乙", "B"] }, { id: "c", name: ["丙", "C"] }],
      }), "width:1040px;height:500px");
    });
    await screen.rest(60);
    const edge = ".orbit-columns-edge";
    const start = await screen.at(edge);
    assert.deepEqual(await screen.run(() => {
      const handle = document.querySelector(".orbit-columns-edge")!;
      return [!!handle.closest("[data-ignore-swipe]"), getComputedStyle(handle, "::after").content !== "none"];
    }), [true, true]);
    await screen.touch("touchStart", start);
    await screen.touch("touchMove", { ...start, x: start.x + 30 });
    await screen.touch("touchMove", { ...start, x: start.x + 100 });
    await screen.touch("touchEnd");
    await screen.rest(50);
    const end = await screen.at(edge);
    assert.ok(end.x > start.x + 50, JSON.stringify({ start, end }));
  } },
  { name: "the full passage and touch actions fit on a narrow screen", async run({ screen }) {
    await screen.size(360, 900, true);
    await screen.run(() => {
      for (const id of ["thread", "metric", "heatmap", "columns", "answers", "chart-grid"]) {
        const examples = orbit.stock.find(part => part.declaration.id === id)!.examples;
        orbit.stand(id, (ground, life) => examples.map(example => example.draw(ground, life)), `width:${id === "columns" ? 220 : 320}px`);
      }
    });
    await screen.rest(100);
    const measurements = await screen.run(() => {
      const cuts = [...document.querySelectorAll<HTMLElement>(".orbit-thread-passage-text")].map(p => p.scrollHeight - p.clientHeight);
      const controls = [...document.querySelectorAll<HTMLElement>(".orbit-metric-open, .orbit-heatmap-nav-btn, .orbit-columns-full-word, .orbit-answers-names, .orbit-chart-grid-tile-more .orbit-unfolding-action")].filter(control => control.checkVisibility());
      const small = controls.filter(control => { const rect = control.getBoundingClientRect(); return Math.min(rect.width, rect.height) < 44; });
      return { cuts, classes: [...new Set(controls.map(control => control.className))], small: small.map(control => control.className) };
    });
    assert.ok(measurements.cuts.length && measurements.classes.length === 5, JSON.stringify(measurements));
    assert.deepEqual(measurements.small, []);
    assert.ok(measurements.cuts.every(cut => cut <= 0));
  } },
];
