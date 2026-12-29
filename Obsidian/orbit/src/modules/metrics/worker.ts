import { limits, type Memory, type MetricsRequests } from "../../contracts/metrics.ts";
import { workers, type WorkerChannel } from "../../contracts/services.ts";
import { digest, Refusal, type Context } from "../../kernel/index.ts";

const failed = () => new Refusal("failed", { zh: "暂时无法统计写作数据。", en: "Writing counts aren’t available right now." });

export class Counter {
  readonly #context: Context;
  readonly #store: string;
  #worker: { channel: WorkerChannel; replies: AsyncIterator<unknown>; stop: AbortController } | undefined;
  #snapshot: Memory | undefined;
  memory = false;
  fresh = true;

  constructor(context: Context) {
    this.#context = context;
    this.#store = "orbit-metrics-" + digest(JSON.stringify([context.workspace, context.device, context.me]));
    context.defer(() => this.#stop());
  }

  #stop() {
    this.#worker?.stop.abort();
    this.#worker = undefined;
  }

  async #send<K extends keyof MetricsRequests>(op: K, input: MetricsRequests[K][0], move?: ArrayBuffer[]): Promise<MetricsRequests[K][1]> {
    const { channel, replies } = this.#worker!;
    channel.post({ do: op, ...input }, move);
    const reply = await replies.next();
    if (reply.done || !(reply.value as { ok: boolean }).ok) throw failed();
    return (reply.value as { value: MetricsRequests[K][1] }).value;
  }

  ask<K extends Exclude<keyof MetricsRequests, "open" | "sleep">>(op: K, input: MetricsRequests[K][0], move?: ArrayBuffer[]): Promise<MetricsRequests[K][1]> {
    const context = this.#context;
    return context.work.run({ keys: ["metrics-worker"], lane: "now" }, async () => {
      context.work.forget("sleep");
      try {
        if (!this.#worker) {
          const stop = new AbortController(), channel = context.use(workers).start("metrics", stop.signal);
          this.#worker = { channel, replies: channel.messages[Symbol.asyncIterator](), stop };
          const opened = await this.#send("open", { store: this.#store, ...this.#snapshot && { memory: this.#snapshot }, bulk: limits.bulk, keywords: limits.keywords });
          this.memory = opened.memory;
          this.fresh = opened.fresh;
          this.#snapshot = undefined;
        }
        return await this.#send(op, input, move);
      } catch {
        this.#stop();
        throw failed();
      } finally {
        if (this.#worker) context.work.after(60_000, "sleep", () => context.work.run({ keys: ["metrics-worker"] }, async () => {
          if (!this.#worker) return;
          try { this.#snapshot = await this.#send("sleep", {}); }
          finally { this.#stop(); }
        }));
      }
    });
  }
}
