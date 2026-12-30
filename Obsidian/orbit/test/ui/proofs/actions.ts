import assert from "node:assert/strict";
import { approaches, focuses, moves, names } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;
type Group = "row at the right edge" | "row at the left edge" | "column at the right edge" | "column beside a control" | "row of a table" | "head of a dialog" | "alone at the right edge" | "alone beside text" | "column beside text" | "blocked beside text";

/** The places in which the action has to hold, with their real words. */
const group = (which: Group) => {
  const { createElement: e, Toolbar, UnfoldingAction, Button } = orbit, nothing = () => {}, label = ["操作", "Actions"] as const, all = orbit.taskActions();
  const flex = (justify: string, ...kids: unknown[]) => e("div", { class: "orbit", style: { display: "flex", alignItems: "center", justifyContent: justify, width: "100%" } }, kids as never);
  const drawn = {
    "row at the right edge": () => flex("flex-end", e("span", { class: "orbit" }, "定稿第三章：鸻鹬类 28 个物种页"), e(Toolbar, { label, actions: all })),
    "row at the left edge": () => flex("flex-start", e(Toolbar, { label, actions: all, edge: "start" }), e(Button, { label: ["新建任务", "New task"], onPress: nothing })),
    "column at the right edge": () => flex("flex-end", e(Toolbar, { label, actions: all, along: "column" })),
    "column beside a control": () => flex("flex-end", e(Button, { label: ["再加一项前置", "Add a prerequisite"], onPress: nothing }), e(Toolbar, { label, actions: all, along: "column" })),
    "row of a table": () => [0, 1].map(row => e("div", { key: row, class: "orbit", style: { display: "grid", gridTemplateColumns: "1fr 90px 150px", alignItems: "center" } }, e("span", { class: "orbit" }, "重画崇明东滩的潮沟地图"), e(Button, { label: ["1月12日", "12 Jan"], onPress: nothing }), e("div", { class: "orbit", style: { display: "flex" } }, e(Toolbar, { label, actions: all.slice(0, 3) })))),
    "head of a dialog": () => flex("flex-end", e(UnfoldingAction, { icon: "move", label: ["移动或调整大小", "Move or resize"], toward: "start", onPress: nothing }), e(UnfoldingAction, { icon: "x", label: ["关闭", "Close"], toward: "start", onPress: nothing })),
    "alone at the right edge": () => flex("flex-end", e(UnfoldingAction, { icon: "link", label: ["复制链接", "Copy link"], onPress: nothing })),
    "alone beside text": () => flex("flex-start", e(UnfoldingAction, { icon: "link", label: ["复制链接", "Copy link"], onPress: nothing }), e("span", { class: "orbit" }, "定稿第三章：鸻鹬类 28 个物种页")),
    "column beside text": () => flex("flex-end", e("p", { class: "orbit", style: { margin: 0 } }, "受影响的有五种。勺嘴鹬只剩三个可用样本，平均值不可靠，建议逐只列出。"), e(Toolbar, { label, actions: all, along: "column" })),
    "blocked beside text": () => e("div", { class: "orbit", style: { display: "flex", alignItems: "center", width: "270px" } }, e("span", { class: "orbit", style: { flex: "none" } }, "Review remaining chapters"), e(Toolbar, { label, actions: [{ id: "link", icon: "link", label: ["复制任务链接", "Copy the task link"], blocked: ["尚未保存", "Save first"], onPress: nothing }] })),
  }[which];
  orbit.stand("group", drawn as never, "width:560px;margin:40px 0 200px 20px");
};
const groups: readonly Group[] = ["row at the right edge", "row at the left edge", "column at the right edge", "column beside a control", "row of a table", "head of a dialog", "alone at the right edge"];

export const actions: readonly Proof[] = [
  { name: "a field takes the space beside its action and both share the writing line", async run({ screen }) {
    for (const width of [920, 350]) {
      await screen.size(width + 40, 800, width === 350);
      await screen.run(width => {
        orbit.clear();
        const label = ["快照名称", "Snapshot name"] as const, value = orbit.state("");
        orbit.stand("snapshot", () => [
          orbit.h(orbit.PlainField, { label, value, kind: "words" }),
          orbit.h(orbit.TextField, { label, value }),
        ].map(field => orbit.h(orbit.ActionRow, { label }, field, orbit.h(orbit.Button, { label: ["保存当前快照", "Save snapshot"], onPress() {} }))), `width:${width}px`);
      }, width);
      await screen.rest(50);
      const rows = await screen.run(() => [...document.querySelectorAll("#snapshot .orbit-action-row")].map(row => {
        const field = row.querySelector("input")!.getBoundingClientRect(), button = row.querySelector("button")!.getBoundingClientRect();
        return { offset: field.top + field.height / 2 - button.top - button.height / 2, end: row.getBoundingClientRect().right - button.right, gap: button.left - field.right };
      }));
      assert.equal(rows.length, 2);
      for (const row of rows) assert.ok(Math.abs(row.offset) <= 1 && Math.abs(row.end) <= 1 && row.gap >= 0 && row.gap < 32, JSON.stringify({ width, row }));
    }
  } },
  {
    name: "a thread's entry toolbar fits its row and keeps Home and End within the middle entry",
    async run({ screen }) {
      await screen.run(() => {
        const entries = ["a", "b", "c"].map(id => ({
          id, author: { kind: "me" as const, name: "Me" },
          body: { key: id, draw(el: HTMLElement) { el.textContent = id; } },
          actions: [
            { id: "copy", icon: "copy", label: ["复制", "Copy"] as const, onPress() {} },
            { id: "reply", icon: "reply", label: ["回复", "Reply"] as const, onPress() {} },
          ],
        }));
        orbit.stand("thr-keys", () => orbit.h(orbit.Thread, { label: ["讨论", "Discussion"], entries }), "width:600px;height:480px;overflow:auto");
      });
      await screen.rest();
      assert.equal(await screen.run(() => {
        const view = document.getElementById("thr-keys")!;
        return view.scrollWidth - view.clientWidth;
      }), 0);
      await screen.run(() => document.querySelector<HTMLElement>('#thr-keys [data-entry="b"] [role="toolbar"] button')!.focus());
      for (const [key, index] of [["End", 1], ["Home", 0]] as const) {
        await screen.key(key);
        assert.equal(await screen.run(() => [...document.querySelectorAll('#thr-keys [data-entry="b"] [role="toolbar"] button')].indexOf(document.activeElement!)), index, key);
      }
    },
  },
  ...groups.flatMap(which => (["zh", "en"] as const).map((language): Proof => ({ name: `words unfold, nothing moves and no other action is covered: ${which}, ${language}`, async run({ screen }) {
    await screen.run((language: "zh" | "en") => { orbit.speak(language); }, language);
    await screen.run(group, which);
    await screen.rest(60);
    const found = await approaches(screen, "#group"), beside = which === "column beside a control" ? /再加一项前置|Add a prerequisite/ : /^$/;
    const wrong = found.filter(one => one.moved.length || one.covered.length || one.under.some(other => !beside.test(other)) || one.words !== one.name);
    assert.ok(found.length > 0);
    assert.deepEqual(wrong, []);
  } }))),
  ...groups.map((which): Proof => ({ name: `the keyboard shows the words of every action as well: ${which}, zh`, async run({ screen }) {
    await screen.run(group, which);
    await screen.rest(60);
    const found = await focuses(screen, "#group");
    assert.deepEqual(found.filter(one => one.words !== one.name || which !== "column beside a control" && one.under.length), []);
  } })),
  ...(["row at the right edge", "row at the left edge", "head of a dialog", "column beside a control", "row of a table"] as const).flatMap(which => (["first and last", "last and first", "second and first"] as const).map((pair): Proof => ({ name: `one name at a time, of the action that was reached last: ${which}, ${pair}`, async run({ screen }) {
    await screen.run(group, which);
    await screen.move({ x: 1, y: 1 });
    await screen.rest(60);
    const actions = await screen.run(() => [...document.querySelectorAll<HTMLElement>("#group .orbit-unfolding-action")].filter(action => getComputedStyle(action).visibility === "visible").map(action => { const { left, top, width, height } = action.querySelector(".orbit-icon")!.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2, name: action.querySelector(".orbit-unfolding-action-words")!.textContent! }; }));
    const wrong: unknown[] = [], all = actions.map((action, index) => ({ ...action, index })), [first, last] = [all[0]!, all.at(-1)!];
    const focus = (index: number) => screen.run((index: number) => { [...document.querySelectorAll<HTMLElement>("#group .orbit-unfolding-action")].filter(action => getComputedStyle(action).visibility === "visible")[index]!.focus(); }, index);
    const away = () => screen.move({ x: 1, y: 1 });
    const see = async (after: string, ...wanted: string[]) => { await screen.rest(560); const now = (await names(screen, "#group")).names; if (now.join() !== wanted.join()) wrong.push({ after, now, wanted }); };
    await screen.key("Tab");
    const [one, other] = { "first and last": [first, last], "last and first": [last, first], "second and first": [all[1]!, first] }[pair] as [typeof first, typeof first];
    await focus(one.index);
    await screen.move(other);
    await see(`focus on ${one.name}, then the pointer on ${other.name}`, other.name);
    await away();
    await see(`the pointer has left ${other.name}`, one.name);
    const blur = () => screen.run(() => { (document.activeElement as HTMLElement).blur(); });
    await blur();
    await screen.move(other);
    await focus(one.index);
    await see(`the pointer on ${other.name}, then the focus on ${one.name}`, one.name);
    await blur();
    await see(`the focus has left ${one.name}`, other.name);
    await away();
    await focus(one.index);
    await screen.move(one);
    await away();
    await see(`the pointer has passed over ${one.name}, which has the focus`, one.name);
    await screen.touch("touchStart", other);
    await screen.rest(560);
    const held = (await names(screen, "#group")).names;
    if (held.length !== 1) wrong.push({ after: `a finger is held on ${other.name}, with the focus on ${one.name}`, held });
    await screen.touch("touchEnd");
    await screen.rest(300);
    if ((await names(screen, "#group")).names.length > 1) wrong.push({ after: `a finger has pressed ${other.name}` });
    assert.deepEqual(wrong, []);
  } }))),
  ...(["row at the right edge", "row at the left edge", "alone beside text", "column beside text", "blocked beside text", "head of a dialog"] as const).flatMap(which => (["zh", "en"] as const).map((language): Proof => ({ name: `a name never lies over other words: ${which}, ${language}`, async run({ screen }) {
    await screen.run((language: "zh" | "en") => { orbit.speak(language); }, language);
    await screen.run(group, which);
    await screen.rest(60);
    const over: string[] = [];
    for (let index = 0; index < await screen.run(() => [...document.querySelectorAll("#group .orbit-unfolding-action")].filter(action => getComputedStyle(action).visibility === "visible").length); index += 1) {
      await screen.move(await screen.run((index: number) => { const { left, top, width, height } = [...document.querySelectorAll("#group .orbit-unfolding-action")].filter(action => getComputedStyle(action).visibility === "visible")[index]!.querySelector(".orbit-icon")!.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; }, index));
      await screen.rest(260);
      over.push(...(await names(screen, "#group")).over);
    }
    assert.deepEqual(over, []);
  } }))),
  ...(["column beside text", "column beside a control"] as const).map((which): Proof => ({ name: `a name on a slip stands right beside its icon: ${which}`, async run({ screen }) {
    await screen.run(group, which);
    await screen.rest(60);
    const far: unknown[] = [];
    for (const index of [0, 4]) {
      await screen.move(await screen.at("#group .orbit-toolbar .orbit-icon", index));
      await screen.rest(560);
      const gap = await screen.run((index: number) => document.querySelectorAll("#group .orbit-toolbar .orbit-icon")[index]!.getBoundingClientRect().left - document.querySelector(".orbit-layer[data-kind=hint]:not([data-leaving])")!.getBoundingClientRect().right, index);
      if (gap < 0 || gap > 16) far.push({ index, gap });
    }
    assert.deepEqual(far, []);
  } })),
  { name: "a row keeps place for the name of what cannot be used, also after the language or the name has changed", async run({ screen }) {
    await screen.run(() => {
      const label = orbit.state<readonly [string, string]>(["复制", "Copy"]);
      Object.assign(window, { label });
      orbit.stand("group", () => orbit.createElement("div", { class: "orbit", style: { display: "flex", width: "190px" } }, orbit.createElement(orbit.Toolbar, { label: ["操作", "Actions"], edge: "start", actions: ["a", "b"].map(id => ({ id, icon: "link", label: label.value, blocked: ["要先保存，才能复制这项任务的链接", "Save it first"] as const, onPress: () => {} })) })), "padding:20px");
    });
    const inSight = () => screen.run(() => [...document.querySelectorAll("#group button")].filter(button => getComputedStyle(button).visibility === "visible").map(button => button.querySelector(".orbit-unfolding-action-words")!.textContent));
    await screen.rest(60);
    assert.deepEqual(await inSight(), ["复制", "复制"]);
    await screen.run(() => { (window as unknown as { label: { value: unknown } }).label.value = ["复制这项任务的完整链接地址用于分享", "Copy"]; });
    await screen.rest(60);
    assert.deepEqual(await inSight(), ["更多"]);
    await screen.run(() => { orbit.speak("en"); });
    await screen.rest(60);
    assert.deepEqual(await inSight(), ["Copy", "Copy"]);
  } },
  { name: "a row toolbar re-folds when the text size grows inside a fixed width", async run({ screen }) {
    await screen.size(360, 800, true);
    await screen.run(() => {
      orbit.stand("grow", () => orbit.createElement("div", { class: "orbit", style: { display: "flex", width: "320px" } },
        orbit.createElement(orbit.Toolbar, { label: ["任务的操作", "Actions"], actions: orbit.taskActions() })), "padding:0 20px");
    });
    await screen.rest(60);
    await screen.run(() => { document.body.style.setProperty("--font-text-size", "20px"); });
    await screen.rest(80);
    const over = await screen.run(() => {
      const bar = document.querySelector<HTMLElement>("#grow .orbit-toolbar")!.getBoundingClientRect();
      const group = document.querySelector<HTMLElement>("#grow .orbit-toolbar-group")!.getBoundingClientRect();
      document.body.style.removeProperty("--font-text-size");
      return Math.round(Math.max(0, group.right - bar.right, bar.left - group.left));
    });
    assert.equal(over, 0);
  } },
  { name: "for whoever wants no movement the words stand there at once", async run({ screen }) {
    await screen.run(group, "row at the right edge" as Group);
    const at = await screen.at("#group .orbit-icon");
    await screen.move(at);
    await screen.rest(60);
    assert.notEqual(await screen.run(() => getComputedStyle(document.querySelector("#group [data-named] .orbit-unfolding-action-words")!).transitionDuration), "0s");
    await screen.move({ x: 1, y: 1 });
    await screen.rest(300);
    assert.deepEqual(await moves(screen, () => screen.move(at)), []);
  } },
  { name: "in an ActionRow, a main or danger button at the end stays within the right edge and a quiet one keeps a full gap on tight rows", async run({ screen }) {
    const measured = await screen.run(() => {
      const { createElement: e, ActionRow, Button } = orbit;
      orbit.stand("row-main", () => e(ActionRow, {
        label: ["操作", "Actions"],
        end: e(Button, { label: ["保存", "Save"], tone: "main", onPress: () => {} }),
      }, e(Button, { label: ["返回", "Back"], onPress: () => {} })), "width:320px;padding:20px");
      orbit.stand("row-danger", () => e(ActionRow, {
        label: ["操作", "Actions"],
        end: e(Button, { label: ["删除", "Delete"], tone: "danger", onPress: () => {} }),
      }, e(Button, { label: ["返回", "Back"], onPress: () => {} })), "width:320px;padding:20px");
      orbit.stand("row-tight", () => e(ActionRow, {
        label: ["操作", "Actions"],
        end: e(Button, { label: ["重新打开", "Reopen"], onPress: () => {} }),
      }, e(Button, { label: ["返回全部讨论列表", "Back to all threads"], onPress: () => {} })), "width:400px;padding:20px");
      const tightRoot = document.querySelector<HTMLElement>("#row-tight")!;
      const tightLeft = tightRoot.querySelector(".orbit-action-row > .orbit-button")!.getBoundingClientRect().width;
      const tightEnd = tightRoot.querySelector(".orbit-action-row-end > .orbit-button")!.getBoundingClientRect().width;
      tightRoot.style.width = `${Math.ceil(tightLeft + tightEnd + 12 - 10 + 40)}px`;
      const check = (id: string) => {
        const row = document.querySelector(`#${id} .orbit-action-row`)!.getBoundingClientRect();
        const left = document.querySelector(`#${id} .orbit-action-row > .orbit-button`)!.getBoundingClientRect();
        const end = document.querySelector(`#${id} .orbit-action-row-end > .orbit-button`)!.getBoundingClientRect();
        return {
          overRight: Math.round(end.right - row.right),
          gap: Math.round(end.left - left.right),
          sameLine: Math.abs(left.top - end.top) < 4,
        };
      };
      return { main: check("row-main"), danger: check("row-danger"), tight: check("row-tight") };
    });
    assert.equal(measured.main.overRight, 0, JSON.stringify(measured.main));
    assert.equal(measured.danger.overRight, 0, JSON.stringify(measured.danger));
    assert.equal(measured.tight.sameLine, true, JSON.stringify(measured.tight));
    assert.ok(measured.tight.gap >= 11, `tight quiet gap: ${JSON.stringify(measured.tight)}`);
    assert.equal(measured.tight.overRight, 0, JSON.stringify(measured.tight));
  } },
  { name: "an ActionRow at 360px keeps signs by the sentence but wraps an end group with a button", async run({ screen }) {
    await screen.size(360, 780, true);
    const rows = await screen.run(() => {
      const { createElement: e, ActionRow, Button, UnfoldingAction, sentence } = orbit;
      const onPress = () => {};
      return [false, true].map(withButton => {
        const id = withButton ? "with-button" : "signs";
        const end = [
          e(UnfoldingAction, { key: "more", icon: "chevron-down", words: "icon", label: ["更多", "More"], onPress }),
          withButton && e(Button, { key: "ask", tone: "main", label: ["请 Agent 回复", "Ask the agent"], onPress }),
        ];
        orbit.stand(id, () => e(ActionRow, { label: ["请求", "Request"], end },
          sentence(["接下来使用本机的订阅账号，请确认上面的内容。", "Use the local subscription account for the next reply."], {}, "side")), "width:360px");
        const row = document.querySelector<HTMLElement>(`#${id} .orbit-action-row`)!;
        const words = row.querySelector(".orbit-sentence-pattern")!.getBoundingClientRect();
        const actions = row.querySelector(".orbit-action-row-end")!.getBoundingClientRect();
        return { wrapped: actions.top >= words.bottom, squeezed: words.width < row.clientWidth / 2 };
      });
    });
    assert.deepEqual(rows, [{ wrapped: false, squeezed: false }, { wrapped: true, squeezed: false }]);
  } },
  { name: "in an ActionRow every line begins with its sign at the left edge, and a sign alone ends at the right one", async run({ screen }) {
    for (const touch of [false, true]) {
      await screen.size(360, 760, touch);
      await screen.run(() => { orbit.clear(); });
      await screen.run(() => {
        const { createElement: e, ActionRow, Button, UnfoldingAction } = orbit, onPress = () => {};
        orbit.stand("row-lines", () => e(ActionRow, { label: ["操作", "Actions"], end: [e(Button, { key: "solve", icon: "check", label: ["解决", "Resolve"], onPress }), e(UnfoldingAction, { key: "more", icon: "ellipsis", label: ["更多操作", "More"], words: "icon", onPress })] },
          e(Button, { icon: "arrow-left", label: ["回到这篇笔记的全部讨论", "Back to all discussions"], onPress }), e(Button, { icon: "plus", label: ["补充另一处原文", "Add another passage"], onPress })), "width:320px;margin:0 20px");
      });
      await screen.rest(60);
      await screen.run(() => {
        const place = document.querySelector<HTMLElement>("#row-lines")!, widths = [...place.querySelectorAll<HTMLElement>(".orbit-action-row > .orbit-button")].map(button => button.getBoundingClientRect().width);
        place.style.width = `${Math.ceil(Math.max(...widths) + Math.min(...widths) * 0.25)}px`;
      });
      await screen.rest(60);
      const seen = await screen.run(() => {
        const place = document.querySelector("#row-lines")!.getBoundingClientRect(), signs = [...document.querySelectorAll("#row-lines .orbit-action-row > .orbit-button > .orbit-icon")].map(one => one.getBoundingClientRect());
        return { lines: new Set(signs.map(one => Math.round(one.top))).size, starts: signs.map(one => Math.round(one.left - place.left)), end: Math.round(place.right - document.querySelector("#row-lines .orbit-action-row-end > :last-child .orbit-icon")!.getBoundingClientRect().right) };
      });
      assert.deepEqual([seen.lines, seen.starts], [2, [0, 0]], JSON.stringify({ touch, ...seen }));
      assert.ok(seen.end >= 0 && seen.end <= 2, JSON.stringify({ touch, ...seen }));
    }
  } },
  { name: "an icon-only action tells its long name to the keyboard at once, losing the focus hides it and coming back shows it again, and Escape hides it and leaves the focus on the action", async run({ screen }) {
    const label = ["复制这条任务的完整链接地址，发给一起做这件事的同事", "Copy the full address of this task to send it to the colleagues who share the work"] as const, seen: unknown[] = [];
    for (const language of ["zh", "en"] as const) {
      await screen.run((language: "zh" | "en", label: readonly [string, string]) => {
        const { createElement: e, UnfoldingAction, Button } = orbit;
        orbit.speak(language);
        orbit.clear();
        orbit.stand("icon-only", () => e("div", { class: "orbit", style: { display: "flex", gap: "12px" } },
          e(UnfoldingAction, { icon: "ellipsis", words: "icon", label, onPress: () => {} }),
          e(Button, { label: ["保存", "Save"], onPress: () => {} })), "padding:60px");
      }, language, label);
      const slip = () => screen.run(() => { const layer = document.querySelector(".orbit-layer[data-kind=hint]:not([data-leaving])"); return layer ? `${layer.getAttribute("role")}: ${layer.textContent}` : null; });
      const focus = () => screen.run(() => { const at = document.activeElement as HTMLElement; return at.classList.contains("orbit-unfolding-action") ? "the action" : at.classList.contains("orbit-button") ? "the button" : at.tagName; });
      await screen.move({ x: 1, y: 1 });
      await screen.key("Tab");
      await screen.rest(60);
      seen.push([language, "Tab", await slip(), await focus()]);
      await screen.key("Tab");
      await screen.rest(200);
      seen.push([language, "Tab away", await slip(), await focus()]);
      await screen.key("Shift+Tab");
      await screen.rest(60);
      seen.push([language, "Shift+Tab back", await slip(), await focus()]);
      await screen.key("Escape");
      await screen.rest(600);
      seen.push([language, "Escape", await slip(), await focus()]);
      await screen.run(() => (document.activeElement as HTMLElement).blur());
      await screen.rest(60);
    }
    assert.deepEqual(seen, ["zh", "en"].flatMap(language => [
      [language, "Tab", `tooltip: ${label[language === "zh" ? 0 : 1]}`, "the action"],
      [language, "Tab away", null, "the button"],
      [language, "Shift+Tab back", `tooltip: ${label[language === "zh" ? 0 : 1]}`, "the action"],
      [language, "Escape", null, "the action"],
    ]));
  } },
  { name: "a SettingSheet keeps a direct button at the left edge and stretches its main act across a phone dialog", async run({ screen }) {
    await screen.size(390, 844, true);
    await screen.rest(60);
    await screen.run(() => {
      Object.assign(orbit.host.hands, { value: { form: "phone", keyboard: "screen" } });
      orbit.stand("sheet-owner", () => null);
      orbit.openDialog(orbit.grounds.get("sheet-owner")!, orbit.lives.get("sheet-owner")!, {
        title: ["连接", "Connect"], key: "sheet:probe", start: {},
        draw: () => orbit.h(orbit.SettingSheet, { act: orbit.h(orbit.Button, { label: ["保存", "Save"], tone: "main", onPress: () => {} }) },
          orbit.h(orbit.Button, { label: ["刷新", "Refresh"], onPress: () => {} }),
          orbit.sentence(["说明", "Explanation"], {})),
      });
    });
    await screen.rest(90);
    const seen = await screen.run(() => {
      const sheet = document.querySelector<HTMLElement>(".orbit-dialog .orbit-setting-sheet")!;
      const direct = sheet.querySelector<HTMLElement>(":scope > .orbit-button")!, words = direct.querySelector<HTMLElement>(".orbit-button-words")!;
      const act = sheet.querySelector<HTMLElement>(".orbit-setting-sheet-act")!, main = act.querySelector<HTMLElement>('[data-tone="main"]')!;
      const s = sheet.getBoundingClientRect(), d = direct.getBoundingClientRect(), w = words.getBoundingClientRect(), a = act.getBoundingClientRect(), m = main.getBoundingClientRect();
      return { page: Boolean(document.querySelector(".orbit-dialog[data-page]")), wordLeft: Math.round(w.left - s.left), directWidth: Math.round(d.width), sheetWidth: Math.round(s.width), mainWidth: Math.round(m.width), actWidth: Math.round(a.width) };
    });
    assert.ok(seen.page, "a phone dialog takes the page");
    assert.ok(Math.abs(seen.wordLeft) <= 1 && seen.directWidth < seen.sheetWidth / 2, JSON.stringify(seen));
    assert.ok(Math.abs(seen.mainWidth - seen.actWidth) <= 1, JSON.stringify(seen));
    await screen.key("Escape");
  } },
  { name: "a module's scoped rule sets the sentence's least width on a row with an end button", async run({ screen }) {
    const seen = await screen.run(() => {
      const { createElement: e, ActionRow, Button, sentence } = orbit;
      const sheet = document.createElement("style");
      sheet.id = "probe-scope";
      sheet.textContent = "@layer orbit.parts { .orbit-scope .orbit-action-row > .orbit-sentence-pattern { min-inline-size: 0; } }";
      document.head.append(sheet);
      try {
        const row = (label: readonly [string, string]) => e(ActionRow, { label, end: e(Button, { label: ["保存", "Save"], onPress: () => {} }) }, sentence(["定稿第三章", "Final chapter"], {}));
        orbit.stand("scope-row", () => e("div", { class: "orbit orbit-scope", style: "display:block" }, row(["操作", "Actions"])), "width:360px;padding:20px");
        orbit.stand("plain-row", () => row(["操作", "Actions"]), "width:360px;padding:20px");
        return {
          scoped: getComputedStyle(document.querySelector("#scope-row .orbit-sentence-pattern")!).minInlineSize,
          plain: getComputedStyle(document.querySelector("#plain-row .orbit-sentence-pattern")!).minInlineSize,
        };
      } finally { sheet.remove(); }
    });
    assert.deepEqual(seen, { scoped: "0px", plain: "50%" });
  } },
];
