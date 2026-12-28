import { OTHERS, sleep, type LabHost } from "./harness.ts";
import type { Base, Draft, DraftKey, Sent } from "../../../../src/ui/rich-field/types.ts";

export const BASE: Base = {
  text: "First paragraph.\n\nSecond paragraph.\n\nThird paragraph.",
  revision: "1",
};

interface LabWindow {
  __lab: {
    open(options: Record<string, unknown>): number;
    close(id: number): void;
    held: Array<{
      readonly modal: { readonly isOpen: boolean };
      readonly field: {
        readonly text: string;
        readonly locked?: boolean;
        focus(): void;
        readonly view: {
          dispatch(spec: Record<string, unknown>): void;
        };
      } | null;
      readonly box?: {
        readonly el: HTMLElement;
        readonly field: { readonly text: string; readonly locked?: boolean } | null;
        edit(): void;
        changed(base: Base): void;
        discard(): Promise<void>;
      };
      readonly log: Array<{ readonly text?: string; readonly key?: string; readonly base?: Base; readonly action?: string }>;
      readonly ticks: Array<{ readonly line: number; readonly words: string; readonly checked: boolean; readonly eventType: string }>;
    }>;
    shared: {
      readonly writings: {
        readonly store: {
          get(key: DraftKey): Promise<Draft | null>;
        };
      };
    };
    answer: ((text: string, sending: unknown) => Sent | void) | null;
    tickAnswer: ((tick: unknown, current: string) => unknown) | null;
  };
}

export function boxes(lab: LabHost) {
  const box = { id: -1 };
  const on = <T>(fn: (id: number, ...args: any[]) => T | Promise<T>, at?: number, ...rest: unknown[]): Promise<T> =>
    lab.eval(fn, at ?? box.id, ...rest);

  return {
    box,
    async open(options: Record<string, unknown> = {}): Promise<number> {
      box.id = await lab.eval(
        (opts: Record<string, unknown>) => (globalThis as unknown as LabWindow).__lab.open(opts),
        { kind: "text", note: OTHERS, ...options },
      );
      await sleep(120);
      return box.id;
    },
    close: (at?: number) =>
      on(id => {
        (globalThis as unknown as LabWindow).__lab.close(id);
        return true;
      }, at),
    begin: (at?: number) =>
      on(id => {
        (globalThis as unknown as LabWindow).__lab.held[id]!.box!.edit();
        return true;
      }, at),
    discard: (at?: number) =>
      on(async id => {
        await (globalThis as unknown as LabWindow).__lab.held[id]!.box!.discard();
        return true;
      }, at),
    get: (at?: number) =>
      on(id => (globalThis as unknown as LabWindow).__lab.held[id]!.field?.text ?? null, at),
    log: (at?: number) =>
      on(id => (globalThis as unknown as LabWindow).__lab.held[id]!.log.splice(0), at),
    texts: (at?: number) =>
      on(
        id => (globalThis as unknown as LabWindow).__lab.held[id]!.log.splice(0).filter(entry => entry.text),
        at,
      ),
    ticks: (at?: number) =>
      on(id => (globalThis as unknown as LabWindow).__lab.held[id]!.ticks.splice(0), at),
    button: (labels: string | readonly string[], at?: number) =>
      on(
        (id: number, wanted: readonly string[]) => {
          const btns = Array.from(
            (globalThis as unknown as LabWindow).__lab.held[id]!.box!.el.querySelectorAll("button"),
          );
          const found = btns.find(
            el => wanted.includes(el.textContent ?? "") || wanted.includes(el.ariaLabel ?? ""),
          );
          found?.click();
          return Boolean(found);
        },
        at,
        Array.isArray(labels) ? labels : [labels],
      ),
    change: (text: string, revision: string, at?: number) =>
      on(
        (id: number, base: Base) => {
          (globalThis as unknown as LabWindow).__lab.held[id]!.box!.changed(base);
          return true;
        },
        at,
        { text, revision },
      ),
    stored: (key: DraftKey) =>
      lab.eval(
        async (k: DraftKey) =>
          (await (globalThis as unknown as LabWindow).__lab.shared.writings.store.get(k)) ?? null,
        key,
      ),
    answer: (value: Sent | null = null) =>
      lab.eval(
        (val: Sent | null) => {
          (globalThis as unknown as LabWindow).__lab.answer = val ? () => val : null;
          return true;
        },
        value,
      ),
    tickAnswer: (value: { readonly failed: string } | null = null) =>
      lab.eval(
        (val: { readonly failed: string } | null) => {
          (globalThis as unknown as LabWindow).__lab.tickAnswer = val ? () => val : null;
          return true;
        },
        value,
      ),
  };
}
