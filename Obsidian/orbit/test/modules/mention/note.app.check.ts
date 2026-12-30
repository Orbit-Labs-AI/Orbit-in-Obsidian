// An agent's name in the text of a note, in the real Obsidian: node test/modules/mention/note.app.check.ts [ask|still|big|line|asked|cut] [folder for pictures]
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, shows, walk } from "../../e2e/hand.ts";

export const appParts = ["ask", "still", "big", "line", "asked", "cut"] as const;
const [which = appParts[0], shotsArg] = process.argv.slice(2), shots = shotsArg ?? process.env["ORBIT_APP_PICTURES"] ?? process.env["ORBIT_SHOTS_DIR"], NOTE = "Notes/Harbour.md";
const session = await openOrbitApp({ name: `note-${which}`, deadlineMs: 120_000, seedFiles: {
  [NOTE]: "# Harbour fees\n\nTwelve boats lie here.\n\n\n\nThe harbour closes at ten.\n", "Notes/Tide.md": "# Tide\n",
} });
await installWith(session.pluginDir, resolve(import.meta.dirname, ["line", "asked", "big", "cut"].includes(which) ? "note.modules.ts" : "../agent/stand-in.modules.ts"));
const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params), hand = new Hand(send, shots && `${shots}/note-${which}-`);

const COMMAND = process.platform === "darwin" ? 4 : 2, wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const letters = async (text: string) => { for (const one of text) await hand.type(one); };
const enter = (modifiers = 0) => hand.key("Enter", "Enter", 13, modifiers);
const text = () => hand.run(() => (window as any).app.workspace.activeEditor.editor.getValue() as string);
const ASK = '.orbit-note-panel .orbit-action-row-end > .orbit-button[data-tone="main"]';
const asks = () => hand.run((ask: string) => [...document.querySelectorAll<HTMLElement>(ask)].filter(one => one.getClientRects().length).map(one => one.innerText.trim()), ASK);
const waits = async (count: number) => {
  let is: readonly string[] = [];
  for (const end = Date.now() + 4000; Date.now() < end; await wait(50)) if ((is = await asks()).length === count) return;
  assert.fail(`${count} names should wait, not ${JSON.stringify(is)}: ${await text()}`);
};
const requests = () => hand.run(() => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, { of } = orbit.part("agent");
  return [...orbit.me.all(of.collections.find((one: any) => one.id === "agent.requests"))].map(({ state, request }: any) => state === "working" && (window as any).standIn.asked.at(-1)?.request !== request ? "not begun" : state as string);
});
const states = async (...wanted: string[]) => {
  let is: readonly string[] = [];
  for (const end = Date.now() + 6000; Date.now() < end; await wait(60)) if (JSON.stringify(is = await requests()) === JSON.stringify(wanted)) return;
  assert.deepEqual(is, wanted);
};
const answer = (words: string) => hand.run((words: string) => { const { standIn } = window as any; standIn.say(words); standIn.finish(); }, words);
const fail = (why: string) => hand.run((why: string) => { (window as any).standIn.fail(why); }, why);
const open = (path = NOTE) => hand.run(async (path: string) => {
  const { workspace } = (window as any).app;
  await workspace.openLinkText(path, "", false);
  await new Promise(done => setTimeout(done, 200));
  workspace.activeEditor.editor.focus();
}, path);
const caret = (line: number) => hand.run((line: number) => { const { editor } = (window as any).app.workspace.activeEditor; editor.setCursor({ line, ch: editor.getLine(line).length }); editor.focus(); }, line);
const pick = async (before: string, after: string) => {
  await letters(`${before}@al`);
  await hand.until("the list", () => [...document.querySelectorAll<HTMLElement>(".suggestion-container .suggestion-item")][0]?.innerText.includes("AlphainO"));
  await enter();
  await letters(after);
};
const lined = () => hand.until("the terms", shows, "on the account ");
const stripSays = async (label: string, model: string, facts: string) => {
  let seen: { row: string; panel: string } = { row: "", panel: "" };
  for (const end = Date.now() + 8000; Date.now() < end; await wait(60)) {
    seen = await hand.run(() => {
      const panel = [...document.querySelectorAll<HTMLElement>(".orbit-note-panel")].find(one => one.getClientRects().length);
      const row = panel?.querySelector<HTMLElement>(".orbit-action-row");
      return { row: row?.innerText.replace(/\s+/g, " ").trim() ?? "", panel: panel?.innerText.replace(/\s+/g, " ").trim() ?? "" };
    });
    if (seen.row.includes(model) && seen.panel.includes(facts)) return;
  }
  assert.fail(`${label}: expected model "${model}" and facts "${facts}" in the mention strip, saw ${JSON.stringify(seen)}`);
};
const body = (...paragraphs: string[]) => `# Harbour fees\n\nTwelve boats lie here.\n\n${paragraphs.join("\n\n")}\n\nThe harbour closes at ten.\n`;

const ask: readonly (readonly [string, () => Promise<void>])[] = [
  ["the name that was picked waits with Ask beside it, and nothing has started", async () => {
    await open();
    await caret(4);
    await pick("", "how many boats pay?");
    await waits(1);
    await lined();
    const [ask, panel] = await hand.run((ask: string) => [ask, ".orbit-note-panel"].map(one => document.querySelector(one)!.getBoundingClientRect().right), ASK);
    assert.ok(Math.abs(ask! - panel!) < 1, `Ask ends where the line below the question ends: ${ask} ${panel}`);
    await hand.picture("1-waits");
    assert.equal(await text(), body("@AlphainO how many boats pay?"));
    await states();
  }],
  ["Mod+Enter asks once, the name waits no more, and the answer stands below the paragraph", async () => {
    await enter(COMMAND);
    await states("working");
    await waits(0);
    await hand.picture("2-asked");
    await answer("Nine of the twelve boats pay.");
    await states("answered");
    assert.equal(await text(), body("@AlphainO how many boats pay?", "Nine of the twelve boats pay."));
    await hand.picture("3-answer");
  }],
  ["one step of undo takes the answer back, and the question does not wait again", async () => {
    await hand.run(() => (window as any).app.workspace.activeEditor.editor.undo());
    assert.equal(await text(), body("@AlphainO how many boats pay?"));
    await wait(400);
    await waits(0);
    await states("answered");
  }],
  ["a click on Ask asks about a list item, and the answer comes while the person goes on writing", async () => {
    await caret(4);
    await enter(); await enter();
    await pick("- ", "and at night?");
    await waits(1);
    await lined();
    await hand.clickOn(ASK);
    await states("answered", "working");
    await enter(); await enter(); await enter();
    await letters("Meanwhile.");
    await answer("Twice as much.");
    await states("answered", "answered");
    assert.equal(await text(), body("@AlphainO how many boats pay?", "- @AlphainO and at night?", "Twice as much.", "Meanwhile."));
    await hand.picture("4-item");
  }],
  ["a failed answer says why, shows the terms line and Ask again beside Hide, and Ask again sends once", async () => {
    await caret(10);
    await enter(); await enter();
    await pick("", "and on Sunday?");
    await waits(1);
    await lined();
    await enter(COMMAND);
    await states("answered", "answered", "working");
    await fail("provider");
    await states("answered", "answered", "failed");
    await hand.until("failure reason", shows, "takes no more questions");
    await hand.until("terms line", shows, "on the account ");
    await hand.until("Ask again button", () => [...document.querySelectorAll<HTMLButtonElement>(".orbit-note-panel button")].some(b => b.innerText.trim() === "Ask again"));
    await hand.picture("5-failed-ask-again");
    await hand.press("Ask again", "Ask again");
    await states("answered", "answered", "failed", "working");
    await answer("Harbour is free on Sunday.");
    await states("answered", "answered", "failed", "answered");
    assert.equal(await text(), body("@AlphainO how many boats pay?", "- @AlphainO and at night?", "Twice as much.", "Meanwhile.", "@AlphainO and on Sunday?", "Harbour is free on Sunday."));
    await hand.picture("6-asked-again");
  }],
];

const still: readonly (readonly [string, () => Promise<void>])[] = [
  ["Mod+Enter in a paragraph where no name waits does what it does without Orbit", async () => {
    const press = async (): Promise<string> => {
      await open();
      await hand.run((words: string) => (window as any).app.workspace.activeEditor.editor.setValue(words), body("A plain paragraph."));
      await caret(2);
      await enter(COMMAND);
      await wait(150);
      return text();
    };
    await hand.run(async () => { const { plugins } = (window as any).app; await plugins.plugins.orbit.running.orbit.still(); await plugins.disablePlugin("orbit"); });
    const without = await press();
    await hand.run(() => (window as any).app.plugins.enablePlugin("orbit"));
    await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
    await wait(500);
    assert.equal(await press(), without);
    await hand.run((words: string) => (window as any).app.workspace.activeEditor.editor.setValue(words), "# Harbour fees\n\nTwelve boats lie here.\n\n\n\nThe harbour closes at ten.\n");
  }],
  ["a blank, a new line, another paragraph, undo and redo start nothing", async () => {
    await open();
    await caret(4);
    await pick("", "how many boats pay? ");
    await enter(); await enter();
    await letters("More words.");
    await hand.run(() => { const { editor } = (window as any).app.workspace.activeEditor; editor.undo(); editor.undo(); editor.redo(); editor.redo(); });
    await waits(1);
    await states();
  }],
  ["a name that is pasted never waits", async () => {
    await caret(2);
    await hand.run(() => { const { editor } = (window as any).app.workspace.activeEditor; editor.replaceSelection(" @AlphainO what?"); });
    await wait(500);
    await waits(1);
    await states();
  }],
  ["another note and back starts nothing, and the name still waits", async () => {
    await open("Notes/Tide.md");
    await waits(0);
    await open();
    await waits(1);
    await hand.picture("1-back");
    await states();
  }],
  ["a restart of Orbit starts nothing", async () => {
    await hand.run(async () => { const { plugins } = (window as any).app; await plugins.disablePlugin("orbit"); await plugins.enablePlugin("orbit"); });
    await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
    await wait(1500);
    await states();
  }],
];

const big: readonly (readonly [string, () => Promise<void>])[] = [
  ["in a note of 1 MB with a waiting name a key takes no longer than before", async () => {
    await open();
    const took = await hand.run(async () => {
      const { app } = window as any, path = "Notes/Big.md", { editor } = (await (async () => {
        await app.vault.create(path, Array.from({ length: 5000 }, (_, at) => at % 10 ? `Paragraph ${at} ${"word and more ".repeat(14)}` : `## Part ${at}`).join("\n\n") + "\n\n");
        await app.workspace.openLinkText(path, "", false);
        await new Promise(done => setTimeout(done, 800));
        return app.workspace.activeEditor;
      })());
      editor.setCursor({ line: editor.lastLine(), ch: 0 });
      editor.focus();
      const measure = async () => {
        const all: number[] = [];
        for (let at = 0; at < 60; at++) { const start = performance.now(); editor.replaceSelection("x"); all.push(performance.now() - start); await new Promise(done => setTimeout(done, 20)); }
        return all.sort((a, b) => a - b)[30]!;
      };
      (window as any).measure = measure;
      return measure();
    });
    await letters("\n\n");
    await pick("", "why ");
    await waits(1);
    const now = await hand.run(() => (window as any).measure() as Promise<number>);
    console.log(`    one key: ${took.toFixed(2)} ms before, ${now.toFixed(2)} ms with a waiting name`);
    assert.ok(now < took + 3, `${took} ms before, ${now} ms now`);
    await states();
  }],
];

const show = async (night: boolean, language: "en" | "zh", width: number) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height: width < 500 ? 740 : 800, deviceScaleFactor: 1, mobile: width < 500 });
  await hand.run((night: boolean, language: string) => {
    document.body.classList.toggle("theme-dark", night);
    document.body.classList.toggle("theme-light", !night);
    (window as any).app.plugins.plugins.orbit.shell.host.language.value = language;
  }, night, language);
  await wait(200);
};
const pictures = async (name: string) => {
  for (const width of [1100, 360]) for (const night of [false, true]) for (const language of ["en", "zh"] as const) {
    await show(night, language, width);
    await hand.run(() => { const { workspace } = (window as any).app; if (innerWidth < 500) workspace.leftSplit.collapse(); workspace.rightSplit.collapse(); });
    await wait(250);
    const outside = await hand.run(() => {
      const panels = [...document.querySelectorAll<HTMLElement>(".orbit-note-panel")].filter(one => one.getClientRects().length > 0);
      const range = document.createRange();
      return panels.flatMap(panel => {
        const bounds = panel.getBoundingClientRect(), over: string[] = [];
        if (bounds.right > innerWidth + 1 || bounds.left < -1) over.push("panel");
        const inside = panel.hasAttribute("data-beside") ? () => true : (box: DOMRect) => box.right <= bounds.right + 1 && box.left >= bounds.left - 1;
        const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const parent = node.parentElement;
          if (!node.textContent?.trim() || !parent || parent.closest("[data-unseen], [hidden], [aria-hidden=true]") || getComputedStyle(parent).visibility === "hidden") continue;
          range.selectNodeContents(node);
          for (const box of range.getClientRects()) if (box.width > 1 && box.height > 1 && (!inside(box) || box.right > innerWidth + 1 || box.left < -1)) over.push("text " + node.textContent.trim().slice(0, 24));
        }
        for (const el of panel.querySelectorAll<HTMLElement>(".orbit-icon svg, .orbit-icon, svg, img")) {
          const style = getComputedStyle(el), box = el.getBoundingClientRect();
          if (!el.closest("[data-unseen], [hidden], [aria-hidden=true]") && style.visibility !== "hidden" && style.display !== "none" && box.width > 1 && box.height > 1 && (!inside(box) || box.right > innerWidth + 1 || box.left < -1)) over.push("icon " + el.className);
        }
        return over.length ? [over.slice(0, 4)] : [];
      });
    });
    await hand.picture(`${name}-${width}-${night ? "dark" : "light"}-${language}`);
    assert.deepEqual(outside, [], `${name} ${width}: something stands outside`);
  }
  await show(false, "en", 1100);
  await send("Emulation.clearDeviceMetricsOverride");
};
const say = (words: string) => hand.run((words: string) => (window as any).standIn.say(words), words);
const line: readonly (readonly [string, () => Promise<void>])[] = [
  ["below the paragraph stands who is asked and with which model", async () => {
    await open();
    await caret(4);
    await pick("", "how many boats pay?");
    await waits(1);
    await stripSays("the line", "stand-in", "on the account nobody · The words go to nowhere.example.");
    await pictures("line");
  }],
  ["terms that change unseen are shown first: nothing goes out, and the name waits again", async () => {
    await hand.run(() => { (window as any).standIn.account = "somebody"; });
    await caret(4);
    await enter(COMMAND);
    await hand.until("the reason", shows, "so nothing was sent. Look at them");
    await stripSays("the new terms", "stand-in", "on the account somebody · The words go to nowhere.example.");
    await waits(1);
    await states();
    assert.equal(await hand.run(() => (window as any).standIn.asked.length), 0);
    await pictures("terms");
  }],
  ["the model that is chosen there goes with the request, once", async () => {
    await hand.press("the model", "stand-in", "left", 0);
    await hand.press("a model", "Large");
    await stripSays("the choice", "Large", "on the account somebody · The words go to nowhere.example.");
    await caret(4);
    await enter(COMMAND);
    await states("working");
    assert.deepEqual(await hand.run(() => (window as any).standIn.asked.map(({ ask }: any) => ask.wish.model)), ["sample/large"]);
  }],
  ["while it works another question waits in line with Answer now", async () => {
    await enter(); await enter();
    await pick("", "and who else?");
    await waits(1);
    await enter(COMMAND);
    await states("working", "waiting");
    await waits(0);
    await hand.until("the waiting line", shows, "Waiting in line");
    await hand.until("Answer now", () => [...document.querySelectorAll<HTMLElement>(".orbit-note-panel button")].some(one => one.getClientRects().length && one.innerText.trim() === "Answer now"));
    await pictures("waiting");
    await answer("Nine of them pay.");
    await states("answered", "working");
    await answer("Ten of them pay.");
    await states("answered", "answered");
  }],
];

const asked: readonly (readonly [string, () => Promise<void>])[] = [
  ["below the paragraph the words grow, with Stop beside them", async () => {
    await open();
    await caret(4);
    await pick("", "how many boats pay?");
    await lined();
    await enter(COMMAND);
    await states("working");
    await say("Nine of the");
    await hand.until("the growing words", shows, "Nine of the");
    await pictures("working");
  }],
  ["a paragraph that changed meanwhile keeps its words; the answer waits below it and goes in with one press", async () => {
    await caret(4);
    await letters(" Tell me");
    await answer("Nine of the twelve boats pay.");
    await states("failed");
    assert.equal(await text(), body("@AlphainO how many boats pay? Tell me"));
    await hand.until("what was kept", shows, "Nine of the twelve boats pay.");
    await pictures("kept");
    await hand.press("the answer", "Insert below the paragraph");
    await states("answered");
    assert.equal(await text(), body("@AlphainO how many boats pay? Tell me", "Nine of the twelve boats pay."));
    await wait(300);
    await pictures("answered");
  }],
  ["nothing stands between the question and its answer; Undo is a sign at the end of the question", async () => {
    await hand.until("only the sign", () => { const all = [...document.querySelectorAll<HTMLElement>(".orbit-note-panel")]; return all.length === 1 && all[0]!.hasAttribute("data-beside"); });
    const lines = await hand.run(() => [".orbit-pick-chip", ".orbit-note-panel button"].map(one => document.querySelector(one)!.getBoundingClientRect()).map(({ top, bottom }) => (top + bottom) / 2));
    assert.ok(Math.abs(lines[0]! - lines[1]!) < 6, `Undo stands in the line of the question: ${lines}`);
  }],
];

const ASKED = "@AlphainO how many boats pay?", ANSWER = "Nine of the twelve boats pay.", WITHOUT = "# Harbour fees\n\nTwelve boats lie here.\n\nThe harbour closes at ten.\n";
const box = () => hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-note-panel")].filter(one => one.getClientRects().length).map(one => one.innerText));
const restart = async () => {
  await hand.run(async () => { const { plugins } = (window as any).app; await plugins.plugins.orbit.running.orbit.still(); await plugins.disablePlugin("orbit"); await plugins.enablePlugin("orbit"); });
  await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
};
const takeOut = (words: string) => hand.run((words: string) => {
  const { editor } = (window as any).app.workspace.activeEditor, from = editor.getValue().indexOf(words);
  editor.setSelection(editor.offsetToPos(from), editor.offsetToPos(from + words.length));
  editor.focus();
}, words).then(() => hand.key("Backspace", "Backspace", 8));
const cut: readonly (readonly [string, () => Promise<void>])[] = [
  ["the paragraph is cut while the agent works: the box stays where it stood, and the words go on growing", async () => {
    await open();
    await caret(4);
    await pick("", "how many boats pay?");
    await lined();
    await enter(COMMAND);
    await states("working");
    await say("Nine of the");
    await hand.until("the growing words", shows, "Nine of the");
    await takeOut(`${ASKED}\n\n`);
    await wait(500);
    assert.equal(await text(), WITHOUT);
    const [one, more] = await box();
    assert.ok(one?.includes("Working") && one.includes("Nine of the") && more === undefined, one);
    const [before, panel, after] = await hand.run(() => {
      const line = (words: string) => [...document.querySelectorAll<HTMLElement>(".cm-line")].find(one => one.innerText.includes(words))!.getBoundingClientRect().top;
      return [line("Twelve boats"), document.querySelector(".orbit-note-panel")!.getBoundingClientRect().top, line("The harbour closes")];
    });
    assert.ok(before! < panel! && panel! < after!, `${before} ${panel} ${after}`);
    await pictures("cut-working");
  }],
  ["the answer is written nowhere; the box says why, shows it and copies it", async () => {
    await answer(ANSWER);
    await states("failed");
    await hand.until("the answer", shows, ANSWER);
    await hand.until("the question", shows, `What was asked: “${ASKED}”`);
    assert.equal(await text(), WITHOUT);
    const [one] = await box();
    assert.ok(one!.includes("The passage of the question can’t be found"), one);
    assert.ok(!one!.includes("Insert"), one);
    await hand.run(() => { navigator.clipboard.writeText = async words => { (window as any).copied = words; }; });
    await hand.press("the answer", "Copy the answer");
    await hand.until("the copy", (words: string) => (window as any).copied === words, ANSWER);
    await wait(300);
    await pictures("cut-kept");
  }],
  ["another note and back, and a restart of Orbit, keep the box", async () => {
    await open("Notes/Tide.md");
    await wait(400);
    assert.deepEqual(await box(), []);
    await open();
    await hand.until("the answer after coming back", shows, ANSWER);
    await restart();
    await hand.until("the answer after the restart", shows, ANSWER);
    assert.equal((await box()).length, 1);
    assert.equal(await text(), WITHOUT);
    await pictures("cut-restarted");
  }],
  ["Hide puts it away for good, and the text stays as it was", async () => {
    await hand.press("the box", "Hide");
    await hand.until("no box", () => !document.querySelector(".orbit-note-panel"));
    await restart();
    await wait(1000);
    assert.deepEqual([await box(), await text()], [[], WITHOUT]);
  }],
  ["only the name is cut: the rest of the paragraph stays, and the answer goes below it with one press", async () => {
    await caret(2);
    await enter(); await enter();
    await pick("", "how many boats pay?");
    await lined();
    await enter(COMMAND);
    await states("failed", "working");
    await takeOut("@AlphainO ");
    await answer(ANSWER);
    await states("failed", "failed");
    await hand.until("the answer", shows, ANSWER);
    assert.ok(!(await text()).includes(ANSWER));
    await pictures("cut-name");
    await hand.press("the answer", "Insert below the paragraph");
    await states("failed", "answered");
    assert.equal(await text(), body("how many boats pay?", ANSWER));
    await hand.until("no box", () => !document.querySelector(".orbit-note-panel"));
  }],
];

await walk(session, hand, `a name in a note: ${which}`, () => hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running), { ask, still, big, line, asked, cut }[which as "ask"]);
