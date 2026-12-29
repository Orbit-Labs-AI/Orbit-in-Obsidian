import { pages, signal, type Origin, type PageNow, type Pages, type Pane, type Signal } from "../../kernel/index.ts";

export { pages };
export type { Origin, PageNow, Pages, Pane };

export interface PageWork<T> {
  readonly write: string | null;
  then(saved: boolean): T;
}

export interface PageChange {
  readonly path: string;
  readonly origin: Origin;
  readonly before: string | null;
  readonly after: string;
  readonly saved: boolean;
}

export const pageChanged: Signal<PageChange> = signal<PageChange>("host.pageChanged");
