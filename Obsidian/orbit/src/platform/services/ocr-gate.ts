import type { OcrPauseGate } from "../../contracts/services.ts";

export class OcrGate implements OcrPauseGate {
  readonly #causes = new Set<string>();
  readonly #openers = new Set<() => void>();
  #run = new AbortController();

  get paused(): boolean { return this.#causes.size > 0; }
  get signal(): AbortSignal { return this.#run.signal; }

  pause(cause: string, on: boolean) {
    const was = this.#causes.size > 0;
    if (on) this.#causes.add(cause);
    else this.#causes.delete(cause);
    const now = this.#causes.size > 0;
    if (!was && now) this.#run.abort();
    else if (was && !now) {
      this.#run = new AbortController();
      for (const hear of [...this.#openers]) hear();
    }
  }

  onOpen(hear: () => void): () => void {
    this.#openers.add(hear);
    return () => { this.#openers.delete(hear); };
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
