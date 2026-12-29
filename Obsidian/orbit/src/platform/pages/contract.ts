import type { Origin, PageNow, Pages, Pane } from "../../kernel/index.ts";

export { pageChanged, pages, type PageChange } from "../../kernel/index.ts";
export type { Origin, PageNow, Pages, Pane };

export interface PageWork<T> {
  readonly write: string | null;
  then(saved: boolean): T;
}
