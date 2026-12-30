import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, walk } from "../../e2e/hand.ts";

const out = appCheckArgs().shots;
const pictures = out ? join(out, "form-") : undefined;

const LONG_NOTE = "潮位中等，视线清楚，记录于南侧观测台附近持续观察二十分钟以上并确认羽色特征，同群还混有少量大滨鹬与红颈滨鹬在浅滩觅食，整体状态稳定。";
const PHONE_NOTE = [
  "# 东滩",
  "",
  "| 物种 | 数量 | 备注 |",
  "| --- | ---: | --- |",
  `| 黑腹滨鹬 | 14 | ${LONG_NOTE} |`,
  "",
  "```orbit",
  "form: 记一次观察",
  "```",
  "",
  "```orbit",
  "button: 请助手整理",
  "does: demo.ask-agent",
  "topic: 东滩潮汐观察记录汇总与异常数据核对",
  "```",
  "",
].join("\n");

const NO_TABLE_NOTE = [
  "# 空笔记",
  "",
  "```orbit",
  "form: 缺表记录",
  "```",
  "",
].join("\n");

const session = await openOrbitApp({
  name: "genui-form",
  deadlineMs: 180_000,
  seedFiles: {
    "Phone.md": PHONE_NOTE,
    "NoTable.md": NO_TABLE_NOTE,
  },
});

await installWith(session.pluginDir, "../../test/modules/genui/form-sample.ts", "formSampleModules", true);

const hand = new Hand((method, params) => session.host.cdp!.send(method, params), pictures, 12_000);
const ready = () => hand.until("Orbit runs", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running?.orbit));

const openNote = async (path: string) => {
  await hand.run(async (file: string) => {
    const { app } = window as any;
    const leaf = app.workspace.getLeaf(false);
    await leaf.openFile(app.vault.getAbstractFileByPath(file), { state: { mode: "preview" } });
  }, path);
};

const readVault = (path: string) => hand.run(async (file: string) => {
  const { app } = window as any;
  return await app.vault.adapter.read(file) as string;
}, path);

const setViewport = async (width: number, height: number, mobile = false) => {
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  await hand.run(() => {
    const { app } = window as any;
    app.workspace.leftSplit?.collapse?.();
    app.workspace.rightSplit?.collapse?.();
  });
  await new Promise(done => setTimeout(done, 150));
};

/** Its sign stands in the margin on purpose; everything else keeps to the column, and the note never scrolls sideways. */
const overflows = () => hand.run(() => {
  const form = [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].find(one => one.getClientRects().length > 0)!;
  const note = form.closest<HTMLElement>(".cm-scroller, .markdown-preview-view")!, sign = form.querySelector(".orbit-root > .orbit-unfolding-action"), edge = form.getBoundingClientRect().right + 1;
  return note.scrollWidth > note.clientWidth + 1 || [...form.querySelectorAll("*")].some(one => !sign?.contains(one) && one.getBoundingClientRect().right > edge);
});

await walk(session, hand, "genui-form", ready, [
  ["390x844 phone: form with keyboard open adds row, Undo restores words, and button shows full sentence before asking agent", async () => {
    await setViewport(390, 844, true);
    await openNote("Phone.md");
    await hand.until("form renders in Phone.md", () => {
      const form = [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].find(el => el.getClientRects().length > 0);
      return Boolean(form && form.querySelectorAll("input").length >= 2);
    });

    const restCheck = await hand.run(() => {
      const form = [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].find(el => el.getClientRects().length > 0)!;
      const inputs = [...form.querySelectorAll<HTMLInputElement>("input.orbit-plain-field-input")];
      const submitRow = form.querySelector<HTMLElement>("[data-orbit-form-submit]")!;
      const submitBtn = submitRow.querySelector<HTMLButtonElement>("button.orbit-button")!;
      const formSays = submitRow.querySelector<HTMLElement>(".orbit-block-says")!;
      const prose = form.querySelector<HTMLElement>(".orbit-writing-field");
      const lastField = prose ?? inputs.at(-1)!;
      const lastRect = lastField.getBoundingClientRect();
      const submitRect = submitRow.getBoundingClientRect();
      return {
        inputFontSize: parseFloat(getComputedStyle(inputs[0]!).fontSize),
        inputHeight: inputs[0]!.getBoundingClientRect().height,
        submitHeight: submitBtn.getBoundingClientRect().height,
        submitPositionAtRest: getComputedStyle(submitRow).position,
        noOverlapAtRest: submitRect.top >= lastRect.bottom - 1,
        hasProseField: Boolean(prose),
        formSaysText: formSays.textContent ?? "",
        formDescribed: (submitBtn.getAttribute("aria-describedby") ?? "").split(/\s+/).includes(formSays.id),
      };
    });
    assert.equal(await overflows(), false, JSON.stringify(restCheck));
    assert.ok(restCheck.inputFontSize >= 16, `input font >= 16px, got ${restCheck.inputFontSize}`);
    assert.ok(restCheck.inputHeight >= 44, `input height >= 44px, got ${restCheck.inputHeight}`);
    assert.ok(restCheck.submitHeight >= 44, `submit height >= 44px, got ${restCheck.submitHeight}`);
    assert.equal(restCheck.submitPositionAtRest, "static");
    assert.equal(restCheck.noOverlapAtRest, true);
    assert.equal(restCheck.hasProseField, true);
    assert.match(restCheck.formSaysText, /东滩/);
    assert.equal(restCheck.formDescribed, true);

    await hand.reach("species field", () => [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].find(el => el.getClientRects().length > 0)?.querySelectorAll<HTMLElement>("input.orbit-plain-field-input")[0]);
    await hand.type("勺嘴鹬");
    await hand.reach("count field", () => [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].find(el => el.getClientRects().length > 0)?.querySelectorAll<HTMLElement>("input.orbit-plain-field-input")[1]);
    await hand.type("3");

    try {
      const kbOpen = await hand.run(() => {
        const form = [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].find(el => el.getClientRects().length > 0)!;
        const submitRow = form.querySelector<HTMLElement>("[data-orbit-form-submit]")!;
        const origDesc = Object.getOwnPropertyDescriptor(window, "visualViewport");
        (window as any).__origVv = origDesc;
        const fakeVv = { height: window.innerHeight - 280, offsetTop: 0, addEventListener() {}, removeEventListener() {} };
        Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fakeVv });
        window.dispatchEvent(new Event("resize"));
        const active = document.activeElement instanceof HTMLElement ? document.activeElement.getBoundingClientRect() : null;
        const submitRect = submitRow.getBoundingClientRect();
        return {
          kbOpen: submitRow.hasAttribute("data-kb-open"),
          position: getComputedStyle(submitRow).position,
          kbVar: getComputedStyle(form).getPropertyValue("--orbit-kb").trim(),
          activeBottom: active?.bottom ?? null,
          submitTop: submitRect.top,
          activeClearOfSubmit: active ? active.bottom <= submitRect.top + 1 : false,
        };
      });
      assert.equal(kbOpen.kbOpen, true);
      assert.equal(kbOpen.position, "sticky");
      assert.equal(kbOpen.kbVar, "280px");
      assert.equal(kbOpen.activeClearOfSubmit, true, `focused field must stay visible above sticky submit row (${JSON.stringify(kbOpen)})`);
      await hand.picture("1-phone-390-kb");

      await hand.reach("submit with keyboard open", () => [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].find(el => el.getClientRects().length > 0)?.querySelector<HTMLElement>("[data-orbit-form-submit] button.orbit-button"));
      await hand.until("row written to Phone.md", async () => (await (window as any).app.vault.adapter.read("Phone.md") as string).includes("| 勺嘴鹬 | 3 |"));
      await hand.until("form clears after frame done", () => {
        const form = [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].find(el => el.getClientRects().length > 0);
        const inputs = [...form?.querySelectorAll<HTMLInputElement>("input.orbit-plain-field-input") ?? []];
        return inputs.length >= 2 && inputs[0]!.value === "" && inputs[1]!.value === "";
      });
    } finally {
      await hand.run(() => {
        const origDesc = (window as any).__origVv;
        if (origDesc) Object.defineProperty(window, "visualViewport", origDesc);
        else delete (window as any).visualViewport;
        window.dispatchEvent(new Event("resize"));
      });
    }
    await hand.picture("2-phone-390-added");

    await hand.reach("Undo toast button", () => [...document.querySelectorAll<HTMLElement>(".orbit-toast button")].find(b => /撤销|Undo/.test(b.textContent ?? "")));
    await hand.until("row removed from Phone.md after Undo", async () => !(await (window as any).app.vault.adapter.read("Phone.md") as string).includes("勺嘴鹬"));
    await hand.until("words restored into form after Undo", () => {
      const form = [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].find(el => el.getClientRects().length > 0);
      const inputs = [...form?.querySelectorAll<HTMLInputElement>("input.orbit-plain-field-input") ?? []];
      return inputs[0]?.value === "勺嘴鹬" && inputs[1]?.value === "3";
    });
    await hand.picture("3-phone-390-undone");

    await hand.run(() => {
      const scroller = document.querySelector<HTMLElement>(".markdown-preview-view");
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });
    await hand.until("agent button renders after scroll", () => {
      return Boolean([...document.querySelectorAll<HTMLElement>(".orbit-action-row[data-orbit-button]")].find(el => el.getClientRects().length > 0));
    });
    const btnCheck = await hand.run(() => {
      const btnRow = [...document.querySelectorAll<HTMLElement>(".orbit-action-row[data-orbit-button]")].find(el => el.getClientRects().length > 0)!;
      const btn = btnRow.querySelector<HTMLButtonElement>("button.orbit-button")!;
      const btnSays = btnRow.querySelector<HTMLElement>(".orbit-block-says")!;
      return {
        btnOverflow: btnRow.scrollWidth > btnRow.clientWidth + 1,
        btnSaysText: btnSays.textContent ?? "",
        btnSaysWraps: getComputedStyle(btnSays).whiteSpace !== "nowrap",
        btnSaysTruncated: btnSays.scrollWidth > btnSays.clientWidth + 1,
        btnDescribed: (btn.getAttribute("aria-describedby") ?? "").split(/\s+/).includes(btnSays.id),
      };
    });
    assert.equal(btnCheck.btnOverflow, false, JSON.stringify(btnCheck));
    assert.match(btnCheck.btnSaysText, /东滩潮汐观察记录汇总与异常数据核对/);
    assert.equal(btnCheck.btnSaysWraps, true);
    assert.equal(btnCheck.btnSaysTruncated, false);
    assert.equal(btnCheck.btnDescribed, true);

    await hand.reach("press agent button", () => {
      const btn = [...document.querySelectorAll<HTMLElement>(".orbit-action-row[data-orbit-button]")].find(el => el.getClientRects().length > 0)?.querySelector<HTMLElement>("button.orbit-button");
      if (btn) btn.scrollIntoView({ block: "center" });
      return btn;
    });
    await hand.until("confirmation dialog shows before running agent act", () => {
      const dialog = document.querySelector<HTMLElement>("[role='alertdialog'], [role='dialog']");
      return Boolean(dialog && dialog.textContent?.includes("东滩潮汐观察记录汇总与异常数据核对"));
    });
    const beforeConfirmRuns = await hand.run(() => ((window as any).__orbitDemoAgentRuns ?? []).length);
    assert.equal(beforeConfirmRuns, 0, "agent act must not run before confirmation");
    await hand.picture("4-phone-390-button-confirm");

    await hand.reach("confirm agent button", () => {
      const dialog = document.querySelector<HTMLElement>("[role='alertdialog'], [role='dialog']");
      return dialog ? [...dialog.querySelectorAll<HTMLButtonElement>("button.orbit-button")].find(b => b.getAttribute("data-tone") === "main") : null;
    });
    await hand.until("agent act ran once after confirmation", () => ((window as any).__orbitDemoAgentRuns ?? []).length === 1);
  }],

  ["390x844 phone: form in a note without a table explains what is missing", async () => {
    await setViewport(390, 844, true);
    await openNote("NoTable.md");
    await hand.until("missing-table message renders", () => {
      const wrong = [...document.querySelectorAll<HTMLElement>(".orbit-block-wrong")].find(el => el.getClientRects().length > 0);
      return Boolean(wrong && /表|table/i.test(wrong.textContent ?? ""));
    });
    const text = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-block-wrong")].find(el => el.getClientRects().length > 0)?.textContent ?? "");
    assert.match(text, /表|table/i);
    await hand.picture("5-phone-390-no-table");
  }],

  ["820x1180 tablet and 1180x820 desktop: zero overflow and clean layout", async () => {
    await setViewport(820, 1180, false);
    await openNote("Phone.md");
    await hand.until("form stands at 820x1180", () => Boolean([...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].find(el => el.getClientRects().length > 0)?.querySelector("input")));
    const tab = await hand.run(() => {
      const form = [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].find(el => el.getClientRects().length > 0)!;
      const submitRow = form.querySelector<HTMLElement>("[data-orbit-form-submit]")!;
      return { pos: getComputedStyle(submitRow).position };
    });
    assert.equal(await overflows(), false);
    assert.equal(tab.pos, "static");
    await hand.picture("6-tablet-820");

    await setViewport(1180, 820, false);
    const desk = await hand.run(() => {
      const form = [...document.querySelectorAll<HTMLElement>(".orbit-block[data-orbit-form]")].find(el => el.getClientRects().length > 0)!;
      const submitRow = form.querySelector<HTMLElement>("[data-orbit-form-submit]")!;
      return { pos: getComputedStyle(submitRow).position };
    });
    assert.equal(await overflows(), false);
    assert.equal(desk.pos, "static");
    await hand.picture("7-desktop-1180");
    assert.equal((await readVault("Phone.md")).includes("黑腹滨鹬"), true);
  }],
]);
