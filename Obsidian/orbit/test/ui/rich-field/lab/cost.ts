import { OTHERS, sleep, type LabHost, type Reporter } from "./harness.ts";

export const setup = {};

const median = (list: readonly number[]): number =>
  [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
const round = (value: number, digits = 2): number => Math.round(value * 10 ** digits) / 10 ** digits;

interface LabWindow {
  app: {
    vault: { getFileByPath(p: string): unknown; _?: Record<string, unknown[]> };
    workspace: {
      getLeaf(newLeaf: boolean): { openFile(file: unknown, state: unknown): Promise<void> };
      activeEditor: { editMode: Record<string, unknown> };
      activeLeaf: { view: unknown };
      editorSuggest: { suggests: unknown[] };
      trigger: (...args: unknown[]) => unknown;
      _?: Record<string, unknown[]>;
    };
    keymap: {
      getWindowStack?(w: Window): { prevScopes: unknown[] };
    };
  };
  __lab: {
    look(): unknown;
    lookAgain(): void;
    removeChild(child: unknown): void;
    open(options: Record<string, unknown>): number;
    show(parent: HTMLElement, text: string, note?: string): { el: HTMLElement; unload(): void };
    fieldIn(
      parent: HTMLElement,
      text: string,
      note: string,
      shape: "line" | "short" | "long",
    ): {
      el: HTMLElement;
      kind: "native" | "plain";
      view: { measure?(): void };
      unload(): void;
    };
    held: Array<{
      readonly modal: { close(): void };
      readonly field: {
        text: string;
        focus(): void;
        readonly view: {
          readonly state: { readonly doc: { readonly length: number } };
          dispatch(spec: Record<string, unknown>): void;
        };
      } | null;
      readonly box?: {
        readonly field: {
          text: string;
          focus(): void;
          readonly view: {
            dispatch(spec: Record<string, unknown>): void;
          };
        } | null;
        edit?(): void;
        discard(): Promise<void>;
      };
    }>;
  };
}

export async function run(lab: LabHost, { check, note }: Reporter): Promise<void> {
  await lab.eval(async (path: string) => {
    const w = globalThis as unknown as LabWindow;
    await w.app.workspace
      .getLeaf(false)
      .openFile(w.app.vault.getFileByPath(path), { state: { mode: "source", source: false } });
    return true;
  }, OTHERS);

  const made = await lab.eval(async (notePath: string) => {
    const w = globalThis as unknown as LabWindow;
    const place = document.body.createDiv();
    const now = () => Number(process.hrtime.bigint()) / 1e6;
    place.style.cssText = "position:fixed;left:0;top:0;width:560px;height:400px;overflow:hidden";
    w.__lab.lookAgain();
    const from = now();
    w.__lab.look();
    const out: Record<string, unknown> = { look: now() - from };
    for (const shape of ["line", "short", "long"] as const) {
      const create: number[] = [];
      const paint: number[] = [];
      const leave: number[] = [];
      let nodes = 0;
      for (let n = 0; n < 30; n++) {
        const t0 = now();
        const field = w.__lab.fieldIn(place, "A comment with **weight** and [[使用说明]].", notePath, shape);
        const t1 = now();
        void place.offsetHeight;
        field.view.measure?.();
        const t2 = now();
        nodes = field.el.querySelectorAll("*").length + 1;
        out["kind"] = field.kind;
        field.unload();
        w.__lab.removeChild(field);
        const t3 = now();
        create.push(t1 - t0);
        paint.push(t2 - t1);
        leave.push(t3 - t2);
        if (n % 10 === 9) await new Promise(resolve => setTimeout(resolve, 0));
      }
      out[shape] = { create, paint, leave, nodes };
    }
    const plain: number[] = [];
    const box: number[] = [];
    let nodes = 0;
    for (let n = 0; n < 30; n++) {
      const t0 = now();
      const area = place.createEl("textarea");
      area.value = "x";
      void place.offsetHeight;
      plain.push(now() - t0);
      area.remove();
    }
    for (let n = 0; n < 30; n++) {
      const t0 = now();
      const one = w.__lab.show(place, "A comment with **weight** and [[使用说明]].", notePath);
      box.push(now() - t0);
      await new Promise(resolve => setTimeout(resolve, 0));
      nodes = one.el.querySelectorAll("*").length + 1;
      one.unload();
      w.__lab.removeChild(one);
    }
    out["textarea"] = { create: plain, paint: [0], leave: [0], nodes: 1 };
    out["shown"] = { create: box, paint: [0], leave: [0], nodes };
    place.remove();
    return out;
  }, OTHERS);

  const one: Record<string, unknown> = { look: round(Number(made["look"]), 1) };
  for (const kind of ["line", "short", "long", "shown", "textarea"] as const) {
    const entry = made[kind] as { create: number[]; paint: number[]; leave: number[]; nodes: number };
    one[kind] = {
      create: round(median(entry.create)),
      layout: round(median(entry.paint)),
      leave: round(median(entry.leave)),
      nodes: entry.nodes,
    };
  }
  note("one", one);
  const shortOne = one["short"] as { create: number; layout: number };
  check("measured on Obsidian\u2019s own editor", made["kind"] === "native", made["kind"]);
  check("one field takes less than a frame", shortOne.create + shortOne.layout < 16, one);

  const keys = await lab.eval(async (notePath: string) => {
    const w = globalThis as unknown as LabWindow;
    const out: Record<number, { ours: number; whole: number[]; file: number[]; calls: number }> = {};
    const clock = () => Number(process.hrtime.bigint()) / 1e3;
    for (const size of [1e3, 1e5, 1e6]) {
      const id = w.__lab.open({ kind: "composer", draft: ["cost", String(size)], note: notePath, shape: "long" });
      const { field, box, modal } = w.__lab.held[id]!;
      await new Promise(resolve => setTimeout(resolve, 60));
      field!.text = "Words of a text, one line after the other. 中文也有。\n".repeat(Math.ceil(size / 50));
      field!.focus();
      await new Promise(resolve => setTimeout(resolve, 300));
      const { activeEditor } = w.app.workspace;
      const editor = activeEditor.editMode;
      const Own = Object.getPrototypeOf(editor) as { onUpdate: (...args: unknown[]) => unknown };
      let ours = 0;
      let obsidian = 0;
      let calls = 0;
      const trigger = w.app.workspace.trigger.bind(w.app.workspace);
      w.app.workspace.trigger = (...args: unknown[]) => {
        const from = clock();
        const res = trigger(...args);
        obsidian += clock() - from;
        return res;
      };
      const { onUpdate } = Own;
      Object.defineProperty(editor, "onUpdate", {
        configurable: true,
        value(...args: unknown[]) {
          const from = clock();
          const before = obsidian;
          onUpdate.apply(this, args);
          ours += clock() - from - (obsidian - before);
          calls++;
        },
      });
      const whole: number[] = [];
      for (let n = 0; n < 400; n++) {
        const at = field!.view.state.doc.length;
        const from = clock();
        field!.view.dispatch({
          changes: { from: at, insert: "x" },
          selection: { anchor: at + 1 },
          userEvent: "input.type",
        });
        whole.push(clock() - from);
        if (n % 50 === 49) await new Promise(resolve => setTimeout(resolve, 0));
      }
      const file: number[] = [];
      for (let n = 0; n < 200; n++) {
        const from = clock();
        void editor["file"];
        file.push(clock() - from);
      }
      delete editor["onUpdate"];
      w.app.workspace.trigger = trigger;
      out[size] = { ours: ours / calls, whole, file, calls };
      await box!.discard();
      modal.close();
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return out;
  }, OTHERS);

  const perKey = Object.fromEntries(
    Object.entries(keys).map(([size, { ours, whole, file, calls }]) => [
      size,
      { ours: round(ours, 1), wholeKey: round(median(whole), 0), fileForSuggestions: round(median(file), 1), calls },
    ]),
  ) as Record<string, { ours: number; wholeKey: number; fileForSuggestions: number; calls: number }>;
  note("perKey (us)", perKey);
  check(
    "our own part of a key stays under 0.1 ms and does not grow with the text",
    Object.values(perKey).every(({ ours }) => ours < 100)
      && perKey["1000000"]!.ours < perKey["1000"]!.ours * 3 + 20,
    perKey,
  );

  const counters = async () => {
    for (let i = 0; i < 3; i++) {
      await lab.host.cdp.send("HeapProfiler.collectGarbage");
      await sleep(60);
    }
    const mem = await lab.host.cdp.send("Memory.getDOMCounters");
    const heap = await lab.host.cdp.send("Runtime.getHeapUsage");
    return {
      nodes: Number(mem["nodes"] ?? 0),
      listeners: Number(mem["jsEventListeners"] ?? 0),
      heapKB: Math.round(Number(heap["usedSize"] ?? 0) / 1024),
    };
  };
  const inner = () =>
    lab.eval(() => {
      const w = globalThis as unknown as LabWindow;
      const { app } = w;
      const count = (bag: { _?: Record<string, unknown[]> }) =>
        Object.values(bag._ ?? {}).reduce((sum, list) => sum + list.length, 0);
      return {
        workspaceEvents: count(app.workspace),
        vaultEvents: count(app.vault),
        suggesters: app.workspace.editorSuggest.suggests.length,
        scopes: app.keymap.getWindowStack?.(window).prevScopes.length ?? 0,
        active: app.workspace.activeEditor === app.workspace.activeLeaf.view,
      };
    });
  const cycle = (times: number) =>
    lab.eval(
      async (count: number, notePath: string) => {
        const w = globalThis as unknown as LabWindow;
        for (let n = 0; n < count; n++) {
          const id = w.__lab.open({
            kind: n % 2 ? "composer" : "text",
            note: notePath,
            draft: ["leak", String(n % 4)],
            base: { text: "Text **here** with [[使用说明]].", revision: "1" },
          });
          const { box, modal } = w.__lab.held[id]!;
          if (box?.edit) box.edit();
          box!.field!.focus();
          box!.field!.view.dispatch({ changes: { from: 0, insert: "typed " }, userEvent: "input.type" });
          await new Promise(resolve => setTimeout(resolve, 8));
          await box!.discard();
          modal.close();
          w.__lab.held.length = 0;
        }
        return true;
      },
      times,
      OTHERS,
    );

  await cycle(10);
  await sleep(400);
  const before = { ...(await counters()), ...(await inner()) };
  await cycle(100);
  await sleep(400);
  const after = { ...(await counters()), ...(await inner()) };
  const left = {
    nodes: after.nodes - before.nodes,
    listeners: after.listeners - before.listeners,
    heapKB: after.heapKB - before.heapKB,
    workspaceEvents: after.workspaceEvents - before.workspaceEvents,
    vaultEvents: after.vaultEvents - before.vaultEvents,
    suggesters: after.suggesters - before.suggesters,
    scopes: after.scopes - before.scopes,
  };
  const heaps = [before.heapKB, after.heapKB];
  for (let n = 0; n < 2; n++) {
    await cycle(100);
    await sleep(400);
    heaps.push((await counters()).heapKB);
  }
  note("afterAHundred", { before, after, left, heaps });
  check(
    "a hundred boxes opened and closed leave nothing behind",
    left.workspaceEvents === 0
      && left.vaultEvents === 0
      && left.scopes === 0
      && left.nodes < 200
      && left.listeners < 60
      && after.active,
    { left, active: after.active },
  );

  const list = await lab.eval(async (notePath: string) => {
    const w = globalThis as unknown as LabWindow;
    const place = document.body.createDiv();
    const clock = () => Number(process.hrtime.bigint()) / 1e6;
    const text = "A comment with **weight**, a [[使用说明]] and a second sentence.\n\nAnother paragraph 中文。";
    const from = clock();
    const all = Array.from({ length: 100 }, () => w.__lab.show(place, text, notePath));
    const ms = clock() - from;
    await new Promise(resolve => setTimeout(resolve, 300));
    const seen = {
      ms: Math.round(ms),
      editors: place.querySelectorAll(".cm-editor").length,
      nodes: place.querySelectorAll("*").length,
    };
    for (const each of all) {
      each.unload();
      w.__lab.removeChild(each);
    }
    place.remove();
    return seen;
  }, OTHERS);
  note("hundredComments", list);
  check("a hundred comments: no editor", list.editors === 0, list);
}
