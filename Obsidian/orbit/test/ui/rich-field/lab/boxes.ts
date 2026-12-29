import type { Base, Draft, DraftKey, Picked, SendingQuestion, Sent } from "../../../../src/ui/rich-field/index.ts";
import type { FieldLanguage } from "../../../../src/ui/rich-field/words.ts";
import { OTHERS, sleep, type LabHost } from "./harness.ts";

export const BASE: Base = {
  text: "First paragraph.\n\nSecond paragraph.\n\nThird paragraph.",
  revision: "1",
};

export interface SentEntry {
  readonly text: string;
  readonly key: string;
  readonly picks: readonly Picked[];
  readonly lapsed: readonly Picked[];
  readonly base?: Base;
  readonly action: string;
  readonly question: SendingQuestion;
}

export interface TickEntry {
  readonly line: number;
  readonly words: string;
  readonly checked: boolean;
  readonly eventType: string;
}

export interface BoxState {
  readonly state: string;
  readonly bar: string;
  readonly locked: boolean | null;
}

export function boxes(lab: LabHost, language?: FieldLanguage) {
  const box = { id: -1 };
  const on = <T>(fn: (id: number, ...rest: any[]) => T | Promise<T>, at?: number, ...rest: unknown[]): Promise<T> =>
    lab.eval(fn, at ?? box.id, ...rest);

  return {
    box,
    async open(options: Record<string, unknown> = {}): Promise<number> {
      box.id = await lab.eval(
        (opts: Record<string, unknown>) => (globalThis as any).__lab.open(opts),
        { kind: "composer", note: OTHERS, language, ...options },
      );
      await sleep(120);
      return box.id;
    },
    close: (at?: number) => on((id: number) => { (globalThis as any).__lab.close(id); return true; }, at),
    focus: (at?: number) => on((id: number) => { (globalThis as any).__lab.held[id].field.focus(); return true; }, at),
    begin: (at?: number) => on((id: number) => { (globalThis as any).__lab.held[id].box.edit(); return true; }, at),
    discard: (at?: number) => on(async (id: number) => { await (globalThis as any).__lab.held[id].box.discard(); return true; }, at),
    settle: (at?: number) => on(async (id: number): Promise<"saved" | "kept"> => (globalThis as any).__lab.held[id].box.settle(), at),
    get: (at?: number) => on((id: number): string | null => (globalThis as any).__lab.held[id].field?.text ?? null, at),
    state: (at?: number) =>
      on((id: number): BoxState => {
        const { box: current } = (globalThis as any).__lab.held[id];
        return {
          state: current.state,
          bar: current.el.querySelector(".orbit-writing-bar")?.textContent ?? "",
          locked: current.field?.locked ?? null,
        };
      }, at),
    strip: (at?: number) =>
      on((id: number): string => (globalThis as any).__lab.held[id].box.el.querySelector(".orbit-composer-strip")?.textContent ?? "", at),
    log: (at?: number) => on((id: number): Array<{ readonly text?: string; readonly key?: string; readonly base?: Base; readonly action?: string }> => (globalThis as any).__lab.held[id].log.splice(0), at),
    texts: (at?: number) =>
      on(
        (id: number): SentEntry[] =>
          ((globalThis as any).__lab.held[id].log.splice(0) as SentEntry[]).filter(
            entry => typeof entry === "object" && entry !== null && "text" in entry,
          ),
        at,
      ),
    ticks: (at?: number) =>
      on((id: number): TickEntry[] => (globalThis as any).__lab.held[id].ticks.splice(0), at),
    button: (labels: string | readonly string[], at?: number) =>
      on(
        (id: number, wanted: readonly string[]): boolean => {
          const found = [...(globalThis as any).__lab.held[id].box.el.querySelectorAll("button")].find(
            (el: HTMLButtonElement) => wanted.includes(el.textContent ?? "") || wanted.includes(el.ariaLabel ?? ""),
          ) as HTMLButtonElement | undefined;
          found?.click();
          return Boolean(found);
        },
        at,
        Array.isArray(labels) ? labels : [labels],
      ),
    edit: (find: string, put: string, at?: number) =>
      on(
        (id: number, needle: string, replacement: string) => {
          const { field } = (globalThis as any).__lab.held[id];
          const from = field.text.indexOf(needle);
          field.view.dispatch({ changes: { from, to: from + needle.length, insert: replacement }, userEvent: "input.type" });
          return true;
        },
        at,
        find,
        put,
      ),
    change: (text: string, revision: string, at?: number) =>
      on(
        (id: number, nextBase: Base) => {
          (globalThis as any).__lab.held[id].box.changed(nextBase);
          return true;
        },
        at,
        { text, revision },
      ),
    stored: (key: DraftKey) =>
      lab.eval(
        async (draftKey: DraftKey): Promise<Draft | null> =>
          (await (globalThis as any).__lab.shared.writings.store.get(draftKey)) ?? null,
        key,
      ),
    answer: (value: Sent | null = null) =>
      lab.eval((next: Sent | null) => {
        (globalThis as any).__lab.answer = next ? () => next : null;
        return true;
      }, value),
    tickAnswer: (value: { readonly failed: string } | null = null) =>
      lab.eval((next: { readonly failed: string } | null) => {
        (globalThis as any).__lab.tickAnswer = next ? () => next : null;
        return true;
      }, value),
    trigger: (how?: { readonly before?: string; readonly hears?: string }) =>
      lab.eval((cfg: Record<string, string>) => {
        Object.assign((globalThis as any).__lab, { before: "yes", hears: "yes" }, cfg);
        return true;
      }, how ?? {}),
    told: () => lab.eval((): unknown[][] => (globalThis as any).__lab.told.splice(0)),
  };
}
