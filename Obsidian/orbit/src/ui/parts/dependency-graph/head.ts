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
import { sentence } from "../sentence-pattern/sentence-pattern.ts";
import { due as whenDue } from "../time/said.ts";
import { Time } from "../time/time.ts";

const SEARCH_ABOVE = 8;
const WORDS = {
  back: ["回到", "Back to"], goals: ["换一个终点", "Another goal"], loose: ["{count} 项没有关联的任务", "{count} tasks without relations"],
  contradict: ["{count} 处日期互相矛盾", "Dates contradict each other in {count} places"], contradicts: ["1 处日期互相矛盾", "Dates contradict each other in 1 place"], some: ["日期有矛盾", "dates contradict each other"],
} as const satisfies Record<string, Words>;

type Here = { readonly at: Ui<{}, {}>["at"]; readonly say: (words: Words) => string };
/** Words that lead somewhere; the sign beside them says so at rest. With `before`, words that only a screen reader needs, they lead back. */
export const leads = ({ at, say }: Here, to: string, words: Words, press: () => unknown, { before, expanded }: { readonly before?: Words; readonly expanded?: boolean } = {}) =>
  createElement("span", { ...at("leads"), key: to, role: "button", tabIndex: 0, "data-leads": to, "aria-expanded": expanded, onClick: press, onKeyDown: byKeys(press) },
    before && [createElement(Icon, { key: "sign", name: "chevron-left" }), createElement("span", { class: "orbit", key: "before", "data-unseen": "" }, say(before), " ")], say(words), !before && createElement(Icon, { name: "chevron-right" }));

/** The other goals, the one that is due first on top; what leads to none of them stands below the list. */
export function goalsSlip({ host, life, at, say }: Pick<Ui<{}, {}>, "host" | "life" | "at" | "say">, of: Live<Pick<DependencyGraphProps<Row>, "goals" | "loose" | "map" | "onGoal">>, nameOf: (id: string) => string): Opens {
  const query = state(""), now = minute(host, life);
  const slip = popover({ title: WORDS.goals, head: "heard", draw: close => {
    const { goals, loose, map, onGoal } = of.value, here = map?.goal.task ?? "", options = goals.map(({ task, due, steps, late }): PickerOption => {
      const about = [due === null ? null : whenDue(due, now.value, false).text, counted(steps, "步", "step", "steps"), late ? WORDS.some : null].filter(words => words !== null);
      return { id: task, label: asWritten(nameOf(task)), note: [about.map(words => words[0]).join("，"), about.map(words => words[1]).join(", ")] };
    });
    return createElement("div", at("goals"),
      createElement(PickerList, { spec: { label: WORDS.goals, options, kind: "tasks", workspace: "team", wakeableOnly: false, multiple: false, selectedIds: () => [here], query, showSearch: goals.length > SEARCH_ABOVE, inline: false, onSelect: ({ id }) => { if (id !== here) onGoal(id); }, onClose: close } }),
      loose && loose.count > 0 && leads({ at, say }, "loose", fill(WORDS.loose, { count: loose.count }), () => { close(); loose.onOpen(); }));
  } });
  return Object.assign((from: Parameters<Opens>[0]) => { query.value = ""; return slip(from); }, { opens: "dialog" } as const);
}

/** What a press in the title does; it stays the same object. */
export interface Heading { readonly at: Here["at"]; readonly goals: Opens; back(): void; wrong(): void; faults(): void }

/** The goal and one sentence about the way to it. It is drawn again only when one of these changes, not with every task. */
export const Head = component({
  id: "dependency-graph-head", name: ["依赖图的标题", "Title of the dependency graph"], role: "none", keys: [], words: {}, states: {},
  purpose: ["终点就是标题；下面一句话说有几步、现在能做几项、哪里互相矛盾。", "The goal is the title. One sentence below it says how many steps there are, what can be done now and what contradicts itself."],
  props: {
    goal: s.own<MapGoal>(), name: s.text(), /** The name of its element, by which the picture is called. */ label: s.text(), /** The name of where one was before going into a parent. */ back: s.optional(s.text()),
    /** Whether there are others to choose from. */ others: s.flag(), /** How many days contradict another one. */ wrong: s.number(), /** What has to be settled first. */ faults: s.own<Words | null>(), told: s.flag(), doing: s.own<Heading>(),
  },
}, ui => {
  const { doing } = ui.props.peek(), { at } = doing, here: Here = { at, say: words => ui.say(words) }, title = pressing(ui, () => ({ onPress: doing.goals, blocked: undefined })), whole = (words: Words) => createElement("span", at("together"), ui.say(words));
  const sums = ({ steps, days, now }: MapGoal) => {
    const all = whole(counted(steps, "步", "step", "steps")), can = whole([`${now} 项`, `${now}`]);
    if (days === null) return now ? sentence(["{all}。现在能做{can}。", "{all}. {can} can be done now."], { all, can }) : sentence(["{all}。现在还没有能做的。", "{all}. Nothing can be done now."], { all });
    const long = whole(counted(days, "个工作日", "working day", "working days"));
    return now ? sentence(["{all}，{long}。现在能做{can}。", "{all}, {long}. {can} can be done now."], { all, long, can }) : sentence(["{all}，{long}。现在还没有能做的。", "{all}, {long}. Nothing can be done now."], { all, long });
  };
  return ({ goal, name, label, back, others, wrong, faults, told }) => {
    const says = [createElement("span", { ...at("goal-title"), title: name }, name), goal.due !== null && [createElement("span", { ...at("gap"), key: "gap" }, " "), createElement("span", { ...at("day"), key: "day" }, createElement(Time, { at: goal.due, as: "due" }))]];
    return createElement("header", at("head"),
      back !== undefined && createElement("div", at("back"), leads(here, "back", asWritten(back), doing.back, { before: WORDS.back })),
      createElement("h3", { ...at("heading"), id: label }, others ? createElement("span", { ...at("change"), role: "button", tabIndex: 0, ...title.popup(), onClick: title.press, onKeyDown: byKeys(title.press) }, says, createElement(Icon, { name: "chevron-down" })) : says),
      goal.steps > 0 && createElement("div", at("says"), sums(goal), wrong > 0 && leads(here, "wrong", wrong === 1 ? WORDS.contradicts : fill(WORDS.contradict, { count: wrong }), doing.wrong)),
      faults !== null && createElement("div", at("fault-says"), createElement(Icon, { name: "circle-alert" }), leads(here, "faults", faults, doing.faults, { expanded: told })));
  };
});
