// What a person sees of a request in the real Obsidian, with a stand-in for the program that answers (the parts can run side by side): node test/modules/agent/seen.app.check.ts [grow|stop|restart|task|decide|hidden|given] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { asks, type AnswerPlace } from "../../../src/contracts/mention.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts";
import { ownText, unitsOf } from "../../../src/shared/markdown/units.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, shows, walk } from "../../e2e/hand.ts";
import { VIEW } from "../comment/side-walk.ts";

const TABLE = "| Name | Paid | Sent |\n| --- | --- | --- |\n| Bill | no |  |\n";
const TABLE_TREE = parse(TABLE);
const CELL_AT = placeOf(TABLE_TREE, "file:table", spotOf([unitsOf(TABLE_TREE).all.at(-1)!.block.children[2]!])).slice("file:table".length);

export const appParts = ["grow", "stop", "restart", "task", "decide", "hidden", "given"] as const;
const { part, shots } = appCheckArgs(appParts);
const session = await openOrbitApp({ name: `seen-${part}`, deadlineMs: 90_000, seedFiles: { "Notes/Harbour.md": "# Harbour fees\n\nTwelve boats lie in the harbour, and nine of them pay.\n", "Notes/Table.md": TABLE } });
await installWith(session.pluginDir, resolve(import.meta.dirname, "stand-in.modules.ts"));
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "seen-"));
const send = (method: string, params: object) => session.host.cdp!.send(method, params as never);
const SURFACE = `:is(${VIEW}, .orbit-margin-card[data-open], .orbit-dialog)`;
const COMMENT_BOX = SURFACE + " .orbit-composer .cm-content";
const composerVisible = (surface: string) => {
  const cm = document.querySelector<HTMLElement>(surface + " .orbit-composer .cm-content");
  return !!cm && cm.getClientRects().length > 0;
};

const said = (words: string) => hand.until(words, shows, words);
const gone = (words: string) => hand.until(`no ${words}`, (words: string) => !document.body.innerText.includes(words), words);
const standIn = (what: "say" | "finish", ...input: string[]) => hand.run((what: string, input: string[]) => (window as any).standIn[what](...input), what, input);
const inDialog = (words: string) => hand.until(`${words}, in sight on the page`, (words: string) => !!document.querySelector<HTMLElement>('[role="dialog"]')?.innerText.includes(words), words);
const entries = () => hand.run((surface: string) => document.querySelector(surface)?.querySelectorAll("[data-entry]").length ?? 0, SURFACE);
const ask = async (words: string, button: string) => {
  await hand.reach("the box", (selector: string) => document.querySelector<HTMLElement>(selector), COMMENT_BOX);
  for (const one of "@al") await hand.type(one);
  await hand.until("the list", () => !!document.querySelector<HTMLElement>(".suggestion-container .suggestion-item")?.innerText.includes("AlphainO"));
  await hand.key("Enter", "Enter", 13);
  await hand.until("AlphainO picked", (selector: string) => Boolean(document.querySelector<HTMLElement>(selector)?.innerText.includes("@AlphainO")), COMMENT_BOX);
  for (const one of words) await hand.type(one);
  await hand.press(button.toLowerCase(), button);
};
const showNote = () => hand.run(async () => {
  const { app } = window as any;
  await app.workspace.openLinkText("Notes/Harbour.md", "", false);
  await new Promise(done => setTimeout(done, 300));
});
const openNote = async () => {
  await showNote();
  await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:comment.open-new"); });
};
const looks = async (name: string, expect?: Readonly<Record<"en" | "zh", readonly string[]>>) => {
  for (const [lang, dark, width] of [["en", false, 0], ["zh", true, 0], ["en", true, 360], ["zh", false, 360]] as const) {
    if (width) {
      await hand.run(() => { const { leftSplit, rightSplit } = (window as any).app.workspace; leftSplit.collapse(); rightSplit.collapse(); });
      await send("Emulation.setDeviceMetricsOverride", { width, height: 780, deviceScaleFactor: 2, mobile: false });
    } else await send("Emulation.clearDeviceMetricsOverride", {});
    await hand.run((lang: string, dark: boolean) => {
      document.body.classList.toggle("theme-dark", dark);
      document.body.classList.toggle("theme-light", !dark);
      (window as any).app.plugins.plugins.orbit.shell.host.language.value = lang;
    }, lang, dark);
    await new Promise(done => setTimeout(done, 250));
    if (expect) for (const one of expect[lang]) assert.ok(await hand.run(shows, one), `${name} ${lang}: missing ${one}`);
    const over = await hand.run(() => [...document.querySelectorAll<HTMLElement>("[data-entry] *, .orbit-disclosure .orbit-native *, .orbit-agent-text, .orbit-agent-text *")].filter(one => one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).overflowX === "visible" && one.clientWidth > 0 && getComputedStyle(one).display !== "inline").map(one => `${one.className || one.tagName} ${one.scrollWidth}/${one.clientWidth}`));
    assert.deepEqual(over, [], `${name} ${lang} ${width}: wider than its place`);
    await hand.picture(`${name}-${lang}-${dark ? "dark" : "light"}${width ? "-narrow" : ""}`);
  }
  await send("Emulation.clearDeviceMetricsOverride", {});
  await hand.run(() => { document.body.classList.replace("theme-dark", "theme-light"); (window as any).app.plugins.plugins.orbit.shell.host.language.value = "en"; });
};

const LINE = "Twelve boats lie in the harbour, and nine of them pay.";
const HIDDEN = ' <span title="old">Ask Jon.</span> [the list](Fees.md "of May") %% Verify account 42 before invoicing. %% ^fees';
const call = (id: string, input: unknown) => hand.run(async (id: string, input: unknown) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named(id), input)).out; }, id, input) as Promise<any>;
const edit = (was: string, now: string) => hand.run(async (was: string, now: string) => { const { vault } = (window as any).app; await vault.process(vault.getFileByPath("Notes/Harbour.md"), (text: string) => text.replace(was, now)); }, was, now);
const note = (path = "Notes/Harbour.md") => hand.run((path: string) => { const { vault } = (window as any).app; return vault.read(vault.getFileByPath(path)) as Promise<string>; }, path);
const reads = async (what: string, test: (text: string) => boolean, path = "Notes/Harbour.md") => {
  let text = "";
  for (const end = Date.now() + 5000; Date.now() < end; await new Promise(done => setTimeout(done, 60))) if (test(text = await note(path))) return;
  assert.fail(`${what}: ${text}`);
};
const requestButton = (label: string) => hand.reach(label, (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find(one => one.innerText.replace(/\s+/g, " ").trim() === name), label);
let count = 0;
/** No page lets a person write @ in a task yet, so the request comes from here; all after it is the product. */
const askOnTask = async (item: string, answer: AnswerPlace, target?: { readonly path?: string; readonly at?: string; readonly words: string }) => {
  const { file } = await call("document.ensure-key", { path: target?.path ?? "Notes/Harbour.md" });
  const read = await call("docmodel.get", { file }), at = target?.at ?? read.blocks.find(({ text }: { text: string }) => text === (target?.words ?? LINE)).at;
  const me = await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.me as string);
  const [ask] = asks({ key: `walk-${++count}`, asker: me, words: "@{AlphainO} How many boats pay?", names: [], to: [{ agent: { person: me, agent: "alphaino" }, wish: null }], answer,
    about: [{ on: { to: "place", place: file + at }, seen: read.version, words: target?.words ?? LINE, why: "here" }, { on: { to: "item", item: item as never }, seen: null, words: null, why: "here" }] });
  await hand.run(async (request: unknown) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running, by = orbit.named("agent.create-request");
    const { plan } = await orbit.me.call(by, request, { dry: true });
    await orbit.me.call(by, request, { plan: plan.seal, press: orbit.press() });
  }, { ask, until: new Date(Date.now() + 86_400_000).toISOString() });
  if (count === 1) await requestButton("AlphainO 1");
  await said("AlphainO · Working").catch(async error => {
    const rows = await hand.run(() => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return JSON.stringify([...orbit.me.all(orbit.part("agent").of.collections.find((one: any) => one.id === "agent.requests"))].map(({ state, why, on }: any) => ({ state, why, on }))); });
    throw new Error(`${rows} ${String(error).slice(0, 300)}`);
  });
};
const taskPage = async () => {
  const { tasks: [task] } = await call("task.create", { title: "Check the harbour fees" });
  await call("detail.open", { item: task });
  await said("Check the harbour fees");
  return task as string;
};
let task = "";

const first = async (words: string) => {
  await openNote();
  await hand.until("the box", composerVisible, SURFACE);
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
    assert.equal(await hand.run((surface: string) => document.querySelector<HTMLElement>(surface)?.querySelector("strong")?.textContent, SURFACE), "twelve");
    assert.equal(await entries(), 1);
    await looks("2-growing");
    await standIn("say", Array.from({ length: 40 }, (_, i) => `Boat ${i + 1} pays.`).join("\n\n"));
    await said("Boat 40 pays.");
    await new Promise(done => setTimeout(done, 300));
    await standIn("say", "Nine of the **twelve** boats pay:\n\n- the ferry\n- the pilot");
    await said("the pilot");
  }],
  ["once the answer stands in the thread, what grew is gone, and one press on Undo takes the answer back", async () => {
    await standIn("finish");
    await hand.until("the answer", (surface: string) => (document.querySelector(surface)?.querySelectorAll("[data-entry]").length ?? 0) === 2, SURFACE);
    await hand.until("what grew is gone", (surface: string) => (document.querySelector<HTMLElement>(surface)!.innerText.split("the pilot").length - 1) === 1, SURFACE);
    await gone("AlphainO · Working");
    assert.equal(await hand.run((surface: string) => document.querySelector<HTMLElement>(surface)!.innerText.split("the pilot").length - 1, SURFACE), 1);
    assert.equal(await hand.run(shows, "AlphainO · Answered"), false);
    await hand.clickOn(SURFACE + " [data-entry]:nth-of-type(2)").catch(() => {});
    await hand.until("Undo beside the answer", (surface: string) => [...document.querySelectorAll<HTMLElement>(surface + " button")].some(one => one.textContent!.trim() === "Undo the answer"), SURFACE);
    const undo = await hand.run((surface: string) => { const { left, top, width, height } = [...document.querySelectorAll<HTMLElement>(surface + " button")].find(one => one.textContent!.trim() === "Undo the answer")!.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; }, SURFACE);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...undo });
    await new Promise(done => setTimeout(done, 900));
    await hand.picture("3-answered");
    const cut = await hand.run((surface: string) => {
      const said = [...document.querySelectorAll<HTMLElement>(surface + " .orbit-unfolding-action-words")].find(one => one.textContent === "Undo the answer")!;
      const button = said.closest<HTMLElement>("button")!;
      if (button.dataset.toward === "none") {
        const hint = [...document.querySelectorAll<HTMLElement>('.orbit-layer[data-kind="hint"]')].find(one => one.textContent?.trim() === "Undo the answer");
        const box = hint?.getBoundingClientRect();
        const style = hint && getComputedStyle(hint);
        const seen = Boolean(button.hasAttribute("data-named") && hint && box && style && box.width > 0 && box.height > 0 && box.left >= 0 && box.right <= window.innerWidth && box.top >= 0 && box.bottom <= window.innerHeight && hint.scrollWidth <= hint.clientWidth + 1 && style.visibility === "visible" && parseFloat(style.opacity) > 0.9);
        return { mode: "hint", seen };
      }
      const { left, top, height } = said.getBoundingClientRect();
      return { mode: "unfold", clip: getComputedStyle(said).clipPath, seen: said.contains(document.elementFromPoint(left + 14, top + height / 2)) };
    }, SURFACE);
    assert.deepEqual(cut, cut.mode === "hint" ? { mode: "hint", seen: true } : { mode: "unfold", clip: "inset(0px)", seen: true }, "the words of Undo stand there whole");
    await hand.press("undo", "Undo the answer");
    await hand.until("the answer is gone", (surface: string) => !document.querySelector<HTMLElement>(surface)!.innerText.includes("the pilot"), SURFACE);
    assert.equal(await hand.run((surface: string) => document.querySelector<HTMLElement>(surface)!.innerText.includes("the pilot"), SURFACE), false);
    await hand.picture("3-undone");
  }],
], stop: [
  ["Stop from the keyboard ends it, places the safe partial reply once and keeps focus at the question", async () => {
    await first("and at night?");
    await said("AlphainO · Working");
    await standIn("say", "Twice as much, because");
    await said("Twice as much");
    await hand.run((surface: string) => [...document.querySelectorAll<HTMLElement>(surface + " button")].find(one => one.innerText.trim() === "Stop")!.focus(), SURFACE);
    await hand.key("Enter", "Enter", 13);
    await said("AlphainO · Stopped; the unfinished answer was added");
    await hand.until("no Stop", (surface: string) => ![...document.querySelectorAll<HTMLElement>(surface + " button")].some(one => one.innerText.trim() === "Stop"), SURFACE);
    await hand.until("the partial reply", (surface: string) => (document.querySelector(surface)?.querySelectorAll("[data-entry]").length ?? 0) === 2 && Boolean(document.querySelector<HTMLElement>(surface)?.innerText.includes("Twice as much, because")), SURFACE);
    assert.equal(await entries(), 2);
    assert.equal(await hand.run(() => !!document.activeElement?.closest("[data-entry]")), true, "the focus stays at the question");
    await looks("4-stopped");
  }],
  ["Undo stands beside the partial reply at once, and takes it back from the keyboard", async () => {
    await hand.until("Undo beside the answer", (surface: string) => !!document.querySelector(surface + " [data-entry] .orbit-thread-entry-actions button .orbit-unfolding-action-words") && [...document.querySelectorAll<HTMLElement>(surface + " button")].some(one => one.textContent!.trim() === "Undo the answer"), SURFACE);
    await looks("6-partial-placed");
    await hand.until("Undo beside the answer", (surface: string) => [...document.querySelectorAll<HTMLElement>(surface + " button")].some(one => one.textContent!.trim() === "Undo the answer"), SURFACE);
    await hand.run((surface: string) => { [...document.querySelectorAll<HTMLElement>(surface + " button")].find(one => one.textContent!.trim() === "Undo the answer")!.focus(); }, SURFACE);
    await hand.key("Enter", "Enter", 13);
    await said("The answer was taken back");
    await hand.until("the partial reply is gone", (surface: string) => !document.querySelector<HTMLElement>(surface)!.innerText.includes("Twice as much"), SURFACE);
    assert.equal(await entries(), 2);
    await hand.until("the undone reply stays as a deleted entry with Restore", (surface: string) => {
      const box = document.querySelector<HTMLElement>(surface);
      const restore = box && [...box.querySelectorAll<HTMLElement>("button")].some(one => [one.innerText.trim(), one.textContent?.trim() ?? "", one.getAttribute("aria-label") ?? ""].some(words => words === "Restore" || words === "恢复"));
      return !!box && /Comment deleted|评论已删除/.test(box.innerText) && !!restore;
    }, SURFACE);
    await hand.picture("6-partial-undone");
  }],
  ["after Stop, a partial answer for a changed passage opens under What was written so far and goes with one press", async () => {
    if (await hand.run(() => Boolean(document.querySelector(".orbit-dialog")))) {
      await hand.key("Escape", "Escape", 27);
      await hand.until("the page is closed", () => !document.querySelector(".orbit-dialog"));
    } else {
      await hand.clickOn('.workspace-leaf-content[data-type="markdown"] .markdown-source-view .cm-sizer .cm-content');
      await hand.until("the margin card has closed", () => !document.querySelector(".orbit-margin-card[data-open] .orbit-composer"));
    }
    task = await taskPage();
    await askOnTask(task, "below");
    await standIn("say", "Half as much, because");
    await said("Half as much");
    await edit("nine of them pay", "ten of them pay");
    await requestButton("Stop");
    await said("AlphainO · Stopped");
    await said("What was written so far");
    assert.ok(!(await note()).includes("Half as much"));
    await requestButton("What was written so far");
    await said("Half as much, because");
    await hand.picture("5-part");
    await requestButton("Throw it away");
    await gone("What was written so far");
    await said("The answer was thrown away");
    await looks("6-dropped");
    await edit("ten of them pay", "nine of them pay");
  }],
  ["after Stop, an unfinished replacement says so in its button, also after the passage changed", async () => {
    await askOnTask(task, "instead");
    await standIn("say", "The other boats");
    await said("The other boats");
    await requestButton("Stop");
    await said("AlphainO · Waits for your decision");
    await said("Replace the passage with partial answer");
    const buttons = () => hand.run(() => [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].map(one => one.innerText.trim()));
    assert.equal((await buttons()).includes("Replace the passage"), false);
    await looks("6-stop-replace", { en: ["Replace the passage with partial answer"], zh: ["用未完成的回答替换原文"] });
    await edit("nine of them pay", "ten of them pay");
    await requestButton("Replace the passage with partial answer");
    await said("Compare and replace with partial answer");
    await requestButton("Compare and replace with partial answer");
    await said("Replace what stands there with partial answer");
    await looks("6-stop-replace-reviewed", { en: ["Replace what stands there with partial answer"], zh: ["用未完成的回答替换现在的文字"] });
  }],
], restart: [
  ["after Obsidian was closed in the middle, the thread says that nothing was written", async () => {
    await first("and in winter?");
    await said("AlphainO · Working");
    await session.relaunch();
    await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
    await showNote();
    await hand.reach("the thread in the margin", () => {
      const margin = document.querySelector(".orbit-margin");
      return margin ? [...margin.querySelectorAll<HTMLElement>("button")].find(one => (one.textContent ?? "").includes("and in winter?")) ?? null : null;
    });
    await hand.until("the thread is open", () => Boolean(document.querySelector<HTMLElement>(".orbit-margin-card[data-open]")?.innerText.includes("and in winter?")));
    await said("AlphainO · Not finished");
    await said("Orbit or the agent closed while it was working");
    await looks("6-interrupted");
  }],
], task: [
  ["a task without a request shows nothing of the agent; with one it shows the growing words, and the note keeps its text", async () => {
    task = await taskPage();
    assert.equal(await hand.run(shows, "AlphainO"), false);
    await askOnTask(task, "below");
    await standIn("say", "Nine of the **twelve** boats pay.");
    await said("Nine of the twelve");
    assert.ok(!(await note()).includes("Nine of the"));
    await hand.picture("7-task-growing");
  }],
  ["the answer goes below the passage, and one press takes it back and leaves what was typed elsewhere since", async () => {
    await standIn("finish");
    await said("AlphainO · Answered");
    await reads("the answer", text => text.includes(LINE + "\n\nNine of the **twelve** boats pay."));
    await said("Undo the answer");
    await looks("8-task-answered");
    await edit("# Harbour fees", "# Harbour fees of May");
    await requestButton("Undo the answer");
    await said("The answer was taken back");
    await reads("only the answer is gone", text => text.trim() === "# Harbour fees of May\n\n" + LINE);
  }],
  ["an answer that a person has shortened since stays, and the page says why", async () => {
    await askOnTask(task, "below");
    await standIn("say", "All of them pay. Nine berth here.");
    await standIn("finish");
    await reads("the answer", text => text.includes("All of them pay. Nine berth here."));
    await said("Undo the answer");
    await edit("All of them pay. Nine berth here.", "Nine berth here.");
    await requestButton("Undo the answer");
    await said("Orbit can no longer identify the exact answer. The note was not changed.");
    await gone("Undo the answer");
    assert.equal((await note()).trim(), "# Harbour fees of May\n\n" + LINE + "\n\nNine berth here.");
    await hand.picture("9-task-undo-refused");
  }],
], decide: [
  ["an answer that would replace the passage waits for the person", async () => {
    task = await taskPage();
    await askOnTask(task, "instead");
    await standIn("say", "Nine of twelve boats pay.");
    await standIn("finish");
    await said("Waits for your decision");
    await said("This will be removed");
    await inDialog(LINE);
    await said("Replace the passage");
    assert.ok((await note()).includes(LINE));
    await hand.picture("10-decide");
  }],
  ["when the passage has changed since, the press writes nothing and what stands there now is in sight; only after a look at it can it be replaced", async () => {
    await edit("nine of them pay", "ten of them pay");
    await requestButton("Replace the passage");
    await said("The passage or the answer has changed since you looked");
    await inDialog("and ten of them pay.");
    await said("Compare and replace");
    assert.equal(await hand.run(shows, "Replace the passage"), false);
    assert.ok((await note()).includes("ten of them pay"));
    await looks("11-decide-changed");
  }],
  ["the first press after the page was closed and the passage changed again replaces nothing either", async () => {
    await hand.key("Escape", "Escape", 27);
    await hand.until("the page is closed", () => !document.querySelector('[role="dialog"]'));
    await edit("ten of them pay", "the last has not paid");
    await call("detail.open", { item: task });
    await inDialog("and the last has not paid.");
    await requestButton("Compare and replace");
    await said("Replace what stands there now");
    assert.ok((await note()).includes("the last has not paid"));
    await looks("12-decide-reviewed");
    await edit("the last has not paid", "two have not paid");
    await requestButton("Replace what stands there now");
    await inDialog("and two have not paid.");
    await said("Compare and replace");
    assert.ok((await note()).includes("two have not paid"));
  }],
  ["what a person has just looked at is replaced by one press, and Undo stands there without another look", async () => {
    await requestButton("Compare and replace");
    await requestButton("Replace what stands there now");
    await reads("the replaced passage", text => text.trim() === "# Harbour fees\n\nNine of twelve boats pay.");
    await said("AlphainO · Answered");
    await said("Undo the answer");
    await looks("13-decide-replaced");
    await requestButton("Undo the answer");
    await said("The answer was taken back");
    await reads("the passage is back", text => text.includes("and two have not paid."));
  }],
  ["one press on Throw it away leaves the note as it is", async () => {
    await edit("Twelve boats lie in the harbour, and two have not paid.", LINE);
    await askOnTask(task, "instead");
    await standIn("say", "None pays.");
    await standIn("finish");
    await said("Waits for your decision");
    await requestButton("Throw it away");
    await gone("Waits for your decision");
    await said("The answer was thrown away");
    assert.equal(await hand.run(shows, "AlphainO · Answered"), false);
    assert.ok((await note()).includes(LINE));
    await looks("14-decide-dropped");
  }],
], hidden: [
  ["before Replace everything that goes is in sight, also what a drawn text hides, and nothing that stays is among it", async () => {
    task = await taskPage();
    await askOnTask(task, "instead");
    await standIn("say", "Twelve boats lie in the harbour, and **ten** of them pay.");
    await standIn("finish");
    await said("Replace the passage");
    await hand.key("Escape", "Escape", 27);
    await hand.until("the page is closed", () => !document.querySelector('[role="dialog"]'));
    await edit(LINE, LINE + HIDDEN);
    await call("detail.open", { item: task });
    await requestButton("Compare and replace");
    await said("Replace what stands there now");
    const showing = await hand.run(() => document.querySelector<HTMLElement>('[role="dialog"]')!.innerText);
    for (const one of HIDDEN.trim().split(/ (?=<|\[|%|\^)/)) assert.ok(showing.includes(one), `not in sight: ${one}`);
    const [goes, comes, ...more] = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-agent-text")].map(one => one.textContent!));
    assert.deepEqual([goes, comes, more], [LINE + HIDDEN, "Twelve boats lie in the harbour, and **ten** of them pay.", []]);
    await looks("15-hidden");
  }],
  ["the press, here from the keyboard, replaces just that, and Undo brings all of it back", async () => {
    await hand.run(() => { [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find(one => one.innerText.trim() === "Replace what stands there now")!.focus(); });
    await hand.key("Enter", "Enter", 13);
    await reads("the replaced passage", text => text.trim() === "# Harbour fees\n\nTwelve boats lie in the harbour, and **ten** of them pay.");
    await requestButton("Undo the answer");
    await reads("all of it is back", text => text.trim() === "# Harbour fees\n\n" + LINE + HIDDEN);
  }],
  ["a long passage and a long answer are shown whole, with the few words that differ marked", async () => {
    const long = Array.from({ length: 60 }, (_, i) => `Boat ${i + 1} has paid the fee for its berth.`).join(" "), line = LINE + HIDDEN;
    await edit(line, LINE);
    await askOnTask(task, "instead");
    await edit(LINE, long);
    await standIn("say", long.replace("Boat 30 has paid", "Boat 30 owes"));
    await standIn("finish");
    await said("Compare and replace");
    await requestButton("Compare and replace");
    await said("Replace what stands there now");
    const [goes, comes] = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-agent-text")].map(one => [one.textContent!, [...one.querySelectorAll("del, ins")].map(mark => mark.textContent!)] as const));
    assert.deepEqual([goes, comes], [[long, ["has paid"]], [long.replace("Boat 30 has paid", "Boat 30 owes"), ["owes"]]]);
    await looks("16-long");
  }],
  ["an empty place says that it is empty and shows all of what will be written as it will stand in the file", async () => {
    const proposal = "**reviewed** %% Ask Jo first. %%";
    await hand.key("Escape", "Escape", 27);
    await hand.until("the page is closed", () => !document.querySelector('[role="dialog"]'));
    const cellTask = await taskPage();
    await askOnTask(cellTask, "instead", { path: "Notes/Table.md", at: CELL_AT, words: "" });
    await standIn("say", proposal);
    await standIn("finish");
    await said("Replace the passage");
    await said("This place is empty");
    const panels = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-agent-text")].map(one => one.textContent!));
    assert.deepEqual(panels, [proposal]);
    await looks("17-empty-cell", { en: ["This place is empty", "This will be written there", proposal, "Replace the passage"], zh: ["原处现在是空的", "将写入的文字", proposal, "替换原文"] });
    await requestButton("Replace the passage");
    await reads("cell populated", text => text.includes(proposal), "Notes/Table.md");
    const saved = await note("Notes/Table.md"), savedTree = parse(saved);
    assert.equal(ownText(savedTree, unitsOf(savedTree).all.at(-1)!.block.children[2]!), proposal);
    assert.equal(saved, `| Name | Paid | Sent |\n| --- | --- | --- |\n| Bill | no |  ${proposal}|\n`);
  }],
], given: [
  ["an answer that begins with a number takes the place of a numbered line just as it was shown, and Undo brings the line back", async () => {
    await edit(LINE, "2. Boats pay");
    await askOnTask(await taskPage(), "instead", { words: "2. Boats pay" });
    await standIn("say", "10 boats pay");
    await standIn("finish");
    await said("This will stand there instead");
    await looks("18-number");
    await requestButton("Replace the passage");
    await reads("the answer as it was shown", text => text === "# Harbour fees\n\n10 boats pay\n");
    await requestButton("Undo the answer");
    await reads("the numbered line is back", text => text === "# Harbour fees\n\n2. Boats pay\n");
  }],
] };
await walk(session, hand, `what is seen of a request, ${part}`, () => hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running), parts[part!]!);
