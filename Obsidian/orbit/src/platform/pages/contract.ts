import { pages, type Origin, type PageNow, type Pages, type Pane } from "../../kernel/index.ts";

export { pages };
export type { Origin, PageNow, Pages, Pane };

export interface PageWork<T> {
  readonly write: string | null;
  then(saved: boolean): T;
}
