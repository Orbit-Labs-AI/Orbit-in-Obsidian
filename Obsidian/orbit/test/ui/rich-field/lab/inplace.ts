import { sleep, type LabHost, type Reporter } from "./harness.ts";
import { BASE, boxes } from "./boxes.ts";

export const setup = {};

interface LabWindow {
  __lab: {
    held: Array<{
      readonly modal: { readonly isOpen: boolean };
      readonly field: { readonly text: string } | null;
      readonly box?: {
        readonly el: HTMLElement;
        readonly field: { readonly text: string } | null;
        edit(): void;
      };
    }>;
    show(
      parent: HTMLElement,
      text: string,
      note?: string,
      options?: { readonly onTick?: (tick: { line: number; words: string; checked: boolean; event: Event }) => Promise<unknown> },
    ): { readonly el: HTMLElement; unload(): void };
    slow(ms: number): () => void;
  };
  __slow?: () => void;
}

export async function run(lab: LabHost, { check }: Reporter): Promise<void> {
  const { box, open, close, begin, settle, get, log, texts, ticks, button, change, stored, answer, tickAnswer } = boxes(lab);

  const title = { text: "Old title", revision: "1" };
  const titleKey = ["task", "t5", "title"] as const;
  const lineState = (at = box.id) =>
    lab.eval((id: number) => {
      const b = (globalThis as unknown as LabWindow).__lab.held[id]!.box!;
      return {
        edited: Boolean(b.field),
        shown: b.el.querySelector(".orbit-shown")?.textContent ?? "",
      };
    }, at);

  await open({ kind: "text", shape: "line", draft: titleKey, base: title });
  await begin();
  await lab.type(" and more");
  await log();
  await lab.enter({ wait: 200 });
  const [renamed] = await texts();
  check(
    "a title: Enter saves it and it stands there again",
    renamed?.text === "Old title and more" && !(await lineState()).edited && (await lineState()).shown === "Old title and more",
    { renamed, now: await lineState() },
  );

  await begin();
  await lab.type(" oops");
  await sleep(300);
  await lab.escape({ wait: 200 });
  check(
    "a title: Escape brings the old one back, the dialog stays open",
    (await lineState()).shown === "Old title and more"
      && !(await lineState()).edited
      && (await lab.eval((id: number) => (globalThis as unknown as LabWindow).__lab.held[id]!.modal.isOpen, box.id)),
    await lineState(),
  );

  await begin();
  await lab.type(" by leaving");
  await log();
  await lab.click(".modal button.after");
  await sleep(250);
  const [left2] = await texts();
  check(
    "a title: a click elsewhere saves it, against what was saved before",
    left2?.text === "Old title and more by leaving"
      && left2.base?.text === "Old title and more"
      && !(await lineState()).edited,
    { left2, now: await lineState() },
  );
  await close();

  const saved2 = ["task", "t5", "description"] as const;
  await open({ kind: "text", shape: "long", draft: saved2, base: BASE });
  await begin();
  await lab.type(" Ten minutes of work.");
  await log();
  await lab.escape({ wait: 250 });
  const [kept10] = await texts();
  check(
    "a description: Escape leaves it and saves, the dialog stays open",
    kept10?.text === `${BASE.text} Ten minutes of work.`
      && !(await lineState()).edited
      && (await lab.eval((id: number) => (globalThis as unknown as LabWindow).__lab.held[id]!.modal.isOpen, box.id)),
    { kept10, now: await lineState() },
  );
  await close();
  check("a title: no draft is left of what was saved or taken back", (await stored(titleKey)) === null, await stored(titleKey));

  const middle = ["task", "t6", "title"] as const;
  const edit6 = (options: Record<string, unknown> = {}) =>
    open({ kind: "text", shape: "line", draft: middle, base: title, ...options });
  const now6 = () =>
    lab.eval((id: number) => {
      const b = (globalThis as unknown as LabWindow).__lab.held[id]!.box!;
      return {
        text: b.field?.text ?? null,
        caret: b.el.contains(document.activeElement),
        bar: b.el.querySelector(".orbit-writing-bar")?.textContent ?? "",
        shown: b.el.querySelector(".orbit-shown")?.textContent ?? "",
      };
    }, box.id);

  await edit6();
  await begin();
  await lab.type(" closed");
  await close();
  await sleep(250);
  check(
    "a title in the middle of its words: who closes the dialog saves it",
    (await log()).some(entry => entry.text === "Old title closed") && (await stored(middle)) === null,
    await stored(middle),
  );

  await edit6({ fail: "No connection" });
  await begin();
  await lab.type(" unsaved");
  await close();
  await sleep(300);
  const notice = await lab.eval(() => {
    const all = Array.from(document.querySelectorAll(".notice")).map(el => el.textContent ?? "");
    for (const el of document.querySelectorAll(".notice")) el.remove();
    return all;
  });
  check(
    "saving failed after the dialog was gone: a notice says it, the words are a draft",
    notice.some(text => text.includes("No connection")) && (await stored(middle))?.text === "Old title unsaved",
    { notice, stored: await stored(middle) },
  );

  await edit6();
  await sleep(200);
  const back = await now6();
  await close();
  await sleep(200);
  const untouched = [await log(), (await stored(middle))?.text] as const;
  check(
    "the draft of a title comes back, says what it is and leaves the caret where it is",
    back.text === "Old title unsaved"
      && !back.caret
      && (back.bar.includes("Not saved yet") || back.bar.includes("尚未保存")),
    back,
  );
  check(
    "closed again without a key: it is not saved behind one\u2019s back, and it is not lost",
    !untouched[0].length && untouched[1] === "Old title unsaved",
    untouched,
  );
  await edit6();
  await sleep(200);
  await button(["Throw away", "丢弃"]);
  await sleep(200);
  const afterThrow = await now6();
  check(
    "thrown away: the old title stands there, no draft is left",
    afterThrow.shown === "Old title" && afterThrow.text === null && (await stored(middle)) === null,
    afterThrow,
  );
  await close();

  const slowBase = {
    text: "First **paragraph**.\n\nSecond paragraph.\n\nThird paragraph.",
    revision: "1",
  };
  await open({ kind: "text", shape: "short", draft: ["task", "t10", "description"], base: slowBase });
  await begin();
  await lab.eval(() => {
    const w = globalThis as unknown as LabWindow;
    w.__slow = w.__lab.slow(400);
    return true;
  });
  await lab.type(" one");
  await lab.enter({ mod: true, wait: 80 });
  await lab.type(" two", 10);
  await sleep(700);
  const typedOn = await get();
  await lab.eval(() => {
    const w = globalThis as unknown as LabWindow;
    w.__slow?.();
    return true;
  });
  await lab.enter({ mod: true, wait: 250 });
  check(
    "typed on while the saved text was being drawn: the field stays, the words stay",
    typedOn === `${slowBase.text} one two`
      && (await texts()).at(-1)?.text === `${slowBase.text} one two`
      && (await get()) === null,
    typedOn,
  );
  await close();

  const listText = [
    "To do:",
    "",
    "    - [ ] indented code fake",
    "",
    "<!--",
    "- [ ] html comment fake",
    "-->",
    "",
    "%%",
    "- [ ] obsidian comment fake",
    "%%",
    "",
    "- [ ] first",
    "- [x] second",
    "",
    "```",
    "- [ ] fenced code fake",
    "```",
    "",
    "> - [ ] quoted",
  ].join("\n");
  const listBase = { text: listText, revision: "1" };

  await open({ kind: "text", shape: "long", draft: ["task", "t7-ro", "description"], base: listBase, tickable: false });
  await sleep(220);
  const roState = await lab.eval((id: number) => {
    const boxesEls = Array.from(
      (globalThis as unknown as LabWindow).__lab.held[id]!.box!.el.querySelectorAll<HTMLInputElement>(
        ".orbit-shown input.task-list-item-checkbox",
      ),
    );
    const before = boxesEls.map(el => ({ checked: el.checked, disabled: el.disabled, ariaDisabled: el.getAttribute("aria-disabled") }));
    boxesEls[0]?.click();
    const after0 = boxesEls[0]?.checked ?? null;
    return { count: boxesEls.length, before, after0 };
  }, box.id);
  check(
    "check boxes without onTick are rendered disabled and cannot be pressed",
    roState.count === 3
      && roState.before.every(b => b.disabled && b.ariaDisabled === "true")
      && roState.after0 === false
      && (await log()).length === 0,
    roState,
  );
  await close();

  await open({ kind: "text", shape: "long", draft: ["task", "t7", "description"], base: listBase, tickable: true });
  await sleep(240);
  await log();
  await ticks();
  for (const n of [0, 1, 2]) {
    await lab.eval((id: number, idx: number) => {
      (globalThis as unknown as LabWindow).__lab.held[id]!.box!.el
        .querySelectorAll<HTMLInputElement>(".orbit-shown input.task-list-item-checkbox")[idx]
        ?.click();
      return true;
    }, box.id, n);
    await sleep(160);
  }
  const tickedCalls = await ticks();
  const sendCallsAfterTicks = await texts();
  const shown7 = await lab.eval(
    (id: number) =>
      Array.from(
        (globalThis as unknown as LabWindow).__lab.held[id]!.box!.el.querySelectorAll<HTMLInputElement>(
          ".orbit-shown input.task-list-item-checkbox",
        ),
      )
        .map(el => el.checked)
        .join(),
    box.id,
  );
  check(
    "check boxes with onTick hand line/words/checked/event to caller without calling send, ignoring indented code and comments (V5)",
    tickedCalls.length === 3
      && tickedCalls[0]?.line === 12
      && tickedCalls[0]?.words === "first"
      && tickedCalls[0]?.checked === true
      && tickedCalls[1]?.line === 13
      && tickedCalls[1]?.words === "second"
      && tickedCalls[1]?.checked === false
      && tickedCalls[2]?.line === 19
      && tickedCalls[2]?.words === "quoted"
      && tickedCalls[2]?.checked === true
      && sendCallsAfterTicks.length === 0
      && shown7 === "true,false,true"
      && !(await lab.eval((id: number) => (globalThis as unknown as LabWindow).__lab.held[id]!.box!.field, box.id)),
    { tickedCalls, sendCallsAfterTicks, shown7 },
  );

  await tickAnswer({ failed: "Refused" });
  await lab.eval((id: number) => {
    (globalThis as unknown as LabWindow).__lab.held[id]!.box!.el
      .querySelector<HTMLInputElement>(".orbit-shown input.task-list-item-checkbox")
      ?.click();
    return true;
  }, box.id);
  await sleep(220);
  const refusedState = await lab.eval((id: number) => {
    const el = (globalThis as unknown as LabWindow).__lab.held[id]!.box!.el;
    const firstBox = el.querySelector<HTMLInputElement>(".orbit-shown input.task-list-item-checkbox");
    return {
      checked: firstBox?.checked ?? null,
      disabled: firstBox?.disabled ?? null,
      bar: el.querySelector(".orbit-writing-bar")?.textContent ?? "",
    };
  }, box.id);
  check(
    "a tick refused by onTick reverts the checkbox and shows why",
    refusedState.checked === true && refusedState.disabled === false && refusedState.bar.includes("Refused"),
    refusedState,
  );
  await tickAnswer(null);
  await close();

  const showTickResult = await lab.eval(async () => {
    const w = globalThis as unknown as LabWindow;
    const place = document.body.createDiv();
    const seen: unknown[] = [];
    let shouldFail = false;
    const one = w.__lab.show(place, "- [ ] in show", "", {
      onTick: async tick => {
        seen.push({ line: tick.line, words: tick.words, checked: tick.checked, type: tick.event.type });
        if (shouldFail) return { failed: "Locked" };
        return { done: true, text: tick.checked ? "- [x] in show" : "- [ ] in show" };
      },
    });
    await new Promise(resolve => setTimeout(resolve, 160));
    place.querySelector<HTMLInputElement>("input.task-list-item-checkbox")?.click();
    await new Promise(resolve => setTimeout(resolve, 160));
    const afterOk = place.querySelector<HTMLInputElement>("input.task-list-item-checkbox")?.checked ?? null;
    shouldFail = true;
    place.querySelector<HTMLInputElement>("input.task-list-item-checkbox")?.click();
    await new Promise(resolve => setTimeout(resolve, 160));
    const afterFail = place.querySelector<HTMLInputElement>("input.task-list-item-checkbox")?.checked ?? null;
    const errBar = place.querySelector(".orbit-writing-bar")?.textContent ?? "";
    one.unload();
    place.remove();
    return { seen, afterOk, afterFail, errBar };
  });
  check(
    "show() with onTick updates on done and reverts with refusal reason on failed",
    showTickResult.seen.length === 2
      && showTickResult.afterOk === true
      && showTickResult.afterFail === true
      && showTickResult.errBar.includes("Locked"),
    showTickResult,
  );

  await open({ kind: "text", shape: "short", draft: ["task", "t9", "description"], base: BASE, delay: 300 });
  await begin();
  await lab.type(" Mine.");
  await lab.enter({ mod: true, wait: 60 });
  await change(`${BASE.text} Mine.`, "2");
  await change(`${BASE.text} Mine. And theirs.`, "3");
  await sleep(500);
  const shown9 = await lab.eval(
    (id: number) => (globalThis as unknown as LabWindow).__lab.held[id]!.box!.el.querySelector(".orbit-shown")?.textContent ?? "",
    box.id,
  );
  check(
    "changed meanwhile, and it was saved: the newest version stands there",
    shown9.includes("And theirs.") && (await stored(["task", "t9", "description"])) === null,
    { shown9, stored: await stored(["task", "t9", "description"]) },
  );
  await close();

  const b27ConflictKey = ["task", "b27-conflict", "description"] as const;
  await open({ kind: "text", shape: "short", draft: b27ConflictKey, base: { text: "Line 1", revision: "1" } });
  await begin();
  await lab.type(" mine");
  await sleep(100);
  await change("Line 1 theirs", "2");
  await sleep(150);
  await log();
  await close();
  await sleep(250);
  const b27ConflictAfter = { log: await log(), stored: (await stored(b27ConflictKey))?.text ?? null };
  check(
    "closing dialog over an unresolved conflict does not auto-send and keeps the draft (B2.7)",
    b27ConflictAfter.log.length === 0 && b27ConflictAfter.stored === "Line 1 mine",
    b27ConflictAfter,
  );

  const b27FailKey = ["task", "b27-fail", "title"] as const;
  await open({ kind: "text", shape: "line", draft: b27FailKey, base: { text: "Title", revision: "1" }, fail: "Offline" });
  await begin();
  await lab.type(" edited");
  await lab.enter({ wait: 250 });
  await log();
  await close();
  await sleep(250);
  const b27FailAfter = { log: await log(), stored: (await stored(b27FailKey))?.text ?? null };
  check(
    "closing dialog over a failed save does not auto-send and keeps the draft (B2.7)",
    b27FailAfter.log.length === 0 && b27FailAfter.stored === "Title edited",
    b27FailAfter,
  );

  const b28Key = ["task", "b28", "title"] as const;
  await open({
    kind: "text",
    shape: "line",
    draft: b28Key,
    base: { text: "Title A", revision: "1" },
    delay: 350,
    fail: "Network down",
  });
  await begin();
  await lab.type(" B");
  await lab.enter({ wait: 80 });
  await lab.escape({ wait: 80 });
  await sleep(400);
  const b28State = await lab.eval((id: number) => {
    const b = (globalThis as unknown as LabWindow).__lab.held[id]!.box!;
    return {
      editing: Boolean(b.field),
      fieldText: b.field?.text ?? null,
      bar: b.el.querySelector(".orbit-writing-bar")?.textContent ?? "",
    };
  }, box.id);
  const b28Stored = (await stored(b28Key))?.text ?? null;
  check(
    "Escape on a line title while save is in flight keeps field open and preserves the draft (B2.8)",
    b28State.editing && b28State.fieldText === "Title A B" && b28Stored === "Title A B" && b28State.bar.includes("Network down"),
    { b28State, b28Stored },
  );
  await close();

  const b23Key = ["task", "b23", "title"] as const;
  const idA = await open({ kind: "text", shape: "line", draft: b23Key, base: { text: "Original Title", revision: "1" }, into: ".workspace-split.mod-root" });
  const idB = await open({ kind: "text", shape: "line", draft: b23Key, base: { text: "Original Title", revision: "1" } });
  await begin(idA);
  await begin(idB);
  await lab.type(" Edited");
  await lab.enter({ wait: 300 });
  const stateA = await lineState(idA);
  const stateB = await lineState(idB);
  check(
    "two OrbitText boxes sharing one draft key both exit edit mode and render the saved text when one saves (B2.3)",
    !stateB.edited
      && stateB.shown === "Original Title Edited"
      && !stateA.edited
      && stateA.shown === "Original Title Edited",
    { stateA, stateB },
  );
  await close(idB);
  await close(idA);

  const settleOkKey = ["task", "settle-ok", "title"] as const;
  await open({ kind: "text", shape: "line", draft: settleOkKey, base: { text: "Before", revision: "1" }, delay: 120 });
  await begin();
  await lab.type(" After");
  const settleSaved = await settle();
  const settleSavedLogs = await texts();
  const settleSavedDraft = await stored(settleOkKey);
  await close();
  const settleFailKey = ["task", "settle-fail", "title"] as const;
  await open({ kind: "text", shape: "line", draft: settleFailKey, base: { text: "Keep", revision: "1" }, fail: "Offline" });
  await begin();
  await lab.type(" Draft");
  const settleKept = await settle();
  const settleKeptDraft = await stored(settleFailKey);
  await close();
  await open({ kind: "text", shape: "line", draft: ["task", "esc-conflict", "title"], base: { text: "Old title", revision: "1" } });
  await begin();
  await lab.press("a", { mod: true, vk: 65, code: "KeyA" });
  await lab.type("Mine");
  await change("Theirs", "2");
  await sleep(100);
  await lab.escape({ wait: 300 });
  const afterEscConflict = await lab.eval((id: number) => {
    const el = (globalThis as unknown as LabWindow).__lab.held[id]!.box!.el;
    return {
      shown: el.querySelector(".orbit-shown")?.textContent ?? "",
      buttons: [...el.querySelectorAll("button")].filter(b => b.getClientRects().length).map(b => b.textContent),
      edited: el.classList.contains("is-edited"),
    };
  }, box.id);
  await close();
  check(
    "Escape on a line conflict adopts theirs and clears conflict buttons",
    afterEscConflict.shown === "Theirs" && afterEscConflict.buttons.length === 0 && !afterEscConflict.edited,
    afterEscConflict,
  );

  const slowSaveKey = ["task", "lock-on-reopen", "desc"] as const;
  await open({ kind: "text", shape: "short", draft: slowSaveKey, base: { text: "Old text.", revision: "1" }, delay: 800 });
  await begin();
  await lab.type(" Mine.");
  await close();
  await sleep(100);
  await open({ kind: "text", shape: "short", draft: slowSaveKey, base: { text: "Old text.", revision: "1" } });
  await begin();
  const reopenedLocked = await lab.eval((id: number) => {
    const f = (globalThis as unknown as LabWindow).__lab.held[id]!.box!.field as { locked?: boolean } | null;
    return Boolean(f?.locked);
  }, box.id);
  await lab.type(" Ignored while saving");
  await sleep(900);
  const afterSlowSave = await lineState();
  await close();
  check(
    "field reopened during an in-flight save is locked and preserves saved text cleanly",
    reopenedLocked && !afterSlowSave.edited && afterSlowSave.shown === "Old text. Mine.",
    { reopenedLocked, afterSlowSave },
  );

  check(
    "settle() awaits saving edits and reports saved or kept on failure before dialog close",
    settleSaved === "saved"
      && settleSavedLogs.at(-1)?.text === "Before After"
      && settleSavedDraft === null
      && settleKept === "kept"
      && settleKeptDraft?.text === "Keep Draft",
    { settleSaved, settleSavedLogs, settleSavedDraft, settleKept, settleKeptDraft },
  );
}
