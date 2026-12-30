import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { NOTE, OTHERS, sleep, type LabHost, type Reporter } from "../../../ui/rich-field/lab/harness.ts";

type Written = { readonly op?: string; readonly at: string; readonly by?: { readonly person: string }; readonly do?: readonly { readonly in: string; readonly set: Readonly<Record<string, any>> }[] };
type Part = (lab: LabHost, reporter: Reporter) => Promise<void>;
const FIELD = '[role="dialog"] .orbit-composer .cm-content';

function hands(lab: LabHost) {
  const seen = () => lab.eval(() => {
    const box = document.querySelector<HTMLElement>('[role="dialog"]'), writing = box?.querySelector<HTMLElement>(".orbit-composer .cm-content"), sideways = [...box?.querySelectorAll<HTMLElement>("*") ?? []].filter(one => one.getBoundingClientRect().right > innerWidth + 1).length;
    return {
      text: box?.innerText ?? "", draft: writing ? writing.querySelector(".cm-placeholder") ? "" : writing.innerText.trim() : null,
      strong: [...box?.querySelectorAll(".orbit-shown strong") ?? []].map(one => one.textContent), entries: box?.querySelectorAll("[data-entry]").length ?? 0,
      focused: Boolean(document.activeElement?.closest(".orbit-composer")), at: document.activeElement?.closest<HTMLElement>("[data-entry]")?.dataset["entry"] ?? null, sideways,
      over: [...box?.querySelectorAll<HTMLElement>(".orbit-dialog-body") ?? []].reduce((most, one) => Math.max(most, one.scrollHeight - one.clientHeight), 0),
    };
  });
  const until = async (holds: (now: Awaited<ReturnType<typeof seen>>) => boolean, most = 3000) => {
    let now = await seen();
    for (const end = Date.now() + most; !holds(now) && Date.now() < end; now = await seen()) await sleep(40);
    return now;
  };
  const press = async (words: string) => {
    const at = await lab.eval(async (text: string) => {
      const found = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button, [role="dialog"] a, [role="menuitem"]')].find(one => [one.innerText.trim(), one.textContent?.trim(), one.getAttribute("aria-label")].includes(text));
      if (!found) return null;
      found.scrollIntoView({ block: "nearest" });
      const { left, top, width, height } = found.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    }, words);
    if (!at) throw new Error(`No button "${words}" in: ${(await seen()).text}`);
    await lab.clickAt(at);
  };
  const open = async (path: string) => {
    await lab.eval(async (at: string) => { (globalThis as any).lab?.close(); await (globalThis as any).app.workspace.openLinkText(at, "", false); }, path);
    await lab.eval(() => { (globalThis as any).app.commands.executeCommandById("orbit:comment.open-new"); });
    return until(now => now.draft !== null && now.focused);
  };
  const lines = async (): Promise<readonly Written[]> => {
    const root = join(lab.device.vault, "Orbit-Ob/log"), found: Written[] = [];
    if (!existsSync(root)) return found;
    for (const device of await readdir(root)) for (const name of (await readdir(join(root, device))).filter(one => one.endsWith(".jsonl")).sort()) for (const line of (await readFile(join(root, device, name), "utf8")).split("\n")) if (line.startsWith("{")) found.push(JSON.parse(line) as Written);
    return found.filter(({ op }) => op?.startsWith("comment.")).sort((a, b) => a.at < b.at ? -1 : 1);
  };
  return { seen, until, press, open, lines, source: () => readFile(join(lab.device.vault, NOTE), "utf8") };
}

const route: Part = async (lab, { check, note }) => {
  const { until, press, open, lines, source } = hands(lab), before = await source();
  const empty = await open(NOTE);
  check("the command opens the box about the whole note, ready to write", empty.focused && empty.draft === "" && empty.text.includes("并发编辑"), empty);
  await lab.type("The **fee** is 40 crowns", 2);
  await lab.enter({ mod: true, wait: 0 });
  await lab.enter({ mod: true, wait: 0 });
  const posted = await until(now => now.entries === 1 && now.strong.length > 0 && now.draft === "");
  check("Mod+Enter pressed twice posts one comment and shows its thread as rich text", posted.entries === 1 && posted.strong.join() === "fee" && posted.draft === "", posted);
  await lab.click(FIELD);
  await lab.type("For every boat", 2);
  await lab.enter({ mod: true, wait: 0 });
  const answered = await until(now => now.entries === 2);
  check("a reply stands below it", answered.entries === 2 && /fee[\s\S]*For every boat/.test(answered.text), answered);
  await lab.picture("answered");
  const fitting = await until(now => now.over <= 1, 1000);
  check("a short thread fits its window, down to the button that sends", fitting.over <= 1, fitting.over);
  for (let turn = 0; turn < 8 && !await lab.eval(() => document.activeElement?.textContent?.includes("Resolve") ?? false); turn += 1) await lab.tab({ shift: true, wait: 30 });
  await lab.enter({ wait: 0 });
  const resolved = await until(now => now.text.includes("is resolved"));
  await lab.picture("resolved");
  check("resolved from the keyboard the thread says so and can still be read", resolved.text.includes("is resolved") && resolved.entries === 2, resolved);
  await press("Reopen");
  const reopened = await until(now => !now.text.includes("is resolved"));
  check("reopened it is open again", !reopened.text.includes("is resolved") && reopened.entries === 2, reopened);
  const written = await lines();
  note("log", written.map(({ op, by, do: did }) => [op, by?.person, did?.map(one => [one.in, one.set])]));
  check("the log holds one act for each step and the note is untouched", written.map(({ op }) => op).join() === "comment.create,comment.reply,comment.resolve,comment.reopen" && await source() === before, written.map(({ op }) => op));

  await lab.click(FIELD);
  await lab.type("half a reply", 2);
  await sleep(500);
  await lab.crash();
  await lab.again(["orbit"]);
  await lab.eval(async () => { for (let turn = 0; turn < 100 && !(globalThis as any).lab; turn += 1) await new Promise(done => setTimeout(done, 50)); });
  await open(NOTE);
  const list = await until(now => now.text.includes("fee"));
  check("after a kill the note lists its thread in plain words", list.text.includes("The fee is 40 crowns"), list);
  await lab.click('[role="dialog"] .orbit-list-line[data-kind="row"]');
  const again = await until(now => now.entries === 2 && now.draft === "half a reply");
  check("the thread, its order and the unsent reply are there", again.entries === 2 && /fee[\s\S]*boat/.test(again.text) && again.draft === "half a reply", again);
  await lab.enter({ mod: true, wait: 0 });
  check("and the reply can be sent", (await until(now => now.entries === 3)).entries === 3 && (await lines()).at(-1)?.op === "comment.reply", await lines());
};

const apart: Part = async (lab, { check }) => {
  const { until, press, open, lines } = hands(lab);
  await lab.eval(() => { const { app } = globalThis as any; app.workspace.detachLeavesOfType("markdown"); app.commands.executeCommandById("orbit:comment.open-new"); });
  await sleep(200);
  check("without an open note it says what to do", (await until(() => true)).text === "" && await lab.eval(() => document.querySelector(".notice")?.textContent === "Open a note first"));
  await open(NOTE);
  await lab.type("fee for boats", 2);
  await lab.enter({ mod: true, wait: 0 });
  await until(now => now.entries === 1);
  await lab.click(FIELD);
  await lab.type("half a reply", 2);
  await sleep(400);
  const other = await open(OTHERS);
  check("another note shows neither the threads nor the drafts of the first", other.entries === 0 && other.draft === "" && !/boats|half a reply/.test(other.text) && other.text.includes("别人的笔记"), other);
  await lab.type("only about the other", 2);
  await sleep(400);
  await open(NOTE);
  const back = await until(now => now.text.includes("fee for boats"));
  check("back on the first note its own thread is there and the draft of the other is not", back.text.includes("fee for boats") && back.draft === "", back);
  await lab.click('[role="dialog"] .orbit-list-line[data-kind="row"]');
  check("the draft of the reply waits in its own thread", (await until(now => now.draft === "half a reply")).draft === "half a reply", await until(() => true));
  const kept = await open(OTHERS);
  check("the draft about the other note waits there", (await until(now => now.draft === "only about the other")).draft === "only about the other", kept);

  await lab.eval(async (path: string) => {
    const { lab: own, app } = globalThis as any;
    own.close();
    await app.workspace.openLinkText(path, "", false);
    const { editor } = app.workspace.activeEditor, line = editor.getValue().split("\n").findIndex((one: string) => one.includes("第二段描述"));
    editor.setSelection({ line, ch: 0 }, { line, ch: 5 });
    app.commands.executeCommandById("orbit:comment.open-new");
  }, NOTE);
  const chosen = await until(now => now.text.includes("whole note"));
  const count = (await lines()).length;
  await lab.picture("selected");
  check("selected words are never taken for the whole note: the box says so and waits", chosen.draft === null && chosen.text.includes("Where the selected words stand"), chosen);
  await press("Comment on the whole note");
  check("after the choice one can write", (await until(now => now.draft === "")).draft === "" && (await lines()).length === count, await until(() => true));
};

const looks: Part = async (lab, { check, note }) => {
  const { until, press, open, lines } = hands(lab);
  const long = `A long word: ${"harbour".repeat(30)}\n\n${"The keeper of the lamp writes down every boat that comes in before dawn. ".repeat(20)}\n\n| Boat | Fee |\n| --- | --- |\n| Skiff | 40 |\n\n\`\`\`\n${"x".repeat(200)}\n\`\`\``;
  const put = (text: string) => lab.eval((words: string) => { const data = new DataTransfer(); data.setData("text/plain", words); document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })); }, text);
  const theme = (dark: boolean) => lab.eval((night: boolean) => { document.body.classList.toggle("theme-dark", night); document.body.classList.toggle("theme-light", !night); }, dark);
  await open(NOTE);
  await put(long);
  await lab.eval(() => { const { orbit } = (globalThis as any).lab, call = orbit.stay; (globalThis as any).labStay = call; orbit.stay = (...given: any[]) => ({ ...call.apply(orbit, given), call: async () => { throw new Error("the disk is full"); } }); });
  await open(NOTE);
  await until(now => now.draft!.includes("harbour"));
  await lab.enter({ mod: true, wait: 0 });
  const failed = await until(now => now.text.includes("disk is full"));
  check("a sending that fails says why and keeps the words", failed.text.includes("Not sent: the disk is full") && failed.draft!.includes("harbour") && (await lines()).length === 0, failed);
  await lab.picture("failed");
  await lab.eval(() => { (globalThis as any).lab.orbit.stay = (globalThis as any).labStay; });
  await open(NOTE);
  await until(now => now.draft!.includes("harbour"));
  await lab.enter({ mod: true, wait: 0 });
  const sent = await until(now => now.entries === 1 && now.draft === "");
  check("tried again it is posted once", sent.entries === 1 && (await lines()).length === 1, sent);
  await lab.click(FIELD);
  await lab.type("Good to know. Then the table can stay.", 2);
  await lab.enter({ mod: true, wait: 0 });
  await until(now => now.entries === 2);
  for (const [size, width, height] of [["wide", 1280, 860], ["phone", 360, 740]] as const) {
    await lab.size(width, height, 2);
    for (const dark of [false, true]) for (const language of ["en", "zh"]) {
      await theme(dark);
      await lab.eval((words: string) => { (globalThis as any).lab.language.value = words; }, language);
      await sleep(200);
      const now = await until(() => true);
      check(`thread, ${size}, ${dark ? "dark" : "light"}, ${language}: nothing leaves the window and nobody else is named`, now.sideways === 0 && !/member|colleague|sign in|成员|同事|登录/i.test(now.text), now);
      await lab.picture(`thread-${size}-${dark ? "dark" : "light"}-${language}`);
    }
  }
  await lab.eval(() => { (globalThis as any).lab.language.value = "en"; });
  await lab.eval(async () => { const { lab: own } = globalThis as any, thread = await own.answer(40); own.close(); await own.openThread(thread); });
  const many = await until(now => now.entries > 0 && now.draft !== null);
  check("a thread of 42 comments opens with its words and its box", /Reply \d+ of the harbour office/.test(many.text) && many.draft === "" && many.sideways === 0, many);
  await sleep(200);
  await lab.picture("many");
  note("many", { drawn: many.entries });
  await lab.eval(async () => { const { lab: own } = globalThis as any; own.close(); await own.openThread("thread:zzzzzzzzzzzzzzzzzzzz").then(undefined, (error: any) => { (globalThis as any).labRefused = error.code; }); await own.openThread((await own.answer(0))); });
  check("a thread that is not here is refused in words, not drawn empty", await lab.eval(() => (globalThis as any).labRefused) === "missing" && (await until(now => now.entries > 0)).entries > 0, await until(() => true));
  await press("More actions");
  await press("All threads");
  await until(now => now.entries === 0 && now.draft !== null);
  await lab.picture("note-phone-dark");
  await lab.size(1280, 860, 2);
  await theme(false);
  await lab.picture("note-wide-light");
  await lab.click(FIELD);
  await lab.type("kept", 2);
  await lab.escape({ wait: 300 });
  check("Escape closes the window", (await until(now => now.text === "")).text === "", await until(() => true));
  const kept = await open(NOTE);
  check("and keeps what was written", (await until(now => now.draft === "kept")).draft === "kept", kept);
};

const refused: Part = async (lab, { check }) => {
  const { until, press, open, lines } = hands(lab), WHY = "Orbit can’t confirm who can see this discussion";
  const privacy = (is: "shared" | "unknown") => lab.eval((now: string) => { (globalThis as any).labPrivacy = now; }, is);
  const send = () => lab.enter({ mod: true, wait: 0 });
  const close = async () => { await lab.escape({ wait: 0 }); await until(now => now.text === ""); };
  await open(NOTE);
  await privacy("unknown");
  await lab.type("40 crowns", 2);
  await send();
  const kept = await until(now => now.text.includes(WHY));
  check("a comment on an unclassified note is refused in plain words and stays in the box", kept.text.includes(WHY) && kept.draft === "40 crowns" && (await lines()).length === 0, kept);
  await lab.picture("refused-comment");
  await close();
  const first = await lab.eval((path: string) => { const { lab: own } = globalThis as any, before = own.keyOf(path); own.rekey(path); return before as string; }, NOTE);
  await privacy("shared");
  await open(NOTE);
  const found = await until(now => now.draft === "40 crowns");
  check("the note has got another key, and the draft is found under the one it was begun with", found.draft === "40 crowns", found);
  await send();
  await until(now => now.entries === 1);
  const written = await lines();
  check("sent again it is one comment under the key of its draft", written.length === 1 && written[0]!.do?.some(({ set }) => set["on"] === first) === true, [first, written]);

  await lab.click(FIELD);
  await privacy("unknown");
  await lab.type("For every boat", 2);
  await send();
  const answer = await until(now => now.text.includes(WHY));
  check("so is a reply", answer.text.includes("Not sent: " + WHY) && answer.draft === "For every boat" && answer.entries === 1, answer);
  await press("Resolve");
  const open1 = await until(now => now.text.includes("Not done"));
  await lab.picture("refused-resolve");
  check("resolving is refused as well, and the reply stays in its box", open1.text.includes("Not done: " + WHY) && !open1.text.includes("is resolved") && open1.draft === "For every boat", open1);
  await privacy("shared");
  await press("Resolve");
  const done = await until(now => now.text.includes("is resolved"));
  check("once it may be done, the refusal is gone", !done.text.includes("Not done") && done.draft === "For every boat", done);
  await privacy("unknown");
  await press("Reopen");
  const still = await until(now => now.text.includes("Not done"));
  check("so is reopening", still.text.includes("Not done: " + WHY) && still.text.includes("is resolved") && still.draft === "For every boat", still);
  check("and none of it was written", (await lines()).map(({ op }) => op).join() === "comment.create,comment.resolve", (await lines()).map(({ op }) => op));
  await privacy("shared");
  await lab.click(FIELD);
  await send();
  const sent = await until(now => now.entries === 2 && now.draft === "");
  check("the reply goes out in the end, once", sent.entries === 2 && sent.draft === "" && !sent.text.includes("is resolved") && (await lines()).length === 3, sent);
};

const late: Part = async (lab, { check }) => {
  const { until, open, lines } = hands(lab);
  const hold = () => lab.eval(() => { const { promise, resolve } = Promise.withResolvers<void>(); Object.assign(globalThis, { labHeld: promise, labLetGo: () => { (globalThis as any).labHeld = undefined; resolve(); } }); });
  await open(NOTE);
  await lab.eval(() => { (globalThis as any).labPrivacy = "unknown"; });
  await lab.type("40 crowns", 2);
  await lab.enter({ mod: true, wait: 0 });
  await until(now => now.text.includes("Not sent"));
  await lab.escape({ wait: 0 });
  await until(now => now.text === "");
  await lab.eval(() => { (globalThis as any).labPrivacy = "shared"; });
  await sleep(500);
  await hold();
  const empty = await open(NOTE);
  await lab.enter({ mod: true, wait: 0 });
  await sleep(200);
  check("the box is open before its draft has come from the disk", empty.draft === "" && (await until(() => true)).entries === 0, empty);
  await lab.eval(() => { (globalThis as any).labLetGo(); });
  const back = await until(now => now.draft === "40 crowns" && now.text.includes("Review it before sending"));
  await lab.picture("late");
  check("Mod+Enter pressed before the draft has come sends nothing: the words are there and the box says so", back.draft === "40 crowns" && back.text.includes("Loaded an earlier draft from this device. Review it before sending.") && (await lines()).length === 0, back);
  await lab.enter({ mod: true, wait: 0 });
  await until(now => now.entries === 1);
  check("pressed again it is sent, once", (await lines()).length === 1, await until(() => true));

  const [thread, comment] = await lab.eval(async () => {
    const { lab: own } = globalThis as any, thread = await own.answer(40), early = own.orbit.me.all(own.comments);
    const wanted = [...early].find((row: any) => row.said.text.includes("**3**")).comment as string;
    own.close();
    await own.openThread(thread, wanted);
    return [thread as string, wanted];
  });
  await until(now => now.at === comment);
  await sleep(400);
  const there = await until(() => true);
  check("opened at one comment the keyboard stands there, not in the box", there.at === comment && !there.focused, [thread, comment, there]);
};

export const parts = { route, apart, looks, refused, late };
