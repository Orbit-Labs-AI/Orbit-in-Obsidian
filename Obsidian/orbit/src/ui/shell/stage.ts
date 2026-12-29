import { computed, untracked } from "@preact/signals";
import { Refusal, type Given, type Orbit, type Screen, type Stay, type Type } from "../../kernel/index.ts";
import { h, state, type Child, type Live } from "../component.ts";
import type { Host } from "../host.ts";
import type { Life } from "../life.ts";
import { mount, type Mounted } from "../mount.ts";
import { Page } from "../parts/page/page.ts";
import type { Line } from "../parts/menu/lines.ts";
import { EmptyState } from "../parts/empty-state/empty-state.ts";
import { FailedState } from "../parts/failed-state/failed-state.ts";
import { LoadingState } from "../parts/loading-state/loading-state.ts";
import { fill, pair, type Words } from "../words.ts";
import { absence, explain, retry, type Absence } from "./absence.ts";
import type { Pressed } from "./press.ts";
import { reasonOf } from "./refusal.ts";
import type { AnyWay } from "./ways.ts";

export interface Declared { readonly module: string; readonly what: Given & { readonly name: { readonly en: string; readonly zh: string }; readonly icon: string } }
/** What the shell knows of the kernel: none yet, a running one, or why there is none. */
export interface Kernel {
  readonly orbit: Live<Orbit | Words | null>;
  /** What the modules that are on give now; null until the kernel has said it once. */
  readonly given: Live<ReadonlySet<string> | null>;
  readonly broken: Live<ReadonlySet<string>>;
  /** Another value whenever rights or the state of a module may have changed. */
  readonly turn: Live<unknown>;
  /** Whether this is for the workspace that is open; undefined while that is not known. */
  belongs(declared: Declared): boolean | undefined;
  /** The sign of this module that opens the place where one chooses, if it is offered now. */
  front(module: string): AnyWay | undefined;
  go(way: AnyWay, event: unknown): Promise<void>;
}
export interface Seat {
  readonly places?: Live<readonly Line[]>;
  readonly inView?: boolean;
  readonly signal: AbortSignal;
  readonly input: unknown;
  /** What was open here can't be found, and the surface cannot draw without it. */
  readonly lost?: boolean;
  readonly density?: "page" | "inline";
  title(words: string): void;
  close(): void;
  draw(code: (...all: any[]) => unknown, screen: Screen, stay: Stay): unknown;
}

/** What a tab shows of something that is not for this workspace, or of which that is not known yet. */
export const NEUTRAL = { title: "Orbit", icon: "orbit-mark" } as const;

const words = {
  nothing: ["这里现在没有可以显示的内容。", "There is nothing to show here right now."],
  lost: ["之前在这里打开的内容找不到了。", "What was open here can't be found."],
  close: ["关闭", "Close"],
  failed: ["“{name}”没有打开。", "{name} did not open."],
  again: ["再试一次", "Try again"],
} satisfies Record<string, Words>;

export type Taken = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

/** Input that was given or kept, if the surface still takes it. One that takes everything as optional opens without any. */
export function taken(type: Type<unknown> | undefined, given: unknown): Taken {
  if (!type) return { ok: true, value: undefined };
  for (const one of given === undefined || given === null ? [undefined, {}] : [given]) {
    const found = type.check(one);
    if (found.ok) return found;
  }
  return { ok: false };
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);

/** What a saved layout still gives. What no longer fits stays in the layout; the surface opens without it, or is lost if it cannot. Layouts of dev.23 hold their fields bare, beside others that nobody reads now. */
export function restored(type: Type<unknown> | undefined, state: unknown): { readonly kept: Readonly<Record<string, unknown>>; readonly input: unknown; readonly lost: boolean; readonly look: string | undefined } {
  const { look: key, ...kept } = isObject(state) ? state : {}, fields = type?.fields, look = typeof key === "string" ? key : undefined;
  const given = "input" in kept ? kept.input : fields ? Object.fromEntries(Object.entries(kept).filter(([name]) => Object.hasOwn(fields, name))) : kept;
  const found = taken(type, given);
  if (found.ok) return { kept: found.value === undefined ? {} : { input: found.value }, input: found.value, lost: false, look };
  const without = taken(type, undefined);
  return { kept, input: without.ok ? without.value : undefined, lost: !without.ok, look };
}

export const giftKey = (what: Pick<Given, "kind" | "id">) => `${what.kind}:${what.id}`;
const isWords = (value: unknown): value is Words => Array.isArray(value);

/** Draws one declared surface into a place, and what stands there instead while its module loads, is off or has failed. It comes back by itself. */
export function stage(host: Host, kernel: Kernel, pressed: Pressed, place: HTMLElement, { module, what }: Declared, seat: Seat): void {
  const life = host.life.child(), again = state(0), name = pair(what.name), density = seat.density ?? "page";
  const there = computed(() => kernel.given.value?.has(giftKey(what)) ?? null), broken = computed(() => kernel.broken.value.has(module));
  const missing = (orbit: Orbit) => absence(orbit, module, what.when);
  /** Changes only with the reason itself, so that a button keeps its focus. */
  const why = computed(() => {
    const orbit = kernel.orbit.value, found = (kernel.turn.value, orbit && !isWords(orbit) ? missing(orbit) : undefined);
    return found && (found.is === "off" ? `${found.of.id}:${found.change}` : found.unmet);
  }), front = computed(() => kernel.front(module)), ours = computed(() => kernel.belongs({ module, what }));
  let cover: Mounted | null = null;
  const clear = () => { cover?.end(); cover = null; place.replaceChildren(); };
  const say = (draw: () => Child) => { clear(); cover = mount(host, place, seat.inView ? () => h(Page, { title: ours.value ? name : [NEUTRAL.title, NEUTRAL.title] }, draw()) : draw, seat.places); };
  const loading = () => say(() => h(LoadingState, { deadline: 0, kind: density === "page" ? "skeleton" : "inline" }));
  const off = (orbit: Orbit, found: Absence | undefined) => {
    if (!found) return loading();
    const { text, out } = explain(orbit, found, name, pressed);
    say(() => h(EmptyState, { kind: "off", density, reason: text, ...out && { primary: out } }));
  };
  const lost = (way: AnyWay | undefined) => say(() => h(EmptyState, {
    density, reason: words.lost, exits: [{ label: words.close, onPress: () => seat.close() }],
    ...way && { primary: { label: pair(way.data.name ?? way.data.invokes.name), onPress: from => kernel.go(way, from.event) } },
  }));
  const failed = (orbit: Orbit, error: unknown) => {
    say(() => h(FailedState, {
      cause: fill(words.failed, { name }), density, live: "alert", details: { raw: reasonOf(error), module },
      retry: { label: words.again, onPress: () => { retry(orbit, module); again.value += 1; } },
    }));
  };
  const open = async (orbit: Orbit, turn: Life) => {
    loading();
    const alive = await orbit.part(module).start();
    if (turn.ended) return;
    const code = alive.handlers.gives?.[what.id] ?? alive.handlers.views?.[what.id];
    if (typeof code !== "function") throw new Refusal("failed", `${what.id} is declared, but nothing draws it`);
    const signal = AbortSignal.any([seat.signal, turn.signal, alive.signal]);
    turn.on(alive.signal as EventTarget, "abort", () => { again.value += 1; });
    clear();
    await seat.draw(code as (...all: any[]) => unknown, { el: place, signal, input: seat.input, host, ...seat.places && { places: seat.places }, pressed, title: seat.title, close: seat.close }, orbit.stay(orbit.me, signal));
  };
  life.own(clear);
  life.on(seat.signal as EventTarget, "abort", () => life.end());
  if (seat.signal.aborted) return life.end();
  life.effect(() => {
    again.value;
    const orbit = kernel.orbit.value, here = there.value, mine = ours.value, turn = life.child(), back = here && seat.lost ? front.value : undefined;
    broken.value;
    if (here === false) why.value;
    untracked(() => {
      if (isWords(orbit)) say(() => h(FailedState, { cause: orbit, density }));
      else if (!mine) say(() => h(EmptyState, { density, icon: NEUTRAL.icon, reason: words.nothing }));
      else if (!orbit || here === null) loading();
      else if (!here) off(orbit, missing(orbit));
      else if (seat.lost) lost(back);
      else void open(orbit, turn).catch(error => {
        if (turn.ended) return;
        if (error instanceof Refusal && error.reason === "off") return off(orbit, missing(orbit));
        orbit.report(what.id, error);
        failed(orbit, error);
      });
    });
    return () => turn.end();
  });
}
