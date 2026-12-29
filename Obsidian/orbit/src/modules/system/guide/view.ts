import { guideNote, type GuideHost } from "../../../contracts/system-guide.ts";
import { openGuide } from "../../../contracts/system-reader.ts";
import { settings, type Screen, type Stay } from "../../../kernel/index.ts";
import { ActionRow, Button, Disclosure, fill, h, list, mount, sentence, state, StateMark, type Words } from "../../../ui/index.ts";
import type { Doing } from "./commenting.ts";
import { FirstSteps, type Row } from "./first-steps.ts";

const words = {
  team: ["团队指南", "Team guide"],
  steps: ["上手步骤", "First steps"],
  some: ["上手步骤，已完成 {done}/{total}", "First steps, {done} of {total} done"],
  all: ["上手步骤，全部完成", "First steps, all done"],
  how: ["查看做法", "Read how"],
  done: ["已完成", "Done"],
  open: ["待完成", "To do"],
} satisfies Record<string, Words>;

export function teamGuide(stay: Stay, previous: string | undefined, hasNote: GuideHost["hasNote"], show: (path: string) => Promise<unknown>) {
  if (stay.workspace.kind !== "team") return;
  const choice = stay.explain(guideNote);
  const path = choice.from === "normal" && !stay.wrote(settings, "system", "values", guideNote.id) ? previous : choice.value;
  if (!path || !guideNote.type.check(path).ok || !hasNote(path)) return;
  return { label: words.team, icon: "book-open", onPress: async () => { await show(path); } };
}

export function showFirstSteps(screen: Screen, stay: Stay, ui: Doing["ui"], host: GuideHost) {
  mount(screen, stay, ({ life, ground }) => {
    const { rows } = new FirstSteps(stay, life, error => { ui.host.report(error); }), say = ([zh, en]: Words) => stay.say({ zh, en });
    const link = state<ReturnType<typeof teamGuide>>(undefined);
    if (stay.workspace.kind === "team") {
      let previous: string | undefined;
      const refresh = () => { link.value = teamGuide(stay, previous, host.hasNote, path => ui.notes.show(path)); };
      life.own(stay.settings([guideNote], refresh));
      void host.previousGuide(stay.me).then(path => {
        if (!life.ended && path) { previous = path; refresh(); }
      }, error => ui.host.report(error));
    }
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
      const all = rows.value, guide = link.value && h(Button, link.value);
      if (!all?.length) return guide ?? null;
      const done = all.filter(row => row.done).length;
      const steps = h(Disclosure, { label: words.steps, place: "system.first-steps", folds: [{
        id: "steps", says: done === all.length ? words.all : fill(words.some, { done, total: all.length }),
        waits: all.some(row => row.step.begins && !row.done), draw: table,
      }] });
      return guide ? [guide, steps] : steps;
    };
  });
}
