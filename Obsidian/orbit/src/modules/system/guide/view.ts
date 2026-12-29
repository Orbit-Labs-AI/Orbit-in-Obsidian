import { guideProgress, type GuideHost } from "../../../contracts/system-guide.ts";
import { openGuide } from "../../../contracts/system-reader.ts";
import type { Name, Screen, Stay } from "../../../kernel/index.ts";
import { derived, Disclosure, fill, h, list, mount, state, StateMark, type Screens, type Words } from "../../../ui/index.ts";
import { steps, type Step } from "./steps.ts";
import { stops } from "./stops.ts";

const words = {
  steps: ["上手步骤", "First steps"],
  some: ["上手步骤，已完成 {done}/{total}", "First steps, {done} of {total} done"],
  all: ["上手步骤，全部完成", "First steps, all done"],
  how: ["查看做法", "Read how"],
  goOn: ["继续熟悉界面", "Go on looking around"],
  seen: ["已看过 {seen}/{total} 处，从上次停下的地方继续。", "{seen} of {total} places seen. It goes on where you stopped."],
} satisfies Record<string, Words>;
const pair = ({ zh, en }: Name): Words => [zh, en];

interface Row { readonly step: Step; readonly done: boolean; readonly name: string; readonly says: Words }

export function showFirstSteps(screen: Screen, stay: Stay, ui: Pick<Screens, "host" | "note" | "notes">, host: Pick<GuideHost, "lastNote">) {
  mount(screen, stay, ({ life }) => {
    const rights = state(0), seen = state<ReadonlySet<string>>(new Set()), facts = state<ReadonlyMap<string, boolean>>(new Map());
    const say = ([zh, en]: Words) => stay.say({ zh, en });
    life.own(stay.rights(() => { rights.value += 1; }));
    life.own(stay.live(guideProgress, {}, rows => { seen.value = new Set(rows[0]?.seen); }));
    const possible = derived(() => {
      rights.value;
      return steps.filter(({ team, needs }) => (!team || stay.workspace.kind === "team") && needs.every(operation => stay.may(operation).yes));
    });
    const tour = derived(() => {
      rights.value;
      const open = stops.filter(({ by }) => stay.may(by).yes);
      return { seen: open.filter(({ id }) => seen.value.has(id)).length, total: open.length };
    });
    const asked = new Map<string, () => void>();
    life.own(() => { for (const stop of asked.values()) stop(); });
    life.effect(() => {
      const wanted = new Set(possible.value);
      for (const step of steps) {
        const { id, done } = step, stop = asked.get(id);
        if (wanted.has(step) && done && !stop) asked.set(id, done(stay, yes => { facts.value = new Map(facts.peek()).set(id, yes); }));
        else if (!wanted.has(step) && stop) { stop(); asked.delete(id); }
      }
    });
    const rows = derived((): readonly Row[] | null => {
      const all: Row[] = [];
      for (const step of possible.value) {
        const around = step.id === "tour" ? tour.value : null;
        if (around && !around.total) continue;
        const done = around ? around.seen === around.total : step.done ? facts.value.get(step.id) : seen.value.has(step.id);
        if (done === undefined) return null;
        const begun = around && around.seen > 0 && !done;
        all.push({ step, done, name: say(begun ? words.goOn : pair(step.name)), says: begun ? fill(words.seen, around) : pair(step.says) });
      }
      return all;
    });
    const act = ({ step }: Row) => step.act({ stay, ui, host });
    return () => {
      const shown = rows.value;
      if (!shown?.length) return null;
      const done = shown.filter(row => row.done).length;
      return h(Disclosure, {
        label: words.steps, place: "system.first-steps",
        folds: [{
          id: "steps", says: done === shown.length ? words.all : fill(words.some, { done, total: shown.length }),
          waits: shown.some(row => row.step.begins && !row.done),
          draw: () => list<Row>({
            label: words.steps, place: "system.first-steps", rows: rows.value ?? [], facts: [], empty: null,
            id: row => row.step.id, name: row => row.name, more: row => row.done ? null : row.says,
            sign: row => h(StateMark, { state: row.done ? "done" : "todo", words: "hidden" }),
            onOpen: act,
            actions: ({ step: { page } }) => page ? [{ id: "how", icon: "book-open", label: words.how, onPress: () => stay.call(openGuide, page) }] : [],
          }),
        }],
      });
    };
  });
}
