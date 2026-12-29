import type { WaitingFor } from "../../../contracts/system-build.ts";
import type { Stop } from "../../../kernel/index.ts";

type Notify = (state: "waiting" | "paused" | "failed" | "restarting", reason?: WaitingFor) => void;
interface Window {
  once(run: () => Promise<void>): void;
  retry(ms: number, run: () => Promise<void>): void;
  deadline(run: () => void): Stop;
  idle(run: () => void): Stop;
  blocked(): WaitingFor | undefined;
  save(): Promise<void>;
  verify(): Promise<void>;
  restart(): boolean;
}

export class Reload {
  readonly #window: Window;
  readonly #tell: Notify;
  #watch: Stop | undefined;
  #timeout: Stop | undefined;
  #next = 0;
  #stopped = false;

  constructor(window: Window, tell: Notify) {
    this.#window = window;
    this.#tell = tell;
  }

  request() {
    this.#tell("waiting", this.#window.blocked());
    this.#timeout = this.#window.deadline(() => {
      if (this.#stopped) return;
      this.stop();
      this.#tell("paused", this.#window.blocked());
    });
    this.#window.once(this.#run);
  }

  stop() {
    this.#stopped = true;
    this.#timeout?.();
    this.#watch?.();
  }

  #wait() {
    if (this.#stopped) return true;
    const reason = this.#window.blocked();
    if (!reason) return false;
    this.#tell("waiting", reason);
    this.#watch ??= this.#window.idle(() => {
      if (this.#stopped) return;
      const remaining = this.#window.blocked();
      if (remaining) { this.#tell("waiting", remaining); return; }
      this.#watch?.();
      this.#watch = undefined;
      this.#window.once(this.#run);
    });
    return true;
  }

  #run = async () => {
    if (this.#wait()) return;
    let checking = false;
    try {
      await this.#window.save();
      if (this.#wait()) return;
      checking = true;
      await this.#window.verify();
      if (this.#wait()) return;
      checking = false;
      if (this.#window.restart()) {
        this.stop();
        this.#tell("restarting");
        return;
      }
    } catch {
      if (this.#stopped) return;
    }
    if (!checking && this.#next < 3) this.#window.retry(500 * 2 ** this.#next++, this.#run);
    else {
      this.stop();
      this.#tell("failed");
    }
  };
}
