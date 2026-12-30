import { createElement, createRef } from "preact";
import type { StepRow } from "../../../shared/graph/map.ts";
import type { Beside, StepRowsProps, Ties } from "../../causes.ts";
import { component, derived, state, type Child, type State } from "../../component.ts";
import { drawCell, entryProps, isNothing, isWords, type Cell, type Row } from "../../entries.ts";
import { inlineFact } from "../../entry-grid.ts";
import { Icon } from "../../icon.ts";
import { composing } from "../../layers.ts";
import { named } from "../../named.ts";
import { byKeys } from "../../press.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
import { Button } from "../button/button.ts";

export type { StepRowsProps };

const MAX_SIBLINGS = 4;

const WORDS = {
  now: ["现在", "Now"],
  step: ["第 {n} 步", "Step {n}"],
  sameTime: ["可同时进行", "At the same time"],
  meetsTwo: ["这两项都要先完成", "Both have to be finished first"],
  meetsThree: ["这三项都要先完成", "All three have to be finished first"],
  meetsMany: ["这 {count} 项都要先完成", "All {count} have to be finished first"],
  more: ["还有 {count} 项", "{count} more"],
  less: ["收起其余 {count} 项", "Show fewer ({count})"],
  waitFor: ["等待…", "Wait for…"],
  unwait: ["不再等待", "No longer wait"],
  before: ["前置步骤", "Before"],
  here: ["当前步骤", "Current step"],
  after: ["后续步骤", "After"],
  causeOf: ["是选中项的前置", "Prerequisite of the chosen task"],
  waitsStep: ["等第 {n} 步完成：{names}", "Waits for step {n}: {names}"],
  waitsAllStep: ["等第 {n} 步全部完成：{names}", "Waits for all of step {n}: {names}"],
  first: ["现在可以开始", "Can start now"],
  unread: ["未读", "Unread"],
  done: ["已完成", "Done"],
} as const satisfies Record<string, Words>;

function meetsWords(count: number): Words {
  if (count === 2) return WORDS.meetsTwo;
  if (count === 3) return WORDS.meetsThree;
  return fill(WORDS.meetsMany, { count });
}

function textOf(cell: Cell, say: (words: Words) => string): string {
  if (isNothing(cell)) return "";
  if (isWords(cell)) return say(cell);
  if (typeof cell === "string" || typeof cell === "number") return String(cell);
  return "";
}

function visibleIds(
  tasks: readonly string[],
  expanded: boolean,
  chosenId: string | null,
  isCause: (id: string) => boolean,
): readonly string[] {
  if (expanded || tasks.length <= MAX_SIBLINGS) return tasks;
  const shown = tasks.slice(0, MAX_SIBLINGS);
  const pinned: string[] = [];
  for (let i = MAX_SIBLINGS; i < tasks.length; i += 1) {
    const id = tasks[i]!;
    if (id === chosenId || isCause(id)) pinned.push(id);
  }
  if (!pinned.length) return shown;
  const keep = shown.slice(0, Math.max(0, MAX_SIBLINGS - pinned.length));
  return [...keep, ...pinned.slice(0, MAX_SIBLINGS)];
}

function interactiveTarget(target: EventTarget | null, root: Element): boolean {
  if (!(target instanceof root.ownerDocument.defaultView!.Element)) return false;
  if (!target.isConnected) return true;
  const hit = target.closest("button, a, input, select, textarea, [role='button'], [role='link']");
  return hit !== null && hit !== root && root.contains(hit);
}

export const StepRows = component({
  id: "step-rows",
  name: ["步骤行", "Step rows"],
  purpose: [
    "把通向一项任务和它后面的路按步骤逐行列出，同一步并列显示，汇合处用文字说明，适合手机、窄栏和笔记。",
    "The way to a task and on from it as named step rows, with siblings side by side and joins in words, for a phone, a narrow pane and a note.",
  ],
  props: {
    ...entryProps,
    steps: s.own<readonly StepRow[]>(),
    other: s.own<(id: string) => Beside>(),
    chosen: s.own<State<string | null>>(),
    ties: s.optional(s.own<Ties>()),
  },
  words: WORDS,
  role: "region",
  keys: [
    { press: "ArrowDown", does: ["移到下一项", "Moves to the next task"] },
    { press: "ArrowUp", does: ["移到上一项", "Moves to the previous task"] },
    { press: "Home", does: ["移到第一项", "Moves to the first task"] },
    { press: "End", does: ["移到最后一项", "Moves to the last task"] },
    { press: "Enter", does: ["打开这一项任务", "Opens this task"] },
    { press: " ", does: ["选中或取消选中这一项", "Chooses or unchooses this task"] },
    { press: "Escape", does: ["取消选中", "Clears the choice"] },
  ],
  states: {
    way: ["按步骤列出整条因果链", "A full causal chain as step rows"],
    diamond: ["并行分支与汇合说明", "Parallel siblings and where they meet"],
    many: ["超过四项并行任务时折叠其余项", "More than four siblings folded behind a count"],
    ties: ["选中项可添加或取消前置等待", "Chosen task can add or remove prerequisites"],
    narrow: ["窄栏与大字号下完整换行", "Full names wrapping in a narrow pane at large type"],
    empty: ["循环或没有步骤时的说明", "Empty or loop explanation when there are no rows"],
  },
}, ui => {
  const root = createRef<HTMLElement>();
  const expanded = state<ReadonlySet<number>>(new Set());
  const focusId = state<string | null>(null);
  const byId = derived(() => {
    const { rows, id } = ui.props.value;
    return new Map(rows.map(row => [id(row), row]));
  });
  const chooseFor = derived(() => {
    const { ties, chosen } = ui.props.value;
    const id = chosen.value;
    return ties && id ? ties.choose(id) : null;
  });

  const toggleExpand = (step: number) => {
    const next = new Set(expanded.peek());
    if (next.has(step)) next.delete(step);
    else next.add(step);
    expanded.value = next;
  };

  const openTask = (id: string, beside: boolean) => {
    const { onOpen, other } = ui.props.value;
    const row = byId.peek().get(id);
    if (row !== undefined) onOpen?.(row, beside);
    else other(id).onOpen?.(beside);
  };

  const canOpen = (id: string) => {
    const { onOpen, other } = ui.props.value;
    const row = byId.peek().get(id);
    return row !== undefined ? onOpen !== undefined : other(id).onOpen !== undefined;
  };

  const labelOf = (id: string) => {
    const { name, other } = ui.props.value;
    const row = byId.peek().get(id);
    return row !== undefined ? name(row) : other(id).name;
  };

  const moveFocus = (items: readonly string[], nextIndex: number) => {
    const clamped = Math.max(0, Math.min(items.length - 1, nextIndex));
    const targetId = items[clamped];
    if (!targetId) return;
    focusId.value = targetId;
    const escaped = ui.ground.win.peek().CSS.escape(targetId);
    const el = root.current?.querySelector<HTMLElement>(`[data-id="${escaped}"]`);
    el?.focus();
  };

  return ({ label, steps, other, chosen, ties, name, title, sign, after, more, belongs, facts, done, unread, onOpen, dense, empty }) => {
    const say = (words: Words) => ui.say(words);
    const map = byId.value;
    const chosenId = chosen.value;
    const chosenStep = chosenId ? (steps.find(step => step.tasks.includes(chosenId))?.step ?? null) : null;

    const isDirectCause = (id: string, row: StepRow): boolean => {
      if (!ties || !chosenId || id === chosenId) return false;
      const beforeChosen = chosenStep !== null ? row.step < chosenStep : row.side === "before";
      return beforeChosen && ties.mayRemove({ kind: "blocks", from: id, to: chosenId }) === true;
    };

    const shownPerRow = steps.map(row => visibleIds(
      row.tasks,
      expanded.value.has(row.step),
      chosenId,
      id => isDirectCause(id, row),
    ));
    const flatVisible = shownPerRow.flat();
    const activeTabId = (focusId.value && flatVisible.includes(focusId.value))
      ? focusId.value
      : (chosenId && flatVisible.includes(chosenId) ? chosenId : (flatVisible[0] ?? null));

    const separator = ui.host.language.value === "zh" ? "、" : ", ";

    const stepCausesText = (rowIndex: number): string => {
      if (rowIndex === 0) return say(WORDS.first);
      const prev = steps[rowIndex - 1]!;
      const preview = prev.tasks.slice(0, 3).map(labelOf).join(separator);
      const suffix = prev.tasks.length > 3 ? ` ${say(fill(WORDS.more, { count: prev.tasks.length - 3 }))}` : "";
      const names = `${preview}${suffix}`;
      return say(fill(prev.meets ? WORDS.waitsAllStep : WORDS.waitsStep, { n: prev.step, names }));
    };

    const onItemKeyDown = (id: string, event: KeyboardEvent) => {
      if (composing(event) || event.defaultPrevented) return;
      const current = event.currentTarget as Element;
      if (interactiveTarget(event.target, current)) return;
      if (event.key === "Escape") {
        if (chosen.peek() !== null) {
          event.preventDefault();
          chosen.value = null;
        }
        return;
      }
      if (event.key === "Enter") {
        if (canOpen(id)) {
          event.preventDefault();
          openTask(id, event.metaKey || event.ctrlKey);
        }
        return;
      }
      if (event.key === " ") {
        event.preventDefault();
        chosen.value = chosen.peek() === id ? null : id;
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const idx = flatVisible.indexOf(id);
      if (idx < 0) return;
      if (event.key === "ArrowDown") { event.preventDefault(); moveFocus(flatVisible, idx + 1); }
      else if (event.key === "ArrowUp") { event.preventDefault(); moveFocus(flatVisible, idx - 1); }
      else if (event.key === "Home") { event.preventDefault(); moveFocus(flatVisible, 0); }
      else if (event.key === "End") { event.preventDefault(); moveFocus(flatVisible, flatVisible.length - 1); }
    };

    const drawItem = (id: string, row: StepRow, rowIndex: number) => {
      const record = map.get(id);
      const known = record !== undefined;
      const beside = known ? null : other(id);
      const isChosen = chosenId === id;
      const cause = isDirectCause(id, row);
      const opens = known ? onOpen !== undefined : beside?.onOpen !== undefined;
      const itemSign = known ? sign?.(record) : beside?.sign;
      const itemUnread = known && unread?.(record) === true;
      const doneRaw = known ? done?.(record) : false;
      const itemDone = Boolean(doneRaw);
      const allFacts = known
        ? facts.map(fact => ({ fact, cell: fact.draw(record) })).filter(({ cell }) => !isNothing(cell))
        : [];
      const shownFacts = isChosen ? allFacts : allFacts.slice(-2);
      const inline = opens && shownFacts.length === 2 && shownFacts.some(({ fact }) => fact.end);
      const stateFact = allFacts.find(({ fact }) => fact.id === "state" || fact.id === "status");
      const stateWord = stateFact
        ? textOf(stateFact.cell, say)
        : (isWords(doneRaw) ? say(doneRaw) : itemDone ? say(WORDS.done) : "");
      const belongsCell = known && isChosen ? belongs?.(record, false) : null;
      const moreCell = known && isChosen ? more?.(record) : null;

      const nameParts = known
        ? named({ name, title, after }, record, say, ui.at("after")) as Child[]
        : [beside?.name ?? id];

      const nameId = ui.id(`name-${rowIndex}-${id}`);
      const descId = ui.id(`desc-${rowIndex}-${id}`);

      const descParts = [
        say(fill(WORDS.step, { n: row.step })),
        row.tasks.length > 1 ? say(WORDS.sameTime) : "",
        say(WORDS[row.side]),
        stateWord,
        stepCausesText(rowIndex),
        cause ? say(WORDS.causeOf) : "",
      ].filter(Boolean).join(ui.host.language.value === "zh" ? "，" : ", ");

      const onItemClick = (event: MouseEvent) => {
        const current = event.currentTarget as Element;
        if (interactiveTarget(event.target, current)) return;
        const win = current.ownerDocument.defaultView!;
        if (inline && event.target instanceof win.Element && event.target.closest("[data-inline-facts]") && win.matchMedia("(hover: none)").matches) return onOpenClick(event);
        const selected = ui.ground.win.peek().getSelection()?.toString();
        if (selected && selected.length > 0) return;
        focusId.value = id;
        chosen.value = id;
      };

      const onOpenClick = (event: MouseEvent) => {
        if (!opens) return;
        const selected = ui.ground.win.peek().getSelection()?.toString();
        if (selected && selected.length > 0) return;
        event.stopPropagation();
        focusId.value = id;
        openTask(id, event.metaKey || event.ctrlKey);
      };

      const onOpenAuxClick = (event: MouseEvent) => {
        if (!opens || event.button !== 1) return;
        event.stopPropagation();
        openTask(id, true);
      };

      const openEl = opens
        ? createElement("span", {
            ...ui.at("open"),
            id: nameId,
            role: "link",
            tabIndex: 0,
            "data-open": "",
            onClick: onOpenClick,
            onAuxClick: onOpenAuxClick,
            onKeyDown: byKeys(event => {
              event.stopPropagation();
              const ke = event as KeyboardEvent;
              openTask(id, ke.metaKey || ke.ctrlKey);
            }),
          }, itemUnread && createElement("span", { class: "orbit", "data-unseen": "" }, say(WORDS.unread), " "), ...nameParts)
        : createElement("span", { ...ui.at("name"), id: nameId },
            itemUnread && createElement("span", { class: "orbit", "data-unseen": "" }, say(WORDS.unread), " "),
            ...nameParts);

      const hasTiesBar = Boolean(ties && ((isChosen && chooseFor.value) || cause));

      return createElement("li", {
        ...ui.at("item", {
          chosen: isChosen,
          cause,
          done: itemDone,
          unread: itemUnread,
          opens,
          beside: !known,
        }),
        key: id,
        "data-id": id,
        tabIndex: activeTabId === id ? 0 : -1,
        "aria-current": isChosen ? "true" : undefined,
        "aria-labelledby": nameId,
        "aria-describedby": descId,
        onClick: onItemClick,
        onFocus: () => { focusId.value = id; },
        onKeyDown: (event: KeyboardEvent) => onItemKeyDown(id, event),
      },
      createElement("span", { class: "orbit", id: descId, "data-unseen": "" }, descParts),
      createElement("div", ui.at("head"),
        itemSign && createElement("span", ui.at("sign"), itemSign),
        createElement("div", ui.at("title"), openEl)),
      !isNothing(belongsCell) && createElement("div", ui.at("belongs"), drawCell(say, belongsCell!)),
      shownFacts.length > 0 && createElement("div", { ...ui.at("facts"), "data-inline-facts": inline ? "" : undefined }, shownFacts.map(({ fact, cell }) => inlineFact(ui.at, say, fact, cell, fact.end))),
      !isNothing(moreCell) && createElement("div", ui.at("more-text"), drawCell(say, moreCell!)),
      hasTiesBar && createElement("div", { ...ui.at("ties"), onClick: (event: MouseEvent) => event.stopPropagation() },
        isChosen && chooseFor.value && createElement(Button, {
          label: WORDS.waitFor,
          icon: "link",
          tone: "quiet",
          onPress: chooseFor.value,
        }),
        cause && ties && createElement(Button, {
          label: WORDS.unwait,
          icon: "x",
          tone: "quiet",
          onPress: from => ties.remove({ kind: "blocks", from: id, to: chosenId! }, from.event),
        })));
    };

    return createElement("div", {
      ...ui.at(undefined, { dense: Boolean(dense), empty: steps.length === 0 }),
      ref: root,
      role: "region",
      "aria-labelledby": ui.id("label"),
    },
    createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, say(label)),
    steps.length === 0
      ? createElement("div", { ...ui.at("empty"), role: "status" }, drawCell(say, empty))
      : createElement("ol", ui.at("list"), steps.map((row, rowIndex) => {
          const visible = shownPerRow[rowIndex]!;
          const hiddenCount = row.tasks.length - visible.length;
          const isExpanded = expanded.value.has(row.step);
          const parallel = row.tasks.length > 1;
          const stepHeadId = ui.id(`step-${row.step}`);
        const step = say(fill(WORDS.step, { n: row.step }));
          return createElement("li", {
            ...ui.at("step", { side: row.side, parallel, meets: row.meets && parallel }),
            key: row.step,
            "data-step": row.step,
            "aria-labelledby": stepHeadId,
          },
          createElement("div", { ...ui.at("step-head"), id: stepHeadId },
            createElement("span", ui.at("number"), row.step === 1 ? say(WORDS.now) : step),
            createElement("span", { class: "orbit", "data-unseen": "" }, row.step === 1 ? ` ${step}` : "", parallel ? ` ${say(WORDS.sameTime)}` : "", " ", say(WORDS[row.side]))),
          createElement("ul", { ...ui.at("items", { parallel }), "aria-labelledby": stepHeadId },
            visible.map(id => drawItem(id, row, rowIndex))),
          (hiddenCount > 0 || (isExpanded && row.tasks.length > MAX_SIBLINGS)) && createElement("div", ui.at("overflow"),
            createElement(Button, {
              label: hiddenCount > 0 ? fill(WORDS.more, { count: hiddenCount }) : fill(WORDS.less, { count: row.tasks.length - MAX_SIBLINGS }),
              icon: hiddenCount > 0 ? "chevron-down" : "chevron-up",
              tone: "quiet",
              onPress: () => toggleExpand(row.step),
            })),
          row.meets && parallel && createElement("div", ui.at("meets"),
            createElement(Icon, { name: "arrow-down" }),
            createElement("span", ui.at("meets-words"), say(meetsWords(row.tasks.length)))));
        })));
  };
});

export const stepRows = <T>(props: StepRowsProps<T>): Child => createElement(StepRows, props as unknown as StepRowsProps<Row>);
