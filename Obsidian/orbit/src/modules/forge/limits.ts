import type { NetAnswer } from "../../contracts/services.ts";

export const lifetime = 60_000;
type Bucket = "core" | "search" | "graphql";

export class Limits {
  readonly #now: () => number;
  #until = 0;
  readonly #reserve = new Map<Bucket, number>();

  constructor(now: () => number) { this.#now = now; }
  wait(bucket?: Bucket) {
    const until = Math.max(this.#until, bucket ? this.#reserve.get(bucket) ?? 0 : 0);
    return until > this.#now() ? { until } : {};
  }

  block(until = 0) {
    const now = Math.ceil(this.#now());
    this.#until = Math.max(this.#until, until > now ? until : now + lifetime);
  }

  heard({ status, headers }: NetAnswer, bucket: Bucket) {
    const now = Math.ceil(this.#now());
    const left = Number(headers["x-ratelimit-remaining"]), retry = headers["retry-after"];
    const until = retry && /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry ?? "");
    const reset = Number(headers["x-ratelimit-reset"]) * 1000;
    const limited = status === 429 || (status === 403 && (left === 0 || !!retry));
    if (left === 0 || limited || retry) {
      this.block(Math.max(left === 0 && Number.isSafeInteger(reset) ? reset : 0, Number.isSafeInteger(until) ? until : 0));
    }
    if (left <= (bucket === "search" ? 5 : 300)) {
      const at = Number.isSafeInteger(reset) && reset > now ? reset : now + lifetime;
      this.#reserve.set(bucket, Math.max(this.#reserve.get(bucket) ?? 0, at));
    }
    return limited;
  }
}
