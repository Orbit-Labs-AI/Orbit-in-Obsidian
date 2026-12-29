import type { ChangeDesc, StateEffect } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import { standalone, type FieldLocale } from "./words.ts";

export type EditorReport = (where: string, error: unknown, owner: string) => void;

export class EditorCalls {
  readonly #seen = new Set<string>();
  readonly #report: EditorReport | undefined;

  readonly language: FieldLocale;

  constructor(report?: EditorReport, language = standalone) {
    this.language = language;
    this.#report = report;
  }

  fault(owner: string, method: string, error: unknown): void {
    const where = owner + "." + method;
    if (this.#seen.has(where)) return;
    this.#seen.add(where);
    this.#report?.(where, error, owner);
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
    if (this.#pending.length === 1) void Promise.resolve().then(() => {
      if (this.#pending.length) this.#view.dispatch({ effects: this.#pending.splice(0).map(item => item.effect) });
    });
  }

  map(changes: ChangeDesc): void {
    if (!this.#pending.length) return;
    this.#pending = this.#pending.flatMap(({ owner, effect }) => {
      const mapped = effect.map(changes);
      return mapped ? [{ owner, effect: mapped }] : [];
    });
  }

  drop(owner?: string): void {
    this.#pending = owner === undefined ? [] : this.#pending.filter(item => item.owner !== owner);
  }
}
