export function range(values: number[]) {
  if (values.length < 3 || values.some(value => !Number.isFinite(value))) return null;
  const sorted = values.toSorted((a, b) => a - b), count = sorted.length;
  const median = (sorted[Math.floor((count - 1) / 2)]! + sorted[Math.floor(count / 2)]!) / 2;
  return { count, min: sorted[0]!, median, max: sorted[count - 1]! };
}

export class Quiet {
  #last: number | undefined;
  #since: number | undefined;

  observe({ at, busyMs, childMs }: { at: number; busyMs: number; childMs: number }) {
    const span = at - (this.#last ?? at);
    if (span <= 0 || span > 1000 || busyMs > span * 0.08 || childMs > span * 0.02) this.#since = at;
    this.#last = at;
    if (this.#since !== undefined && at - this.#since >= 3000) return this.#since;
    return undefined;
  }
}
