import type { StateEffect } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export type EditorReport = (where: string, error: unknown) => void;

export class EditorCalls {
  readonly #seen = new Set<string>();
  readonly #report: EditorReport;

  constructor(report: EditorReport = (where, error) => globalThis.reportError(new Error(where, { cause: error }))) {
    this.#report = report;
  }

  fault(owner: string, method: string, error: unknown): void {
    const where = owner + "." + method;
    if (this.#seen.has(where)) return;
    this.#seen.add(where);
    this.#report(where, error);
  }

  run<T>(owner: string, method: string, call: () => T): T | undefined {
    try {
      const result = call();
      if (result instanceof Promise) void result.catch(error => this.fault(owner, method, error));
      return result;
    } catch (error) {
      this.fault(owner, method, error);
      return undefined;
    }
  }
}

export class NoteEffects {
  readonly #view: EditorView;
  #pending: { owner: string | undefined; effect: StateEffect<unknown> }[] = [];

  constructor(view: EditorView) {
    this.#view = view;
  }

  send(effect: StateEffect<unknown>, owner?: string): void {
    if (!this.#pending.length && (this.#view as unknown as { updateState?: number }).updateState === 0) {
      this.#view.dispatch({ effects: effect });
      return;
    }
    this.#pending.push({ owner, effect });
    if (this.#pending.length === 1) queueMicrotask(() => {
      if (this.#pending.length) this.#view.dispatch({ effects: this.#pending.splice(0).map(item => item.effect) });
    });
  }

  drop(owner?: string): void {
    this.#pending = owner === undefined ? [] : this.#pending.filter(item => item.owner !== owner);
  }
}
