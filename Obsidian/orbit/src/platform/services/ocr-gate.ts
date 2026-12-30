import { Refusal } from "../../kernel/index.ts";
import type { OcrPauseGate } from "../../contracts/services.ts";

const STOP = { en: "Reading stopped.", zh: "读取已停止。" };

export class OcrGate implements OcrPauseGate {
  readonly #causes = new Set<string>();
  readonly #waiters = new Set<() => void>();
  #run = new AbortController();

  get paused(): boolean { return this.#causes.size > 0; }

  pause(cause: string, on: boolean) {
    const was = this.#causes.size > 0;
    if (on) this.#causes.add(cause);
    else this.#causes.delete(cause);
    const now = this.#causes.size > 0;
    if (!was && now) this.#run.abort();
    else if (was && !now) {
      this.#run = new AbortController();
      for (const wake of [...this.#waiters]) wake();
    }
  }

  async run<T>(signal: AbortSignal, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    for (;;) {
      if (signal.aborted) throw new Refusal("stopped", STOP);
      if (this.paused) {
        await this.#open(signal);
        continue;
      }
      const run = this.#run.signal;
      try { return await fn(AbortSignal.any([signal, run])); }
      catch (error) {
        if (signal.aborted) throw new Refusal("stopped", STOP);
        if (!run.aborted) throw error;
      }
    }
  }

  #open(signal: AbortSignal): Promise<void> {
    if (!this.paused) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => { this.#waiters.delete(done); signal.removeEventListener("abort", stop); };
      const done = () => { cleanup(); resolve(); };
      const stop = () => { cleanup(); reject(new Refusal("stopped", STOP)); };
      this.#waiters.add(done);
      signal.addEventListener("abort", stop, { once: true });
      if (!this.paused) done();
      else if (signal.aborted) stop();
    });
  }
}

interface GateBattery extends EventTarget { readonly charging: boolean }
interface GateDocument extends EventTarget { readonly hidden: boolean }

export function browserOcrGate(life: AbortSignal, env?: {
  readonly doc?: GateDocument | undefined;
  readonly battery?: (() => Promise<GateBattery | undefined>) | undefined;
}): OcrGate {
  const gate = new OcrGate();
  const doc = env && "doc" in env ? env.doc : typeof document === "undefined" ? undefined : document;
  const getBattery = env?.battery ?? (() => {
    if (typeof navigator === "undefined") return Promise.resolve(undefined);
    const nav = navigator as { getBattery?: () => Promise<GateBattery> };
    return nav.getBattery ? nav.getBattery() : Promise.resolve(undefined);
  });
  let onBattery = false, hidden = Boolean(doc?.hidden), frozen = false;
  const sync = () => {
    gate.pause("battery", onBattery);
    gate.pause("window", hidden || frozen);
  };
  sync();
  doc?.addEventListener("visibilitychange", () => { hidden = doc.hidden; sync(); }, { signal: life });
  doc?.addEventListener("freeze", () => { frozen = true; sync(); }, { signal: life });
  doc?.addEventListener("resume", () => { frozen = false; sync(); }, { signal: life });
  void Promise.resolve().then(getBattery).then(battery => {
    if (!battery || life.aborted) return;
    const update = () => { onBattery = !battery.charging; sync(); };
    update();
    battery.addEventListener("chargingchange", update, { signal: life });
  }, () => undefined);
  return gate;
}
