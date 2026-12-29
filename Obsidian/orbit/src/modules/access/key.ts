import type { Place } from "../../contracts/access.ts";
import { digest } from "../../kernel/index.ts";
import { folderKey } from "../../shared/home.ts";

/** The same on every device, so two that set something at once make one record. `nth` is the next free one, where a folder has left its path and another gets a rule there. */
export const placeKey = (of: { readonly folder: string } | { readonly note: string }, nth = 0): Place["place"] =>
  `place:${digest(("note" in of ? of.note : folderKey(of.folder)) + (nth ? `\0${nth}` : ""))}`;
