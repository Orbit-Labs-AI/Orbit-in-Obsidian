import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";

describe("component frame drawing in Chrome", () => {
  let files: Awaited<ReturnType<typeof serve>>;
  let chrome: Awaited<ReturnType<typeof openChrome>>;
  let screen: Screen;

  before(async () => {
    files = await serve();
    chrome = await openChrome();
    screen = await chrome.page(`${files.url}/test/ui/gallery/index.html?bare`);
    await screen.size(720, 800);
    for (let turn = 0; turn < 100; turn += 1) {
      if (await screen.run(() => "orbit" in window)) break;
      await new Promise(done => setTimeout(done, 50));
    }
  });

  after(async () => {
    await screen?.close().catch(() => {});
    await chrome?.close().catch(() => {});
    files?.close();
  });

  test("list ticks run action with Undo without opening detail, row clicks open detail, context rows stay quiet, and one-centre styling holds", { tags: ["component.block"] }, async () => {
    await screen.size(720, 800);
    await screen.run(async () => {
      const orbit = (window as any).orbit;
      orbit.clear();
      const load = (p: string): Promise<any> => import(p);
      const { drawBlock } = await load("/src/modules/component/draw/index.ts");
      const log: { runs: string[]; goes: string[]; undos: number; undoHadEvent: boolean } = { runs: [], goes: [], undos: 0, undoHadEvent: false };
      const shown = {
        title: "本周任务",
        says: "共 2 条任务",
        notes: ["已按截止时间排序"],
        parts: [{
          part: "list",
          head: "任务",
          facts: ["截止时间"],
          statusSaid: false,
          groups: [{
            name: null,
            count: 3,
            rows: [
              { id: "p1", text: "候鸟手册（父任务）", level: 0, state: null, status: "", facts: [], context: true },
              {
                id: "t1",
                text: "核对东滩数据",
                level: 1,
                state: "open",
                status: "open",
                facts: [{ text: "已逾期", tone: "late" }],
                tick: { does: "task.finish", with: { tasks: ["task:t1"] } },
                open: { does: "detail.open", with: { item: "task:t1" } },
              },
              {
                id: "t2",
                text: "整理观测表",
                level: 1,
                state: "done",
                status: "done",
                facts: [{ text: "今天" }],
                tick: { does: "task.reopen", with: { tasks: ["task:t2"] } },
                open: { does: "detail.open", with: { item: "task:t2" } },
              },
            ],
          }],
          more: { count: 4, act: { does: "board.open", with: {} } },
        }],
      };
      const frame = {
        here: { note: "Notes/A.md", archived: false, workspace: "alone", me: "ada", myAgents: [], today: "2026-12-29", language: "zh", nameOf: (k: string) => k },
        draft: { id: null, values: {}, state: "typing" },
        keep() {},
        drop() {},
        ready(act: any) { return { ...act, on: { file: "Notes/A.md", since: "v1", at: "/b1", text: "tasks: 本周任务" }, says: "已完成任务" }; },
        async run(act: any) {
          log.runs.push(act.does);
          return {
            done: true,
            says: "已完成“核对东滩数据”",
            undo: async (event: unknown) => { log.undos += 1; log.undoHadEvent = Boolean(event); return { done: true, says: "已撤销" }; },
          };
        },
        go(act: any) { log.goes.push(`${act.does}:${JSON.stringify(act.with)}`); },
        jump() {},
      };
      orbit.stand("list-demo", (ground: any) => {
        return orbit.h(orbit.Native, {
          mount(root: HTMLElement) { root.classList.add("orbit-block"); },
        }) && drawBlock({
          shown,
          frame,
          findings: [],
          placeKey: "Notes/A.md:list",
          onOutcome(says: string, undoAct?: (event: unknown) => Promise<unknown>) {
            orbit.toast(ground, {
              key: `demo:${says}`,
              text: [says, says],
              ...(undoAct ? { action: { label: ["撤销", "Undo"], onPress: (from: any) => void undoAct(from.event) } } : {}),
            });
          },
        });
      }, "width:660px;padding:12px");
      document.querySelector("#list-demo")!.classList.add("orbit-block");
      (window as any).__listLog = log;
    });
    await screen.rest(60);

    const structure = await screen.run(() => {
      const box = document.querySelector<HTMLElement>("#list-demo")!;
      const style = getComputedStyle(box);
      const ticks = box.querySelectorAll(".orbit-component-tick");
      const ctx = box.querySelector(".orbit-component-context");
      return {
        borderTop: style.borderTopWidth,
        bg: style.backgroundColor,
        shadow: style.boxShadow,
        overflow: box.scrollWidth > box.clientWidth + 1,
        tickCount: ticks.length,
        hasContext: Boolean(ctx?.textContent?.includes("候鸟手册")),
        title: box.querySelector(".orbit-block-title")?.textContent ?? "",
        foot: box.querySelector(".orbit-block-below")?.textContent ?? "",
      };
    });
    assert.equal(structure.borderTop, "0px", "block has no outer border frame");
    assert.equal(structure.bg, "rgba(0, 0, 0, 0)", "block has transparent background");
    assert.equal(structure.shadow, "none", "block has no drop shadow");
    assert.equal(structure.overflow, false, "no horizontal overflow");
    assert.equal(structure.tickCount, 2, "context parent row has no checkbox; two task rows do");
    assert.equal(structure.hasContext, true, "parent context row is rendered");
    assert.equal(structure.title, "本周任务");
    assert.match(structure.foot, /已按截止时间排序/);

    await screen.click(await screen.at("#list-demo .orbit-component-tick", 0));
    await screen.rest(80);
    const afterTick = await screen.run(() => ({
      log: (window as any).__listLog,
      toast: document.querySelector(".orbit-toast-text")?.textContent ?? "",
      hasUndo: Boolean([...document.querySelectorAll("button")].find(b => b.textContent?.includes("撤销"))),
    }));
    assert.deepEqual(afterTick.log.runs, ["task.finish"]);
    assert.deepEqual(afterTick.log.goes, [], "clicking checkbox must not trigger detail.open");
    assert.match(afterTick.toast, /已完成“核对东滩数据”/);
    assert.equal(afterTick.hasUndo, true);

    const undoPt = await screen.run(() => {
      const btn = [...document.querySelectorAll<HTMLElement>("button")].find(b => b.textContent?.includes("撤销"))!;
      const r = btn.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await screen.click(undoPt);
    await screen.rest(50);
    assert.equal(await screen.run(() => (window as any).__listLog.undos), 1);
    assert.equal(await screen.run(() => (window as any).__listLog.undoHadEvent), true, "toast Undo forwards click event to PressOutcome.undo");

    const rowPt = await screen.run(() => {
      const line = [...document.querySelectorAll<HTMLElement>("#list-demo .orbit-list-line")].find(el => el.textContent?.includes("核对东滩数据"))!;
      const words = line.querySelector<HTMLElement>(".orbit-list-words")!;
      const r = words.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await screen.click(rowPt);
    await screen.rest(50);
    const afterRow = await screen.run(() => (window as any).__listLog);
    assert.equal(afterRow.runs.length, 1, "clicking row text does not toggle checkbox");
    assert.equal(afterRow.goes.length, 1);
    assert.match(afterRow.goes[0], /detail.open/);

    const ctxPt = await screen.run(() => {
      const ctx = document.querySelector<HTMLElement>("#list-demo .orbit-component-context")!;
      const r = ctx.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await screen.click(ctxPt);
    await screen.rest(40);
    assert.equal(await screen.run(() => (window as any).__listLog.goes.length), 1, "clicking context row does not open detail");

    const morePt = await screen.run(() => {
      const btn = [...document.querySelectorAll<HTMLElement>("#list-demo button")].find(b => b.textContent?.includes("还有 4 项"))!;
      const r = btn.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await screen.click(morePt);
    await screen.rest(40);
    assert.match(await screen.run(() => (window as any).__listLog.goes.at(-1)), /board.open/);
  });

  test("wrong lines render wavy mark and repair button with Undo; skipped findings fold into a disclosure below the block", { tags: ["component.check"] }, async () => {
    await screen.size(720, 800);
    await screen.run(async () => {
      const orbit = (window as any).orbit;
      orbit.clear();
      const load = (p: string): Promise<any> => import(p);
      const { drawWrong } = await load("/src/modules/component/wrong.ts");
      const { drawBlock } = await load("/src/modules/component/draw/index.ts");
      const { repaired } = await load("/src/shared/block/write.ts");

      const source = orbit.state("items: 候鸟检查\nprojct: 候鸟手册");
      const here = { note: "Notes/A.md", archived: false, workspace: "alone", me: "ada", myAgents: [], today: "2026-12-29", language: "zh", nameOf: (k: string) => k };
      const wrongFindings = [{
        line: 2,
        from: 0,
        to: 6,
        code: "name",
        level: "wrong",
        says: { en: "Unknown line projct.", zh: "没有“projct”这一行，是 project 吗？" },
        repair: { lines: [{ line: 2, to: "project: 候鸟手册" }] },
      }];
      orbit.stand("wrong-demo", (ground: any) => {
        const cur = source.value;
        if (cur.includes("project:")) {
          return orbit.h(orbit.Native, {
            key: "fixed",
            mount(root: HTMLElement) { root.textContent = `FIXED:${cur}`; },
          });
        }
        return drawWrong({
          source: cur,
          findings: wrongFindings,
          here,
          async onRepair(repair: any) {
            const before = source.peek();
            source.value = repaired(before, [repair]);
            orbit.toast(ground, {
              key: "repair-toast",
              text: ["已按建议修改。", "Updated as suggested."],
              action: { label: ["撤销", "Undo"], onPress: () => { source.value = before; } },
            });
          },
        });
      }, "width:660px;padding:12px");

      const skippedRepairs: string[] = [];
      const frame = {
        here,
        draft: { id: null, values: {}, state: "typing" },
        keep() {}, drop() {}, ready: (a: any) => ({ ...a, on: { file: "", since: "", at: "", text: "" }, says: "" }),
        async run() { return { done: false, why: "failed", says: "" }; },
        go() {}, jump() {},
      };
      orbit.stand("skipped-demo", () => drawBlock({
        shown: { title: "本周动态", says: "共 0 条", empty: "暂无记录", parts: [] },
        frame,
        findings: [{
          line: 3,
          from: 7,
          to: 12,
          code: "value",
          level: "skipped",
          says: { en: "Unknown order bogus.", zh: "不认识排序方式“bogus”。" },
          repair: { lines: [{ line: 3, to: null }] },
        }],
        placeKey: "Notes/A.md:skipped",
        async onRepair(repair: any) { skippedRepairs.push(JSON.stringify(repair)); },
      }), "width:660px;padding:12px");
      (window as any).__wrongState = { source, skippedRepairs };
    });
    await screen.rest(60);

    const wrongView = await screen.run(() => ({
      summary: document.querySelector("#wrong-demo .orbit-block-summary")?.textContent ?? "",
      marked: document.querySelector("#wrong-demo .orbit-block-line.is-wrong em")?.textContent ?? "",
      fixBtn: document.querySelector("#wrong-demo .orbit-block-fix")?.textContent ?? "",
    }));
    assert.match(wrongView.summary, /第 2 行/);
    assert.equal(wrongView.marked, "projct");
    assert.equal(wrongView.fixBtn, "改成“project: 候鸟手册”");

    await screen.click(await screen.at("#wrong-demo .orbit-block-fix"));
    await screen.rest(60);
    assert.match(await screen.run(() => document.querySelector("#wrong-demo")?.textContent ?? ""), /FIXED:items: 候鸟检查\nproject: 候鸟手册/);

    const undoPt = await screen.run(() => {
      const btn = [...document.querySelectorAll<HTMLElement>("button")].find(b => b.textContent?.includes("撤销"))!;
      const r = btn.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await screen.click(undoPt);
    await screen.rest(60);
    assert.equal(await screen.run(() => (window as any).__wrongState.source.peek()), "items: 候鸟检查\nprojct: 候鸟手册");

    const skippedBefore = await screen.run(() => {
      const disc = document.querySelector("#skipped-demo .orbit-disclosure")!;
      const toggle = disc.querySelector("button")!;
      return { title: toggle.textContent ?? "", expanded: toggle.getAttribute("aria-expanded"), body: !!disc.querySelector(".orbit-disclosure-body") };
    });
    assert.match(skippedBefore.title, /已忽略第 3 行/);
    assert.deepEqual([skippedBefore.expanded, skippedBefore.body], ["false", false], "the folded body is not mounted");

    await screen.click(await screen.at("#skipped-demo .orbit-disclosure button"));
    await screen.rest(60);
    const skippedAfter = await screen.run(() => ({
      expanded: document.querySelector("#skipped-demo .orbit-disclosure button")!.getAttribute("aria-expanded"),
      text: document.querySelector("#skipped-demo .orbit-block-skipped")?.textContent ?? "",
      fixBtn: document.querySelector("#skipped-demo .orbit-block-fix")?.textContent ?? "",
    }));
    assert.equal(skippedAfter.expanded, "true");
    assert.match(skippedAfter.text, /第 3 行：不认识排序方式“bogus”/);
    assert.equal(skippedAfter.fixBtn, "删掉这一行");

    await screen.click(await screen.at("#skipped-demo .orbit-block-fix"));
    await screen.rest(40);
    assert.equal(await screen.run(() => (window as any).__wrongState.skippedRepairs.length), 1);
  });

  test("off-module block renders one quiet line with text-coloured switch-on button and no icon, filled button, or open settings", { tags: ["component.block", "component.kinds"] }, async () => {
    await screen.size(720, 800);
    await screen.run(async () => {
      const orbit = (window as any).orbit;
      orbit.clear();
      const load = (p: string): Promise<any> => import(p);
      const { drawOffModule } = await load("/src/modules/component/wrong.ts");
      const calls: { id: string; input: unknown; hasPress: boolean }[] = [];
      const stay = {
        may: () => ({ yes: true }),
        call: async (op: any, input: unknown, opts?: any) => {
          calls.push({ id: op.id, input, hasPress: Boolean(opts?.press) });
          return { out: {} };
        },
      };
      const fakeScreen = { pressed: () => ({ token: "gesture-1" }) };
      const off = {
        kind: { name: "report", words: { en: "Report", zh: "报告" } },
        module: { of: { id: "demo-optional", name: { en: "Optional report", zh: "可选报告" } }, state: "off" },
      };
      orbit.stand("off-demo", () => drawOffModule(off, stay, fakeScreen), "width:660px;padding:12px");
      (window as any).__offCalls = calls;
    });
    await screen.rest(60);

    const text = await screen.run(() => document.querySelector("#off-demo")?.textContent ?? "");
    assert.match(text, /报告/);
    assert.match(text, /可选报告/);

    const look = await screen.run(() => {
      const root = document.querySelector<HTMLElement>("#off-demo")!;
      const buttons = [...root.querySelectorAll<HTMLButtonElement>("button")];
      const switchBtn = buttons.find(b => b.textContent?.includes("开启"))!;
      const r = switchBtn.getBoundingClientRect();
      return {
        buttonCount: buttons.length,
        hasIcon: Boolean(root.querySelector("svg, .orbit-icon, .orbit-empty-state")),
        hasMainButton: Boolean(root.querySelector('button[data-tone="main"]')),
        hasOpenSettings: /打开设置|Open settings/.test(root.textContent ?? ""),
        tone: switchBtn.getAttribute("data-tone"),
        pt: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
      };
    });
    assert.equal(look.buttonCount, 1);
    assert.equal(look.hasIcon, false);
    assert.equal(look.hasMainButton, false);
    assert.equal(look.hasOpenSettings, false);
    assert.equal(look.tone, "quiet");

    await screen.click(look.pt);
    await screen.rest(50);

    const calls = await screen.run(() => (window as any).__offCalls);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].id, "runtime.switch-module");
    assert.deepEqual(calls[0].input, { module: "demo-optional", on: true, for: "device" });
    assert.equal(calls[0].hasPress, true);
  });

  test("multi-column callouts sit side by side when wide and stack into one column at 360 px", { tags: ["component.columns"] }, async () => {
    await screen.size(720, 800);
    await screen.run(() => {
      const orbit = (window as any).orbit;
      orbit.clear();
      const box = orbit.box("cols-demo", "width:100%;box-sizing:border-box;padding:12px");
      const outer = document.createElement("div");
      outer.className = "callout";
      outer.setAttribute("data-callout", "multi-column");
      const title = document.createElement("div");
      title.className = "callout-title";
      title.textContent = "multi-column";
      const content = document.createElement("div");
      content.className = "callout-content";
      for (const label of ["Column A", "Column B"]) {
        const inner = document.createElement("div");
        inner.className = "callout child-col";
        inner.style.padding = "12px";
        inner.textContent = label;
        content.append(inner);
      }
      outer.append(title, content);
      box.append(outer);
    });
    await screen.rest(50);

    const wide = await screen.run(() => {
      const titleStyle = getComputedStyle(document.querySelector("#cols-demo .callout-title")!);
      const cols = [...document.querySelectorAll<HTMLElement>("#cols-demo .child-col")].map(el => el.getBoundingClientRect());
      return { titleDisplay: titleStyle.display, a: { top: cols[0]!.top, bottom: cols[0]!.bottom, left: cols[0]!.left, right: cols[0]!.right }, b: { top: cols[1]!.top, bottom: cols[1]!.bottom, left: cols[1]!.left, right: cols[1]!.right } };
    });
    assert.equal(wide.titleDisplay, "none", "multi-column wrapper hides its own callout title");
    assert.ok(Math.abs(wide.a.top - wide.b.top) <= 2, `wide: side by side (${JSON.stringify(wide)})`);
    assert.ok(wide.b.left > wide.a.right - 1, `wide: B stands right of A (${JSON.stringify(wide)})`);

    await screen.size(360, 844, true);
    await screen.rest(50);
    const narrow = await screen.run(() => {
      const cols = [...document.querySelectorAll<HTMLElement>("#cols-demo .child-col")].map(el => el.getBoundingClientRect());
      return { a: { top: cols[0]!.top, bottom: cols[0]!.bottom, left: cols[0]!.left }, b: { top: cols[1]!.top, bottom: cols[1]!.bottom, left: cols[1]!.left } };
    });
    assert.ok(narrow.b.top >= narrow.a.bottom - 1, `360 px: B stacks below A (${JSON.stringify(narrow)})`);
    assert.ok(Math.abs(narrow.a.left - narrow.b.left) <= 2, `360 px: aligned in one column (${JSON.stringify(narrow)})`);
  });
});
