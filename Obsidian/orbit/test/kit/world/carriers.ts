import type { Device, World } from "./world.ts";
import type { Host } from "../../../src/kernel/index.ts";

export const carrier = (sent: (path: string) => boolean): NonNullable<Host["carrier"]> => ({
  most: 5_000_000, carries: () => ({ yes: true }), nudge() {}, arrived: ({ path }) => sent(path) ? "yes" : "not-yet",
});

export type Kind = "git" | "sync" | "cloud";
export type Merge = (base: string, ours: string, theirs: string, world: World) => string;
const carried = (name: string): boolean => !name.includes("/.");

export class Hub {
  readonly #world: World;
  readonly files = new Map<string, string>();
  readonly #bases = new Map<Device, Map<string, string>>();
  readonly clashes: string[] = [];
  readonly #turn = new Map<Device, Promise<void>>();
  readonly #merge: Merge;

  constructor(world: World, merge: Merge = (_, ours) => ours) { this.#world = world; this.#merge = merge; }

  meet(device: Device, kind: Kind): Promise<void> {
    const go = () => this.#meet(device, kind);
    const turn = (this.#turn.get(device) ?? Promise.resolve()).then(go, go);
    this.#turn.set(device, turn);
    return turn;
  }

  async #meet(device: Device, kind: Kind): Promise<void> {
    if (kind === "git") await device.disk.leave();
    const base = this.#bases.get(device) ?? new Map<string, string>();
    this.#bases.set(device, base);
    const steps: { readonly gone: boolean; readonly name: string; run(): void }[] = [];
    for (const name of new Set([...device.disk.names().filter(carried), ...this.files.keys(), ...base.keys()])) {
      steps.push({ gone: device.disk.peek(name) === undefined || !this.files.has(name), name, run: () => this.#one(device, base, name) });
    }
    if (kind === "git") { for (const step of steps) step.run(); return; }
    const mixed = steps.map(step => ({ step, order: this.#world.random() + (kind === "sync" && !step.gone ? 1 : 0) })).sort((a, b) => a.order - b.order);
    for (const { step } of mixed) {
      const text = this.files.get(step.name);
      if (kind === "cloud" && text && device.disk.peek(step.name) === undefined && !base.has(step.name) && this.#world.random() < 0.5) {
        device.disk.put(step.name, text.slice(0, this.#world.below(text.length)));
        await this.#world.pause(this.#world.random() * 5);
        device.disk.drop(step.name);
      }
      step.run();
      if (this.#world.random() < 0.7) await this.#world.pause(this.#world.random() * 5);
    }
  }

  #one(device: Device, base: Map<string, string>, name: string): void {
    const was = base.get(name), here = device.disk.peek(name), there = this.files.get(name);
    if (here === there) { if (here === undefined) base.delete(name); else base.set(name, here); return; }
    const settle = (text: string | undefined): void => {
      if (text === undefined) { device.disk.drop(name); this.files.delete(name); base.delete(name); return; }
      if (here !== text) device.disk.put(name, text);
      this.files.set(name, text);
      base.set(name, text);
    };
    if (here === was) return settle(there);
    if (there === was) return settle(here);
    if (here === undefined || there === undefined) return settle(here ?? there);
    this.clashes.push(name);
    settle(this.#merge(was ?? "", here, there, this.#world));
  }
}
