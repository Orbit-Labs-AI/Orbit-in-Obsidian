import { computed, untracked } from "@preact/signals";
import { Refusal, switchModule, type Given, type Orbit, type Screen, type Stay, type Type } from "../../kernel/index.ts";
import { h, state, type Child, type Live } from "../component.ts";
import type { Host } from "../host.ts";
import type { Life } from "../life.ts";
import { mount, type Mounted } from "../mount.ts";
import { EmptyState } from "../parts/empty-state/empty-state.ts";
import { FailedState } from "../parts/failed-state/failed-state.ts";
import { LoadingState } from "../parts/loading-state/loading-state.ts";
import type { From } from "../press.ts";
import { fill, type Words } from "../words.ts";
import type { Pressed } from "./press.ts";
import { pair, reasonOf } from "./refusal.ts";

export interface Declared { readonly module: string; readonly what: Given & { readonly name: { readonly en: string; readonly zh: string }; readonly icon: string } }
/** What the shell knows of the kernel: none yet, a running one, or why there is none. */
export interface Kernel {
  readonly orbit: Live<Orbit | Words | null>;
  /** What the modules that are on give now; null until the kernel has said it once. */
  readonly given: Live<ReadonlySet<string> | null>;
  readonly broken: Live<ReadonlySet<string>>;
}
export interface Seat {
  readonly signal: AbortSignal;
  readonly input: unknown;
  readonly density?: "page" | "inline";
  title(words: string): void;
  close(): void;
  draw(code: (...all: any[]) => unknown, screen: Screen, stay: Stay): unknown;
}

const words = {
  off: ["“{name}”已关闭。", "{name} is switched off."],
  elsewhere: ["“{name}”在这里用不了。", "{name} is not available here."],
  on: ["开启", "Switch on"],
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

export const giftKey = (what: Pick<Given, "kind" | "id">) => `${what.kind}:${what.id}`;
const isWords = (value: unknown): value is Words => Array.isArray(value);

/** The module that has to be switched on first, which may be one that this one needs. */
function firstOff(orbit: Orbit, module: string): string | undefined {
  const part = orbit.part(module), below = part.of.needs?.map(need => firstOff(orbit, need.id)).find(Boolean);
  return below ?? (part.on ? undefined : module);
}

/** Draws one declared surface into a place, and what stands there instead while its module loads, is off or has failed. It comes back by itself. */
export function stage(host: Host, kernel: Kernel, pressed: Pressed, place: HTMLElement, { module, what }: Declared, seat: Seat): void {
  const life = host.life.child(), again = state(0), name = pair(what.name), density = seat.density ?? "page";
  const there = computed(() => kernel.given.value?.has(giftKey(what)) ?? null), broken = computed(() => kernel.broken.value.has(module));
  let cover: Mounted | null = null;
  const clear = () => { cover?.end(); cover = null; place.replaceChildren(); };
  const say = (draw: () => Child) => { clear(); cover = mount(host, place, draw); };
  const loading = () => say(() => h(LoadingState, { deadline: 0, kind: density === "page" ? "skeleton" : "inline" }));
  const off = (orbit: Orbit) => {
    const first = firstOff(orbit, module), of = first === undefined ? undefined : orbit.part(first).of;
    if (!of || of.when) return say(() => h(EmptyState, { kind: "off", density, reason: fill(words.elsewhere, { name }) }));
    say(() => h(EmptyState, { kind: "off", density, reason: fill(words.off, { name: pair(of.name ?? of.words ?? what.name) }), primary: {
      label: words.on, onPress: (from: From) => orbit.me.call(switchModule, { module: of.id, on: true, for: "device" }, { press: pressed(from.event) }),
    } }));
  };
  const failed = (orbit: Orbit, error: unknown) => {
    say(() => h(FailedState, {
      cause: fill(words.failed, { name }), density, live: "alert", details: { raw: reasonOf(error), module },
      retry: { label: words.again, onPress: () => { if (orbit.part(module).failure) orbit.retry(module); again.value += 1; } },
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
    await seat.draw(code as (...all: any[]) => unknown, { el: place, signal, input: seat.input, host, pressed, title: seat.title, close: seat.close }, orbit.stay(orbit.me, signal));
  };
  life.own(clear);
  life.on(seat.signal as EventTarget, "abort", () => life.end());
  if (seat.signal.aborted) return life.end();
  life.effect(() => {
    again.value;
    const orbit = kernel.orbit.value, here = there.value, turn = life.child();
    broken.value;
    untracked(() => {
      if (isWords(orbit)) say(() => h(FailedState, { cause: orbit, density }));
      else if (!orbit || here === null) loading();
      else if (!here) off(orbit);
      else void open(orbit, turn).catch(error => {
        if (turn.ended) return;
        if (error instanceof Refusal && error.reason === "off") return off(orbit);
        orbit.report(what.id, error);
        failed(orbit, error);
      });
    });
    return () => turn.end();
  });
}
