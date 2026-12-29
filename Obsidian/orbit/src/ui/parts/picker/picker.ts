import { createElement, createRef } from "preact";
import { component, derived, state, type State } from "../../component.ts";
import { describedOf, Field, fieldIds, type ForeignEdit } from "../../field/field.ts";
import { hint } from "../../hint.ts";
import { Icon } from "../../icon.ts";
import { claimKeys, composing, openLayer, type Layer } from "../../layers.ts";
import { s } from "../../schema.ts";
import { asWritten, fill, type Words } from "../../words.ts";
import type { PickerDraft } from "./draft.ts";
import type { CloseSlip } from "../popover/popover.ts";
import { Button } from "../button/button.ts";
import { FilterChip } from "../filter-chip/filter-chip.ts";
import { PersonMark } from "../person-mark/person-mark.ts";
import { Segmented, type Option as SegOption } from "../segmented/segmented.ts";
import { StateMark } from "../state-mark/state-mark.ts";
import { UnfoldingAction } from "../unfolding-action/unfolding-action.ts";
import { createMatchIndex, foldText, type MatchEntry, type MatchIndex } from "../../../shared/match/index.ts";

const SEARCH_ABOVE = 8;
export const MAX_ROWS = 150;
export type Matches = { readonly rows: readonly PickerOption[]; readonly total: number; readonly capped: boolean };
const ROW_ESTIMATE_PX = 42;
const BUFFER_ROWS = 6;
const MAX_RECENT = 5;
/** So many seals stand in a bar; how many more there are is a number. */
const IN_BAR = 3;
const isStill = (place: string) => place === "cell" || place === "bar";

const encodeOptId = (id: string): string => {
  let out = "";
  for (let i = 0; i < id.length; i += 1) {
    const ch = id[i]!, code = id.charCodeAt(i);
    if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || ch === "-") out += ch;
    else out += `_${code.toString(16)}_`;
  }
  return out;
};

export type PickerPerson = {
  readonly name: string;
  readonly kind: "person" | "me" | "agent";
  readonly behalf?: string | undefined;
  readonly model?: string | undefined;
  readonly left?: boolean | undefined;
  readonly away?: Words | undefined;
  readonly status?: "ready" | "off" | undefined;
  readonly unresolved?: boolean | undefined;
};

export type PickerOption = {
  readonly id: string;
  readonly label: Words;
  readonly note?: Words | undefined;
  readonly group?: Words | undefined;
  readonly icon?: string | undefined;
  readonly person?: PickerPerson | undefined;
  readonly state?: "backlog" | "todo" | "in-progress" | "in-review" | "done" | "canceled" | "ready" | "waiting" | "overdue" | "failed" | "locked" | "running" | "synced" | undefined;
  readonly keywords?: readonly string[] | undefined;
  readonly refused?: Words | undefined;
  readonly thinkingLevels?: readonly SegOption[] | undefined;
};

export type PickerSource = readonly PickerOption[] | (() => readonly PickerOption[]);
export type PickerName = Words | { readonly label: Words; readonly reason?: Words | undefined };

export function filterWorkspaceOptions(options: readonly PickerOption[], kind: string, workspace: "team" | "personal", wakeableOnly = false): readonly PickerOption[] {
  if (kind !== "people") return options;
  return options.filter(option => {
    const p = option.person;
    if (!p) return workspace === "team";
    if (workspace === "personal") {
      if (p.kind === "person") return false;
      if (p.kind === "agent" && p.behalf) return false;
    }
    if (wakeableOnly && p.kind === "agent" && p.unresolved) return false;
    return true;
  });
}

function readRecent(keep: { read(key: string): unknown }, key: string | undefined): readonly string[] {
  if (!key) return [];
  const found = keep.read(`recent:${key}`);
  return Array.isArray(found) ? found.filter((v): v is string => typeof v === "string").slice(0, MAX_RECENT) : [];
}

function writeRecent(keep: { read(key: string): unknown; write(key: string, value: unknown): boolean }, key: string | undefined, id: string) {
  if (!key) return;
  const next = [id, ...readRecent(keep, key).filter(one => one !== id)].slice(0, MAX_RECENT);
  keep.write(`recent:${key}`, next);
}

type ListProps = {
  readonly label: Words;
  readonly options: PickerSource;
  readonly kind: "generic" | "people" | "notes" | "tasks" | "tags" | "models";
  readonly workspace: "team" | "personal";
  readonly wakeableOnly: boolean;
  readonly multiple: boolean;
  readonly about?: Words | undefined;
  readonly results?: () => Matches;
  readonly empty?: Words;
  readonly query: State<string>;
  readonly showSearch: boolean;
  readonly inline: boolean;
  readonly recentKey?: string | undefined;
  readonly similar?: boolean | undefined;
  readonly index?: MatchIndex<PickerOption> | undefined;
  readonly thinking?: State<string> | undefined;
  readonly onClose: ((reason?: "done" | "closed" | "escape") => void) & Pick<CloseSlip, "hold">;
  readonly onBackspaceEmpty?: (() => void) | undefined;
} & ({
  readonly draft: PickerDraft;
  readonly onCreate?: never;
  readonly onSelect?: never;
  readonly selectedIds?: never;
} | {
  readonly draft?: never;
  readonly selectedIds: () => readonly string[];
  readonly onCreate?: ((query: string, event: Event) => PickerOption | string | void) | undefined;
  readonly onSelect: (option: PickerOption, event: Event) => void;
});

export const PickerList = component({
  id: "picker-list",
  name: ["选择列表", "Choice list"],
  purpose: ["支持中英文、拼音和容错检索的共享选择列表，也用于行内 @ 与 / 补全。", "Shared searchable choice list for Picker and inline @ / / completion."],
  props: {
    spec: s.own<ListProps>(),
  },
  words: {
    search: ["搜索或输入关键词", "Search or type to narrow"],
    empty: ["没有匹配的选项", "No matching choices"],
    create: ["创建“{query}”", "Create “{query}”"],
    more: ["显示前 {shown} 项（共 {total} 项），继续输入以缩小范围", "Showing {shown} of {total}; keep typing to narrow"],
    done: ["完成", "Done"],
    cancel: ["取消", "Cancel"],
    thinking: ["思考深度", "Thinking level"],
    ready: ["就绪", "ready"],
    off: ["离线", "off"],
    unresolved: ["尚未配置，不能唤醒", "Not resolved; cannot be woken"],
  },
  role: "listbox",
  keys: [],
  states: { rest: ["列表", "List"] },
}, ui => {
  const inputRef = createRef<HTMLInputElement>();
  const listRef = createRef<HTMLDivElement>();
  const activeId = state<string | null>(null);
  const scrollTop = state(0);
  const viewHeight = state(280);
  const touch = ui.ground.win.peek().matchMedia("(hover: none)").matches;

  const { draft, onClose: close } = ui.props.peek().spec;
  const finish = async (event: Event) => {
    if ((!draft || await draft.finish(event)) && !ui.life.ended) ui.props.peek().spec.onClose("done");
  };
  if (draft && close.hold) ui.life.own(close.hold((_go, why, event) => {
    if (draft.busy.peek()) return true;
    if (why !== "outside" || !event || !ui.props.peek().spec.multiple) return false;
    void finish(event).catch(error => ui.ground.report(error));
    return true;
  }));

  const allOptions = derived(() => {
    const { options, kind, workspace, wakeableOnly } = ui.props.value.spec;
    const raw = typeof options === "function" ? options() : options;
    return filterWorkspaceOptions(raw, kind, workspace, wakeableOnly);
  });

  const matcher = derived(() => {
    const { index } = ui.props.value.spec;
    if (index) return index;
    const opts = allOptions.value;
    const entries: MatchEntry<PickerOption>[] = opts.map(option => {
      const altName = option.label[1] !== option.label[0] ? option.label[1] : option.note?.[0];
      const oldNames = [
        ...(option.keywords ?? []),
        ...(option.person ? [option.person.name, ...(option.person.behalf ? [option.person.behalf] : []), ...(option.person.model ? [option.person.model] : [])] : []),
        ...(option.note ? [option.note[0], option.note[1]] : []),
      ];
      return {
        id: option.id,
        name: option.label[0],
        ...(altName ? { altName } : {}),
        ...(oldNames.length ? { oldNames } : {}),
        data: option,
      };
    });
    return createMatchIndex(entries);
  });

  const matched = derived(() => {
    const { query, recentKey, results, similar = true } = ui.props.value.spec;
    if (results) return results();
    const q = query.value;
    const opts = allOptions.value;
    const byId = new Map(opts.map(o => [o.id, o]));
    const recentIds = readRecent(ui.host.keep, recentKey);
    const res = matcher.value.searchDetailed(q, { limit: MAX_ROWS + 1, recentIds });
    const rows: PickerOption[] = [], folded = foldText(q).trim();
    for (const hit of res.hits) {
      if (!similar && hit.reason !== "reading" && !foldText(hit.matchedText).includes(folded)) continue;
      const opt = hit.entry.data ?? byId.get(hit.id);
      if (opt) rows.push(opt);
    }
    const capped = rows.length > MAX_ROWS;
    return { rows: capped ? rows.slice(0, MAX_ROWS) : rows, total: similar ? res.total : rows.length, capped };
  });

  const effectiveRefused = (option: PickerOption): Words | undefined => {
    if (option.refused) return option.refused;
    if (option.person?.kind === "agent" && option.person.unresolved) return ui.words("unresolved");
    return undefined;
  };

  const canCreate = derived(() => {
    const { onCreate, query } = ui.props.value.spec;
    const q = query.value.trim();
    if (!onCreate || !q) return false;
    const folded = foldText(q).trim();
    return !allOptions.value.some(o => foldText(o.label[0]).trim() === folded || foldText(o.label[1]).trim() === folded || foldText(o.id).trim() === folded);
  });

  const pickOption = (option: PickerOption, event: Event) => {
    if (effectiveRefused(option)) return;
    const { onSelect, recentKey, multiple, onClose, draft } = ui.props.peek().spec;
    if (draft) {
      if (draft.busy.peek()) return;
      draft.pick(option.id);
      if (!multiple) void finish(event).catch(error => ui.ground.report(error));
      return;
    }
    writeRecent(ui.host.keep, recentKey, option.id);
    onSelect(option, event);
    if (!multiple) onClose("done");
  };

  const triggerCreate = (event: Event) => {
    const { onCreate, query, onSelect, multiple, onClose } = ui.props.peek().spec;
    const q = query.peek().trim();
    if (!onCreate || !q) return;
    const made = onCreate(q, event);
    if (made && typeof made === "object") {
      onSelect(made, event);
    } else if (typeof made === "string") {
      onSelect({ id: made, label: asWritten(q) }, event);
    }
    query.value = "";
    if (!multiple) onClose("done");
  };

  const resetScroll = () => {
    scrollTop.value = 0;
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  const moveActive = (delta: number) => {
    const rows = matched.peek().rows;
    const createAllowed = canCreate.peek();
    const ids = [...rows.map(r => r.id), ...(createAllowed ? ["__create__"] : [])];
    if (!ids.length) return;
    const cur = activeId.peek() ?? ids[0] ?? null;
    const idx = cur ? ids.indexOf(cur) : -1;
    const nextIdx = idx < 0 ? (delta > 0 ? 0 : ids.length - 1) : (idx + delta + ids.length) % ids.length;
    const next = ids[nextIdx]!;
    activeId.value = next;
    const box = listRef.current;
    if (box && rows.length > 40) {
      if (next === "__create__") {
        const target = Math.max(0, box.scrollHeight - box.clientHeight);
        box.scrollTop = target;
        scrollTop.value = target;
      } else {
        const estTop = nextIdx * ROW_ESTIMATE_PX;
        const viewH = viewHeight.peek();
        if (estTop < box.scrollTop || estTop + ROW_ESTIMATE_PX > box.scrollTop + viewH) {
          const target = Math.max(0, estTop - Math.floor(viewH / 2));
          box.scrollTop = target;
          scrollTop.value = target;
        }
      }
    }
    ui.life.frame(() => {
      const el = listRef.current?.querySelector<HTMLElement>(`[data-opt="${CSS.escape(next)}"]`);
      el?.scrollIntoView({ block: "nearest" });
    });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (composing(event)) return;
    const { inline, query, onClose, onBackspaceEmpty } = ui.props.peek().spec;
    const { key } = event;
    const target = event.target as Node | null;
    const fromList = target === inputRef.current || Boolean(target && listRef.current?.contains(target));
    if (key === "Escape") {
      if (!draft && !inline && query.peek() && fromList) {
        event.preventDefault();
        event.stopPropagation();
        query.value = "";
        activeId.value = null;
        resetScroll();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (!draft?.busy.peek()) onClose("escape");
      return;
    }
    if (!fromList) return;
    if (inline && (key === " " || key === "Home" || key === "End" || key === "ArrowLeft" || key === "ArrowRight")) {
      return;
    }
    if (key === "ArrowDown") {
      event.preventDefault();
      moveActive(1);
      return;
    }
    if (key === "ArrowUp") {
      event.preventDefault();
      moveActive(-1);
      return;
    }
    if (key === "Backspace" && !query.peek() && onBackspaceEmpty) {
      onBackspaceEmpty();
      return;
    }
    if (key === "Enter" || (inline && key === "Tab")) {
      const rows = matched.peek().rows;
      const cur = activeId.peek() ?? rows[0]?.id ?? (canCreate.peek() ? "__create__" : null);
      if (!cur) return;
      if (cur === "__create__") {
        event.preventDefault();
        triggerCreate(event);
        return;
      }
      const opt = rows.find(r => r.id === cur);
      if (opt) {
        event.preventDefault();
        pickOption(opt, event);
      }
    }
  };

  claimKeys(ui.ground, ui.life, event => {
    if (event.key !== "Escape" || composing(event)) return false;
    const { inline, query } = ui.props.peek().spec;
    if (draft || inline || !query.peek()) return false;
    const active = ui.ground.win.peek().document.activeElement;
    if (active && (active === inputRef.current || listRef.current?.contains(active))) {
      query.value = "";
      activeId.value = null;
      resetScroll();
      return true;
    }
    return false;
  });

  let sized = false;
  ui.drawn(() => {
    if (!sized && listRef.current) {
      sized = true;
      ui.life.size(listRef.current, rect => { if (rect.height > 0) viewHeight.value = rect.height; });
    }
  });

  return ({ spec }) => {
    const { label, multiple, selectedIds, query, showSearch, inline, thinking, onClose } = spec;
    const { rows, total, capped } = matched.value;
    const selected = selectedIds ? new Set(selectedIds()) : undefined;
    const chosen = (id: string) => draft?.chosen(id) ?? selected!.has(id);
    const showBox = !inline && (showSearch || allOptions.value.length > SEARCH_ABOVE);
    const createAllowed = canCreate.value;
    const curId = activeId.value && (activeId.value === "__create__" ? createAllowed : rows.some(r => r.id === activeId.value))
      ? activeId.value
      : (rows[0]?.id ?? (createAllowed ? "__create__" : null));
    const optIdOf = (id: string) => id === "__create__" ? ui.id("opt-create") : ui.id(`opt-v-${encodeOptId(id)}`);
    const activeDomId = curId ? optIdOf(curId) : undefined;
    const searching = query.value.trim().length > 0;

    const virtual = rows.length > 40;
    const startIdx = virtual ? Math.max(0, Math.floor(scrollTop.value / ROW_ESTIMATE_PX) - BUFFER_ROWS) : 0;
    const visibleCount = virtual ? Math.ceil(viewHeight.value / ROW_ESTIMATE_PX) + BUFFER_ROWS * 2 : rows.length;
    const endIdx = virtual ? Math.min(rows.length, startIdx + visibleCount) : rows.length;
    const slice = rows.slice(startIdx, endIdx);
    const padTop = virtual ? startIdx * ROW_ESTIMATE_PX : 0;
    const padBottom = virtual ? Math.max(0, (rows.length - endIdx) * ROW_ESTIMATE_PX) : 0;

    const activeOption = rows.find(r => r.id === curId) ?? rows.find(r => chosen(r.id));
    const thinkingLevels = activeOption?.thinkingLevels;

    let lastGroup: string | null = virtual && startIdx > 0 && rows[startIdx - 1]?.group ? ui.say(rows[startIdx - 1]!.group!) : null;

    return createElement("div", { ...ui.at(undefined, { inline, staged: Boolean(draft) }), onKeyDown },
      createElement("span", { class: "orbit", id: ui.id("list-label"), "data-unseen": "" }, ui.say(label)),
      spec.about && createElement("p", ui.at("more"), ui.say(spec.about)),
      showBox && createElement("div", ui.at("search-wrap"),
        createElement(Icon, { name: "search" }),
        createElement("input", {
          ...ui.at("search"),
          ref: inputRef,
          type: "text",
          role: "combobox",
          value: query.value,
          placeholder: ui.say("search"),
          autocomplete: "off",
          spellcheck: false,
          "data-first": touch ? undefined : "",
          "aria-labelledby": ui.id("list-label"),
          "aria-expanded": true,
          "aria-controls": ui.id("listbox"),
          "aria-autocomplete": "list",
          "aria-activedescendant": activeDomId,
          onInput: (event: InputEvent) => {
            query.value = (event.currentTarget as HTMLInputElement).value;
            activeId.value = null;
            resetScroll();
          },
        }),
        query.value.length > 0 && createElement(UnfoldingAction, {
          icon: "x",
          label: ["清除搜索", "Clear search"],
          words: "icon",
          toward: "start",
          onPress: () => {
            query.value = "";
            activeId.value = null;
            resetScroll();
            inputRef.current?.focus();
          },
        })),
      createElement("div", {
        ...ui.at("listbox"),
        ref: listRef,
        id: ui.id("listbox"),
        role: "listbox",
        tabIndex: showBox || inline ? -1 : 0,
        "data-first": !showBox && !inline && !touch ? "" : undefined,
        "aria-labelledby": ui.id("list-label"),
        "aria-multiselectable": multiple ? true : undefined,
        "aria-activedescendant": showBox ? undefined : activeDomId,
        onScroll: virtual ? (event: Event) => { scrollTop.value = (event.currentTarget as HTMLDivElement).scrollTop; } : undefined,
      },
      padTop > 0 && createElement("div", { class: "orbit", style: { blockSize: `${padTop}px` }, "aria-hidden": "true" }),
      slice.map(option => {
        const refused = effectiveRefused(option);
        const isChosen = chosen(option.id), blocked = refused ?? draft?.limit(option.id);
        const isActive = curId === option.id;
        const optDomId = optIdOf(option.id);
        const grp = option.group ? ui.say(option.group) : null;
        const showGrp = !searching && grp !== null && grp !== lastGroup;
        if (grp !== null) lastGroup = grp;
        const p = option.person;
        return [
          showGrp && createElement("div", { ...ui.at("group"), key: `g:${grp}`, role: "presentation" }, grp),
          createElement("div", {
            ...ui.at("option", { on: isActive, chosen: isChosen, refused: Boolean(blocked) }),
            key: option.id,
            id: optDomId,
            "data-opt": option.id,
            role: "option",
            "aria-selected": isChosen,
            "aria-disabled": blocked ? true : undefined,
            "aria-describedby": refused ? `${optDomId}-why` : undefined,
            onPointerMove: (event: PointerEvent) => { if (event.pointerType === "mouse" && activeId.peek() !== option.id) activeId.value = option.id; },
            onMouseDown: inline ? (event: MouseEvent) => { event.preventDefault(); } : undefined,
            onClick: (event: Event) => { if (!blocked) pickOption(option, event); },
          },
          createElement("span", ui.at("tick"), isChosen ? createElement(Icon, { name: "check" }) : null),
          createElement("span", ui.at("body"),
            createElement("span", ui.at("title"),
              p ? createElement(PersonMark, { name: p.name, kind: p.kind, behalf: p.behalf, model: p.model, left: p.left, seal: true })
                : option.state ? createElement(StateMark, { state: option.state, label: option.label })
                  : [option.icon && createElement(Icon, { name: option.icon }), createElement("span", { class: "orbit" }, ui.say(option.label))],
              p?.status && createElement("span", ui.at("status", { status: p.status }), ui.say(p.status)),
              p?.away && createElement("span", ui.at("away"), ui.say(p.away))),
            option.note && createElement("span", ui.at("note"), ui.say(option.note)),
            refused && createElement("span", { ...ui.at("refused"), id: `${optDomId}-why` }, ui.say(refused)))),
        ];
      }),
      padBottom > 0 && createElement("div", { class: "orbit", style: { blockSize: `${padBottom}px` }, "aria-hidden": "true" }),
      createAllowed && createElement("div", {
        ...ui.at("option", { on: curId === "__create__", create: true }),
        key: "__create__",
        id: ui.id("opt-create"),
        "data-opt": "__create__",
        role: "option",
        "aria-selected": false,
        onPointerMove: (event: PointerEvent) => { if (event.pointerType === "mouse") activeId.value = "__create__"; },
        onClick: triggerCreate,
      },
      createElement("span", ui.at("tick"), createElement(Icon, { name: "plus" })),
      createElement("span", ui.at("body"), createElement("span", ui.at("title"), ui.say(fill(ui.words("create"), { query: query.value.trim() }))))),
      rows.length === 0 && !createAllowed && createElement("p", { ...ui.at("empty"), role: "status" }, ui.say(spec.empty ?? "empty"))),
      capped && createElement("p", ui.at("more"), ui.say(fill(ui.words("more"), { shown: rows.length, total }))),
      thinking && thinkingLevels && thinkingLevels.length > 0 && createElement("div", ui.at("thinking"),
        createElement(Segmented, { label: ui.words("thinking"), options: thinkingLevels, value: thinking })),
      draft?.error.value && createElement("p", { ...ui.at("refused"), role: "alert" }, ui.say(draft.error.value)),
      multiple && !inline && createElement("div", ui.at("foot"),
        draft && createElement(Button, { label: ui.words("cancel"), onPress: () => { if (!draft.busy.peek()) onClose("closed"); } }),
        createElement(Button, { label: ui.words("done"), tone: "main", onPress: ({ event }) => finish(event) })));
  };
});

export const Picker = component({
  id: "picker",
  name: ["选择器", "Picker"],
  purpose: ["支持单选、多选、新建和行内 @ / / 补全的可搜索选择器；团队中显示休假与 Agent 状态，个人空间不出现同事。", "Searchable single- or multi-value selector and inline @ / / completion list; shows away status in teams and omits colleagues when alone."],
  props: {
    label: s.words(),
    options: s.own<PickerSource>(),
    value: s.optional(s.bound(s.text())),
    selected: s.optional(s.bound(s.list(s.text()))),
    multiple: s.preset(s.flag(), false),
    kind: s.preset(s.choice("generic", "people", "notes", "tasks", "tags", "models"), "generic"),
    workspace: s.preset(s.choice("team", "personal"), "team"),
    omitWhenAlone: s.preset(s.flag(), false),
    wakeableOnly: s.preset(s.flag(), false),
    /** In a cell the value itself is the press: no frame, arrow or plus stands there, and nothing where there is no value. A bar shows only the seals. */
    place: s.preset(s.choice("dialog", "settings", "cell", "bar"), "dialog"),
    placeholder: s.optional(s.words()),
    note: s.optional(s.words()),
    problem: s.optional(s.words()),
    locked: s.optional(s.words()),
    scope: s.optional(s.choice("team", "person", "device")),
    clearable: s.preset(s.flag(), false),
    searchable: s.preset(s.flag(), false),
    /** Whether a word that is only similar is found too. Off where anybody may write a name of his own: a new one is never taken for another. */
    similar: s.preset(s.flag(), true),
    recentKey: s.optional(s.text()),
    index: s.optional(s.own<MatchIndex<PickerOption>>()),
    thinking: s.optional(s.bound(s.text())),
    onCreate: s.optional(s.own<(query: string) => PickerOption | string | void>()),
    nameOf: s.optional(s.own<(id: string) => PickerName | undefined>()),
    onPick: s.optional(s.act<[option: PickerOption, event: Event]>()),
    /** The list has closed: for a value that is written once, after all presses. */
    onClose: s.optional(s.act()),
    onReset: s.optional(s.act()),
    changed: s.optional(s.own<ForeignEdit>()),
    inline: s.preset(s.flag(), false),
    inlineQuery: s.optional(s.bound(s.text())),
    first: s.preset(s.flag(), false),
  },
  words: {
    choose: ["请选择", "Choose"],
    add: ["添加", "Add"],
    clear: ["清除", "Clear"],
    notFound: ["{id}（找不到）", "{id} (not found)"],
  },
  role: "combobox",
  keys: [
    { press: "Enter", does: ["打开列表或选中当前项", "Opens list or chooses active option"] },
    { press: "ArrowDown", does: ["打开列表或移到下一项", "Opens list or moves to next option"] },
    { press: "ArrowUp", does: ["移到上一项", "Moves to previous option"] },
    { press: "Backspace", does: ["搜索为空时移除最后一个已选项", "Removes last token when search is empty"] },
    { press: "Escape", does: ["先清空搜索词，再关闭列表", "Clears query first, then closes list"] },
  ],
  states: {
    single: ["单选人员（含休假与 Agent）", "Single people picker with away and agent cues"],
    multi: ["多选标签并支持新建", "Multi-select tags with create option"],
    refused: ["含不可选原因的前置选择", "Prerequisite picker with refused loop reason"],
    personal: ["个人空间只显示自己与我的 Agent", "Personal workspace omitting colleagues"],
    locked: ["锁定只读并展示原因", "Locked with visible reason"],
    wrong: ["校验有误且不移动邻居", "Invalid with zero layout shift"],
    inline: ["行内 @ 补全（空格不选中）", "Inline @ completion (Space stays in text)"],
    cell: ["在一格里，值本身就是按钮", "In a cell, where the value itself is the press"],
    bar: ["在标题栏里，只有首字", "In a title bar, only the seals"],
  },
}, ui => {
  const ids = fieldIds(ui);
  const triggerRef = createRef<HTMLButtonElement>();
  const open = state(false);
  const query = state("");
  const extraOptions = state<readonly PickerOption[]>([]);
  let layer: Layer | null = null;
  let told = false;

  const closeLayer = (reason: "done" | "closed" | "escape" = "closed") => {
    layer?.close(reason);
  };

  const resolvedOptions = (): readonly PickerOption[] => {
    const { options, kind, workspace, wakeableOnly } = ui.props.value;
    const base = typeof options === "function" ? options() : options;
    const extras = extraOptions.value;
    const combined = extras.length ? [...base, ...extras.filter(e => !base.some(b => b.id === e.id))] : base;
    return filterWorkspaceOptions(combined, kind, workspace, wakeableOnly);
  };

  const currentIds = (): readonly string[] => {
    const { multiple, selected, value } = ui.props.value;
    if (multiple) return selected?.value ?? [];
    const v = value?.value ?? "";
    return v ? [v] : [];
  };

  const selectOption = (option: PickerOption, event: Event) => {
    const { multiple, selected, value, onPick } = ui.props.peek();
    if (multiple && selected) {
      const cur = selected.peek();
      selected.value = cur.includes(option.id) ? cur.filter(id => id !== option.id) : [...cur, option.id];
    } else if (value) {
      value.value = option.id;
    }
    onPick?.(option, event);
  };

  const handleCreate = (raw: string): PickerOption | string | void => {
    const { onCreate } = ui.props.peek();
    if (!onCreate) return;
    const res = onCreate(raw);
    if (res && typeof res === "object") {
      extraOptions.value = [...extraOptions.peek(), res];
      return res;
    }
    const id = typeof res === "string" ? res : raw.toLowerCase().replace(/\s+/g, "-");
    const created: PickerOption = { id, label: asWritten(raw), icon: "tag" };
    extraOptions.value = [...extraOptions.peek(), created];
    return created;
  };

  const removeLast = () => {
    const { multiple, selected, locked } = ui.props.peek();
    if (!multiple || !selected || locked) return;
    const cur = selected.peek();
    if (!cur.length) return;
    const lastId = cur[cur.length - 1]!;
    const known = new Set(resolvedOptions().map(o => o.id));
    if (!known.has(lastId)) return;
    selected.value = cur.slice(0, -1);
  };

  /** Whoever is chosen, also one that the choices no longer have. */
  const chosenNow = (): readonly { readonly option: PickerOption; readonly missing: boolean }[] => {
    const { nameOf } = ui.props.value, byId = new Map(resolvedOptions().map(option => [option.id, option]));
    return currentIds().map(id => {
      const found = byId.get(id);
      if (found) return { option: found, missing: false };
      const named = nameOf?.(id);
      if (!named) return { option: { id, label: fill(ui.words("notFound"), { id }) }, missing: true };
      if (Array.isArray(named)) return { option: { id, label: named as Words }, missing: true };
      const { label, reason } = named as { readonly label: Words; readonly reason?: Words | undefined };
      return { option: { id, label: reason ? fill(["{label}（{reason}）", "{label} ({reason})"], { label, reason }) : label }, missing: true };
    });
  };

  const openSlip = () => {
    const { locked } = ui.props.peek();
    if (locked || !triggerRef.current) return;
    if (layer?.open) return layer.close("closed");
    query.value = "";
    const opened = openLayer(ui.ground, ui.life, {
      kind: "popover",
      anchor: triggerRef.current,
      onClose: () => {
        if (layer !== opened) return;
        layer = null;
        open.value = false;
        ui.props.peek().onClose?.();
      },
      draw: l => {
        const p = ui.props.value;
        return createElement("div", ui.at("slip"),
          createElement(PickerList, {
            spec: {
              label: p.label,
              options: resolvedOptions,
              kind: p.kind,
              workspace: p.workspace,
              wakeableOnly: p.wakeableOnly,
              multiple: p.multiple,
              selectedIds: currentIds,
              query,
              showSearch: p.searchable,
              inline: false,
              recentKey: p.recentKey,
              similar: p.similar,
              index: p.index,
              thinking: p.thinking,
              onCreate: p.onCreate ? handleCreate : undefined,
              onSelect: selectOption,
              onClose: reason => l.close(reason ?? "closed"),
              onBackspaceEmpty: isStill(p.place) ? undefined : removeLast,
            },
          }));
      },
    });
    if (opened) {
      layer = opened;
      open.value = true;
    }
  };

  ui.drawn(() => {
    if (told || !triggerRef.current) return;
    told = true;
    hint(ui.ground, ui.life, triggerRef.current, {
      text: () => {
        const { label, locked, place } = ui.props.peek(), names = place === "bar" ? chosenNow().map(({ option }) => ui.say(option.label)) : [];
        return names.length ? ui.say(fill(["{label}：{names}", "{label}: {names}"], { label, names: asWritten(names.join(ui.say(["、", ", "]))) })) : locked ? ui.say(locked) : null;
      },
    });
  });

  return props => {
    const { label, multiple, kind, workspace, omitWhenAlone, wakeableOnly, place, placeholder, note, problem, locked, scope, clearable, searchable, recentKey, index, thinking, onCreate, onReset, changed, inline, inlineQuery, first } = props;
    if (kind === "people" && workspace === "personal" && omitWhenAlone) return null;

    if (inline) {
      return createElement("div", ui.at("inline-wrap"),
        createElement(PickerList, {
          spec: {
            label,
            options: resolvedOptions,
            kind,
            workspace,
            wakeableOnly,
            multiple: false,
            selectedIds: currentIds,
            query: inlineQuery ?? query,
            showSearch: false,
            inline: true,
            recentKey,
            index,
            thinking,
            onCreate: onCreate ? handleCreate : undefined,
            onSelect: selectOption,
            onClose: closeLayer,
          },
        }));
    }

    const chosen = chosenNow(), still = isStill(place), bar = place === "bar";
    const described = describedOf(ids, { note, locked, problem });

    const renderValue = (option: PickerOption) => {
      const p = option.person;
      if (p) {
        return createElement("span", { ...ui.at("value-wrap"), key: option.id },
          createElement(PersonMark, { name: p.name, kind: p.kind, behalf: p.behalf, model: p.model, left: p.left, seal: true, words: bar ? "hidden" : "shown" }),
          p.away && !bar && createElement("span", ui.at("away-inline"), ui.say(p.away)));
      }
      if (option.state) return createElement(StateMark, { state: option.state, label: option.label });
      return createElement("span", { ...ui.at("value-wrap"), key: option.id },
        option.icon && createElement(Icon, { name: option.icon }),
        createElement("span", { class: "orbit" }, ui.say(option.label)));
    };

    const singleEntry = !multiple ? chosen[0] : undefined;
    const singleOption = singleEntry?.option;
    const opener = {
      ref: triggerRef,
      id: ids.control,
      type: "button",
      role: "combobox",
      "aria-expanded": open.value,
      "aria-haspopup": "listbox",
      "aria-labelledby": `${ids.label} ${ui.id(multiple && !still ? "add-text" : "val")}`,
      "aria-describedby": described,
      "aria-disabled": locked ? true : undefined,
      "aria-invalid": problem ? true : undefined,
      "data-first": first ? "" : undefined,
      onClick: openSlip,
      onKeyDown: (event: KeyboardEvent) => {
        if (composing(event)) return;
        if (event.key === "ArrowDown" && !open.peek()) { event.preventDefault(); openSlip(); }
      },
    };

    return createElement("div", ui.at(undefined, { multiple, open: open.value, still, bar }),
      createElement(Field, {
        label, place: still ? "cell" : place, note, problem, locked, scope, onReset, changed,
        framed: !multiple && !still,
        invalid: Boolean(problem),
        controlId: ids.control,
        labelId: ids.label,
        noteId: ids.note,
        lockedId: ids.locked,
        problemId: ids.problem,
      },
      still
        ? createElement("button", { ...ui.at("trigger", { still }), ...opener },
          createElement("span", { ...ui.at("val"), id: ui.id("val") },
            chosen.slice(0, bar ? IN_BAR : undefined).map(({ option }) => renderValue(option)),
            bar && chosen.length > IN_BAR && createElement("span", { class: "orbit", key: "rest" }, `+${chosen.length - IN_BAR}`),
            !chosen.length && createElement("span", { class: "orbit", key: "none", "data-unseen": "" }, ui.say(placeholder ?? "choose"))))
        : multiple
        ? createElement("div", ui.at("tokens"),
          chosen.map(({ option: opt }) => createElement(FilterChip, {
            key: opt.id,
            label: opt.label,
            onRemove: locked ? undefined : () => {
              const s = ui.props.peek().selected;
              if (s) s.value = s.peek().filter(id => id !== opt.id);
            },
          })),
          createElement("button", { ...ui.at("add"), ...opener },
          createElement(Icon, { name: "plus" }),
          createElement("span", { class: "orbit", id: ui.id("add-text") }, ui.say("add"))))
        : createElement("div", ui.at("single-row"),
          createElement("button", { ...ui.at("trigger", { empty: !singleOption }), ...opener },
          createElement("span", { ...ui.at("val"), id: ui.id("val") },
            singleOption ? renderValue(singleOption) : ui.say(placeholder ?? "choose")),
          createElement("span", ui.at("caret"), createElement(Icon, { name: "chevron-down" }))),
          clearable && !locked && singleOption && createElement(UnfoldingAction, {
            icon: "x",
            label: ui.words("clear"),
            words: "icon",
            toward: "start",
            onPress: () => {
              const v = ui.props.peek().value;
              if (v) v.value = "";
              triggerRef.current?.focus();
            },
          }))));
  };
});
