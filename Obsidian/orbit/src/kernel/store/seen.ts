import { splitId, type ActId } from "./act.ts";

export class Seen {
  readonly #runs = new Map<string, number[]>();

  has(id: ActId): boolean {
    const [writer, number] = splitId(id);
    return this.covers(writer, number, number);
  }

  covers(writer: string, from: number, to: number): boolean {
    const runs = this.#runs.get(writer);
    if (!runs) return false;
    for (let i = runs.length - 2; i >= 0; i -= 2) if (runs[i]! <= from) return runs[i + 1]! >= to;
    return false;
  }

  add(writer: string, from: number, to = from): void {
    const runs = this.#runs.get(writer);
    if (!runs) return void this.#runs.set(writer, [from, to]);
    if (runs.at(-1) === from - 1) return void (runs[runs.length - 1] = to);
    const kept: number[] = [];
    for (let i = 0; i < runs.length; i += 2) {
      const a = runs[i]!, b = runs[i + 1]!;
      if (b < from - 1 || a > to + 1) kept.push(a, b);
      else { from = Math.min(from, a); to = Math.max(to, b); }
    }
    let at = 0;
    while (at < kept.length && kept[at]! < from) at += 2;
    kept.splice(at, 0, from, to);
    this.#runs.set(writer, kept);
  }

  *runs(): Iterable<[writer: string, from: number, to: number]> {
    for (const [writer, runs] of this.#runs) for (let i = 0; i < runs.length; i += 2) yield [writer, runs[i]!, runs[i + 1]!];
  }

  within(other: Seen): boolean {
    for (const [writer, from, to] of this.runs()) if (!other.covers(writer, from, to)) return false;
    return true;
  }

  gaps(): string[] {
    const gaps: string[] = [];
    for (const [writer, runs] of this.#runs) {
      let next = 1;
      for (let i = 0; i < runs.length; i += 2) {
        if (runs[i]! > next) gaps.push(`${writer}:${next}-${runs[i]! - 1}`);
        next = runs[i + 1]! + 1;
      }
    }
    return gaps;
  }

  toString(): string {
    return [...this.#runs].map(([writer, runs]) => {
      const parts: string[] = [];
      for (let i = 0; i < runs.length; i += 2) parts.push(`${runs[i]}-${runs[i + 1]}`);
      return `${writer}:${parts.join(",")}`;
    }).join(";");
  }

  static from(text: string): Seen {
    const seen = new Seen();
    for (const entry of text ? text.split(";") : []) {
      const [writer, runs] = entry.split(":") as [string, string];
      seen.#runs.set(writer, runs.split(/[-,]/).map(Number));
    }
    return seen;
  }
}
