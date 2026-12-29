import { openNew } from "../../../contracts/comment.ts";
import type { GuideHost } from "../../../contracts/system-guide.ts";
import { openGuide } from "../../../contracts/system-reader.ts";
import type { Stay } from "../../../kernel/index.ts";
import type { Screens } from "../../../ui/index.ts";

export interface Doing {
  readonly stay: Stay;
  readonly ui: Pick<Screens, "host" | "note" | "notes">;
  readonly host: Pick<GuideHost, "lastNote">;
}

export const howToComment = { page: "comment", section: "write-a-comment" };

/** Obsidian tells of the note in front a moment after it was opened. */
async function inFront({ host, note }: Doing["ui"], path: string) {
  const life = host.life.child(), { promise, resolve } = Promise.withResolvers<void>();
  life.effect(() => { if (note.value?.path === path) resolve(); });
  life.after(1_000, resolve);
  try { await promise; } finally { life.end(); }
}

/** Opens the box for a comment on the note that was open last. Where there is no note yet, the guide says how it is done. */
export async function commentOnNote({ stay, ui, host }: Doing): Promise<unknown> {
  const path = ui.note.peek()?.path ?? host.lastNote();
  if (!path) return stay.call(openGuide, howToComment);
  await ui.notes.show(path);
  await inFront(ui, path);
  return stay.call(openNew, {});
}
