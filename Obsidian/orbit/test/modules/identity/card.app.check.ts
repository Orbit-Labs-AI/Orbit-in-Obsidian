import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts";

const { shots } = appCheckArgs(), NOTE = "Notes/Harbour.md";
const TEAM = /\b(?:members?|colleagues?|teams?|sign[- ]?in)\b|成员|同事|团队|登录/i;
const session = await openOrbitApp({ name: "identity-card", deadlineMs: 120_000, seedFiles: { [NOTE]: "# Harbour\n\nThe lighthouse needs paint.\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots);
const size = (width: number, height: number, mobile = false) => session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
/** The words of the dialog in front. */
const front = () => hand.run(() => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].filter(one => one.getClientRects().length).at(-1)?.innerText.replace(/\s*\n\s*/g, " | ") ?? "");
const says = async (words: string) => {
  await hand.until(`"${words}" stands there`, (words: string) => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].some(one => one.getClientRects().length && one.innerText.includes(words)), words);
};
const discussion = async () => {
  await hand.run(async (path: string) => { const { app } = window as any; await app.workspace.openLinkText(path, "", false); app.commands.executeCommandById("orbit:comment.open-new"); }, NOTE);
  await hand.until('"White, two coats." stands there', () => {
    const marginReady = [...document.querySelectorAll<HTMLElement>('.orbit-margin-card[data-open][data-card="new"]')].some(one => one.getClientRects().length)
      && [...document.querySelectorAll<HTMLElement>(".orbit-margin-brief")].some(one => one.getClientRects().length && one.innerText.includes("White, two coats."));
    const dialogReady = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].some(one => one.getClientRects().length && one.innerText.includes("White, two coats."));
    return marginReady || dialogReady;
  });
  if (!await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-thread-who-btn")].some(one => one.getClientRects().length))) {
    await hand.reach("the discussion", () => {
      const brief = [...document.querySelectorAll<HTMLElement>(".orbit-margin-brief")].find(one => one.getClientRects().length && one.innerText.includes("White, two coats."));
      if (brief) return brief;
      const row = [...document.querySelectorAll<HTMLElement>('[role="dialog"] [role="row"]')].find(one => one.getClientRects().length && one.innerText.includes("White, two coats."));
      if (row) return row.querySelector<HTMLElement>(".orbit-list-words") ?? row;
      return [...document.querySelectorAll<HTMLElement>('[role="dialog"] .orbit-item-link')].find(one => one.getClientRects().length && one.innerText.includes("White, two coats.")) ?? null;
    });
  }
  await hand.until("its names stand there", () => [...document.querySelectorAll<HTMLElement>(".orbit-thread-who-btn")].some(one => one.getClientRects().length));
};

await walk(session, hand, "the card behind a name", async () => { await pastFirstPage(hand); await size(1100, 820); }, [
  ["my agent wrote a comment and has two open tasks", async () => {
    const made = await hand.run(async (path: string) => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      await app.workspace.openLinkText(path, "", false);
      for (const id of ["document", "comment", "task", "board", "identity"]) await orbit.part(id).start();
      const by = (module: string, id: string) => Object.values(orbit.part(module).of.operations).find((one: any) => one.id === id);
      const { file: key } = (await orbit.me.call(by("document", "document.ensure-key"), { path })).out;
      const agent = { to: "agent", person: orbit.me.me, agent: "alphaino" };
      for (const [title, assignees] of [["Paint the lighthouse", [agent]], ["Order the paint", [agent]], ["Call the harbour", []]]) await orbit.me.call(by("task", "task.create"), { title, assignees });
      const alphaino = orbit.as({ person: orbit.me.me, agent: { id: "alphaino", model: "Astra" } }, "agent");
      const { thread } = (await alphaino.call(by("comment", "comment.create"), { on: { item: key }, text: "White, two coats." })).out;
      await orbit.me.call(by("comment", "comment.reply"), { thread, text: "On Friday, then." });
      return key;
    }, NOTE);
    assert.match(made, /^file:/);
  }],
  ["its name in the discussion opens its card, with what is in its hands", async () => {
    await discussion();
    await hand.picture("discussion");
    await hand.reach("the name", () => [...document.querySelectorAll<HTMLElement>(".orbit-thread-who-btn")].find(one => one.getClientRects().length));
    await says("2 open tasks");
    const words = await front();
    console.log(words);
    assert.match(words, /AlphainO.*Your agent, with the model Astra\..*2 open tasks.*Why this name/);
    assert.doesNotMatch(words, TEAM);
    const { gap, room } = await hand.run(() => {
      const root = document.querySelector<HTMLElement>(".orbit-identity-card > .orbit-root")!;
      const parts = [...root.children].filter(one => one.getClientRects().length).map(one => one.getBoundingClientRect());
      return {
        gap: parseFloat(getComputedStyle(root).rowGap),
        room: Math.min(...parts.slice(1).map(({ top }, at) => top - parts[at]!.bottom)),
      };
    });
    assert.ok(gap >= 14 && room >= 8, `the parts of the card stand ${room} px apart (row-gap ${gap} px)`);
    await hand.picture("card");
    await hand.press("the reason", "Why this name");
    await says("It was written on this device.");
    await hand.picture("why");
  }],
  ["the press shows exactly these tasks", async () => {
    await hand.press("the tasks", "2 open tasks");
    await hand.until("the board shows two", () => {
      const words = [...document.querySelectorAll<HTMLElement>(".workspace-leaf-content")].filter(one => one.getClientRects().length).map(one => one.innerText).join(" ");
      return words.includes("Paint the lighthouse") && words.includes("Order the paint") && !words.includes("Call the harbour");
    });
    assert.doesNotMatch(await front(), /2 open tasks/);
    await hand.picture("board");
  }],
  ["my own card counts all the open tasks and leads to my identity", async () => {
    await discussion();
    await hand.reach("my name", () => [...document.querySelectorAll<HTMLElement>(".orbit-thread-who-btn")].find(one => one.getClientRects().length && one.innerText.trim().endsWith("Me")));
    await says("It was written on this device.");
    const words = await front();
    assert.match(words, /3 open tasks/);
    assert.match(words, /Why this name/);
    assert.doesNotMatch(words, TEAM);
    await hand.picture("me");
    await hand.press("my identity", "Identity and devices");
    await hand.until("the page of my identity stands", () => [...document.querySelectorAll<HTMLElement>(".workspace-leaf-content[data-type='orbit-identity.page']")].some(one => {
      if (!one.getClientRects().length) return false;
      const text = one.innerText;
      return text.includes("Identity and devices") && text.includes("My devices") && text.includes("Agents here");
    }));
    assert.doesNotMatch(await hand.run(() => [...document.querySelectorAll<HTMLElement>(".workspace-leaf-content[data-type='orbit-identity.page']")].filter(one => one.getClientRects().length).map(one => one.innerText).join("\n")), TEAM);
    await hand.until("my card is closed", () => ![...document.querySelectorAll<HTMLElement>(".orbit-identity-card")].some(one => !one.closest("[data-leaving]") && one.getClientRects().length > 0));
    assert.doesNotMatch(await front(), /It was written/);
  }],
  ["at 390 by touch the name is as good to press", async () => {
    await session.host.cdp!.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await size(390, 844, true);
    await discussion();
    await hand.reach("the name", () => [...document.querySelectorAll<HTMLElement>(".orbit-thread-who-btn")].find(one => one.getClientRects().length));
    await says("2 open tasks");
    const wide = await hand.run(() => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].filter(one => one.scrollWidth > one.clientWidth + 1 && one.getClientRects().length).length);
    assert.equal(wide, 0, "a dialog is wider than the phone");
    const height = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-thread-who-btn")].find(one => one.getClientRects().length)!.getBoundingClientRect().height);
    assert.ok(height >= 44, `the name is ${height} px high`);
    await hand.picture("phone");
  }],
]);
