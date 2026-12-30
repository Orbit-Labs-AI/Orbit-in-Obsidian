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
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-page-actions > .orbit-button")].map(button => button.dataset.tone)), ["main", "main"]);
  } },
  { name: "at 1100 px a count on the title line is next to the magnifier, not its empty search area", async run({ screen }) {
    await screen.size(1100, 800);
    await screen.run(() => {
      const { createElement: e, Page, FilterChip, state } = orbit;
      const active = state(false), query = state("");
      orbit.stand("references", () => e(Page, {
        title: ["文献", "References"], counts: e(FilterChip, { label: ["待核实", "Not confirmed"], on: active, count: 2 }),
        find: { label: ["标题、作者或编号", "Title, author or identifier"], value: query },
        tools: [{ id: "lookup", label: ["查询", "Lookup"], icon: "globe", onPress: () => {} }],
        act: { label: ["添加文献", "Add reference"], icon: "plus", onPress: () => {} },
      }), "width:1100px;height:300px");
    });
    await screen.rest();
    const measure = () => screen.run(async () => {
      const field = document.querySelector<HTMLElement>(".orbit-page-field")!;
      await Promise.all(field.getAnimations().map(one => one.finished));
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const title = box(".orbit-page-title"), count = box(".orbit-page-counts > .orbit-filter-chip"), search = field.getBoundingClientRect();
      return { onLine: count.top < title.bottom && title.top < count.bottom, gap: search.left - count.right, width: search.width, tool: box(".orbit-page-tool").left, words: field.querySelector("input")!.value };
    });
    const rest = await measure();
    assert.ok(rest.onLine && rest.gap >= 0 && rest.gap < 24, JSON.stringify(rest));
    await screen.click(await screen.at(".orbit-page-field"));
    await screen.type("quay");
    await screen.rest();
    const writing = await measure();
    assert.ok(writing.onLine && writing.gap >= 0 && writing.gap < 24 && writing.width > 180, JSON.stringify(writing));
    assert.equal(writing.words, "quay");
    assert.equal(writing.tool, rest.tool);
  } },
  { name: "counts without views fit before the signs, move below only when needed and return on widening", async run({ screen }) {
    await screen.run(() => {
      const { createElement: e, Page, FilterChip, state } = orbit, active = state(false);
      orbit.stand("references", () => e(Page, {
        title: ["文献", "References"], counts: e(FilterChip, { label: ["有待进一步核实", "Still to confirm"], on: active, count: 2 }),
        tools: [{ id: "lookup", label: ["查询", "Lookup"], icon: "globe", onPress: () => {} }],
        act: { label: ["添加文献", "Add reference"], icon: "plus", onPress: () => {} },
      }), "width:900px;height:300px");
    });
    const look = async (width: number) => {
      await screen.run(width => { document.getElementById("references")!.style.inlineSize = width + "px"; }, width);
      await screen.rest();
      return screen.run(() => {
        const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const chip = box(".orbit-filter-chip"), title = box(".orbit-page-title"), sign = box(".orbit-page-tool");
        return chip.width && chip.top >= title.bottom ? "below" : chip.width && chip.left >= title.right && chip.right <= sign.left ? "beside" : "missing or colliding";
      });
    };
    assert.equal(await look(900), "beside");
    assert.equal(await look(320), "below");
    assert.equal(await look(900), "beside");
    await screen.size(390, 844, true);
    assert.equal(await look(320), "below", "the phone can still select an inactive filter");
  } },
  { name: "in a phone search the filter menu stays beside the focused field", async run({ screen }) {
    await screen.size(390, 844, true);
    await screen.run(() => {
      const { createElement: e, Page, state } = orbit;
      const query = state("tide");
      orbit.stand("search", () => e(Page, {
        title: ["搜索", "Search"], find: { label: ["搜索笔记", "Search notes"], value: query, stays: true },
        tools: [{ id: "search.filter", label: ["筛选", "Filter"], icon: "list-filter", onPress: () => {} }],
        more: [{ id: "search.open", label: ["打开", "Open"], onPress: () => {} }],
      }), "width:280px;height:320px");
      document.getElementById("search")!.classList.add("orbit-search");
    });
    await screen.rest(100);
    await screen.run(() => document.querySelector<HTMLInputElement>(".orbit-page-find input")!.focus());
    const look = await screen.run(() => {
      const field = document.querySelector(".orbit-page-find")!.getBoundingClientRect();
      const button = document.querySelector(".orbit-page-more button")!, box = button.getBoundingClientRect();
      return { focused: document.activeElement?.matches(".orbit-page-find input"), beside: field.right <= box.left && box.top < field.bottom,
        reachable: button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) };
    });
    assert.deepEqual(look, { focused: true, beside: true, reachable: true });
    await screen.click(await screen.at(".orbit-page-more button"));
    await screen.rest();
    assert.match(await screen.run(() => document.querySelector(".orbit-menu")?.textContent ?? ""), /筛选|Filter/);
  } },
  { name: "where the search field stays, a filter that is on has the row below it to itself", async run({ screen }) {
    await screen.run(() => {
      const { createElement: e, Page, FilterChip, state } = orbit;
      const query = state("tide");
      orbit.stand("search", () => e(Page, {
        title: ["搜索", "Search"], find: { label: ["搜索笔记", "Search notes"], value: query, stays: true },
        tools: [{ id: "search.filter", label: ["筛选", "Filter"], icon: "list-filter", onPress: () => {} }],
        counts: e(FilterChip, { label: ["最近修改在前", "Last changed first"], onRemove: () => {} }),
      }), "width:650px;height:320px");
      document.getElementById("search")!.classList.add("orbit-search");
    });
    for (const width of [900, 650, 280]) {
      await screen.run(width => { document.getElementById("search")!.style.inlineSize = width + "px"; }, width);
      await screen.rest(60);
      const gap = await screen.run(() => {
        const field = document.querySelector(".orbit-page-find")!.getBoundingClientRect(), chip = document.querySelector(".orbit-page-counts > .orbit-filter-chip")!.getBoundingClientRect();
        return chip.width ? chip.top - field.bottom : Number.NaN;
      });
      assert.ok(gap >= 0, `at ${width} px the filter begins ${gap} px below the field`);
    }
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
  { name: "a page at 700 px whose guide sign arrives one frame later keeps its title and folds to the same step as with the sign from the start", async run({ screen }) {
    const look = () => screen.run(() => {
      const top = document.querySelector<HTMLElement>(".orbit-page-top")!;
      const title = top.querySelector<HTMLElement>(".orbit-page-title")!;
      const words = title.querySelector<HTMLElement>(".orbit-button-words") ?? title;
      const range = document.createRange();
      range.selectNodeContents(words);
      return {
        fold: Number(top.dataset.fold ?? 0),
        cut: range.getBoundingClientRect().width > words.getBoundingClientRect().width + 0.01,
        guide: Boolean(top.querySelector<HTMLElement>(".orbit-page-guide")?.getClientRects().length),
        tools: [...top.querySelectorAll<HTMLElement>(".orbit-page-tool")].filter(one => one.getClientRects().length).length,
        more: Boolean(top.querySelector<HTMLElement>(".orbit-page-more")?.getClientRects().length),
      };
    });
    const stand = (id: string, start: boolean) => screen.run((id: string, start: boolean) => {
      orbit.speak("en");
      const { createElement: e, Page, SurfacePlace, state } = orbit;
      const guide = { find: (features: readonly string[]) => (features.includes("proof") ? { page: "proof", section: "page" } : null), open: async () => {} };
      const icon = orbit.host.icon;
      Object.assign(orbit.host, { guide, icon: (name: string) => icon(name === "circle-help" ? "circle-alert" : name) });
      const ready = state(start), query = state(""), layout = state("list"), tick = state(0);
      const tool = (id: string, icon: string, zh: string, en: string) => ({ id, label: [zh, en] as const, icon, onPress: () => {} });
      Object.assign(window, { ready, tick });
      orbit.stand(id, () => {
        void tick.value;
        return e(SurfacePlace.Provider, { value: ready.value ? { kind: "view", features: ["proof"] } : null }, e(Page, {
          title: ["全部任务", "All tasks"],
          turns: [{ id: "view.list", label: ["列表", "List"], icon: "list", onPress: () => {} }],
          views: {
            label: ["布局", "Layout"], value: layout,
            options: [
              { id: "today", label: ["今天", "Today"] }, { id: "list", label: ["列表", "List"] },
              { id: "table", label: ["表格", "Table"] }, { id: "columns", label: ["分栏", "Columns"] },
              { id: "graph", label: ["依赖关系图", "Dependency graph"] },
            ],
          },
          find: { label: ["搜索任务", "Search tasks"], value: query },
          tools: [tool("filter", "list-filter", "筛选", "Filter"), tool("display", "sliders-horizontal", "显示", "Display"), tool("inbox", "inbox", "收件箱", "Inbox"), tool("share", "share-2", "分享", "Share")],
          act: { label: ["添加任务", "Add tasks"], icon: "plus", tone: "main", onPress: () => {} },
          more: [{ id: "refresh", label: ["刷新", "Refresh"], icon: "refresh-cw", onPress: () => {} }],
        }));
      }, "width:700px;height:300px");
    }, id, start);
    await stand("late", false);
    await screen.rest(60);
    const before = await look();
    assert.deepEqual([before.cut, before.guide, before.tools, before.more], [false, false, 4, true], "the title and tools fit before the guide arrives");
    await screen.run(() => { (window as unknown as { ready: { value: boolean } }).ready.value = true; });
    await screen.rest(60);
    const late = await look();
    assert.equal(late.cut, false, "the late guide must not cut off the title");
    assert.equal(late.more, true);
    const counted = await screen.run(() => {
      const top = document.querySelector<HTMLElement>(".orbit-page-top")!;
      const original = document.createRange.bind(document), count = { ranges: 0 };
      document.createRange = () => { count.ranges += 1; return original(); };
      Object.assign(window, { spy: { count, restore: () => { document.createRange = original; } } });
      (window as unknown as { tick: { value: number } }).tick.value += 1;
      return top.dataset.fold;
    });
    await screen.rest(60);
    const unchanged = await screen.run(() => {
      const spy = (window as unknown as { spy: { count: { ranges: number }; restore: () => void } }).spy;
      spy.restore();
      return { ranges: spy.count.ranges, fold: document.querySelector<HTMLElement>(".orbit-page-top")!.dataset.fold };
    });
    assert.deepEqual(unchanged, { ranges: 0, fold: counted }, "a second fold without a change returns early");
    await screen.click(await screen.at(".orbit-page-more button"));
    await screen.rest(40);
    const lines = await screen.run(() => [...document.querySelectorAll(".orbit-layer:not([data-leaving])")].map(one => one.textContent ?? "").join(" "));
    assert.equal(lines.includes("How this works"), !late.guide, "the guide belongs in More only when it does not fit beside the title");
    await screen.key("Escape");
    await screen.rest(40);
    await screen.run(() => { orbit.clear(); });
    await stand("early", true);
    await screen.rest(60);
    const early = await look();
    assert.deepEqual(early, late, "with the guide from the start the page folds to the same step: " + JSON.stringify({ late, early }));
  } },
  { name: "the single search action clears then closes like Escape, and leaving the field keeps the filter", async run({ screen }) {
    await screen.run(() => {
      const { createElement: e, Page, state } = orbit, query = state("");
      orbit.stand("search", () => e(Page, {
        title: ["看板", "Board"],
        find: { label: ["搜索笔记", "Search notes"], value: query },
        tools: [{ id: "filter", label: ["筛选", "Filter"], icon: "filter", onPress: () => {} }],
        act: { label: ["新建", "New"], icon: "plus", onPress: () => {} },
      }, e("button", { id: "result" }, "One result")), "width:900px;height:300px");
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
    const crosses = () => screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-page-find button")].filter(one => one.getClientRects().length).map(one => one.getAttribute("aria-label") ?? one.innerText));
    assert.deepEqual(await crosses(), ["清除搜索"]);
    await screen.click(await screen.at(".orbit-page-find > button"));
    await screen.rest();
    await holds({ ...wide, says: "" }, "the first press clears the field, keeping focus");
    assert.deepEqual(await crosses(), ["关闭搜索"]);
    await screen.click(await screen.at(".orbit-page-find > button"));
    await screen.rest();
    await holds({ ...shut, says: "", back: true }, "the next press returns to the magnifier");
    await screen.click(await screen.at(".orbit-page-seek button"));
    await screen.rest();
    await screen.type("ship");
    await screen.click(await screen.at("#result"));
    await screen.rest();
    await holds({ ...shut, says: "ship", chip: "ship", back: false }, "leaving keeps the words, which the chip shows");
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
