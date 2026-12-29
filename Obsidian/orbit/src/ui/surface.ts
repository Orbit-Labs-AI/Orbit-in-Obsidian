import { signal } from "@preact/signals";
import type { Json, Type } from "../kernel/index.ts";
import type { Child, Ground, Live, State } from "./component.ts";
import type { Host } from "./host.ts";
import type { Line } from "./parts/menu/lines.ts";
import type { Life } from "./life.ts";
import { assertWords, inLanguage, type Words } from "./words.ts";

/**
 * The one file in src/ui that knows the kernel's surface contract (Screen and Stay).
 * Structural types match library/core/design/contracts/surface.ts and module.ts without
 * depending on kernel internals, so contract adjustments stay isolated here.
 */
export type Stop = () => void;

export interface KernelScreen {
  readonly el: HTMLElement;
  readonly signal: AbortSignal;
  readonly input: unknown;
  title(words: string): void;
  heading?(draw: (() => unknown) | null): void;
  close(): void;
  pressed(event: unknown): unknown;
  readonly host?: Host;
  readonly look?: unknown;
  keep?(look: Json): void;
  readonly places?: Live<readonly Line[]>;
}

export interface KernelStay {
  readonly signal: AbortSignal;
  leaving(last: () => void | Promise<void>): void;
  setting(of: any): any;
  live(of: any, question: any, show: (rows: readonly any[], change: any) => void): Stop;
  settings(of: readonly any[], show: () => void): Stop;
  rights(show: () => void): Stop;
  items(of: any, show: (items: readonly any[]) => void): Stop;
  may(operation: any, input?: any): any;
  call?(operation: any, input: any, options?: any): any;
  answer?(operation: any, input: any, show: (answer: any) => void, failed?: (why: unknown) => void): Stop;
  running?(show: (work: readonly any[]) => void): Stop;
  modules?(show: (all: readonly any[]) => void): Stop;
  open?(what: any, input?: any): Promise<void>;
}

export type AnswerState<O> = {
  readonly value: Live<O | undefined>;
  readonly error: Live<unknown>;
  readonly ready: Live<boolean>;
};

export interface Surface<Sc extends KernelScreen = KernelScreen, St extends KernelStay = KernelStay> {
  readonly screen: Sc;
  readonly stay: St;
  readonly ground: Ground;
  readonly life: Life;
  keeps<T extends Json>(type: Type<T>, normal: NoInfer<T>): State<T>;
  /** Keeps the screen title in step with the active language (and with live words, if given). */
  title(words: Words | Live<Words>): void;
  /** Draws the title of its dialog, such as the field in which a new thing gets its name. False where the place has no title to draw. */
  heading(draw: () => Child): boolean;
  /** Turns any kernel subscription (such as stay.live with full kernel inference) into a live signal owned by this surface. */
  watch<T>(subscribe: (show: (value: T) => void) => Stop, initial: T): Live<T>;
  /** Subscribes to rows of a collection; a function question re-subscribes when reactive inputs change. */
  live<Row = unknown, Q = unknown>(of: unknown, question?: Q | (() => Q)): Live<readonly Row[]>;
  /** Subscribes to a read operation's answer; a function input re-subscribes and drops stale responses. While it gives null nothing is asked. */
  answer<O = unknown, I = unknown>(operation: unknown, input: I | (() => I | null)): AnswerState<O>;
  /** Reads a declared setting now and follows changes to it. */
  setting<T>(of: { readonly normal: T }): Live<T>;
  /** Checks whether an operation may run now and re-evaluates whenever rights, modules, or workspace state change. */
  readonly may: St["may"];
  /** Subscribes to contributions on a point. */
  items<Item = unknown>(of: unknown): Live<readonly Item[]>;
  /** Subscribes to running work when the kernel provides it. */
  running<Work = unknown>(): Live<readonly Work[]>;
  /** Subscribes to module states when the kernel provides it. */
  modules<State = unknown>(): Live<readonly State[]>;
}

export function isKernelScreen(value: unknown): value is KernelScreen {
  return typeof value === "object" && value !== null && "el" in value && "signal" in value && typeof (value as KernelScreen).title === "function" && typeof (value as KernelScreen).close === "function";
}

/** Ties a UI Life to both the screen and its module stay: ends on leaving or on either abort signal. */
export function bindSurface(screen: KernelScreen, stay: KernelStay, life: Life): boolean {
  if (screen.signal.aborted || stay.signal.aborted) {
    life.end();
    return false;
  }
  const end = () => life.end();
  stay.leaving(end);
  life.on(stay.signal, "abort", end, { once: true });
  if (screen.signal !== stay.signal) life.on(screen.signal, "abort", end, { once: true });
  return true;
}

const isLive = <T>(value: T | Live<T>): value is Live<T> => typeof value === "object" && value !== null && "peek" in value && typeof (value as Live<T>).peek === "function";

function remembered<T>(type: Type<T>, normal: T, kept: unknown): T {
  const checked = type.check(kept);
  if (checked.ok) return checked.value;
  if (!type.fields || !kept || typeof kept !== "object" || Array.isArray(kept) || !normal || typeof normal !== "object") return normal;
  const values = { ...normal } as Record<string, unknown>;
  for (const [name, field] of Object.entries(type.fields)) {
    if (!Object.hasOwn(kept, name)) continue;
    const value = remembered(field, values[name], (kept as Record<string, unknown>)[name]);
    if (value !== undefined) values[name] = value;
  }
  const recovered = type.check(values);
  return recovered.ok ? recovered.value : normal;
}

/** Builds the reactive data bridge for a mounted view, dialog, or settings part. */
export function createSurface<Sc extends KernelScreen, St extends KernelStay>(screen: Sc, stay: St, ground: Ground, life: Life): Surface<Sc, St> {
  const rightsTick = signal(0);
  let watchingRights = false;

  const ensureRights = () => {
    if (watchingRights || life.ended) return;
    watchingRights = true;
    life.own(stay.rights(() => { if (!life.ended) rightsTick.value += 1; }));
  };

  return {
    screen,
    stay,
    ground,
    life,

    keeps<T extends Json>(type: Type<T>, normal: T) {
      const kept = signal(remembered(type, normal, screen.look));
      life.effect(() => { screen.keep?.(kept.value); });
      return kept;
    },

    title(words) {
      life.effect(() => {
        const current = isLive(words) ? words.value : words;
        screen.title(inLanguage(assertWords(current, "surface.title"), ground.host.language.value));
      });
    },

    heading(draw) {
      if (!screen.heading) return false;
      screen.heading(draw);
      life.own(() => screen.heading?.(null));
      return true;
    },

    watch<T>(subscribe: (show: (value: T) => void) => Stop, initial: T): Live<T> {
      const box = signal<T>(initial);
      if (life.ended) return box;
      life.own(subscribe(value => { if (!life.ended) box.value = value; }));
      return box;
    },

    live<Row = unknown, Q = unknown>(of: unknown, question?: Q | (() => Q)): Live<readonly Row[]> {
      const rows = signal<readonly Row[]>([]);
      if (life.ended) return rows;
      if (typeof question === "function") {
        const ask = question as () => Q;
        life.effect(() => {
          let active = true;
          const stop = stay.live(of, ask(), next => { if (active && !life.ended) rows.value = next as readonly Row[]; });
          return () => { active = false; stop(); };
        });
      } else {
        life.own(stay.live(of, question ?? {}, next => { if (!life.ended) rows.value = next as readonly Row[]; }));
      }
      return rows;
    },

    answer<O = unknown, I = unknown>(operation: unknown, input: I | (() => I | null)): AnswerState<O> {
      const value = signal<O | undefined>(undefined), error = signal<unknown>(null), ready = signal(false);
      if (life.ended || !stay.answer) return { value, error, ready };
      const subscribe = stay.answer.bind(stay);
      const run = (given: I) => {
        let active = true;
        ready.value = false;
        error.value = null;
        const stop = subscribe(operation, given,
          next => { if (!active || life.ended) return; value.value = next as O; error.value = null; ready.value = true; },
          why => { if (!active || life.ended) return; error.value = why; ready.value = true; });
        return () => { active = false; stop(); };
      };
      if (typeof input === "function") {
        const ask = input as () => I | null;
        life.effect(() => {
          const given = ask();
          if (given !== null) return run(given);
          value.value = undefined;
          error.value = null;
          ready.value = true;
          return undefined;
        });
      } else {
        life.own(run(input));
      }
      return { value, error, ready };
    },

    setting<T>(of: { readonly normal: T }): Live<T> {
      const box = signal<T>(stay.setting(of) as T);
      if (life.ended) return box;
      life.own(stay.settings([of], () => { if (!life.ended) box.value = stay.setting(of) as T; }));
      return box;
    },

    may: ((...args: unknown[]) => {
      ensureRights();
      rightsTick.value;
      return stay.may(args[0], args[1]);
    }) as Surface<Sc, St>["may"],

    items<Item = unknown>(of: unknown): Live<readonly Item[]> {
      const list = signal<readonly Item[]>([]);
      if (life.ended) return list;
      life.own(stay.items(of, next => { if (!life.ended) list.value = next as readonly Item[]; }));
      return list;
    },

    running<Work = unknown>(): Live<readonly Work[]> {
      const list = signal<readonly Work[]>([]);
      if (life.ended || !stay.running) return list;
      life.own(stay.running(next => { if (!life.ended) list.value = next as readonly Work[]; }));
      return list;
    },

    modules<State = unknown>(): Live<readonly State[]> {
      const list = signal<readonly State[]>([]);
      if (life.ended || !stay.modules) return list;
      life.own(stay.modules(next => { if (!life.ended) list.value = next as readonly State[]; }));
      return list;
    },
  };
}
