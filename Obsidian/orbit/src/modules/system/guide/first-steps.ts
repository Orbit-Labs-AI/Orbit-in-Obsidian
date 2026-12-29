import { guideProgress } from "../../../contracts/system-guide.ts";
import type { Name, Stay, Stop as End } from "../../../kernel/index.ts";
import { derived, fill, state, type Life, type Live, type Words } from "../../../ui/index.ts";
import { steps, type Step } from "./steps.ts";
import { stops } from "./stops.ts";

const words = {
  goOn: ["继续熟悉界面", "Go on looking around"],
  tour: ["继续导览", "Go on with the tour"],
  seen: ["已看过 {seen}/{total} 处，从上次停下的地方继续。", "{seen} of {total} places seen. It goes on where you stopped."],
} satisfies Record<string, Words>;
const pair = ({ zh, en }: Name): Words => [zh, en];

export interface Row { readonly step: Step; readonly done: boolean; readonly name: Words; readonly says: Words; readonly does: Words }

/** What somebody can do first in this workspace, and what of it is done. It follows the records, so nothing has to be ticked off. */
export class FirstSteps {
  /** Null until every fact is known, so that no step flickers. */
  readonly rows: Live<readonly Row[] | null>;
  readonly #stay: Stay;
  readonly #rights = state(0);
  readonly #seen = state<ReadonlySet<string>>(new Set());
  /** Null where it could not be read: that step is left out, and the others stay. */
  readonly #facts = state<ReadonlyMap<string, boolean | null>>(new Map());

  constructor(stay: Stay, life: Life, report: (error: unknown) => void) {
    this.#stay = stay;
    life.own(stay.rights(() => { this.#rights.value += 1; }));
    life.own(stay.live(guideProgress, {}, rows => { this.#seen.value = new Set(rows[0]?.seen); }));
    const possible = derived(() => {
      this.#rights.value;
      return steps.filter(({ team, needs }) => (!team || stay.workspace.kind === "team") && needs.every(operation => stay.may(operation).yes));
    });
    this.#follow(possible, life, report);
    this.rows = derived(() => {
      const rows: Row[] = [];
      for (const step of possible.value) {
        const row = step.id === "tour" ? this.#tour(step) : this.#row(step);
        if (row === undefined) return null;
        if (row) rows.push(row);
      }
      return rows;
    });
  }

  #follow(possible: Live<readonly Step[]>, life: Life, report: (error: unknown) => void) {
    const asked = new Map<Step, End>(), tell = (id: string, done: boolean | null) => { this.#facts.value = new Map(this.#facts.peek()).set(id, done); };
    life.own(() => { for (const end of asked.values()) end(); });
    life.effect(() => {
      const wanted = new Set(possible.value);
      for (const [step, end] of asked) if (!wanted.has(step)) { end(); asked.delete(step); }
      for (const step of wanted) if (step.done && !asked.has(step)) asked.set(step, step.done(this.#stay, done => { tell(step.id, done); }, why => { tell(step.id, null); report(why); }));
    });
  }

  #row(step: Step): Row | null | undefined {
    const done = step.done ? this.#facts.value.get(step.id) : this.#seen.value.has(step.id);
    return done === undefined || done === null ? done : { step, done, name: pair(step.name), says: pair(step.says), does: pair(step.does) };
  }

  #tour(step: Step): Row | null {
    this.#rights.value;
    const here = stops.filter(({ by }) => this.#stay.may(by).yes), total = here.length;
    if (!total) return null;
    const seen = here.filter(({ id }) => this.#seen.value.has(id)).length;
    return seen && seen < total ? { step, done: false, name: words.goOn, says: fill(words.seen, { seen, total }), does: words.tour } : { ...this.#row(step)!, done: seen === total };
  }
}
