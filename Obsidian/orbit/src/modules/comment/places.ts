import type { Wanted } from "../../contracts/comment.ts";

/** A place where threads are read and written. */
export interface CommentPlace {
  /** True once it is shown here; false where this place can't be seen now. */
  show(wanted: Wanted): boolean | Promise<boolean>;
}

/** The first place that can show it does. The dialog stands last and always can. */
export async function showIn(places: readonly CommentPlace[], wanted: Wanted): Promise<void> {
  for (const place of places) if (await place.show(wanted)) return;
}
