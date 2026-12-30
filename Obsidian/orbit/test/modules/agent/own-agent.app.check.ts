// The person's own agent in the real Obsidian with the build that people get; only the provider stands on this machine: node test/modules/agent/own-agent.app.check.ts [comment|passage|note|task|restart|phone] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { hosts, routeToStandIn, routeWebToStandIn, sampleKeys, StandInProviders } from "../../kit/accounts.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, shows, walk } from "../../e2e/hand.ts";
import { Touch } from "../../e2e/touch.ts";
import { VIEW } from "../comment/side-walk.ts";

export const appParts = ["comment", "passage", "note", "task", "restart", "phone"] as const;
const { part, shots } = appCheckArgs(appParts), providers = new StandInProviders(), server = await providers.serve();
const MODEL = "Gemini 4 Neon", NOTE = "# Harbour fees\n\nTwelve boats lie in the harbour, and nine of them pay.\n";
const session = await openOrbitApp({ name: "own-agent-" + part, deadlineMs: 150_000, seedFiles: { "Notes/Harbour.md": NOTE } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, part === "comment" ? "own-" : part + "-"));

const phone = part === "phone" ? new Touch(session) : null;

const call = (name: string, input: object, press = false, shown = false): Promise<any> => hand.run(async (name: string, input: object, press: boolean, shown: boolean) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, op = orbit.named(name);
  try {
    const plan = shown ? (await orbit.me.call(op, input, { dry: true })).plan.seal : undefined;
    return (await orbit.me.call(op, input, press ? { press: orbit.press(), ...plan ? { plan } : {} } : {})).out ?? null;
  }
  catch (error: any) { return { refused: error.code, says: error.says?.en ?? String(error) }; }
}, name, input, press, shown);
const done = (out: any): any => { assert.ok(!out?.refused, JSON.stringify(out)); return out; };

const next = async () => {
  let timer: ReturnType<typeof setTimeout> | undefined, done = false;
  const wait = providers.next().finally(() => { done = true; });
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      if (done) return;
      void Promise.resolve()
        .then(() => hand.run(() => document.querySelector<HTMLElement>('[role="dialog"]')?.innerText ?? ""))
        .then(text => { if (!done) reject(new Error("nothing reached the provider: " + text.slice(0, 600))); },
          error => { if (!done) reject(error); });
    }, 8000);
  });
  try { return await Promise.race([wait, late]); }
  finally { done = true; if (timer !== undefined) clearTimeout(timer); }
};
const mention = async (words: string) => {
  for (const one of "@al") await hand.type(one);
  await hand.until("the list", () => !!document.querySelector<HTMLElement>(".suggestion-container .suggestion-item")?.innerText.includes("AlphainO"));
  await hand.key("Enter", "Enter", 13);
  for (const one of words) await hand.type(one);
};

/** The same moment on a dark phone screen in Chinese: a picture, and nothing may stick out sideways. */
const small = async (name: string) => {
  const look = (night: boolean, language: string) => hand.run((night: boolean, language: string) => {
    document.body.classList.toggle("theme-dark", night);
    document.body.classList.toggle("theme-light", !night);
    (window as any).app.plugins.plugins.orbit.shell.host.language.value = language;
  }, night, language);
  await hand.run(() => { const { leftSplit, rightSplit } = (window as any).app.workspace; leftSplit.collapse(); rightSplit.collapse(); });
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });
  await look(true, "zh");
  await new Promise(done => setTimeout(done, 400));
  await hand.picture(name + "-360-dark-zh");
  const over = await hand.run((surface: string) => {
    const box = document.querySelector<HTMLElement>(surface) ?? document.querySelector<HTMLElement>(".orbit-margin") ?? document.querySelector<HTMLElement>(".orbit-note-panel:not([data-beside])");
    if (!box) return [];
    const bounds = box.getBoundingClientRect(), range = document.createRange(), out: string[] = [];
    const unseen = (el: Element) => Boolean(el.closest("[data-unseen], [hidden], [aria-hidden=true]")) || getComputedStyle(el).visibility === "hidden" || getComputedStyle(el).display === "none";
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!node.textContent?.trim() || !parent || unseen(parent)) continue;
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) if (rect.width > 1 && rect.height > 1 && (rect.right > bounds.right + 1 || rect.left < bounds.left - 1)) out.push("text " + node.textContent.trim().slice(0, 24));
    }
    for (const el of box.querySelectorAll<HTMLElement>(".orbit-icon svg, .orbit-icon, svg, img")) {
      const style = getComputedStyle(el), rect = el.getBoundingClientRect();
      if (!unseen(el) && style.visibility !== "hidden" && style.display !== "none" && rect.width > 1 && rect.height > 1 && (rect.right > bounds.right + 1 || rect.left < bounds.left - 1)) out.push("icon " + el.className);
    }
    return out.slice(0, 4);
  }, SURFACE);
  await look(false, "en");
  await session.host.cdp!.send("Emulation.clearDeviceMetricsOverride");
  await new Promise(done => setTimeout(done, 200));
  assert.deepEqual(over, [], name + ": something seen stands outside sideways");
};

let asking: Awaited<ReturnType<typeof providers.next>>;
type Steps = readonly (readonly [string, () => Promise<void>])[];
const pressBelow = async (label: string, words: string) => {
  await hand.until(label, words => {
    const found = [...document.querySelectorAll<HTMLElement>("button, [role=button]")].filter(one => one.getClientRects().length && one.innerText.trim() === words).at(-1);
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
const SURFACE = `:is(${VIEW}, .orbit-margin-card[data-open], .orbit-dialog)`;
const COMMENT_BOX = SURFACE + " .orbit-composer .cm-content";
const composerFocused = (surface: string) => {
  const active = document.activeElement as HTMLElement | null;
  return !!active?.classList.contains("cm-content") && active.getClientRects().length > 0 && !!active.closest(".orbit-composer")?.closest(surface);
};
const begin: Steps = [
  ["on the page Agents the person connects an account with a key, chooses a model, and agrees to what it costs and sends", async () => {
    await hand.run(async () => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("config.open"), { page: "agents" });
    });
    await pressBelow("connect", "Connect an account");
    await pressBelow("the provider", "Google");
    await hand.until("the provider is selected", () => document.querySelector('.orbit-dialog [role=radio][aria-checked=true]')?.textContent?.trim() === "Google");
    await into('.orbit-dialog input[type="password"]', sampleKeys.google);
    await pressBelow("save", "Connect");
    await hand.until("the models", () => !!document.querySelector<HTMLElement>(".orbit-dialog-title")?.innerText.includes("Choose a model"));
    await into('.orbit-dialog input[role="combobox"]', MODEL);
    await hand.until("the model", model => document.querySelector(".orbit-dialog [role=option]")?.textContent?.includes(model), MODEL);
    await hand.key("Enter", "Enter", 13);
    await pressBelow("use it", "Use " + MODEL);
    await hand.until("where the words go", shows, "go to Google");
    await hand.picture("0-terms");
    await pressBelow("agree", "Agree");
    await closed();
    await hand.until("nothing is left to do", () => !!document.querySelector('.orbit-setting-state[data-tone="good"]'));
    await hand.picture("0-ready");
    await hand.run(() => { (window as any).app.setting.close(); });
  }],
];
const comment: Steps = [
  ["one press on Comment sends the question to the provider, over the worker and the door", async () => {
    await hand.run(async () => {
      const { app } = window as any;
      await app.workspace.openLinkText("Notes/Harbour.md", "", false);
      await new Promise(done => setTimeout(done, 300));
      app.commands.executeCommandById("orbit:comment.open-new");
    });
    await hand.until("the box", composerFocused, SURFACE);
    await mention("how many boats pay?");
    await hand.until("the line", shows, "on your Google account");
    await hand.press("send", "Comment");
    asking = await next();
    assert.ok(asking.body.includes("how many boats pay?"), "the question isn't in what was sent: " + asking.body.slice(0, 600));
    assert.ok(asking.body.includes("nine of them pay"), "the note isn't in what was sent: " + asking.body.slice(0, 600));
    await hand.until("at work", shows, "AlphainO · Working");
    await hand.picture("1-at-work");
  }],
  ["the words of the model grow below the question", async () => {
    asking.say("Nine of ");
    await hand.until("the first words", shows, "Nine of");
    await hand.picture("2-growing");
    asking.say("the twelve boats pay.");
    await hand.until("more words", shows, "Nine of the twelve boats pay.");
  }],
  ["at its end the answer stands in the thread as a comment of the agent", async () => {
    asking.end();
    await hand.until("the answer", (surface: string) => {
      const box = document.querySelector<HTMLElement>(surface);
      return !!box && box.querySelectorAll("[data-entry]").length === 2 && document.body.innerText.includes("Nine of the twelve boats pay.") && !document.body.innerText.includes("Working");
    }, SURFACE);
    await hand.picture("3-answer");
    await small("3-answer");
  }],
  ["Stop ends the call at the provider and places the partial reply once", async () => {
    await hand.reach("the reply box", (selector: string) => document.querySelector<HTMLElement>(selector), COMMENT_BOX);
    await mention("and at night?");
    await hand.press("reply", "Reply");
    asking = await next();
    asking.say("Twice as");
    await hand.until("the first words", shows, "Twice as");
    await hand.press("stop", "Stop");
    await hand.until("stopped", shows, "AlphainO · Stopped");
    for (const end = Date.now() + 3000; !asking.left && Date.now() < end; await new Promise(done => setTimeout(done, 50)));
    assert.ok(asking.left, "the call goes on at the provider");
    await hand.until("the partial answer", (surface: string) => {
      const box = document.querySelector<HTMLElement>(surface);
      return !!box && box.querySelectorAll("[data-entry]").length === 4 && document.body.innerText.includes("Twice as");
    }, SURFACE);
    await hand.picture("4-stopped");
  }],
  ["one press takes the answer back, and the question stays", async () => {
    await hand.press("undo the partial reply", "Undo the answer");
    await hand.until("the partial answer is gone", () => !document.body.innerText.includes("Twice as"));
    await hand.press("undo", "Undo the answer");
    await hand.until("the answer is gone", () => !document.body.innerText.includes("Nine of the twelve boats pay."));
    assert.ok(await hand.run(shows, "how many boats pay?"));
    await hand.picture("5-undone");
  }],
];
/** The one text that the model gets, as the provider received it. */
const questionIn = (body: string): string => {
  let found = "";
  JSON.parse(body, (_, value: unknown) => { if (typeof value === "string" && value.includes("\nQuestion:\n")) found = value; return value; });
  assert.ok(found, "no question in what was sent: " + body.slice(0, 600));
  return found;
};
const inOrder = (text: string, parts: readonly string[]): void => {
  let at = -1;
  for (const part of parts) { const next = text.indexOf(part, at + 1); assert.ok(next > at, `"${part}" isn't there, or not in its place: ${text.slice(Math.max(0, at), at + 650)}`); at = next; }
};
const MARKED = "nine of them pay", passage: Steps = [
  ["a question on marked words sends exactly these words as its subject, behind the question and before the note", async () => {
    await hand.run(async (words: string) => {
      const { app } = window as any;
      await app.workspace.openLinkText("Notes/Harbour.md", "", false);
      await new Promise(done => setTimeout(done, 300));
      const { editor } = app.workspace.activeEditor, from = editor.getValue().indexOf(words);
      editor.setSelection(editor.offsetToPos(from), editor.offsetToPos(from + words.length));
      app.commands.executeCommandById("orbit:comment.open-new");
    }, MARKED);
    await hand.until("the box with the marked words", (words: string, surface: string) => {
      const active = document.activeElement as HTMLElement | null, box = document.querySelector<HTMLElement>(surface);
      return box?.querySelector<HTMLElement>(".orbit-thread-passage-text")?.innerText === words
        && !!active?.classList.contains("cm-content") && active.getClientRects().length > 0 && !!active.closest(".orbit-composer")?.closest(surface);
    }, MARKED, SURFACE);
    await mention("is this right?");
    await hand.until("the line", shows, "on your Google account");
    await hand.picture("1-before-send");
    await hand.press("send", "Comment");
    asking = await next();
    inOrder(questionIn(asking.body), ["is this right?", "The discussion above is about this passage.\nIn the note today: unchanged", `As it was chosen and as it stands now, under "Harbour fees":\n${MARKED}\n`, "Twelve boats lie in the harbour", "Question:\n"]);
    asking.say("Yes, nine of them pay.");
    asking.end();
    await hand.until("the answer", (surface: string) => {
      const box = document.querySelector<HTMLElement>(surface);
      return !!box && box.querySelectorAll("[data-entry]").length === 2 && !document.body.innerText.includes("Working");
    }, SURFACE);
    await hand.picture("2-answer");
    await small("2-answer");
  }],
  ["once the words were typed over, the next question has both, with the standing that the thread itself shows", async () => {
    await hand.until("the comment place", (surface: string) => Boolean(document.querySelector(surface + " .orbit-composer")), SURFACE);
    if (await hand.run(() => Boolean(document.querySelector(".orbit-dialog")))) {
      await hand.key("Escape", "Escape", 27);
      await hand.until("closed", () => !document.querySelector(".orbit-dialog"));
    } else {
      await hand.clickOn('.workspace-leaf-content[data-type="markdown"] .markdown-source-view .cm-sizer .cm-content');
      await hand.until("the margin card has closed", () => !document.querySelector(".orbit-margin-card[data-open] .orbit-composer"));
    }
    const marginPath = await hand.run(() => {
      const visible = (selector: string) => {
        const el = document.querySelector<HTMLElement>(selector);
        return Boolean(el && el.getClientRects().length > 0);
      };
      return visible(".orbit-margin") && !visible('.workspace-leaf-content[data-type="orbit-comment.side"]');
    });
    await hand.run((words: string, openNew: boolean) => {
      const { app } = window as any, { editor } = app.workspace.activeEditor, from = editor.getValue().indexOf(words);
      editor.replaceRange("eleven of them pay", editor.offsetToPos(from), editor.offsetToPos(from + words.length));
      editor.setCursor({ line: 0, ch: 0 });
      if (openNew) app.commands.executeCommandById("orbit:comment.open-new");
    }, MARKED, !marginPath);
    if (marginPath) {
      await hand.reach("the thread in the margin", () => {
        const margin = document.querySelector(".orbit-margin");
        return margin ? [...margin.querySelectorAll<HTMLElement>("button")].find(one => (one.textContent ?? "").includes("is this right?")) ?? null : null;
      });
    } else {
      await hand.until("the thread in the list", (surface: string) => [...document.querySelectorAll<HTMLElement>(surface + " *")].some(one => !one.children.length && one.textContent!.includes("is this right?")), SURFACE);
      await hand.run((surface: string) => { [...document.querySelectorAll<HTMLElement>(surface + " *")].filter(one => !one.children.length && one.textContent!.includes("is this right?")).at(-1)!.click(); }, SURFACE);
    }
    const standing = (surface: string) => {
      const box = document.querySelector<HTMLElement>(surface);
      return box?.querySelector<HTMLElement>(".orbit-thread-passage :is(.orbit-state-mark, .orbit-thread-passage-says)")?.innerText.trim() ?? "";
    };
    let said = "";
    for (let still = 0, turn = 0; still < 5 && turn < 80; turn += 1) {
      await new Promise(done => setTimeout(done, 100));
      const next = await hand.run(standing, SURFACE);
      still = next && next === said ? still + 1 : 0;
      said = next;
    }
    assert.ok(said, "the thread says what became of the passage");
    console.log("    the thread says: " + said);
    await hand.picture("3-standing");
    await hand.reach("the reply box", (selector: string) => document.querySelector<HTMLElement>(selector), COMMENT_BOX);
    await mention("and now?");
    await hand.press("reply", "Reply");
    asking = await next();
    const atSend = await hand.run(standing, SURFACE);
    assert.equal(atSend, said, "the thread still says the same when the question goes out");
    const question = questionIn(asking.body);
    inOrder(question, ["and now?", "In the note today: " + atSend, `As it was chosen, under "Harbour fees":\n${MARKED}\n`, "eleven of them pay", "Question:\n"]);
    assert.ok(question.includes(MARKED), "the question has the passage as it was chosen");
    assert.ok(question.includes("eleven of them pay"), "the question has the passage as it stands now");
    asking.say("Now it says eleven.");
    asking.end();
    await hand.until("the answer", (surface: string) => {
      const box = document.querySelector<HTMLElement>(surface);
      return !!box && box.querySelectorAll("[data-entry]").length === 4 && !document.body.innerText.includes("Working");
    }, SURFACE);
    await hand.picture("3-changed");
    await small("3-changed");
  }],
];
const written = () => hand.run(() => (window as any).app.workspace.activeEditor.editor.getValue() as string);
const reads = async (wanted: string) => {
  let is = "";
  for (const end = Date.now() + 6000; Date.now() < end; await new Promise(done => setTimeout(done, 60))) if ((is = await written()) === wanted) return;
  assert.equal(is, wanted);
};
const QUESTION = NOTE + "\n@AlphainO how many boats pay?";
const ASK = '.orbit-note-panel .orbit-action-row-end > .orbit-button[data-tone="main"]';
const askBelow = async (words: string) => {
  await hand.run(() => {
    const { editor } = (window as any).app.workspace.activeEditor;
    editor.focus();
    editor.setCursor({ line: editor.lastLine(), ch: editor.getLine(editor.lastLine()).length });
  });
  await hand.key("Enter", "Enter", 13);
  await hand.key("Enter", "Enter", 13);
  await mention(words);
  await hand.until("Ask", (ask: string) => {
    const all = [...document.querySelectorAll<HTMLElement>(ask)];
    all.forEach((one, at) => { one.toggleAttribute("data-last", at === all.length - 1); });
    return all.length > 0;
  }, ASK);
  await hand.clickOn(ASK + "[data-last]");
  return next();
};
const note: Steps = [
  ["a press on Ask beside the name in the text sends the question with its note", async () => {
    await hand.run(async () => {
      const { workspace } = (window as any).app;
      await workspace.openLinkText("Notes/Harbour.md", "", false);
      await new Promise(done => setTimeout(done, 300));
      const { editor } = workspace.activeEditor;
      editor.setValue(editor.getValue() + "\n");
      editor.setCursor({ line: editor.lastLine(), ch: 0 });
      editor.focus();
    });
    await mention("how many boats pay?");
    await reads(QUESTION);
    await hand.until("Ask", (ask: string) => [...document.querySelectorAll<HTMLElement>(ask)].some(one => one.getClientRects().length), ASK);
    await hand.picture("1-waits");
    assert.equal(providers.answers.length, 0, "a picked name asks by itself");
    await hand.clickOn(ASK);
    asking = await next();
    await hand.until("at work", shows, "Working");
    await hand.picture("2-at-work");
    assert.ok(asking.body.includes("how many boats pay?"), "the question isn't in what was sent: " + asking.body.slice(0, 600));
    assert.ok(asking.body.includes("nine of them pay"), "the note isn't in what was sent: " + asking.body.slice(asking.body.indexOf("If the material"), asking.body.indexOf("If the material") + 1000));
  }],
  ["the words grow beside the question, and the note itself keeps its text until the end", async () => {
    asking.say("Nine of ");
    await hand.until("the first words", shows, "Nine of");
    assert.equal(await written(), QUESTION);
    await hand.picture("3-growing");
    await small("3-growing");
    asking.say("the twelve boats pay.");
    asking.end();
    await reads(QUESTION + "\n\nNine of the twelve boats pay.");
    await hand.until("nothing but the sign for Undo is left", () => { const all = [...document.querySelectorAll<HTMLElement>(".orbit-note-panel")]; return all.length === 1 && all[0]!.hasAttribute("data-beside"); });
    await hand.picture("4-answer");
    await small("4-answer");
  }],
  ["one press takes the answer back and leaves what was typed elsewhere since", async () => {
    await hand.run(() => {
      const { editor } = (window as any).app.workspace.activeEditor;
      editor.focus();
      editor.setSelection({ line: 2, ch: 0 }, { line: 2, ch: "Twelve".length });
    });
    await hand.type("Two");
    await reads(QUESTION.replace("Twelve", "Two") + "\n\nNine of the twelve boats pay.");
    await hand.press("undo", "Undo the answer");
    await reads(QUESTION.replace("Twelve", "Two"));
    await hand.until("the question waits again", (ask: string) => document.querySelectorAll(ask).length === 1, ASK);
    await hand.picture("5-undone");
  }],
  ["an untracked change above a final answer gives a reason and leaves both texts", async () => {
    const again = await askBelow("please count again."), before = await written();
    again.say("Nine pay.");
    again.end();
    await reads(before + "\n\nNine pay.");
    await hand.until("undo is offered", shows, "Undo the answer");
    await hand.run(() => { const { editor } = (window as any).app.workspace.activeEditor; editor.replaceRange("Four", { line: 2, ch: 0 }, { line: 2, ch: "Two".length }); });
    await hand.press("undo", "Undo the answer");
    await hand.until("refusal", shows, "The note was not changed.");
    await hand.until("the refused Undo is gone", () => !document.body.innerText.includes("Undo the answer"));
    await reads(before.replace("Two", "Four") + "\n\nNine pay.");
    await hand.picture("6-untracked");
  }],
  ["a cut code answer previews the closing line, copies the original and inserts and undoes the preview once", async () => {
    const open = "The fees:\n\n```js\nconst boats = 12;\nconst pay = ";
    await hand.run(() => { navigator.clipboard.writeText = async text => { (window as any).copied = text; }; });
    const cut = await askBelow("please show it as code."), before = await written();
    cut.say(open);
    cut.end({}, "MAX_TOKENS");
    const closed = open + "\n```";
    await hand.until("the exact preview", (expected: string) => [...document.querySelectorAll(".orbit-agent-text")].some(box => box.textContent === expected), closed);
    await hand.until("the insertion press", shows, "Insert partial answer below the paragraph");
    await pressBelow("copy", "Copy the answer");
    await hand.until("what was copied", () => (window as any).copied !== undefined);
    assert.equal(await hand.run(() => (window as any).copied), open);
    await reads(before);
    await hand.picture("7-open-code");
    await small("7-open-code");
    await pressBelow("insert", "Insert partial answer below the paragraph");
    await reads(before + "\n\n" + closed);
    await pressBelow("undo code", "Undo the answer");
    await reads(before);
    await hand.picture("8-code-undone");
  }],
];
const BOX = ".orbit-dialog .orbit-composer .cm-content";
const task: Steps = [
  ["a question in the thread of a task reaches the provider with the task", async () => {
    const [item] = done(await call("task.create", { title: "Count the boats in the harbour", description: "Nine of the twelve pay." })).tasks;
    done(await call("detail.open", { item }));
    await hand.press("the comments", "Comments");
    await hand.until("the field of the thread", selector => !!document.querySelector(selector), BOX);
    await hand.run(selector => { document.querySelector(selector)!.scrollIntoView({ block: "center" }); }, BOX);
    await hand.clickOn(BOX);
    await hand.until("the caret", selector => !!document.activeElement?.closest(selector), BOX);
    await mention("how many boats pay?");
    await hand.until("the line", shows, "on your Google account");
    await hand.picture("1-before-send");
    await hand.press("send", "Comment");
    asking = await next();
    await hand.until("at work", shows, "Working");
    asking.say("Nine of ");
    await hand.until("the first words", shows, "Nine of");
    await hand.picture("2-growing");
    assert.ok(asking.body.includes("how many boats pay?"), "the question isn't in what was sent: " + asking.body.slice(0, 600));
    assert.ok(asking.body.includes("Count the boats in the harbour") && asking.body.includes("Nine of the twelve pay."), "the task isn't in what was sent: " + asking.body.slice(asking.body.indexOf("If the material"), asking.body.indexOf("If the material") + 1500));
  }],
  ["its answer stands in the same thread on the page of the task", async () => {
    asking.say("twelve, says the task.");
    asking.end();
    await hand.until("the answer", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog [data-entry]")].filter(one => one.innerText.includes("Nine of twelve, says the task.")).length === 1 && !document.body.innerText.includes("Working"));
    assert.equal(await hand.run(() => document.querySelectorAll(".orbit-dialog").length), 1);
    await hand.picture("3-answer");
    await small("3-answer");
  }],
  ["one press takes the answer back, and the question stays", async () => {
    await hand.press("undo", "Undo the answer");
    await hand.until("the answer is gone", () => !document.body.innerText.includes("Nine of twelve, says the task."));
    assert.ok(await hand.run(shows, "how many boats pay?"));
    await hand.picture("4-undone");
  }],
];
const ready = async () => {
  await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
  if (!phone) return hand.run(routeToStandIn, server.port, Object.values(hosts));
  if (!await hand.run(() => (window as any).app.isMobile)) {
    await session.host.cdp!.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${routeWebToStandIn})(${server.port}, ${JSON.stringify(Object.values(hosts))})` });
    await phone.emulate("phone");
  }
  if (await hand.run(shows, "Keep as copy")) {
    await hand.press("the seeded vault is a copy", "Keep as copy");
    await hand.until("the move notice has closed", () => !document.body.innerText.includes("Keep as copy"));
  }
  assert.deepEqual(await hand.run(() => {
    const { services } = (window as any).app.plugins.plugins.orbit;
    return [services.surroundings.service.form, !!services.processes, services.net.service.streams];
  }), ["phone", false, true]);
};
const restart: Steps = [
  ...phone ? [["the phone sets a budget and answer length before asking", async () => {
    done(await call("config.update", { for: "device", set: { "model.month-limit": 7 } }, true));
    done(await call("config.update", { for: "person", set: { "model.longest-answer": 8_000 } }, true));
  }] as const] : [],
  comment[0]!,
  ["Obsidian ends in the middle of an answer; after the start the thread says so, and nothing goes out again", async () => {
    asking.say("Nine of ");
    await hand.until("the first words", shows, "Nine of");
    const sent = providers.answers.length;
    if (phone) assert.equal(await hand.run(shows, "What was written so far"), false);
    const before = phone && done(await call("model.list-usage", {}));
    if (phone) await phone.killAndReturn(performance.now(), 0);
    else await session.relaunch();
    await ready();
    await hand.run(async () => {
      const { app } = window as any;
      await app.workspace.openLinkText("Notes/Harbour.md", "", false);
      await new Promise(done => setTimeout(done, 300));
    });
    if (phone) {
      await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:comment.open-new"); });
      await hand.until("the thread in the list", (surface: string) => [...document.querySelectorAll<HTMLElement>(surface + " *")].some(one => !one.children.length && one.textContent!.includes("how many boats pay?")), SURFACE);
      await hand.run((surface: string) => { [...document.querySelectorAll<HTMLElement>(surface + " *")].filter(one => !one.children.length && one.textContent!.includes("how many boats pay?")).at(-1)!.click(); }, SURFACE);
    } else {
      await hand.reach("the thread in the margin", () => {
        const margin = document.querySelector(".orbit-margin");
        return margin ? [...margin.querySelectorAll<HTMLElement>("button")].find(one => (one.textContent ?? "").includes("how many boats pay?")) ?? null : null;
      });
    }
    await hand.until("the reason", () => ["no answer was written", "the connection broke"].some(words => document.body.innerText.includes(words)) && !document.body.innerText.includes("Working"));
    if (phone) {
      assert.deepEqual([before.limit, before.lines.length, before.lines[0]?.requests, before.lines[0]?.atMost], [7, 1, 1, 1]);
      assert.ok(before.cost > 0);
      assert.deepEqual(done(await call("model.list-usage", {})), before);
    }
    await hand.picture("1-after-restart");
    await hand.until("the partial reply stands in the thread once", (surface: string) => {
      const box = document.querySelector<HTMLElement>(surface);
      return !!box && box.querySelectorAll("[data-entry]").length === 2 && box.innerText.includes("Nine of");
    }, SURFACE);
    await new Promise(done => setTimeout(done, 1500));
    assert.equal(providers.answers.length, sent, "something went out again by itself");
  }],
  ["the account, the model and the yes are still there, and the next question is answered", async () => {
    await hand.reach("the reply box", (selector: string) => document.querySelector<HTMLElement>(selector), COMMENT_BOX);
    await mention("once more, how many?");
    await hand.press("reply", "Reply");
    asking = await next();
    asking.say("Nine.");
    asking.end();
    await hand.until("the answer", (surface: string) => {
      const box = document.querySelector<HTMLElement>(surface);
      return !!box && box.querySelectorAll("[data-entry]").length === 4 && !document.body.innerText.includes("Working");
    }, SURFACE);
    if (phone) {
      const { lines } = done(await call("model.list-usage", {}));
      assert.deepEqual([providers.answers.length, lines.length, lines[0]?.requests, lines[0]?.atMost], [2, 1, 2, 1]);
    }
    await hand.picture("2-next-answer");
  }],
];
try {
  await walk(session, hand, "one's own agent", ready, [...begin, ...{ comment, passage, note, task, restart, phone: restart }[part as "comment" | "passage" | "note" | "task" | "restart" | "phone"]]);
} finally { await server.close(); }
