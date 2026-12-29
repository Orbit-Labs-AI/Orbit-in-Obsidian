import { Refusal } from "../kernel/index.ts";
import type { StandIn, StandIns, StandWhere, TextLink } from "./host.ts";
import type { End } from "./life.ts";

const pendingDraws = Symbol("orbit.pending-draws");
type CleaningTarget = HTMLElement & { [pendingDraws]?: Array<() => void> | null };

export function beforeCleaning(container: CleaningTarget, strict: boolean): () => void {
  const pending: Array<() => void> = [];
  container[pendingDraws] = strict ? null : pending;
  return () => {
    delete container[pendingDraws];
    for (const draw of pending) draw();
  };
}

export function afterCleaning(section: HTMLElement, draw: () => void): boolean {
  for (let node: CleaningTarget | null = section; node; node = node.parentElement) {
    const queue = node[pendingDraws];
    if (queue === undefined) continue;
    queue?.push(draw);
    return true;
  }
  return false;
}

const unsupportedWords = () => new Refusal("unsupported", { zh: "行内替换尚未支持。", en: "Inline stand-ins are not supported yet." });

export class StandInRegistry {
  readonly #providers: StandIns[] = [];
  readonly #listeners = new Set<() => void>();
  readonly #report: (error: unknown) => void;
  #version = 0;

  constructor(report: (error: unknown) => void = () => {}) {
    this.#report = report;
  }

  get version(): number {
    return this.#version;
  }

  get hasAny(): boolean {
    return this.#providers.length > 0;
  }

  register(given: StandIns): { again(): void; readonly end: End } {
    if (given.where !== "line") throw unsupportedWords();
    this.#providers.push(given);
    this.#notify();
    let active = true;
    return {
      again: () => {
        if (!active) return;
        this.#notify();
      },
      end: () => {
        if (!active) return;
        active = false;
        const at = this.#providers.indexOf(given);
        if (at >= 0) this.#providers.splice(at, 1);
        this.#notify();
      },
    };
  }

  resolve(link: TextLink, at: { readonly path: string; readonly in: StandWhere }): StandIn | null {
    for (const provider of [...this.#providers]) {
      try {
        const found = provider.of(link, at);
        if (found) return found;
      } catch (error) {
        this.#report(error);
      }
    }
    return null;
  }

  watch(listener: () => void): End {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #notify() {
    this.#version += 1;
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch (error) {
        this.#report(error);
      }
    }
  }
}
