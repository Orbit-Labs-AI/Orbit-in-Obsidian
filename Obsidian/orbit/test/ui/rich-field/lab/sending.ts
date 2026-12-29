import type { Base } from "../../../../src/ui/rich-field/index.ts";
import { BASE, boxes } from "./boxes.ts";
import { sleep, type LabHost, type Reporter } from "./harness.ts";

export const setup = {} as const;

export async function run(lab: LabHost, { check }: Reporter): Promise<void> {
  const { box, open, close, focus, get, state, strip, log, texts, button, edit, change, stored, answer, told } = boxes(lab, "en");

  await open({ draft: ["comment", "picks"] });
  await told();
  await focus();
  await lab.type("@陈", 15);
  await sleep(200);
  await lab.enter();
  await sleep(50);
  const chosen = await told();
  check(
    "a pick is told once, and the strip says who is meant",
    chosen.length === 1
      && (chosen[0]?.[2] as { pick?: string; now?: boolean })?.pick === "person:陈一"
      && !(chosen[0]?.[2] as { now?: boolean })?.now
      && (await strip()) === "Asks person:陈一",
    { chosen, strip: await strip() },
  );
  await lab.press("Backspace", { vk: 8 });
  await lab.press("Backspace", { vk: 8 });
  await sleep(30);
  check("its words changed: no pick any more", (await strip()) === "", await strip());
  await lab.eval(() => {
    (globalThis as any).app.workspace.editorSuggest.close();
    return true;
  });
  await lab.letter("z", { mod: true });
  await sleep(50);
  check("undo brings it back", (await strip()) === "Asks person:陈一", { strip: await strip(), text: await get() });
  await lab.eval((id: number) => {
    const { field } = (globalThis as any).__lab.held[id];
    field.view.dispatch({ changes: { from: 0, to: field.view.state.doc.length }, userEvent: "delete" });
    return true;
  }, box.id);
  await lab.eval(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "typed @陈一 and @AlphainO");
    document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    return true;
  });
  await sleep(60);
  await log();
  await lab.enter({ mod: true, wait: 150 });
  const [plain] = await texts();
  check("pasted names are just text", plain?.picks?.length === 0, plain);

  await close();
  await open({ draft: ["comment", "thread-2"], fail: "No connection" });
  await focus();
  await lab.type("keep me");
  await lab.enter({ mod: true, wait: 200 });
  const failed = await state();
  const [try1] = await texts();
  check(
    "it failed: the words are still there, with the reason",
    failed.state === "failed" && failed.bar.includes("No connection") && !failed.locked && (await get()) === "keep me",
    { failed, text: await get() },
  );
  await button("Try again");
  await sleep(200);
  const [try2] = await texts();
  check("tried again: the same key, so nothing is written twice", Boolean(try1?.key) && try1?.key === try2?.key, { try1, try2 });
  await focus();
  await lab.type("!");
  await lab.enter({ mod: true, wait: 200 });
  const [try3] = await texts();
  check("other words get another key", Boolean(try3?.key) && try3?.key !== try1?.key, try3);
  await close();
  await open({ draft: ["comment", "thread-2"], delay: 600 });
  check("closed after a failure: still there", (await get()) === "keep me!", await get());

  await focus();
  await lab.enter({ mod: true, wait: 60 });
  const away = await state();
  await button("Send");
  await lab.enter({ mod: true, wait: 30 });
  check("on its way: locked, a second press sends nothing", away.state === "sending" && away.locked === true && (await texts()).length === 1, away);
  await close();
  await sleep(900);
  check("closed while it was on its way: it arrives and the draft is gone", (await stored(["comment", "thread-2"])) === null);
  await open({ draft: ["comment", "thread-3"], delay: 300, fail: "Refused" });
  await focus();
  await lab.type("do not lose");
  await lab.enter({ mod: true, wait: 40 });
  await close();
  await sleep(600);
  await open({ draft: ["comment", "thread-3"] });
  check("closed while it failed: the draft is there", (await get()) === "do not lose", await get());
  await close();

  await open({ draft: ["chat", "a"], enter: "send" });
  await focus();
  await log();
  await lab.type("- one");
  await lab.enter();
  await lab.type("two");
  await lab.enter();
  await lab.enter();
  await lab.type("and you?");
  await lab.enter({ shift: true });
  await lab.type("Now.");
  await lab.enter({ wait: 200 });
  const said = await texts();
  await lab.type("to @陈", 15);
  await sleep(200);
  await lab.enter({ wait: 120 });
  const picked1 = [await get(), (await log()).length];
  await lab.enter({ wait: 200 });
  const afterChatLog = await log();
  check(
    "a chat: Enter takes the entry of an open list, the next one sends",
    picked1.join("|") === "to @陈一 |0" && afterChatLog.some(entry => (entry as { text?: string }).text === "to @陈一 "),
    { picked1, afterChatLog },
  );
  check(
    "a chat: Enter sends, goes on in a list, Shift Enter makes a line",
    said.length === 1 && said[0]?.text === "- one\n- two\nand you?\nNow.",
    said,
  );
  await close();

  await open({ draft: ["task", "t1", "description"], base: BASE });
  await focus();
  await edit("First", "My first");
  await change(BASE.text.replace("Third", "Their third"), "2");
  await sleep(50);
  check(
    "changed elsewhere, in another paragraph: both changes stand there",
    (await get()) === BASE.text.replace("First", "My first").replace("Third", "Their third"),
    await get(),
  );
  await log();
  await lab.enter({ mod: true, wait: 200 });
  const [joined] = await texts();
  check("it is sent against the version of the other", joined?.base?.revision === "2", joined);
  await close();

  await open({ draft: ["task", "t2", "description"], base: BASE });
  await focus();
  await edit("Second", "My second");
  await change(BASE.text.replace("Second", "Their second"), "2");
  await sleep(50);
  const clash = await state();
  check(
    "changed in the same place: nothing is overwritten, the person is asked",
    clash.state === "changed" && clash.bar.includes("Take theirs") && ((await get()) ?? "").includes("My second"),
    clash,
  );
  await button("Take theirs");
  await sleep(50);
  const theirs = (await get()) ?? "";
  await focus();
  await lab.letter("z", { mod: true });
  await sleep(50);
  check(
    "taking theirs can be undone",
    theirs.includes("Their second") && ((await get()) ?? "").includes("My second"),
    { theirs, undone: await get() },
  );
  await close();

  await open({ draft: ["task", "t3", "description"], base: BASE });
  await focus();
  await edit("First", "My first");
  await lab.eval((base: Base) => {
    let asked = 0;
    (globalThis as any).__lab.answer = () => (asked++ ? { done: true } : { changed: base });
    return true;
  }, { text: BASE.text.replace("Third", "Their third"), revision: "7" });
  await log();
  await lab.enter({ mod: true, wait: 300 });
  const twice = await texts();
  check(
    "found out only at sending: joined and sent once more",
    twice.length === 2
      && twice[1]?.base?.revision === "7"
      && Boolean(twice[1]?.text.includes("My first"))
      && Boolean(twice[1]?.text.includes("Their third")),
    twice.map(({ text, base }) => [text, base?.revision]),
  );
  await answer();
  await close();

  await open({ draft: ["task", "t4", "description"], base: BASE });
  await focus();
  await edit("First", "My first");
  await sleep(350);
  await close();
  await sleep(400);
  await open({ draft: ["task", "t4", "description"], base: { text: BASE.text.replace("Third", "Their third"), revision: "3" } });
  await sleep(100);
  check(
    "changed while the box was closed: joined when it opens again",
    (await get()) === BASE.text.replace("First", "My first").replace("Third", "Their third"),
    await get(),
  );
  await close();

  const third = { text: BASE.text.replace("Third", "Their third"), revision: "5" };
  await open({ draft: ["task", "t8", "description"], base: BASE, delay: 300 });
  await answer({ failed: "Refused" });
  await focus();
  await edit("First", "My first");
  await lab.enter({ mod: true, wait: 60 });
  await change(third.text, third.revision);
  const during8 = (await get()) ?? "";
  await sleep(450);
  await answer();
  check(
    "changed meanwhile, and the sending failed: both changes stand there",
    !during8.includes("Their third") && (await get()) === third.text.replace("First", "My first"),
    { during8, text: await get() },
  );
  await log();
  await focus();
  await lab.enter({ mod: true, wait: 450 });
  check("and the next try is made on theirs", (await texts())[0]?.base?.revision === "5");
  await close();
}
