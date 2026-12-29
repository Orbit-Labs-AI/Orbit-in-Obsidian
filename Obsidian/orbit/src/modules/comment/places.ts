import type { WindowInput } from "./discussion.ts";

/** A place where threads are read and written. */
export interface CommentPlace {
  /** True once it is shown here; false where this place can't be seen now. */
  show(wanted: WindowInput): boolean | Promise<boolean>;
}

/** The first place that can show it does. The dialog stands last and always can. */
export async function showIn(places: readonly CommentPlace[], wanted: WindowInput): Promise<void> {
  for (const place of places) if (await place.show(wanted)) return;
}

export interface Places {
  /** A place is drawn and can be asked from now on, before those that were there already; one that is only the second choice, after them. */
  enter(place: CommentPlace, second?: boolean): () => void;
  show(wanted: WindowInput): Promise<void>;
}

export function placesBefore(last: CommentPlace): Places {
  const drawn: CommentPlace[] = [];
  return {
    enter(place, second = false) {
      if (second) drawn.push(place); else drawn.unshift(place);
      return () => { const at = drawn.indexOf(place); if (at >= 0) drawn.splice(at, 1); };
    },
    show: wanted => showIn([...drawn, last], wanted),
  };
}
