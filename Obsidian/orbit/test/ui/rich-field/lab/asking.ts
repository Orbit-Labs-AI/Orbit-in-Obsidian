import { BASE, boxes } from "./boxes.ts";
import { sleep, type LabHost, type Reporter } from "./harness.ts";

export const setup = {} as const;

export async function run(lab: LabHost, { check }: Reporter): Promise<void> {
  const { box, open, close, focus, begin, get, state, strip, log, texts, button, stored, answer, trigger, told } = boxes(lab, "en");

  await open();
  const ask = async (words: string, options: Record<string, unknown> = {}): Promise<void> => {
    await close();
    await told();
    await open({ draft: ["ask", words], made: "comment:7", ...options });
    await focus();
    await log();
    await lab.type("@alph", 15);
    await sleep(180);
    await lab.enter();
    await lab.type(words, 8);
    await told();
  };

  await ask("one");
  await lab.eval((id: number) => {
    const buttons = [...(globalThis as any).__lab.held[id].box.el.querySelectorAll(".orbit-composer-strip button")] as HTMLButtonElement[];
    buttons.find(el => el.textContent === "Opus")?.click();
    return true;
  }, box.id);
  await sleep(400);
  check(
    "the strip gives a pick another model, and the draft knows it",
    (await strip()) === "Asks agent:AlphainO/opus"
      && (await stored(["ask", "one"]))?.picks?.[0]?.value === "agent:AlphainO/opus",
    { strip: await strip(), draft: await stored(["ask", "one"]) },
  );
  await focus();
  await lab.enter({ mod: true, wait: 200 });
  let [gone] = await texts();
  let heard = await told();
  check(
    "sent: asked before, told afterwards, with one key, question agreed, and what was made",
    gone?.picks[0]?.value === "agent:AlphainO/opus"
      && gone.question === "agreed"
      && heard[0]?.[0] === "before"
      && heard[0]?.[2] === gone.key
      && heard.at(-1)?.[0] === "sent"
      && heard.at(-1)?.[2] === gone.key
      && heard.at(-1)?.[4] === "comment:7"
      && (await strip()) === "",
    { gone, heard },
  );

  await close();
  await open({ draft: ["ask", "table"], made: "comment:8" });
  await focus();
  await log();
  await lab.eval((id: number) => {
    (globalThis as any).__lab.held[id].field.insert("| who | what |\n| --- | --- |\n| a | b |\n\nend");
    return true;
  }, box.id);
  await sleep(250);
  await lab.click(".modal .cm-table-widget tr:nth-child(1) td:first-child");
  await sleep(150);
  await lab.type(" @alph", 15);
  await sleep(200);
  await lab.enter({ wait: 80 });
  await lab.type("counts", 10);
  await lab.tab({ wait: 150 });
  await lab.type("birds", 10);
  await sleep(60);
  const inTable = await strip();
  await lab.enter({ mod: true, wait: 250 });
  const [row] = await texts();
  const [cell] = row?.picks ?? [];
  await told();
  check(
    "picked in a table cell, and typed on in it: it is still a pick, and stands where its words stand",
    inTable.startsWith("Asks agent:AlphainO")
      && row?.picks.length === 1
      && Boolean(cell)
      && row.text.slice(cell!.from, cell!.to) === "@AlphainO"
      && /@AlphainO counts/.test(row.text)
      && /birds +\|/.test(row.text),
    { inTable, row },
  );

  await ask("two");
  await trigger({ before: "no" });
  await lab.enter({ mod: true, wait: 200 });
  let now = await state();
  heard = await told();
  check(
    "the question is answered with no: back to the draft, nothing failed, nothing left",
    now.state === "draft"
      && !now.locked
      && now.bar === ""
      && (await get()) === "@AlphainO two"
      && !(await texts()).length
      && !heard.some(([what]) => what === "sent"),
    { now, heard },
  );

  await trigger({ before: "throws" });
  await lab.enter({ mod: true, wait: 200 });
  now = await state();
  for (let i = 0; i < 10 && now.state === "sending"; i++) {
    await sleep(100);
    now = await state();
  }
  check(
    "the question fails: it says so and the words can still go",
    now.state === "asking" && now.locked === true
      && now.bar.includes("the agent is away") && now.bar.includes("Send without asking")
      && (await get()) === "@AlphainO two" && !(await texts()).length,
    now,
  );
  await button("Send without asking");
  await sleep(200);
  [gone] = await texts();
  heard = await told();
  check(
    "sent without asking: the name is a word, question is skipped, and nobody is woken",
    gone?.text === "@AlphainO two"
      && gone.question === "skipped"
      && !gone.picks.length
      && !heard.some(([what]) => what === "sent")
      && (await get()) === "",
    { gone, heard },
  );

  await ask("three");
  await trigger({ before: "hangs" });
  await lab.enter({ mod: true, wait: 100 });
  const early = await state();
  await sleep(450);
  const late = await state();
  await button("Back to the text");
  await sleep(50);
  const again = await state();
  await focus();
  await lab.type("!");
  check(
    "the question hangs: after a moment there are two ways past it, one of them back",
    early.bar === ""
      && early.locked === true
      && late.bar.includes("Waiting")
      && again.state === "draft"
      && (await get()) === "@AlphainO three!"
      && !(await texts()).length,
    { early, late, again, text: await get() },
  );

  await lab.eval(() => {
    let n = 0;
    (globalThis as any).__lab.answer = () => (n++ ? null : { failed: "offline" });
    return true;
  });
  await lab.enter({ mod: true, wait: 550 });
  await button("Send without asking");
  await sleep(150);
  await button("Try again");
  await sleep(200);
  const tries = await texts();
  await answer();
  check(
    "the other way, on a bad line: both tries carry one key, skipped question, and no pick",
    tries.length === 2
      && tries[0]?.key === tries[1]?.key
      && tries.every(({ text, picks, question }) => text === "@AlphainO three!" && !picks.length && question === "skipped")
      && !(await told()).some(([what]) => what === "sent"),
    tries,
  );

  await ask("four");
  await lab.enter({ mod: true, wait: 100 });
  await close();
  await sleep(350);
  await trigger();
  check(
    "closed over an open question: the draft waits, nothing left",
    (await stored(["ask", "four"]))?.text === "@AlphainO four" && !(await texts()).length,
    await stored(["ask", "four"]),
  );

  await ask("five");
  await lab.eval(() => {
    const w = (globalThis as any).__lab;
    w.triggers.all.delete(w.mention);
    return true;
  });
  await lab.enter({ mod: true, wait: 200 });
  [gone] = await texts();
  heard = await told();
  await lab.eval(() => {
    const w = (globalThis as any).__lab;
    w.triggers.add(w.mention);
    return true;
  });
  check(
    "its module was switched off: the words go, nobody is woken",
    gone?.text === "@AlphainO five" && !gone.picks.length && !heard.length,
    { gone, heard },
  );

  await ask("six");
  await trigger({ hears: "throws" });
  await lab.enter({ mod: true, wait: 250 });
  await lab.type("next", 8);
  now = await state();
  await trigger();
  const first6 = (await told()).find(([what]) => what === "sent");
  await button("Ask again");
  await sleep(150);
  const second6 = (await told()).find(([what]) => what === "sent");
  check(
    "sent, but the trigger failed: the words are out, it says so, and asking again carries the same key",
    (await get()) === "next"
      && now.bar.includes("Sent, but nobody was asked: the agent is away")
      && Boolean(first6?.[2])
      && first6?.[2] === second6?.[2]
      && (await state()).bar === "",
    { now, first6, second6 },
  );

  await close();
  await told();
  await open({ draft: ["mention", "p1"], enter: "send", sendEmpty: "Ask about this paragraph" });
  await focus();
  await log();
  const ctaLabel = () =>
    lab.eval((id: number) => {
      const btn = (globalThis as any).__lab.held[id].box.el.querySelector(".mod-cta") as HTMLButtonElement;
      return btn.disabled ? "off" : btn.textContent ?? "";
    }, box.id);
  const labels = [await ctaLabel()];
  await lab.type("Why");
  labels.push(await ctaLabel());
  for (let n = 0; n < 3; n++) await lab.press("Backspace", { vk: 8, wait: 20 });
  await lab.enter({ wait: 200 });
  const empty = await log();
  check(
    "a box that may go without a word says so on its button, and goes",
    labels.join() === "Ask about this paragraph,Send" && empty.length === 1 && (empty[0] as { text?: string }).text === "",
    { labels, empty },
  );
  await close();

  await open({ kind: "text", shape: "short", draft: ["ask", "text"], base: BASE });
  await begin();
  await lab.type(" @alph", 15);
  await sleep(180);
  await lab.enter();
  await told();
  await log();
  await lab.enter({ mod: true, wait: 200 });
  const [kept1] = await texts();
  check(
    "a text in place is saved with its names and wakes nobody",
    kept1?.action === "save" && kept1.picks[0]?.value === "agent:AlphainO" && !(await told()).length,
    kept1,
  );
  await close();

  await open({ draft: ["ask", "lapsed"], made: "comment:9" });
  await focus();
  await log();
  await lab.type("@alph", 15);
  await sleep(180);
  await lab.enter();
  await lab.type("hi", 8);
  await lab.eval((id: number) => {
    const { field } = (globalThis as any).__lab.held[id];
    field.focus(0);
    return true;
  }, box.id);
  await lab.type("\\", 15);
  await sleep(350);
  const stripEscaped = await strip();
  await close();
  await open({ draft: ["ask", "lapsed"], made: "comment:9" });
  await focus();
  await log();
  await told();
  await answer({ failed: "lapsed" });
  await lab.enter({ mod: true, wait: 200 });
  const [escapedSend] = await texts();
  const escapedHeard = await told();
  await answer(null);
  await lab.eval((id: number) => {
    const { field } = (globalThis as any).__lab.held[id];
    field.view.dispatch({ changes: { from: 0, to: 1 }, userEvent: "delete.backward" });
    return true;
  }, box.id);
  await sleep(150);
  const stripRestored = await strip();
  await lab.enter({ mod: true, wait: 200 });
  const [restoredSend] = await texts();
  check(
    "an escaped pick moves to lapsed across draft reopen and counts again when the backslash goes",
    stripEscaped === ""
      && escapedSend?.picks.length === 0
      && escapedSend?.lapsed.length === 1
      && escapedSend.lapsed[0]?.from === 1
      && escapedHeard.length === 0
      && stripRestored.startsWith("Asks agent:AlphainO")
      && restoredSend?.picks.length === 1
      && restoredSend.picks[0]?.from === 0
      && restoredSend.lapsed.length === 0,
    { stripEscaped, escapedSend, escapedHeard, stripRestored, restoredSend },
  );
  await close();

  await open({ draft: ["ask", "pasted"], made: "comment:10" });
  await focus();
  await log();
  await told();
  await lab.type("@alph", 15);
  await sleep(180);
  await lab.enter();
  await lab.eval((id: number) => {
    const { field } = (globalThis as any).__lab.held[id];
    field.view.dispatch({ selection: { anchor: 0, head: 9 } });
    field.insert("@AlphainO");
    return true;
  }, box.id);
  await sleep(150);
  await told();
  const stripPasted = await strip();
  await lab.enter({ mod: true, wait: 200 });
  const [pastedSend] = await texts();
  check(
    "pasting the same text over a pick ends it without leaving a lapsed entry",
    stripPasted === ""
      && pastedSend?.picks.length === 0
      && pastedSend?.lapsed.length === 0
      && !(await told()).length,
    { stripPasted, pastedSend },
  );
  await close();

  await open({ draft: ["ask", "swap-and-drag"], made: "comment:11" });
  await focus();
  await log();
  await told();
  await lab.type("@alph", 15);
  await sleep(180);
  await lab.enter();
  await lab.type("please", 8);
  await lab.eval((id: number) => {
    const { field } = (globalThis as any).__lab.held[id];
    const len = field.view.state.doc.length;
    field.view.dispatch({ changes: { from: len, insert: "\nsecond" }, selection: { anchor: len + 4 } });
    field.view.focus();
    (globalThis as any).app.commands.executeCommandById("editor:swap-line-up");
    return true;
  }, box.id);
  await sleep(150);
  const stripSwapped = await strip();
  const textSwapped = await get();
  await lab.eval((id: number) => {
    const { field } = (globalThis as any).__lab.held[id];
    const doc = field.view.state.doc.toString();
    const at = doc.indexOf("@AlphainO");
    field.view.dispatch({
      changes: [{ from: at, to: at + 9 }, { from: 0, insert: "@AlphainO " }],
      userEvent: "move.drop",
    });
    return true;
  }, box.id);
  await sleep(150);
  await told();
  const stripDragged = await strip();
  await focus();
  await lab.enter({ mod: true, wait: 350 });
  const [draggedSend] = await texts();
  check(
    "Obsidian swap-line-up keeps a pick alive, and dragging it via move.drop makes it lapsed on Send",
    textSwapped?.startsWith("second\n")
      && stripSwapped.startsWith("Asks agent:AlphainO")
      && stripDragged === ""
      && draggedSend?.picks.length === 0
      && draggedSend?.lapsed.length === 1
      && draggedSend.lapsed[0]?.from === 0
      && !(await told()).length,
    { textSwapped, stripSwapped, stripDragged, draggedSend },
  );
  await close();
}
