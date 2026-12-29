import type { Orbit } from "../../../src/kernel/index.ts"
import { Board, type Around } from "../../../src/modules/board/view/board.ts"
import { effect } from "@preact/signals"

export const around: Around = { again() {}, lines: () => [], pressed: () => undefined, stay() { throw new Error("nobody else draws here") } }

export function boardOn(orbit: Orbit, who: Parameters<Orbit["stay"]>[0], signal: AbortSignal, stops: (() => void)[], input?: object, kept = new Map<string, unknown>(), lines = around.lines, cache?: ConstructorParameters<typeof Board>[3], now: () => number = () => Date.now()) {
  const stay = orbit.stay(who, signal), win = { CSS: { escape: (words: string) => words } }, own = (stop: () => void) => { stops.push(stop) }
  return new Board({
    stay, screen: { input, el: {}, pressed: () => orbit.press(), title() {} },
    life: { own, effect: (run: () => void) => own(effect(run)), on: () => () => {}, seen() {}, after: () => () => {} },
    ground: { host: { hands: { value: { form: "computer", keyboard: "keys" } }, life: { ended: true }, keep: { read: (key: string) => kept.get(key) ?? null, write: (key: string, value: unknown) => { kept.set(key, value) } }, language: { value: "en", peek: () => "en" } }, clock: { now }, win: { value: win, peek: () => win } },
  } as never, orbit.store.device, { ...around, lines }, cache)
}
