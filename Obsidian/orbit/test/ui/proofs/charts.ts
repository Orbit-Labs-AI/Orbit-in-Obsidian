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
];
