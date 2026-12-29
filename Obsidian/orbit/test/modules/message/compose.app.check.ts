import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const shots = process.argv[2] ?? process.env.ORBIT_GATE_OUT;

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
  assert.doesNotMatch(text, /同事|成员|分配给|\b(colleagues?|members?|assignees?|roster|everyone)\b/i, `${label} must not show colleague words: ${text}`);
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
    const askSlot = dlg.querySelector<HTMLElement>('[data-slot="ask"]');
    const foot = dlg.querySelector<HTMLElement>(".orbit-composer-foot");
    const addTitleBtn = [...dlg.querySelectorAll<HTMLElement>("button")].find(b => b.innerText.trim() === "Add a title");
    const titleInputs = [...dlg.querySelectorAll<HTMLInputElement>("input")].filter(i => i.getClientRects().length > 0);
    return {
      hasReadOnly: text.includes("Your agent reads this the next time it works and isn’t started by it."),
      accentCount: accentButtons.length,
      accentLabels: accentButtons.map(b => b.innerText.trim()),
      askBeforeFoot: Boolean(askSlot && foot && askSlot.nextElementSibling === foot),
      hasAddTitle: Boolean(addTitleBtn),
      visibleInputCount: titleInputs.length,
    };
  });
  assert.equal(restCheck.hasReadOnly, true, "dialog must show plain read-only sentence");
  assert.equal(restCheck.accentCount, 1, `dialog must have exactly 1 filled accent button (Send), got ${JSON.stringify(restCheck.accentLabels)}`);
  assert.equal(restCheck.askBeforeFoot, true, "dialog must reserve empty [data-slot=ask] above Send footer for piece 6");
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
  await hand.until("title input visible", () => !!document.querySelector(".orbit-dialog .orbit-plain-field input"));
  await hand.reach("focus title input", () => document.querySelector(".orbit-dialog .orbit-plain-field input"));
  await hand.type("Harbour sync checklist");

  await hand.reach("open Advanced days", () => {
    return [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-disclosure button, .orbit-dialog button")].find(b => b.innerText.includes("Advanced"));
  });
  await hand.until("days input visible", () => document.querySelectorAll(".orbit-dialog .orbit-plain-field input").length >= 2);
  await hand.run(() => {
    const inputs = [...document.querySelectorAll<HTMLInputElement>(".orbit-dialog .orbit-plain-field input")];
    const daysInput = inputs.at(-1)!;
    daysInput.focus();
    daysInput.select();
  });
  await hand.type("14");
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
    const sendBtn = document.querySelector<HTMLElement>(".orbit-dialog .orbit-composer-foot button.mod-cta");
    return {
      keptInstance: Boolean(cm && (cm as any).__composeMarker === "alive"),
      bodyText: document.querySelector<HTMLElement>(".orbit-dialog .orbit-composer .cm-content")?.innerText ?? "",
      sendExists: Boolean(sendBtn && sendBtn.getClientRects().length > 0),
    };
  });
  assert.equal(keyboardState.keptInstance, true, "keyboard viewport resize must not remount CodeMirror");
  assert.ok(keyboardState.bodyText.includes("Check the harbour links next time you work."), "typed words stay intact during keyboard resize");
  assert.equal(keyboardState.sendExists, true, "Send button stays rendered during keyboard resize");
  await hand.picture("en-keyboard-390");

  await size(1100, 800, false);
  await hand.key("Escape", "Escape", 27);
  await waitDialogClosed();

  await hand.run(() => {
    (window as any).app.commands.executeCommandById("orbit:message.create");
  });
  await waitDialog();
  await hand.until("composer body restored after half-close", () => {
    return (document.querySelector<HTMLElement>(".orbit-dialog .orbit-composer .cm-content")?.innerText ?? "").includes("Check the harbour links next time you work.");
  });
  const afterHalfClose = await hand.run(() => {
    const inputs = [...document.querySelectorAll<HTMLInputElement>(".orbit-dialog .orbit-plain-field input")];
    const chips = [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-filter-chip")];
    return {
      chips: chips.length,
      title: inputs[0]?.value ?? "",
      text: document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? "",
    };
  });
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
  const afterRelaunch = await hand.run(() => {
    const inputs = [...document.querySelectorAll<HTMLInputElement>(".orbit-dialog .orbit-plain-field input")];
    const chips = [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-filter-chip")];
    return {
      chips: chips.length,
      title: inputs[0]?.value ?? "",
      text: document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? "",
    };
  });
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
    title: document.querySelector<HTMLInputElement>(".orbit-dialog .orbit-plain-field input")?.value ?? "",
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
  assert.ok(zhCheck.includes("你的 Agent 会在下次工作时读到这条消息，不会因此启动。"), "zh read-only sentence shown");
  assert.ok(zhCheck.includes("添加标题"), "zh Add a title button shown");
  assert.ok(zhCheck.includes("发送"), "zh Send button shown");
  await checkNoColleagueWords(".orbit-dialog", "compose zh");
  await checkNoSidewaysScroll(".orbit-dialog", "compose zh light 1100");
  await hand.picture("zh-light-1100");

  await size(390, 844, true);
  await checkNoSidewaysScroll(".orbit-dialog", "compose zh light 390");
  await hand.picture("zh-light-390");
}]]);
