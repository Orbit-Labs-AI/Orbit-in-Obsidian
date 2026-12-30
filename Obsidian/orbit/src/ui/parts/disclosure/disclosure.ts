import { createElement, createRef } from "preact";
import { component, state, type Child, type State } from "../../component.ts";
import { hint } from "../../hint.ts";
import type { Host } from "../../host.ts";
import { Icon } from "../../icon.ts";
import type { End } from "../../life.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";
import { menu } from "../menu/menu.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";

export type Fold = {
  readonly id: string;
  /** What is in it, in words, so that nobody has to open it to know: "3 subtasks, 1 done". */
  readonly says: Words;
  /** Short tab title when shown as tabs, such as "Subtasks"; `says` stays what is heard and shown on pointing. */
  readonly name?: Words | undefined;
  /** Compact count beside the tab title, such as "1/3" or 2. */
  readonly count?: string | number | undefined;
  /** Act for the open tab, shown at the right end of the tab line. */
  readonly end?: (() => Child) | Child | undefined;
  readonly draw: () => Child;
  /** Something in it still has to be done: it stands open until the person has pressed anything in this line. */
  readonly waits?: boolean | undefined;
};
/** What stands open: a part, or null where the person has folded all. Undefined: he hasn't chosen yet. */
export type Opened = string | null | undefined;

const TAB_GAP = 20, MORE_WIDTH = 36, FALLBACK_TAB = 64;
const remembered = new WeakMap<Host, Map<string, State<Opened>>>(), keyOf = (place: string) => `open:${place}`;
/** What a person has opened stays open for him: on the next item of the same kind, and after a restart. */
function openAt(host: Host, place: string): State<Opened> {
  let all = remembered.get(host);
  if (!all) remembered.set(host, all = new Map());
  let open = all.get(place);
  if (!open) {
    const kept = host.keep.read(keyOf(place)) as { readonly at?: unknown } | null | undefined, at = kept?.at;
    all.set(place, open = state<Opened>(typeof at === "string" || at === null ? at : undefined));
  }
  return open;
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((one, i) => one === b[i]);

export const Disclosure = component({
  id: "disclosure",
  name: ["折叠行", "Folded line"],
  purpose: ["主要内容之外的一切收成一行，每个词说出里面有什么：“3 个子任务，完成 1 个”“2 条评论”。按一下就在下面打开，同时只开一处，并为这个人一直开着。", "Everything besides the main thing, as one line whose words say what is inside: “3 subtasks, 1 done”, “2 comments”. One press opens it below, one at a time, and it stays open for this person."],
  props: {
    /** What the line belongs to; read aloud, not shown. */
    label: s.words(),
    folds: s.own<readonly Fold[]>(),
    /** The name under which this person's choice is kept, such as `detail.task`: the same for all things of a kind. */
    place: s.text(),
    /** What the view opens instead, such as the comment to which a link leads; the next press takes over again. */
    open: s.optional(s.bound(s.own<Opened>())),
    /** Line keeps folding words with chevrons; tabs shows tab names with counts and puts overflow behind "…". One fold alone keeps line form. */
    as: s.preset(s.choice("line", "tabs"), "line"),
    /** What stands at the right end of the line whatever is open, such as the menu of the whole. */
    end: s.optional(s.slot()),
  },
  words: { more: ["更多", "More"] },
  role: "group",
  keys: [{ press: "Enter", does: ["打开或收起", "Opens or folds it"] }, { press: " ", does: ["打开或收起", "Opens or folds it"] }],
  states: {
    folded: ["收起，一行话说出里面有什么", "Folded; one line says what is inside"],
    open: ["打开一处，其余仍收着", "One of them open, the others still folded"],
    tabs: ["标签行，放不下的收进“…”", "Tab bar, with overflow behind “…”"],
  },
}, ui => {
  const { place } = ui.props.peek(), own = openAt(ui.host, place);
  const lineRef = createRef<HTMLElement>(), endRef = createRef<HTMLElement>();
  const hiddenIds = state<readonly string[]>([]);
  const widths = new Map<string, number>();
  /** What stood open because it waited stays where it is while one looks, also when the last of it is done. */
  const root = createRef<HTMLElement>();
  let stood: string | null = null, opened = false, wired = false, watchedEl: HTMLElement | null = null, stopWatch: End | null = null, pending: End | null = null;
  let currentAt: string | null = null;

  const measure = () => {
    const { as, folds } = ui.props.peek(), bar = lineRef.current;
    if (as !== "tabs" || folds.length <= 1 || !bar) {
      if (hiddenIds.peek().length) hiddenIds.value = [];
      return;
    }
    const barWidth = bar.clientWidth, gap = parseFloat(bar.ownerDocument.defaultView!.getComputedStyle(bar).columnGap) || TAB_GAP;
    if (barWidth <= 0) {
      if (hiddenIds.peek().length) hiddenIds.value = [];
      return;
    }
    for (const button of bar.querySelectorAll<HTMLElement>(".orbit-disclosure-tab[data-fold]")) {
      const id = button.dataset["fold"], width = Math.ceil(button.getBoundingClientRect().width);
      if (id && width > 0) widths.set(id, width);
    }
    const endWidth = endRef.current ? Math.ceil(endRef.current.getBoundingClientRect().width) + gap : 0;
    const widthOf = (fold: Fold) => widths.get(fold.id) ?? Math.max(FALLBACK_TAB, ui.say(fold.name ?? fold.says).length * 14 + (fold.count !== undefined && fold.count !== "" ? String(fold.count).length * 9 + 6 : 0));
    const total = folds.reduce((sum, fold, index) => sum + widthOf(fold) + (index > 0 ? gap : 0), 0);
    if (total + endWidth <= barWidth + 1) {
      if (hiddenIds.peek().length) hiddenIds.value = [];
      return;
    }
    const activeId = currentAt && folds.some(fold => fold.id === currentAt) ? currentAt : null;
    const shown = new Set<string>();
    const view = bar.ownerDocument.defaultView!, fs = parseFloat(view.getComputedStyle(bar).fontSize) || 14, finger = typeof view.matchMedia === "function" && view.matchMedia("(hover: none)").matches;
    const moreButton = bar.querySelector<HTMLElement>(".orbit-disclosure-more");
    const moreWidth = moreButton ? Math.ceil(moreButton.getBoundingClientRect().width) : finger ? Math.max(44, fs * 2.6667) : Math.max(MORE_WIDTH, fs * 2.2857);
    let budget = Math.max(0, barWidth - endWidth - moreWidth - gap);
    if (activeId) {
      const activeFold = folds.find(fold => fold.id === activeId)!;
      shown.add(activeId);
      budget = Math.max(0, budget - widthOf(activeFold));
    }
    for (const fold of folds) {
      if (shown.has(fold.id)) continue;
      const needed = widthOf(fold) + (shown.size > 0 ? gap : 0);
      if (needed <= budget) {
        shown.add(fold.id);
        budget -= needed;
      }
    }
    const nextHidden = folds.filter(fold => !shown.has(fold.id)).map(fold => fold.id);
    if (!sameList(hiddenIds.peek(), nextHidden)) hiddenIds.value = nextHidden;
  };

  const schedule = () => {
    pending ??= ui.life.frame(() => { pending = null; measure(); });
  };

  ui.drawn(() => {
    if (opened) {
      opened = false;
      ui.life.frame(() => { root.current?.scrollIntoView({ block: "nearest" }); });
    }
    const bar = lineRef.current;
    if (bar && bar !== watchedEl) {
      stopWatch?.();
      watchedEl = bar;
      const stopSize = ui.life.size(bar, schedule);
      const stopHint = hint(ui.ground, ui.life, bar, {
        at: target => target.closest<HTMLElement>(".orbit-disclosure-tab[data-fold]"),
        text: part => {
          const fold = ui.props.peek().folds.find(one => one.id === part.dataset["fold"]);
          return fold?.name ? ui.say(fold.says) : null;
        },
      });
      stopWatch = () => { stopSize(); stopHint(); };
    }
    if (!wired) {
      wired = true;
      ui.life.own(() => { stopWatch?.(); pending?.(); });
    }
    measure();
    schedule();
  });
  ui.life.effect(() => { void ui.host.css?.value; measure(); });

  return ({ label, folds, open, as, end }) => {
    const has = (at: Opened) => at === null || folds.some(({ id }) => id === at), led = open?.value, chosen = own.value;
    if (stood === null || !has(stood)) stood = folds.find(({ waits }) => waits)?.id ?? null;
    const at = led !== undefined && has(led) ? led : chosen !== undefined && has(chosen) ? chosen : stood, shown = folds.find(({ id }) => id === at);
    currentAt = shown?.id ?? null;
    const press = (id: string) => () => {
      opened = id !== at;
      own.value = id === at ? null : id;
      ui.host.keep.write(keyOf(place), { at: own.value });
      if (open) open.value = undefined;
      schedule();
    };
    const asTabs = as === "tabs" && folds.length > 1;
    if (!asTabs) {
      return folds.length > 0 && createElement("div", { ...ui.at(undefined, { open: shown !== undefined }), ref: root, role: "group", "aria-labelledby": ui.id("label") },
        createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
        createElement("div", { ...ui.at("line"), ref: lineRef }, folds.map(({ id, says }) => createElement("button", {
          ...ui.at("word", { open: id === at }), key: id, type: "button", id: ui.id(`word-${id}`), "data-fold": id, "aria-expanded": id === at, "aria-controls": id === at ? ui.id("body") : undefined, onClick: press(id),
        }, createElement("span", ui.at("says"), ui.say(says)), createElement(Icon, { name: "chevron-right" }))),
          end && createElement("div", ui.at("end"), end)),
        shown && createElement("div", { ...ui.at("body"), key: shown.id, id: ui.id("body"), role: "region", "aria-labelledby": ui.id(`word-${shown.id}`) }, shown.draw()));
    }
    const hiddenSet = new Set(hiddenIds.value.filter(id => id !== at));
    const visible = folds.filter(fold => !hiddenSet.has(fold.id));
    const overflow = folds.filter(fold => hiddenSet.has(fold.id));
    const act = typeof shown?.end === "function" ? shown.end() : shown?.end, endNode = act || end ? [act, end] : null;
    return createElement("div", { ...ui.at(undefined, { open: shown !== undefined, as: "tabs" }), ref: root, role: "group", "aria-labelledby": ui.id("label") },
      createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
      createElement("div", { ...ui.at("line"), ref: lineRef },
        visible.map(({ id, says, name, count }) => createElement("button", {
          ...ui.at("tab", { open: id === at }), key: id, type: "button", id: ui.id(`word-${id}`), "data-fold": id, "aria-expanded": id === at, "aria-controls": id === at ? ui.id("body") : undefined,
          ...(name && { "aria-labelledby": ui.id(`says-${id}`) }), onClick: press(id),
        },
          name && createElement("span", { class: "orbit", id: ui.id(`says-${id}`), hidden: true }, ui.say(says)),
          createElement("span", { ...ui.at("name"), ...(name && { "aria-hidden": "true" }) }, ui.say(name ?? says)),
          count !== undefined && count !== "" && createElement("span", { ...ui.at("count"), ...(name && { "aria-hidden": "true" }) }, String(count)))),
        overflow.length > 0 && createElement("span", ui.at("more", { alone: !endNode }), createElement(UnfoldingAction, {
          key: "more", icon: "ellipsis", label: ui.words("more"), words: "icon", toward: "start",
          onPress: menu(() => overflow.map(fold => ({
            id: `fold:${fold.id}`,
            label: fold.name ? (fold.count !== undefined && fold.count !== "" ? [`${fold.name[0]} ${fold.count}`, `${fold.name[1]} ${fold.count}`] : fold.name) : fold.says,
            onPress: () => { press(fold.id)(); },
          }))),
        })),
        endNode && createElement("div", { ...ui.at("end"), ref: endRef }, endNode)),
      shown && createElement("div", { ...ui.at("body"), key: shown.id, id: ui.id("body"), role: "region", "aria-labelledby": ui.id(`word-${shown.id}`) }, shown.draw()));
  };
});
