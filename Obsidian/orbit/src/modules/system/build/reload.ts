import type { WaitingFor } from "../../../contracts/system-build.ts";
import type { Stop } from "../../../kernel/index.ts";

type Notify = (state: "waiting" | "paused" | "failed" | "restarting", reason?: WaitingFor) => void;
interface ReloadHost {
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
  readonly #host: ReloadHost;
  readonly #tell: Notify;
  #watch: Stop | undefined;
  #timeout: Stop | undefined;
  #next = 0;
  #stopped = false;

  constructor(host: ReloadHost, tell: Notify) {
    this.#host = host;
    this.#tell = tell;
  }

  request() {
    this.#tell("waiting", this.#host.blocked());
    this.#timeout = this.#host.deadline(() => {
      if (this.#stopped) return;
      this.stop();
      this.#tell("paused", this.#host.blocked());
    });
    this.#host.once(this.#run);
  }

  stop() {
    this.#stopped = true;
    this.#timeout?.();
    this.#watch?.();
  }

  #wait() {
    if (this.#stopped) return true;
    const reason = this.#host.blocked();
    if (!reason) return false;
    this.#tell("waiting", reason);
    this.#watch ??= this.#host.idle(() => {
      if (this.#stopped) return;
      const remaining = this.#host.blocked();
      if (remaining) { this.#tell("waiting", remaining); return; }
      this.#watch?.();
      this.#watch = undefined;
      this.#host.once(this.#run);
    });
    return true;
  }

  #run = async () => {
    if (this.#wait()) return;
    let checking = false;
    try {
      await this.#host.save();
      if (this.#wait()) return;
      checking = true;
      await this.#host.verify();
      if (this.#wait()) return;
      checking = false;
      if (this.#host.restart()) {
        this.stop();
        this.#tell("restarting");
        return;
      }
    } catch {
      if (this.#stopped) return;
    }
    if (!checking && this.#next < 3) this.#host.retry(500 * 2 ** this.#next++, this.#run);
    else {
      this.stop();
      this.#tell("failed");
    }
  };
}
