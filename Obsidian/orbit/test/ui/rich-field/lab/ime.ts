import { OTHERS, sleep, type LabHost, type Reporter } from "./harness.ts";

export const setup = {};

export async function run(lab: LabHost, { check }: Reporter): Promise<void> {
  await lab.eval(async (p: string) => {
    const w = globalThis as any;
    await w.app.workspace.getLeaf(false).openFile(w.app.vault.getFileByPath(p), { state: { mode: "source", source: false } });
    return true;
  }, OTHERS);

  let id = -1;
  const open = async (options: Record<string, unknown> = {}) => {
    id = await lab.eval((opts: Record<string, unknown>) => (globalThis as any).__lab.open(opts), { note: OTHERS, ...options });
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, id);
  };
  const get = (): Promise<string> => lab.eval((i: number) => (globalThis as any).__lab.held[i].field.text, id);
  const set = (text: string) =>
    lab.eval(
      (i: number, t: string) => {
        const w = globalThis as any;
        w.app.workspace.editorSuggest.close();
        const { field } = w.__lab.held[i];
        field.text = t;
        field.focus();
        return true;
      },
      id,
      text,
    );
  const log = (): Promise<unknown[]> => lab.eval((i: number) => (globalThis as any).__lab.held[i].log.splice(0), id);
  const state = () =>
    lab.eval((i: number) => {
      const { field, modal } = (globalThis as any).__lab.held[i];
      return {
        open: Boolean(modal.isOpen),
        composing: Boolean(field.view.composing),
        inside: Boolean(field.el.contains(document.activeElement)),
      };
    }, id);
  const composing = { composing: true } as const;

  for (const shape of ["line", "short"] as const) {
    await open({ shape });
    await lab.type("A ");
    await lab.compose("n");
    await lab.compose("ni");
    await lab.compose("nihao");
    check(`${shape}: a word is being composed`, (await state()).composing, await state());
    await lab.enter(composing);
    check(`${shape}: Enter belongs to the input method`, !(await log()).length && !(await get()).includes("\n"), await get());
    await lab.enter({ ...composing, mod: true });
    check(`${shape}: Mod Enter doesn't send half a word`, !(await log()).length);
    await lab.tab(composing);
    check(`${shape}: Tab doesn't leave`, (await state()).inside);
    await lab.escape(composing);
    check(`${shape}: Escape leaves the dialog alone`, (await state()).open);
    await lab.commit("你好");
    await sleep(60);
    check(`${shape}: the word stands there once`, (await get()) === "A 你好", await get());
    await lab.enter({ mod: true });
    check(`${shape}: Mod Enter sends afterwards`, (await log()).join() === "submit");
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, id);
  }

  await open();
  await lab.type("[[");
  await lab.compose("xiang");
  await sleep(200);
  await lab.enter(composing);
  await sleep(100);
  check("Enter chooses nothing while a word is being composed", (await get()) === "[[xiang]]" || (await get()) === "[[xiang", await get());
  await lab.commit("项目说明");
  await sleep(350);
  const list = await lab.suggestions();
  await lab.enter({ wait: 200 });
  check("the list follows the finished word, Enter chooses", (await get()) === "[[项目说明]]", { list, text: await get() });

  await set("");
  await lab.type("@");
  await lab.compose("chen");
  await sleep(150);
  await lab.commit("陈");
  await sleep(250);
  const people = await lab.suggestions();
  await lab.enter({ wait: 150 });
  check("@ with a Chinese name", (await get()) === "@陈一 ", { people, text: await get() });

  await set("");
  await lab.type("@印厂");
  await sleep(200);
  await lab.compose("he");
  await lab.press("ArrowRight", { vk: 39, composing: true });
  await lab.press("Backspace", { vk: 8, composing: true });
  const inside = await lab.eval(() => Boolean(document.querySelector(".orbit-suggest-way")));
  const half = await get();
  await lab.commit("核对");
  await sleep(200);
  check(
    "in an open list → and Backspace belong to the input method",
    !inside && half === "@印厂he" && (await lab.suggestions())?.join() === "印厂核对",
    { inside, half, list: await lab.suggestions() },
  );

  await set("- 一");
  await lab.compose("er");
  await lab.press("ArrowDown", { ...composing });
  await lab.commit("二");
  await lab.enter();
  await lab.type("x");
  check("a list goes on after a composed word", (await get()) === "- 一二\n- x", await get());

  await set("");
  await lab.compose("zhong");
  await lab.commit("中");
  await lab.compose("wen");
  await lab.commit("文");
  await lab.letter("z", { mod: true });
  check("undo takes back whole words", ["", "中"].includes(await get()), await get());
  await lab.eval((i: number) => {
    (globalThis as any).__lab.close(i);
    return true;
  }, id);

  await open({ kind: "composer", base: { text: "First.\n\nSecond.", revision: "1" } });
  await sleep(100);
  await lab.type(" ");
  await lab.compose("shu");
  await sleep(40);
  await lab.eval((i: number) => {
    (globalThis as any).__lab.held[i].box.changed({ text: "Their first.\n\nSecond.", revision: "2" });
    return true;
  }, id);
  await sleep(60);
  const during = { text: await get(), ...(await state()) };
  await lab.compose("shu'ju");
  await lab.commit("数据");
  await sleep(120);
  check(
    "somebody else changes the text while a word is being composed: the word first, then both changes",
    during.composing && during.text === "First.\n\nSecond. shu" && (await get()) === "Their first.\n\nSecond. 数据",
    { during, after: await get() },
  );
  await lab.eval(async (i: number) => {
    await (globalThis as any).__lab.held[i].box.discard();
    (globalThis as any).__lab.close(i);
    return true;
  }, id);
}
