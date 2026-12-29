import type { Json, Signal, Stop } from "../../kernel/index.ts";
import type { Want } from "../../contracts/component.ts";

export type Ask = NonNullable<Want["ask"]>;
export type AskResult =
  | { readonly ok: true; readonly answer: unknown }
  | { readonly ok: false; readonly error: unknown };
export type Tell = (result: AskResult) => void;

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

export const askKey = (ask: Ask): string =>
  canonical([ask.read.id, ask.with as Json, ask.renews?.id ?? null]);

interface Entry {
  readonly ask: Ask;
  readonly tell: Set<Tell>;
  stopFollow: Stop;
  stopSignal: Stop | null;
  latest?: AskResult;
  ended: boolean;
}

export class Questions {
  readonly #open = new Map<string, Entry>();
  readonly #late = new Set<string>();
  readonly #follow: (ask: Ask, tell: Tell) => Stop;
  readonly #frame: (run: () => void) => void;
  readonly #onSignal: ((signal: Signal<never>, hear: () => void) => Stop) | undefined;

  constructor(
    follow: (ask: Ask, tell: Tell) => Stop,
    frame: (run: () => void) => void,
    onSignal?: (signal: Signal<never>, hear: () => void) => Stop,
  ) {
    this.#follow = follow;
    this.#frame = frame;
    this.#onSignal = onSignal;
  }

  near(ask: Ask, tell: Tell): Stop {
    const key = askKey(ask);
    let entry = this.#open.get(key);
    if (!entry) {
      const made: Entry = { ask, tell: new Set(), stopFollow: () => {}, stopSignal: null, ended: false };
      this.#open.set(key, entry = made);
      const start = () => {
        if (made.ended) return;
        let active = true;
        const stop = this.#follow(ask, result => {
          if (!active || made.ended) return;
          made.latest = result;
          this.#queue(key);
        });
        made.stopFollow = () => {
          if (!active) return;
          active = false;
          stop();
        };
      };
      start();
      if (ask.renews && this.#onSignal) {
        made.stopSignal = this.#onSignal(ask.renews, () => {
          if (made.ended) return;
          made.stopFollow();
          delete made.latest;
          start();
        });
      }
    } else if (entry.latest !== undefined) {
      tell(entry.latest);
    }
    const mine = entry;
    mine.tell.add(tell);
    return () => {
      mine.tell.delete(tell);
      if (!mine.tell.size && this.#open.get(key) === mine) {
        mine.ended = true;
        this.#open.delete(key);
        this.#late.delete(key);
        mine.stopSignal?.();
        mine.stopFollow();
      }
    };
  }

  #queue(key: string): void {
    const idle = this.#late.size === 0;
    this.#late.add(key);
    if (idle) {
      this.#frame(() => {
        const keys = [...this.#late];
        this.#late.clear();
        for (const k of keys) {
          const entry = this.#open.get(k);
          if (!entry || entry.latest === undefined) continue;
          const result = entry.latest;
          for (const listener of [...entry.tell]) listener(result);
        }
      });
    }
  }

  get open(): number {
    return this.#open.size;
  }
}
