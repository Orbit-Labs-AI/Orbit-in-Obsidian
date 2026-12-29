export interface LoopPlan {
  readonly allowed: boolean;
  readonly newlyHeld: boolean;
}

export interface LoopChange {
  readonly current: unknown;
  readonly next: unknown;
  readonly remote?: boolean;
  readonly allowNewValue?: boolean;
}

export interface LoopCommit {
  readonly before: unknown;
  readonly value: unknown;
  readonly remote?: boolean;
}

interface Entry {
  since: number;
  tries: number;
  lastValue: unknown;
  held: boolean;
  heldValue: unknown;
}

function canonical(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const entries = Object.keys(value as Record<string, unknown>).sort()
    .filter(key => (value as Record<string, unknown>)[key] !== undefined)
    .map(key => JSON.stringify(key) + ":" + canonical((value as Record<string, unknown>)[key]));
  return "{" + entries.join(",") + "}";
}

export function sameValue(a: unknown, b: unknown): boolean {
  return a === b || (a !== undefined && b !== undefined && canonical(a) === canonical(b));
}

export class SettingLoop {
  readonly #limit: number;
  readonly #windowMs: number;
  readonly #entries = new Map<string, Entry>();

  constructor(limit = 3, windowMs = 3_600_000) {
    this.#limit = limit;
    this.#windowMs = windowMs;
  }

  isHeld(key: string): boolean {
    return this.#entries.get(key)?.held === true;
  }

  heldKeys(): readonly string[] {
    return [...this.#entries.entries()].filter(([, entry]) => entry.held).map(([key]) => key);
  }

  release(key: string): void {
    this.#entries.delete(key);
  }

  clear(): void {
    this.#entries.clear();
  }

  plan(key: string, change: LoopChange, now: number): LoopPlan {
    if (sameValue(change.current, change.next)) return { allowed: true, newlyHeld: false };
    let entry = this.#entries.get(key);
    if (entry?.held) {
      if (change.allowNewValue && !sameValue(change.next, entry.heldValue)) {
        this.#entries.delete(key);
        return { allowed: true, newlyHeld: false };
      }
      return { allowed: false, newlyHeld: false };
    }
    if (entry && now - entry.since >= this.#windowMs) {
      this.#entries.delete(key);
      entry = undefined;
    }
    if (entry && entry.tries >= this.#limit && (sameValue(entry.lastValue, change.next) || change.remote === true)) {
      entry.held = true;
      entry.heldValue = change.next;
      return { allowed: false, newlyHeld: true };
    }
    return { allowed: true, newlyHeld: false };
  }

  commit(key: string, change: LoopCommit, now: number): void {
    if (sameValue(change.before, change.value)) return;
    let entry = this.#entries.get(key);
    if (entry?.held) return;
    if (entry && now - entry.since >= this.#windowMs) {
      this.#entries.delete(key);
      entry = undefined;
    }
    if (!entry) {
      this.#entries.set(key, { since: now, tries: 1, lastValue: change.value, held: false, heldValue: undefined });
      return;
    }
    if (sameValue(entry.lastValue, change.value) || change.remote === true) {
      entry.tries += 1;
      entry.lastValue = change.value;
      return;
    }
    this.#entries.set(key, { since: now, tries: 1, lastValue: change.value, held: false, heldValue: undefined });
  }
}
