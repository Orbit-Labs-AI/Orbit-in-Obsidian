import { pages, type Origin, type PageNow, type Pages, type Pane } from "../../kernel/index.ts";
import { pageChanged, type PageChange } from "../../contracts/services.ts";

export { pageChanged, pages };
export type { Origin, PageChange, PageNow, Pages, Pane };

export interface PageWork<T> {
  readonly write: string | null;
  then(saved: boolean): T;
}
