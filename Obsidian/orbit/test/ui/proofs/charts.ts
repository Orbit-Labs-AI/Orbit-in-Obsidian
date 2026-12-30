import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench & { wear(theme: string, size: string): void };

export const charts: readonly Proof[] = [
  { name: "keyboard picks use the selected spark point and the actual weekly columns, not the original days", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("spark", () => orbit.h(orbit.TrendChart, {
        title: ["趋势", "Trend"], variant: "sparkline", selected: "2",
        points: [1, 2, 3].map(i => ({ key: String(i), label: [`第${i}天`, `Day ${i}`] as const })),
        series: [{ id: "items", name: ["项", "Items"], values: [1, 5, 3] }],
        onPick: (index, point) => { document.getElementById("spark")!.dataset.pick = `${index}:${point.key}`; },
      }));
      const bars = Array.from({ length: 120 }, (_, i) => {
        const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
        return { id: date, date, label: [date, date] as const, value: 1 };
      });
      orbit.stand("weeks", () => orbit.h(orbit.BarChart, {
        title: ["按周汇总", "Weekly totals"], orientation: "vertical", bars,
        onPick: (bar, index) => { document.getElementById("weeks")!.dataset.pick = `${index}:${bar.id}:${bar.value}`; },
      }), "width:300px");
    });
    await screen.rest();
    const pick = (id: string) => screen.run((id: string) => document.getElementById(id)!.dataset.pick, id);
    await screen.run(() => document.querySelector<HTMLElement>("#spark [role=img]")!.focus());
    await screen.key("Enter");
    assert.equal(await pick("spark"), "1:2");
    await screen.key("ArrowLeft");
    await screen.key("Enter");
    assert.equal(await pick("spark"), "0:1");
    await screen.run(() => document.querySelector<HTMLElement>("#weeks [role=img]")!.focus());
    await screen.key("ArrowRight");
    await screen.key("Enter");
    assert.equal(await pick("weeks"), "1:2026-01-05:7");
  } },
  { name: "a trend changing from a sparkline to a full plot follows its new width and keeps its data table out of a frozen view", async run({ screen }) {
    await screen.run(() => {
      const full = orbit.state(false), frozen = orbit.state(false);
      orbit.stand("resize-trend", () => [
        orbit.createElement("button", { id: "full-plot", onClick: () => { full.value = true; } }, "Full"),
        orbit.createElement("button", { id: "freeze-plot", onClick: () => { frozen.value = true; } }, "Freeze"),
        orbit.h(orbit.TrendChart, {
          title: ["每天完成的任务", "Completed tasks"], unit: ["任务", "tasks"],
          points: [1, 2, 3].map(i => ({ key: String(i), label: [`第${i}天`, `Day ${i}`] as const })),
          series: [{ id: "tasks", name: ["任务", "Tasks"], values: [3, 5, 2] }],
          variant: full.value ? "line" : "sparkline", frozen: frozen.value,
        }),
      ], "width:560px");
    });
    await screen.rest();
    assert.ok(await screen.run(() => !!document.querySelector("#resize-trend .orbit-trend-chart-spark-plot")));
    await screen.click(await screen.at("#full-plot"));
    await screen.rest();
    const width = () => screen.run(() => document.querySelector<SVGSVGElement>("#resize-trend svg.orbit-trend-chart-svg")!.viewBox.baseVal.width);
    assert.equal(await width(), 560);
    assert.equal(await screen.run(() => document.querySelector("#resize-trend .orbit-trend-chart-unit")?.textContent ?? ""), "");
    await screen.run(() => { document.getElementById("resize-trend")!.style.width = "300px"; });
    await screen.rest();
    assert.equal(await width(), 300);
    await screen.click(await screen.at("#resize-trend .orbit-unfolding-action"));
    await screen.rest();
    assert.equal(await screen.run(() => document.querySelectorAll("#resize-trend tbody tr").length), 3);
    await screen.click(await screen.at("#freeze-plot"));
    await screen.rest();
    assert.equal(await width(), 300);
    assert.equal(await screen.run(() => document.querySelectorAll("#resize-trend section :is(button, table, [tabindex])").length), 0);
  } },
  { name: "an unfinished day stays an open point, not a fall to zero from the only completed day", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("running", () => orbit.h(orbit.TrendChart, {
        title: ["字数", "Words"], unit: ["字", "words"],
        points: Array.from({ length: 30 }, (_, index) => index === 29
          ? { key: "today", label: ["今天（统计中）", "Today so far"] as const, running: true }
          : { key: String(index), label: [String(index), String(index)] as const }),
        series: [{ id: "w", name: ["字数", "Words"], values: [...Array(28).fill(null), 210, 0] }],
      }), "width:720px");
    });
    await screen.rest(100);
    const marks = await screen.run(() => {
      const svg = document.querySelector("#running .orbit-trend-chart-svg")!;
      const trace = svg.querySelector('path[stroke-width="2"][fill="none"]');
      return { falling: trace?.getAttribute("d")?.includes("L") ?? false,
        open: svg.querySelectorAll('path[fill="var(--orbit-ground)"][stroke]').length,
        solid: svg.querySelectorAll('g[opacity] > path:not([fill="none"]):not([fill="var(--orbit-ground)"])').length };
    });
    assert.deepEqual(marks, { falling: false, open: 1, solid: 1 });
  } },
  { name: "trend chart shows starting point on focus, guards IME and Alt keys, marks selected, formats fractions/percent/hours, and toggles table", async run({ screen }) {
    await screen.run(() => {
      const picked: string[] = [];
      Object.assign(window, { chartPicked: picked });
      const pts = [
        { key: "d1", label: ["12月23日", "Dec 23"] as const, short: ["23日", "12/23"] as const },
        { key: "d2", label: ["12月24日", "Dec 24"] as const, short: ["24日", "12/24"] as const },
        { key: "d3", label: ["12月25日", "Dec 25"] as const, short: ["25日", "12/25"] as const },
        { key: "d4", label: ["12月26日", "Dec 26"] as const, short: ["26日", "12/26"] as const },
      ];
      orbit.stand("trend-test", () => orbit.h(orbit.TrendChart, {
        title: ["字数在周中大幅上升", "Word count jumped mid-week"],
        unit: ["字", "words"],
        points: pts,
        selected: "d2",
        series: [{ id: "w", name: ["新增字数", "Words"], values: [120, 420, null, 1_240_000], tone: "here" }],
        onPick: (_idx, pt) => { picked.push(pt.key); },
      }), "width:560px");
      orbit.stand("trend-frac", () => [
        orbit.h(orbit.TrendChart, {
          title: ["准时率", "On-time rate"],
          points: pts,
          series: [{ id: "r", name: ["率", "Rate"], values: [0.62, 0.71, 0.88, 0.96] }],
        }),
        orbit.h(orbit.TrendChart, {
          title: ["微小变化", "Tiny rate"],
          points: pts,
          series: [{ id: "t", name: ["率", "Rate"], values: [0.01, 0.02, 0.03, 0.04] }],
        }),
        orbit.h(orbit.TrendChart, {
          title: ["通过比例", "Pass percent"],
          format: "percent",
          points: pts,
          series: [{ id: "p", name: ["比例", "Share"], values: [0.25, 0.5, 0.75, 0.96] }],
        }),
        orbit.h(orbit.TrendChart, {
          title: ["平均耗时", "Average hours"],
          format: "hours",
          points: pts,
          series: [{ id: "h", name: ["耗时", "Time"], values: [1.5, 2.25, 3, 2.5] }],
        }),
      ], "width:560px");
    });
    await screen.rest(50);

    assert.equal(await screen.run(() => document.querySelector("#trend-test .orbit-trend-chart-unit")?.textContent), "字");
    assert.ok(await screen.run(() => document.querySelector("#trend-test .orbit-trend-chart-selected-line") !== null));
    await screen.run(() => { document.querySelector<HTMLElement>("#trend-test .orbit-trend-chart-plot")!.focus(); });
    await screen.rest(20);
    assert.match(await screen.run(() => document.querySelector("#trend-test .orbit-trend-chart-readout")!.textContent!), /12月24日.*420/);
    await screen.key("Alt+ArrowRight");
    await screen.rest(20);
    assert.match(await screen.run(() => document.querySelector("#trend-test .orbit-trend-chart-readout")!.textContent!), /12月24日.*420/);

    await screen.key("Home");
    await screen.rest(20);
    assert.match(await screen.run(() => document.querySelector("#trend-test .orbit-trend-chart-readout")!.textContent!), /12月23日.*120/);

    await screen.compose("ni");
    await screen.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 229 });
    await screen.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", windowsVirtualKeyCode: 13 });
    await screen.compose("");
    assert.deepEqual(await screen.run(() => (window as unknown as { chartPicked: string[] }).chartPicked), []);

    await screen.key("End");
    await screen.rest(20);
    assert.match(await screen.run(() => document.querySelector("#trend-test .orbit-trend-chart-readout")!.textContent!), /1,240,000/);
    await screen.key("Enter");
    assert.deepEqual(await screen.run(() => (window as unknown as { chartPicked: string[] }).chartPicked), ["d4"]);

    await screen.click(await screen.at("#trend-test button"));
    await screen.rest(30);
    const tableInfo = await screen.run(() => ({
      text: document.querySelector("#trend-test table")?.textContent ?? "",
      sel: document.querySelector("#trend-test tr[data-selected]")?.textContent ?? "",
    }));
    assert.match(tableInfo.text, /1,240,000/);
    assert.match(tableInfo.text, /—/);
    assert.match(tableInfo.sel, /12月24日/);

    const fracCheck = await screen.run(() => {
      const charts = [...document.querySelectorAll("#trend-frac section.orbit-trend-chart")];
      const ticksOf = (el: Element) => [...el.querySelectorAll("text.orbit-trend-chart-tick[data-axis='y']")]
        .map(t => t.textContent!.trim());
      return {
        rateEnd: charts[0]!.querySelector("text.orbit-trend-chart-end")?.textContent ?? "",
        tinyTicks: ticksOf(charts[1]!),
        pctTicks: ticksOf(charts[2]!),
        hourEnd: charts[3]!.querySelector("text.orbit-trend-chart-end")?.textContent ?? "",
      };
    });
    assert.match(fracCheck.rateEnd, /^0\.96$/);
    assert.equal(new Set(fracCheck.tinyTicks).size, fracCheck.tinyTicks.length, JSON.stringify(fracCheck.tinyTicks));
    assert.ok(fracCheck.tinyTicks.some(t => t.includes("0.02") || t.includes("0.01")), JSON.stringify(fracCheck.tinyTicks));
    assert.ok(fracCheck.pctTicks.every(t => t.endsWith("%")), JSON.stringify(fracCheck.pctTicks));
    assert.match(fracCheck.hourEnd, /^2\.5 小时$/);

    await screen.run(() => { orbit.speak("en"); });
    await screen.rest(30);
    assert.match(await screen.run(() => document.querySelector("#trend-test h3")!.textContent!), /Word count jumped/);
    await screen.run(() => { orbit.speak("zh"); delete (window as unknown as { chartPicked?: unknown }).chartPicked; });
  } },
  { name: "real touch tap picks points in trend, bar, and heatmap with readout retained, and trend adapts in a real popout window", async run({ screen, popout }) {
    await screen.size(360, 800, true);
    await screen.run(() => {
      const got: string[] = [];
      Object.assign(window, { touchGot: got });
      const pts = [1, 2, 3, 4, 5].map(i => ({ key: `k${i}`, label: [`第${i}天`, `Day ${i}`] as const }));
      orbit.stand("t-touch", () => orbit.h(orbit.TrendChart, {
        title: ["趋势", "Trend"],
        points: pts,
        series: [{ id: "a", name: ["甲", "A"], values: [3, 9, 5, 2, 7] }],
        onPick: (i: number) => { got.push(`trend:${i}`); },
      }), "width:320px");
      orbit.stand("b-touch", () => orbit.h(orbit.BarChart, {
        title: ["柱", "Bars"],
        orientation: "vertical",
        bars: pts.map((p, i) => ({ id: p.key, label: p.label, value: i + 2 })),
        onPick: bar => { got.push(`bar:${bar.id}`); },
      }), "width:320px");
      orbit.stand("m-touch", () => orbit.h(orbit.Heatmap, {
        title: ["格", "Cells"],
        mode: "matrix",
        rows: pts.map(p => ({ id: p.key, label: p.label })),
        columns: pts.map(p => ({ id: p.key, label: p.label })),
        cells: [{ row: 1, col: 1, value: 4 }],
        onPick: cell => { got.push(`heat:${cell.key}`); },
      }), "width:320px");
    });
    await screen.rest(80);
    for (const [id, sel, idx, ro, expectPrefix] of [
      ["t-touch", ".orbit-trend-chart-plot", 0, ".orbit-trend-chart-readout", "trend:"],
      ["b-touch", ".orbit-bar-chart-plot", 0, ".orbit-bar-chart-readout", "bar:"],
      ["m-touch", "rect", 6, ".orbit-heatmap-readout", "heat:"],
    ] as const) {
      const at = await screen.at(`#${id} ${sel}`, idx);
      await screen.touch("touchStart", at);
      await screen.rest(40);
      await screen.touch("touchEnd");
      await screen.rest(120);
      const after = await screen.run((id: string, ro: string) => ({
        readout: document.querySelector(`#${id} ${ro}`)?.textContent?.trim() ?? "",
        picked: (window as unknown as { touchGot: string[] }).touchGot.splice(0),
      }), id, ro);
      assert.ok(after.readout.length > 0, `${id} lost readout after touchEnd`);
      assert.ok(after.picked.some(p => p.startsWith(expectPrefix)), `${id} did not pick on touch tap: ${JSON.stringify(after.picked)}`);
    }
    await screen.size(1100, 900, false);

    const other = await popout();
    await screen.run(() => {
      const pts = [1, 2, 3, 4, 5].map(i => ({ key: `p${i}`, label: [`第${i}天`, `Day ${i}`] as const }));
      orbit.stand("pop-trend", () => orbit.h(orbit.TrendChart, {
        title: ["弹出趋势", "Popout trend"],
        points: pts,
        series: [{ id: "a", name: ["甲", "A"], values: [3, 9, 5, 2, 7] }],
      }), "width:560px", (window as unknown as { other: Window }).other.document);
    });
    await other.rest(160);
    const beforeBox = await other.run(() => document.querySelector("#pop-trend svg.orbit-trend-chart-svg")?.getAttribute("viewBox") ?? "");
    await other.run(() => { document.querySelector<HTMLElement>("#pop-trend")!.style.width = "300px"; });
    await other.rest(200);
    const afterBox = await other.run(() => document.querySelector("#pop-trend svg.orbit-trend-chart-svg")?.getAttribute("viewBox") ?? "");
    assert.ok(beforeBox.startsWith("0 0 560 "), `before viewBox: ${beforeBox}`);
    assert.ok(afterBox.startsWith("0 0 300 "), `after viewBox: ${afterBox}`);
    await screen.run(() => { delete (window as unknown as { touchGot?: unknown }).touchGot; });
  } },
  { name: "trend chart stays quiet at rest, moves long series names above plot without clipping, and scales text at 20 px even at 230 px", async run({ screen }) {
    await screen.run(() => {
      const pts = Array.from({ length: 7 }, (_, i) => ({ key: `d${i}`, label: [`12月${23 + i}日`, `Dec ${23 + i}`] as const }));
      orbit.stand("trend-room", () => orbit.h(orbit.TrendChart, {
        title: ["本周完成的任务比上周增加 18%", "Tasks completed rose 18% this week"],
        unit: ["项 / 天", "tasks / day"],
        points: pts,
        series: [{ id: "done", name: ["已完成", "Done"], values: [6, 9, 7, 11, 14, 12, 16], tone: "here" }],
      }), "width:640px");
      const longName = "核对 2026 年秋季环志数据里缺少环号的记录并补上来源说明";
      orbit.stand("trend-long", () => orbit.h(orbit.TrendChart, {
        title: ["长系列名", "Long series name"],
        points: pts.slice(0, 3),
        series: [
          { id: "a", name: [longName, longName], values: [1, 4, 6] },
          { id: "b", name: ["短", "Short"], values: [2, 3, 4] },
        ],
      }), "width:560px");
    });
    await screen.rest(50);
    const before = await screen.run(() => ({
      readout: document.querySelector("#trend-room .orbit-trend-chart-readout")!.textContent!.trim(),
      plotTop: document.querySelector("#trend-room .orbit-trend-chart-plot")!.getBoundingClientRect().top,
      ticks: [...document.querySelectorAll("#trend-room text.orbit-trend-chart-tick")]
        .filter(el => el.getAttribute("y") && Number(el.getAttribute("y")) > 180)
        .map(el => { const r = el.getBoundingClientRect(); return { text: el.textContent!, left: r.left, right: r.right }; }),
    }));
    assert.equal(before.readout, "");
    for (let i = 1; i < before.ticks.length; i += 1) {
      assert.ok(before.ticks[i]!.left >= before.ticks[i - 1]!.right + 4, `X ticks collided: ${JSON.stringify(before.ticks)}`);
    }
    const longCheck = await screen.run(() => {
      const svg = document.querySelector("#trend-long .orbit-trend-chart-svg")!.getBoundingClientRect();
      const texts = [...document.querySelectorAll("#trend-long svg text")].map(e => ({ t: e.textContent!, b: e.getBoundingClientRect() }));
      const cut = texts.filter(a => a.b.left < svg.left - 1 || a.b.right > svg.right + 1).map(a => a.t);
      const legend = document.querySelector("#trend-long .orbit-trend-chart-legend")?.textContent ?? "";
      return { cut, legend };
    });
    assert.deepEqual(longCheck.cut, []);
    assert.match(longCheck.legend, /核对 2026 年秋季环志数据里缺少环号的记录并补上来源说明/);

    await screen.run(() => { document.querySelector<HTMLElement>("#trend-room .orbit-trend-chart-plot")!.focus(); });
    await screen.rest(20);
    const after = await screen.run(() => ({
      readout: document.querySelector("#trend-room .orbit-trend-chart-readout")!.textContent!.trim(),
      plotTop: document.querySelector("#trend-room .orbit-trend-chart-plot")!.getBoundingClientRect().top,
    }));
    assert.ok(after.readout.length > 0);
    assert.ok(Math.abs(after.plotTop - before.plotTop) < 1, `plot shifted by ${after.plotTop - before.plotTop}px`);

    await screen.run(() => {
      orbit.wear("orbit-light", "20");
      const pts = [1, 2, 3, 4, 5].map(i => ({ key: `k${i}`, label: [`第${i}`, `P${i}`] as const }));
      orbit.stand("trend-230", () => orbit.h(orbit.TrendChart, {
        title: ["窄屏大字", "Narrow large text"],
        points: pts,
        series: [{ id: "a", name: ["甲", "A"], values: [3, 9, 5, 2, 7] }],
      }), "width:230px");
    });
    await screen.rest(80);
    const drawnPx = await screen.run(() => {
      const e = document.querySelector("#trend-230 svg text") as SVGGraphicsElement;
      return parseFloat(getComputedStyle(e).fontSize) * e.getScreenCTM()!.a;
    });
    assert.ok(drawnPx >= 15.5, `expected >= 15.5px at body 20px, got ${drawnPx}`);
    await screen.run(() => { orbit.wear("orbit-light", "16"); });
  } },
  { name: "bar chart supports stacked parts, negative bars below zero, focus-on-first, wrapped labels, 90 non-overlapping columns, and week/month binning", async run({ screen }) {
    await screen.run(() => {
      const picked: string[] = [];
      Object.assign(window, { barPicked: picked });
      const items = Array.from({ length: 10 }, (_, i) => ({
        id: `f${i}`,
        label: [`目录 ${i + 1}`, `Folder ${i + 1}`] as const,
        value: i === 9 ? 0 : (10 - i) * 5,
      }));
      orbit.stand("bar-h", () => orbit.h(orbit.BarChart, {
        title: ["目录 1 的更新最多", "Folder 1 has the most updates"],
        unit: ["篇", "notes"],
        bars: items,
        limit: 4,
        onPick: item => { picked.push(item.id); },
      }), "width:520px");
      orbit.stand("bar-v", () => orbit.h(orbit.BarChart, {
        title: ["第 3 周完成量最高", "Week 3 finished the most"],
        unit: ["项", "tasks"],
        orientation: "vertical",
        bars: [
          { id: "w1", label: ["第 1 周", "Week 1"], value: 8 },
          { id: "w2", label: ["第 2 周", "Week 2"], value: 0 },
          { id: "w3", label: ["第 3 周", "Week 3"], value: 24 },
        ],
        onPick: item => { picked.push(item.id); },
      }), "width:520px");
      const stackedBars = [
        { id: "s1", label: ["第 1 周", "Week 1"] as const, value: 15, parts: [{ id: "me", name: ["成员", "Member"] as const, value: 10, tone: "ink" as const }, { id: "ai", name: ["Agent", "Agent"] as const, value: 5, tone: "ai" as const }] },
        { id: "s2", label: ["第 2 周", "Week 2"] as const, value: 20, parts: [{ id: "me", name: ["成员", "Member"] as const, value: 12, tone: "ink" as const }, { id: "ai", name: ["Agent", "Agent"] as const, value: 8, tone: "ai" as const }] },
      ];
      orbit.stand("bar-stack", () => [
        orbit.h(orbit.BarChart, { title: ["堆叠竖柱", "Stacked vertical"], unit: ["篇", "notes"], orientation: "vertical", bars: stackedBars }),
        orbit.h(orbit.BarChart, { title: ["堆叠横柱", "Stacked horizontal"], unit: ["篇", "notes"], orientation: "horizontal", bars: stackedBars }),
      ], "width:520px");
      orbit.stand("bar-neg", () => [
        orbit.h(orbit.BarChart, { title: ["净变化横", "Net H"], unit: ["项", "tasks"], orientation: "horizontal", bars: [{ id: "a", label: ["写作", "Writing"], value: 12 }, { id: "b", label: ["数据", "Data"], value: -7 }] }),
        orbit.h(orbit.BarChart, { title: ["净变化竖", "Net V"], unit: ["项", "tasks"], orientation: "vertical", bars: [{ id: "a", label: ["写作", "Writing"], value: 12 }, { id: "b", label: ["数据", "Data"], value: -7 }] }),
      ], "width:520px");
      const d90 = Array.from({ length: 90 }, (_, i) => ({ id: `d${i}`, label: [`${(i % 30) + 1}日`, `Day ${i}`] as const, value: 3 + ((i * 7) % 11) }));
      orbit.stand("bar-d90", () => orbit.h(orbit.BarChart, { title: ["每日完成，近 90 天", "90 days"], orientation: "vertical", bars: d90 }), "width:340px");
      const dated120 = Array.from({ length: 120 }, (_, i) => {
        const iso = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
        return { id: iso, date: iso, label: [iso, iso] as const, value: 2 + (i % 5) };
      });
      orbit.stand("bar-binned", () => orbit.h(orbit.BarChart, { title: ["120 天自动按周汇总", "120 days binned"], unit: ["篇", "notes"], orientation: "vertical", bars: dated120 }), "width:300px");
      const long = "核对 2026 年秋季环志数据里缺少环号的记录并补上来源说明";
      orbit.stand("bar-names", () => orbit.h(orbit.BarChart, {
        title: ["按项目", "By project"],
        orientation: "vertical",
        bars: Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, label: [long + i, `Project ${i}`] as const, value: 4 + i })),
      }), "width:560px");
    });
    await screen.rest(80);

    assert.equal(await screen.run(() => document.querySelectorAll("#bar-h [data-bar-row]").length), 4);
    await screen.click(await screen.at("#bar-h .orbit-bar-chart-more"));
    await screen.rest(20);
    assert.equal(await screen.run(() => document.querySelectorAll("#bar-h [data-bar-row]").length), 10);
    await screen.run(() => { document.querySelector<HTMLElement>("#bar-h [data-bar-row]")!.focus(); });
    await screen.key("ArrowDown");
    await screen.key("Enter");
    assert.deepEqual(await screen.run(() => (window as unknown as { barPicked: string[] }).barPicked), ["f1"]);

    const vBefore = await screen.run(() => ({
      readout: document.querySelector("#bar-v .orbit-bar-chart-readout")!.textContent!.trim(),
      top: document.querySelector<HTMLElement>("#bar-v .orbit-bar-chart-plot")!.offsetTop,
    }));
    assert.equal(vBefore.readout, "");
    await screen.run(() => { document.querySelector<HTMLElement>("#bar-v .orbit-bar-chart-plot")!.focus({ preventScroll: true }); });
    await screen.rest(20);
    const vOnFocus = await screen.run(() => ({
      readout: document.querySelector("#bar-v .orbit-bar-chart-readout")!.textContent!.trim(),
      top: document.querySelector<HTMLElement>("#bar-v .orbit-bar-chart-plot")!.offsetTop,
    }));
    assert.match(vOnFocus.readout, /第 1 周.*8/);
    assert.ok(Math.abs(vOnFocus.top - vBefore.top) < 1);
    await screen.key("ArrowRight");
    await screen.rest(20);
    assert.match(await screen.run(() => document.querySelector("#bar-v .orbit-bar-chart-readout")!.textContent!), /第 2 周.*0/);
    await screen.key("Enter");
    assert.deepEqual(await screen.run(() => (window as unknown as { barPicked: string[] }).barPicked), ["f1", "w2"]);

    const extra = await screen.run(() => {
      const rects90 = [...document.querySelectorAll("#bar-d90 svg rect")].map(e => e.getBoundingClientRect());
      const overlap90 = rects90.filter((b, i) => i > 0 && b.left < rects90[i - 1]!.right - 0.1).length;
      const svgNames = document.querySelector("#bar-names .orbit-bar-chart-svg")!.getBoundingClientRect();
      const textsNames = [...document.querySelectorAll("#bar-names svg text")].map(e => ({ t: e.textContent!, b: e.getBoundingClientRect() }));
      const overNames: string[] = [], cutNames: string[] = [];
      textsNames.forEach((a, i) => {
        if (a.b.left < svgNames.left - 1 || a.b.right > svgNames.right + 1) cutNames.push(a.t);
        for (const c of textsNames.slice(i + 1)) {
          if (a.b.left < c.b.right - 1 && c.b.left < a.b.right - 1 && a.b.top < c.b.bottom - 1 && c.b.top < a.b.bottom - 1) overNames.push(`${a.t} x ${c.t}`);
        }
      });
      const negRects = [...document.querySelectorAll("#bar-neg section:nth-child(2) svg rect")].map(e => e.getBoundingClientRect());
      return {
        stackVRects: document.querySelectorAll("#bar-stack section:first-child svg rect").length,
        stackHSegs: document.querySelectorAll("#bar-stack section:nth-child(2) .orbit-bar-chart-seg").length,
        negHText: document.querySelector("#bar-neg section:first-child .orbit-bar-chart-list")!.textContent!,
        negBelowPos: negRects[1]!.bottom > negRects[0]!.bottom + 4,
        overlap90,
        count90: rects90.length,
        binnedUnit: document.querySelector("#bar-binned .orbit-bar-chart-unit")!.textContent!,
        binnedCols: document.querySelectorAll("#bar-binned svg rect").length,
        overNames,
        cutNames,
      };
    });
    assert.equal(extra.stackVRects, 4);
    assert.equal(extra.stackHSegs, 4);
    assert.match(extra.negHText, /−7/);
    assert.equal(extra.negBelowPos, true);
    assert.equal(extra.count90, 90);
    assert.equal(extra.overlap90, 0);
    assert.match(extra.binnedUnit, /按周汇总/);
    assert.ok(extra.binnedCols >= 17 && extra.binnedCols <= 20, String(extra.binnedCols));
    assert.deepEqual(extra.overNames, []);
    assert.deepEqual(extra.cutNames, []);

    await screen.click(await screen.at("#bar-binned .orbit-unfolding-action"));
    await screen.rest(20);
    assert.equal(await screen.run(() => document.querySelectorAll("#bar-binned tbody tr").length), 120);
    await screen.run(() => { delete (window as unknown as { barPicked?: unknown }).barPicked; });
  } },
  { name: "heatmap exposes complete scrollable tables, ARIA rows/gridcells, every matrix column named without overlap, null/instead days, selected, negative values, and bad-input alerts", async run({ screen }) {
    await screen.run(() => {
      const picked: string[] = [];
      Object.assign(window, { heatPicked: picked });
      const days = Array.from({ length: 364 }, (_, i) => {
        const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
        if (i === 360) return { date, value: null };
        if (i === 361) return { date, value: null, instead: { value: 4, unit: ["篇笔记", "notes"] as const } };
        return { date, value: (i % 6) + 1 };
      });
      orbit.stand("heat-cal", () => orbit.h(orbit.Heatmap, {
        title: ["一年的修改", "A year of edits"],
        unit: ["次", "edits"],
        days,
        selected: days[362]!.date,
        onPick: cell => { picked.push(cell.key); },
      }), "width:700px");
      const wd = ["一", "二", "三", "四", "五", "六", "日"].map((d, i) => ({ id: `d${i}`, label: [`周${d}`, `Day ${i}`] as const }));
      const hrs = Array.from({ length: 24 }, (_, i) => ({ id: `h${i}`, label: [`${i}时`, `${i}:00`] as const, short: [String(i), String(i)] as const }));
      const punch = wd.flatMap((_, r) => hrs.map((_, c) => ({ row: r, col: c, value: c >= 13 ? 5 : 1 })));
      orbit.stand("heat-punch", () => orbit.h(orbit.Heatmap, {
        title: ["多数修改在下午", "Most edits in afternoon"],
        unit: ["次", "edits"],
        mode: "matrix",
        rows: wd,
        columns: hrs,
        cells: punch,
      }), "width:700px");
      const people = ["林澈", "沈以宁", "Marta Okafor", "周牧远", "AlphainO", "Alphainfix", "Chen Yu", "王小明"].map((n, i) => ({ id: `m${i}`, label: [n, n] as const }));
      orbit.stand("heat-pairs", () => orbit.h(orbit.Heatmap, {
        title: ["谁和谁一起写", "Who writes with whom"],
        mode: "matrix",
        rows: people,
        columns: people,
        cells: people.map((_, i) => ({ row: i, col: (i + 1) % 8, value: i === 0 ? -7 : i + 1 })),
        selected: { row: 1, col: 2 },
        onPick: cell => { picked.push(cell.key); },
      }), "width:560px");
      const many = Array.from({ length: 60 }, (_, i) => ({ id: `x${i}`, label: [`成员${i}`, `Member ${i}`] as const }));
      orbit.stand("heat-many", () => orbit.h(orbit.Heatmap, {
        title: ["六十人", "Sixty"],
        mode: "matrix",
        rows: many.slice(0, 5),
        columns: many,
        cells: [{ row: 0, col: 0, value: 1 }],
      }), "width:340px");
      orbit.stand("heat-bad", () => [
        orbit.h(orbit.Heatmap, { title: ["坏日期", "Bad date"], days: [{ date: "2026/12/01", value: 3 }] }),
        orbit.h(orbit.Heatmap, { title: ["缺行列", "No axes"], mode: "matrix", days: [{ date: "2026-12-01", value: 3 }] }),
      ], "width:420px");
    });
    await screen.rest(80);

    const { nodes } = await screen.send("Accessibility.getFullAXTree") as { nodes: { ignored?: boolean; role?: { value: string } }[] };
    const roles = nodes.filter(n => !n.ignored).map(n => n.role?.value);
    assert.ok(roles.includes("grid"));
    assert.ok(roles.includes("row"), "AXTree must expose row nodes");
    assert.ok(roles.includes("gridcell"), "AXTree must expose gridcell nodes");

    const geom = await screen.run(() => {
      const checkSvg = (id: string) => {
        const svg = document.querySelector(`#${id} .orbit-heatmap-svg`)!.getBoundingClientRect();
        const texts = [...document.querySelectorAll(`#${id} svg text`)].map(e => ({ t: e.textContent!, b: e.getBoundingClientRect() }));
        const over: string[] = [], cut: string[] = [];
        texts.forEach((a, i) => {
          if (a.b.left < svg.left - 1 || a.b.right > svg.right + 1 || a.b.top < svg.top - 1 || a.b.bottom > svg.bottom + 1) cut.push(a.t);
          for (const c of texts.slice(i + 1)) {
            if (a.b.left < c.b.right - 1 && c.b.left < a.b.right - 1 && a.b.top < c.b.bottom - 1 && c.b.top < a.b.bottom - 1) over.push(`${a.t} x ${c.t}`);
          }
        });
        return { count: texts.length, over, cut };
      };
      return {
        pairs: checkSvg("heat-pairs"),
        manyCell: document.querySelector("#heat-many rect")!.getBoundingClientRect().width,
        calUnmeasured: document.querySelector("#heat-cal rect[data-state='unmeasured']") !== null,
        calInstead: document.querySelector("#heat-cal rect[data-instead]") !== null,
        calSelected: document.querySelector("#heat-cal rect[data-selected]") !== null,
        pairsSelected: document.querySelector("#heat-pairs rect[data-selected]") !== null,
        pairsNeg: document.querySelector("#heat-pairs rect[data-negative]") !== null,
        badAlerts: [...document.querySelectorAll("#heat-bad [role='alert']")].map(e => e.textContent!.trim()),
      };
    });
    assert.equal(geom.pairs.count, 8);
    assert.deepEqual(geom.pairs.over, []);
    assert.deepEqual(geom.pairs.cut, []);
    assert.ok(geom.manyCell >= 14, `cell width too small: ${geom.manyCell}`);
    assert.equal(geom.calUnmeasured, true);
    assert.equal(geom.calInstead, true);
    assert.equal(geom.calSelected, true);
    assert.equal(geom.pairsSelected, true);
    assert.equal(geom.pairsNeg, true);
    assert.equal(geom.badAlerts.length, 2);

    await screen.click(await screen.at("#heat-punch .orbit-unfolding-action"));
    await screen.click(await screen.at("#heat-cal .orbit-unfolding-action"));
    await screen.click(await screen.at("#heat-pairs .orbit-unfolding-action"));
    await screen.rest(40);
    const tables = await screen.run(() => ({
      punchHeads: document.querySelectorAll("#heat-punch thead th").length,
      punchHasFive: document.querySelector("#heat-punch tbody")!.textContent!.includes("5"),
      calRows: document.querySelectorAll("#heat-cal tbody tr").length,
      calText: document.querySelector("#heat-cal tbody")!.textContent!,
      pairsNegText: document.querySelector("#heat-pairs tbody")!.textContent!,
    }));
    assert.equal(tables.punchHeads, 25);
    assert.equal(tables.punchHasFive, true);
    assert.equal(tables.calRows, 364);
    assert.match(tables.calText, /未记录/);
    assert.match(tables.calText, /4 篇笔记/);
    assert.match(tables.pairsNegText, /−7/);
    await screen.run(() => { delete (window as unknown as { heatPicked?: unknown }).heatPicked; });
  } },
  { name: "diagram preserves foreignObject labels with <br>, shows FailedState on invalid SVG, sanitizes links/images/styles, bounds zoom, enforces readability floor, and updates open full view live", async run({ screen }) {
    await screen.run(() => {
      const copied: number[] = [];
      Object.assign(window, { diagCopied: copied });
      const mermaidSvg = '<svg xmlns="http://www.w3.org/2000/svg" id="m1" viewBox="0 0 600 180"><style>#m1 .nodeLabel{color:var(--orbit-ink)}</style><defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6"><path d="M0 1L10 5L0 9z"/></marker></defs><g><rect x="10" y="20" width="160" height="60"/><foreignObject x="20" y="30" width="140" height="40"><div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel">发布<br>到团队</span></div></foreignObject></g><line x1="170" y1="50" x2="260" y2="50" stroke="currentColor" marker-end="url(#arr)"/><text x="270" y="55">原版</text></svg>';
      const liveSvg = orbit.state(mermaidSvg);
      Object.assign(window, { liveDiagSvg: liveSvg });
      orbit.stand("diag-live", () => [
        orbit.h(orbit.Diagram, { title: ["同步流一", "Sync flow A"], svg: liveSvg.value, source: "flowchart LR\n  A --> B", onCopy: () => { copied.push(1); } }),
        orbit.createElement("p", { id: "diag-after" }, "下一段正文"),
      ], "width:640px");
      orbit.stand("diag-author", () => orbit.h(orbit.Diagram, {
        title: ["作者样式", "Author styles"],
        svg: '<svg xmlns="http://www.w3.org/2000/svg" class="flowchart" viewBox="0 0 120 40"><style>.special rect{stroke:blue!important}</style><g class="node special" data-look="neo"><rect width="24" height="24"/><circle cx="72" cy="20" r="10" style="stroke:red;filter:opacity(0.8)"/></g></svg>',
      }), "width:320px");
      orbit.stand("diag-bad", () => orbit.h(orbit.Diagram, { title: ["损坏图", "Broken"], svg: "<svg><broken" }), "width:420px");
      orbit.stand("diag-unsafe", () => orbit.h(orbit.Diagram, {
        title: ["来源不明", "Untrusted"],
        svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40"><style>body{outline:3px solid red}</style><a href="javascript:window.hacked=1"><text x="5" y="20">点我</text></a><a href="https://example.com"><text x="50" y="20">外链</text></a><image href="http://192.0.2.1/x.png" width="5" height="5"/></svg>',
      }), "width:320px");
      const steps = Array.from({ length: 12 }, (_, i) => `<g><rect x="${i * 150}" y="10" width="130" height="50" fill="none" stroke="currentColor"/><text font-size="14" x="${i * 150 + 10}" y="40">步骤 ${i}</text></g>`).join("");
      orbit.stand("diag-wide", () => orbit.h(orbit.Diagram, {
        title: ["十二步", "Twelve steps"],
        svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1800 70">${steps}</svg>`,
      }), "width:320px");
    });
    await screen.rest(80);

    assert.deepEqual(await screen.run(() => {
      const rect = getComputedStyle(document.querySelector("#diag-author .node rect")!);
      const circle = getComputedStyle(document.querySelector("#diag-author .node circle")!);
      return [rect.stroke, circle.stroke, circle.filter];
    }), ["rgb(0, 0, 255)", "rgb(255, 0, 0)", "opacity(0.8)"]);
    const checks = await screen.run(() => ({
      foWords: document.querySelector("#diag-live .orbit-diagram-holder foreignObject")?.textContent?.trim() ?? "",
      hasBr: document.querySelector("#diag-live .orbit-diagram-holder foreignObject br") !== null,
      badAlert: document.querySelector("#diag-bad [role='alert']")?.textContent?.trim() ?? "",
      badLink: document.querySelector("#diag-unsafe a")?.getAttribute("href"),
      goodLink: document.querySelectorAll("#diag-unsafe a")[1]?.getAttribute("href"),
      remoteImg: document.querySelector("#diag-unsafe image"),
      bodyOutline: getComputedStyle(document.body).outlineStyle,
      widePx: (() => {
        const t = document.querySelector("#diag-wide .orbit-diagram-svg text") as SVGGraphicsElement;
        return 14 * t.getScreenCTM()!.a;
      })(),
    }));
    assert.equal(checks.foWords, "发布到团队");
    assert.equal(checks.hasBr, true);
    assert.ok(checks.badAlert.length > 0);
    assert.equal(checks.badLink, null);
    assert.equal(checks.goodLink, "https://example.com");
    assert.equal(checks.remoteImg, null);
    assert.equal(checks.bodyOutline, "none");
    assert.ok(checks.widePx >= 10, `wide diagram text shrank to ${checks.widePx}px`);

    await screen.click(await screen.at("#diag-unsafe a"));
    await screen.rest(40);
    assert.equal(await screen.run(() => (window as unknown as { hacked?: unknown }).hacked ?? null), null);

    const pressDiag = async (word: string) => {
      const idx = await screen.run((w: string) => [...document.querySelectorAll<HTMLButtonElement>("#diag-live button")].findIndex(b => (b.textContent ?? "").includes(w)), word);
      assert.ok(idx >= 0, `missing button ${word}`);
      await screen.click(await screen.at("#diag-live button", idx));
      await screen.rest(40);
    };
    await pressDiag("放大");
    await pressDiag("放大");
    await pressDiag("放大");
    const zoomBox = await screen.run(() => {
      const vp = document.querySelector("#diag-live .orbit-diagram-viewport")!.getBoundingClientRect();
      const fig = document.querySelector("#diag-live figure")!.getBoundingClientRect();
      const after = document.querySelector("#diag-after")!.getBoundingClientRect();
      return { overflow: getComputedStyle(document.querySelector("#diag-live .orbit-diagram-viewport")!).overflow, vpBottom: vp.bottom, figBottom: fig.bottom, afterTop: after.top };
    });
    assert.equal(zoomBox.overflow, "auto");
    assert.ok(zoomBox.vpBottom <= zoomBox.afterTop + 1, `viewport overlapped next paragraph: ${JSON.stringify(zoomBox)}`);

    await pressDiag("全屏");
    await screen.rest(60);
    assert.match(await screen.run(() => document.querySelector(".orbit-diagram-full-canvas")!.textContent!), /原版/);
    await screen.run(() => {
      const s = (window as unknown as { liveDiagSvg: { value: string } }).liveDiagSvg;
      s.value = s.value.replace("原版", "深色更新版");
    });
    await screen.rest(80);
    assert.match(await screen.run(() => document.querySelector(".orbit-diagram-full-canvas")!.textContent!), /深色更新版/);

    await screen.run(() => { document.querySelector<HTMLElement>(".orbit-diagram-full-stage")!.focus(); });
    await screen.key("=");
    await screen.rest(20);
    assert.equal(await screen.run(() => document.querySelector(".orbit-diagram-full-zoom-label")!.textContent), "130%");
    await screen.key("0");
    await screen.rest(20);
    assert.equal(await screen.run(() => document.querySelector(".orbit-diagram-full-zoom-label")!.textContent), "100%");

    await screen.compose("zhong");
    await screen.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 229 });
    await screen.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", windowsVirtualKeyCode: 27 });
    await screen.compose("");
    assert.ok(await screen.run(() => document.querySelector(".orbit-layer[data-kind='dialog']") !== null));
    await screen.key("Escape");
    await screen.rest(40);
    assert.equal(await screen.run(() => document.querySelector(".orbit-layer[data-kind='dialog']")), null);
    await screen.run(() => { delete (window as unknown as { diagCopied?: unknown; liveDiagSvg?: unknown }).diagCopied; delete (window as unknown as { liveDiagSvg?: unknown }).liveDiagSvg; });
  } },
  { name: "diagram is frameless with one quiet sign at rest, reveals toolbar on focus, opens menu on touch, and fits Mermaid labels on the ground with flat outlines in both views", async run({ screen }) {
    await screen.run(() => {
      const example = orbit.stock.find(one => one.declaration.id === "diagram")!.examples[0]!;
      const Show = orbit.component({ id: "diag-show", name: ["", ""], purpose: ["", ""], role: "group", props: {}, words: {}, keys: [], states: {} }, ui => () => example.draw(ui.ground, ui.life));
      orbit.stand("diag-centre", () => orbit.createElement(Show, {}), "width:760px");
    });
    await screen.rest(80);

    const rest = await screen.run(() => {
      const fig = document.querySelector("#diag-centre figure.orbit-diagram")!;
      const bar = document.querySelector("#diag-centre .orbit-diagram-bar")!;
      const cue = document.querySelector("#diag-centre .orbit-diagram-cue")!;
      return {
        border: getComputedStyle(fig).borderTopWidth,
        bg: getComputedStyle(fig).backgroundColor,
        barOpacity: getComputedStyle(bar).opacity,
        cueOpacity: getComputedStyle(cue).opacity,
      };
    });
    assert.equal(rest.border, "0px");
    assert.equal(rest.bg, "rgba(0, 0, 0, 0)");
    assert.equal(rest.barOpacity, "0");
    assert.equal(rest.cueOpacity, "1");

    const focused = await screen.run(() => {
      const bar = document.querySelector("#diag-centre .orbit-diagram-bar")!;
      const cue = document.querySelector("#diag-centre .orbit-diagram-cue")!;
      bar.querySelector("button")!.focus();
      for (const transition of [...bar.getAnimations(), ...cue.getAnimations()]) transition.finish();
      return { barOpacity: getComputedStyle(bar).opacity, cueOpacity: getComputedStyle(cue).opacity };
    });
    assert.equal(focused.barOpacity, "1");
    assert.equal(focused.cueOpacity, "0");

    await screen.key("ArrowRight");
    await screen.key("ArrowRight");
    await screen.key("ArrowRight");
    await screen.key("Enter");
    await screen.rest(40);
    assert.ok(await screen.run(() => document.querySelector("#diag-centre pre.orbit-diagram-source") !== null));
    await screen.key("Enter");
    await screen.rest(40);
    assert.equal(await screen.run(() => document.querySelector("#diag-centre pre.orbit-diagram-source")), null);

    const measureDiagram = (sel: string) => screen.run((sel: string) => {
      const svg = document.querySelector(sel + " .orbit-diagram-svg");
      if (!svg) return { total: 0, issues: ["missing svg"] };
      const issues: string[] = [];
      const probe = document.createElement("span");
      svg.parentElement!.append(probe);
      probe.style.backgroundColor = "var(--orbit-ground)";
      probe.style.color = "var(--orbit-pen)";
      const ground = getComputedStyle(probe).backgroundColor, pen = getComputedStyle(probe).color;
      probe.remove();
      for (const label of svg.querySelectorAll(".edgeLabel p, span.edgeLabel, .labelBkg")) {
        const paint = getComputedStyle(label).backgroundColor;
        if (paint !== ground) issues.push(`${label.localName} paints ${paint} instead of ${ground}`);
      }
      for (const shape of svg.querySelectorAll(".node > .label-container")) {
        const { stroke, filter } = getComputedStyle(shape);
        if (stroke !== pen || filter !== "none") issues.push(`${shape.localName} paints ${stroke}, ${filter} instead of ${pen}`);
      }
      let total = 0;
      for (const fo of svg.querySelectorAll("foreignObject")) {
        const text = fo.textContent?.replace(/\s+/g, " ").trim() ?? "";
        if (!text) continue;
        total += 1;
        const foR = fo.getBoundingClientRect();
        const p = (fo.querySelector("p") ?? fo.firstElementChild ?? fo) as HTMLElement;
        const range = document.createRange();
        range.selectNodeContents(p);
        const textR = range.getBoundingClientRect();
        if (textR.right - foR.right > 1 || foR.left - textR.left > 1 || textR.bottom - foR.bottom > 1 || foR.top - textR.top > 1) {
          issues.push(`${text}: [${Math.round(foR.left - textR.left)}, ${Math.round(textR.right - foR.right)}, ${Math.round(foR.top - textR.top)}, ${Math.round(textR.bottom - foR.bottom)}]`);
        }
      }
      return { total, issues };
    }, sel);

    for (const [theme, sz] of [["orbit-light", "16"], ["orbit-light", "20"], ["orbit-dark", "16"], ["orbit-dark", "20"], ["default-dark", "16"], ["default-light", "16"]] as const) {
      await screen.run((t: string, z: string) => { orbit.wear(t, z); }, theme, sz);
      await screen.rest(60);
      const inline = await measureDiagram("#diag-centre");
      assert.equal(inline.total, 4);
      assert.deepEqual(inline.issues, [], `inline ${theme} ${sz}: ${JSON.stringify(inline.issues)}`);
      const fullIdx = await screen.run(() => [...document.querySelectorAll<HTMLButtonElement>("#diag-centre button")].findIndex(b => (b.textContent ?? "").includes("全屏")));
      await screen.click(await screen.at("#diag-centre button", fullIdx));
      await screen.rest(80);
      const full = await measureDiagram(".orbit-diagram-full-canvas");
      assert.equal(full.total, 4);
      assert.deepEqual(full.issues, [], `full ${theme} ${sz}: ${JSON.stringify(full.issues)}`);
      await screen.key("Escape");
      await screen.rest(40);
    }
    await screen.run(() => { orbit.wear("orbit-light", "16"); });

    await screen.size(360, 800, true);
    await screen.rest(80);
    await screen.run(() => {
      const example = orbit.stock.find(one => one.declaration.id === "diagram")!.examples[0]!;
      const Show = orbit.component({ id: "diag-show-t", name: ["", ""], purpose: ["", ""], role: "group", props: {}, words: {}, keys: [], states: {} }, ui => () => example.draw(ui.ground, ui.life));
      orbit.stand("diag-touch", () => orbit.createElement(Show, {}), "width:320px");
    });
    await screen.rest(80);
    assert.equal(await screen.run(() => document.querySelectorAll("#diag-touch .orbit-diagram-tools button").length), 1);
    const btnAt = await screen.at("#diag-touch .orbit-diagram-tools button");
    await screen.touch("touchStart", btnAt);
    await screen.rest(30);
    await screen.touch("touchEnd");
    await screen.rest(120);
    const menuItems = await screen.run(() => [...document.querySelectorAll(".orbit-layer[data-kind='menu'] [role='menuitem']")].map(e => e.textContent!.trim()));
    assert.ok(menuItems.some(t => t.includes("全屏")), JSON.stringify(menuItems));
    assert.ok(menuItems.some(t => t.includes("复制图片")), JSON.stringify(menuItems));
    assert.ok(menuItems.some(t => t.includes("放大")), JSON.stringify(menuItems));
    assert.ok(menuItems.some(t => t.includes("查看源码")), JSON.stringify(menuItems));
    assert.ok(menuItems.some(t => t.includes("编辑源码")), JSON.stringify(menuItems));
    const srcIdx = menuItems.findIndex(t => t.includes("查看源码"));
    const srcAt = await screen.at(".orbit-layer[data-kind='menu'] [role='menuitem']", srcIdx);
    await screen.touch("touchStart", srcAt);
    await screen.rest(20);
    await screen.touch("touchEnd");
    await screen.rest(80);
    assert.ok(await screen.run(() => document.querySelector("#diag-touch pre.orbit-diagram-source") !== null));
    await screen.size(1100, 900, false);
  } },
  { name: "the number of a metric opens what it counts", async run({ screen }) {
    await screen.run(() => {
      const opened: string[] = [];
      Object.assign(window, { metricOpened: opened });
      orbit.stand("metric-test", () => orbit.h(orbit.Metric, {
        label: ["完成", "Done"],
        value: ["18", "18"],
        unit: ["项", "tasks"],
        how: ["完成的任务。", "Finished tasks."],
        onPress: () => { opened.push("done"); },
      }), "width:240px");
    });
    await screen.rest(40);
    await screen.click(await screen.at("#metric-test .orbit-metric-open"));
    await screen.rest(20);
    assert.deepEqual(await screen.run(() => (window as unknown as { metricOpened: string[] }).metricOpened), ["done"]);
    await screen.run(() => { delete (window as unknown as { metricOpened?: unknown }).metricOpened; });
  } },
];
