import { createElement } from "preact";
import type { MapGoal } from "../../../shared/graph/map.ts";
import type { DependencyGraphProps } from "../../causes.ts";
import { component, state, type Live, type Ui } from "../../component.ts";
import type { Row } from "../../entries.ts";
import { Icon } from "../../icon.ts";
import { minute } from "../../minute.ts";
import { byKeys, pressing, type Opens } from "../../press.ts";
import { s } from "../../schema.ts";
import { asWritten, counted, fill, type Words } from "../../words.ts";
import { PickerList, type PickerOption } from "../picker/picker.ts";
import { popover } from "../popover/popover.ts";
import { due as whenDue } from "../time/said.ts";
import { Time } from "../time/time.ts";

const SEARCH_ABOVE = 8;
const WORDS = {
  back: ["回到", "Back to"], goals: ["换一个终点", "Another goal"], loose: ["{count} 项没有关联的任务", "{count} tasks without relations"], looseOne: ["1 项没有关联的任务", "1 task without relations"],
  ready: ["能开始 {count}", "Ready {count}"], decideFirst: ["先决定“{name}”", "Decide “{name}” first"], decisionFirst: ["先要作出决定", "Begins with a decision"],
  contradict: ["日期矛盾 {count}", "Date conflicts {count}"], some: ["日期有矛盾", "dates contradict each other"],
} as const satisfies Record<string, Words>;

type Here = { readonly at: Ui<{}, {}>["at"]; readonly say: (words: Words) => string };
export const leads = ({ at, say }: Here, to: string, words: Words, press: () => unknown, { before, expanded, tone }: { readonly before?: Words; readonly expanded?: boolean; readonly tone?: "warn" } = {}) =>
  createElement("span", { ...at("leads", { tone }), key: to, role: "button", tabIndex: 0, "data-leads": to, "aria-expanded": expanded, onClick: press, onKeyDown: byKeys(press) },
    before && [createElement(Icon, { key: "sign", name: "chevron-left" }), createElement("span", { class: "orbit", key: "before", "data-unseen": "" }, say(before), " ")], say(words), !before && createElement(Icon, { name: "chevron-right" }));

export interface Wrongs { readonly narrow: Live<boolean>; readonly many: Live<number>; next(): void }

export function goalsSlip({ host, life, at, say }: Pick<Ui<{}, {}>, "host" | "life" | "at" | "say">, of: Live<Pick<DependencyGraphProps<Row>, "goals" | "loose" | "map" | "onGoal">>, nameOf: (id: string) => string, wrongs: Wrongs): Opens {
  const query = state(""), now = minute(host, life);
  const slip = popover({ title: WORDS.goals, head: "heard", draw: close => {
    const { goals, loose, map, onGoal } = of.value, here = map?.goal.task ?? "", options = goals.map(({ task, due, steps, late }): PickerOption => {
      const about = [due === null ? null : whenDue(due, now.value, false).text, counted(steps, "步", "step", "steps"), late ? WORDS.some : null].filter(words => words !== null);
      return { id: task, label: asWritten(nameOf(task)), note: [about.map(words => words[0]).join("，"), about.map(words => words[1]).join(", ")] };
    });
    return createElement("div", at("goals"),
      createElement(PickerList, { spec: { label: WORDS.goals, options, kind: "tasks", workspace: "team", wakeableOnly: false, multiple: false, selectedIds: () => [here], query, showSearch: goals.length > SEARCH_ABOVE, inline: false, onSelect: ({ id }) => { if (id !== here) onGoal(id); }, onClose: close } }),
      wrongs.narrow.value && wrongs.many.value > 0 && leads({ at, say }, "wrong", fill(WORDS.contradict, { count: wrongs.many.value }), () => { close(); wrongs.next(); }, { tone: "warn" }),
      loose && loose.count > 0 && leads({ at, say }, "loose", loose.count === 1 ? WORDS.looseOne : fill(WORDS.loose, { count: loose.count }), () => { close(); loose.onOpen(); }));
  } });
  return Object.assign((from: Parameters<Opens>[0]) => { query.value = ""; return slip(from); }, { opens: "dialog" } as const);
}

export interface Heading { readonly at: Here["at"]; readonly goals: Opens; back(): void; now(): void; ask(): void; wrong(): void; faults(): void; ended(): void }

export const Head = component({
  id: "dependency-graph-head", name: ["依赖图的标题", "Title of the dependency graph"], role: "none", keys: [], words: {}, states: {},
  purpose: ["左边是终点与日期，右边同排列出能开始数、日期矛盾数、步数或先要作出的决定。", "Goal and date on the left; ready count, date conflicts, step count or blocking decision link on the right."],
  props: {
    goal: s.own<MapGoal>(), name: s.text(), label: s.text(), back: s.optional(s.text()), ask: s.optional(s.text()),
    others: s.flag(), marked: s.flag(), wrong: s.number(), faults: s.own<Words | null>(), told: s.flag(), doing: s.own<Heading>(),
    narrow: s.flag(),
    ended: s.optional(s.words()), endedOpen: s.optional(s.flag()),
  },
}, ui => {
  const { doing } = ui.props.peek(), { at } = doing, here: Here = { at, say: words => ui.say(words) }, title = pressing(ui, () => ({ onPress: doing.goals, blocked: undefined }));
  return ({ goal, name, label, back, ask, others, marked, wrong, faults, told, narrow, ended, endedOpen }) => {
    const says = [createElement("span", { ...at("goal-title"), title: name }, name), goal.due !== null && [createElement("span", { ...at("gap"), key: "gap" }, " "), createElement("span", { ...at("day"), key: "day" }, createElement(Time, { at: goal.due, as: "due" }))]];
    const hasMeta = goal.steps > 0 || wrong > 0 || ask !== undefined || (goal.asks ?? 0) > 0 || ended !== undefined;
    return createElement("header", at("head"),
      back !== undefined && createElement("div", at("back"), leads(here, "back", asWritten(back), doing.back, { before: WORDS.back })),
      createElement("div", at("bar"),
        createElement("h3", { ...at("heading"), id: label }, others ? createElement("span", { ...at("change"), role: "button", tabIndex: 0, ...title.popup(), onClick: title.press, onKeyDown: byKeys(title.press) }, says, createElement(Icon, { name: "chevron-down" })) : says),
        hasMeta && createElement("div", at("says"),
          goal.now > 0
            ? createElement("span", { ...at("leads", { active: marked }), key: "now", role: "button", tabIndex: 0, "data-leads": "now", "aria-pressed": marked, onClick: doing.now, onKeyDown: byKeys(doing.now) }, ui.say(fill(WORDS.ready, { count: goal.now })))
            : ask !== undefined
              ? leads(here, "ask", fill(WORDS.decideFirst, { name: ask }), doing.ask)
              : (goal.asks ?? 0) > 0 && createElement("span", { ...at("together"), key: "asks" }, ui.say(WORDS.decisionFirst)),
          wrong > 0 && !narrow && leads(here, "wrong", fill(WORDS.contradict, { count: wrong }), doing.wrong, { tone: "warn" }),
          goal.steps > 0 && createElement("span", { ...at("quiet"), key: "steps" }, ui.say(counted(goal.steps, "步", "step", "steps"))),
          ended !== undefined && leads(here, "ended", ended, doing.ended, { expanded: endedOpen === true }))),
      faults !== null && createElement("div", at("fault-says"), createElement(Icon, { name: "circle-alert" }), leads(here, "faults", faults, doing.faults, { expanded: told })));
  };
});
