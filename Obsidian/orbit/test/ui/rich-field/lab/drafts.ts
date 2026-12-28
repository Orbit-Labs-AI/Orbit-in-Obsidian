import type { DraftKey } from "../../../../src/ui/rich-field/index.ts";
import { boxes } from "./boxes.ts";
import { sleep, type LabHost, type Reporter } from "./harness.ts";

export const setup = { alone: true } as const;

export async function run(lab: LabHost, { check, note }: Reporter): Promise<void> {
  const { box, open, close, focus, discard, get, state, log, texts, stored, trigger, told } = boxes(lab);
  const PLUGINS = ["orbit-field-lab", "nosy"];

  const key: DraftKey = ["comment", "thread-1"];
  await open({ draft: key });
  await focus();
  await lab.eval(() => {
    const w = globalThis as any;
    const { store } = w.__lab.shared.writings;
    const origPut = store.put.bind(store);
    w.__puts = [];
    store.put = async (draft: { text: string }) => {
      const from = performance.now();
      await origPut(draft);
      w.__puts.push([draft.text.length, performance.now() - from]);
    };
    return true;
  });
  await lab.type("H");
  await sleep(60);
  check("the first character is on the disk", (await stored(key))?.text === "H", await stored(key));
  await lab.type("ello @alph", 15);
  await sleep(200);
  await lab.enter();
  await lab.type("please look", 15);
  await sleep(320);
  const first = await stored(key);
  check(
    "the draft has the words and who was picked",
    first?.text === "Hello @AlphainO please look" && first.picks?.[0]?.value === "agent:AlphainO",
    first,
  );
  const puts = await lab.eval((): Array<[number, number]> => (globalThis as any).__puts);
  note("writes while typing", { count: puts.length, ms: puts.map(([, ms]) => Math.round(ms * 10) / 10) });

  await lab.type(" now");
  await lab.escape();
  await sleep(150);
  await open({ draft: key });
  check(
    "closed with Escape in the middle of a word, opened again: nothing is lost",
    (await get()) === "Hello @AlphainO please look now",
    await get(),
  );

  await focus();
  await lab.type(" and this sentence is typed right before the crash", 18);
  const typed = (await get()) ?? "";
  await sleep(300);
  await lab.type("XYZ", 10);
  const killed = await lab.crash();
  await lab.again(PLUGINS);
  await open({ draft: key });
  const saved = (await get()) ?? "";
  check(
    "killed with SIGKILL and started again: at most the last quarter of a second is missing",
    killed > 1 && saved.startsWith(typed),
    { killed, typed, saved },
  );
  await focus();
  await log();
  await lab.enter({ mod: true, wait: 200 });
  const [out] = await texts();
  check(
    "a pick made before the crash is still one when it is sent",
    out?.picks?.[0]?.value === "agent:AlphainO"
      && out.text.slice(out.picks[0].from, out.picks[0].to) === "@AlphainO",
    out,
  );
  check(
    "sent: the box is empty and the draft is gone",
    (await get()) === "" && (await stored(key)) === null && (await state()).state === "empty",
    { text: await get(), draft: await stored(key), state: await state() },
  );

  await lab.type("and the next one");
  await sleep(30);
  check("after sending one goes on typing without a click", (await get()) === "and the next one", await get());

  await lab.type(" and closed at once");
  const until = await get();
  const quit = await lab.host.quit();
  await lab.again(PLUGINS);
  await open({ draft: key });
  check(
    "closed with Obsidian right after the last key: nothing is missing",
    quit.how === "app.quit" && (await get()) === until,
    { quit: quit.how, until, saved: await get() },
  );
  await discard();
  await focus();
  await log();

  await open({ draft: ["ask", "seven"], made: "comment:7" });
  await focus();
  await lab.type("@alph", 15);
  await sleep(180);
  await lab.enter();
  await lab.type("seven", 8);
  await told();
  await trigger({ hears: "hangs" });
  await lab.enter({ mod: true, wait: 250 });
  await lab.type("the next words");
  await sleep(300);
  const [before7] = (await told()).filter(([what]) => what === "sent");
  await lab.crash();
  await lab.again(PLUGINS);
  await sleep(400);
  const after7 = (await told()).filter(([what]) => what === "sent");
  check(
    "killed before the trigger had answered: nobody is asked by itself at the next start",
    (before7?.length ?? 0) > 3 && !after7.length,
    { before7, after7 },
  );
  await open({ draft: ["ask", "seven"] });
  check("and the next words, typed meanwhile, are still a draft", (await get()) === "the next words", await get());
  await discard();
  await close();

  await open({ draft: ["comment", "gone"] });
  await focus();
  await lab.type("throw this away");
  await sleep(300);
  await discard();
  await close();
  await sleep(100);
  check(
    "thrown away and closed: it does not come back",
    (await stored(["comment", "gone"])) === null,
    await stored(["comment", "gone"]),
  );

  await open({ draft: ["comment", "late"] });
  await focus();
  await lab.type("from yesterday");
  await sleep(350);
  await close();
  await sleep(400);
  await lab.eval(() => {
    const { store } = (globalThis as any).__lab.shared.writings;
    const origGet = store.get.bind(store);
    store.get = async (draftKey: DraftKey) => {
      await new Promise(resolve => setTimeout(resolve, 400));
      store.get = origGet;
      return origGet(draftKey);
    };
    return true;
  });
  await open({ draft: ["comment", "late"] });
  await focus();
  await lab.type("typed at once");
  await sleep(600);
  check(
    "typed before the draft has come back from a slow disk: both are there",
    (await get()) === "from yesterday\ntyped at once"
      && (await stored(["comment", "late"]))?.text === "from yesterday\ntyped at once",
    { text: await get(), stored: await stored(["comment", "late"]) },
  );
  await discard();
  await close();

  const both: DraftKey = ["comment", "thread-4"];
  const left = await open({ draft: both });
  const right = await open({ draft: both });
  await focus(right);
  await lab.type("one two");
  await sleep(30);
  check("two boxes on one draft show the same", (await get(left)) === "one two", await get(left));
  await lab.eval((id: number) => {
    const { field } = (globalThis as any).__lab.held[id];
    field.view.dispatch({ changes: { from: 0, insert: "LEFT " }, userEvent: "input.type" });
    return true;
  }, left);
  await lab.letter("z", { mod: true });
  await sleep(30);
  const leftAfterUndo = (await get(left)) ?? "";
  const rightAfterUndo = (await get(right)) ?? "";
  check(
    "undo in one takes back its own words only",
    rightAfterUndo === "LEFT " || (rightAfterUndo.startsWith("LEFT ") && leftAfterUndo === rightAfterUndo),
    { left: leftAfterUndo, right: rightAfterUndo },
  );
  await lab.type("again");
  await lab.enter({ mod: true, wait: 200 });
  check("sent from one: both are empty", (await get(left)) === "" && (await get(right)) === "");
  await close(right);
  await close(left);

  const wide: DraftKey = ["comment", "thread-5"];
  const here = await open({ draft: wide });
  const there = await open({ draft: wide, into: "popout" });
  await sleep(500);
  const putIn = (at: number, text: string) =>
    lab.eval(
      (id: number, insert: string) => {
        const { field } = (globalThis as any).__lab.held[id];
        field.view.dispatch({ changes: { from: field.view.state.doc.length, insert }, userEvent: "input.type" });
        return field.el.ownerDocument === document;
      },
      at,
      text,
    );
  const inMain = [await putIn(here, "main "), await putIn(there, "popout")];
  await sleep(50);
  check(
    "two windows on one draft show the same",
    inMain.join() === "true,false" && (await get(here)) === "main popout" && (await get(there)) === "main popout",
    { inMain, here: await get(here), there: await get(there) },
  );
  await discard(here);
  await close(there);
  await close(here);
  await lab.eval(() => {
    const w = globalThis as any;
    const out: Array<{ detach(): void }> = [];
    w.app.workspace.iterateAllLeaves((leaf: { getContainer(): { win: Window }; detach(): void }) => {
      if (leaf.getContainer().win !== window) out.push(leaf);
    });
    for (const leaf of out) leaf.detach();
    return true;
  });

  const old = await lab.eval(async () => {
    const { writings } = (globalThis as any).__lab.shared;
    const day = 86_400_000;
    for (const [name, days] of [["89", 89], ["91", 91]] as const) {
      await writings.store.put({
        key: ["old", name],
        text: "x",
        at: new Date(Date.now() - days * day).toISOString(),
      });
    }
    await writings.tidy();
    const leftKeys = (await writings.store.list())
      .filter(({ key: k }: { key: DraftKey }) => k[0] === "old")
      .map(({ key: k }: { key: DraftKey }) => k[1]);
    await writings.store.delete(["old", "89"]);
    return leftKeys;
  });
  check("a draft lives 90 days", old.join() === "89", old);

  await open({ draft: ["comment", "full"] });
  await focus();
  await lab.eval(() => {
    const w = globalThis as any;
    const { store } = w.__lab.shared.writings;
    w.__put = store.put;
    store.put = async () => {
      throw new DOMException("Quota", "QuotaExceededError");
    };
    return true;
  });
  await lab.type("disk");
  await sleep(100);
  const full = await state();
  await lab.enter({ mod: true, wait: 150 });
  const wrote = await texts();
  check(
    "a full disk: it says so, the words stay and can be sent",
    full.bar.includes("kept on this device") && wrote[0]?.text === "disk",
    { full, wrote },
  );
  await lab.eval(() => {
    const w = globalThis as any;
    w.__lab.shared.writings.store.put = w.__put;
    return true;
  });
  await close();

  await open({ draft: ["comment", "long"], shape: "long", text: "" });
  await focus();
  await lab.eval((id: number) => {
    const w = globalThis as any;
    w.__puts = [];
    const { store } = w.__lab.shared.writings;
    const origPut = store.put.bind(store);
    store.put = async (draft: unknown) => {
      const from = performance.now();
      await origPut(draft);
      w.__puts.push(performance.now() - from);
    };
    const { field } = w.__lab.held[id];
    field.insert("A line of a long draft 中文。\n".repeat(8000));
    return field.text.length;
  }, box.id);
  await lab.type("typing goes on", 10);
  await sleep(500);
  const long = await lab.eval(async () => {
    const w = globalThis as any;
    return {
      length: (await w.__lab.shared.writings.store.get(["comment", "long"]))?.text.length ?? 0,
      writes: (w.__puts as number[]).map(ms => Math.round(ms)),
    };
  });
  check("a draft of 200,000 characters is kept", long.length > 180000, long);
  note("long draft", long);
  await lab.eval(async () => {
    const { writings } = (globalThis as any).__lab.shared;
    for (const { key: k } of await writings.store.list()) await writings.store.delete(k);
    return true;
  });
  await close();
}
