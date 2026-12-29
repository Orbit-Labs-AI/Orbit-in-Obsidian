import type { Stop } from "../../../kernel/index.ts";

type Notify = (state: "waiting" | "failed" | "restarting") => void;
interface Window {
  once(run: () => Promise<void>): void;
  retry(ms: number, run: () => Promise<void>): void;
  idle(run: () => void): Stop;
  blocked(): boolean;
  save(): Promise<void>;
  verify(): Promise<void>;
  restart(): boolean;
}

export class Reload {
  readonly #window: Window;
  readonly #tell: Notify;
  #watch: Stop | undefined;
  #next = 0;
  #stopped = false;

  constructor(window: Window, tell: Notify) {
    this.#window = window;
    this.#tell = tell;
  }

  request() {
    this.#tell("waiting");
    this.#window.once(this.#run);
  }

  stop() {
    this.#stopped = true;
    this.#watch?.();
  }

  #wait() {
    if (this.#stopped) return true;
    if (!this.#window.blocked()) return false;
    this.#watch ??= this.#window.idle(() => {
      if (this.#stopped || this.#window.blocked()) return;
      this.#watch?.();
      this.#watch = undefined;
      this.#window.once(this.#run);
    });
    return true;
  }

  #run = async () => {
    if (this.#wait()) return;
    let verifying = false;
    try {
      await this.#window.save();
      if (this.#wait()) return;
      verifying = true;
      await this.#window.verify();
      if (this.#wait()) return;
      verifying = false;
      if (this.#window.restart()) {
        this.stop();
        this.#tell("restarting");
        return;
      }
    } catch {
      if (this.#stopped) return;
    }
    if (!verifying && this.#next < 3) this.#window.retry(500 * 2 ** this.#next++, this.#run);
    else {
      this.stop();
      this.#tell("failed");
    }
  };
}
