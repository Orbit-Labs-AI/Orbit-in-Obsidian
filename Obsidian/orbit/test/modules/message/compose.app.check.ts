import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const { shots } = appCheckArgs();

const session = await openOrbitApp({
  name: "message-compose",
  deadlineMs: 110_000,
  seedFiles: { "Harbour guide.md": "# Harbour guide\n\nAll 214 links.\n" },
});
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const hand = new Hand(send, shots && join(shots, "compose-"));

const ready = () => hand.until(
  "kernel and message commands",
  () => !!(window as any).app?.plugins?.plugins?.orbit?.running
    && !!(window as any).app.commands.commands["orbit:message.open"]
    && !!(window as any).app.commands.commands["orbit:message.create"],
);

const call = (who: "me" | "agent", id: string, input: object) => hand.run(async (who, id, input) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const speaker = who === "me" ? orbit.me : orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent");
  const { out } = await speaker.call(orbit.named(id), input);
  return out;
}, who, id, input);

const view = ".workspace-leaf-content[data-type='orbit-message.board']";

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

const checkNoSidewaysScroll = async (selector: string, context: string) => {
  const overflow = await hand.run(sel => {
    const el = document.querySelector<HTMLElement>(sel)!;
    const inside = el.querySelector<HTMLElement>(".orbit-dialog-inside") ?? el;
    const body = el.querySelector<HTMLElement>(".orbit-dialog-body, .orbit-page-body") ?? inside;
    return {
      inside: inside.scrollWidth - inside.clientWidth,
      body: body.scrollWidth - body.clientWidth,
      doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  }, selector);
  assert.ok(overflow.inside <= 1 && overflow.body <= 1 && overflow.doc <= 1, `${context} horizontal overflow: ${JSON.stringify(overflow)}`);
};

const checkNoColleagueWords = async (selector: string, label: string) => {
  const text = await hand.run(sel => document.querySelector<HTMLElement>(sel)?.innerText ?? "", selector);
  assert.doesNotMatch(text, /同事|成员|分配给|请人回复|邀请共同发送|\b(colleagues?|members?|assignees?|roster|everyone|ask for a reply|invite co-senders)\b/i, `${label} must not show colleague words: ${text}`);
};

const waitDialog = () => hand.until(
  "compose dialog open with composer",
  () => !!document.querySelector(".orbit-dialog .orbit-composer .cm-content"),
);

const waitDialogClosed = () => hand.until(
  "compose dialog closed",
  () => !document.querySelector(".orbit-dialog"),
);

await walk(session, hand, "message-compose", ready, [["compose walk: button, auto-recipient, one-centre 1100/390/keyboard light/dark, half-close & relaunch draft persistence, refusal+retry, send+outcome, zh check", async () => {
  await size(1100, 800, false);
  await theme(false);
  await openBoard();

  await call("agent", "message.create", {
    title: "Harbour report",
    text: "All 214 links are verified.",
  });

  await hand.until("Write a message button on board", sel => {
    return [...document.querySelectorAll<HTMLElement>(sel + " button")].some(b => b.innerText.trim() === "Write a message");
  }, view);

  await hand.press("open Write a message from board", "Write a message");
  await waitDialog();

  await hand.until("sole known agent auto-selected", () => {
    const chips = [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-filter-chip")];
    return chips.length === 1;
  });

  const restCheck = await hand.run(() => {
    const dlg = document.querySelector<HTMLElement>(".orbit-dialog")!;
    const text = dlg.innerText;
    const accentButtons = [...dlg.querySelectorAll<HTMLElement>('button[data-tone="main"], button.mod-cta')].filter(b => b.getClientRects().length > 0);
    const frame = dlg.querySelector<HTMLElement>(".orbit-composer-frame");
    const under = dlg.querySelector<HTMLElement>(".orbit-composer-under");
    const askSlot = dlg.querySelector<HTMLElement>('[data-slot="ask"]');
    const foot = dlg.querySelector<HTMLElement>(".orbit-composer-foot");
    const sendBtn = foot?.querySelector<HTMLElement>("button.mod-cta");
    const sendRect = sendBtn?.getBoundingClientRect();
    const hit = sendRect ? document.elementFromPoint(sendRect.left + sendRect.width / 2, sendRect.top + sendRect.height / 2) : null;
    const body = dlg.querySelector<HTMLElement>(".orbit-dialog-body");
    const pickerRect = dlg.querySelector<HTMLElement>(".orbit-picker")?.getBoundingClientRect();
    const addTitleBtn = [...dlg.querySelectorAll<HTMLElement>("button")].find(b => b.innerText.trim() === "Add a title");
    const titleRect = addTitleBtn?.getBoundingClientRect();
    const frameRect = frame?.getBoundingClientRect();
    const titleInputs = [...dlg.querySelectorAll<HTMLInputElement>("input")].filter(i => i.getClientRects().length > 0);
    return {
      hasReadsLine: text.includes("Readers:"),
      accentCount: accentButtons.length,
      accentLabels: accentButtons.map(b => b.innerText.trim()),
      askBelowFrame: Boolean(frame && under && askSlot && foot && frame.contains(foot) && !frame.contains(askSlot) && under.contains(askSlot) && frame.nextElementSibling === under),
      sendClear: Boolean(sendBtn && hit && sendBtn.contains(hit)),
      fitsWithoutScroll: Boolean(body && body.scrollHeight <= body.clientHeight + 1),
      pickerToTitle: pickerRect && titleRect ? Math.round(titleRect.top - pickerRect.bottom) : -1,
      titleToFrame: titleRect && frameRect ? Math.round(frameRect.top - titleRect.bottom) : -1,
      hasAddTitle: Boolean(addTitleBtn),
      visibleInputCount: titleInputs.length,
    };
  });
  assert.equal(restCheck.hasReadsLine, true, "dialog must show who-reads summary line");
  assert.equal(restCheck.accentCount, 1, `dialog must have exactly 1 filled accent button (Send), got ${JSON.stringify(restCheck.accentLabels)}`);
  assert.equal(restCheck.askBelowFrame, true, "readers and [data-slot=ask] must stand below .orbit-composer-frame");
  assert.equal(restCheck.sendClear, true, "Send button must remain whole and uncovered inside .orbit-composer-frame");
  assert.equal(restCheck.fitsWithoutScroll, true, "compose dialog must fit at 1100x800 without scrolling");
  assert.ok(restCheck.pickerToTitle >= 12 && restCheck.pickerToTitle <= 16, `To -> Add a title gap must be 12..16px, got ${restCheck.pickerToTitle}`);
  assert.ok(restCheck.titleToFrame >= 12 && restCheck.titleToFrame <= 16, `Add a title -> composer frame gap must be 12..16px, got ${restCheck.titleToFrame}`);
  assert.equal(restCheck.hasAddTitle, true, "empty title must stay behind Add a title at rest");
  assert.equal(restCheck.visibleInputCount, 0, "no extra text/number inputs open at rest");
  await checkNoColleagueWords(".orbit-dialog", "compose en rest");
  await checkNoSidewaysScroll(".orbit-dialog", "compose en light 1100");
  await hand.picture("en-light-1100");

  await theme(true);
  await checkNoSidewaysScroll(".orbit-dialog", "compose en dark 1100");
  await hand.picture("en-dark-1100");

  await theme(false);
  await size(390, 844, true);
  await checkNoSidewaysScroll(".orbit-dialog", "compose en light 390");
  await hand.picture("en-light-390");

  await theme(true);
  await checkNoSidewaysScroll(".orbit-dialog", "compose en dark 390");
  await hand.picture("en-dark-390");

  await theme(false);
  await size(1100, 800, false);

  await hand.press("reveal title field", "Add a title");
  await hand.until("title editor focused", () => document.activeElement?.matches(".orbit-dialog .orbit-field[data-shape='line'] .cm-content"));
  await hand.type("Harbour sync");

  await hand.reach("open Advanced days", () => {
    return [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-disclosure button, .orbit-dialog button")].find(b => b.innerText.includes("Advanced"));
  });
  await hand.until("days input visible", () => !!document.querySelector(".orbit-dialog .orbit-text-field input"));
  const changeDays = async (value: string) => {
    await hand.run(() => {
      const daysInput = document.querySelector<HTMLInputElement>(".orbit-dialog .orbit-text-field input")!;
      daysInput.focus();
      daysInput.select();
    });
    await hand.type(value);
  };
  await changeDays("14");
  await hand.until("Advanced shows 1 changed", () => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes("1 changed"));
  await hand.until("days note explains not deleted", () => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes("Leaving the board does not delete it"));

  await hand.reach("focus composer editor", () => document.querySelector(".orbit-dialog .orbit-composer .cm-content"));
  await hand.type("Check the harbour links next time you work.");

  await hand.run(() => {
    const cm = document.querySelector<HTMLElement>(".orbit-dialog .orbit-composer .cm-editor");
    if (cm) (cm as any).__composeMarker = "alive";
  });
  await size(390, 460, true);
  await checkNoSidewaysScroll(".orbit-dialog", "compose keyboard-open 390x460");
  const keyboardState = await hand.run(() => {
    const cm = document.querySelector<HTMLElement>(".orbit-dialog .orbit-composer .cm-editor");
    const send = document.querySelector<HTMLElement>(".orbit-dialog .orbit-composer-foot button.mod-cta")!.getBoundingClientRect();
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const bottom = top + (viewport?.height ?? innerHeight);
    return {
      keptInstance: Boolean(cm && (cm as any).__composeMarker === "alive"),
      bodyText: document.querySelector<HTMLElement>(".orbit-dialog .orbit-composer .cm-content")?.innerText ?? "",
      clipped: Math.max(0, Math.ceil(send.bottom - bottom), Math.ceil(top - send.top)),
    };
  });
  assert.equal(keyboardState.keptInstance, true, "keyboard viewport resize must not remount CodeMirror");
  assert.ok(keyboardState.bodyText.includes("Check the harbour links next time you work."), "typed words stay intact during keyboard resize");
  assert.equal(keyboardState.clipped, 0, "The whole Send button must be above the phone keyboard");
  await hand.picture("en-keyboard-390");
  await theme(true);
  await hand.picture("en-dark-keyboard-390");
  await theme(false);

  await size(1100, 800, false);
  await changeDays("91");
  const modifier = await hand.run(() => /Mac|iPhone|iPad/i.test(navigator.platform) ? 4 : 2);
  await hand.key("Enter", "Enter", 13, modifier);
  await hand.until("shortcut refuses invalid days instead of sending the previous value", () =>
    document.querySelector<HTMLElement>(".orbit-dialog .orbit-writing-bar")?.innerText.includes("Enter a whole number from 1 to 90."));
  await changeDays("14");

  await hand.reach("focus title before closing", () => document.querySelector(".orbit-dialog .orbit-field[data-shape='line'] .cm-content"));
  await hand.key("End", "End", 35);
  const justTyped = await hand.run(() => {
    const title = document.querySelector<HTMLElement>(".orbit-dialog .orbit-field[data-shape='line'] .cm-content")!;
    document.execCommand("insertText", false, " checklist");
    const typed = title.innerText;
    title.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    return typed;
  });
  assert.equal(justTyped, "Harbour sync checklist", "last title edit reaches the focused editor before Escape");
  await waitDialogClosed();

  await hand.run(() => {
    (window as any).app.commands.executeCommandById("orbit:message.create");
  });
  await waitDialog();
  await hand.until("composer body restored after half-close", () => {
    return (document.querySelector<HTMLElement>(".orbit-dialog .orbit-composer .cm-content")?.innerText ?? "").includes("Check the harbour links next time you work.");
  });
  const restored = () => hand.run(() => ({
    chips: document.querySelectorAll(".orbit-dialog .orbit-filter-chip").length,
    title: document.querySelector<HTMLElement>(".orbit-dialog .orbit-field[data-shape='line'] .cm-content")?.innerText,
    text: document.querySelector<HTMLElement>(".orbit-dialog")!.innerText,
  }));
  const afterHalfClose = await restored();
  assert.equal(afterHalfClose.chips, 1, "recipient survives closing halfway");
  assert.equal(afterHalfClose.title, "Harbour sync checklist", "title survives closing halfway");
  assert.ok(afterHalfClose.text.includes("1 changed"), "days survives closing halfway");

  await session.relaunch();
  await ready();
  await size(1100, 800, false);
  await theme(false);
  await openBoard();
  await hand.press("reopen Write a message after relaunch", "Write a message");
  await waitDialog();
  await hand.until("draft body survives Obsidian relaunch", () => {
    return (document.querySelector<HTMLElement>(".orbit-dialog .orbit-composer .cm-content")?.innerText ?? "").includes("Check the harbour links next time you work.");
  });
  const afterRelaunch = await restored();
  assert.equal(afterRelaunch.chips, 1, "recipient survives relaunch");
  assert.equal(afterRelaunch.title, "Harbour sync checklist", "title survives relaunch");
  assert.ok(afterRelaunch.text.includes("1 changed"), "days survives relaunch");

  await hand.reach("remove recipient chip to trigger refusal", () => {
    return document.querySelector(".orbit-dialog .orbit-filter-chip");
  });
  await hand.until("0 recipient chips", () => document.querySelectorAll(".orbit-dialog .orbit-filter-chip").length === 0);
  await hand.reach("press Send without recipient", () => document.querySelector(".orbit-dialog .orbit-composer-foot button.mod-cta"));
  await hand.until("refusal shown in composer bar", () => {
    return (document.querySelector<HTMLElement>(".orbit-dialog .orbit-writing-bar")?.innerText ?? "").includes("No recipient is chosen yet");
  });
  const stillKept = await hand.run(() => ({
    open: !!document.querySelector(".orbit-dialog"),
    body: document.querySelector<HTMLElement>(".orbit-dialog .orbit-composer .cm-content")?.innerText ?? "",
    title: document.querySelector<HTMLElement>(".orbit-dialog .orbit-field[data-shape='line'] .cm-content")?.innerText,
  }));
  assert.equal(stillKept.open, true, "dialog stays open after refusal");
  assert.ok(stillKept.body.includes("Check the harbour links next time you work."), "body kept after refusal");
  assert.equal(stillKept.title, "Harbour sync checklist", "title kept after refusal");

  await hand.reach("open recipient picker", () => document.querySelector(".orbit-dialog .orbit-picker-add"));
  await hand.until("recipient options visible", () => document.querySelectorAll(".orbit-picker-list [role=option]").length >= 2);
  await checkNoColleagueWords(".orbit-picker-list", "solo recipient picker");
  await hand.reach("pick alphaino", () => document.querySelector(".orbit-picker-list [role=option]"));
  await hand.press("close multi picker", "Done");
  await hand.until("recipient re-selected", () => document.querySelectorAll(".orbit-dialog .orbit-filter-chip").length === 1);

  await hand.reach("leave agent as reader without waking it", () => {
    return [...document.querySelectorAll<HTMLElement>(".orbit-dialog [data-slot='ask'] button")].find(b => b.innerText.includes("keep only the name"));
  });
  await hand.until("no model account ask-slot clears after leaving the agent out", () => {
    const slot = document.querySelector<HTMLElement>(".orbit-dialog [data-slot='ask']");
    return !slot || slot.innerText.trim() === "";
  });

  await hand.reach("press Send after fixing recipient", () => document.querySelector(".orbit-dialog .orbit-composer-foot button.mod-cta"));
  await waitDialogClosed();

  await hand.until("honest outcome toast shown without sync wording", () => {
    const bodyText = document.body.innerText;
    return bodyText.includes("Message posted.");
  });
  const toastText = await hand.run(() => {
    const toasts = [...document.querySelectorAll<HTMLElement>(".orbit-toast, [class*=toast]")].map(el => el.innerText.trim()).filter(Boolean);
    return toasts.join(" | ");
  });
  assert.doesNotMatch(toastText, /\b(only here|on its way|arrived|sync|device|read)\b/i, `no-carrier toast must not mention other devices: ${toastText}`);

  await hand.until("sent group appears on board", viewSel => {
    return !![...document.querySelectorAll<HTMLElement>(viewSel + " [role=row][data-kind='group']")].find(el => el.dataset["id"] === "group\nsent");
  }, view);
  await hand.reach("unfold Written by me group", viewSel => {
    const el = [...document.querySelectorAll<HTMLElement>(viewSel + " [role=row][data-kind='group']")].find(one => one.dataset["id"] === "group\nsent");
    return el?.querySelector(".orbit-stem-fold") ?? el;
  }, view);
  await hand.until("created message visible once in board", viewSel => {
    const rows = [...document.querySelectorAll<HTMLElement>(viewSel + " [role=row][data-id^='message:']")].filter(el => el.innerText.includes("Harbour sync checklist"));
    return rows.length === 1;
  }, view);
  const sentCount = await hand.run(viewSel => {
    const rows = [...document.querySelectorAll<HTMLElement>(viewSel + " [role=row][data-id^='message:']")].filter(el => el.innerText.includes("Harbour sync checklist"));
    return { count: rows.length, rowText: rows[0]?.innerText.replace(/\s+/g, " ").trim() ?? "" };
  }, view);
  assert.equal(sentCount.count, 1, "retry after refusal must create exactly 1 message");
  assert.ok(sentCount.rowText.includes("Check the harbour links next time you work."), `row should show body preview: ${sentCount.rowText}`);

  await hand.press("reopen Write a message to verify cleared draft", "Write a message");
  await waitDialog();
  const freshAfterSend = await hand.run(() => ({
    state: document.querySelector<HTMLElement>(".orbit-dialog .orbit-composer")?.dataset["state"] ?? "",
    hasOldText: (document.querySelector<HTMLElement>(".orbit-dialog .orbit-composer .cm-content")?.innerText ?? "").includes("Check the harbour links"),
    hasAddTitle: [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].some(b => b.innerText.trim() === "Add a title"),
    chips: document.querySelectorAll(".orbit-dialog .orbit-filter-chip").length,
  }));
  assert.equal(freshAfterSend.state, "empty", "composer draft cleared after send");
  assert.equal(freshAfterSend.hasOldText, false, "previous message text gone after send");
  assert.equal(freshAfterSend.hasAddTitle, true, "title draft cleared after send");
  assert.equal(freshAfterSend.chips, 1, "sole known agent freshly pre-selected");
  await hand.key("Escape", "Escape", 27);
  await waitDialogClosed();

  await hand.run(() => localStorage.setItem("language", "zh"));
  await session.relaunch();
  await ready();
  await size(1100, 800, false);
  await theme(false);
  await openBoard();
  await hand.press("open Write a message in zh", "写消息");
  await waitDialog();
  const zhCheck = await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText);
  assert.ok(zhCheck.includes("读者："), "zh who-reads summary line shown");
  assert.ok(zhCheck.includes("添加标题"), "zh Add a title button shown");
  assert.ok(zhCheck.includes("发送"), "zh Send button shown");
  await checkNoColleagueWords(".orbit-dialog", "compose zh");
  await checkNoSidewaysScroll(".orbit-dialog", "compose zh light 1100");
  await hand.picture("zh-light-1100");

  await size(390, 844, true);
  await checkNoSidewaysScroll(".orbit-dialog", "compose zh light 390");
  await hand.picture("zh-light-390");
  await theme(true);
  await checkNoSidewaysScroll(".orbit-dialog", "compose zh dark 390");
  await hand.picture("zh-dark-390");
  await hand.reach("focus Chinese composer", () => document.querySelector(".orbit-dialog .orbit-composer .cm-content"));
  await hand.type("下次请核对港口指南中的链接。");
  await size(390, 460, true);
  await checkNoSidewaysScroll(".orbit-dialog", "compose zh keyboard");
  assert.ok(await hand.run(() => {
    const button = document.querySelector<HTMLElement>(".orbit-dialog .orbit-composer-foot button.mod-cta")!;
    return button.getBoundingClientRect().bottom <= (window.visualViewport?.height ?? innerHeight);
  }), "Send stays above the keyboard in Chinese");
  await hand.picture("zh-dark-keyboard-390");
  await theme(false);
  await hand.picture("zh-light-keyboard-390");
  await theme(true);
  await size(1100, 800, false);
  await checkNoSidewaysScroll(".orbit-dialog", "compose zh dark 1100");
  await hand.picture("zh-dark-1100");
}]]);
