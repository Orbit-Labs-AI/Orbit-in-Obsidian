import type { Option, State, Words } from "../../../ui/index.ts";

/** What stands above each view of the page. */
export interface Head { readonly title: Words; readonly views?: { readonly label: Words; readonly value: State<string>; readonly options: readonly Option[] } }
