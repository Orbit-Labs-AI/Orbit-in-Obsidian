import { service, signal, type Service, type Signal } from "../../kernel/index.ts";
import type { Origin } from "../services/contract.ts";

export type { Origin };

export interface Pane {
  readonly state: { readonly doc: { toString(): string } };
  readonly composing: boolean;
  dispatch(spec: {
    readonly changes?: unknown;
    readonly effects?: unknown;
    readonly annotations?: unknown;
    readonly userEvent?: string;
  }): void;
}

export interface PageNow {
  readonly raw: string;
  readonly panes: readonly Pane[];
}

export interface PageWork<T> {
  readonly write: string | null;
  then(saved: boolean): T;
}

export interface Pages {
  turn<T>(
    path: string,
    origin: Origin,
    work: (now: PageNow) => PageWork<T>,
    signal: AbortSignal,
  ): Promise<T | null>;
  panes(path: string): readonly Pane[];
}

export interface PageChange {
  readonly path: string;
  readonly origin: Origin;
  readonly before: string | null;
  readonly after: string;
  readonly saved: boolean;
}

export const pages: Service<Pages> & { readonly only: readonly ["docmodel"] } = {
  ...service<Pages>("host.pages", {
    en: "Notes cannot be read or written here.",
    zh: "当前无法读写笔记。",
  }),
  only: ["docmodel"] as const,
};

export const pageChanged: Signal<PageChange> = signal<PageChange>("host.pageChanged");
