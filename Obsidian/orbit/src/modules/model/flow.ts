import type { WorkerStreamReply } from "../../contracts/door.ts";
import { STREAM_WINDOW_BYTES } from "../../shared/model/exchange.ts";

export class Flow {
  readonly stop = new AbortController();
  silent = false;
  whole = false;
  #unread = 0;
  #go: (() => void) | undefined;

  read(bytes: number): void {
    this.#unread = Math.max(0, this.#unread - bytes);
    this.#go?.();
  }

  async carry(exchangeId: string, out: AsyncIterable<Uint8Array>, reply: (message: WorkerStreamReply) => void, signal: AbortSignal): Promise<void> {
    const over = AbortSignal.any([signal]);
    over.onabort = () => this.#go?.();
    try {
      for await (const piece of out) for (let at = 0; at < piece.byteLength; at += STREAM_WINDOW_BYTES) {
        const bytes = piece.slice(at, at + STREAM_WINDOW_BYTES);
        while (this.#unread + bytes.byteLength > STREAM_WINDOW_BYTES && !signal.aborted) await new Promise<void>(go => { this.#go = go; });
        signal.throwIfAborted();
        this.#unread += bytes.byteLength;
        reply({ kind: "bytes", exchangeId, bytes });
      }
    } finally { over.onabort = null; }
    signal.throwIfAborted();
    this.whole = true;
    reply({ kind: "end", exchangeId });
  }
}
