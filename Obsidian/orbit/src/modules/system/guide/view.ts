import { openGuide } from "../../../contracts/system-reader.ts";
import type { Screen, Stay } from "../../../kernel/index.ts";
import { ActionRow, Button, Disclosure, fill, h, list, mount, sentence, StateMark, type Words } from "../../../ui/index.ts";
import type { Doing } from "./commenting.ts";
import { FirstSteps, type Row } from "./first-steps.ts";

const words = {
  steps: ["上手步骤", "First steps"],
  some: ["上手步骤，已完成 {done}/{total}", "First steps, {done} of {total} done"],
  all: ["上手步骤，全部完成", "First steps, all done"],
  how: ["查看做法", "Read how"],
  done: ["已完成", "Done"],
  open: ["待完成", "To do"],
} satisfies Record<string, Words>;

export function showFirstSteps(screen: Screen, stay: Stay, ui: Doing["ui"], host: Doing["host"]) {
  mount(screen, stay, ({ life, ground }) => {
    const { rows } = new FirstSteps(stay, life, error => { ui.host.report(error); }), say = ([zh, en]: Words) => stay.say({ zh, en });
    const act = ({ step }: Row, at = screen.el.querySelector(`[data-id="${step.id}"]`) ?? screen.el) =>
      step.act({ stay, ui, host, from: { at, ground, life }, pressed: event => ({ press: screen.pressed(event) }) });
    /** Only the next step explains itself and has a button; the others are a name until it is their turn. */
    const next = (row: Row) => {
      const { step: { how }, says, does } = row, link = how === undefined ? null : ui.host.guide?.find([how]);
      return [
        sentence(says, {}, "side"),
        h(ActionRow, { label: row.name }, h(Button, { label: does, tone: "main", onPress: ({ at }) => act(row, at) }),
          link && h(Button, { label: words.how, icon: "book-open", onPress: () => stay.call(openGuide, link) })),
      ];
    };
    const table = () => {
      const all = rows.value ?? [], first = all.find(row => !row.done);
      return list<Row>({
        label: words.steps, place: "system.first-steps", rows: all, facts: [], empty: null,
        id: row => row.step.id, name: row => say(row.name), more: row => row === first ? next(row) : null,
        sign: row => h(StateMark, { state: row.done ? "done" : "todo", label: row.done ? words.done : words.open, words: "hidden" }),
        onOpen: row => act(row),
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
