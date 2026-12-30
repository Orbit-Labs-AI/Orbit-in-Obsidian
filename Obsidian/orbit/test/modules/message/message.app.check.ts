// Messages in the real Obsidian: node test/modules/message/message.app.check.ts [en|zh] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

export const appParts = ["en", "zh"] as const;
const { part: language, shots } = appCheckArgs(appParts);
const say = (zh: string, en: string) => language === "zh" ? zh : en;

const words = {
  empty: say("还没有消息", "No messages yet"),
  olderTitle: say("每日锚点巡检", "Daily anchor check"),
  olderBody: say("已完成本周第一次链接核查，暂无异常。", "Completed this week’s first link check with no issues."),
  reportTitle: say("港口指南链接全部恢复", "Harbour guide links restored"),
  reportBody: say("已核查《港口指南》里的全部 214 处链接，并整理了待办与决策项，请查看下方关联条目。", "Checked all 214 links in the Harbour guide and linked the related task and decision below."),
  orbitTitle: say("同步检查需要确认", "Sync check needs your eye"),
  orbitBody: say("有两份较早的记录等待检查。", "Two earlier records are waiting for a quick look."),
  ownTitle: say("明天整理发行说明", "Prepare release notes tomorrow"),
  ownBody: say("请在下一次工作时整理本周变更摘要，不需要立刻开始。", "Please draft this week’s summary the next time you work; no need to start now."),
  longTitle: say(
    "关于冬季港口潮汐表修订与历史文档索引重构的长标题测试消息用来确认窄屏和宽屏都不会横向溢出",
    "Long title covering winter harbour tide table updates and index rebuild without horizontal overflow at 390 px widths",
  ),
  longBody: say("用于检查长标题在 390 px 与 1100 px 下的折行与截断表现。", "Verifies title truncation and wrapping at 390 px and 1100 px."),
  taskTitle: say("校对潮汐附录", "Proofread tide appendix"),
  decisionTitle: say("封面纸张选择", "Cover paper choice"),
  sentGroup: say("我写的", "Written by me"),
  awayGroup: say("已收起", "Put away"),
  allActions: say("全部操作", "All actions"),
  withdraw: say("撤回", "Withdraw"),
  withdrawn: say("已撤回", "Withdrawn"),
  undo: say("撤销", "Undo"),
};

const session = await openOrbitApp({
  name: "message",
  deadlineMs: 95_000,
  seedFiles: { "Harbour guide.md": "# Harbour guide\n\nAll 214 links.\n" },
});
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const hand = new Hand(send, shots && join(shots, language + "-"));
const ready = () => hand.until(
  "kernel and message command",
  () => !!(window as any).app?.plugins?.plugins?.orbit?.running && !!(window as any).app.commands.commands["orbit:message.open"],
);
const call = (who: "me" | "agent", id: string, input: object) => hand.run(async (who, id, input) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const speaker = who === "me" ? orbit.me : orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent");
  const { out } = await speaker.call(orbit.named(id), input);
  return out;
}, who, id, input);

const view = ".workspace-leaf-content[data-type='orbit-message.board']";
const dataRow = view + " [role=row][data-id^='message:']";
const findGroupRow = (viewSel: string, id: string) =>
  [...document.querySelectorAll<HTMLElement>(viewSel + " [role=row][data-kind='group']")].find(el => el.dataset["id"] === "group\n" + id) ?? null;

const theme = (dark: boolean) => hand.run(dark => {
  document.body.classList.toggle("theme-dark", dark);
  document.body.classList.toggle("theme-light", !dark);
}, dark);

const size = async (width: number, height: number, mobile = false) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  await new Promise(done => setTimeout(done, 240));
};

const openBoard = async () => {
  await hand.run(() => {
    const { app } = window as any;
    app.workspace.leftSplit.collapse();
    app.workspace.rightSplit.collapse();
    app.commands.executeCommandById("orbit:message.open");
  });
  await hand.until("message board mounted", selector => !!document.querySelector(selector + " .orbit-page"), view);
};

const visibleRowTexts = () => hand.run(
  selector => [...document.querySelectorAll<HTMLElement>(selector)].map(el => el.innerText.replace(/\s+/g, " ").trim()),
  dataRow,
);

const focusMessageRow = async (title: string) => {
  await hand.until("focus row " + title, (selector, title) => {
    const el = [...document.querySelectorAll<HTMLElement>(selector)].find(one => one.innerText.includes(title));
    if (!el) return false;
    el.focus();
    return document.activeElement === el;
  }, dataRow, title);
};

const toggleGroup = async (id: string, wantExpanded: boolean) => {
  await hand.until("group " + id, (viewSel, id) => {
    return !![...document.querySelectorAll<HTMLElement>(viewSel + " [role=row][data-kind='group']")].find(el => el.dataset["id"] === "group\n" + id);
  }, view, id);
  const expanded = await hand.run((viewSel, id) => {
    const el = [...document.querySelectorAll<HTMLElement>(viewSel + " [role=row][data-kind='group']")].find(el => el.dataset["id"] === "group\n" + id);
    return el?.getAttribute("aria-expanded") ?? null;
  }, view, id);
  if (expanded === String(wantExpanded)) return;
  await hand.reach("toggle group " + id, (viewSel, id) => {
    const el = [...document.querySelectorAll<HTMLElement>(viewSel + " [role=row][data-kind='group']")].find(el => el.dataset["id"] === "group\n" + id);
    return el?.querySelector(".orbit-stem-fold") ?? el;
  }, view, id);
  await hand.until(
    `group ${id} expanded=${wantExpanded}`,
    (viewSel, id, want) => {
      const el = [...document.querySelectorAll<HTMLElement>(viewSel + " [role=row][data-kind='group']")].find(el => el.dataset["id"] === "group\n" + id);
      return el?.getAttribute("aria-expanded") === String(want);
    },
    view,
    id,
    wantExpanded,
  );
};

const checkNoSidewaysScroll = async (context: string) => {
  const overflow = await hand.run(selector => {
    const root = document.querySelector<HTMLElement>(selector)!;
    const body = root.querySelector<HTMLElement>(".orbit-page-body") ?? root;
    return {
      root: root.scrollWidth - root.clientWidth,
      body: body.scrollWidth - body.clientWidth,
      doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  }, view + " .view-content");
  assert.ok(overflow.root <= 1 && overflow.body <= 1 && overflow.doc <= 1, `${context} horizontal overflow: ${JSON.stringify(overflow)}`);
};

const checkNoColleagueWords = async (selector: string, label: string) => {
  const text = await hand.run(sel => document.querySelector<HTMLElement>(sel)?.innerText ?? "", selector);
  assert.doesNotMatch(text, /同事|成员|分配给|\b(colleagues?|members?|assignees?|roster)\b/i, `${label} should not contain colleague words`);
};

await walk(session, hand, "message", ready, [["board walk: empty, seeded matrix 1100/390 light/dark, find, open detail, put away/back, withdraw+undo, 40 rows, relaunch", async () => {
  if (language === "zh") {
    await hand.run(() => localStorage.setItem("language", "zh"));
    await session.relaunch();
    await ready();
  }
  await size(1100, 800, false);
  await theme(false);
  await openBoard();
  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("config.update"), { for: "person", set: { "notify.agents": false } });
  });

  await hand.until("empty board", (selector, text) => document.querySelector<HTMLElement>(selector)?.innerText.includes(text), view, words.empty);
  await checkNoColleagueWords(view, "empty board");
  await hand.picture("empty-light-1100");

  const { tasks: [taskKey] } = await call("me", "task.create", { title: words.taskTitle });
  const { decisions: [decisionKey] } = await call("me", "decision.create", { question: words.decisionTitle });
  const me = await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.me);

  await call("agent", "message.create", { title: words.olderTitle, text: words.olderBody });
  await new Promise(done => setTimeout(done, 15));
  await call("agent", "message.create", { title: words.longTitle, text: words.longBody });
  await new Promise(done => setTimeout(done, 15));
  await call("me", "message.create-from-orbit", { matter: "check/2026-12-29/links", title: words.orbitTitle, text: words.orbitBody });
  await new Promise(done => setTimeout(done, 15));
  const ownCreated = await call("me", "message.create", {
    to: [{ to: "agent", person: me, agent: "alphaino" }],
    title: words.ownTitle,
    text: words.ownBody,
  });
  await new Promise(done => setTimeout(done, 15));
  const reportCreated = await call("agent", "message.create", {
    title: words.reportTitle,
    text: words.reportBody,
    notes: ["Harbour guide.md"],
    about: [taskKey, decisionKey],
  });

  await hand.until("4 active rows visible (own folded)", selector => document.querySelectorAll(selector).length === 4, dataRow);
  const initialRows = await visibleRowTexts();
  assert.ok(initialRows[0]!.includes(words.reportTitle), `newest report should be first: ${initialRows.join(" | ")}`);
  assert.ok(initialRows[1]!.includes(words.orbitTitle), `orbit notice should be second: ${initialRows.join(" | ")}`);
  assert.ok(initialRows.every(row => !row.includes(words.ownTitle)), "own message should start folded");
  const sentExpanded = await hand.run((viewSel, id) => {
    const el = [...document.querySelectorAll<HTMLElement>(viewSel + " [role=row][data-kind='group']")].find(el => el.dataset["id"] === "group\n" + id);
    return el?.getAttribute("aria-expanded") ?? null;
  }, view, "sent");
  assert.equal(sentExpanded, "false", "Written by me starts folded");

  for (const dark of [false, true]) {
    await theme(dark);
    for (const [width, height, mobile] of [[1100, 800, false], [390, 844, true]] as const) {
      await size(width, height, mobile);
      await checkNoSidewaysScroll(`board ${dark ? "dark" : "light"} ${width}`);
      await checkNoColleagueWords(view, `board ${dark ? "dark" : "light"} ${width}`);
      const centre = await hand.run(sel => {
        const page = document.querySelector<HTMLElement>(sel + " .orbit-page")!;
        const top = page.querySelector<HTMLElement>(".orbit-page-top");
        const topButtons = top ? [...top.querySelectorAll<HTMLElement>("button")].filter(b => b.getClientRects().length > 0) : [];
        const accentButtons = [...page.querySelectorAll<HTMLElement>('button[data-tone="main"], button.mod-cta')].filter(b => b.getClientRects().length > 0);
        const colHeaders = [...page.querySelectorAll<HTMLElement>('[role="columnheader"]')].filter(c => c.getClientRects().length > 0);
        const rows = [...page.querySelectorAll<HTMLElement>('[role="row"][data-id^="message:"]')];
        const topRect = top?.getBoundingClientRect();
        const firstRowRect = rows[0]?.getBoundingClientRect();
        return {
          bars: top ? 1 : 0,
          topHeight: topRect ? Math.round(topRect.height) : 0,
          topActions: topButtons.length,
          accentCount: accentButtons.length,
          factsCount: Math.max(0, colHeaders.length - 1),
          firstRowTop: firstRowRect ? Math.round(firstRowRect.top) : 0,
        };
      }, view);
      assert.ok(centre.bars <= 1, `bars above content: ${JSON.stringify(centre)}`);
      const above = await hand.run(sel => [...document.querySelectorAll<HTMLElement>(sel + " :is(.orbit-page-bar, .orbit-page-second)")].filter(line => line.getClientRects().length).length, view);
      assert.ok(above <= 2, `lines above the messages at ${width}: ${above}`);
      const covered = await hand.run(sel => [...document.querySelectorAll<HTMLElement>(sel + " .orbit-page-counts .orbit-filter-chip")].filter(chip => {
        const [word, count] = [".orbit-filter-chip-words", ".orbit-filter-chip-count"].map(part => chip.querySelector(part)?.getBoundingClientRect());
        const text = chip.querySelector(".orbit-filter-chip-words")!;
        return !!word && !!count && (word.right > count.left || text.scrollWidth > text.clientWidth + 1);
      }).map(chip => chip.innerText), view);
      assert.deepEqual(covered, [], `a count covers its word at ${width}`);
      assert.ok(centre.accentCount <= 2, `accent controls at ${width}: ${JSON.stringify(centre)}`);
      assert.ok(centre.factsCount <= 2, `row facts at ${width}: ${JSON.stringify(centre)}`);
      await hand.picture(`board-${dark ? "dark" : "light"}-${width}`);
    }
  }

  await theme(false);
  await size(1100, 800, false);

  await focusMessageRow(words.reportTitle);
  await hand.key("/", "Slash", 191);
  await hand.until("search focused", sel => document.activeElement?.closest(sel + " .orbit-page-find") !== null, view);
  await hand.type("214");
  await hand.until("search narrowed to report", sel => document.querySelectorAll(sel).length === 1, dataRow);
  await hand.key("Escape", "Escape", 27);
  await hand.until("search cleared", sel => document.querySelectorAll(sel).length === 4, dataRow);

  await focusMessageRow(words.reportTitle);
  await hand.key("Enter", "Enter", 13);
  await hand.until("detail dialog shows report", title => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(title), words.reportTitle);
  await hand.until("detail dialog shows about links", () => {
    const text = document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? "";
    return text.includes("Harbour guide");
  });
  const dialogText = await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText);
  assert.ok(dialogText.includes(words.reportBody), "dialog should show full message body");
  assert.ok(dialogText.includes(words.taskTitle), "dialog should show linked task");
  assert.ok(dialogText.includes(words.decisionTitle), "dialog should show linked decision");
  await checkNoColleagueWords(".orbit-dialog", "detail dialog");
  await hand.picture("detail-light-1100");

  await theme(true);
  await size(390, 844, true);
  await hand.picture("detail-dark-390");
  await theme(false);
  await size(1100, 800, false);

  await hand.key("Escape", "Escape", 27);
  await hand.until("detail dialog closed", () => !document.querySelector(".orbit-dialog"));

  await hand.until("opened report marked read", (sel, key) => {
    const el = document.querySelector<HTMLElement>(`${sel}[data-id="${key}"]`);
    return !!el && !el.hasAttribute("data-unread");
  }, view + " [role=row]", reportCreated.message);

  await focusMessageRow(words.reportTitle);
  await hand.key("e", "KeyE", 69);
  await hand.until("report put away", sel => document.querySelectorAll(sel).length === 3, dataRow);
  await toggleGroup("away", true);
  await hand.until("report visible inside away group", (sel, title) => [...document.querySelectorAll<HTMLElement>(sel)].some(el => el.innerText.includes(title)), dataRow, words.reportTitle);
  await focusMessageRow(words.reportTitle);
  await hand.key("e", "KeyE", 69);
  await hand.until("report put back in active list", (sel, key) => {
    const away = [...document.querySelectorAll<HTMLElement>(sel + " [role=row][data-kind='group']")].find(el => el.dataset["id"] === "group\naway");
    return !away && !!document.querySelector(`${sel} [role=row][data-id="${key}"]`);
  }, view, reportCreated.message);

  await toggleGroup("sent", true);
  await hand.until("own message visible when unfolded", (sel, title) => [...document.querySelectorAll<HTMLElement>(sel)].some(el => el.innerText.includes(title)), dataRow, words.ownTitle);
  await focusMessageRow(words.ownTitle);
  await hand.key("Enter", "Enter", 13);
  await hand.until("own message dialog opened", title => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(title), words.ownTitle);
  const ownDialogText = await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText);
  assert.ok(ownDialogText.includes(words.ownBody), "own message dialog shows message text");

  await hand.press("open all actions", words.allActions);
  await hand.press("withdraw own message", words.withdraw);
  await hand.until(
    "undo toast appears",
    (label, says) => [...document.querySelectorAll<HTMLElement>(".orbit-toast-card")].some(card =>
      !card.hasAttribute("data-leaving") && card.innerText.includes(says)
      && [...card.querySelectorAll<HTMLElement>("button")].some(button => button.innerText.trim() === label)),
    words.undo,
    words.withdrawn,
  );
  await hand.key("Escape", "Escape", 27);
  await hand.until("dialog closed after withdraw", () => !document.querySelector(".orbit-dialog"));
  await hand.until("own message gone from board", (sel, key) => !document.querySelector(`${sel} [role=row][data-id="${key}"]`), view, ownCreated.message);
  await hand.press("undo withdraw", words.undo);
  await hand.until("own message restored by undo", (sel, key) => !!document.querySelector(`${sel} [role=row][data-id="${key}"]`), view, ownCreated.message);

  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const agent = orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent");
    const op = orbit.named("message.create");
    for (let i = 1; i <= 40; i += 1) {
      await agent.call(op, { title: `Report #${i}`, text: `Summary line for report #${i}.` });
    }
  });
  await hand.until("many rows rendered", sel => document.querySelectorAll(sel).length >= 10, dataRow);
  await size(390, 844, true);
  await checkNoSidewaysScroll("40 rows at 390 px");
  await size(1100, 800, false);
  await checkNoSidewaysScroll("40 rows at 1100 px");

  await session.relaunch();
  await ready();
  await size(1100, 800, false);
  await openBoard();
  await hand.until("messages persist after relaunch", sel => document.querySelectorAll(sel).length >= 10, dataRow);
}]]);
