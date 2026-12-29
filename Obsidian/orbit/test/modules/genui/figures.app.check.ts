import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const note = [
  "# 东滩", "", "| 月份 | 只数 |", "| --- | ---: |", "| 三月 | 12 |", "| 四月 | 37 |", "| 五月 | 18 |", "",
  "```orbit", "numbers: 鸟类观测", "show: sum of 只数", "```", "",
  "```orbit", "chart: 每月只数", "as: lines", "```", "",
  "```orbit", "contents: 目录", "```", "", "## 观测地点", "",
].join("\n");

const session = await openOrbitApp({ name: "genui-figures", deadlineMs: 100_000, seedFiles: { "Birds.md": note } });
const out = process.env["ORBIT_GATE_OUT"];
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), out && join(out, "figures-"));
const ready = () => hand.until("the kernel runs", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running));
const values = (sum: string, last: string) => hand.until("number and chart show the same saved revision", (total, end) => {
  const view = document.querySelector(".workspace-leaf.mod-active .markdown-preview-view");
  return view?.querySelector(".orbit-metric-value")?.textContent?.trim() === total &&
    Boolean(view.querySelector(".orbit-trend-chart")?.textContent?.includes(end)) &&
    Boolean(view.querySelector(".orbit-list-words")?.textContent?.includes("东滩"));
}, sum, last);

await walk(session, hand, "genui-figures", ready, [
  ["the note shows a total, a chart and its own headings", async () => {
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 820, height: 1180, deviceScaleFactor: 1, mobile: false });
    await hand.run(async () => {
      const { app } = window as any;
      await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Birds.md"), { state: { mode: "preview" } });
    });
    await values("67", "18");
    await hand.picture("before");
  }],
  ["saving a changed cell updates both blocks without reopening", async () => {
    await hand.run(async () => {
      const { app } = window as any;
      await app.vault.process(app.vault.getAbstractFileByPath("Birds.md"), (text: string) => text.replace("五月 | 18", "五月 | 29"));
    });
    await values("78", "29");
    await hand.picture("after");
  }],
]);
