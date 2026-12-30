import { cannot, type RunKey } from "../../contracts/agent.ts";

/** What the confirmed runs start. The kernel records that a question goes out before it lets one begin, and none begins twice. */
export class Starts {
  readonly #all = new Map<RunKey, () => Promise<void>>();
  readonly #running = new Set<RunKey>();
  set(run: RunKey, start: () => Promise<void>): void { this.#all.set(run, start); }
  forget(run: RunKey): void { this.#all.delete(run); this.#running.delete(run); }
  isRunning(run: RunKey): boolean { return this.#running.has(run); }
  async begin(run: RunKey): Promise<void> {
    const start = this.#all.get(run);
    if (!start) throw cannot("over");
    this.#all.delete(run);
    this.#running.add(run);
    await start();
  }
}
