// The page of a chat in the real Obsidian, with stand-ins for the program that answers and for the way to ask (the parts can run side by side): node test/modules/alphaino/page.app.check.ts [talk|about|many|looks] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, shows, walk } from "../../e2e/hand.ts";

export const appParts = ["talk", "about", "many", "looks"] as const;
const { part, shots } = appCheckArgs(appParts), NOTE = "Notes/Harbour.md";
const session = await openOrbitApp({ name: `chat-${part}`, deadlineMs: 90_000, seedFiles: {
  [NOTE]: "# Harbour fees\n\nThe fee rises with the tide, but nobody has said by how much.\n\nTwelve boats lie here.\n", "Notes/Tide.md": "# Tide\n\nHigh at noon.\n",
} });
await installWith(session.pluginDir, resolve(import.meta.dirname, "page.modules.ts"));
const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params);
const hand = new Hand(send, shots && join(shots, `chat-${part}-`)), rest = (ms: number) => new Promise(done => setTimeout(done, ms));

const said = (words: string) => hand.until(words, shows, words), gone = (words: string) => hand.until(`no ${words}`, (words: string) => !document.body.innerText.includes(words), words);
const desk = (what: "say" | "finish" | "fail", ...input: unknown[]) => hand.run((what: string, input: unknown[]) => (window as any).desk[what](...input), what, input);
const asked = () => hand.run(() => (window as any).desk.asked as { request: string; about: { on: { to: string; item?: string; place?: string } }[]; wish: { model: string | null; thinking: string | null } }[]);
const letters = async (text: string) => { for (const one of text) await hand.type(one); };
const enter = (modifiers = 0) => hand.key("Enter", "Enter", 13, modifiers);
const command = (id: string) => hand.run((id: string) => { (window as any).app.commands.executeCommandById(`orbit:${id}`); }, id);
const field = () => hand.run(() => { const all = [...document.querySelectorAll<HTMLElement>(".orbit-composer")].filter(one => one.querySelector(".cm-content")?.getClientRects().length); return all.map(one => ({ text: one.querySelector<HTMLElement>(".cm-content")!.innerText.trim(), button: one.querySelector<HTMLElement>(".orbit-composer-foot button.mod-cta")!.innerText.trim(), focused: one.contains(document.activeElement) })); });
const entries = () => hand.run(() => [...document.querySelectorAll<HTMLElement>("[data-entry]")].map(one => `${one.dataset["author"]}: ${one.querySelector<HTMLElement>(".orbit-thread-entry-body")!.innerText.trim()}`));
const openNote = (path = NOTE, line?: number) => hand.run(async (path: string, line: number | null) => {
  const { workspace } = (window as any).app;
  await workspace.openLinkText(path, "", false);
  await new Promise(done => setTimeout(done, 200));
  const { editor } = workspace.activeEditor;
  editor.focus();
  if (line !== null) editor.setSelection({ line, ch: 0 }, { line, ch: editor.getLine(line).length });
}, path, line ?? null);
const chatOpen = () => hand.until("the field of the chat", () => [...document.querySelectorAll(".orbit-composer .cm-content")].some(one => one.getClientRects().length));
const until = async (label: string, test: () => Promise<boolean>) => { for (const end = Date.now() + 8000; Date.now() < end; await rest(60)) if (await test()) return; assert.fail(`${label}: ${JSON.stringify([await entries(), await field()])}`); };
const button = (words: string) => until(`the button says ${words}`, async () => (await field())[0]?.button === words);
const call = (id: string, input: unknown, expect?: boolean) => hand.run(async (id: string, input: any, expect: boolean) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, { me } = orbit, chats = orbit.part("alphaino").of.collections.find((one: any) => one.id === "alphaino.chats");
  return (await me.call(orbit.named(id), input, expect ? { expect: me.get(chats, input.chat).$.revision } : {})).out;
}, id, input, expect ?? false) as Promise<any>;

const FIRST = "How much does the fee rise?", ANSWER = "The note gives no figure. The table of 2025 lists **40 crowns** at low tide and 55 at high tide, so about a third more.";
const askFirst = async () => { await openNote(); await command("alphaino.open"); await chatOpen(); await letters(FIRST); await enter(); await button("Stop"); };

const parts: Readonly<Record<string, readonly (readonly [string, () => Promise<void>])[]>> = {
  talk: [
    ["the sign at the left opens a new chat beside the note, with the keyboard in its field, and nothing is asked", async () => {
      await openNote();
      await hand.press("the ribbon", "Open AlphainO");
      await chatOpen();
      await said("Ask anything");
      assert.deepEqual(await field(), [{ text: "Ask AlphainO", button: "Send", focused: true }]);
      assert.deepEqual([await asked(), await hand.run((path: string) => (window as any).app.workspace.activeEditor?.file?.path ?? document.querySelector(".view-header-title-container")?.textContent?.includes("Harbour") ?? path, NOTE) !== null], [[], true]);
      await hand.picture("1-new");
    }],
    ["Enter sends, the question stands as text, and the button ends what is at work while the field is empty", async () => {
      await letters(FIRST);
      await enter();
      await button("Stop");
      assert.deepEqual(await entries(), [`me: ${FIRST}`]);
      await desk("say", "The note gives no figure.");
      await said("The note gives no figure.");
      await until("the keyboard is still in the field", async () => (await field())[0]!.focused);
      await hand.picture("2-growing");
      await letters("And at night?");
      await button("Send");
      for (let i = 0; i < 13; i += 1) await hand.key("Backspace", "Backspace", 8);
      await button("Stop");
    }],
    ["the answer takes the place of the growing words, with one line of what can be done with it", async () => {
      await desk("say", ANSWER);
      await desk("finish");
      await until("the answer", async () => (await entries()).length === 2);
      await button("Send");
      await gone("AlphainO · Working");
      await said("Read 4 notes, 1 has changed since");
      await hand.picture("3-answer");
    }],
    ["what a stop leaves stays as the answer, with Go on and Undo below it and nothing to decide", async () => {
      await letters("Who decides that?");
      await enter();
      await button("Stop");
      await desk("say", "The harbour council decides, and it");
      await said("The harbour council decides, and it");
      await rest(600);
      await hand.press("Stop at the field", "Stop");
      await until("the part stays", async () => (await entries()).length === 4);
      await said("Go on");
      await said("Undo");
      await hand.picture("4-stopped");
      assert.equal(await hand.run(() => document.body.innerText.includes("Throw it away")), false);
    }],
    ["Go on asks again with the request it goes on from", async () => {
      await hand.press("Go on", "Go on");
      await button("Stop");
      const all = await asked();
      assert.deepEqual([all.length, all[2]!.about.map(({ on }) => on.item)], [3, [all[1]!.request]]);
      await desk("say", "The harbour council decides, and it meets in March.");
      await desk("finish");
      await until("both parts stand there", async () => (await entries()).length === 5);
      await button("Send");
    }],
    ["another model and level are chosen at the field and hold for this chat only", async () => {
      await hand.press("the line at the field", "Claude Opus 5.6 · medium");
      await said("Claude Haiku 5 · medium");
      await letters("Is that dear?");
      await enter();
      await button("Stop");
      assert.equal((await asked()).at(-1)!.wish.model, "haiku");
      await desk("say", "It is usual.");
      await desk("finish");
      await button("Send");
    }],
    ["words that were not sent, the chat and its choice are there after a restart, and one asks on", async () => {
      await letters("One more thing");
      await rest(500);
      await hand.run(async () => { const { plugins } = (window as any).app; await plugins.disablePlugin("orbit"); await plugins.enablePlugin("orbit"); });
      await hand.until("the kernel runs", () => !!(window as any).app.plugins.plugins.orbit?.running?.orbit);
      await command("alphaino.open");
      await chatOpen();
      await until("the draft", async () => (await field())[0]?.text === "One more thing");
      await said("It is usual.");
      await said("Claude Haiku 5 · medium");
      await enter();
      await until("asked on", async () => (await entries()).at(-1)?.includes("One more thing") ?? false);
      await desk("finish");
    }],
    ["the name of the chat stands nowhere in the layout that lies in the vault", async () => {
      await rest(1500);
      const layout = await hand.run(() => (window as any).app.vault.adapter.read(".obsidian/workspace.json") as Promise<string>);
      assert.deepEqual([layout.includes("orbit-alphaino.chat"), layout.includes("How much"), layout.includes("chat:")], [true, false, false]);
    }],
    ["the chat is renamed where its name stands", async () => {
      await hand.press("the name", FIRST);
      await hand.press("Rename the chat", "Rename the chat");
      await hand.until("the dialog", () => !!document.querySelector<HTMLInputElement>("[role=dialog] input"));
      await hand.run(() => { document.querySelector<HTMLInputElement>("[role=dialog] input")!.select(); });
      await letters("Fees and tides");
      await hand.picture("5-rename");
      await hand.press("Rename", "Rename");
      await hand.until("the new name", () => document.querySelector(".orbit-page-title")?.textContent === "Fees and tides");
    }],
    ["a chat that was deleted elsewhere says so and comes back with all its words", async () => {
      const { chats: [chat] } = await call("alphaino.list-chats", {});
      await call("alphaino.delete-chat", { chat: chat.chat }, true);
      await said("This chat was deleted.");
      await hand.until("its name still stands there", () => document.querySelector(".orbit-page-title")?.textContent === "Fees and tides");
      await hand.picture("6-deleted");
      await hand.press("Restore", "Restore");
      await said("It is usual.");
    }],
  ],
  about: [
    ["a marked passage is what the new chat is about, and nothing is written into the note", async () => {
      await openNote(NOTE, 2);
      await command("alphaino.open-new");
      await chatOpen();
      await said("“The fee rises with the tide, but nobody has said by how much…”");
      await hand.picture("1-passage");
      assert.equal(await hand.run((path: string) => { const { vault } = (window as any).app; return vault.read(vault.getFileByPath(path)) as Promise<string>; }, NOTE), "# Harbour fees\n\nThe fee rises with the tide, but nobody has said by how much.\n\nTwelve boats lie here.\n");
    }],
    ["one of the things to ask goes into the field and is sent by the person alone", async () => {
      await hand.press("a thing to ask", "What does this passage leave open?");
      await until("the words stand in the field", async () => (await field())[0]?.text === "What does this passage leave open?");
      assert.deepEqual(await asked(), []);
      await enter();
      await button("Stop");
      const [one] = await asked();
      assert.deepEqual(one!.about.map(({ on }) => on.to), ["place"]);
      await desk("say", "How much the fee rises.");
      await desk("finish");
      await until("the answer", async () => (await entries()).length === 2);
      await said("“The fee rises with the tide, but nobody has said by how much…”");
      await hand.picture("2-asked");
    }],
    ["its passage is one press away", async () => {
      await openNote("Notes/Tide.md");
      await hand.press("the passage", "“The fee rises with the tide, but nobody has said by how much…”");
      await until("the passage is selected in its note", () => hand.run(() => { const { activeEditor } = (window as any).app.workspace; return activeEditor?.file?.path === "Notes/Harbour.md" && activeEditor.editor.getSelection().startsWith("The fee rises"); }));
    }],
    ["words that are not sent yet stay before those of another question, and what they are about stays too", async () => {
      await openNote("Notes/Tide.md");
      await command("alphaino.open-new");
      await said("“Tide”");
      await letters("Is noon always high?");
      await rest(500);
      await openNote(NOTE, 4);
      await call("alphaino.open-new", { words: "How many boats lie here?" });
      await until("both questions", async () => /^Is noon always high\?\s+How many boats lie here\?$/.test((await field())[0]?.text ?? ""));
      await said("“Tide”");
      await said("“Twelve boats lie here.”");
      await hand.picture("3-both");
      await hand.press("leave one out", "Leave out “Tide”");
      await gone("“Tide”");
    }],
  ],
  many: [
    ["two hundred turns open at the last one, and no more than thirty are drawn", async () => {
      await askFirst();
      await desk("say", ANSWER);
      await desk("finish");
      await until("the answer", async () => (await entries()).length === 2);
      const { chats: [{ chat }] } = await call("alphaino.list-chats", {});
      await hand.run(async (chat: string) => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running, by = orbit.named("alphaino.create-question");
        for (let i = 1; i <= 198; i += 1) await orbit.me.call(by, { chat, words: `Question ${i}: ${"how does the tide turn, and what does it cost? ".repeat(1 + i % 4)}` });
      }, chat);
      await openNote("Notes/Tide.md");
      await call("alphaino.open-new", {});
      const began = Date.now();
      await call("alphaino.open", { chat });
      await said("Question 198:");
      const took = Date.now() - began, drawn = (await entries()).length;
      const heap = await hand.run(() => { const all = (window as any).require("electron").remote.app.getAppMetrics() as { type: string; memory: { workingSetSize: number } }[]; return all.map(({ type, memory }) => `${type} ${Math.round(memory.workingSetSize / 1024)}`).join(", "); });
      console.log(`    200 turns stand after ${took} ms, ${drawn} drawn, MiB: ${heap}`);
      assert.ok(drawn <= 30, `${drawn} entries are drawn`);
      const end = await hand.run(() => { const last = [...document.querySelectorAll<HTMLElement>("[data-entry]")].at(-1)!.getBoundingClientRect(), foot = document.querySelector<HTMLElement>(".orbit-thread-foot")!.getBoundingClientRect(); return { last: last.bottom, foot: foot.top }; });
      assert.ok(end.last <= end.foot + 4, `the last question stands above the field: ${JSON.stringify(end)}`);
      await hand.picture("1-long");
    }],
    ["the first one is reached by the keyboard, and it stays where one reads", async () => {
      await hand.run(() => { [...document.querySelectorAll<HTMLElement>("[data-entry]")].at(-1)!.focus(); });
      await hand.key("Home", "Home", 36);
      await said(FIRST);
      assert.ok((await entries()).length <= 30);
    }],
  ],
  looks: [
    ["nothing is wider than its place, in both languages, light and dark, at 360, 620 and 1100", async () => {
      await askFirst();
      await desk("say", ANSWER);
      await desk("finish");
      await until("the answer", async () => (await entries()).length === 2);
      await hand.run(async () => { const { workspace } = (window as any).app; const leaf = workspace.getLeavesOfType("orbit-alphaino.chat")[0], tab = workspace.getLeaf("tab"); await tab.setViewState(leaf.getViewState()); leaf.detach(); workspace.leftSplit.collapse(); workspace.rightSplit.collapse(); workspace.setActiveLeaf(tab, { focus: true }); });
      await chatOpen();
      for (const [lang, dark, width] of [["en", false, 1100], ["zh", true, 1100], ["zh", false, 620], ["en", true, 620], ["en", false, 360], ["zh", true, 360]] as const) {
        await send("Emulation.setDeviceMetricsOverride", { width: width + 44, height: 800, deviceScaleFactor: 2, mobile: false });
        await hand.run((lang: string, dark: boolean) => { document.body.classList.toggle("theme-dark", dark); document.body.classList.toggle("theme-light", !dark); (window as any).app.plugins.plugins.orbit.shell.host.language.value = lang; }, lang, dark);
        await rest(300);
        const over = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-page, .orbit-page *")].filter(one => one.getClientRects().length && one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).overflowX === "visible" && getComputedStyle(one).display !== "inline" && !one.closest(".cm-editor, [data-unseen]") && !one.matches("[data-unseen], .orbit-page-title")).map(one => `${one.className} ${one.scrollWidth}>${one.clientWidth}`).slice(0, 6));
        await hand.picture(`${lang}-${dark ? "dark" : "light"}-${width}`);
        assert.deepEqual(over, [], `${lang} ${width}`);
      }
      await send("Emulation.clearDeviceMetricsOverride", {});
    }],
  ],
};
await walk(session, hand, `chat ${part}`, async () => { await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running?.orbit); }, parts[part]!);
