import type { Answer, searchStatus } from "../../contracts/search.ts";
import type { Of } from "../../kernel/index.ts";
import type { FromIndex } from "../../shared/search/types.ts";

type Status = Of<typeof searchStatus.output>;
type Holds = Extract<FromIndex, { is: "holds" }>;

export const unavailable = (): Answer => ({
  found: [], all: { found: 0, matches: 0 }, looked: { notes: 0, of: 0 },
  next: null, complete: false, left: [{ why: "off", what: null, count: null }],
});

export class IndexStatus {
  readonly room: number;
  readonly unread = new Set<string>();
  #report: Holds | undefined;

  constructor(mobile: boolean) { this.room = mobile ? 6_000_000 : 40_000_000; }

  clear() {
    this.#report = undefined;
    this.unread.clear();
  }

  update(report: Holds) {
    const previous = this.#report;
    this.#report = report;
    return !previous || report.notes.read !== previous.notes.read || report.notes.all !== previous.notes.all;
  }

  show(available: boolean, active: boolean, busy: boolean): Status {
    const left: Status["left"][number][] = [];
    if (!available) left.push(...unavailable().left);
    else if (this.unread.size) left.push({ why: "unread", what: null, count: this.unread.size });
    return {
      state: !available ? "failed" : !active ? "resting" : busy || this.#report?.readingAhead ? "reading" : "ready",
      notes: this.#report?.notes ?? { read: 0, all: 0 }, characters: this.#report?.characters ?? 0, room: this.room, left,
    };
  }
}
