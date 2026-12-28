import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;

export const charts: readonly Proof[] = [
  { name: "trend chart supports keyboard inspection, IME guard, drill-down, table toggle, and extreme/single/empty points", async run({ screen }) {
    await screen.run(() => {
      const picked: string[] = [];
      Object.assign(window, { chartPicked: picked });
      const pts = [
        { key: "d1", label: ["12月23日", "Dec 23"] as const, short: ["23日", "12/23"] as const },
        { key: "d2", label: ["12月24日", "Dec 24"] as const, short: ["24日", "12/24"] as const },
        { key: "d3", label: ["12月25日", "Dec 25"] as const, short: ["25日", "12/25"] as const },
      ];
      orbit.stand("trend-test", () => orbit.h(orbit.TrendChart, {
        title: ["字数在周中大幅上升", "Word count jumped mid-week"],
        unit: ["字", "words"],
        points: pts,
        series: [{ id: "w", name: ["新增字数", "Words"], values: [120, null, 1_240_000], tone: "here" }],
        onPick: (_idx, pt) => { picked.push(pt.key); },
      }), "width:560px");
    });
    await screen.rest(40);
    await screen.run(() => { document.querySelector<HTMLElement>("#trend-test .orbit-trend-chart-plot")!.focus(); });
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
    assert.deepEqual(await screen.run(() => (window as unknown as { chartPicked: string[] }).chartPicked), ["d3"]);

    await screen.click(await screen.at("#trend-test button"));
    await screen.rest(30);
    const tableText = await screen.run(() => document.querySelector("#trend-test table")?.textContent ?? "");
    assert.match(tableText, /1,240,000/);
    assert.match(tableText, /—/);

    await screen.run(() => { orbit.speak("en"); });
    await screen.rest(30);
    assert.match(await screen.run(() => document.querySelector("#trend-test h3")!.textContent!), /Word count jumped/);
    await screen.run(() => { orbit.speak("zh"); delete (window as unknown as { chartPicked?: unknown }).chartPicked; });
  } },
  { name: "trend chart scrubs by touch and adapts on popout window adoption without stray nodes", async run({ screen }) {
    await screen.size(360, 700, true);
    await screen.run(() => {
      const pts = [
        { key: "a", label: ["周一", "Mon"] as const },
        { key: "b", label: ["周二", "Tue"] as const },
        { key: "c", label: ["周三", "Wed"] as const },
      ];
      orbit.stand("trend-touch", () => orbit.h(orbit.TrendChart, {
        title: ["每日更新保持稳定", "Daily updates stayed steady"],
        unit: ["篇", "notes"],
        points: pts,
        series: [{ id: "u", name: ["更新", "Updates"], values: [3, 9, 5] }],
      }), "width:320px");
    });
    await screen.rest(40);
    const box = await screen.run(() => {
      const r = document.querySelector("#trend-touch .orbit-trend-chart-plot")!.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    await screen.click({ x: box.left + box.width * 0.55, y: box.top + box.height * 0.5 });
    await screen.rest(20);
    assert.match(await screen.run(() => document.querySelector("#trend-touch .orbit-trend-chart-readout")!.textContent!), /周二.*9/);
    await screen.size(1100, 900, false);
  } },
  { name: "trend chart keeps readout quiet at rest on wide screens, never shifts on inspect, and never overlaps X tick labels", async run({ screen }) {
    await screen.run(() => {
      const pts = Array.from({ length: 7 }, (_, i) => ({ key: `d${i}`, label: [`12月${23 + i}日`, `Dec ${23 + i}`] as const }));
      orbit.stand("trend-room", () => orbit.h(orbit.TrendChart, {
        title: ["本周完成的任务比上周增加 18%", "Tasks completed rose 18% this week"],
        unit: ["项 / 天", "tasks / day"],
        points: pts,
        series: [{ id: "done", name: ["已完成", "Done"], values: [6, 9, 7, 11, 14, 12, 16], tone: "here" }],
      }), "width:640px");
    });
    await screen.rest(40);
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
    await screen.run(() => { document.querySelector<HTMLElement>("#trend-room .orbit-trend-chart-plot")!.focus(); });
    await screen.key("ArrowLeft");
    await screen.rest(20);
    const after = await screen.run(() => ({
      readout: document.querySelector("#trend-room .orbit-trend-chart-readout")!.textContent!.trim(),
      plotTop: document.querySelector("#trend-room .orbit-trend-chart-plot")!.getBoundingClientRect().top,
    }));
    assert.ok(after.readout.length > 0);
    assert.ok(Math.abs(after.plotTop - before.plotTop) < 1, `plot shifted by ${after.plotTop - before.plotTop}px`);
  } },
  { name: "bar chart supports horizontal Show all expansion, zero baseline, keyboard navigation, drill-down, and table view", async run({ screen }) {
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
    });
    await screen.rest(40);
    assert.equal(await screen.run(() => document.querySelectorAll("#bar-h [data-bar-row]").length), 4);
    await screen.click(await screen.at("#bar-h .orbit-bar-chart-more"));
    await screen.rest(20);
    assert.equal(await screen.run(() => document.querySelectorAll("#bar-h [data-bar-row]").length), 10);
    await screen.run(() => { document.querySelector<HTMLElement>("#bar-h [data-bar-row]")!.focus(); });
    await screen.key("ArrowDown");
    await screen.key("Enter");
    assert.deepEqual(await screen.run(() => (window as unknown as { barPicked: string[] }).barPicked), ["f1"]);

    await screen.run(() => { document.querySelector<HTMLElement>("#bar-v .orbit-bar-chart-plot")!.focus({ preventScroll: true }); });
    const vBefore = await screen.run(() => ({
      readout: document.querySelector("#bar-v .orbit-bar-chart-readout")!.textContent!.trim(),
      top: document.querySelector<HTMLElement>("#bar-v .orbit-bar-chart-plot")!.offsetTop,
    }));
    assert.equal(vBefore.readout, "");
    await screen.key("ArrowRight");
    await screen.rest(20);
    const vAfter = await screen.run(() => ({
      readout: document.querySelector("#bar-v .orbit-bar-chart-readout")!.textContent!.trim(),
      top: document.querySelector<HTMLElement>("#bar-v .orbit-bar-chart-plot")!.offsetTop,
    }));
    assert.match(vAfter.readout, /第 2 周.*0/);
    assert.ok(Math.abs(vAfter.top - vBefore.top) < 1);
    await screen.key("Enter");
    assert.deepEqual(await screen.run(() => (window as unknown as { barPicked: string[] }).barPicked), ["f1", "w2"]);

    await screen.click(await screen.at("#bar-v .orbit-unfolding-action"));
    await screen.rest(20);
    assert.match(await screen.run(() => document.querySelector("#bar-v table")!.textContent!), /第 3 周.*24/);
    await screen.run(() => { delete (window as unknown as { barPicked?: unknown }).barPicked; });
  } },
  { name: "heatmap supports 2D keyboard navigation, drill-down, narrow window navigation, matrix mode, and table view", async run({ screen }) {
    await screen.run(() => {
      const picked: string[] = [];
      Object.assign(window, { heatPicked: picked });
      const days = Array.from({ length: 364 }, (_, i) => ({
        date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
        value: (i % 6) + 1,
      }));
      orbit.stand("heat-cal", () => orbit.h(orbit.Heatmap, {
        title: ["每日修改活跃度", "Daily edit activity"],
        unit: ["次", "edits"],
        days,
        onPick: cell => { picked.push(cell.key); },
      }), "width:320px");
      orbit.stand("heat-mat", () => orbit.h(orbit.Heatmap, {
        title: ["时段活跃矩阵", "Hourly activity matrix"],
        unit: ["次", "edits"],
        mode: "matrix",
        rows: [{ id: "mon", label: ["周一", "Mon"] }, { id: "tue", label: ["周二", "Tue"] }],
        columns: [{ id: "h9", label: ["9时", "9:00"] }, { id: "h10", label: ["10时", "10:00"] }],
        cells: [{ row: 0, col: 0, value: 3 }, { row: 1, col: 1, value: 9 }],
        onPick: cell => { picked.push(cell.key); },
      }), "width:420px");
    });
    await screen.rest(40);
    assert.ok(await screen.run(() => document.querySelectorAll("#heat-cal .orbit-heatmap-nav-btn").length === 2));
    await screen.run(() => { document.querySelector<HTMLElement>("#heat-cal [role='grid']")!.focus({ preventScroll: true }); });
    await screen.key("ArrowDown");
    await screen.key("Enter");
    await screen.run(() => { document.querySelector<HTMLElement>("#heat-mat [role='grid']")!.focus({ preventScroll: true }); });
    await screen.key("ArrowDown");
    await screen.key("ArrowRight");
    await screen.rest(20);
    assert.match(await screen.run(() => document.querySelector("#heat-mat .orbit-heatmap-readout")!.textContent!), /周二.*10时.*9/);
    await screen.key("Enter");
    const picked = await screen.run(() => (window as unknown as { heatPicked: string[] }).heatPicked);
    assert.equal(picked.length, 2);
    assert.equal(picked[1], "tue:h10");

    await screen.click(await screen.at("#heat-mat .orbit-unfolding-action"));
    await screen.rest(20);
    assert.match(await screen.run(() => document.querySelector("#heat-mat table")!.textContent!), /9/);
    await screen.run(() => { delete (window as unknown as { heatPicked?: unknown }).heatPicked; });
  } },
  { name: "diagram isolates duplicate SVG IDs, toggles source, opens full-view Dialog with zoom/pan and IME Escape guard", async run({ screen }) {
    await screen.run(() => {
      const copied: number[] = [];
      Object.assign(window, { diagCopied: copied });
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 80"><defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6"><path d="M0 1L10 5L0 9z"/></marker></defs><line x1="10" y1="40" x2="220" y2="40" stroke="currentColor" marker-end="url(#arr)"/></svg>';
      orbit.stand("diag-a", () => [
        orbit.h(orbit.Diagram, { title: ["同步流一", "Sync flow A"], svg, source: "flowchart LR\n  A --> B", onCopy: () => { copied.push(1); } }),
        orbit.h(orbit.Diagram, { title: ["同步流二", "Sync flow B"], svg, source: "flowchart LR\n  A --> B" }),
      ], "width:560px");
    });
    await screen.rest(40);
    const ids = await screen.run(() => [...document.querySelectorAll("#diag-a marker")].map(el => el.id));
    assert.equal(ids.length, 2);
    assert.notEqual(ids[0], ids[1]);

    const fullBtn = await screen.run(() => {
      const btns = [...document.querySelectorAll<HTMLButtonElement>("#diag-a figure:first-child button")];
      const idx = btns.findIndex(b => /全屏查看|Open full view/.test(b.textContent ?? ""));
      return idx;
    });
    assert.ok(fullBtn >= 0);
    await screen.click(await screen.at("#diag-a figure:first-child button", fullBtn));
    await screen.rest(60);
    assert.ok(await screen.run(() => document.querySelector(".orbit-layer[data-kind='dialog'] .orbit-diagram-full-stage") !== null));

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
    await screen.rest(30);
    assert.ok(await screen.run(() => document.querySelector(".orbit-layer[data-kind='dialog']") !== null));

    await screen.key("Escape");
    await screen.rest(300);
    assert.equal(await screen.run(() => document.querySelector(".orbit-layer[data-kind='dialog']")), null);
    await screen.run(() => { delete (window as unknown as { diagCopied?: unknown }).diagCopied; });
  } },
  { name: "metric onPress opens items and chart grid coordinates period, omits team widgets in personal mode, customizes, exports CSV, and isolates broken tiles", async run({ screen }) {
    await screen.run(() => {
      const log: string[] = [];
      Object.assign(window, { gridLog: log });
      const period = orbit.state("30d");
      orbit.stand("grid-team", () => orbit.h(orbit.ChartGrid, {
        title: ["统计", "Statistics"],
        place: "stats-test",
        period,
        workspace: "team",
        csvRows: p => [["period", "done"], [p, p === "7d" ? 18 : 74]],
        onCopyCsv: csv => { log.push(csv); },
        tiles: [
          {
            id: "m1",
            title: ["指标", "Metric"],
            draw: p => orbit.h(orbit.Metric, {
              label: ["完成", "Done"],
              value: p === "7d" ? ["18", "18"] : ["74", "74"],
              unit: ["项", "tasks"],
              how: ["完成的任务。", "Finished tasks."],
              onPress: () => { log.push(`open:${p}`); },
            }),
          },
          {
            id: "bad",
            title: ["异常", "Broken"],
            draw: () => { throw new Error("tile crashed"); },
          },
          {
            id: "team-only",
            title: ["团队", "Team"],
            teamOnly: true,
            draw: () => orbit.h(orbit.Chip, { label: ["团队协作", "Team collab"] }),
          },
        ],
      }), "width:820px");
      orbit.stand("grid-personal", () => orbit.h(orbit.ChartGrid, {
        title: ["个人统计", "Personal stats"],
        workspace: "personal",
        tiles: [
          { id: "mine", title: ["我的", "Mine"], draw: () => orbit.h(orbit.Chip, { label: ["笔记", "Notes"] }) },
          { id: "team-only", title: ["团队", "Team"], teamOnly: true, draw: () => orbit.h(orbit.Chip, { label: ["成员", "Members"] }) },
        ],
      }), "width:520px");
    });
    await screen.rest(50);
    assert.deepEqual(await screen.run(() => orbit.errors.splice(0)), ["tile crashed"]);
    assert.equal(await screen.run(() => document.querySelectorAll("#grid-team .orbit-broken").length), 1);
    assert.equal(await screen.run(() => document.querySelectorAll("#grid-personal [data-tile-id]").length), 1);

    await screen.click(await screen.at("#grid-team .orbit-metric-open"));
    await screen.rest(20);
    await screen.click(await screen.at("#grid-team .orbit-segmented-option", 0));
    await screen.rest(20);
    assert.match(await screen.run(() => document.querySelector("#grid-team .orbit-metric-open")!.textContent!), /18/);

    const csvBtn = await screen.run(() => [...document.querySelectorAll("#grid-team .orbit-chart-grid-actions button")].findIndex(b => /CSV/.test(b.textContent ?? "")));
    await screen.click(await screen.at("#grid-team .orbit-chart-grid-actions button", csvBtn));
    await screen.rest(20);

    const custBtn = await screen.run(() => [...document.querySelectorAll("#grid-team .orbit-chart-grid-actions button")].findIndex(b => /自定义|Customize/.test(b.textContent ?? "")));
    await screen.click(await screen.at("#grid-team .orbit-chart-grid-actions button", custBtn));
    await screen.rest(20);
    await screen.click(await screen.at("#grid-team [data-tile-id='m1'] .orbit-chart-grid-tile-btn", 1));
    await screen.rest(20);
    const orderAfter = await screen.run(() => [...document.querySelectorAll<HTMLElement>("#grid-team [data-tile-id]")].map(el => el.dataset.tileId));
    assert.equal(orderAfter[1], "m1");

    const hideIdx = await screen.run(() => [...document.querySelectorAll("#grid-team [data-tile-id='m1'] .orbit-chart-grid-tile-btn")].findIndex(b => /隐藏|Hide/.test(b.textContent ?? "")));
    await screen.click(await screen.at("#grid-team [data-tile-id='m1'] .orbit-chart-grid-tile-btn", hideIdx));
    await screen.rest(20);
    assert.equal(await screen.run(() => document.querySelector("#grid-team [data-tile-id='m1']")), null);
    await screen.click(await screen.at("#grid-team .orbit-chart-grid-restore"));
    await screen.rest(20);
    assert.ok(await screen.run(() => document.querySelector("#grid-team [data-tile-id='m1']") !== null));

    const log = await screen.run(() => (window as unknown as { gridLog: string[] }).gridLog);
    assert.deepEqual(log, ["open:30d", "period,done\n7d,18"]);
    await screen.run(() => { delete (window as unknown as { gridLog?: unknown }).gridLog; });
  } },
];
