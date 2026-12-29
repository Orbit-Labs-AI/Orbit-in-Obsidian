/** Where the rows of a long list lie. Heights are guessed until a row was drawn and measured. */
export class Heights<K> {
  #keys: readonly K[] = [];
  #known = new Map<K, number>();
  #tops = new Float64Array(1);
  #guess: number;

  constructor(guess: number) {
    this.#guess = guess;
  }

  get count() { return this.#keys.length; }
  get total() { return this.#tops[this.#keys.length] ?? 0; }

  top(index: number) { return this.#tops[Math.max(0, Math.min(index, this.#keys.length))] ?? 0; }

  /** The index of the row that lies at this height. */
  at(y: number) {
    let low = 0, high = this.#keys.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.top(middle) <= y) low = middle; else high = middle - 1;
    }
    return Math.max(0, low);
  }

  setKeys(keys: readonly K[]) {
    this.#keys = keys;
    if (this.#known.size > 2 * keys.length + 1000) {
      const kept = new Set(keys);
      for (const key of this.#known.keys()) if (!kept.has(key)) this.#known.delete(key);
    }
    this.#lay();
  }

  knows(key: K) { return this.#known.has(key); }

  /** Takes measured heights and tells how far everything from this row on has moved. */
  measure(sizes: Iterable<readonly [K, number]>, anchor: number) {
    const before = this.top(anchor);
    let changed = false;
    for (const [key, height] of sizes) {
      if (height <= 0 || this.#known.get(key) === height) continue;
      this.#known.set(key, height);
      changed = true;
    }
    if (changed) this.#lay();
    return { changed, moved: this.top(anchor) - before };
  }

  #lay() {
    const tops = this.#tops.length === this.#keys.length + 1 ? this.#tops : new Float64Array(this.#keys.length + 1);
    let y = 0;
    this.#keys.forEach((key, index) => { tops[index] = y; y += this.#known.get(key) ?? this.#guess; });
    tops[this.#keys.length] = y;
    this.#tops = tops;
  }
}

/** The rows to draw for a view of this height at this place, with some more on both sides. */
export function seen(heights: Heights<unknown>, top: number, height: number, more: number): readonly [from: number, to: number] {
  if (heights.count === 0) return [0, 0];
  const from = heights.at(Math.max(0, top)), last = heights.at(Math.max(0, top + height));
  return [Math.max(0, from - more), Math.min(heights.count, last + 1 + more)];
}
