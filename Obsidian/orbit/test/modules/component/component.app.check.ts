import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, walk } from "../../e2e/hand.ts";

const shotsArg = appCheckArgs().shots;
const pictures = shotsArg ? join(shotsArg, "component-") : undefined;

const showcaseNote = [
  "# 东滩",
  "",
  "```orbit",
  "items: 本周任务",
  "project: 候鸟手册",
  "order: bogus",
  "```",
  "",
  "```orbit",
  "items: 拼写错误",
  "projct: 候鸟手册",
  "```",
  "",
  "```orbit",
  "mystery: 未知种类",
  "```",
  "",
  "```orbit",
  "report: 月度报告",
  "```",
  "",
  "| 物种 | 数量 |",
  "| --- | ---: |",
  "| 黑腹滨鹬 | 14 |",
  "",
  "```orbit",
  "form: 东滩记录",
  "```",
  "",
  "| 日期 | 备注 |",
  "| --- | --- |",
  "| 2026-12-29 | 晴 |",
  "",
  "```orbit",
  "form: 备注记录",
  "```",
  "",
  "> [!multi-column]",
  ">",
  "> > [!note] 左栏",
  "> > 左侧提示内容",
  ">",
  "> > [!tip] 右栏",
  "> > 右侧提示内容",
  "",
  "末尾正文：",
].join("\n") + "\n";

const hubNote = "# 索引\n\n查看 [[Showcase]]。\n";

const canvasJson = JSON.stringify({
  nodes: [
    {
      id: "card-orbit",
      type: "text",
      x: 0,
      y: 0,
      width: 420,
      height: 260,
      text: "```orbit\nitems: 白板任务\nproject: 候鸟手册\n```",
    },
    {
      id: "file-showcase",
      type: "file",
      file: "Showcase.md",
      x: 480,
      y: 0,
      width: 420,
      height: 360,
    },
  ],
  edges: [],
}, null, 2);

const session = await openOrbitApp({
  name: "component-frame",
  deadlineMs: 160_000,
  seedFiles: {
    "Showcase.md": showcaseNote,
    "Hub.md": hubNote,
    "Board.canvas": canvasJson,
  },
});

await installWith(session.pluginDir, "../../test/modules/component/sample-kinds.ts", "sampleKinds", true);

const hand = new Hand((method, params) => session.host.cdp!.send(method, params), pictures);
const ready = () => hand.until("orbit component runtime is ready", () => {
  const running = (window as any).app?.plugins?.plugins?.orbit?.running;
  return Boolean(running?.orbit);
});

await walk(session, hand, "component-frame", ready, [
  ["reading view shows list, skipped disclosure, wrong block with repair, unknown kind, off-module switch, two forms naming two tables, and multi-column callouts", async () => {
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1180, height: 820, deviceScaleFactor: 1, mobile: false });
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("runtime.switch-module"), { module: "demo-optional", on: false, for: "device" }, { press: orbit.press() });
      await orbit.still();
      const { app } = window as any;
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(app.vault.getAbstractFileByPath("Showcase.md"), { state: { mode: "preview" } });
    });

    await hand.until("all showcase blocks mount in reading view", () => {
      const view = document.querySelector(".markdown-preview-view");
      if (!view) return false;
      const blocks = view.querySelectorAll(".orbit-block");
      const txt = view.textContent ?? "";
      return blocks.length >= 6 && txt.includes("核对东滩数据") && (txt.includes("第 2 张表") || txt.includes("table no. 2"));
    });

    const reading = await hand.run(() => {
      const view = document.querySelector(".markdown-preview-view")!;
      const text = view.textContent ?? "";
      const wrong = view.querySelector(".orbit-block-wrong");
      const fixBtn = view.querySelector<HTMLButtonElement>(".orbit-block-wrong .orbit-block-fix");
      const skipped = view.querySelector(".orbit-disclosure");
      const offModule = [...view.querySelectorAll("[data-orbit-off]")].find(el => /可选报告|Optional report/.test(el.textContent ?? ""));
      const cols = [...view.querySelectorAll<HTMLElement>('.callout[data-callout="multi-column"] > .callout-content > .callout')].map(el => el.getBoundingClientRect());
      const titleDisplay = view.querySelector('.callout[data-callout="multi-column"] > .callout-title')
        ? getComputedStyle(view.querySelector('.callout[data-callout="multi-column"] > .callout-title')!).display
        : "missing";
      return {
        blocks: view.querySelectorAll(".orbit-block").length,
        hasLiveRow: text.includes("核对东滩数据"),
        hasWrong: Boolean(wrong),
        fixLabel: fixBtn?.textContent?.trim() ?? "",
        hasUnknownKind: text.includes("mystery"),
        hasSkipped: Boolean(skipped && /已忽略第 3 行|Line 3 skipped/.test(skipped.textContent ?? "")),
        hasOffModule: Boolean(offModule && /开启|Switch on/.test(offModule.textContent ?? "")),
        hasFirstTableName: /“东滩”下面的表|table under “东滩”/.test(text),
        hasSecondTableName: /“东滩”下面的第 2 张表|table no\. 2 under “东滩”/.test(text),
        titleDisplay,
        sideBySide: cols.length === 2 && Math.abs(cols[0]!.top - cols[1]!.top) <= 4 && cols[1]!.left > cols[0]!.right - 1,
      };
    });
    assert.ok(reading.blocks >= 6, JSON.stringify(reading));
    assert.equal(reading.hasLiveRow, true);
    assert.equal(reading.hasWrong, true);
    assert.match(reading.fixLabel, /project: 候鸟手册/);
    assert.equal(reading.hasUnknownKind, true);
    assert.equal(reading.hasSkipped, true);
    assert.equal(reading.hasOffModule, true);
    assert.equal(reading.hasFirstTableName, true, "first form names first table under heading");
    assert.equal(reading.hasSecondTableName, true, "second form names table no. 2 under heading");
    assert.equal(reading.titleDisplay, "none");
    assert.equal(reading.sideBySide, true, "multi-column callouts stand side by side");
    await hand.picture("1-reading");

    await hand.reach("click repair button on wrong block", () => document.querySelector(".markdown-preview-view .orbit-block-wrong .orbit-block-fix"));
    await hand.until("repaired block renders live list", async () => {
      const text = await (window as any).app.vault.read((window as any).app.vault.getAbstractFileByPath("Showcase.md"));
      return text.includes("items: 拼写错误\nproject: 候鸟手册");
    });
    await hand.picture("2-repaired");
  }],

  ["Live Preview draws blocks and typing 68 letters elsewhere causes 0 redraws", async () => {
    await hand.run(async () => {
      const { app } = window as any;
      const leaf = app.workspace.activeLeaf;
      await leaf.setViewState({ type: "markdown", state: { file: "Showcase.md", mode: "source", source: false } });
    });
    await hand.until("Live Preview renders orbit blocks", () => {
      const editor = document.querySelector(".markdown-source-view.is-live-preview");
      return Boolean(editor && editor.querySelectorAll(".orbit-block").length >= 1 && editor.textContent!.includes("核对东滩数据"));
    });
    await new Promise(done => setTimeout(done, 400));

    const beforeDraws = await hand.run(() => (window as any).__orbitComponentDraws?.["本周任务"] ?? 0);
    assert.ok(beforeDraws >= 1, `expected at least 1 draw before typing, got ${beforeDraws}`);

    await hand.run(() => {
      const { app } = window as any;
      const view = app.workspace.activeLeaf.view;
      const cm = view.editor?.cm;
      const len = cm.state.doc.length;
      cm.focus();
      cm.dispatch({ selection: { anchor: len } });
    });
    await hand.type("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdef");
    await new Promise(done => setTimeout(done, 1200));

    const afterDraws = await hand.run(() => ({
      draws: (window as any).__orbitComponentDraws?.["本周任务"] ?? 0,
      docTail: (window as any).app.workspace.activeLeaf.view.editor.getValue().slice(-80),
    }));
    assert.match(afterDraws.docTail, /abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdef/);
    assert.equal(afterDraws.draws, beforeDraws, `typing 68 letters elsewhere must cause 0 redraws (was ${beforeDraws}, now ${afterDraws.draws})`);
    await hand.picture("3-live-preview");
  }],

  ["the signs of a block stand beside it when one comes near, can be pressed there and lie over nothing it shows", async () => {
    await hand.run(() => { document.querySelector<HTMLElement>(".is-live-preview .cm-scroller")!.scrollTop = 0; });
    await new Promise(done => setTimeout(done, 400));
    const at = await hand.run(() => {
      const { left, top, height } = document.querySelector<HTMLElement>(".is-live-preview .cm-embed-block > .orbit-block")!.getBoundingClientRect();
      return { x: left + 40, y: top + height / 2 };
    });
    await session.host.cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
    await hand.until("the signs show", () => [".orbit-root > .orbit-unfolding-action", ".embed-actions"].every(one => getComputedStyle(document.querySelector(".is-live-preview .cm-embed-block:has(> .orbit-block) " + one)!).opacity === "1"));
    const signs = await hand.run(() => {
      const block = document.querySelector<HTMLElement>(".is-live-preview .cm-embed-block:has(> .orbit-block)")!, edge = block.getBoundingClientRect().right;
      return [".orbit-root > .orbit-unfolding-action", ".edit-block-button"].map(one => {
        const sign = block.querySelector(one)!, { left, top, width, height } = sign.getBoundingClientRect();
        return { beside: left >= edge - 1, found: sign.contains(document.elementFromPoint(left + width / 2, top + height / 2)) };
      });
    });
    assert.deepEqual(signs, [{ beside: true, found: true }, { beside: true, found: true }]);
    await hand.picture("3-signs");
  }],

  ["hover popover renders orbit blocks", async () => {
    await hand.run(async () => {
      const { app } = window as any;
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(app.vault.getAbstractFileByPath("Hub.md"), { state: { mode: "preview" } });
    });
    await hand.until("Hub.md link stands", () => Boolean(document.querySelector(".markdown-preview-view a.internal-link")));
    await hand.run(() => {
      const { app } = window as any;
      const link = document.querySelector<HTMLElement>(".markdown-preview-view a.internal-link")!;
      app.workspace.trigger("hover-link", {
        event: new MouseEvent("mouseover", { bubbles: true, ctrlKey: true, metaKey: true }),
        source: "preview",
        hoverParent: app.workspace.activeLeaf.view,
        targetEl: link,
        linktext: "Showcase",
        sourcePath: "Hub.md",
      });
    });
    await hand.until("hover popover draws orbit block", () => {
      const pop = document.querySelector(".popover.hover-popover");
      return Boolean(pop && pop.querySelector(".orbit-block") && pop.textContent!.includes("核对东滩数据"));
    });
    await hand.picture("4-hover");
  }],

  ["Canvas renders orbit blocks in text card and embedded file card", async () => {
    await hand.run(async () => {
      const { app } = window as any;
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(app.vault.getAbstractFileByPath("Board.canvas"));
    });
    await hand.until("Canvas node renders orbit block", () => {
      const canvas = document.querySelector(".canvas-wrapper");
      return Boolean(canvas && canvas.querySelector(".orbit-block") && canvas.textContent!.includes("白板任务") && canvas.textContent!.includes("核对东滩数据"));
    });
    await hand.picture("5-canvas");
  }],
]);
