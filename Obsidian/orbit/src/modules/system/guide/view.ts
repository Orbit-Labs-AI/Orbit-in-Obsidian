import type { GuideHost } from "../../../contracts/system-guide.ts";
import { openGuide } from "../../../contracts/system-reader.ts";
import type { Screen, Stay } from "../../../kernel/index.ts";
import { Disclosure, fill, h, list, mount, StateMark, type Screens, type Words } from "../../../ui/index.ts";
import { FirstSteps, type Row } from "./first-steps.ts";

const words = {
  steps: ["上手步骤", "First steps"],
  some: ["上手步骤，已完成 {done}/{total}", "First steps, {done} of {total} done"],
  all: ["上手步骤，全部完成", "First steps, all done"],
  how: ["查看做法", "Read how"],
  done: ["已完成", "Done"],
  open: ["待完成", "To do"],
} satisfies Record<string, Words>;

export function showFirstSteps(screen: Screen, stay: Stay, ui: Pick<Screens, "host" | "note" | "notes">, host: Pick<GuideHost, "lastNote">) {
  mount(screen, stay, ({ life }) => {
    const { rows } = new FirstSteps(stay, life), say = ([zh, en]: Words) => stay.say({ zh, en });
    const table = () => {
      const all = rows.value ?? [], next = all.find(row => !row.done);
      return list<Row>({
        label: words.steps, place: "system.first-steps", rows: all, facts: [], empty: null,
        id: row => row.step.id, name: row => say(row.name), more: row => row.done ? null : row.says,
        sign: row => h(StateMark, { state: row.done ? "done" : "todo", label: row.done ? words.done : words.open, words: "hidden" }),
        onOpen: row => row.step.act({ stay, ui, host }),
        actions: ({ step: { id, page } }) => page && id === next?.step.id ? [{ id: "how", icon: "book-open", label: words.how, onPress: () => stay.call(openGuide, page) }] : [],
      });
    };
    return () => {
      const all = rows.value;
      if (!all?.length) return null;
      const done = all.filter(row => row.done).length;
      return h(Disclosure, { label: words.steps, place: "system.first-steps", folds: [{
        id: "steps", says: done === all.length ? words.all : fill(words.some, { done, total: all.length }),
        waits: all.some(row => row.step.begins && !row.done), draw: table,
      }] });
    };
  });
}
