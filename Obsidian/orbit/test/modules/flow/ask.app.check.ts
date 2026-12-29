// The first automation in the real Obsidian with the build that people get; only the provider stands on this machine: node test/modules/flow/ask.app.check.ts [folder for pictures]
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, shows, walk } from "../../e2e/hand.ts";
import { hosts, routeToStandIn, sampleKeys, StandInProviders } from "../../kit/accounts.ts";

const [shots] = process.argv.slice(2), providers = new StandInProviders(), server = await providers.serve();
const MODEL = "Gemini 4 Neon", WORDS = "Which of my notes belong to this?";
const session = await openOrbitApp({ name: "automation", deadlineMs: 150_000, seedFiles: { "Notes/Harbour.md": "# Harbour fees\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "automation-"));

const below = async (label: string, words: string) => {
  await hand.until(label, words => {
    const found = [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=radio]")].filter(one =>
      one.getClientRects().length && !one.hasAttribute("data-blocked") && one.getAttribute("aria-disabled") !== "true"
      && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)).at(-1);
    found?.scrollIntoView({ block: "center" });
    return !!found;
  }, words);
  await hand.press(label, words);
};
const into = async (field: string, words: string) => {
  await hand.until("the field " + field, field => { const [found] = [...document.querySelectorAll<HTMLInputElement>(field)].slice(-1); found?.focus(); found?.select(); return found && document.activeElement === found; }, field);
  await hand.type(words);
};
const closed = () => hand.until("the dialog has closed", () => !document.querySelector(".orbit-dialog"));
const settings = () => hand.run(async () => {
  const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
  app.vault.setConfig("settingsPopoutWindow", false);
  await orbit.me.call(orbit.named("config.open"), { page: "agents" });
});
const newTask = (title: string) => hand.run(async (title: string) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named("task.create"), { title })).out.tasks[0] as string;
}, title);
const runs = () => hand.run(() => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, { of } = orbit.part("flow");
  return [...orbit.me.all(of.collections.find((one: any) => one.id === "flow.runs"))].map(({ state, why }: any) => [state, why ?? null]);
});
const next = () => Promise.race([providers.next(), new Promise<never>((_, reject) => setTimeout(async () => reject(new Error("nothing reached the provider: " + JSON.stringify(await runs()))), 15_000))]);

const steps: [string, () => Promise<void>][] = [
  ["the person connects an account, chooses a model and agrees to what it sends", async () => {
    await settings();
    await below("connect", "Connect an account");
    await below("the provider", "Google");
    await hand.until("the provider is selected", () => document.querySelector('.orbit-dialog [role=radio][aria-checked=true]')?.textContent?.trim() === "Google");
    await into('.orbit-dialog input[type="password"]', sampleKeys.google);
    await below("save", "Connect");
    await hand.until("the models", () => !!document.querySelector<HTMLElement>(".orbit-dialog-title")?.innerText.includes("Choose a model"));
    await hand.until("a model of the account is marked", () => !!document.querySelector(".orbit-dialog [role=option][aria-selected=true]"));
    await into('.orbit-dialog input[role="combobox"]', MODEL);
    await hand.until("the model", model => document.querySelector(".orbit-dialog [role=option]")?.textContent?.includes(model), MODEL);
    await hand.key("Enter", "Enter", 13);
    await below("use it", "Use " + MODEL);
    await hand.until("where the words go", shows, "go to Google");
    await below("agree", "Agree");
    await closed();
  }],
  ["one press adds the first automation from the ready example, and the dialog says who answers and who pays", async () => {
    await below("add", "Add the first one");
    await hand.until("the terms", shows, "paid by “Google”");
    await hand.picture("1-dialog");
    await hand.clickOn(".orbit-dialog .cm-content");
    await hand.run(() => { const words = document.querySelector(".orbit-dialog .cm-content")!; getSelection()!.selectAllChildren(words); });
    await hand.type(WORDS);
    await below("turn on", "Turn on");
    await closed();
    await hand.until("the sentence", shows, `New task: ask AlphainO “${WORDS}”`);
    await hand.picture("2-page");
    await hand.run(() => { (window as any).app.setting.close(); });
  }],
  ["a new task asks the agent, once, and the answer stands as a comment on it", async () => {
    const task = await newTask("Collect the harbour fees"), asking = await next();
    assert.ok(asking.body.includes(WORDS) && asking.body.includes("Collect the harbour fees"), asking.body.slice(0, 600));
    asking.say("The note Harbour fees belongs to it.");
    asking.end();
    await hand.run(async (item: string) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("detail.open"), { item }); }, task);
    await hand.until("the comments", () => [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].some(one => one.innerText.trim().startsWith("Comments")));
    await hand.run(() => { [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find(one => one.innerText.trim().startsWith("Comments"))!.click(); });
    await hand.until("the answer", shows, "The note Harbour fees belongs to it.");
    await hand.picture("3-answer");
    assert.deepEqual(await runs(), [["asked", null]]);
    await hand.key("Escape", "Escape", 27);
  }],
  ["after it was turned off a new task asks nobody", async () => {
    await settings();
    await below("change", "Change");
    await hand.until("the words", words => document.querySelector(".orbit-dialog .cm-content")?.textContent === words, WORDS);
    await below("turn off", "Turn off");
    await closed();
    await hand.until("it is off", shows, "Off");
    await hand.picture("4-off");
    await newTask("Paint the boat");
    await new Promise(done => setTimeout(done, 1_500));
    assert.equal((await runs()).length, 1);
  }],
];
const ready = async () => {
  await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
  await hand.run(routeToStandIn, server.port, Object.values(hosts));
};
try { await walk(session, hand, "an automation", ready, steps); } finally { await server.close(); }
