// What a person sees of a request in the real Obsidian, with a stand-in for the program that answers: node test/modules/agent/seen.app.check.ts grow|stop|restart [folder for pictures]; the three parts can run side by side
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, shows, walk } from "../../e2e/hand.ts";

const [part, shots] = process.argv.slice(2);
const session = await openOrbitApp({ name: `seen-${part}`, deadlineMs: 90_000, seedFiles: { "Notes/Harbour.md": "# Harbour fees\n\nTwelve boats lie in the harbour, and nine of them pay.\n" } });
await installWith(session.pluginDir, resolve(import.meta.dirname, "stand-in.modules.ts"));
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "seen-"));
const send = (method: string, params: object) => session.host.cdp!.send(method, params as never);

const said = (words: string) => hand.until(words, shows, words);
const gone = (words: string) => hand.until(`no ${words}`, (words: string) => !document.body.innerText.includes(words), words);
const standIn = (what: "say" | "finish", ...input: string[]) => hand.run((what: string, input: string[]) => (window as any).standIn[what](...input), what, input);
const entries = () => hand.run(() => document.querySelectorAll('[role="dialog"] [data-entry]').length);
const ask = async (words: string, button: string) => {
  await hand.clickOn('[role="dialog"] .orbit-composer .cm-content');
  for (const one of "@al") await hand.type(one);
  await hand.until("the list", () => !!document.querySelector<HTMLElement>(".suggestion-container .suggestion-item")?.innerText.includes("AlphainO"));
  await hand.key("Enter", "Enter", 13);
  for (const one of words) await hand.type(one);
  await hand.press(button.toLowerCase(), button);
};
const openNote = () => hand.run(async () => {
  const { app } = window as any;
  await app.workspace.openLinkText("Notes/Harbour.md", "", false);
  await new Promise(done => setTimeout(done, 300));
  app.commands.executeCommandById("orbit:comment.open-new");
});
const looks = async (name: string) => {
  for (const [lang, dark, width] of [["en", false, 0], ["zh", true, 0], ["en", true, 390], ["zh", false, 390]] as const) {
    if (width) await send("Emulation.setDeviceMetricsOverride", { width, height: 780, deviceScaleFactor: 2, mobile: false }); else await send("Emulation.clearDeviceMetricsOverride", {});
    await hand.run((lang: string, dark: boolean) => {
      document.body.classList.toggle("theme-dark", dark);
      document.body.classList.toggle("theme-light", !dark);
      (window as any).app.plugins.plugins.orbit.shell.host.language.value = lang;
    }, lang, dark);
    await new Promise(done => setTimeout(done, 250));
    const over = await hand.run(() => [...document.querySelectorAll<HTMLElement>("[data-entry] *")].filter(one => one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).overflowX === "visible" && one.clientWidth > 0 && getComputedStyle(one).display !== "inline").map(one => `${one.className || one.tagName} ${one.scrollWidth}/${one.clientWidth}`));
    assert.deepEqual(over, [], `${name} ${lang} ${width}: wider than its place`);
    await hand.picture(`${name}-${lang}-${dark ? "dark" : "light"}${width ? "-narrow" : ""}`);
  }
  await send("Emulation.clearDeviceMetricsOverride", {});
  await hand.run(() => { document.body.classList.replace("theme-dark", "theme-light"); (window as any).app.plugins.plugins.orbit.shell.host.language.value = "en"; });
};

const first = async (words: string) => {
  await openNote();
  await hand.until("the box", () => !!document.querySelector('[role="dialog"] .orbit-composer .cm-content'));
  await ask(words, "Comment");
};

const parts: Readonly<Record<string, readonly [string, () => Promise<void>][]>> = { grow: [
  ["below the question stands that AlphainO works on it, with Stop, before the first word", async () => {
    await first("how many boats pay?");
    await said("AlphainO · Working");
    await said("Stop");
    await hand.picture("1-at-work");
  }],
  ["the words grow there, and are no comment yet", async () => {
    await standIn("say", "Nine of");
    await said("Nine of");
    await standIn("say", "Nine of the **twelve** boats pay:\n\n- the ferry\n- the pilot");
    await said("the pilot");
    assert.equal(await hand.run(() => document.querySelector('[role="dialog"] strong')?.textContent), "twelve");
    assert.equal(await entries(), 1);
    await looks("2-growing");
    await standIn("say", Array.from({ length: 40 }, (_, i) => `Boat ${i + 1} pays.`).join("\n\n"));
    await said("Boat 40 pays.");
    await new Promise(done => setTimeout(done, 300));
    console.log("    the newest words are in sight: " + await hand.run(() => { const at = [...document.querySelectorAll<HTMLElement>('[role="dialog"] p')].at(-1)!.getBoundingClientRect(); return at.top >= 0 && at.bottom <= innerHeight; }));
    await hand.picture("2-long");
    await standIn("say", "Nine of the **twelve** boats pay:\n\n- the ferry\n- the pilot");
    await said("the pilot");
  }],
  ["once the answer stands in the thread, what grew is gone, and no Undo is offered that can't be done", async () => {
    await standIn("finish");
    await hand.until("the answer", () => document.querySelectorAll('[role="dialog"] [data-entry]').length === 2);
    await gone("AlphainO · Working");
    assert.equal(await hand.run(() => document.querySelector<HTMLElement>('[role="dialog"]')!.innerText.split("the pilot").length - 1), 1);
    console.log("    Undo is offered: " + await hand.run(shows, "Undo the answer"));
    await hand.picture("3-answered");
  }],
], stop: [
  ["Stop from the keyboard ends it, writes nothing and keeps what was written so far", async () => {
    await first("and at night?");
    await said("AlphainO · Working");
    await standIn("say", "Twice as much, because");
    await said("Twice as much");
    await hand.run(() => [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find(one => one.innerText.trim() === "Stop")!.focus());
    await hand.key("Enter", "Enter", 13);
    await said("AlphainO · Stopped");
    await said("What was written so far");
    await hand.until("no Stop", () => ![...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].some(one => one.innerText.trim() === "Stop"));
    assert.equal(await entries(), 1);
    assert.equal(await hand.run(() => !!document.activeElement?.closest("[data-entry]")), true, "the focus stays at the question");
    await looks("4-stopped");
  }],
  ["what was written so far opens, and goes with one press", async () => {
    await hand.press("part", "What was written so far");
    await said("Twice as much, because");
    await hand.picture("5-part");
    await hand.run(() => [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find(one => one.innerText.includes("Throw it away"))!.scrollIntoView({ block: "center" }));
    await hand.press("drop", "Throw it away");
    await gone("What was written so far");
    await said("AlphainO · Stopped");
  }],
], restart: [
  ["after Obsidian was closed in the middle, the thread says that nothing was written", async () => {
    await first("and in winter?");
    await said("AlphainO · Working");
    await session.relaunch();
    await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
    await openNote();
    await said("Open threads");
    await hand.run(() => document.querySelector<HTMLElement>('[role="dialog"] [data-hang], [role="dialog"] .orbit-item-link, [role="dialog"] a')?.click());
    await said("AlphainO · Not finished");
    await said("Orbit or the agent closed while it was working");
    await looks("6-interrupted");
  }],
] };
await walk(session, hand, `what is seen of a request, ${part}`, () => hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running), parts[part!]!);
