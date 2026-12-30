import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;

export const pages: readonly Proof[] = [
  { name: "in a pane that is hardly wider than what one can read, a list and columns begin and end at the same place", async run({ screen }) {
    await screen.size(1300, 700);
    await screen.run(() => {
      const { createElement: e, Page } = orbit;
      for (const wide of [false, true]) orbit.stand(`page-${wide}`, () => e(Page, { title: ["全部任务", "All tasks"], wide, act: { label: ["新建", "New"], onPress: () => {} } }), "width:1056px;height:200px");
    });
    await screen.rest(60);
    const [list, columns] = await screen.run(() => [...document.querySelectorAll(".orbit-page-bar")].map(bar => { const { left, right } = bar.getBoundingClientRect(); return [left, right]; }));
    assert.deepEqual(list, columns);
  } },
  { name: "the main search starts focused, stays open on blur, and Escape only clears the query", async run({ screen }) {
    await screen.run(() => {
      const { createElement: e, Page, state } = orbit, query = state("");
      orbit.stand("search", () => e(Page, { title: ["搜索", "Search"], find: { label: ["搜索笔记", "Search notes"], value: query, stays: true } }), "width:900px;height:300px");
    });
    await screen.rest();
    const look = () => screen.run(() => {
      const field = document.querySelector<HTMLInputElement>(".orbit-page-find input")!;
      return [document.activeElement === field, field.value, field.getBoundingClientRect().width];
    });
    assert.deepEqual(await look(), [true, "", 208]);
    const apart = () => screen.run(() => {
      const field = document.querySelector<HTMLElement>(".orbit-page-find input")!.getBoundingClientRect(), clear = document.querySelector<HTMLElement>(".orbit-page-find .orbit-plain-field-clear button")!.getBoundingClientRect();
      return Math.max(field.left, clear.left) - Math.min(field.right, clear.right);
    });
    await screen.type("notes");
    assert.ok(await apart() >= 0, `the Clear target stands beside the field, not on it: ${await apart()} px between them`);
    await screen.key("Escape");
    await screen.key("Escape");
    assert.deepEqual(await look(), [true, "", 208]);
    await screen.run(() => (document.activeElement as HTMLElement).blur());
    await screen.run(async () => { await Promise.all(document.querySelector(".orbit-page-field")!.getAnimations().map(one => one.finished)); });
    assert.deepEqual(await look(), [false, "", 208]);
  } },
  { name: "a heading that is cut is a stop for the keys and says its whole name there; one that has room is none", async run({ screen }) {
    const name = "一个很长的名称".repeat(5), at = () => screen.run(() => [document.activeElement!.tagName, ...[...document.querySelectorAll(".orbit-layer")].map(one => one.textContent)]);
    await screen.run((name: string) => {
      const { createElement: e, Page, state } = orbit, wide = state(500);
      Object.assign(window, { wide });
      orbit.stand("view", () => e("div", { style: { inlineSize: `${wide.value}px`, blockSize: "300px" } }, e(Page, { title: [name, name], act: { label: ["新建", "New"], onPress: () => {} } })));
    }, name);
    await screen.rest(60);
    await screen.key("Tab");
    await screen.rest(160);
    assert.deepEqual(await at(), ["H2", name]);
    await screen.key("Tab");
    await screen.rest(160);
    assert.deepEqual(await at(), ["BUTTON"]);
    await screen.size(2200, 800);
    await screen.run(() => { (window as unknown as { wide: { value: number } }).wide.value = 2200; });
    await screen.rest(60);
    await screen.key("Shift+Tab");
    assert.notEqual((await at())[0], "H2");
  } },
  { name: "the last line of a page stays above Obsidian's floating bottom bar at 360 by 760 and after switching views", async run({ screen }) {
    await screen.size(360, 760);
    await screen.run(() => {
      document.body.style.setProperty("--view-bottom-spacing", "48px");
      const nav = document.createElement("div");
      nav.className = "mobile-navbar";
      nav.style.cssText = "position:fixed;left:12px;right:12px;top:676px;height:52px;z-index:20;background:#222;";
      const tabs = document.createElement("div");
      tabs.className = "mobile-navbar-tabs-number";
      tabs.style.cssText = "width:100%;height:100%;";
      nav.append(tabs);
      document.body.append(nav);
      const { createElement: e, Button, FootLine, Page, state } = orbit, mode = state<"today" | "list">("list");
      Object.assign(window, { mode, nav });
      orbit.stand("view", () => e(Page, {
        title: ["看板", "Board"],
        foot: e(FootLine, {}, mode.value === "today"
          ? e("span", {}, "1 项在今天的页面上")
          : e(Button, { label: ["显示已完成的", "Show finished ones"], onPress: () => {} })),
      }, e("div", {}, "Tasks")), "width:360px;height:760px");
    });
    const probe = () => screen.run(() => {
      const btn = [...document.querySelectorAll<HTMLElement>(".orbit-page-foot button")].find(el => el.innerText.includes("显示已完成的"));
      const nav = document.querySelector<HTMLElement>(".mobile-navbar")!;
      if (!btn) return null;
      const r = btn.getBoundingClientRect(), nr = nav.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const bottom = document.elementFromPoint(r.left + r.width / 2, r.bottom - 1);
      return { btnBottom: Math.round(r.bottom), navTop: Math.round(nr.top), centerOk: btn.contains(top), bottomOk: btn.contains(bottom), hit: top?.className ?? top?.tagName ?? null };
    });
    await screen.rest(80);
    const first = await probe();
    assert.ok(first && first.centerOk && first.bottomOk && first.btnBottom <= first.navTop, "first check covered: " + JSON.stringify(first));
    await screen.run(() => { (window as unknown as { mode: { value: string } }).mode.value = "today"; });
    await screen.rest(60);
    await screen.run(() => { (window as unknown as { mode: { value: string } }).mode.value = "list"; });
    await screen.rest(80);
    const second = await probe();
    assert.ok(second && second.centerOk && second.bottomOk && second.btnBottom <= second.navTop, "after Today->List covered: " + JSON.stringify(second));
    await screen.run(() => { (window as unknown as { nav: HTMLElement }).nav.style.top = "630px"; });
    await screen.rest(80);
    const raised = await probe();
    assert.ok(raised && raised.centerOk && raised.btnBottom <= raised.navTop, "after navbar moved up covered: " + JSON.stringify(raised));
    await screen.run(() => {
      const nav = (window as unknown as { nav: HTMLElement }).nav;
      nav.style.display = "none";
    });
    await screen.rest(80);
    const hidden = await screen.run(() => document.querySelector<HTMLElement>(".orbit-page")!.style.getPropertyValue("--orbit-page-bottom"));
    assert.equal(hidden, "0px");
    await screen.run(() => {
      (window as unknown as { nav: HTMLElement }).nav.remove();
      document.body.style.removeProperty("--view-bottom-spacing");
    });
  } },
  { name: "the tools of a page rest as signs, say their names to a pointer at once and to the keyboard, and nothing moves meanwhile", async run({ screen }) {
    await screen.run(() => {
      const { createElement: e, Page, state } = orbit, query = state(""), tool = (id: string, zh: string, en: string, icon: string, count?: number) => ({ id, label: [zh, en] as const, icon, ...count !== undefined && { count }, onPress: () => {} });
      orbit.stand("tools", () => e(Page, { title: ["看板", "Board"], find: { label: ["搜索", "Search"], value: query }, tools: [tool("filter", "筛选", "Filter", "list-filter"), tool("display", "显示", "Display", "sliders-horizontal"), tool("inbox", "收件箱", "Inbox", "inbox", 3)], act: { label: ["新建", "New"], icon: "plus", tone: "main", onPress: () => {} } }), "width:900px;height:300px");
    });
    await screen.rest();
    const wide = () => screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-page-tool > button, .orbit-page-actions > .orbit-button, .orbit-page-title")].map(one => { const { left, width } = one.getBoundingClientRect(); return [Math.round(left), Math.round(width)]; }));
    const said = () => screen.run(() => [...document.querySelectorAll(".orbit-layer:not([data-leaving])")].map(one => one.textContent));
    const rest = await wide();
    assert.equal(rest.length, 5);
    assert.ok(rest.slice(1, 3).every(([, width]) => width! <= 32), `a tool is no wider than its sign: ${JSON.stringify(rest)}`);
    await screen.move(await screen.at("[data-tool=display] button"));
    await screen.rest(220);
    assert.deepEqual([await said(), await wide()], [["显示"], rest]);
    await screen.move({ x: 5, y: 290 });
    await screen.rest(60);
    await screen.run(() => document.querySelector<HTMLElement>("[data-tool=filter] button")!.focus());
    await screen.key("Tab");
    await screen.rest(60);
    assert.deepEqual([await said(), await wide()], [["显示"], rest]);
    await screen.run(() => (document.activeElement as HTMLElement).blur());
  } },
  { name: "in a narrow place the search keeps its words through closing and opening again, Escape empties it before it closes, and what stands beside it stays where it was", async run({ screen }) {
    await screen.run(() => {
      const { createElement: e, Page, state } = orbit, query = state("");
      orbit.stand("search", () => e(Page, {
        title: ["看板", "Board"],
        find: { label: ["搜索笔记", "Search notes"], value: query },
        tools: [{ id: "filter", label: ["筛选", "Filter"], icon: "filter", onPress: () => {} }],
        act: { label: ["新建", "New"], icon: "plus", onPress: () => {} },
      }), "width:900px;height:300px");
    });
    await screen.rest();
    const fold = await screen.run(() => {
      const place = document.querySelector<HTMLElement>("#search")!, top = place.querySelector<HTMLElement>(".orbit-page-top")!;
      for (let width = 900; width > 300; width -= 12) {
        place.style.inlineSize = `${width}px`;
        document.fonts.dispatchEvent(new Event("loadingdone"));
        const step = Number(top.dataset.fold);
        if (step >= 1 && step <= 3) return step;
      }
      return 0;
    });
    assert.ok(fold >= 1 && fold <= 3, `the search stands as a magnifier at some width, not at fold ${fold}`);
    const state = () => screen.run(() => {
      const top = document.querySelector<HTMLElement>(".orbit-page-top")!, input = top.querySelector<HTMLInputElement>(".orbit-page-find input")!, chip = top.querySelector<HTMLElement>(".orbit-page-searched .orbit-filter-chip-words");
      return {
        open: top.hasAttribute("data-finding"), field: input.getClientRects().length > 0, here: document.activeElement === input, says: input.value,
        chip: chip?.getClientRects().length ? chip.textContent : null, back: document.activeElement?.matches(".orbit-page-seek button") ?? false,
      };
    });
    const beside = () => screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-page-actions > :not(.orbit-page-find)")].map(one => Math.round(one.getBoundingClientRect().left)));
    const places = await beside();
    const holds = async (now: Awaited<ReturnType<typeof state>>, why: string) => assert.deepEqual([await state(), await beside()], [now, places], why);
    const shut = { open: false, field: false, here: false, chip: null }, wide = { open: true, field: true, here: true, chip: null, back: false };
    await holds({ ...shut, says: "", back: false }, "at rest the search is its magnifier");
    await screen.click(await screen.at(".orbit-page-seek button"));
    await screen.rest();
    await holds({ ...wide, says: "" }, "the magnifier opens the search over the line");
    await screen.type("ship");
    await holds({ ...wide, says: "ship" }, "the words stand in the open search");
    await screen.click(await screen.at(".orbit-page-find > button"));
    await screen.rest();
    await holds({ ...shut, says: "ship", chip: "ship", back: true }, "closing keeps the words, which the chip shows");
    await screen.click(await screen.at(".orbit-page-seek button"));
    await screen.rest();
    await holds({ ...wide, says: "ship" }, "opening again finds the words still there");
    await screen.key("Escape");
    await holds({ ...wide, says: "" }, "Escape empties the search and leaves it open");
    await screen.key("Escape");
    await screen.rest();
    await holds({ ...shut, says: "", back: true }, "a second Escape closes it and gives the magnifier back");
  } },
];
